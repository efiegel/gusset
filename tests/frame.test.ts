// Welded frames, linkages with balls, and what they're cut from: against figures worked out by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loose } from "../src/assembly/clash.ts";
import { partsOf } from "../src/assembly/parts.ts";
import { build, fromFiles, moved, openDesign, readPose } from "../src/design.ts";
import { stock } from "../src/geometry/stock.ts";
import { readWeldment } from "../src/language/weldment.ts";
import { briefs } from "../src/review/brief.ts";
import { against, eased, turned } from "../src/review/against.ts";
import { filled } from "../src/review/report.ts";
import { review } from "../src/review/review.ts";
import { stress } from "../src/fem/stress.ts";
import { shared } from "../src/fem/report.ts";
import type { Foot } from "../src/fem/results.ts";
import { FILES } from "../src/commands/index.ts";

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
    "hook.fem": `fem "Hook"\nidealize main as beam (pieces: 40)\ngravity off\nsupport main at [0, 0, 0]: fixed\ncase "Pull"\n  load main at main.tip: 0.5 * 60 N down, 20 N down\ncheck moves() < 100 mm`,
  });
  const I = (Math.PI / 64) * (20 ** 4 - 16 ** 4),
    down = (Math.PI * 50 * 500 ** 3) / (4 * 200000 * I),
    aside = (50 * 500 ** 3) / (2 * 200000 * I); // the tip also swings out
  near((await stress(folder)).solve().moves() / Math.hypot(down, aside), 1, 0.01, "how far the tip moves");
});

test("A part can be loaded by its own weight, on top of the weight that always counts", async () => {
  const sags = async (rest: string) =>
    (
      await stress(
        folderOf({
          "main.part": `part "Bar"\nmaterial "mild steel"\nb = extrude(rect(20, 20) on yz, 500)`,
          "a.fem": `fem "Bar"\nidealize main as beam\nsupport main at [0, 0, 0]: fixed\n${rest}\ncheck moves() < 1 m`,
        }),
      )
    )
      .solve()
      .moves();
  const one = await sags(`case "Still"`);
  near((await sags(`let g = 3\ncase "Bump"\n  load main: (g - 1) * weight down`)) / one, 3, 1e-6, "3 g");
  near((await sags(`case "Corner"\n  load main: weight down, 1.5 * weight toward y`)) / one, 2.5, 1e-6, "2 g down and 1.5 g aside");
  await assert.rejects(sags(`case "Tip"\n  load main at [500, 0, 0]: weight down`), /all through it/);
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
support rail at [0, -200, 0], [0, 200, 0]: fixed\ncase "Twist"\n  load lug_a at [300, 0, 0] + [0, 0, 0]: 10 N m about x\ncheck strength() > 1`.replace(
        " + [0, 0, 0]",
        "",
      ),
  });
  const r = (await stress(folder)).solve().stood();
  assert.deepEqual(r.joints.map((j) => [j.a, j.b].sort().join()).sort(), ["arm,lug_a", "arm,rail"]);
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
open "Which wall?"
decided "It's painted" by "Sam" "The room is damp"
decided "One post, not two" "Two hit the pipe"`,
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
  assert.match(asks, /The designer decided: One post, not two/);
  assert.doesNotMatch(asks, /painted/, "a person has already said so");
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
      shelf(800, `check weight() < 9 kg\ncheck tall() < 20 mm\ncheck long > 700\nopen "What color?"\ndecided "The long wall" by "Sam"`),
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
  assert.deepEqual([r.gone, r.asked, r.decided], [["Which wall?"], [], [{ what: "The long wall", by: "Sam", why: "" }]]);
  assert.deepEqual(r.sizes, [{ name: "long", was: 400, now: 800, length: true }]);
});

test("What a change broke, what it moved, and a hand check that a typed number kept from moving", async () => {
  const shelf = (load: number) =>
      review(
        openDesign(
          folderOf({
            "main.part": `part "Shelf"\nmaterial "mild steel"\nb = extrude(rect(20, 20) on yz, 500)`,
            "sums.calc": `calc "Loads"\nlet load = ${load} N\ncheck 1000 N / load > 2\ncheck 200 MPa / (50 N m / (20 mm)^3 * 6) > 2 "Typed in, from when it was 100 N"`,
            "a.fem": `fem "Shelf"\nidealize main as beam\nsupport main at [0, 0, 0]: fixed\ncase "Books"\n  load main at [500, 0, 0]: sums.load down\ncheck strength() > 1`,
          }),
        ),
      ),
    [light, heavy] = [await shelf(100), await shelf(900)],
    r = turned(light, heavy),
    says = (l: { now: { text: string; says: string } }[]) => l.map((m) => [m.now.text.split(" >")[0], m.now.says]);
  assert.deepEqual(says(r.turns), [
    ["1000 N / load", "fails"],
    ["strength()", "fails"],
  ]);
  assert.deepEqual(says(r.still), [["200 MPa / (50 N m / (20 mm)^3 * 6)", "holds"]]);
  const none = turned(light, light);
  assert.deepEqual([none.turns, none.moved], [[], []]);
});

