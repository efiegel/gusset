// Drawings: the words and numbers on a sheet are the designer's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { inflateSync } from "node:zlib";

const cli = join(import.meta.dirname, "../src/cli.ts");
/** Runs a command on a design with these files, in a folder of its own. */
const run = (files: Record<string, string>, verb: string, more: string[] = [], env: Record<string, string> = {}) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  const out = execFileSync(process.execPath, [cli, verb, folder, ...more.map((m) => m.replace("OUT", folder))], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { folder, out };
};
/** Everything written on a PDF's sheets, a line for each piece of text. */
const printed = (file: string) => {
  const pdf = readFileSync(file),
    lines: string[] = [];
  for (let at = 0; (at = pdf.indexOf("stream\n", at)) >= 0; at += 7) {
    if (pdf.subarray(at - 3, at).toString() === "end") continue;
    try {
      lines.push(
        ...[
          ...inflateSync(pdf.subarray(at + 7))
            .toString("latin1")
            .matchAll(/\((.*?)\) Tj/g),
        ].map((m) => m[1]),
      );
    } catch {}
  }
  return lines.join("\n");
};

test("A sheet has threads, true fits, and corners where their sides would meet", () => {
  const { folder } = run(
    {
      "main.part": `part "Lug"
units in
material "mild steel"
plate = extrude(rect(6, 4, corner: 0.75) on xy, 1)
tapped = hole(plate.top, at: [[-2, 0], [2, 0]], tap: "3/8-16", depth: 0.85)
bore = hole(plate.top, at: [0, 0], d: 1.003)`,
    },
    "drawing",
    ["OUT/sheet.pdf"],
  );
  const words = printed(join(folder, "sheet.pdf"));
  assert.match(words, /2 x 3\/8-16 thread, drill Ø5\/16 x 0\.85 deep/);
  assert.match(words, /Ø1\.003 through/, "a fit isn't rounded to an inch");
  assert.doesNotMatch(words, /^5-1\/4$/m, "where a corner's curve starts isn't a dimension");
});

test("A cache that can't be written doesn't stop a build", () => {
  const { out } = run({ "main.part": 'part "Block"\nmaterial "mild steel"\nb = extrude(rect(6, 4) on xy, 1)' }, "build", [], {
    HOME: "/dev/null",
    XDG_CACHE_HOME: "",
    GUSSET_CACHE: "",
  });
  assert.match(out, /Block/);
});

test("Asking for help never writes a file", () => {
  const cwd = mkdtempSync(join(tmpdir(), "gusset-")),
    { stdout } = spawnSync(process.execPath, [cli, "drawing", ".", "--help"], { cwd, encoding: "utf8" });
  assert.match(stdout, /^Use: gusset drawing/);
  assert.deepEqual(readdirSync(cwd), []);
});

test("A frame's sheets: where each piece goes, and none for what's only sawn off", () => {
  const { folder } = run(
    {
      "main.weld": `weldment "Stand"
units in
material "mild steel"
let tube = rect(2, 2) - rect(1.75, 1.75)
left = bar([[0, 0, 1], [0, 30, 1]], tube, up: z)
right = bar([[20, 0, 1], [20, 30, 1]], tube, up: z)
cross = bar([[1, 12, 1], [19, 12, 1]], tube, up: z)
foot = extrude(rect(4, 4) on xy, -0.5)`,
    },
    "drawing",
    ["OUT/s.pdf"],
  );
  const words = printed(join(folder, "s.pdf"));
  assert.match(words, /tube 2 x 2 x 1\/8, 30 long/);
  assert.match(words, /Sawn off square, so with no sheet: \d+ to \d+/);
  assert.match(words, /3 to 21/, "the cross runs between the rails, from the foot's edge");
  assert.match(words, /13 to 15|12 to 14/, "and stands 12 inches back");
  assert.doesNotMatch(words, /^Stand: cross$/m);
});

test("Sheets for one weldment only still show it whole, and a small hole still gets its piece a sheet", () => {
  const { folder } = run(
    {
      "main.asm": `assembly "Bench"\nunits in\nuse stand\nuse top\nput top.under on [0, 0, 100]`,
      "top.part": `part "Top"\nunits in\nmaterial "mild steel"\nb = extrude(rect(10, 10) on xy, 1)\nframe under = [0, 0, 0]`,
      "stand.weld": `weldment "Stand"
units in
material "mild steel"
weld 3/16 in "ER70S-6"
let tube = rect(2, 2) - rect(1.75, 1.75)
post = bar([[0, 0, 0.5], [0, 0, 30]], tube, up: y)
foot = extrude(rect(8, 8) on xy, 0.5)
pin = hole(foot.top, at: [3, 3], d: 0.125)
drain = extrude(rect(4, 4, center: [6, 0]) on xy, 0.5)`,
    },
    "drawing",
    ["OUT/s.pdf", "--only", "stand"],
  );
  const words = printed(join(folder, "s.pdf"));
  assert.match(words, /^Stand, welded$/m);
  assert.match(words, /^Stand: where things go$/m);
  assert.match(words, /^Stand: foot$/m, "the hole is a thousandth of the plate");
  assert.doesNotMatch(words, /^Stand: post$|^Top$/m);
});

