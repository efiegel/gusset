// Hand sums: their units, their free bodies, and the handbook, whose examples were each worked out another way as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { build, openDesign } from "../src/design.ts";
import { solve } from "../src/fem/solid.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calc, proven, type Sheet } from "../src/calc/calc.ts";
import { handbook } from "../src/calc/rules.ts";
import { SECTIONS, section } from "../src/language/sections.ts";
import { edgesOf } from "../src/language/shapes.ts";
import { figures, filled } from "../src/fem/measure.ts";

const sheet = (text: string, more: Record<string, string> = {}): Promise<Sheet> => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, own] of Object.entries({ "a.calc": `calc "T"\n${text}`, ...more })) writeFileSync(join(folder, name), own);
  return calc(folder, "a");
};
const got = async (text: string, more?: Record<string, string>): Promise<Record<string, string | boolean>> =>
  Object.fromEntries(
    (await sheet(text, more)).rows.flatMap((r): [string, string | boolean][] =>
      r.is === "sum" ? [[r.name, r.got]] : r.is === "check" ? [[r.text, r.ok]] : [],
    ),
  );
const fails = (text: string, says: RegExp) => assert.rejects(sheet(text), says);

test("The handbook's examples", () => {
  const rules = handbook();
  for (const r of rules.values()) {
    assert.ok(r.examples.length, `${r.name} has no example`);
    for (const p of proven(r, rules)) assert.ok(p.ok, p.text);
  }
});

