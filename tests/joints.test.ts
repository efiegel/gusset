// Bolts and welds as the design has them: what they pass through, what's wrong with them, and what they hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boltsOf, empties, troubles } from "../src/assembly/bolts.ts";
import { clashes } from "../src/assembly/clash.ts";
import { partsOf } from "../src/assembly/parts.ts";
import { build, fromFiles, moved, openDesign } from "../src/design.ts";
import { carried, hardware } from "../src/view/hardware.ts";
import { review } from "../src/review/review.ts";
import { stress } from "../src/fem/stress.ts";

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

test("How tight a bolt is, a hollow part that it could crush, and a hole that was forgotten", async () => {
  const lap2 = (line: string, high = 40) => ({
      "main.asm": `assembly "Post"\nuse post\nuse ear\nput ear.holes[0] on post.holes[0]\nbolt pin = "M10 8.8" at post.holes${line}`,
      "post.part": `part "Post"\nmaterial "A36"\nb = extrude(rect(40, 40) - rect(34, 34) on xy, -100..100)\nbores = hole(b.right, at: [[0, 0], [0, 60]], d: 11)\nframe holes = [20, 0, 0] along x, [20, 0, 60] along x`,
      "ear.part": `part "Ear"\nmaterial "A36"\nb = extrude(rect(40, 140, center: [0, 30]) on yz, 6)\nbores = hole(b.right, at: [[0, 0], [0, 60 + ${high - 40}]], d: 11)\nframe holes = [0, 0, 0] along x, [0, 0, 60] along x`,
    }),
    built = (line: string, high?: number) => build(fromFiles(lap2(line, high)));
  const [snug] = partsOf(await built("")).bolts;
  assert.deepEqual([snug.torque, snug.crushes], [undefined, "post"]);
  const [set] = partsOf(await built(" tight 20 N m")).bolts;
  near(set.torque!, 20000, "N mm, as it's written");
  assert.match((await amiss(lap2(" tight 200 N m"))).join(), /stretch for good/);
  await assert.rejects(built(" tight 20 N"), /torque/);
  assert.deepEqual(empties(await built("")), []);
  const [e] = empties(await built("[0]"));
  assert.deepEqual([e.part, e.empty, e.of], ["post", 1, 2]);
  // Moved 3 mm, with a millimeter to spare in each hole
  assert.match((await amiss(lap2("", 43))).join(), /its hole in ear is 0.12 in out of line/);
});

test("Parts that share room on purpose", async () => {
  const files = (line: string) => ({
    "main.asm": `assembly "Rod"\nuse rod\nuse stud\nput stud.at on [0, 0, 90]\n${line}`,
    "rod.part": `part "Rod"\nmaterial "A36"\nb = extrude(circle(d: 20) on xy, 100)`,
    "stud.part": `part "Stud"\nmaterial "A36"\nb = extrude(circle(d: 10) on xy, 100)\nframe at = [0, 0, 0]`,
  });
  assert.equal((await clashes(await build(fromFiles(files(""))))).length, 1);
  assert.equal((await clashes(await build(fromFiles(files('overlap stud, rod "Screwed in"'))))).length, 0);
});

test("Parts that meet on purpose, when something moves", async () => {
  const folder = (line: string) =>
      folderOf({
        "main.asm": `assembly "Bolt"\nuse bed\nuse bar\njoint slide = prismatic(bed.way, bar.way, 0..60, at: 0)\n${line}`,
        "bed.part": `part "Bed"\nmaterial "A36"\nb = extrude(rect(20, 20, center: [90, 0]) on xy, 20)\nframe way = [0, 0, 10] along x`,
        "bar.part": `part "Bar"\nmaterial "A36"\nb = extrude(rect(40, 10, center: [20, 0]) on xy, 10)\nframe way = [0, 0, 5] along x`,
      }),
    travel = async (line: string) => {
      const { sections } = await review(openDesign(folder(line)));
      return sections.flatMap((s) => s.items.filter((i) => i.text.startsWith("slide moves"))).map((i) => [i.says, i.got]);
    };
  assert.equal((await travel(""))[0][0], "fails");
  assert.deepEqual(await travel('overlap bar, bed when moving "The end of its travel"'), [
    ["holds", `only what's meant to stop it is in the way: "The end of its travel"`],
  ]);
  // It isn't a way to pass two parts that share room as they're drawn
  const drawn = openDesign(folder('overlap bar, bed when moving "The end of its travel"'));
  assert.equal((await clashes(await build(drawn, { pose: { slide: 50 } }))).length, 1);
});

test("A bolt in a picture: its head on the open side, a nut unless it's tapped, and it goes where its part goes", async () => {
  // The top plate is 1/2 in thick, over z = 0, and the lower one is under it
  const ends = async (tap: string) => {
      const [h] = hardware(await build(fromFiles(lap("3/4-10 grade 5", { tap }))));
      const z = Array.from(
        { length: h.shape.positions.length / 3 },
        (_, i) => moved(h.matrix, [...h.shape.positions.subarray(3 * i, 3 * i + 3)])[2] / 25.4,
      );
      return { h, low: Math.min(...z), high: Math.max(...z) };
    },
    through = await ends(""),
    tapped = await ends("3/4-10");
  assert.match(through.h.more, /nut/);
  near(through.high, 0.5 + 0.81 * 0.75, "the washer and the head, on top");
  assert.ok(through.low < -0.5 - 0.875 * 0.75, "past the nut");
  assert.doesNotMatch(tapped.h.more, /nut/);
  near(tapped.high, 0.5 + 0.81 * 0.75, "the head is on the side that isn't tapped");
  // A quarter turn about z, and 10 along x
  const turned = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1],
    still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    m = carried([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 3, 1], still, turned);
  assert.deepEqual(m.slice(12, 15), [10, 5, 3]);
  assert.deepEqual(m.slice(0, 3), [0, 1, 0]);
});

