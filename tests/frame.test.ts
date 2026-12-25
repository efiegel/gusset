// Welded frames, linkages with balls, and what they're cut from: against figures worked out by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clashes, loose } from "../src/assembly/clash.ts";
import { partsOf } from "../src/assembly/parts.ts";
import { build, fromFiles, moved, openDesign, readPose } from "../src/design.ts";
import { stock } from "../src/geometry/stock.ts";
import { readWeldment } from "../src/language/weldment.ts";
import { judge } from "../src/review/brief.ts";
import { against } from "../src/review/against.ts";
import { review } from "../src/review/review.ts";
import { stress } from "../src/strength/stress.js";

const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, expected ${want}`);
const made = (text: string) => build(fromFiles({ "main.weld": `weldment "W"\nmaterial "mild steel"\n${text}` }));
const folderOf = (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
};

test("Each piece of a weldment is cut to fit the ones above it", async () => {
  const { bodies, skeletons } = await made(`rail = tube([[0, -200, 0], [0, 200, 0]], d: 30, wall: 2)
arm = tube([[0, 0, 0], [200, 0, 0]], d: 30, wall: 2)
arm_l = copy(arm, across: x)
drain = hole(arm.end, at: [0, 14], d: 1, depth: 1)
frame tip = [200, 0, 0] along x`);
  assert.deepEqual(
    bodies.map((b) => [b.name, b.mirrored]),
    [
      ["rail", false],
      ["arm", false],
      ["arm_l", true],
    ],
  );
  const [rail, arm, other] = bodies;
  near(rail.solid.volume, 400 * Math.PI * (15 ** 2 - 13 ** 2), 5, "the rail isn't cut");
  // Square on, the wall at height z starts where the rail's outside is: sqrt(15^2 - z^2) out. Averaged over the ring
  let area = 0,
    sum = 0;
  for (let z = -15 + 0.0005; z < 15; z += 0.001) {
    const wide = Math.sqrt(225 - z * z) - Math.sqrt(Math.max(0, 169 - z * z));
    area += wide;
    sum += wide * Math.sqrt(225 - z * z);
  }
  near(arm.solid.volume / (Math.PI * (15 ** 2 - 13 ** 2)), 200 - sum / area, 0.01, "the arm's mean length");
  near(moved(other.matrix, other.solid.center)[0], -moved(arm.matrix, arm.solid.center)[0], 1e-6, "its copy is across from it");
  assert.equal(skeletons[0].frames.tip[0].at[0], 200);
  assert.deepEqual(await loose({ bodies }), []);
});

test("A weldment's mistakes", async () => {
  await assert.rejects(
    made("a = tube([[0, -200, 0], [0, 200, 0]], d: 30)\nb = tube([[-200, 0, 0], [200, 0, 0]], d: 30)"),
    /cut in two by a. List it above/,
  );
  assert.throws(
    () => readWeldment(`weldment "W"\na = extrude(circle(d: 9) on xy, 9)\nb = extrude(circle(d: 5) on a.top, 9)`),
    /not on another piece/,
  );
  const apart = await made("a = tube([[0, -200, 0], [0, 200, 0]], d: 30)\nb = tube([[25, 0, 0], [200, 0, 0]], d: 30)"),
    [one] = await loose(apart);
  assert.equal(one.name, "b");
  near(one.near!.gap, 10, 1e-3, "how far off it is");
});

test("A tube's cut length, bends and copes", async () => {
  const { bodies } = await made(`post = tube([[0, 0, -100], [0, 0, 100]], d: 40)
