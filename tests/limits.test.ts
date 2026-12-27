// Where a clean answer would hurt: each case is one that a quick model gets wrong, against a hand sum or a code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { troubles } from "../src/assembly/bolts.ts";
import { build, fromFiles } from "../src/design.ts";
import { section } from "../src/language/sections.ts";
import { edgesOf } from "../src/language/shapes.ts";
import { review } from "../src/review/review.ts";
import { openDesign } from "../src/design.ts";
import { figures, filled } from "../src/fem/measure.js";
import { stress } from "../src/fem/stress.js";

const near = (got: number, want: number, by: number, what: string) =>
  assert.ok(Math.abs(got / want - 1) <= by, `${what}: ${got.toPrecision(4)}, expected ${want.toPrecision(4)}`);
const folderOf = (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
};
/** What each check of a design's structural model comes to, by kind. */
const judged = async (files: Record<string, string>): Promise<Record<string, number>> => {
  const { runs } = (await stress(folderOf(files))).study();
  return Object.fromEntries(runs[0].result.checks().map((c: { kind: string; value: number }) => [c.kind, c.value]));
};
const IN = 25.4;

test("A section's shear centre and warping, against the AISC tables", () => {
  const of = (name: string) => figures(filled(edgesOf(section(name)!))!),
    c = of("C6x8.2"),
    w = of("W8x18");
  near(Math.hypot(...c.e) / IN, 0.599 + 0.512, 0.06, "C6x8.2, from its middle to its shear centre, in");
  near(c.Cw / IN ** 6, 4.7, 0.06, "C6x8.2, Cw in in6");
  near(w.Cw / IN ** 6, 122, 0.07, "W8x18, Cw in in6");
  assert.ok(Math.hypot(...w.e) < 0.1);
  near(w.Ay / IN ** 2, 8.14 * 0.23, 0.05, "W8x18, its web carries the shear, in2");
  near(of("SHS 40x40x3").Ay, of("SHS 40x40x3").A / 2, 0.12, "square tube: two of its four walls");
});

test("A short beam fails in its web, not by bending", async () => {
  const { strength } = await judged({
    "main.part": `part "Girder"\nmaterial "A992"\nbeam = bar([[0, 0, 0], [1000, 0, 0]], section("W8x18"), up: z)`,
    "s.fem": `fem "Load near a support"\nidealize main as beam (pieces: 40)\ngravity off\nsupport main at [0, 0, 0]: pinned\nsupport main at [1000, 0, 0]: hold y, z\nsupport main at [0, 0, 0]: hold turn x\ncase "Foot"\n  load main at [150, 0, 0]: 300 kN down\ncheck strength() > 1.67`,
  });
  // VQ / It at mid height, by hand: Q 8.375 in3, I 60.9 in4, web 0.23 in, and 255 kN beside the support
  near(strength, 345 / ((Math.sqrt(3) * 255000 * 8.375) / (60.9 * 0.23) / IN ** 2), 0.03, "factor");
});

test("A hole weakens a strap wherever it is", async () => {
  for (const x of [125, 146, 160, 333]) {
    const { strength, breaking } = await judged({
      "main.part": `part "Strap"\nmaterial "mild steel"\nbar1 = extrude(rect(500, 40, center: [250, 0]) on xy, 5)\nh = hole(bar1.top, at: [${x}, 0], d: 20)`,
      "s.fem": `fem "Pull"\nidealize main as beam\ngravity off\nsupport main at [0, 0, 2.5]: fixed\ncase "Pull"\n  load main at [500, 0, 2.5]: [30, 0, 0] kN\ncheck strength() > 1.5\ncheck breaking() > 2`,
    });
    near(strength, 250 / (30000 / (20 * 5)), 0.02, `hole at ${x}, yielding`);
    near(breaking, 400 / (30000 / (20 * 5)), 0.02, `hole at ${x}, breaking`);
  }
});

test("A channel loaded through its middle twists, and its flanges bend for it", async () => {
  const { strength } = await judged({
    "main.part": `part "Arm"\nmaterial "A36"\nb = bar([[0, 0, 0], [1000, 0, 0]], section("C6x8.2"), up: z)`,
    "s.fem": `fem "Channel"\nidealize main as beam\ngravity off\nsupport main at left: fixed\ncase "Tip"\n  load main at right: 5 kN down\ncheck strength() > 1.5`,
  });
  // 70 MPa from bending, and 75 to 100 from the flanges bending as 141 N m of twist is held at the wall
  assert.ok(strength > 250 / 175 && strength < 250 / 143, `${strength}`);
});

