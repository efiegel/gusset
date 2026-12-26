// What one line can say about many things: groups that pair up, names for several, checks in other poses, and figures read from another file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calc } from "../src/calc/calc.ts";
import { build, fromFiles } from "../src/design.ts";
import { adrift, loose } from "../src/assembly/clash.ts";
import { stress } from "../src/fem/stress.js";
import { wrongOf } from "../src/assembly/springs.ts";
import { matches } from "../src/language/names.ts";
import { judge } from "../src/review/brief.ts";
import { openDesign } from "../src/design.ts";

const near = (got: number, want: number, what: string, by = 0.01) =>
  assert.ok(Math.abs(got - want) <= by * Math.abs(want) + 1e-6, `${what}: ${got}, expected ${want}`);
const folderOf = (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
};
const PEG = `part "Peg"\nmaterial "A36"\nbar = extrude(circle(d: 20) on xy, 100)\nframe foot = [0, 0, 0]\nframe top = [0, 0, 100]`;
const RAIL = `part "Rail"\nmaterial "A36"\nbar = extrude(rect(600, 40) on xy, 20)\nframe seats = row([-200, 0, 20], [200, 0, 20], count: 3)\nframe middle = [0, 0, 0]`;

test("Copies go on places in order, and it says so when the counts differ", async () => {
  const at = async (asm: string) => (await build(fromFiles({ "main.asm": asm, "peg.part": PEG, "rail.part": RAIL }))).bodies;
  const one = await at(`assembly "A"\nuse rail\nuse pegs = peg(copies: 3)\nput pegs.foot on rail.seats`);
  assert.deepEqual(
    one.filter((b) => b.name.startsWith("pegs")).map((b) => b.matrix.slice(12, 15)),
    [-200, 0, 200].map((x) => [x, 0, 20]),
  );
  // Two rails with three seats each: rail by rail, seat by seat
  const two = await at(
    `assembly "A"\nuse rails = rail(copies: 2)\nuse pegs = peg(copies: 6)\nput rails.middle on [0, 0, 0], [0, 300, 0]\nput pegs.foot on rails.seats`,
  );
  assert.deepEqual(
    two.filter((b) => b.name.startsWith("pegs")).map((b) => [b.matrix[12], b.matrix[13]]),
    [0, 300].flatMap((y) => [-200, 0, 200].map((x) => [x, y])),
  );
  await assert.rejects(at(`assembly "A"\nuse rail\nuse pegs = peg(copies: 2)\nput pegs.foot on rail.seats`), /3 places.*2 places/);
});

test("A piece of a weldment, over and over", async () => {
  const { bodies } = await build(
    fromFiles({
      "main.weld":
        `weldment "Ladder"\nmaterial "A36"\nside = bar([[0, 0, 0], [0, 0, 1000]], rect(20, 40), up: y)\nside_r = copy(side, across: x) \nrung = tube([[-200, 0, 200], [200, 0, 200]], d: 20, wall: 2)\nrungs = repeat(rung, at: row([0, 0, 0], [0, 0, 600], count: 3))`.replace(
          "[[0, 0, 0], [0, 0, 1000]]",
          "[[200, 0, 0], [200, 0, 1000]]",
        ),
    }),
  );
  assert.deepEqual(
    bodies.map((b) => b.name),
    ["side", "side_r", "rungs[0]", "rungs[1]", "rungs[2]"],
  );
});

test("Names for several", () => {
  const all = ["frame.rail_l", "frame.rail_r", "frame.pin", ...[0, 1, 2, 3].map((i) => `legs[${i}]`)],
    got = (p: string) => all.filter((n) => matches(p, n)).join(" ");
  assert.equal(got("frame.rail_*"), "frame.rail_l frame.rail_r");
  assert.equal(got("frame except frame.pin"), "frame.rail_l frame.rail_r");
  assert.equal(got("legs[1..2]"), "legs[1] legs[2]");
  assert.equal(got("legs except legs[0], frame.pin"), "legs[1] legs[2] legs[3]");
});