test("Tearing out to the edge, as AISC works it", async () => {
  // Their example: a 3/4 inch bolt in half inch plate at 58 ksi, its hole 1.25 inches from the end, holds 29.4 kips. Bearing alone would say 52.2.
  const folder = folderOf({
    ...lap("3/4-10 grade 8"),
    "a.fem": `fem "Lap"\ngravity off\nidealize top, low as block\nconnect top to low: bolted\ncase "Pull"\n  support top at [-3 in, 0, 0]: fixed\n  support low at low.at: hold turn x, turn y, turn z\n  load low at low.at: 10 kip toward -x\ncheck bolts() > 1`,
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
      "a.fem": `fem "Arm"\ngravity off\nidealize arm as beam\nidealize plate as block\nconnect arm to plate: welded\nsupport plate at bottom: fixed\ncase "Push"\n  load arm at [0, 0, ${long}]: 1 kN toward x\ncheck welds() > 1`,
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
      "a.fem": `fem "Beam"\ngravity off\nidealize main as beam (pieces: 24)\nsupport main at [0, 0, 0]: hold x, y, z, turn x\nsupport main at [${L}, 0, 0]: hold y, z, turn x\ncase "Bend"\n  load main at [0, 0, 0]: 1 kN m about y\n  load main at [${L}, 0, 0]: 1 kN m about -y\ncheck strength() > 1`,
      "b.calc": `calc "The same"\nlet s = section("W8x18")\nlet limit = rollover(long: ${L} mm, E: 200 GPa, G: 77 GPa, I_weak: s.I_weak, J: s.J, flanges: 198.4 mm).bend as kN m`,
    });
  const { calc } = await import("../src/calc/calc.ts"),
    limit = ((await calc(folder, "b")).values.get("limit") as any).n / 1e3,
    r = (await stress(folder, "a")).solve().stood();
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
    "a.fem": `fem "Arm"\ngravity off\nidealize main as beam\nsupport main at [0, 0, 0]: fixed\ncase "Push"\n  load main at main.tip: sums.push down\ncheck moves() < 10 mm`,
  };
  const r = (await stress(folderOf(files))).solve();
  near(r.moves(), (150 * 400 ** 3) / (3 * 200000 * 6666.7), "mm", 0.01);
  await assert.rejects(
    stress(folderOf({ ...files, "a.fem": files["a.fem"].replace("sums.push", "sums.shove") })).then((m) => m.solve()),
    /There's no "shove" in sums/,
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
      "a.fem": `fem "Jaws"\ngravity off\nidealize top, low as beam\nsupport top at [0, 0, 100]: fixed\nsupport low at [0, 0, 0]: fixed\ncase "Clamp"\n  load top at top.tip: 20 N up\n  load low at low.tip: 20 N down\ncheck moves(top.tip, low.tip, along: z) < 1 mm\ncheck moves(top.tip, low at [200, 0, 0]) < 9 mm\ncheck moves(top) < 9 mm\ncheck moves(top at right, low at left, along: z) < 9 mm`,
    });
  const [both, part, one, sides] = (await stress(folder)).study().verdicts(),
    E = 200000,
    tip = (20 * 400 ** 3) / (3 * E * ((20 * 10 ** 3) / 12));
  near(both.worst.value, 2 * tip, "both tips", 0.02);
  assert.equal(both.verdict, "fails");
  near(part.worst.value, tip * (1 + 5 / 16), "a tip and the other's middle", 0.02);
  near(one.worst.value, tip, "one by itself", 0.02);
  near(sides.worst.value, tip, "a tip and the other's root, by their sides", 0.02);
});

test("A linkage that's written wrong says which joint, and what to change", async () => {
  const bar = (long: number) =>
      `part "Bar"\nmaterial "A36"\nbody = extrude(rect(${long}, 10, center: [${long / 2}, 0]) on xy, 5)\nframe a = [0, 0, 0]\nframe b = [${long}, 0, 0]`,
    four = (joints: string) =>
      build(
        fromFiles({
          "ground.part": bar(100),
          "crank.part": bar(40),
          "link.part": bar(100),
          "rocker.part": bar(40),
          "main.asm": `assembly "Four bars"\nuse ground\nuse crank\nuse link\nuse rocker\njoint turn = revolute(ground.a, crank.a, 20..160 deg, at: 90 deg)\n${joints}`,
        }),
      ),
    good = `joint follow = revolute(crank.b, link.a, at: -90 deg, free: true)\njoint rock = revolute(link.b, rocker.b, at: 90 deg, free: true)\nclose last = revolute(rocker.a, ground.b)`;
  assert.equal((await four(good)).bodies.length, 4);
  await assert.rejects(
    four(good.replaceAll(", free: true", "").replace("at: 90 deg", "at: 60 deg")),
    /rocker\.a to ground\.b stays .* mm apart.*No joint can follow/,
  );
  await assert.rejects(four(good.replace("close last", "joint last")), /ring/);
  await assert.rejects(four(good.replace("link.b, rocker.b", "rocker.b, link.b")), /link from rocker.*held already.*Turn it round/);
  // One that agrees does no harm, and one that doesn't is never passed over
  assert.equal((await four(`${good}\njoint again = revolute(ground.b, rocker.a)`)).bodies.length, 4);
  await assert.rejects(
    four(`${good}\njoint again = revolute(ground.a, rocker.a)`),
    /ground\.a to rocker\.a stays 50 mm apart.*Another joint places rocker already/,
  );
});