bow = tube([[0, 0, 0], [300, 0, 0], [300, 200, 0], [300, 200, 250]], d: 20, wall: 2, bend: 50)`);
  const s = stock(bodies[1].part, bodies[1].solid);
  assert.ok("d" in s);
  // Two corners of radius 50 swap 100 mm of straight for a quarter turn. The cope starts where the tube's lip meets the post
  const lip = Math.sqrt(20 ** 2 - 10 ** 2);
  near(s.long, 300 + 200 + 250 - 2 * (100 - 25 * Math.PI) - lip, 0.3, "cut length");
  near(s.bends[0].at, 250 - lip, 0.3, "first bend");
  near(s.bends[1].at - s.bends[0].at, 25 * Math.PI + 100, 0.01, "second bend");
  assert.deepEqual(
    s.bends.map((b) => [+b.turn.toFixed(6), Math.abs(+b.spin.toFixed(6))]),
    [
      [90, 0],
      [90, 90],
    ],
  );
  assert.deepEqual([s.ends[0]?.to, s.ends[0]?.d, s.ends[0]?.angle, s.ends[1]], ["post", 40, 90, undefined]);
  const back = await made("zig = tube([[0, 0, 0], [100, 0, 0], [200, 100, 0], [300, 100, 0]], d: 10, bend: 30)"),
    z = stock(back.bodies[0].part, back.bodies[0].solid);
  assert.ok("d" in z);
  assert.deepEqual(
    z.bends.map((b) => [+b.turn.toFixed(4), b.spin]),
    [
      [45, 0],
      [45, 180],
    ],
  );
});

test("What to make, what to buy, and what's neither", async () => {
  const built = await build(
    fromFiles({
      "main.asm": `assembly "A"\nuse bar\nuse pins = pin(copies: 3)\nuse rider\nput pins[0].foot on [0, 0, 50]\nput pins[1].foot on [0, 0, 70]\nput pins[2].foot on [0, 0, 90]\nput rider.seat on [0, 0, 200]\nbuy 2 * 4 "M8 bolt" "Rails"`,
      "bar.part": `part "Bar"\nmaterial "mild steel"\nb = extrude(rect(200, 30) on xy, 5)\nframe foot = [0, 0, 0]`,
      "pin.part": `part "Pin"\nbought "Dowel"\nmass 10 g\np = extrude(circle(d: 5) on xy, 9)\nframe foot = [0, 0, 0]`,
      "rider.part": `part "Rider"\nstands for "a person"\nmass 80 kg\nb = extrude(circle(d: 50) on xy, 90)\nframe seat = [0, 0, 0]`,
    }),
  );
  const { cuts, bought, stands, buys } = partsOf(built);
  assert.deepEqual(
    [cuts.length, cuts[0].stock.form, bought[0].count, stands[0].name, buys[0].count, buys[0].what],
    [1, "plate", 3, "rider", 8, "M8 bolt"],
  );
});

test("A tie rod between two balls turns a wheel by the angle that geometry says", async () => {
  // A crank and an arm, each 50 long, 200 apart, on axes that lean 20 degrees from each other
  const files = {
    "main.asm": `assembly "A"\nuse base\nuse crank = lever\nuse arm = lever\nuse rod