test("Sums keep their units", async () => {
  const v = await got(`let power = 1.5 kW
let twist = power / 300 rpm as N m
let same = 100 lb * 1 ft as N m
let half = 1/2 in + 12.7 mm as in
let stress = 32 * 20 N m / (pi * (20 mm)^3) as MPa
let root = sqrt(16 mm2)
let turns = 10 h * 60 rpm / 1 rev as number
check twist within 47..48 N m
check 2 kN < 1900 N`);
  assert.deepEqual(v, {
    power: "1500 W",
    twist: "47.75 N m",
    same: "135.6 N m",
    half: "1 in",
    stress: "25.46 MPa",
    root: "4 mm",
    turns: "36000",
    "twist within 47..48 N m": true,
    "2 kN < 1900 N": false,
  });
  await fails("let a = 2 kN + 3 mm", /Adding these makes no sense/);
  await fails("let a = 2 kN as mm", /can't be written in mm/);
  await fails("let a = weight(shaft)", /needs a design/);
  await fails("let a = bearing_life(load: 2 mm, rating: 5 kN, speed: 10 rpm)", /wants load in N/);
  await fails("let a = bearing_lif(load: 2 mm)", /Did you mean "bearing_life"/);
});

test("A body in balance, and what it carries inside", async () => {
  const s = await sheet(`body shaft
  force rope = [0, 0, -1 kN] at [60 mm, 0, 0]
  moment drive = [40 N m, 0, 0] at [60 mm, 0, 0]
  unknown left at [0, 0, 0] along x, y, z
  unknown right at [150 mm, 0, 0] along y, z
  unknown moment brake at [200 mm, 0, 0] about x
cut c = shaft at [60 mm, 0, 0] along x
check left[2] within 599..601 N
check size(right) within 399..401 N
check c.bend within 35.9..36.1 N m
check c.twist within 39..41 N m
check c.shear within 599..601 N`);
  for (const r of s.rows) if (r.is === "check") assert.ok(r.ok, `${r.text}: ${r.got}`);
  // One support too many, and one too few
  await fails(
    "body b\nforce f = [0, 0, -1 kN] at [1 m, 0, 0]\nunknown p at [0, 0, 0] along z\nunknown q at [1 m, 0, 0] along z\nunknown r at [2 m, 0, 0] along z",
    /Balance alone can't find r/,
  );
  await fails(
    "body b\nforce f = [0, 0, -1 kN] at [1 m, 0, 0]\nunknown p at [0, 0, 0] along z",
    /turning about y: 1.00e\+3 N m is left over/,
  );
});

test("A rule of one's own, and a rule used where it doesn't hold", async () => {
  const own = {
    "shop.handbook": `handbook "Ours"\nrule bend_least "Our brake"\n  source "Shop notes"\n  takes thick: mm\n  columns r\n  row 1 mm: 1 mm\n  row 3 mm: 5 mm\n  gives r`,
  };
  assert.equal((await got("let a = bend_least(thick: 2 mm).r", own)).a, "3 mm");
  await assert.rejects(sheet("let a = bend_least(thick: 9 mm)", own), /no row for thick = 9 mm. It runs from 1 mm to 3 mm/);
  assert.match(
    (await sheet("let n = bearing_life(load: 9 kN, rating: 10 kN, speed: 100 rpm)")).outside[0],
    /only holds for load < rating \/ 2/,
  );
});

test("On real parts: their points, sizes, weights and cuts, and next to a structural model", async () => {
  const v = await got(
    `let w = weight(arm)
let long = distance(arm.root, arm.tip)
let s = section(arm, at: [50 mm, 0, 0], along: x)
let hand = beam_end(load: 100 N + 3 / 8 * w, long: long, E: material(arm).modulus, I: s.I)
let fea = solved(arm)
check fea.moves / hand.moves within 0.99..1.01
check fea.stress / ((100 N + w / 2) * long / s.Z) within 0.98..1.01
check arm.deep within 19.9..20.1 mm`,
    {
      "main.asm": `assembly "T"\nuse arm\nput arm.root on [0, 0, 0]`,
      "arm.part": `part "Arm"\nsize long = 400\nsize deep = 20\nmaterial "mild steel"\nbar = extrude(rect(10, deep) on yz, long)\nframe root = [0, 0, 0]\nframe tip = [long, 0, 0]`,
      "a.fem": `fem "T"\nidealize arm as beam\ncase "Push"\n  support arm at arm.root: fixed\n  load arm at arm.tip: 100 N down`,
    },
  );
  assert.equal(v.w, "6.159 N");
  assert.equal(v.long, "400 mm");
  for (const [k, ok] of Object.entries(v)) if (typeof ok === "boolean") assert.ok(ok, `${k} ${v.hand} ${v.fea}`);
});

test("Standard sections weigh what their names say, and twist as their tables do", () => {
  const cut = (name: string) => figures(filled(edgesOf(section(name)!))!);
  // A992's 0.2836 lb/in3. The fillets aren't drawn, so they come out a little light.
  const named = SECTIONS.flatMap((name) => (/^[WC][\d.]+x([\d.]+)$/.exec(name) ? [[name, Number(name.split("x")[1])] as const] : []));
  assert.ok(named.length > 12);
  for (const [name, lb] of named) {
    const own = (cut(name).A / 25.4 ** 2) * 12 * 0.2836;
    assert.ok(own > 0.93 * lb && own < 1.03 * lb, `${name} weighs ${own.toFixed(1)} lb/ft`);
  }
  // Twisting constants from the AISC manual, in4
  for (const [name, J] of Object.entries({ "HSS 4x4x1/4": 12.8, "HSS 4x4x1/8": 6.91, "HSS 8x8x3/8": 160 })) {
    const own = cut(name).J / 25.4 ** 4;
    assert.ok(Math.abs(own / J - 1) < 0.03, `${name}: ${own.toFixed(2)}, and the table says ${J}`);
  }
});

test("A shoulder in the handbook, next to the solid solver", async () => {
  // Peterson's curves came from bent and twisted models of plastic, and lie a little on the careful side
  const part = `part "Step"\nmaterial "mild steel"\nbody = revolve(polygon([[-60, 0], [-60, 15], [0, 15], [0, 10], [60, 10], [60, 0]]) on xz, about: x)\nsoft = fillet(edges(concave), 2)`,
    load = (way: string) => `  load body.left: 50 N m about [${way.replace("1", "-1")}]\n  load body.right: 50 N m about [${way}]\n`,
    folder = mkdtempSync(join(tmpdir(), "gusset-"));
  writeFileSync(join(folder, "main.part"), part);
  writeFileSync(join(folder, "a.stress"), `stress "T"\ncase "Bend"\n${load("0, 1, 0")}case "Twist"\n${load("1, 0, 0")}`);
  const design = openDesign(folder),
    { look } = await solve(design, await build(design), "a");
  const v = await got(`let bend = 32 * 50 N m / (pi * (20 mm)^3) * shoulder_bend(step: 1.5, r: 2 mm, d: 20 mm)
let twist = sqrt(3) * 16 * 50 N m / (pi * (20 mm)^3) * shoulder_twist(step: 1.5, r: 2 mm, d: 20 mm)`);
  for (const [k, name] of ["bend", "twist"].entries()) {
    const share = look.found[k].peak / parseFloat(v[name] as string);
    assert.ok(share > 0.9 && share < 1.03, `${name}: ${share.toFixed(3)} of the handbook's`);
  }
});

test("A guess is tried at both ends", async () => {
  const s = await sheet(`let load = guess 30..150 lb "Nobody has measured it"
let known = 2 in
let bend = load * known as in lb
check bend < 200 in lb
check bend < 400 in lb
check bend < 10 in lb
let thick = known / 4 as in`);
  const [low, bend, some, all, none, thick] = [0, 2, 3, 4, 5, 6].map((i) => s.rows[i] as any);
  assert.match(low.got, /133.4 N to 667.2 N/);
  assert.equal(bend.got, "60 in lb to 300 in lb");
  assert.deepEqual([some.ok, some.on], [false, ["load"]]);
  assert.deepEqual([all.ok, all.on, none.ok, none.on], [true, undefined, false, undefined]);
  assert.equal(thick.got, "0.5 in");
  assert.deepEqual(
    s.guesses.map((g) => g.name),
    ["load"],
  );
  assert.equal((s.values.get("bend") as any).is, "range");
  assert.ok(Math.abs((s.values.get("known") as any).n - 0.0508) < 1e-9);
  await fails("let a = guess 3 lb", /A guess is a range/);
  await fails("let a = 3..5 lb", /Is a a guess\?/);
});

test("A square inch is a square inch, however it's written", async () => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  writeFileSync(
    join(folder, "a.calc"),
    `calc "Areas"\nlet a = 0.9 in^2 as in2\nlet b = 0.9 in2 as in2\nlet c = (0.9 in)^2 as in2\nlet p = 100 lb/in^2 as psi`,
  );
  const { rows } = await calc(folder, "a");
  assert.deepEqual(
    rows.map((r) => "got" in r && r.got),
    ["0.9 in2", "0.9 in2", "0.81 in2", "100 psi"],
  );
});