/** A lid 400 wide and 20 thick, hinged along its left edge, 6.24 kg. */
const LID = {
  "main.asm": `assembly "Lid"\nuse box\nuse lid\njoint hinge = revolute(box.hinge, lid.hinge, 0..90 deg, at: 0 deg)\nspring lift = spring(box.foot, lid.lug, push: 100 N)\npose up(hinge: 90 deg)\npose half(hinge: 45 deg)`,
  "box.part": `part "Box"\nmaterial "A36"\nblock = extrude(rect(400, 100) on xy, -50)\nframe hinge = [-200, 0, 0] along -y\nframe foot = [-200, 0, -100]`,
  "lid.part": `part "Lid"\nmaterial "A36"\nplate = extrude(rect(400, 100) on xy, 20)\nframe hinge = [-200, 0, 0] along -y\nframe lug = [0, 0, 0]\nframe face = [0, 0, 20]`,
};

test("A brief, in another pose and through a joint's travel", async () => {
  const folder = folderOf({
    ...LID,
    "lid.brief": `brief "Lid"\ncheck high(lid) < 21 mm\ncheck high(lid) > 399 mm when up\ncheck slope(lid.face) within -0.1..0.1 deg when up\ncheck high(lid) < 500 mm through hinge\ncheck high(lid) < 300 mm through hinge`,
  });
  const design = openDesign(folder),
    { checks } = await judge(design, await build(design), "lid");
  assert.deepEqual(
    checks.map((c) => c.ok),
    [true, true, true, true, false],
  );
});

test("A spring in the assembly takes part of what holds a joint", async () => {
  const folder = folderOf({
      ...LID,
      "lid.fem": `fem "Lid"\nidealize box, lid as block\nconnect box to lid: joint hinge "A pin that isn't drawn"\nsupport box at bottom: fixed\ncase "Weight"\ncheck hold(hinge) < 1000 N m`,
    }),
    weight = 0.4 * 0.1 * 0.02 * 7850 * 9.80665;
  // The strut runs from 100 below the hinge to the lid's middle, 200 out. Its arm about the hinge, by the triangle's height
  const moment = (deg: number) => {
    const a = (deg * Math.PI) / 180,
      c = [200 * Math.cos(a) - 10 * Math.sin(a)],
      lug = [200 * Math.cos(a), 200 * Math.sin(a)],
      long = Math.hypot(lug[0], lug[1] + 100),
      arm = (lug[0] * 100) / long;
    return weight * c[0] - 100 * arm;
  };
  for (const [pose, deg] of [
    [undefined, 0],
    ["half", 45],
  ] as const) {
    const got = (await stress(folder, "lid", { pose })).solve().checks()[0].value;
    near(got / 1000, moment(deg) / 1000, `at ${deg} degrees, N m`, 0.02);
  }
});

test("A sheet's guess reaches the model that reads it, with both ends", async () => {
  const folder = folderOf({
    "main.part": `part "Bar"\nmaterial "A36"\nbar = extrude(rect(10, 20) on xy, 500)`,
    "sums.calc": `calc "Loads"\nlet push = guess 100..200 N "A hand"\nlet twice = 2 * push`,
    "bar.fem": `fem "Bar"\ngravity off\nidealize main as beam\nsupport main at bottom: fixed\ncase "Pushed"\n  load main at top: sums.twice toward y\ncheck strength() > 1.5\ncheck strength() > 3`,
  });
  const verdicts = (await stress(folder)).study().verdicts();
  // 400 N at 500 mm on Z = 10 x 20^2 / 6, at 250 MPa: 0.833, and twice that at the low end
  near(verdicts[0].worst.value, 0.833, "at the most", 0.03);
  near(verdicts[0].best.value, 1.667, "at the least", 0.03);
  assert.deepEqual(
    verdicts.map((v: any) => v.verdict),
    ["depends", "fails"],
  );
  assert.ok((await calc(folder, "sums")).rows.length >= 2);
});

test("Several pieces of a weldment, repeated together, and all joined", async () => {
  const built = await build(
    fromFiles({
      "main.weld": `weldment "Bays"\nmaterial "A36"\nbase = extrude(rect(1000, 100) on xy, -10)\npost = bar([[-300, 0, 0], [-300, 0, 400]], rect(40, 40), up: y)\narm = bar([[-300, 0, 380], [-300, 200, 380]], rect(30, 30), up: z)\nbays = repeat(post, arm, at: row([0, 0, 0], [600, 0, 0], count: 3))`,
    }),
  );
  assert.deepEqual(built.bodies.map((b) => b.name).slice(0, 3), ["base", "bays[0].post", "bays[1].post"]);
  assert.deepEqual(await loose(built), []);
});