joint turn = revolute(base.a, crank.pivot, -40..40 deg, at: 0 deg)
joint follow = revolute(base.b, arm.pivot, at: 0 deg, free: true)
joint near = ball(crank.tip, rod.a)
close far = ball(rod.b, arm.tip)`,
    "base.part": `part "Base"\nmaterial "mild steel"\nplate = extrude(rect(300, 20) on xy, -5)\nframe a = [0, 0, 0]\nframe b = [200, 0, 0] along [0, sin(20), cos(20)]`,
    "lever.part": `part "Lever"\nmaterial "mild steel"\nb = extrude(slot([0, 0], [0, 50], width: 10) on xy, 5)\nframe pivot = [0, 0, 0]\nframe tip = [0, 50, 0]`,
    "rod.part": `part "Rod"\nmaterial "mild steel"\nsize long = ${Math.hypot(200, 50 * Math.cos((20 * Math.PI) / 180) - 50, 50 * Math.sin((20 * Math.PI) / 180))}\nbar = tube([[5, 0, 0], [long - 5, 0, 0]], d: 5)\nframe a = [0, 0, 0]\nframe b = [long, 0, 0]`,
  };
  for (const turn of [-30, 25]) {
    const { bodies, joints } = await build(fromFiles(files), { pose: { turn } }),
      at = (n: string, f: string) => {
        const b = bodies.find((b) => b.name === n)!;
        return moved(b.matrix, b.frames[f][0].at);
      },
      gap = (p: number[], q: number[]) => Math.hypot(...p.map((v, i) => v - q[i]));
    near(gap(at("rod", "a"), at("crank", "tip")), 0, 1e-3, "one end stays on the crank");
    near(gap(at("rod", "b"), at("arm", "tip")), 0, 1e-3, "the other on the arm");
    // The angle at which the arm's tip is the rod's length from the crank's
    const follow = joints.find((j) => j.name === "follow")!.at,
      rad = Math.PI / 180,
      tip = [50 * Math.sin(-turn * rad), 50 * Math.cos(turn * rad), 0],
      long = files["rod.part"].match(/long = ([\d.]+)/)![1],
      off = (a: number) =>
        gap(tip, [
          200 - 50 * Math.sin(a * rad),
          50 * Math.cos(a * rad) * Math.cos(20 * rad),
          -50 * Math.cos(a * rad) * Math.sin(20 * rad),
        ]) - Number(long);
    let [lo, hi] = [turn - 20, turn + 20];
    for (let i = 0; i < 60; i++) Math.sign(off((lo + hi) / 2)) === Math.sign(off(lo)) ? (lo = (lo + hi) / 2) : (hi = (lo + hi) / 2);
    near(follow, lo, 0.01, `the arm's angle at ${turn}`);
  }
});

test("A bent tube as a beam: a quarter circle, by Castigliano", async () => {
  const folder = folderOf({
    "main.part": `part "Hook"\nmaterial "mild steel"\nt = tube([[0, 0, 0], [0, 0, 500], [500, 0, 500]], d: 20, wall: 2, bend: 499.9)\nframe tip = [500, 0, 500]`,
    "hook.fem": `fem "Hook"\nidealize Hook as beam (pieces: 40)\ngravity off\nsupport Hook at [0, 0, 0]: fixed\ncase "Pull"\n  load Hook at Hook.tip: 0.5 * 60 N down, 20 N down\ncheck moves < 100 mm`,
  });
  const I = (Math.PI / 64) * (20 ** 4 - 16 ** 4),
    down = (Math.PI * 50 * 500 ** 3) / (4 * 200000 * I),
    aside = (50 * 500 ** 3) / (2 * 200000 * I); // the tip also swings out
  near((await stress(folder)).solve().moves() / Math.hypot(down, aside), 1, 0.01, "how far the tip moves");
});

test("A frame's pieces join where they touch, a narrower name wins, and a pure twist adds up", async () => {
  const folder = folderOf({
    "main.weld": `weldment "Tee"\nmaterial "mild steel"
rail = tube([[0, -200, 0], [0, 200, 0]], d: 30, wall: 2)
arm = tube([[0, 0, 0], [300, 0, 0]], d: 30, wall: 2)
lug_a = extrude(rect(40, 6, center: [300, 0]) on xy(-20), 40)
guard = tube([[0, 150, 0], [100, 150, 0]], d: 10)`,
    "tee.fem":
      `fem "Tee"\nidealize * as beam\nidealize lug_* as block\nignore guard "It carries nothing"\nconnect * to *: rigid\ngravity off
support rail at [0, -200, 0], [0, 200, 0]: fixed\ncase "Twist"\n  load lug_a at [300, 0, 0] + [0, 0, 0]: 10 N m about [1, 0, 0]\ncheck strength >= 1`.replace(
        " + [0, 0, 0]",
        "",
      ),
  });
  const r = (await stress(folder)).solve().cases[0];
  assert.deepEqual(r.joints.map((j: { a: string; b: string }) => [j.a, j.b].sort().join()).sort(), ["arm,lug_a", "arm,rail"]);
  assert.ok(r.gap < 1e-3, `the supports balance it: ${r.gap}`);
});

