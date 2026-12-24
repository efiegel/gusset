import { test } from "node:test";
import assert from "node:assert/strict";
import { readPart } from "../src/language/part.ts";
import { readAssembly } from "../src/language/assembly.ts";
import { Fault } from "../src/language/words.ts";
import { engine } from "../src/geometry/engine.ts";
import { Builder } from "../src/geometry/build.ts";

const made = async (body: string) => {
  const k = await engine(),
    b = new Builder(k, part(body));
  return { k, b, shape: b.solid!.shape };
};
const part = (body: string) => readPart(`part "Test"\n${body}`);
const fails = (body: string, line: number, message: RegExp) =>
  assert.throws(
    () => part(body),
    (e) =>
      (e instanceof Fault && e.line === line + 1 && message.test(e.message)) ||
      assert.fail(`${(e as Fault).line}: ${(e as Error).message}`),
  );

test("units: mm, inches and fractions", () => {
  const values = (s: string) => part(s).sizes.map((x) => +x.value.toFixed(4));
  assert.deepEqual(values("size a = 20\nsize b = 3/4 in\nsize c = 1 1/2 in\nsize d = 2 ft"), [20, 19.05, 38.1, 609.6]);
  assert.deepEqual(values("units in\nsize a = 20\nsize b = 10 mm\nsize c = a / 2 + 1"), [508, 10, 279.4]);
  assert.deepEqual(part("units in\nsize lean = 15 deg within 0..30 deg").sizes[0], {
    name: "lean",
    kind: "angle",
    value: 15,
    within: [0, 30],
    why: "",
    line: 3,
  });
});

test("a size keeps its range and its reason, and can be set from outside", () => {
  const [s] = part(`size high = 36 in within 32..40 in "Counter height"`).sizes;
  assert.deepEqual([s.value, s.within, s.why], [914.4, [812.8, 1016], "Counter height"]);
  assert.equal(readPart(`part "P"\nsize a = 5\nlet b = a * 2\nsize c = b`, { a: 7 }).sizes[1].value, 14);
});

test("a block with a hole", async () => {
  const { k, shape } = await made("block = extrude(rect(40, 20) on xy, 10)\nbore = hole(block.top, at: [0, 0], d: 8)");
  assert.ok(Math.abs(k.getVolume(shape) / (8000 - Math.PI * 160) - 1) < 1e-9);
});

test("planes count along the part's own axes", async () => {
  const box = async (s: string) => {
    const { k, shape } = await made(s);
    return Math.round(k.getBoundingBox(shape).ymin * 1e4) / 1e4;
  };
  assert.equal(await box("a = extrude(rect(4, 4) on xz, 10)"), 0);
  assert.equal(await box("a = extrude(rect(4, 4) on xz(5), -10)"), -5);
  assert.equal(await box("a = extrude(rect(4, 4) on xz, 3..8)"), 3);
});

test("frames", () => {
  const f = part("frame a = [1, 2, 3]\nframe b = [0, 0, 0] along x\nframe c = [0, 0, 0] turned 90 deg\nframe d = b + [0, 0, 5]")
    .frames as any;
  assert.deepEqual(
    [f.a.z, f.a.x],
    [
      [0, 0, 1],
      [1, 0, 0],
    ],
  );
  assert.deepEqual(
    [f.b.z, f.b.x],
    [
      [1, 0, 0],
      [0, 1, 0],
    ],
  );
  assert.deepEqual(f.c.x.map(Math.round), [0, 1, 0]);
  assert.deepEqual(f.d.at, [5, 0, 0]);
});

test("a tapped hole gets its drill's size", () => {
  const d = (t: string) => (part(`b = extrude(rect(40, 40) on xy, 10)\nh = hole(b.top, at: [0, 0], tap: "${t}")`).steps[1] as any).d;
  assert.deepEqual(
    ["M8", "M8x1", "1/4-20"].map((t) => +d(t).toFixed(2)),
    [6.75, 7, 5.08],
  );
});

test("mistakes name the line, and what was probably meant", () => {
  fails("size a = 5\nb = extrud(rect(a, a) on xy, 3)", 2, /don't know extrud\(\).*"extrude"/);
  fails("b = extrude(rect(5, 5) on xy, tal)", 1, /called tal/);
  fails("size tall = 5\nb = extrude(rect(5, 5) on xy, tal)", 2, /"tall"/);
  fails("b = extrude(rect(5, 5) on xy, 5)\nh = hole(b.topp, at: [0, 0], d: 2)", 2, /no face called topp.*"top"/);
  fails("b = extrude(rect(5, 5), 5)", 1, /takes a shape on a plane or a face/);
  fails("b = extrude(rect(5, 5) on xy, 5)\nh = hole(b.top, at: [0, 0], dia: 2)", 2, /no "dia:"/);
  fails("b = extrude(rect(5, 5) on xy, 5", 1, /never closed/);
  fails("sketch s on xy", 1, /don't know "sketch"/);
  fails("size a = 5\nsize a = 6", 2, /already something called a/);
  fails("rect(5, 5)", 1, /don't know "rect"|didn't expect/);
  assert.throws(() => readAssembly(`assembly "A"\nuse arm\nput amr.foot on [0, 0, 0]`), /called amr.*"arm"/);
  assert.throws(() => readAssembly(`assembly "A"\nuse arm\nuse post\njoint j = fixed(post.a, arm.b)`), /use put/);
});