test("A weldment that's bought whole gets no sheets, and doesn't stop the others", () => {
  const part = (title: string) => `part "${title}"\nmaterial "mild steel"\nb = extrude(rect(50, 50) on xy, 5)\nframe under = [0, 0, 0]`,
    { folder } = run(
      {
        "main.asm": `assembly "Bench"\nuse stand\nuse top\nuse shelf\nput top.under on [0, 0, 300]\nput shelf.under on [0, 0, 400]`,
        "top.part": part("Top"),
        "shelf.part": part("Shelf"),
        "stand.weld": `weldment "Stand"\nmaterial "mild steel"\nbought "a shop"\npost = extrude(rect(20, 20) on xy, 200)\nfoot = extrude(rect(80, 80) on xy, -5)`,
      },
      "drawing",
      ["OUT/s.pdf"],
    ),
    words = printed(join(folder, "s.pdf"));
  assert.match(words, /^Bought, not drawn$/m);
  assert.match(words, /^Shelf$/m);
  assert.doesNotMatch(words, /^Stand, welded$/m);
});

test("A figure that a handbook row doesn't give as a number is pointed at", () => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  writeFileSync(join(folder, "main.part"), 'part "Block"\nb = extrude(rect(6, 4) on xy, 1)');
  writeFileSync(join(folder, "own.handbook"), 'material "goo" (yield: about 250 MPa) "a guess"');
  const { stdout } = spawnSync(process.execPath, [cli, "find", folder, "goo"], { encoding: "utf8" });
  assert.match(stdout, /own\.handbook:1 I can't read yield in this row/);
});

test("The handbook answers about sections and bolts, which have no rows of their own", () => {
  const ask = (word: string) => spawnSync(process.execPath, [cli, "find", word], { encoding: "utf8" });
  for (const word of ["section", "bolt", "6204"]) assert.equal(ask(word).status, 0, word);
  assert.match(ask("bolt").stdout, /1\/2-13 grade 5/);
  assert.equal(ask("unobtainium").status, 1);
});

test("A bent sheet lies flat at the size that its bends use up, with every hole in its place", async () => {
  const { build, openDesign } = await import("../src/design.ts"),
    folder = mkdtempSync(join(tmpdir(), "gusset-")),
    tray = `part "Tray"
material "A36"
plate = extrude(rect(100, 200) on xy, 2)
right = flange(plate.right, 40, toward: z, bend: 2)
left = flange(plate.left, 40, toward: z, bend: 2)
lip = flange(right.end, 15, toward: -x, bend: 2)
back = flange(plate.back, 30, toward: -z, bend: 3, angle: 60 deg)
side = hole(right.right, at: [30, 25], d: 8, depth: 5)`;
  writeFileSync(join(folder, "main.part"), tray);
  const [{ solid }] = (await build(openDesign(folder))).bodies,
    flat = solid.flat!,
    // By hand: what each bend uses up, and how far the outsides' corner is from where it starts
    bend = (r: number, deg: number) => ((deg * Math.PI) / 180) * (r + 1 * Math.min(1, 0.65 + 0.5 * Math.log10(r / 2))),
    back = (r: number, deg: number) => (r + 2) * Math.tan((deg * Math.PI) / 360),
    [short, long] = [flat.wide, flat.high].sort((a, b) => a - b),
    near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a}, expected ${b}`);
  near(short, 100 + 3 * bend(2, 90) + 2 * (40 - back(2, 90)) + 15 - back(2, 90));
  near(long, 200 + bend(3, 60) + 30 - back(3, 60));
  assert.deepEqual(flat.bends.map((b) => [Math.round(b.turn), b.r, b.up]).sort(), [
    [60, 3, false],
    [90, 2, true],
    [90, 2, true],
    [90, 2, true],
  ]);
  // The hole is 25 up from the underside, and the bend takes the first 4 of that
  const [hole] = flat.edges.filter((e) => e.is === "circle"),
    lines = flat.bends.filter((b) => Math.abs(b.from[1] - b.to[1]) < 1e-6).map((b) => Math.abs(b.from[1] - hole.center[1]));
  near(hole.r, 4);
  assert.ok(
    lines.some((d) => Math.abs(d - (25 - 4 + bend(2, 90) / 2)) < 1e-3),
    `${lines}`,
  );
  // Its area is the metal's volume over its thickness, give or take what the bends stretch
  assert.ok(Math.abs(flat.area / (short * 200 + 100 * (long - 200)) - 1) < 0.01);
  const { stdout } = spawnSync(process.execPath, [cli, "export", folder, join(folder, "t.dxf"), "--only", "main"], { encoding: "utf8" });
  assert.match(stdout, /4 bend lines/);
  const text = readFileSync(join(folder, "t.dxf"), "utf8");
  assert.equal(text.match(/^LINE\n8\nBEND$/gm)?.length, 4);
  assert.equal(text.match(/^CIRCLE$/gm)?.length, 1);
});

test("A drawing says which revision it is, and which text it was made from", () => {
  const said = (more: string, end = "\n") => {
      const plate = `part "Plate"\nmaterial "A36"\n${more}b = extrude(rect(80, 50) on xy, 10)`;
      return printed(join(run({ "main.part": plate.replaceAll("\n", end) }, "drawing", ["OUT/a.pdf"]).folder, "a.pdf"));
    },
    [none, second] = ["", 'revision "A" "First issue"\nrevision "B" "Thicker"\n'].map((more) => said(more)),
    stamp = (t: string) => /Design (\w{7})/.exec(t)?.[1];
  assert.ok(!/^Rev /m.test(none));
  assert.match(second, /^Rev B$/m);
  assert.match(second, /Rev A: First issue/);
  assert.ok(stamp(none) && stamp(second) && stamp(none) !== stamp(second));
  assert.equal(stamp(said("", "\r\n")), stamp(none), "the same on Windows");
});