test("A review: what holds, what fails, and what's left for a person", async () => {
  const folder = folderOf({
    "main.asm": `assembly "Shelf"\nsize long = 400 within 300..500\nuse board(long: long)\nuse post\nuse load\nput post.top on [0, 0, 0]\nput load.foot on [0, 0, 60]`,
    "board.part": `part "Board"\nmaterial "mild steel"\nsize long = 400\nb = extrude(rect(long, 100) on xy, 10)\nframe left = [-long / 2, 0, 0]\nframe right = [long / 2, 0, 0]`,
    "post.part": `part "Post"\nmaterial "mild steel"\nb = extrude(rect(50, 50) on xy, -200)\nframe top = [0, 0, 0]`,
    "load.part": `part "Box"\nstands for "a full box"\nmass 9 kg\nb = extrude(rect(80, 80) on xy, 80)\nframe foot = [0, 0, 0]`,
    "shelf.brief": `brief "Holds a box"
let steel = (0.4 * 0.1 * 0.01 + 0.05 * 0.05 * 0.2) * 7850
check weight() < 8 kg "One hand"
check weight(load) within 8.9..9.1 kg
check distance(board.left, board.right) within 39..41 cm
check gap(load, board) > 49 mm
check tall() < 100 mm "Fits under the sill"
check center()[2] within -60..-40
check long < 500
open "Which wall?"`,
  });
  const r = await review(openDesign(folder)),
    brief = r.sections[0].items;
  assert.deepEqual(brief.map((i) => i.says).join(), "holds,holds,holds,holds,fails,holds,holds");
  assert.deepEqual([brief[0].got, brief[2].got, brief[3].got, brief[4].got], ["7.065 kg", "40 cm", "50 mm", "210 mm"]);
  assert.equal(r.fails, 1);
  const asks = r.sections
    .at(-1)!
    .items.map((i) => i.text)
    .join("\n");
  assert.match(asks, /Which wall\?/);
  assert.match(asks, /strong enough/);
  assert.match(asks, /long \(main.asm\)/, "a range with no reason");
});

test("Beside an earlier copy: what grew, which limits moved, and which questions went away", async () => {
  const shelf = (long: number, brief: string) =>
      openDesign(
        folderOf({
          "main.asm": `assembly "Shelf"\nsize long = ${long}\nuse board(long: long)`,
          "board.part": `part "Board"\nmaterial "mild steel"\nsize long = 400\nb = extrude(rect(long, 100) on xy, 10)`,
          "shelf.brief": `brief "Holds books"\n${brief}`,
        }),
      ),
    r = await against(
      shelf(800, `check weight() < 9 kg\ncheck tall() < 20 mm\ncheck long > 700\nopen "What color?"`),
      shelf(400, `check weight() < 4 kg "One hand"\ncheck deep() < 200 mm\ncheck tall() < 20 mm\nopen "Which wall?"\nopen "What color?"`),
    );
  assert.ok(Math.abs(r.now.grams / r.was.grams - 2) < 1e-9);
  assert.deepEqual(
    [r.was.across, r.now.across].map((v) => v.map(Math.round)),
    [
      [400, 100, 10],
      [800, 100, 10],
    ],
  );
  assert.deepEqual(
    r.checks.map((c) => [c.was?.text, c.now?.text]),
    [
      ["weight() < 4 kg", "weight() < 9 kg"],
      ["deep() < 200 mm", undefined],
      [undefined, "long > 700"],
    ],
  );
  assert.deepEqual([r.gone, r.asked], [["Which wall?"], []]);
  assert.deepEqual(r.sizes, [{ name: "long", was: 400, now: 800, length: true }]);
});