test("A load on copies goes on each, a frame's feet each go to their own piece, and one of a point's places can be read", async () => {
  const folder = folderOf({
      "main.asm": `assembly "Table"\nuse frame\nuse pads = pad(copies: 2)\nput pads.under on frame.tops`,
      "frame.weld": `weldment "Frame"\nmaterial "A36"\nweld 3 mm "E70"\nbeam = bar([[-500, 0, 300], [500, 0, 300]], rect(40, 40), up: z)\nleg_l = bar([[-480, 0, 0], [-480, 0, 280]], rect(40, 40), up: y)\nleg_r = copy(leg_l, across: x)\nframe feet = [[-480, 0, 0], [480, 0, 0]]\nframe tops = [[-200, 0, 320], [200, 0, 320]]`,
      "pad.part": `part "Pad"\nmaterial "A36"\nblock = extrude(rect(40, 40) on xy, 10)\nframe under = [0, 0, 0]`,
      "a.fem": `fem "Table"\ngravity off\nidealize frame as beam\nidealize pads as block\nconnect frame: welded\nconnect pads to frame at under: rigid\nsupport frame at feet: fixed\ncase "Both"\n  load pads: 100 N down\ncheck strength() > 1`,
      "b.brief": `brief "Table"\ncheck distance(frame.feet[0], frame.feet[1]) within 959..961 mm`,
    }),
    m = (await stress(folder)).ready;
  near(
    m.cases[0].loads.reduce((s: number, [, f]: [number, number[]]) => s + f[2], 0),
    -200,
    "in all",
  );
  assert.deepEqual(
    m.cases[0].touched.map((t: { part: string }) => t.part).filter((n: string, i: number, all: string[]) => all.indexOf(n) === i),
    ["frame.leg_l", "frame.leg_r"],
  );
  const design = openDesign(folder);
  assert.ok((await judge(design, await build(design), "b")).checks[0].ok);
});

test("A gas strut: what it pushes with at any length, and past its ends", async () => {
  const strut = (free: number) => ({
      "main.asm": `assembly "Lid"\nsize push = 60 N\nuse box = peg\nuse lid = peg\njoint lift = prismatic(box.top, lid.foot, 0..120 mm, at: 50 mm)\nspring strut = spring(box.foot, lid.top, push: push, rise: 1.3, free: ${free} mm, shortest: ${free - 120} mm)`,
      "peg.part": PEG,
      "s.calc": `calc "S"\nlet f = strut.push\nlet l = strut.long\ncheck f < 74 N through lift 20..100 mm`,
    }),
    sheet = async (free: number) => (await calc(folderOf(strut(free)), "s")).rows as any[];
  // 100 + 50 + 100 long, 70 short of 320: 60 N x (1 + 0.3 x 70 / 120)
  const [f, l, over] = await sheet(320);
  assert.deepEqual([f.got, l.got], ["70.5 N", "250 mm"]);
  // At 20 mm it's 220 long, 100 in: 75 N
  assert.ok(!over.ok && over.got.startsWith("63 N to 75 N"), over.got);
  const wrong = async (free: number) => (await build(openDesign(folderOf(strut(free))))).springs.map((s) => wrongOf(s));
  assert.deepEqual([await wrong(320), await wrong(240), await wrong(400)], [[undefined], ["long"], ["short"]]);
});

test("A row of places in an assembly, and a guess in a check through a joint's travel", async () => {
  const folder = folderOf({
    "main.asm": `assembly "A"\nframe seats = row([0, 0, 0], [400, 0, 0], count: 3)\nuse pegs = peg(copies: 3)\nuse arm = peg\nput pegs.foot on seats\njoint swing = revolute(pegs[0].top, arm.foot, 0..90 deg, at: 0 deg)`,
    "peg.part": PEG,
    "s.calc":
      `calc "S"\nlet k = guess 1..2 "Unknown"\ncheck k * angle < 100 through swing\ncheck k * reach < 700 mm through swing\nlet angle = 45\nlet reach = 300 mm`.replace(
        /(check[^]*through swing\n)(let[^]*)$/,
        "$2\n$1",
      ),
  });
  assert.deepEqual(
    (await build(openDesign(folder))).bodies.slice(0, 3).map((b) => b.matrix[12]),
    [0, 200, 400],
  );
  const rows = (await calc(folder, "s")).rows as any[];
  assert.deepEqual(
    rows.filter((r) => r.is === "check").map((r) => r.ok),
    [true, true],
  );
});