test("A limit that got looser is called that, in any kind of file", async () => {
  const bar = (calc: string, fem: string) =>
      openDesign(
        folderOf({
          "main.part": `part "Shelf"\nmaterial "mild steel"\nb = extrude(rect(20, 20) on yz, 500)`,
          "sums.calc": `calc "Loads"\nlet load = 100 N\ncheck 1000 N / load > ${calc}\ncheck load < 300 N`,
          "a.fem": `fem "Shelf"\nidealize main as beam\nsupport main at [0, 0, 0]: fixed\ncase "Books"\n  load main at [500, 0, 0]: 100 N down\ncheck strength() > ${fem}`,
        }),
      ),
    [was, now] = [bar("1.5", "2"), bar("1.45", "2.5")],
    { checks } = turned(await review(was), await review(now));
  assert.deepEqual((await against(now, was)).checks.map(eased), ["looser"]);
  assert.deepEqual(checks.map(eased), ["tighter"]);
  const said = (a: string, b: string) => eased({ was: { text: a, got: "", why: "" }, now: { text: b, got: "", why: "" } });
  assert.deepEqual(
    [said("x < 5 mm", "x < 6 mm"), said("x < 5 mm", "x < 4 mm"), said("x < 5 mm", "x < 1 in")],
    ["looser", "tighter", undefined],
  );
});

test("Feet on a floor, each by itself and all together", () => {
  const foot = (F: number[], open = false) => ({ grips: true, open, up: F[2], F }) as Foot;
  assert.ok(Math.abs(shared([foot([30, 0, 10]), foot([0, 0, 90])]) - 0.3) < 1e-9);
  assert.equal(shared([foot([30, 0, 50]), foot([-30, 0, 50])]), 0, "two that push apart");
  assert.ok(Math.abs(shared([foot([30, 0, 50]), foot([0, 40, 50]), foot([99, 0, 0], true)]) - 0.5) < 1e-9);
});

test("A load typed in beside a structural model is asked about, and one that's read isn't", async () => {
  const asks = async (load: string) =>
    (
      await review(
        openDesign(
          folderOf({
            "main.part": `part "Shelf"\nmaterial "mild steel"\nb = extrude(rect(20, 20) on yz, 100)`,
            "sums.calc": `calc "Loads"\nlet push = 100 N`,
            "a.fem": `fem "Shelf"\nidealize main as beam\nsupport main at [0, 0, 0]: fixed\ncase "Books"\n  load main at [100, 0, 0]: sums.push down\ncheck strength() > 1`,
            "end.stress": `stress "End"\nsupport b.start: fixed\ncase "Books"\n  load b.end: ${load} down\ncheck strength() > 1`,
          }),
        ),
      )
    ).sections.flatMap((s) => s.items.filter((i) => i.says === "asks" && /typed in/.test(i.text)));
  assert.equal((await asks("100 N")).length, 1);
  assert.equal((await asks("sums.push")).length, 0);
});