test("Beside a design in inches, a bare number is never taken for mm", async () => {
  const files = {
      "main.asm": `assembly "Slide"\nunits in\nuse bed\nuse table\njoint slide = prismatic(bed.way, table.way, -4..4, at: 0)`,
      "bed.part": `part "Bed"\nunits in\nmaterial "mild steel"\nb = extrude(rect(20, 4) on xy, -1)\nframe way = [0, 0, 0] along x`,
      "table.part": `part "Table"\nunits in\nmaterial "mild steel"\nb = extrude(rect(4, 4) on xy, 1)\nframe way = [0, 0, 0] along x`,
      "a.brief": `brief "Slides"\ncheck wide(bed) within 19..21\ncheck wide(bed) > wide(table)`,
      "a.fem": `fem "Bed"\nidealize bed as beam\nidealize table as block\nconnect table to bed: rigid\ncase "Push"\n  support bed at [-9, 0, -0.5]: fixed\n  load table: 10 lb down\ncheck strength >= 1`,
    },
    folder = folderOf(files),
    design = openDesign(folder);
  assert.deepEqual(readPose(design, "slide=2"), { slide: 50.8 });
  assert.deepEqual(readPose(design, "slide=-20mm"), { slide: -20 });
  const { sections } = await review(design);
  assert.deepEqual(
    sections[0].items.map((i) => [i.says, i.got]),
    [
      ["holds", "20 in"],
      ["holds", "20 in"],
    ],
  );
  await assert.rejects(async () => (await stress(folder)).solve(), /counts in inches, so say what \[-9, 0, -0.5\] is in/);
  const said = folderOf({ ...files, "a.fem": files["a.fem"].replace("-0.5]:", "-0.5] in:") });
  assert.ok((await stress(said)).solve().cases[0].parts.bed.factor > 1);
});

test("What's easy to forget: a part in pieces, one that touches nothing, and what nobody checked", async () => {
  const folder = folderOf({
      "main.asm": `assembly "Box"\nuse skin\nuse knob\nuse base\nput base.top on [0, 0, 0]\nput skin.foot on base.top\nput knob.back on [0, 0, 500]`,
      "base.part": `part "Base"\nmaterial "mild steel"\nb = extrude(rect(100, 100) on xy, -10)\nframe top = [0, 0, 0]`,
      "skin.part": `part "Skin"\nmaterial "mild steel"\na = extrude(rect(2, 100, center: [-49, 0]) on xy, 50)\nb = extrude(rect(2, 100, center: [49, 0]) on xy, 50)\nframe foot = [0, 0, 0]`,
      "knob.part": `part "Knob"\nmaterial "mild steel"\nb = extrude(circle(d: 20) on xy, 10)\nframe back = [0, 0, 0]`,
    }),
    r = await review(openDesign(folder)),
    said = r.sections.flatMap((s) => s.items.map((i) => i.text)).join("\n");
  assert.match(said, /skin is in 2 pieces that don't touch/);
  assert.match(said, /These touch nothing: knob\./);
  assert.deepEqual(r.unseen, ["what it has to do", "its strength"]);
});

test("The crane and the gear reducer in the examples pass their own reviews", async () => {
  for (const name of ["crane", "reducer"]) {
    const r = await review(openDesign(`examples/${name}`)),
      bad = r.sections.flatMap((s) =>
        s.items.filter((i) => i.says === "fails" || i.says === "unsure").map((i) => `${s.title}: ${i.text} ${i.got}`),
      );
    assert.deepEqual(bad, [], name);
    assert.ok(r.sections.some((s) => s.title.startsWith("By hand") && s.items.length > 3));
  }
});

test("The kart in the examples fits, and does what its brief asks", async () => {
  const design = openDesign("examples/kart"),
    built = await build(design),
    { checks } = await judge(design, built, "kart");
  assert.deepEqual(
    checks.filter((c) => !c.ok),
    [],
  );
  assert.deepEqual([await clashes(built), await loose(built), built.problems], [[], [], []]);
});