test("A thin angle fails by twisting, and a thin tube by wrinkling", async () => {
  const strut = (what: string, material: string, long: number, load: number) => ({
      "main.part": `part "Strut"\nmaterial "${material}"\na = bar([[0, 0, 0], [${long}, 0, 0]], section("${what}"), up: z)`,
      "s.fem": `fem "Strut"\nidealize main as beam\ngravity off\nsupport main at left: pinned\nsupport main at left: hold turn x\nsupport main at right: hold y, z\nsupport main at right: hold turn x\ncase "Squeeze"\n  load main at right: ${load} kN left\ncheck strength() > 2`,
    }),
    angle = await judged(strut("L 2x2x1/8", "6061-T6", 400, 30));
  // GJ / I0 for the perfect strut is 108 MPa, and it's squeezed to 96
  assert.ok(angle.strength < 1.12 && angle.strength > 0.75, `${angle.strength}`);
  // EN 1993-1-5: a wall 94 mm wide and 2 mm thick at 355 MPa keeps 77% of its width
  const tube = await judged(strut("SHS 100x100x2", "S355", 200, 100));
  near(tube.strength, (0.77 * 355 * figures(filled(edgesOf(section("SHS 100x100x2")!))!).A) / 100000, 0.03, "tube");
});

test("A weld is as strong as its filler, whatever that's called", async () => {
  const post = (filler: string) => ({
    "main.weld": `weldment "Post"\nmaterial "mild steel"\nweld 3 mm "${filler}"\nbase = extrude(rect(150, 150) on xy, 10)\nlug = extrude(rect(60, 6) on xy(10), 80)`,
    "s.fem": `fem "Post"\nidealize lug as beam\nidealize base as block\ngravity off\nconnect lug to base: welded\nsupport base at bottom: fixed\ncase "Side"\n  load lug at [0, 0, 90]: 1 kN back\ncheck welds() > 2`,
  });
  const { welds } = await judged(post("E70"));
  for (const same of ["E7018", "ER70S-6", "E71T-1"]) near((await judged(post(same))).welds, welds, 1e-6, same);
  // 4043 aluminium: 11.5 ksi in shear, where E70 has 42
  near((await judged(post("ER4043"))).welds, (welds * 11.5) / 42, 1e-3, "ER4043");
  await assert.rejects(judged(post("strong stuff")), /how strong the filler/);
});

const lapped = (more: Record<string, string>, bolt: string, fem: string) => ({
  "main.asm": `assembly "Lap"\nuse a\nuse b\nput b.under on a.top\nbolt tie = "${bolt}" at b.top`,
  ...more,
  "s.fem": fem,
});
const plate = (name: string, material: string, thick: number, end: number, side: 1 | -1, d = 11) =>
  `part "${name}"\nmaterial ${material}\nb = extrude(rect(300, 90, center: [${side * (150 - end)}, 0]) on xy, ${thick})\nh = hole(b.top, at: [0, 0], d: ${d})\nframe under = [0, 0, 0]\nframe top = axis(h, b.top)`;

test("A bolt through wood, by the NDS's yield formulas", async () => {
  const { bolts } = await judged(
    lapped(
      {
        "a.part": plate("Rail", `"Douglas fir" (density: 0.00051 g/mm3, modulus: 12400 MPa, yield: 40 MPa, ultimate: 85 MPa)`, 40, 40, 1),
        "b.part": plate("Strap", `"mild steel"`, 12, 40, -1),
      },
      "M10 8.8",
      `fem "Rail"\nidealize a, b as beam\ngravity off\nconnect b to a: bolted\nsupport b at left: fixed\nsupport a at right: hold y, z\nsupport a at right: hold turn x\ncase "Pull"\n  load a at right: 10 kN right\ncheck bolts() > 4`,
    ),
  );
  // By hand: mode IIIm is least, 9.8 kN, and the bolt is 40 mm from the end where 70 is asked for full strength
  near(bolts, (9780 * (40 / 70)) / 10000, 0.03, "factor");
});

test("What a bolt does to the plate in the middle is what both others do", async () => {
  const three = (outer: number, mid: number) => ({
    "main.asm": `assembly "Fork"\nuse low = outer\nuse mid\nuse high = outer\nput mid.under on low.top\nput high.under on mid.top\nbolt pin = "M12 10.9" at high.top`,
    "outer.part": plate("Outer", `"mild steel"`, outer, 60, 1, 13),
    "mid.part": plate("Middle", `"mild steel"`, mid, 60, -1, 13),
    "s.fem": `fem "Fork"\nidealize low, mid, high as beam\ngravity off\nconnect low to mid: bolted\nconnect high to mid: bolted\nsupport low, high at right: fixed\nsupport mid at left: hold y\ncase "Pull"\n  load mid at left: 20 kN left\ncheck bolts() > 2`,
  });
  near((await judged(three(10, 3))).bolts, (2.4 * 12 * 3 * 400) / 20000, 0.02, "the middle plate crushes under all of it");
});

