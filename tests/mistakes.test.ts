// What's said about a design with more than one mistake in it, and the ways of writing things that designers reach for.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { calc } from "../src/calc/calc.ts";
import { build, fromFiles, openDesign, type Built } from "../src/design.ts";
import { solve } from "../src/fem/solid.ts";
import { stress } from "../src/fem/stress.ts";
import { fastener } from "../src/handbook/bolts.ts";
import { allOf, type Fault } from "../src/language/words.ts";

const said = (work: Promise<unknown>) =>
  work.then(
    () => assert.fail("Nothing was wrong."),
    (e) => allOf(e),
  );
const part = (body: string) => `part "P"\nunits mm\nmaterial "6061-T6"\n${body}`,
  plate = part("b = extrude(rect(40, 40) on xy, 5)\nframe low = [0, 0, 0]\nframe top = [0, 0, 5]"),
  asm = (body: string) => `assembly "A"\nunits mm\n${body}`;
const at = (list: string[]) => list.map((l) => /^In ([\w.]+, line \d+)/.exec(l)?.[1]);
const folder = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "mistakes-"));
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  return dir;
};

test("Every file's mistakes are said at once", async () => {
  const list = await said(
    build(
      fromFiles({
        "main.asm": asm(
          `use a = one\nuse b = two\nuse c = plate\nput c.low on [0, 0, 0]\nput c.middle on [0, 0, 0]\nlet v = nothere + 1\nput a.f at b.f`,
        ),
        "one.part": part("let q = missing * 2\nb = extrude(rect(10, 10) on xy, 5)\nc = extrude(rect(10 10) on xy, 5)"),
        "two.part": part("b = extrude(rect(10, 10) on xy, 5)\nsoft = fillet(edges(b.top, b.sides), 40)"),
        "plate.part": plate,
      }),
    ),
  );
  assert.deepEqual(at(list).sort(), [
    "main.asm, line 7",
    "main.asm, line 8",
    "main.asm, line 9",
    "one.part, line 4",
    "one.part, line 6",
    "two.part, line 5",
  ]);
});
test("What only follows from a mistake isn't said", async () => {
  const list = await said(
    build(
      fromFiles({
        "main.asm": asm(
          `size wide = 3 zork\nlet half = wide / 2\nuse a = plate\nuse b = bad\nput a.low on [half, 0, 0]\nput b.low on a.top\njoint j = revolute(a.top, b.low, 0..90 deg)\npose up(j: 20 deg)\noverlap a, b "Glued"`,
        ),
        "plate.part": plate,
        "bad.part": part("b = extrude(rect(nope, 4) on xy, 5)\nc = cut(circle(d: 3) on b.top)\nframe low = axis(c, b.top)"),
      }),
    ),
  );
  assert.deepEqual(at(list), ["main.asm, line 3", "bad.part, line 4"]);
});
test("A sheet says all of its own, and leaves out what hangs on them", async () => {
  const dir = folder({
    "s.calc": `calc "S"\nlet a = 3 zork\nlet b = a * 2\nlet c = 2 m + 3 N\nlet d = c / 2\nlet e = nope\ncheck d < 4 m`,
  });
  assert.deepEqual(at(await said(calc(dir, "s"))), ["s.calc, line 2", "s.calc, line 4", "s.calc, line 6"]);
});
test("So does a structural model", async () => {
  const dir = folder({
    "main.asm": asm("use a = plate\nuse b = plate\nput a.low on [0, 0, 0]\nput b.low on a.top"),
    "plate.part": plate,
    "m.fem": `fem "M"\nidealize a, b as plate\nconnect a to b at a.nose: rigid\nsupport a at low: pinned, slides along q\nsupport a at feet: fixed\ncase "Push"\n  load b at b.top: 20 N sideways`,
  });
  const e = await stress(dir, "m")
    .then((m) => m.solve())
    .catch((e) => e);
  assert.deepEqual(
    [e, ...e.more].map((f: Fault) => f.line),
    [7, 4, 3, 5],
  );
});

