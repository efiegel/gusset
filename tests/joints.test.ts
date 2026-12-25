// Bolts and welds as the design has them: what they pass through, what's wrong with them, and what they hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boltsOf, troubles } from "../src/assembly/bolts.ts";
import { partsOf } from "../src/assembly/parts.ts";
import { build, fromFiles } from "../src/design.ts";
import { stress } from "../src/strength/stress.js";

const near = (got: number, want: number, what: string, by = 0.01) =>
  assert.ok(Math.abs(got / want - 1) < by, `${what}: ${got}, expected ${want}`);
const folderOf = (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
};
/** Two half inch plates, lapped, with one bolt through both. The lower one's hole stands `edge` from its end. */
const lap = (bolt: string, { edge = 1.25, hole = "13/16", tap = "" } = {}) => ({
  "main.asm": `assembly "Lap"\nunits in\nuse top\nuse low\nput low.at on top.at\nbolt pin = "${bolt}" at top.at`,
  "top.part": `part "Top"\nunits in\nmaterial "A36"\nbar = extrude(rect(6, 4, center: [-1, 0]) on xy, 1/2)\nbore = hole(bar.top, at: [0, 0], d: ${hole})\nframe at = axis(bore, bar.top)`,
  "low.part": `part "Low"\nunits in\nmaterial "A36"\nbar = extrude(rect(5, 4, center: [${edge} - 2.5, 0]) on xy, -1/2)\nbore = hole(bar.top, at: [0, 0], ${tap ? `tap: "${tap}"` : `d: ${hole}`})\nframe at = [0, 0, 1/2]`,
});
const amiss = async (files: Record<string, string>) =>
  troubles(await build(fromFiles(files)), (mm) => `${(mm / 25.4).toFixed(2)} in`).map((t) => t.text);

test("What a bolt goes through, and the length to buy", async () => {
  const built = await build(fromFiles(lap("3/4-10 grade 8")));
  const [b] = boltsOf(built);
  assert.deepEqual(b.plies.map((p) => p.body.name).sort(), ["low", "top"]);
  const [line] = partsOf(built).bolts;
  // An inch of plate, two washers and a nut
  assert.ok(line.nut && line.long / 25.4 >= 1.9 && line.long / 25.4 <= 2.5, `${line.long / 25.4} in`);
  near(line.torque! / 1355.818, 380, "ft lb, for a grade 8 with a trace of oil", 0.1);
  assert.deepEqual(await amiss(lap("3/4-10 grade 8")), []);
});

test("What's wrong with a bolt", async () => {
  assert.match((await amiss(lap("7/8-9 grade 8"))).join(), /hole/);
  assert.match((await amiss(lap("3/4-10 grade 8", { edge: 0.8 }))).join(), /edge/);
  assert.match((await amiss(lap("3/4-10 grade 8", { tap: "3/4-16" }))).join(), /thread/);
});

test("Tearing out to the edge, as AISC works it", async () => {
  // Their example: a 3/4 inch bolt in half inch plate at 58 ksi, its hole 1.25 inches from the end, holds 29.4 kips. Bearing alone would say 52.2.
  const folder = folderOf({
    ...lap("3/4-10 grade 8"),
    "a.fem": `fem "Lap"\ngravity off\nidealize top, low as block\nconnect top to low: bolted\ncase "Pull"\n  support top at [-3 in, 0, 0]: fixed\n  support low at low.at: hold turn x, turn y, turn z\n  load low at low.at: 10 kip toward [-1, 0, 0]\ncheck bolts >= 1`,
  });
  const [c] = (await stress(folder)).study().verdicts();
  near(c.worst.value, 2.94, "kips over the load", 0.02);
});

test("A weld all round a square tube, as a line", async () => {
  // Pushed sideways at its end: the weld bends as a line, with S = b d + d^2 / 3 for a square of side d
  const d = 50,
    long = 400,
    folder = folderOf({
      "main.weld": `weldment "Arm"\nmaterial "A36"\nweld 5 mm "E70"\nplate = extrude(rect(200, 200) on xy, -20)\narm = extrude(rect(${d}, ${d}) - rect(40, 40) on xy, ${long})`,
      "a.fem": `fem "Arm"\ngravity off\nidealize arm as beam\nidealize plate as block\nconnect arm to plate: welded\nsupport plate at bottom: fixed\ncase "Push"\n  load arm at [0, 0, ${long}]: 1 kN toward [1, 0, 0]\ncheck welds >= 1`,
    });
  const bends = (1000 * long) / (d * d + (d * d) / 3),
    slides = 1000 / (4 * d),
    throat = Math.hypot(bends, slides) / (5 * Math.SQRT1_2),
    [c] = (await stress(folder)).study().verdicts();
  near(c.worst.value, (0.6 * 70 * 6.89476) / throat, "its throat", 0.03);
});

