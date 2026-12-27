// From whole designs to forces, stresses and lives, against hand sums and published tests.
import { matches } from "../src/language/names.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromFiles } from "../src/design.ts";
import { Motion } from "../src/calc/ride.ts";
import { survey } from "../src/fem/model.ts";
import { modelOf, stress, type Result } from "../src/fem/stress.ts";
import { nameOf, reach } from "../src/geometry/pick.ts";
import { handed, handing } from "../src/fem/handed.ts";

/** Near enough, as a share of the answer. */
const say = (name: string, got: number | undefined, want: number, within = 0.001) => {
  assert.ok(got !== undefined, name);
  const off = want === 0 ? Math.abs(got) : Math.abs(got / want - 1);
  assert.ok(off <= within, `${name}: ${got}, expected ${want}`);
};

test("From a design to its bolts and sizes", async () => {
  // From a real design to its bolts and sizes: a tube that sticks out 500 from a block, which four bolts hold to a wall.
  const design = fromFiles({
    "main.asm": `assembly "Arm"
size wall = 3 within 2..8
use block
use tube = tube(wall: wall)
frame here = [0, 0, 0]
put block.at on here
put tube.at on here
`,
    "block.part": `part "Block"
material "6061-T6"
b = extrude(rect(20, 60, center: [-10, 0]) on xy, 120, both: true)
frame at = [0, 0, 0]
`,
    "tube.part": `part "Tube"
material "Test steel" (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa)
size wall = 3
t = extrude(circle(d: 40) - circle(d: 40 - 2 * wall) on yz, 500)
frame at = [0, 0, 0]
`,
  });
  const found = await survey(design);
  const m = modelOf(
      found,
      `fem "Arm"
let push = 2 * 500 N
gravity off
idealize tube as beam (pieces: 6)
idealize block as block
connect tube to block at [0, 0, 0]: rigid
support block at [-20, 20, 50], [-20, 20, -50], [-20, -20, 50], [-20, -20, -50]: pinned
case "Pushed down"
  load tube at [500, 0, 0]: push down
check strength() > 2`,
    ),
    r = m.solve(),
    top = r.part("block").forces.find((f) => f.from === "a support"),
    I = (Math.PI * (20 ** 4 - 17 ** 4)) / 4;
  say("Arm on a block: stress at its root", r.factor("tube").stress, (1000 * 500 * 20) / I, 0.02);
  say("  the wall holds it up with", top?.F[2], 1000);
  const { feet } = r.stood();
  say(
    "  each top bolt's pull: 520 out, 100 apart, two of them",
    Math.max(...feet.map((f) => Math.abs(f.F[0]))),
    (1000 * 520) / 100 / 2,
    0.01,
  );
});

test("A part's loads, handed over to a solid test", async () => {
  // A square tube welded on a plate: the plate's test must hold it by the tube's walls, on the side where the tube is.
  const design = fromFiles({
    "main.asm": `assembly "Foot"
use tube
use plate
frame here = [0, 0, 0]
put tube.top on here
put plate.under on here
`,
    "tube.part": `part "Tube"
material "6061-T6"
t = extrude(rect(80, 60) - rect(70, 50) on xy, 400)
frame top = [0, 0, 400]
`,
    "plate.part": `part "Plate"
material "6061-T6"
b = extrude(rect(200, 160) on xy, 20)
frame under = [0, 0, 0]
`,
  });
  const found = await survey(design);
  const study = modelOf(
      found,
      `fem "Foot"
gravity off
idealize tube as beam
idealize plate as block
connect tube to plate at plate.under: rigid
support tube at bottom: fixed
case "Push"
  load plate at [90, 0, 20]: 1000 N down
check strength() > 2.5`,
    ).study(),
    {
      parts,
      cases: [r],
    } = handing(study),
    bodies = [...found.bodies.values()],
    body = found.bodies.get("plate")!,
    [{ loads }] = handed(["plate"], body, [{ r, name: "Push" }], parts, bodies, body.matrix),
    tube = loads.find((l) => l.from === "tube")!,
    about = (l: (typeof loads)[number]) => l.moment[1] + l.at![2] * l.force[0] - l.at![0] * l.force[2];
  assert.deepEqual(
    [loads.length, tube.faces.map((f) => nameOf(body.mesh, f, reach(body.mesh, f, tube.at!).at).replace(/\.near.*/, ""))],
    [2, ["b.bottom"]],
  );
  for (const k of [0, 1, 2]) say(`Pushes along ${"xyz"[k]} cancel`, loads[0].force[k] + loads[1].force[k], 0, 0.5);
  say("So do the turns", about(loads[0]) + about(loads[1]), 0, 200);
});