test("Powers and units as people write them", async () => {
  const dir = folder({ "s.calc": `calc "S"\nlet a = (12 mm)^3 as mm^3\nlet b = (12 mm)^3 as mm3\nlet v = 60 ml\nlet w = 100 gf` }),
    { values } = await calc(dir, "s"),
    n = (k: string) => (values.get(k) as { n: number }).n;
  assert.equal(n("a"), n("b"));
  assert.ok(Math.abs(n("v") - 60e-6) < 1e-12);
  assert.ok(Math.abs(n("w") - 0.980665) < 1e-9);
});
test("Several parts that share room, and several put in one place", async () => {
  const built = await build(
    fromFiles({
      "main.asm": asm(`use a = plate\nuse b = plate\nuse c = plate\nput a.low, b.low, c.low on [0, 0, 7]\noverlap a, b, c "One casting"`),
      "plate.part": plate,
    }),
  );
  assert.deepEqual(
    built.bodies.map((b) => b.matrix[14]),
    [7, 7, 7],
  );
  assert.deepEqual(
    built.overlaps.map((o) => `${o.a} ${o.b}`),
    ["a b", "a c", "b c"],
  );
});
test("The design's own sizes, as a part's are written", async () => {
  const dir = folder({
      "main.asm": asm("size reach = 300\nuse a = plate\nput a.low on [0, 0, 0]"),
      "plate.part": plate,
      "s.calc": `calc "S"\nlet r = main.reach * 2`,
    }),
    built: Built = await build(openDesign(dir));
  assert.equal(((await calc(dir, "s", built)).values.get("r") as { n: number }).n, 0.6);
});
test("A list is scaled from either side", async () => {
  const at = async (p: string) =>
    (await build(fromFiles({ "main.part": part(`b = extrude(rect(10, 10) on xy, 5)\nframe f = ${p}`) }))).bodies[0].frames.f[0].at;
  assert.deepEqual(await at("2 * [1, 2, 3]"), [2, 4, 6]);
  assert.deepEqual(await at("[2, 4, 6] / 2"), [1, 2, 3]);
});
test("A bolt's length changes nothing about its strength", () => {
  for (const [long, plain] of [
    ["M6x30 8.8", "M6 8.8"],
    ["M6 x 30 8.8", "M6 8.8"],
    ["M4 x 40", "M4"],
    ["M8 x 1 x 40 10.9", "M8x1 10.9"],
    ["1/4-20 x 1 1/2 grade 5", "1/4-20 grade 5"],
  ])
    assert.deepEqual(fastener(long), fastener(plain), long);
  assert.equal(fastener("M8x1")!.pitch, 1);
  assert.equal(fastener("M8x1.25")!.pitch, 1.25);
});
test("A linkage whose parts are stacked wrongly on a pin says by how much, and that puts it right", async () => {
  const link = (shift: string) =>
    build(
      fromFiles({
        "main.asm": asm(`use a = bar\nuse b = bar\nuse c = bar\nuse d = bar\nput a.one on [0, 0, 0]
joint j1 = revolute(a.two, b.one, at: 80 deg, free: true)\njoint j2 = revolute(b.two, c.one, at: 100 deg, free: true)
joint j3 = revolute(c.two, d.one, at: 80 deg, free: true)\nclose j4 = revolute(a.one + [0, 0, ${shift}], d.two, free: true)`),
        "bar.part": part("b = extrude(rect(50, 10) on xy, 5)\nframe one = [-20, 0, 0]\nframe two = [20, 0, 0]"),
      }),
    );
  const [line] = await said(link("-8"));
  assert.match(line, /stays 8 mm apart, all of it along the pin.*Move a\.one by \[0, 0, 8\] in its own axes/);
  await link("-8 + 8");
});
test("A frame can have the name of what it marks", async () => {
  const body = (more = "") =>
      part(
        `size high = 12\nb = extrude(rect(40, 40) on xy, high)\npin = hole(b.top, at: [5, 0], d: 6)\nframe high = [0, 0, high]\nframe pin = axis(pin, b.top)\nframe far = [0, 0, high * 2]${more}`,
      ),
    built = await build(
      fromFiles({ "main.asm": asm("use a = plate\nuse b = plate\nput a.high on [0, 0, 0]\nput b.pin on a.pin"), "plate.part": body() }),
    );
  const [a] = built.bodies;
  assert.deepEqual(a.frames.high[0].at, [0, 0, 12]);
  assert.deepEqual(a.frames.far[0].at, [0, 0, 24]);
  assert.deepEqual(
    a.frames.pin[0].at.map((v) => +v.toFixed(6)),
    [5, 0, 12],
  );
  const [line] = await said(build(fromFiles({ "main.part": body("\nframe pin = [0, 0, 0]") })));
  assert.match(line, /already something called pin/);
});
test("One name that's missing on several lines is one mistake", async () => {
  const dir = folder({ "s.calc": `calc "S"\nlet a = nope\nlet b = nope * 2\nlet c = 3 zork` });
  const list = await said(calc(dir, "s"));
  assert.equal(list.length, 2);
  assert.match(list.join("\n"), /line 2: Nothing here is called nope.* The same on line 3\./);
});
test("A sheet with a hyphen in its name can be read", async () => {
  const sheet = `calc "L"\nlet push = 20 N`,
    read = (sum: string) => folder({ "rack-loads.calc": sheet, "s.calc": `calc "S"\nlet a = ${sum}` });
  assert.equal(((await calc(read("rack_loads.push * 2"), "s")).values.get("a") as { n: number }).n, 40);
  assert.match((await said(calc(read("2 * rack-loads.push"), "s")))[0], /A hyphen is a minus here.*rack_loads\.push/);
});
test("A structural model's mistake is said to be in it, and not in the solid test that reads it", async () => {
  const dir = folder({
    "main.part": plate,
    "m.fem": `fem "M"\nidealize main as plate\nsupport main at nowhere: fixed\ncase "Push"\n  load main at top: 20 N down`,
    "t.stress": `stress "T"\nsupport b.bottom: fixed\nloads from m`,
  });
  const design = openDesign(dir);
  await assert.rejects(async () => solve(design, await build(design), "t"), /In m\.fem, line 3/);
});
test("A height that's just at its limit holds", async () => {
  const dir = folder({
      "main.part": part("size high = 965.2\nb = extrude(rect(40, 40) on xy, high)"),
      "s.calc": `calc "S"\nunits in\ncheck high() within 32..38 in\ncheck high() within 32..37.999 in`,
    }),
    { rows } = await calc(dir, "s", await build(openDesign(dir)));
  assert.deepEqual(
    rows.flatMap((r) => (r.is === "check" ? [r.ok] : [])),
    [true, false],
  );
});