test("An I-beam rolls over where the book says", async () => {
  // W8x18, held at both ends so that it can't lean there, bent evenly by a moment at each: Timoshenko, with its flanges
  const L = 5000,
    folder = folderOf({
      "main.part": `part "Beam"\nmaterial "A992"\nbar = bar([[0, 0, 0], [${L}, 0, 0]], section("W8x18"), up: z)`.replace(
        "bar = bar",
        "beam = bar",
      ),
      "a.fem": `fem "Beam"\ngravity off\nidealize Beam as beam (pieces: 24)\nsupport Beam at [0, 0, 0]: hold x, y, z, turn x\nsupport Beam at [${L}, 0, 0]: hold y, z, turn x\ncase "Bend"\n  load Beam at [0, 0, 0]: 1 kN m about [0, 1, 0]\n  load Beam at [${L}, 0, 0]: 1 kN m about [0, -1, 0]\ncheck strength >= 1`,
      "b.calc": `calc "The same"\nlet s = section("W8x18")\nlet limit = rollover(long: ${L} mm, E: 200 GPa, G: 77 GPa, I_weak: s.I_weak, J: s.J, flanges: 198.4 mm).bend as kN m`,
    });
  const { calc } = await import("../src/hand/calc.ts"),
    limit = parseFloat((await calc(folder, "b")).result("limit")!) / 1e3,
    r = (await stress(folder, "a")).solve().cases[0];
  near(r.bows.factor, limit, "times 1 kN m", 0.03);
  assert.ok(r.bows.rolls);
});

test("A hole or a cut that misses the part", async () => {
  const of = (line: string) =>
    build(fromFiles({ "main.part": `part "P"\nmaterial "A36"\nblock = extrude(rect(40, 40) on xy, 10)\n${line}` }));
  await assert.rejects(of("h = hole(block.top, at: [[0, 0], [90, 0]], d: 5)"), /h\[1\] misses the part, at \[90, 0, 10\]/);
  await assert.rejects(of("c = cut(rect(5, 5, center: [90, 0]) on block.top, 2)"), /c cuts nothing/);
  await of("h = hole(block.top, at: [[0, 0], [20, 0]], d: 5)"); // half of one still counts
});

test("Loads from a calc sheet", async () => {
  const files = {
    "main.part": `part "Arm"\nmaterial "A36"\nbar = extrude(rect(10, 20) on yz, 400)\nframe tip = [400, 0, 0]`,
    "sums.calc": `calc "Loads"\nlet push = 1.5 * 100 N\nlet both = beam_end(load: push, long: 400 mm, E: 200 GPa, I: 6666.7 mm4)`,
    "a.fem": `fem "Arm"\ngravity off\nidealize Arm as beam\nsupport Arm at [0, 0, 0]: fixed\ncase "Push"\n  load Arm at Arm.tip: sums.push down\ncheck moves < 10 mm`,
  };
  const r = (await stress(folderOf(files))).solve();
  near(r.moves(), (150 * 400 ** 3) / (3 * 200000 * 6666.7), "mm", 0.01);
  await assert.rejects(
    stress(folderOf({ ...files, "a.fem": files["a.fem"].replace("sums.push", "sums.shove") })),
    /sums.calc has no amount called shove/,
  );
});

test("How far two points move apart", async () => {
  // Two arms on one wall, pushed away from each other at their tips: each moves P L^3 / 3 E I
  const arm = (z: number) =>
      `part "Arm"\nmaterial "A36"\nb = extrude(rect(20, 10, center: [0, ${z}]) on yz, 400)\nframe root = [0, 0, 0]\nframe tip = [400, 0, ${z}]`,
    folder = folderOf({
      "main.asm": `assembly "Jaws"\nuse top\nuse low\nput top.root on [0, 0, 0]\nput low.root on [0, 0, 0]`,
      "top.part": arm(100),
      "low.part": arm(0),
      "a.fem": `fem "Jaws"\ngravity off\nidealize top, low as beam\nsupport top at [0, 0, 100]: fixed\nsupport low at [0, 0, 0]: fixed\ncase "Clamp"\n  load top at top.tip: 20 N up\n  load low at low.tip: 20 N down\ncheck moves(top.tip to low.tip along z) < 1 mm\ncheck moves(top.tip to low at [200, 0, 0]) < 9 mm\ncheck moves(top) < 9 mm`,
    });
  const [both, part, one] = (await stress(folder)).study().verdicts(),
    E = 200000,
    tip = (20 * 400 ** 3) / (3 * E * ((20 * 10 ** 3) / 12));
  near(both.worst.value, 2 * tip, "both tips", 0.02);
  assert.equal(both.verdict, "fails");
  near(part.worst.value, tip * (1 + 5 / 16), "a tip and the other's middle", 0.02);
  near(one.worst.value, tip, "one by itself", 0.02);
});