test("What a script reads: every command's file starts the same way", async () => {
  const folder = folderOf({
      "main.asm": `assembly "Slide"\nunits in\nuse bed\nuse table\njoint slide = prismatic(bed.way, table.way, -4..4, at: 0)`,
      "bed.part": `part "Bed"\nunits in\nmaterial "mild steel"\nb = extrude(rect(20, 4) on xy, -1)\nframe way = [0, 0, 0] along x`,
      "table.part": `part "Table"\nunits in\nmaterial "mild steel"\nb = extrude(rect(4, 4) on xy, 1)\nframe way = [0, 0, 0] along x`,
      "sums.calc": `calc "Loads"\nlet push = guess 10..20 lb "By hand"\nlet twice = 2 * 10 lb\ncheck push < 15 lb`,
      "a.fem": `fem "Bed"\nidealize bed as beam\nidealize table as block\nconnect table to bed: rigid\ncase "Push"\n  support bed at [-9, 0, -0.5]: fixed\n  load table: 10 lb down\ncheck strength() > 1`,
    }),
    out = join(folder, "out.json"),
    said = console.log;
  const run = async (verb: string, ...args: string[]) => {
    console.log = () => {};
    let code: number;
    try {
      code = await (
        await import(new URL(FILES[verb], new URL("../src/commands/", import.meta.url)).href)
      ).default([folder, ...args, "--json", out]);
    } catch (e) {
      if (typeof (e as { code?: unknown }).code !== "number") throw e;
      ({ code } = e as { code: number });
    } finally {
      console.log = said;
    }
    const got = JSON.parse(readFileSync(out, "utf8"));
    assert.deepEqual(Object.keys(got).slice(0, 4), ["gusset", "title", "units", "ok"], verb);
    assert.deepEqual([got.gusset, got.units.length, got.ok], [1, "mm", code === 0], verb);
    return got;
  };
  const [bed] = (await run("measure", "bed")).parts;
  assert.deepEqual([bed.name, bed.faces.length, bed.center.map((v: number) => Math.round(v) + 0)], ["bed", 6, [0, 0, -13]]);
  assert.deepEqual((await run("measure", "bed", "table")).gaps, [{ parts: ["bed", "table"], gap: 0 }]);
  assert.deepEqual((await run("parts")).cut.length, 2);
  const [{ sums, checks }] = (await run("calc")).sheets;
  near(sums[1].si, 88.964, 0.001, "20 lb, in N");
  near(sums[0].si[1], 88.964, 0.001, "a guess's other end");
  assert.deepEqual([checks[0].says, checks[0].on], ["depends", ["push"]]);
  assert.deepEqual((await run("fit", "--through", "slide", "--steps", "2")).through[0].joint, "slide");
  assert.equal((await run("fem")).checks[0].says, "holds");
  const all = await run("review");
  assert.ok(all.unsure >= 1 && all.checks.some((c: { file: string }) => c.file === "a.fem"));
});

test("A report's figures come from the design, over a guess too, and a mistake says which line it's on", async () => {
  const design = openDesign(
    folderOf({
      "main.part": `part "Bar"\nmaterial "mild steel"\nb = extrude(rect(20, 20) on yz, 500)`,
      "sums.calc": `calc "Loads"\nlet push = guess 100..200 N "By hand"\ncheck push < 300 N "What it's for"`,
    }),
  );
  assert.equal(
    await filled(design, "# Bar\n{weight() as N} and {2 * sums.push}, or {2 * sums.push as kN}\n\n{review}"),
    "# Bar\n15.4 N and 200 N to 400 N, or 0.2 kN to 0.4 kN\n\n| | Check | Result |\n|---|---|---|\n| holds | 1 part fit together, as drawn |  |\n| holds | What it's for (push < 300 N) | 100 N to 200 N |",
  );
  assert.equal(await filled(design, "No figures"), "No figures");
  await assert.rejects(
    filled(design, "# Bar\n\n{weight()} {sums.pull}"),
    (e: Error) => /line 3|sums\.pull/.test(e.message) && (e as { line?: number }).line === 3,
  );
});

