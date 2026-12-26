// Every example in the guide must work, so that nobody learns something that doesn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calc, proven } from "../src/calc/calc.ts";
import { handbook } from "../src/calc/rules.ts";
import { readPart } from "../src/language/part.ts";
import { parse } from "../src/language/parse.ts";
import { readWeldment } from "../src/language/weldment.ts";
import { readAssembly } from "../src/language/assembly.ts";
import { opened, read as stressModel } from "../src/fem/read.ts";
import { Sums } from "../src/calc/sums.ts";
import { FILES } from "../src/commands/index.ts";
import { CALLS } from "../src/language/evaluate.ts";

const guide = readFileSync(new URL("../guide/language.md", import.meta.url), "utf8");

test("the guide's whole files", () => {
  const files = [...guide.matchAll(/```\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(files.length, 3);
  for (const f of files) f.startsWith("part") ? readPart(f) : f.startsWith("weldment") ? readWeldment(f) : readAssembly(f);
});

test("the guide's shapes and solids", () => {
  const before = `part "T"\nlet shape = rect(8, 6, center: [9, 0])\nlet a = shape\nlet points = [[0, 0], [5, 5]]\nblock = extrude(rect(40, 40) on xy, 20)\near = extrude(rect(5, 5) on yz, 30)\nplate = extrude(rect(40, 40) on xy, 2)\n`;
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

const text = (name: string) => readFileSync(new URL(`../guide/${name}.md`, import.meta.url), "utf8"),
  blocks = (name: string) => [...text(name).matchAll(/```\n([\s\S]*?)```/g)].map((m) => m[1]);

test("the other guides' files", async () => {
  assert.equal(stressModel(opened(blocks("stress")[0].replace(/guess joint.*/, "3 kN m/rad")), new Sums(handbook())).cases.length, 1);
  const [given, typed] = blocks("solid").map((f) => parse(f).statements.map((s) => s.is));
  assert.ok(given.includes("loads") && typed.filter((s) => s === "load").length === 2, `${given} / ${typed}`);
  assert.equal(parse(blocks("review")[0]).statements.length, 7);
  const [winch, shop] = blocks("calc"),
    folder = mkdtempSync(join(tmpdir(), "gusset-"));
  writeFileSync(join(folder, "winch.calc"), winch);
  writeFileSync(join(folder, "shop.handbook"), shop);
  const sheet = await calc(folder, "winch"),
    rules = handbook(folder);
  assert.ok(sheet.rows.every((r) => r.is !== "check" || r.ok));
  assert.ok(proven(rules.get("bend_radius")!, rules).every((p) => p.ok));
});

test("the guide's lines for a stress model", () => {
  const joins = [...text("stress").matchAll(/^    (connect .*?)(?: {4,}.*)?$/gm)].map((m) => m[1]),
    fatigue = blocks("fatigue")[0],
    checks = [...text("stress").matchAll(/`check ([^`]+)`/g)].map((m) => m[0].slice(1, -1)).filter((l) => !/PART|SUM|\.\.\./.test(l));
  assert.ok(joins.length > 9 && checks.length > 0, `${joins.length} and ${checks.length}`);
  for (const line of [...joins, ...checks]) assert.doesNotThrow(() => parse(`fem "T"\nlet give = 2 kN m/rad\n${line}`), line);
  parse(`fem "T"\n${fatigue}`);
});

test("every command in the guides is one that there is", () => {
  const known = new Set(Object.keys(FILES));
  for (const name of ["start", "language", "stress", "solid", "calc", "review", "fatigue"])
    for (const [, verb] of text(name).matchAll(/gusset ([a-z]+) (?=[A-Z]|bracket|find|guide)/g))
      assert.ok(known.has(verb) || verb === "help", `${name}: ${verb}`);
});