test("A welded tube, pushed to and fro", async () => {
  // A tube welded to a block and pushed to and fro at its end: 30 mm across, 3 mm of wall, 500 long, 500 N.
  // Round parts are measured from their flat facets, which makes them a little weaker than true circles: hence 3%.
  const design = fromFiles({
    "main.asm": `assembly "Post"
use block
use tube
frame here = [0, 0, 0]
put block.at on here
put tube.at on here
`,
    "block.part": `part "Block"
material "mild steel" (density: 7850 kg/m3)
b = extrude(rect(20, 60, center: [-10, 0]) on xy, 60, both: true)
frame at = [0, 0, 0]
`,
    "tube.part": `part "Tube"
material "4130 normalized" (density: 7850 kg/m3)
t = extrude(circle(d: 30) - circle(d: 24) on yz, 500)
frame at = [0, 0, 0]
`,
  });
  const found = await survey(design),
    model = (repeats: string) =>
      modelOf(
        found,
        `fem "Post"
gravity off
idealize tube as beam
idealize block as block
connect tube to block at [0, 0, 0]: rigid, weld 3 mm "E70"
support block at [-20, 0, 0]: fixed
case "Up"
  load tube at [500, 0, 0]: 500 N up
case "Down"
  load tube at [500, 0, 0]: 500 N down
allowance fatigue 0.4 "for this test"
repeats ${repeats}: 200000 times`,
      ).solve(),
    r = model(`"Up", "Down"`);
  const M = 500 * 500,
    bend = (M * 15) / ((Math.PI * (30 ** 4 - 24 ** 4)) / 64),
    throat = 3 * Math.SQRT1_2,
    line = Math.hypot(M / (Math.PI * 15 ** 2), 500 / (Math.PI * 30)) / throat,
    end = 0.4 * 320,
    slope = Math.log(1000) / Math.log((0.9 * 670) / end),
    held = end * 5 ** (1 / slope), // what it bears 200,000 times
    row = (r: Result, kind: string) => r.fatigue().find((f) => f.kind === kind)!,
    weld = r.stood().joints[0].holds[0];
  say("Welded tube: the weld's stress", weld.stress, line, 0.03);
  say("  the weld's factor on breaking", weld.factor, (0.6 * 70 * 6.89476) / line, 0.03);
  say("  the tube's swing, to and fro", row(r, "beam").stress, bend, 0.03);
  say("  the tube's fatigue factor", row(r, "beam").factor, held / bend, 0.03);
  say("  the tube's life", row(r, "beam").life, 5 * (end / bend) ** slope, 0.12);
  say("  the weld's life", row(r, "weld").life, 10 * (36 / (2 * line)) ** 3, 0.05);
  const one = row(model(`"Up"`), "beam");
  say("  pushed one way only: modified Goodman", one.factor, 1 / (bend / 2 / held + bend / 2 / 670), 0.03);
});

