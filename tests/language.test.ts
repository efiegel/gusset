// Parts, assemblies and weldments: from text to exact shapes and places.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPart } from "../src/language/part.ts";
import { readAssembly } from "../src/language/assembly.ts";
import { Fault, faultIn } from "../src/language/words.ts";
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
  assert.deepEqual(
    values("size a = 20\nsize b = 3/4 in\nsize c = 1 1/2 in\nsize d = 2 ft\nsize e = 1 1/16\nlet f = 6 / 2 * 3\nsize g = f"),
    [20, 19.05, 38.1, 609.6, 1.0625, 9],
  );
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
    [f.a[0].z, f.a[0].x],
    [
      [0, 0, 1],
      [1, 0, 0],
    ],
  );
  assert.deepEqual(
    [f.b[0].z, f.b[0].x],
    [
      [1, 0, 0],
      [0, 1, 0],
    ],
  );
  assert.deepEqual(f.c[0].x.map(Math.round), [0, 1, 0]);
  assert.deepEqual(f.d[0].at, [5, 0, 0]);
  // Several places, in the order that they're written
  const places = (text: string) => part(text).frames.f.map((o) => "at" in o && (o as any).at);
  assert.deepEqual(places("frame f = [[0, 0, 0], [0, 5, 0]] along x"), [
    [0, 0, 0],
    [0, 5, 0],
  ]);
  assert.deepEqual(places("frame a = [1, 0, 0]\nframe f = row([0, 0, 0], [0, 0, 8], count: 2), a"), [
    [0, 0, 0],
    [0, 0, 8],
    [1, 0, 0],
  ]);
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
  fails("b = extrude(polygon([[0, 0], [9, 0], [9, 9], [4, 9], [4, -5], [0, -5]]) on xy, 5)", 1, /crosses itself.*corner 1 .*corner 4/);
  fails("sketch s on xy", 1, /don't know "sketch"/);
  fails("size a = 5\nsize a = 6", 2, /already something called a/);
  fails("rect(5, 5)", 1, /don't know "rect"|didn't expect/);
  assert.throws(() => readAssembly(`assembly "A"\nuse arm\nput amr.foot on [0, 0, 0]`), /called amr.*"arm"/);
  assert.throws(() => readAssembly(`assembly "A"\nuse arm\nuse post\njoint j = fixed(post.a, arm.b)`), /use put/);
});

test("A size has to be the kind of thing that it's used as", () => {
  const part = (text: string) => () => readPart(`part "T"\n${text}`);
  assert.throws(part("size wall = 16 deg\nblock = extrude(rect(40, 40) on xy, wall)"), /length here, and this is an angle/);
  assert.throws(part("block = extrude(rect(40, 5 kg) on xy, 2)"), /length here, and this is a mass/);
  assert.doesNotThrow(
    part(
      "size lean = 15 deg\nlet w = 40 * cos(lean)\nblock = extrude(rect(w, 40) on xy, 2)\nh = hole(block.top, at: [0, 0], d: 5, countersink: [10, 82 deg])",
    ),
  );
  assert.equal(readPart(`part "T"\nsize weighs = 1 kg\nmass weighs`).about.mass, 1000);
});

test("When gusset itself breaks, it says that it's gusset's own fault, and a design's mistake stays the design's", () => {
  let e: unknown;
  try {
    (undefined as unknown as number[])[0].toFixed();
  } catch (x) {
    e = x;
  }
  assert.match(faultIn("a.fem", e).message, /^In a\.fem: gusset itself broke here, at language\.test\.ts:\d+/);
  assert.equal(faultIn("a.fem", new Fault(3, "Not a number")).message, "In a.fem, line 3: Not a number");
});