test("What passes between two parts, from the structural model, and a part's own material", async () => {
  const v = await got(`let f = solved(arm, post).force\nlet gives = material(arm).yield`, {
    "main.asm": `assembly "T"\npose up(swing: 5 deg)\nuse post "It stands first"\nuse arm\njoint swing = revolute(post.pin, arm.root, -10..10 deg, at: 0 deg)`,
    "post.part": `part "Post"\nmaterial "mild steel"\nb = extrude(rect(20, 20, center: [-10, 0]) on xy, -20..10)\nframe pin = [0, 0, 0] along -y`,
    "arm.part": `part "Arm"\nmaterial "special" (density: 7850 kg/m3, modulus: 200 GPa, yield: 777 MPa)\nbar = extrude(rect(10, 20) on yz, 400)\nframe root = [0, 0, 0] along -y\nframe tip = [400, 0, 0]`,
    "a.fem": `fem "T"\nidealize arm as beam\nidealize post as block\ngravity off\nsupport post at bottom: fixed\nconnect arm to post at arm.root: rigid\ncase "Push"\n  load arm at arm.tip: 100 N down`,
  });
  assert.deepEqual([v.f, v.gives], ["100 N", "777 MPa"]);
});

test("An angle's figures are about its legs, as the tables have them, and 0 is nothing in any unit", async () => {
  // AISC, L2x2x3/16: I = 0.271 in4, S = 0.188 in3
  const v = await got(
    `let a = section("L 2x2x3/16")\nlet I = a.I as in4\nlet Z = a.Z as in3\nlet m = max(0, 5 N m) / 2 m\nlet none = max(0, -5 N m) / 2 m as N\nlet up = atan2(3 mm, 4 mm)`,
  );
  assert.ok(Math.abs(parseFloat(`${v.I}`) / 0.271 - 1) < 0.01 && Math.abs(parseFloat(`${v.Z}`) / 0.188 - 1) < 0.015, `${v.I}, ${v.Z}`);
  assert.deepEqual([v.m, v.none, v.up], ["2.5 N", "0 N", "36.87 deg"]);
});

test("The moment that passes between two parts is about the middle of where they join", async () => {
  const v = await got(`let j = solved(arm, post)\nlet f = j.force\nlet m = j.moment`, {
    "main.asm": `assembly "T"\nuse post\nuse arm\nput arm.root on [0, 0, 0]`,
    "post.part": `part "Post"\nmaterial "mild steel"\nb = extrude(rect(20, 20, center: [-10, 0]) on xy, -10..10)`,
    "arm.part": `part "Arm"\nmaterial "mild steel"\nbar = extrude(rect(10, 20) on yz, 400)\nframe root = [0, 0, 0]\nframe tip = [400, 0, 0]`,
    "a.fem": `fem "T"\nidealize arm as beam\nidealize post as block\ngravity off\nsupport post at bottom: fixed\nconnect arm to post at arm.root: rigid\ncase "Push"\n  load arm at arm.tip: 100 N down`,
  });
  assert.deepEqual([v.f, v.m], ["100 N", "40 N m"]);
});