test("A spring under a wheel, and a drop", async () => {
  // A straight, undamped spring under a wheel: how far it sinks, and what a drop does, have exact answers.
  const rows = Array.from({ length: 41 }, (_, i) => ({
      at: i,
      ground: i * 5,
      springs: [{ name: "coil", long: 300 - i * 2.5, rate: 40, free: 300, damper: 0, push: 0 }], // it moves half as far
    })),
    m = new Motion("wheel.contact", { name: "travel", does: "slides", at: 0, free: false }, rows),
    k = 40 * 0.5 ** 2,
    W = 60 * 9.80665,
    h = 80;
  say("Spring at half the wheel's travel: sinks", m.rest(60).s, W / k, 1e-6);
  say("  dropped 80 mm: most force", m.land(60, h).force, W * (1 + Math.sqrt(1 + (2 * h * k) / W)), 0.002);
});

test("Names reach nested parts", async () => {
  // Names reach parts in an assembly inside this one, and a list or a star never skips them.
  const fits: [pattern: string, name: string, want: number][] = [
    ["*", "lower.front", 1],
    ["lower.*", "lower.sleeves[1]", 1],
    ["lower.sleeves", "lower.sleeves[1]", 1],
    ["leg*", "legs[0]", 1],
    ["rail, leg", "leg[2]", 1],
    ["lower.*", "upper.front", 0],
    ["leg", "legs", 0],
  ];
  for (const [pattern, name, want] of fits) say(`Name: ${pattern} fits ${name}`, matches(pattern, name) ? 1 : 0, want);
});