test("Bolts that can't be put in, or tightened", async () => {
  const amiss = async (files: Record<string, string>) =>
    troubles(await build(fromFiles(files)), (v) => `${v.toFixed(1)} mm`)
      .map((t) => t.text)
      .join();
  const lap = {
    "main.asm": `assembly "Lap"\nuse a\nuse b\nuse wall\nput b.under on a.top\nput wall.under on b.top + [0, 0, 1]\nbolt tie = "M8 8.8" at b.top`,
    "a.part": plate("A", `"mild steel"`, 5, 30, 1, 9),
    "b.part": plate("B", `"mild steel"`, 5, 30, -1, 9),
    "wall.part": `part "Wall"\nmaterial "mild steel"\nb = extrude(rect(40, 40) on xy, 20)\nframe under = [0, 0, 0]`,
  };
  assert.match(await amiss(lap), /no room for its head or nut: wall/);
  assert.equal(await amiss({ ...lap, "main.asm": lap["main.asm"].replace("[0, 0, 1]", "[0, 0, 12]") }), "");
  const lid = (material: string) => ({
    "main.asm": `assembly "Lid"\nuse housing\nuse cover\nput cover.under on housing.seat\nbolt lid = "M10 10.9" at cover.top`,
    "housing.part": `part "Housing"\nmaterial "${material}"\nb = extrude(rect(90, 90) on xy, 40)\nt = hole(b.top, at: [0, 0], tap: "M10", depth: 17)\nframe seat = [0, 0, 40]`,
    "cover.part": `part "Cover"\nmaterial "mild steel"\nb = extrude(rect(90, 90) on xy, 10)\nh = hole(b.top, at: [0, 0], d: 11)\nframe under = [0, 0, 0]\nframe top = axis(h, b.top)`,
  });
  assert.match(await amiss(lid("A356-T6")), /strip its thread in housing/);
  assert.equal(await amiss(lid("4140 steel")), "");
});

test("Only a strength check judges a part's strength", async () => {
  const files = {
    "main.part": `part "Rod"\nmaterial "mild steel"\nb = bar([[0, 0, 0], [500, 0, 0]], rect(20, 20), up: z)`,
    "s.fem": `fem "Rod"\nidealize main as beam\nsupport main at left: fixed\ncase "Tip"\n  load main at right: 2 kN down\ncheck moves() < 100 mm`,
  };
  const r = await review(openDesign(folderOf(files)));
  assert.ok(r.unseen.includes("its strength"), r.unseen.join());
  assert.ok(r.sections.some((s) => s.items.some((i) => i.says === "unsure" && /no check on strength/.test(i.text))));
});

test("A tube with a hole at its very middle is still a tube", async () => {
  // A scissor's arm. Its usual section used to be read right at the hole, where it's two open channels, and twist came out 60 times too high
  const at = async (hole: string) => {
    const folder = folderOf({
      "main.part": `part "Arm"\nunits in\nmaterial "A500-C"\ntube = extrude(section("HSS 2.5x1.5x1/8") on xy, 36)\n${hole}`,
      "a.fem": `fem "Arm"\nunits in\ngravity off\nidealize main as beam\nsupport main at bottom: fixed\ncase "Twisted"\n  load main at top: 150 ft lb about z\ncheck strength() > 1`,
    });
    return (await stress(folder)).study().verdicts()[0].worst.value;
  };
  const whole = await at(""),
    bored = await at("bore = hole(tube.right, at: [0, 18], d: 3/4)");
  assert.ok(bored > 0.6 * whole && bored <= whole, `${bored} with the hole, ${whole} without`);
});