test("Beside a design in inches, a bare number is in the design's unit", async () => {
  const files = {
      "main.asm": `assembly "Slide"\nunits in\nuse bed\nuse table\njoint slide = prismatic(bed.way, table.way, -4..4, at: 0)`,
      "bed.part": `part "Bed"\nunits in\nmaterial "mild steel"\nb = extrude(rect(20, 4) on xy, -1)\nframe way = [0, 0, 0] along x`,
      "table.part": `part "Table"\nunits in\nmaterial "mild steel"\nb = extrude(rect(4, 4) on xy, 1)\nframe way = [0, 0, 0] along x`,
      "a.brief": `brief "Slides"\ncheck wide(bed) within 19..21\ncheck wide(bed) > wide(table)`,
      "a.fem": `fem "Bed"\nidealize bed as beam\nidealize table as block\nconnect table to bed: rigid\ncase "Push"\n  support bed at [-9, 0, -0.5]: fixed\n  load table: 10 lb down\ncheck strength() > 1`,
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
  // In a structural model it's in the design's unit too
  const said = folderOf({ ...files, "a.fem": files["a.fem"].replace("-0.5]:", "-0.5] in:") }),
    [one, two] = await Promise.all([folder, said].map(async (f) => (await stress(f)).solve().stood().parts.bed.factor));
  assert.ok(one > 1);
  assert.equal(one, two);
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

test("Every example passes its own review", async () => {
  for (const name of readdirSync("examples")) {
    const r = await review(openDesign(`examples/${name}`)),
      bad = r.sections.flatMap((s) =>
        s.items.filter((i) => i.says === "fails" || i.says === "unsure").map((i) => `${s.title}: ${i.text} ${i.got}`),
      );
    assert.deepEqual(bad, [], name);
    assert.deepEqual(
      r.unseen.filter((u) => !u.startsWith("the strength of")),
      [],
      name,
    );
  }
});

test("The review page has the loads on the structure, and the stress in a part that was solved as a solid", async () => {
  const { default: view } = await import("../src/view/view.ts"),
    page = join(mkdtempSync(join(tmpdir(), "gusset-")), "leg.html");
  await view(["examples/lander-leg", page]);
  const { fem, solids } = JSON.parse(/const DESIGN = (.*);\n/.exec(readFileSync(page, "utf8"))![1]);
  assert.deepEqual(
    fem.loads.slice(0, 4).map((l: { name: string }) => l.name),
    ["First touch", "Drags inward", "Pulls outward", "Sideways"],
  );
  assert.deepEqual(
    solids.map((r: { parts: string[] }) => r.parts),
    [["truss.lugs[0]"]],
  );
  assert.ok(solids[0].factor > 1.35 && solids[0].stress.length > 1000);
});

test("Something that moves is judged in each of its poses", async () => {
  const folder = folderOf({
      "main.asm": `assembly "Crank arm"\nuse wall\nuse arm\njoint swing = revolute(wall.pin, arm.pin, -90..0 deg, at: -90 deg)\npose out(swing: 0 deg)`,
      "wall.part": `part "Wall"\nmaterial "A36"\nb = extrude(rect(20, 100, center: [-10, 0]) on xy, 20)\nframe pin = [0, 0, 10] along -y`,
      "arm.part": `part "Arm"\nmaterial "A36"\nb = bar([[0, 0, 0], [500, 0, 0]], rect(20, 20), up: z)\nframe pin = [0, 0, 0] along -y\nframe tip = [500, 0, 0]`,
      "reach.brief": `brief "Reaches out"\ncheck distance(wall.pin, arm.tip) within 499..501\ncheck high(arm) > 5 when out "It's level then"\ncheck low(arm) > -1 when out`,
      "arm.fem": `fem "Arm"\nidealize arm as beam\nignore wall\nsupport arm at arm.pin: fixed\ngravity off\nposes drawn, out\ncase "Hangs"\n  load arm at arm.tip: 100 N down\ncheck strength() > 2`,
    }),
    r = await review(openDesign(folder)),
    by = (title: RegExp) => r.sections.find((s) => title.test(s.title))!.items.map((i) => [i.says, Number.parseFloat(i.got!)]);
  assert.deepEqual(
    by(/brief/).map(([says]) => says),
    ["holds", "holds", "holds"],
  );
  // Hanging straight down it's only pulled: 100 N on 400 mm2. Held out level it's bent: 50 N m on 20^3 / 6 mm3
  const [[, out]] = by(/arm\.fem$/) as [string, number][];
  assert.ok(Math.abs(out / (250 / (50000 / (20 ** 3 / 6))) - 1) < 0.05, `${out}`);
  assert.match(r.sections.find((s) => /arm\.fem$/.test(s.title))!.items[0].got!, /, out$/);
  assert.doesNotMatch(
    r.sections
      .at(-1)!
      .items.map((i) => i.text)
      .join(),
    /only as drawn/,
  );
});

test("A pose, and a brief, reach into an assembly further in", async () => {
  const files = {
      "main.asm": `assembly "Mill"\nunits in\nuse cart\nuse box = block\nput box.at on [0, 0, -2]\npose up(cart.lift: 5 in)`,
      "cart.asm": `assembly "Cart"\nunits in\nuse base = block\nuse head = block\njoint lift = prismatic(base.top, head.at, 0..5 in)`,
      "block.part": `part "Block"\nunits in\nsize long = 4\nmaterial "A36"\nb = extrude(rect(long, 2) on xy, 1)\nframe at = [0, 0, 0]\nframe top = [0, 0, 1]`,
      "man.part": `part "Someone"\nunits in\nstands for "Whoever leans on it"\nmass 180 lb\nb = extrude(rect(9, 9) on xy, 1)\nframe at = [0, 0, 0]`,
    },
    lean = { ...files, "cart.asm": `${files["cart.asm"]}\nuse man\nput man.at on base.top + [20, 0, 0]` },
    folder = folderOf({
      ...lean,
      "a.brief": `brief "Goes up"\ncheck high(cart.head) within 6.9..7.1 when up\ncheck cart.base.long within 3.9..4.1\ncheck right(cart.*) < 2.1 "Not whoever leans on it"`,
    }),
    [{ items }] = (await review(openDesign(folder))).sections;
  assert.deepEqual(
    items.map((i) => i.says),
    ["holds", "holds", "holds"],
  );
  const posed = (pose: string) =>
    build(fromFiles({ ...files, "main.asm": files["main.asm"].replace("cart.lift: 5 in", pose) }), { pose: "up" });
  await assert.rejects(posed("cart.lift: 5"), /In main\.asm, line 6: Say what cart\.lift is in/);
  await assert.rejects(posed("cart.lifts: 5 in"), /There's no joint called lifts\. Joints: lift\./);
});

test("A part turned over goes on by the same put, left for right", async () => {
  const at = async (mirror: string) => {
    const { bodies } = await build(
      fromFiles({
        "main.asm": `assembly "Pair"\nuse post\nuse ear(mirror: ${mirror})\nput ear.foot on post.top`,
        "post.part": `part "Post"\nmaterial "A36"\nb = extrude(rect(4, 4) on xy, 10)\nframe top = [0, 0, 10]`,
        // Reaches to the right and to the back
        "ear.part": `part "Ear"\nmaterial "A36"\nb = extrude(rect(20, 6, center: [10, 3]) on xy, 5)\nframe foot = [0, 0, 0]`,
      }),
    );
    return moved(bodies[1].matrix, bodies[1].solid.center).map(Math.round);
  };
  assert.deepEqual(await at("x"), [-10, 3, 13]);
  assert.deepEqual(await at("y"), [10, -3, 13]);
});

test("A mistake says which file and line it's in", async () => {
  const files = { "main.part": `part "Block"\nmaterial "A36"\nb = extrude(rect(4, 2) on xy, 1)` };
  await assert.rejects(build(fromFiles({ "main.part": `${files["main.part"]}\nzork` })), /In main\.part, line 4: /);
  const folder = folderOf({ ...files, "a.brief": `brief "Fits"\n\ncheck widde() < 5`, "sums.calc": `calc "Sums"\nlet a = 3 mm + 2 N` }),
    { sections } = await review(openDesign(folder));
  assert.match(sections.find((s) => /brief/.test(s.title))!.items[0].got!, /^In a\.brief, line 3: /);
  assert.match(sections.find((s) => /calc/.test(s.title))!.items[0].got!, /^In sums\.calc, line 2: /);
});

test("One assembly of a design by itself, with checks of its own", async () => {
  const folder = folderOf({
      "main.asm": `assembly "Mill"\nuse bed\nuse head\nput head.seat on bed.top`,
      "head.asm": `assembly "Head"\nuse arm\nframe seat = arm.root\nput arm.root on [0, 0, 0]`,
      "arm.part": `part "Arm"\nmaterial "A36"\nb = extrude(rect(20, 20) on xy, 300)\nframe root = [0, 0, 0]`,
      "bed.part": `part "Bed"\nmaterial "A36"\nb = extrude(rect(200, 200) on xy, 20)\nframe top = [0, 0, 20]`,
      "head.brief": `brief "Head"\ncheck tall() < 250`,
      "head-low.brief": `brief "Head, low"\ncheck low() > -1`,
      "header.brief": `brief "The whole"\ncheck tall() < 500`,
    }),
    head = join(folder, "head.asm");
  assert.deepEqual([briefs(head), briefs(folder)], [["head", "head-low"], ["header"]]);
  assert.deepEqual(
    (await build(openDesign(head))).bodies.map((b) => b.name),
    ["arm"],
  );
  assert.equal((await review(openDesign(head))).fails, 1);
  // The whole can't pass while a part of it fails its own
  const own = (await review(openDesign(folder))).sections.find((s) => /On its own/.test(s.title))!;
  assert.deepEqual([own.items[0].says, own.items[0].text], ["fails", "Head"]);
});