test("Two locked links bow out as one", async () => {
  // Two links end to end, locked in a line, bow out as one long column: 4 times sooner than either would alone. With a pin in
  // place of the lock they fold up, and must not get a factor. A thick end mustn't count as thin all the way.
  const link = `part "Link"
material "Test steel" (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa, ultimate: 400 MPa)
l = extrude(rect(20, 30) on yz, 1000)
frame a = [0, 0, 0]
frame b = [1000, 0, 0]
`,
    design = fromFiles({
      "main.asm": `assembly "Links"
use near = link
use far = link
frame here = [0, 0, 0]
put near.a on here
joint b = revolute(near.b, far.a, 0..90 deg, at: 0 deg)
`,
      "link.part": link,
    }),
    found = await survey(design);
  const text = (how: string, where = "[1000, 0, 0]") => `fem "Links"
gravity off
idealize near, far as beam
connect near to far at ${where}: ${how}
support near at [0, 0, 0]: hinge about z
support far at [2000, 0, 0]: hold y, z
case "Squeezed"
  load far at [2000, 0, 0]: 5 kN toward -x
check strength() > 2
check breaking() > 1.5`,
    m = (how: string, where?: string) => modelOf(found, text(how, where)),
    euler = (Math.PI ** 2 * 200000 * ((30 * 20 ** 3) / 12)) / 2000 ** 2,
    // a real strut starts a little crooked: curve b of EN 1993-1-1
    curve = (load: number, yields: number) => {
      const slim = Math.sqrt(yields / load),
        half = (1 + 0.34 * (slim - 0.2) + slim ** 2) / 2;
      return yields / (half + Math.sqrt(half ** 2 - slim ** 2));
    },
    r = m("rigid").solve(),
    [strength, breaking] = r.checks();
  say("Two locked links bow out as one", r.stood().bows.factor, euler / 5000, 0.01);
  say("  with a crooked start", strength.value, curve(euler, 250 * 600) / 5000, 0.01);
  say("  and that is why the check fails", !strength.ok && strength.where?.why === "buckling" ? 1 : 0, 1);
  say("  breaking counts it too", breaking.value > strength.value && breaking.value < euler / 5000 ? 1 : 0, 1);
  let told = "";
  try {
    m("hinge about z").solve().checks();
  } catch (e) {
    told = (e as Error).message;
  }
  say("  with a pin there it can fold, so it gets no factor", /isn't held/.test(told) ? 1 : 0, 1);
  try {
    m("rigid", "[1000, 500, 0], [1000, -700, 0]").solve();
  } catch (e) {
    told = (e as Error).message;
  }
  say("  every misplaced joint is named at once", (told.match(/mm away/g) ?? []).length >= 2 ? 1 : 0, 1);
});

test("Real tubes, squeezed until they failed", async () => {
  // Real tubes, squeezed until they failed: Linzell and others, Engineering Structures, 2003, on manufactured steel circular tubes.
  // 127 mm across and 1.9 m long, on knife edges. (I could read the size of the first only, and took the others to be the same.)
  // The prediction should fall between where each began to give and where it failed.
  const tube = async (wall: number, yields: number, E: number, off: number, sideways = 0) => {
    const design = fromFiles({
        "main.part": `part "Tube"
material "Tested steel" (density: 7850 kg/m3, modulus: ${E} MPa, yield: ${yields} MPa, ultimate: ${yields * 1.1} MPa)
t = extrude(circle(d: 127) - circle(d: 127 - 2 * ${wall}) on yz, 1900)
`,
      }),
      found = await survey(design);
    const [name] = [...found.bodies.keys()];
    const r = modelOf(
      found,
      `fem "Tube"
gravity off
idealize ${name} as beam (pieces: 24)
support ${name} at [0, 0, 0]: hinge about y
support ${name} at [1900, 0, 0]: hold y, z
case "Squeezed"
  load ${name} at [1900, 0, 0]: 100 kN toward -x
  load ${name} at [1900, 0, 0]: ${off * 100} N m about y
  load ${name} at [0, 0, 0]: ${off * 100} N m about -y
  load ${name} at [950, 0, 0]: ${sideways || 1e-9} kN down
check strength() > 1`,
    ).solve();
    return { kN: r.factor(name).factor * 100, bow: r.stood().bows.factor * 100 };
  };
  for (const [name, wall, yields, E, off, began, failed] of [
    ["straight, 3.2 mm wall", 3.17, 510, 207000, 0, 400, 556],
    ["straight, 6.4 mm wall", 6.35, 551, 202000, 0, 979, 1112],
    ["51 mm off center, 3.2 mm wall", 3.2, 506, 207000, 50.8, 178, 267],
    ["51 mm off center, 6.3 mm wall", 6.3, 551, 202000, 50.8, 356, 534],
    ["25 mm off center, 6.3 mm wall", 6.3, 551, 202000, 25.4, 534, 667],
  ] as const) {
    const { kN } = await tube(wall, yields, E, off);

    assert.ok(kN > began * 0.97 && kN < failed, `${name}: ${kN} kN`);
  }
  // Squeezed and pushed sideways at once: the middle bends W L / 4 x tan(u) / u, with u = pi / 2 x sqrt(P / Euler's load)
  const wall = 3.17,
    d = 127 - 2 * wall,
    A = (Math.PI / 4) * (127 ** 2 - d ** 2),
    I = (Math.PI / 64) * (127 ** 4 - d ** 4),
    W = 40,
    r = await tube(wall, 510, 207000, 0, W),
    f = r.kN / 100,
    u = (Math.PI / 2) * Math.sqrt(r.kN / r.bow),
    slim = Math.sqrt((510 * A) / (r.bow * 1000)),
    crooked = ((0.34 * (slim - 0.2) * f * 1e5) / A) * (1 / (1 - r.kN / r.bow)),
    stress = (f * 1e5) / A + ((((f * W * 1000 * 1900) / 4) * Math.tan(u)) / u / I) * 63.5 + crooked;
  say("Squeezed and pushed sideways: just at its strength", stress, 510, 0.015);
});

test("A skeleton's points, and allowances", async () => {
  // A skeleton holds points and no solid, here one level down. A load on its point follows the design's size. Allowances for one
  // part or one material count there alone, and a joint's stiffness can come from the table by name.
  const bar = `part "Bar"
material "Test steel" (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa)
size long = 500
b = extrude(rect(20, 20) on yz, long)
frame near = [0, 0, 0]
`,
    at = async (long: number, lines = "") => {
      const design = fromFiles({
          "main.asm": `assembly "Top"
use arm = arm(long: ${long})
`,
          "arm.asm": `assembly "Arm"
size long = 500
use skeleton = skeleton(long: long)
use bar = bar(long: long)
put bar.near on skeleton.root
`,
          "skeleton.part": `part "Skeleton"
size long = 500
frame root = [0, 0, 0]
frame tip = [long, 0, 0]
`,
          "bar.part": bar,
        }),
        found = await survey(design);
      return modelOf(
        found,
        `fem "Arm"
gravity off
idealize arm.bar as beam
support arm.bar at arm.skeleton.root: fixed
${lines}
case "Tip"
  load arm.bar at arm.skeleton.tip: 100 N down
check strength() > 1`,
      )
        .solve()
        .factor().factor;
    };
  const plain = (long: number) => 250 / ((100 * long * 6) / 20 ** 3);
  say("A load on a nested skeleton's point", await at(500), plain(500), 0.01);
  say("  follows when the size changes", await at(800), plain(800), 0.01);
  say("An allowance for one part", await at(500, 'allowance(arm.bar) 0.5 "Weld heat"'), plain(500) / 2, 0.01);
  say("  and for one material", await at(500, 'allowance("Test steel") 0.8 "Rough bar"'), plain(500) * 0.8, 0.01);
});

test("How a bar swings by itself, against the textbook", async () => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-")),
    put = (name: string, text: string) => writeFileSync(join(folder, name), text);
  put("main.asm", `assembly "Mast"\nuse bar\nuse lump\nput bar.root on [0, 0, 0]\nput lump.at on bar.tip`);
  put(
    "bar.part",
    `part "Bar"\nmaterial "mild steel"\nb = bar([[0, 0, 0], [1000, 0, 0]], rect(20, 40), up: z)\nframe root = [0, 0, 0]\nframe tip = [1000, 0, 0]`,
  );
  put("lump.part", `part "Lump"\nmaterial "mild steel"\nmass 5 kg\nb = extrude(rect(20, 40) on yz, 0.5)\nframe at = [0, 0, 0]`);
  const lowest = async (text: string) => {
      put(
        "a.fem",
        `fem "Bar"\nidealize bar as beam (pieces: 30)\n${text}\ngravity off\ncase "x"\n  load bar: 10 N down\ncheck frequency() > 1 Hz`,
      );
      const { cases } = (await stress(folder)).solve();
      return cases[0].swings!.map((s) => s.hz);
    },
    near = (got: number, want: number, by: number) => assert.ok(Math.abs(got / want - 1) < by, `${got} Hz, expected ${want}`),
    E = 200e9,
    line = 7850 * 0.02 * 0.04, // kg for each m
    [weak, strong] = [(0.04 * 0.02 ** 3) / 12, (0.02 * 0.04 ** 3) / 12],
    hz = (k: number, I: number) => (k * Math.sqrt((E * I) / line)) / (2 * Math.PI);
  const held = await lowest("ignore lump\nsupport bar at bar.root: fixed");
  // Its first two ways about each side: 1.875 and 4.694, squared
  near(held[0], hz(3.516, weak), 0.005);
  near(held[1], hz(3.516, strong), 0.005);
  near(held[2], hz(22.034, weak), 0.01);
  const rested = await lowest("ignore lump\nsupport bar at bar.root: hold x, y, z, turn x\nsupport bar at bar.tip: hold y, z");
  near(rested[0], hz(Math.PI ** 2, weak), 0.005);
  // A weight on the tip, with 33/140 of the bar's own: Rayleigh's sum
  const tipped = await lowest("idealize lump as block\nconnect bar to lump: rigid\nsupport bar at bar.root: fixed");
  near(tipped[0], Math.sqrt((3 * E * weak) / (5 + (33 / 140) * line)) / (2 * Math.PI), 0.01);
});