test("Two bolts through the same parts each carry a force, and the pair the twist", async () => {
  // A bar on a post by two bolts, 40 apart, pushed at its end: the push over the arm between the bolts, and no bending in either
  const folder = folderOf({
    "main.asm": `assembly "Arm"\nuse post\nuse arm\nput arm.at on post.at\nbolt two = "M8 8.8" at arm.holes`,
    "post.part": `part "Post"\nmaterial "A36"\nblock = extrude(rect(60, 200) on xy, -20)\nholes_ = hole(block.top, at: [[0, -20], [0, 20]], d: 9)\nframe at = [0, 0, 0]`,
    "arm.part": `part "Arm"\nmaterial "A36"\nbar = extrude(rect(500, 60, center: [230, 0]) on xy, 10)\nbores = hole(bar.top, at: [[0, -20], [0, 20]], d: 9)\nframe holes = axis(bores, bar.top)\nframe at = [0, 0, 0]\nframe tip = [480, 0, 5]`,
    "a.fem": `fem "Arm"\ngravity off\nidealize arm as beam\nidealize post as block\nconnect arm to post: bolted\nsupport post at bottom: fixed\ncase "Pushed"\n  load arm at tip: 100 N toward y\ncheck bolts() > 1`,
  });
  const [{ joints }] = (await stress(folder)).study().runs[0].result.cases,
    forces = joints.map((j: { F: number[] }) => Math.hypot(...j.F)).sort((a: number, b: number) => a - b);
  // 100 N x 480 mm over 40 mm is 1200 N along the arm in each, and half of the push across
  for (const f of forces) near(f, Math.hypot(1200, 50), 0.05, "each bolt");
});

test("An angle that's cut away at its ends is that much weaker there, wherever it stands", async () => {
  // One leg is gone for the last 40 mm. Held at one end by the leg that's left, 60 x 6, it bends about that leg's strong way
  const folder = folderOf({
      "main.asm": `assembly "Rails"\nuse rails = rail(copies: 3)\nput rails.at on [0, 0, 0], [3, 70, 188], [0, 0, 377] turned 90 deg`,
      "rail.part": `part "Rail"\nmaterial "A36"\nb = bar([[0, 0, 0], [900, 0, 0]], section("L 60x60x6"), up: z)\nleft = cut(extrude(rect(40, 70, center: [20, 41]) on xy, 0..6))\nright = cut(extrude(rect(40, 70, center: [880, 41]) on xy, 0..6))\nframe at = [0, 0, 0]\nframe tip = [900, 0, 30]`,
      "a.fem": `fem "Rails"\ngravity off\nidealize rails as beam\nsupport rails at rails.at: fixed "By the leg that's left"\ncase "Down"\n  load rails at rails.tip: 100 N down\ncheck strength() > 1`,
    }),
    [r] = (await stress(folder)).solve().cases,
    want = 250 / ((100 * 900) / ((6 * 60 ** 2) / 6)); // all of the leg that stands is left
  for (const i of [0, 1, 2]) {
    const { factor } = r.parts[`rails[${i}]`];
    assert.ok(Math.abs(factor / want - 1) < 0.05, `rails[${i}]: ${factor}, by hand ${want}`);
    // The solid solver says 0.86 mm. A step in the beam's line there once made it 1.85, and twice the stress
    assert.ok(Math.abs(r.parts[`rails[${i}]`].moves / 0.86 - 1) < 0.15, `${r.parts[`rails[${i}]`].moves} mm`);
    assert.ok(Math.abs(factor / r.parts["rails[0]"].factor - 1) < 1e-4);
  }
});

test("A bar's end welded to a plate: one weld, however fine the plate's grid is", async () => {
  // 100 N m on a 16 mm bar's 6 mm fillet: M / (pi r^2) is 497 N/mm, and 420 MPa over the throat allows 0.6 x 420 x 6 / sqrt(2)
  const factor = async (grid: number) => {
    const folder = folderOf({
      "main.weld": `weldment "Peg"\nmaterial "A36"\nweld 6 mm "E60"\nplate = extrude(rect(150, 150) on xy, -12)\nbar = extrude(circle(d: 16) on xy, 200)\nholes = hole(plate.top, at: [[-60, 0], [60, 0]], d: 9)\nframe holes_at = axis(holes, plate.bottom)\nframe tip = [0, 0, 200]\nnote bar.sides "Knurled"`,
      "a.fem": `fem "Peg"\ngravity off\nidealize bar as beam\nidealize plate as plate (size: ${grid} mm)\nconnect bar to plate: welded\nsupport plate at [-70, -70, 0], [70, -70, 0], [-70, 70, 0], [70, 70, 0]: fixed\ncase "Bent"\n  load bar at main.tip: 0.5 kN toward x\ncheck welds() > 1`,
    });
    return (await stress(folder)).study().verdicts()[0].worst.value as number;
  };
  const all = [await factor(4), await factor(7), await factor(12), await factor(20)];
  for (const f of all) assert.ok(Math.abs(f / all[0] - 1) < 0.02, all.join(", "));
  const line = Math.hypot(100000 / (Math.PI * 8 ** 2), 500 / (Math.PI * 16));
  assert.ok(
    Math.abs(all[0] / ((0.6 * 415 * 6 * Math.SQRT1_2) / line) - 1) < 0.1,
    `${all[0]}, by hand ${(0.6 * 415 * 6 * Math.SQRT1_2) / line}`,
  );
});
