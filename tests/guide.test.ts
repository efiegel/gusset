// Every example in the guide must work, so that nobody learns something that doesn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calc, proven } from "../src/hand/calc.ts";
import { handbook } from "../src/hand/rules.ts";
import { readPart } from "../src/language/part.ts";
import { parse } from "../src/language/parse.ts";
import { readWeldment } from "../src/language/weldment.ts";
import { readAssembly } from "../src/language/assembly.ts";
import { read as study } from "../src/motion/read.js";
import { read as stressModel } from "../src/strength/read.js";
import { readTest } from "../src/strength/bench.ts";
import { CALLS } from "../src/language/evaluate.ts";

const guide = readFileSync(new URL("../guide/language.md", import.meta.url), "utf8");

test("the guide's whole files", () => {
  const files = [...guide.matchAll(/```\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(files.length, 3);
  for (const f of files) f.startsWith("part") ? readPart(f) : f.startsWith("weldment") ? readWeldment(f) : readAssembly(f);
});

test("the guide's shapes and solids", () => {
  const before = `part "T"\nlet shape = rect(8, 6, center: [9, 0])\nlet a = shape\nlet points = [[0, 0], [5, 5]]\nblock = extrude(rect(40, 40) on xy, 20)\near = extrude(rect(5, 5) on yz, 30)\n`;
  const lines = guide
    .split("\n")
    .filter((l) => l.startsWith("|"))
    .flatMap((l) =>
      [
        ...l.split("|")[1].matchAll(/`([a-z]+\([^`]*)`/g),
        ...(l.includes("rect(40") || l.includes("polygon(") || l.includes("stroke(") ? l.split("|")[2].matchAll(/`([a-z]+\([^`]*)`/g) : []),
      ].map((m) => m[1]),
    );
  assert.ok(lines.length > 14, `only ${lines.length} found`);
  for (const l of lines.filter((l) => !l.includes("..."))) {
    const flat = ["rect", "circle", "polygon", "slot", "stroke", "ngon", "section"].some((f) => l.startsWith(f));
    assert.doesNotThrow(() => readPart(`${before}${flat ? "let it" : "it"} = ${l}`), l);
  }
});

test("the guide names every call", () => {
  for (const f of Object.keys(CALLS)) assert.ok(guide.includes(`${f}(`), `${f}() isn't in the guide`);
});

test("the other guides' files", async () => {
  const files = (name: string) =>
    [...readFileSync(new URL(`../guide/${name}.md`, import.meta.url), "utf8").matchAll(/```\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(stressModel(files("stress")[0].replace(/joint "[^"]*"/, "turns 1..7 kN m/rad")).cases.length, 1);
  assert.equal(readTest(files("solid")[0]).cases[0].loads.length, 2);
  assert.equal(parse(files("review")[0]).statements.length, 7);
  const [winch, shop] = files("calc"),
    folder = mkdtempSync(join(tmpdir(), "gusset-"));
  writeFileSync(join(folder, "winch.calc"), winch);
  writeFileSync(join(folder, "shop.handbook"), shop);
  const sheet = await calc(folder, "winch"),
    rules = handbook(folder);
  assert.ok(sheet.rows.every((r) => r.is !== "check" || r.ok));
  assert.ok(proven(rules.get("bend_radius")!, rules).every((p) => p.ok));
  const [lid, wheel] = files("motion");
  assert.equal(study(lid).springs.length, 1);
  assert.equal(study(`motion "M"\nmove j\nspring s = a.b to c.d, 40 N/mm, free 200 mm\n${wheel}`).lands.length, 1);
});
