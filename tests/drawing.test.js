// Drawings: the words and numbers on a sheet are the designer's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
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