test("Through a travel, a check says how near it comes with the guesses at their worst", async () => {
  // reach goes from -100 to 100 mm, so in places there's no saying how many times over it holds
  const folder = folderOf({
      "main.asm": `assembly "A"\nuse post = peg\nuse arm = peg\njoint swing = revolute(post.side, arm.side, 0..180 deg, at: 0 deg)`,
      "peg.part": `part "Peg"\nmaterial "A36"\nbar = extrude(circle(d: 20) on xy, 100)\nframe side = [0, 0, 0] along y\nframe top = [0, 0, 100]`,
      "s.calc": `calc "S"\nlet p = guess 8..10 N\nlet q = guess 1..2\nlet high = distance(post.side, arm.top, along: z)\ncheck p * q * (high - 50 mm) / 1 mm < 1200 N through swing`,
    }),
    row = (await calc(folder, "s")).rows.at(-1) as any;
  assert.ok(row.ok && /1,?000 N/.test(row.got), row.got);
});

test("Parts that touch only each other", async () => {
  const at = async (x: number) =>
    (
      await adrift(
        await build(
          fromFiles({
            "main.asm": `assembly "A"\nuse pegs = peg(copies: 5)\nput pegs.foot on [0, 0, 0], [0, 0, 100], [0, 0, 200], [${x}, 0, 0], [${x}, 0, 100]`,
            "peg.part": PEG,
          }),
        ),
      )
    ).map((g) => g.length);
  assert.deepEqual([await at(20), await at(300)], [[], [2]]);
});

test("Copies turned every way are as strong as each other, whatever the shape of their cut", async () => {
  // An angle at the end of an arm, in four quarter turns, each pushed the same way seen from itself
  const turns = [0, 90, 180, 270],
    folder = folderOf({
      "main.asm": `assembly "Arms"\nunits mm\n${turns.map((t) => `use a${t} = arm`).join("\n")}\n${turns.map((t) => `put a${t}.root on [0, 0, 0] turned ${t} deg`).join("\n")}`,
      "arm.part": `part "Arm"\nmaterial "A36"\nb = bar([[100, 0, 0], [500, 0, 0]], section("L 50x40x5"), up: z)\nframe root = [0, 0, 0]\nframe tip = [500, 0, 25]`,
      "a.fem": `fem "Arms"\ngravity off\nidealize a0, a90, a180, a270 as beam\n${turns.map((t) => `support a${t} at a${t}.root: fixed "Held on a hub"`).join("\n")}\ncase "Out"\n${turns
        .map((t) => {
          const r = (t * Math.PI) / 180;
          return `  load a${t} at a${t}.tip: [${(-40 * Math.sin(r)).toFixed(6)}, ${(40 * Math.cos(r)).toFixed(6)}, -100] N`;
        })
        .join("\n")}\ncheck strength() > 1`,
    }),
    [r] = (await stress(folder)).solve().cases,
    all = turns.map((t) => r.parts[`a${t}`].factor);
  for (const f of all) near(f, all[0], "one against the first", 1e-4);
});

test("Two flat bars side by side push square to their faces, not from middle to middle", async () => {
  const folder = folderOf({
      "main.asm": `assembly "Lip"\nuse rail\nuse lip\nput lip.at on [0, 15, 20]`,
      "rail.part": `part "Rail"\nmaterial "A36"\nb = extrude(rect(20, 40) on yz, 400)`,
      "lip.part": `part "Lip"\nmaterial "A36"\nb = extrude(rect(50, 20, center: [0, 10]) on yz, 400)\nframe at = [0, 0, 0]`,
      "a.fem": `fem "Lip"\ngravity off\nidealize rail, lip as beam\nsupport rail at left, right: fixed\nconnect lip to rail along: bears\ncase "Sat on"\n  support lip at left, right: hold x, y, turn x, turn z\n  load lip: 1000 N down\ncheck strength() > 1`,
    }),
    [r] = (await stress(folder)).solve().cases;
  for (const j of r.joints) assert.ok(Math.abs(j.F[1]) < 1e-6 * Math.max(1, Math.abs(j.F[2])), `${j.F}`);
  near(Math.abs(r.joints.reduce((s: number, j: any) => s + j.F[2], 0)), 1000, "all of it goes down", 0.01);
});
