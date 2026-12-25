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
const run = (files, verb, more = [], env = {}) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  const out = execFileSync(process.execPath, [cli, verb, folder, ...more.map((m) => m.replace("OUT", folder))], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { folder, out };
};
/** Everything written on a PDF's sheets, a line for each piece of text. */
const printed = (file) => {
  const pdf = readFileSync(file),
    lines = [];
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
