import { review } from "../src/review/review.ts";
import { altered } from "../src/altered.ts";
// Solid parts: against answers that are known, against CalculiX, and that it owns up when it isn't sure. How the rest was checked is in validation/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, exact, fromFiles, openDesign, type Body } from "../src/design.ts";
import { engine } from "../src/geometry/engine.ts";
import { nameOf, pick, reach } from "../src/geometry/pick.ts";
import { look, type Limits } from "../src/solid/look.ts";
import { pins, push, type Load } from "../src/solid/loads.ts";
import { mesher } from "../src/solid/mesh.ts";
import { MID, tidied, type Mesh } from "../src/solid/shape.ts";
import { Growing } from "../src/solid/grow.ts";
import { Levels, room } from "../src/solid/levels.ts";
import { prepare } from "../src/solid/solve.ts";
import { land } from "../src/fem/handed.ts";
import { ready, solve as judge } from "../src/fem/solid.ts";

const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got / want - 1) <= within, `${what}: ${got}, expected ${want}`);
const made = async (text: string) => (await build(fromFiles({ "main.part": `part "P"\nmaterial "mild steel"\n${text}\n` }))).bodies[0];
/** What the solver needs to know of a part. */
const shapeOf = async ({ key, name, mesh: { faces }, solid: { volume, low, high } }: Body) => {
  const k = await engine();
  return { name, faces, volume, low, high, brep: k.toBREP(k.fromBREPBinary(exact(key))) };
};
const solve = async (body: Body, loads: Load[], held: string[] = [], limits: Limits = {}, ways = [0, 1, 2]) =>
  look(
    await shapeOf(body),
    { E: 200000, nu: 0.3 },
    [{ name: "one", loads }],
    held.flatMap((f) => pick(body.mesh, f)).map((face) => ({ face, ways })),
    limits,
  );
const pull = (body: Body, newtons: number): Load[] =>
  [
    ["b.left", -newtons],
    ["b.right", newtons],
  ].map(([f, n]) => ({ faces: pick(body.mesh, f as string), force: [n as number, 0, 0], moment: [0, 0, 0] }));
/** A bar 10 thick that steps from 60 wide down to 40, with a fillet at the step. */
const step = (r: number) =>
  `b = extrude(polygon([[-80, -30], [0, -30], [0, -20], [80, -20], [80, 20], [0, 20], [0, 30], [-80, 30]]${r ? `, corner: [0, 0, ${r}, 0, 0, ${r}, 0, 0]` : ""}) on xy, 10)`;

test("A plate pulled past its hole", async () => {
  const body = await made("b = extrude(rect(200, 100) on xy, 10)\nc = hole(b.top, at: [0, 0], d: 20)"),
    {
      found: [f],
    } = await solve(body, pull(body, 10000));
  // Peterson's chart: 2.507 times the 12.5 MPa beside the hole, for a hole a fifth of the width. It's for a thin plate, and a thick one peaks a little higher inside
  near(f.peak, 31.3, 0.04, "peak");
  near(Math.hypot(f.at[0], f.at[1]), 10, 0.01, "it's at the hole's edge");
  assert.ok(f.settled);
});

test("A fillet", async () => {
  const body = await made(step(5)),
    {
      found: [f],
    } = await solve(body, pull(body, 4000));
  near(f.peak, 20.76, 0.04, "peak"); // Peterson: 2.076 times 10 MPa
  assert.ok(f.settled);
});

test("Bent, twisted, and pulled past a small fillet", async () => {
  // Peterson's 3.463 times 10 MPa is for a thin plate. Started five times as fine, this one comes to 36.7
  for (const [what, text, F, M, want, within] of [
    ["bent", "b = extrude(rect(20, 30) on yz, -100..100)", 0, [0, 1e5, 0], (6 * 1e5) / (20 * 30 ** 2), 0.005],
    ["twisted", "b = extrude(circle(d: 20) on yz, -60..60)", 0, [1e5, 0, 0], (Math.sqrt(3) * 16 * 1e5) / (Math.PI * 20 ** 3), 0.02],
    ["1 mm fillet", step(1), 4000, [0, 0, 0], 36.7, 0.03],
  ] as [string, string, number, number[], number, number][]) {
    const body = await made(text),
      ends = pull(body, F).map((l, i) => ({ ...l, moment: M.map((v) => (i ? v : -v)) })),
      {
        found: [f],
      } = await solve(body, ends);
    near(f.peak, want, within, what);
    assert.ok(f.settled, what);
  }
});

test("A sharp corner isn't the answer, and it's named", async () => {
  const body = await made(step(0)),
    {
      found: [f],
    } = await solve(body, pull(body, 4000));
  assert.ok(f.settled);
  near(f.peak, 13.8, 0.05, "read beside the corner, by a much finer mesh");
  assert.ok(f.corner!.reads > f.peak * 1.2 && Math.hypot(f.corner!.at[0], Math.abs(f.corner!.at[1]) - 20) < 0.5, "the corner");
});

test("A bar held at one end", async () => {
  const body = await made("b = extrude(rect(20, 30) on yz, 200)"),
    F: Load[] = [{ faces: pick(body.mesh, "b.right"), force: [0, 0, -500], moment: [0, 0, 0] }],
    {
      found: [f],
    } = await solve(body, F, ["b.left"]);
  near(f.peak, (6 * 500 * 200) / (20 * 30 ** 2), 0.07, "bending"); // right at the wall there's a sharp rim, so it's read a little way out
  near(f.moves, (500 * 200 ** 3) / (3 * 200000 * ((20 * 30 ** 3) / 12)) + (1.2 * 500 * 200) / (76923 * 600), 0.01, "movement, with shear");
  await assert.rejects(solve(body, F, ["b.left"], {}, [0]), /Nothing stops this part/);
});

test("How far the loads move, on a part that nothing holds", async () => {
  const body = await made("b = extrude(rect(200, 20) on xy, 20)"),
    {
      found: [f],
    } = await solve(body, pull(body, 40000));
  near(f.moves, 0.1, 0.02, "it stretches by F L / A E"); // 40 kN * 200 mm / (400 mm2 * 200 GPa)
});

test("A load that acts well off its face gets a note", async () => {
  const says = async (at: string) => {
    const folder = mkdtempSync(join(tmpdir(), "gusset-"));
    writeFileSync(join(folder, "main.part"), 'part "Bar"\nmaterial "mild steel"\nb = extrude(rect(200, 20) on xy, 20)');
    writeFileSync(
      join(folder, "pull.stress"),
      `stress "Pull"\ncase "Pull"\n  load b.left at ${at}: [-1, 0, 0] kN\n  load b.right: [1, 0, 0] kN\ncheck moves() < 0.5 mm`,
    );
    const design = openDesign(folder),
      { notes, verdicts } = await judge(design, await build(design), "pull");
    assert.deepEqual(
      verdicts.map((v) => [v.kind, v.ok]),
      [["moves", "holds"]],
    );
    return notes.join(" ");
  };
  assert.match(await says("[-100, 60, 10]"), /Line 3: this load acts 50 mm away from b.left/);
  assert.doesNotMatch(await says("[-100, 2, 10]"), /acts/);
});

test("Out of time, it says so, and how high it might be", async () => {
  const body = await made(step(1)),
    {
      found: [f],
      why,
    } = await solve(body, pull(body, 4000), [], { rounds: 2 });
  assert.ok(!f.settled && why && f.upTo > 35.2 && f.peak < 35.2, `${f.peak} up to ${f.upTo}`);
});

test("In a hole, a push bears on one side. On a coped end, it's spread over all of it", async () => {
  const share = async (text: string, name: string) => {
    const body = await made(text),
      faces = pick(body.mesh, name),
      part = await shapeOf(body),
      make = await mesher(part),
      m = await make.mesh(6, 12),
      forces = new Float64Array(m.xyz.length);
    make.close();
    push(m, body.mesh.faces, { faces, force: [0, 0, 1000], moment: [0, 0, 0] }, forces);
    const nodes = [...new Set(faces.flatMap((f) => Array.from(m.skins[f])))],
      z = (n: number) => m.xyz[n * 3 + 2],
      sum = (some: number[]) => some.reduce((s, n) => s + forces[n * 3 + 2], 0);
    near(sum(nodes), 1000, 1e-6, "all of the push");
    return sum(nodes.filter((n) => z(n) > 1e-6)) / 1000;
  };
  assert.ok((await share("b = extrude(rect(60, 60) on xz, 10)\nh = cut(circle(d: 20) on b.front)", "h.sides")) > 0.95);
  near(
    await share("b = extrude(rect(60, 40, center: [40, 0]) - circle(d: 60) on xz, 10)", "b.sides.near([30, 5, 0])"),
    0.5,
    0.1,
    "above the middle",
  );
});

test("Of two holes that one cut makes, a load goes on the one that's near", async () => {
  const design = fromFiles({
      "main.part": `part "Link"\nunits in\nmaterial "mild steel"\nb = extrude(rect(8, 2) on xy, 0.5)\nh = cut(extrude(circle(d: 0.5, center: [3, 0]) + circle(d: 0.5, center: [-3, 0]) on xy, 0.5))`,
    }),
    folder = mkdtempSync(join(tmpdir(), "gusset-"));
  writeFileSync(
    join(folder, "a.stress"),
    `stress "Link"\npart main\nsupport b.left: fixed\ncase "Pull"\n  load h.sides.near([3, 0, 0]): 100 lb toward x`,
  );
  const { cases, body } = await ready({ ...design, folder }, await build(design), "a"),
    [{ faces }] = cases[0].loads;
  assert.deepEqual(faces, pick(body.mesh, "h.sides.near([76.2, 0, 0])"));
  assert.ok(faces.length && faces.length < pick(body.mesh, "h.sides").length);
});

test("Stress beside a sharp corner isn't counted, but it's always told", async () => {
  // The bracket with a thin base: its fillet ends at the slot, beside a corner that nobody rounded
  const design = openDesign(altered(fileURLToPath(new URL("../examples/bracket", import.meta.url)), { "main.thick": "5/16 in" })),
    { look: l } = await judge(design, await build(design), "shape"),
    f = l.found.reduce((a, b) => (b.peak > a.peak ? b : a));
  assert.ok(f.settled && f.corner, "it's there");
  assert.ok(f.corner.reads > 1.1 * f.peak, `${f.corner.reads} beside ${f.peak}`);
  // The review only asks if counting it would turn a check: at the size as drawn it would, by a little
  const { sections } = await review(openDesign(fileURLToPath(new URL("../examples/bracket", import.meta.url))));
  assert.equal(sections.flatMap((s) => s.items.filter((i) => /sharp corner/.test(i.text))).length, 1);
});

test("Three pinned corners stop every drift and spin", () => {
  // Square tubes at many angles: a pin that points along the spin it should stop once made one in ten of these look loose
  for (let n = 0; n < 60; n++) {
    const [s, c] = [Math.sin(n * 0.7), Math.cos(n * 0.7)],
      [u, w] = [Math.sin(n * 1.3), Math.cos(n * 1.3)];
    const corners = [0, 1, 2, 3, 4, 5, 6, 7]
      .map((i) => [(i + n) & 1 ? 12 : -12, (i + n) & 2 ? 12 : -12, (i + n) & 4 ? 400 : 0])
      .map(([x, y, z]) => (n < 8 ? [x, y, z] : [x * c - y * s, (x * s + y * c) * w - z * u, (x * s + y * c) * u + z * w]));
    const held = new Uint8Array(24);
    pins(
      {
        xyz: Float64Array.from(corners.flat()),
        tets: Uint32Array.from([0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 4, 5, 6, 7, 0, 0, 0, 0, 0, 0]),
        skins: [],
      },
      held,
    );
    // What each held direction feels as the part drifts and spins: six of them, and none may follow from the others
    const rows = Array.from(held).flatMap((on, i) => {
      if (!on) return [];
      const [x, y, z] = corners[Math.floor(i / 3)].map((v) => v / 200);
      return [
        [
          [1, 0, 0, 0, z, -y],
          [0, 1, 0, -z, 0, x],
          [0, 0, 1, y, -x, 0],
        ][i % 3],
      ];
    });
    assert.equal(rows.length, 6);
    for (let i = 0; i < 6; i++) {
      const p = rows.slice(i).reduce((b, r, k) => (Math.abs(r[i]) > Math.abs(rows[b][i]) ? k + i : b), i);
      [rows[i], rows[p]] = [rows[p], rows[i]];
      assert.ok(Math.abs(rows[i][i]) > 0.02, `case ${n} can still move`);
      for (let r = i + 1; r < 6; r++) rows[r] = rows[r].map((v, k) => v - (rows[r][i] / rows[i][i]) * rows[i][k]);
    }
  }
});

test("A mesh that's cut finer has no gaps and follows the round, and the quick way of solving it gives what solving it directly does", async () => {
  const body = await made("b = extrude(rect(80, 50) on xy, 10)\nc = hole(b.top, at: [0, 0], d: 20)"),
    faces = body.mesh.faces,
    make = await mesher(await shapeOf(body)),
    rough = await make.mesh(15, 0);
  make.close();
  const q = room(60000, 60000),
    g = new Growing(rough, faces, q),
    round = pick(body.mesh, "c.sides")[0];
  pins(rough, q.held);
  const levels = new Levels(q, g, 200000, 0.3),
    forces = (m: Mesh) => {
      const f = new Float64Array(m.xyz.length);
      for (const l of pull(body, 5000)) push(m, faces, l, f);
      return f;
    };
  let moves = levels.solve(forces(rough));
  for (const size of [6, 3, 1.5]) {
    // Everything near the hole, and all that has to follow
    const near = (t: number) =>
      [0, 1, 2, 3].some((k) => Math.hypot(q.xyz[q.tets[t * 10 + k] * 3], q.xyz[q.tets[t * 10 + k] * 3 + 1]) < 10 + 2 * size);
    for (
      let step = g.grow((t) => near(t) && g.size(t) > size, 50000);
      step.changed.length;
      step = g.grow((t) => near(t) && g.size(t) > size, 50000)
    )
      assert.ok(levels.add(step));
    moves = levels.solve(forces(g.mesh()), moves, 1e-7);
  }
  const m = g.mesh(),
    P = (n: number) => m.xyz.subarray(n * 3, n * 3 + 3),
    sides = new Map<string, number>();
  let volume = 0;
  for (let t = 0; t < m.tets.length; t += 10) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => m.tets[t + k]),
      [u, v, w] = [b, c, d].map((n) => [0, 1, 2].map((k) => P(n)[k] - P(a)[k]));
    volume += (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6;
    for (const f of [
      [a, b, c],
      [a, b, d],
      [a, c, d],
      [b, c, d],
    ]) {
      const key = f.sort((x, y) => x - y).join();
      sides.set(key, (sides.get(key) ?? 0) + 1);
    }
  }
  for (const s of m.skins)
    for (let i = 0; i < s.length; i += 6) {
      const key = [s[i], s[i + 1], s[i + 2]].sort((x, y) => x - y).join();
      sides.set(key, sides.get(key)! + 1);
    }
  assert.ok(
    m.tets.length > 4 * rough.tets.length && [...sides.values()].every((n) => n === 2),
    "each side of a tet is another's too, or the part's skin",
  );
  near(volume, body.solid.volume, 0.002, "volume");
  assert.equal(g.off.size, 0);
  for (const n of m.skins[round]) near(Math.hypot(P(n)[0], P(n)[1]), 10, 1e-6, "on the hole");
  const whole = prepare(m, 200000, 0.3, q.held.slice(0, m.xyz.length)).solve(forces(m)).moves,
    most = whole.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  assert.ok(
    whole.every((v, i) => Math.abs(v - moves[i]) < 1e-5 * most),
    "the same movement everywhere",
  );
});

test("New points on a face with no formula, such as a spring's, land on it too", async () => {
  const body = await made("w = tube(helix(turns: 1, pitch: 20, d: 40), d: 8)"),
    make = await mesher(await shapeOf(body)),
    rough = await make.mesh(9, 0),
    q = room(30000, 30000),
    g = new Growing(rough, body.mesh.faces, q),
    step = g.grow((t) => q.xyz[q.tets[t * 10] * 3] > 12, 20000),
    lost = g.lost(step);
  assert.ok(lost.length > 50);
  const places = await make.onto(lost);
  make.close();
  g.tell(
    step,
    lost.map(({ node }, i) => ({ node, at: places[i] })),
  );
  assert.ok(g.off.size < 0.1 * lost.length, `${g.off.size} of ${lost.length} had no room`);
  // How far from the middle of the wire
  const wire = Array.from({ length: 7200 }, (_, i) => (i / 7200) * 2 * Math.PI).map((a) => [
    20 * Math.cos(a),
    20 * Math.sin(a),
    (20 * a) / (2 * Math.PI),
  ]);
  for (const { node } of lost.filter(({ node, faces }) => faces.length === 1 && !g.off.has(node)).slice(0, 60)) {
    const p = q.xyz.subarray(node * 3, node * 3 + 3);
    near(Math.min(...wire.map((w) => Math.hypot(w[0] - p[0], w[1] - p[1], w[2] - p[2]))), 4, 0.01, "from the wire's middle");
  }
});

test("A stray point in a mesh is left out, and never waited on", () => {
  // One tet, and a point that it doesn't use. An older solver once looked for that point's neighbors forever
  const corners = [
      [0, 0, 0],
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ],
    between = MID.map(([a, b]) => corners[a].map((v, k) => (v + corners[b][k]) / 2));
  const m: Mesh = {
      xyz: Float64Array.from([[99, 99, 99], ...corners, ...between].flat()),
      tets: Uint32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      skins: [Uint32Array.from([1, 2, 3, 5, 6, 7])],
    },
    held = new Uint8Array(33).fill(1, 0, 12);
  assert.ok(prepare(m, 200000, 0.3, held).solve(new Float64Array(33).fill(1)).moves.every(Number.isFinite));
  const t = tidied(m);
  assert.deepEqual([t.xyz.length, t.xyz[3], Array.from(t.skins[0])], [30, 10, [0, 1, 2, 4, 5, 6]]);
});

test("A solid's text", async () => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-")),
    read = async (text: string) => {
      writeFileSync(join(folder, "a.stress"), text);
      const design = openDesign(folder);
      return ready(design, await build(design), "a");
    };
  writeFileSync(
    join(folder, "main.part"),
    'part "Lug"\nmaterial "mild steel"\nb = extrude(rect(40, 40) on xy, 20)\nbore = hole(b.top, at: [0, 0], d: 8)',
  );
  const t = await read(`stress "Lug"
support b.bottom: hold z, x
case "Pull"
  load bore.sides: 200 lb up, 10 N toward x "the pin"
  load b.top at [1, 2, 20] within 8 mm: [0, 0, -5] N, [0, 2, 0] N m
allowance 0.7 "Weld heat"
check strength() > 2`),
    [one, two] = t.cases[0].loads;
  assert.deepEqual([t.held[0].ways, t.keep, t.checks[0].limit], [[2, 0], 0.7, 2]);
  near(one.force[2], 889.64, 1e-4, "pounds");
  assert.deepEqual([one.force[0], two.moment, two.within], [10, [0, 2000, 0], 8]);
  await assert.rejects(read(`stress "x"\nload b.top: 5 N down`), /belongs to a case/);
  await assert.rejects(read(`stress "x"\ncase "y"\n  lod b.top: 5 N down`), /Did you mean "load"/);
});

test("Every copy's loads, read from the structural model", async () => {
  // Two brackets carry a bar, one far nearer the load. Both are judged as one shape
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries({
    "main.asm":
      'assembly "Rail"\nuse posts = post(copies: 2)\nuse bar\nput posts.foot on row([0, 0, 0], [400, 0, 0], count: 2)\nput bar.near on posts[0].top',
    "post.part":
      'part "Post"\nmaterial "mild steel"\nb = extrude(rect(20, 20) on xy, 100)\nframe foot = [0, 0, 0]\nframe top = [0, 0, 100]',
    "bar.part":
      'part "Bar"\nmaterial "mild steel"\nb = extrude(rect(420, 20, center: [200, 0]) on xy, 20)\nframe near = [0, 0, 0]\nframe far = [400, 0, 0]\nframe hook = [300, 0, 0]',
    "rail.fem":
      'fem "Rail"\ngravity off\nidealize bar as beam\nidealize posts as block\nconnect bar to posts at posts.top: pinned\nsupport posts at bottom: fixed\ncase "Hung"\n  load bar at bar.hook: 1 kN down\ncheck strength() > 3',
    "post.stress": 'stress "Post"\npart posts\nloads from rail',
  }))
    writeFileSync(join(folder, name), text);
  const design = openDesign(folder),
    t = await ready(design, await build(design), "post");
  assert.deepEqual(
    t.cases.map((c) => c.name),
    ["Hung, posts[0]", "Hung, posts[1]"],
  );
  const down = t.cases.map((c) => c.loads.find((l) => l.from === "bar")!.force[2]);
  near(down[0], -250, 0.02, "a quarter on the far one");
  near(down[1], -750, 0.02, "three quarters on the near one");
  assert.equal(t.checks[0].limit, 3, "the model's own limit");
  // One of several copies, by its whole name or the end of it
  for (const name of ["posts[1].b.top", "b.top"]) {
    writeFileSync(
      join(folder, "one.stress"),
      `stress "One"\npart posts[1]\nsupport b.bottom: fixed\ncase "Pushed"\n  load ${name}: 100 N down`,
    );
    const one = await ready(design, await build(design), "one");
    assert.deepEqual([one.cases[0].loads.length, one.modeled, one.typed], [1, false, true], name);
  }
});

test("Where a neighbor's push lands", async () => {
  const fork = await made(
      "b = extrude(rect(90, 30) on xy, 10)\nl = extrude(rect(4, 30, center: [-35, 0]) on b.top, 30)\nr = extrude(rect(4, 30, center: [35, 0]) on b.top, 30)\np = hole(r.right, at: [0, 28], d: 8)",
    ),
    m = fork.mesh;
  const both = land(m, [0, 0, 28], [1, 0, 0]),
    one = land(m, [35, 0, 28], [1, 0, 0]);
  assert.equal(both.faces.length, 2, "a pin through both ears pushes on both");
  assert.equal(one.faces.length, 1, "at one ear, on that one");
  for (let i = 0; i < m.faces.length; i++) {
    const { at } = reach(m, i, m.faces[i].origin);
    assert.deepEqual(pick(m, nameOf(m, i, at)), [i]);
  }
});

test("Pieces of a weldment as one solid: the same as if they were made in one", async () => {
  const load = (at: string) => `case "Down"\n  load post.top: 200 N down\nsupport ${at}: fixed\ncheck strength() > 1`,
    peak = async (files: Record<string, string>) => {
      const folder = mkdtempSync(join(tmpdir(), "gusset-"));
      for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
      const design = openDesign(folder),
        built = await build(design);
      return { r: await judge(design, built, "a"), design, built };
    },
    head = `units mm\nmaterial "A36"\n`,
    ends = `post = extrude(rect(20, 20, center: [190, 0]) on xy(10), 40)\nbore = hole(right.top, at: [120, 0], d: 8)`;
  const two = await peak({
      "main.weld": `weldment "Bar"\n${head}right = extrude(rect(100, 20, center: [150, 0]) on xy, 10)\npost = extrude(rect(20, 20, center: [190, 0]) on xy(10), 40)\nbore = hole(right.top, at: [120, 0], d: 8)\nspare = extrude(rect(100, 20, center: [-50, 0]) on xy(-200), 10)\nleft = extrude(rect(100, 20, center: [50, 0]) on xy, 10)\nframe tip = [200, 0, 5]`,
      "a.stress": `stress "Two"\npart right, post, left\n${load("left.left")}`,
    }),
    one = await peak({
      "main.part": `part "Bar"\n${head}right = extrude(rect(200, 20, center: [100, 0]) on xy, 10)\n${ends}`,
      "a.stress": `stress "One"\n${load("right.left")}`,
    });
  const [a, b] = [two, one].map(({ r }) => r.look.found[0]);
  assert.ok(Math.abs(a.peak / b.peak - 1) < 0.05, `${a.peak} and ${b.peak} MPa`);
  assert.ok(Math.abs(a.moves! / b.moves! - 1) < 0.01, `${a.moves} and ${b.moves} mm`);
  assert.deepEqual(two.r.judges, ["right", "post", "left"]);
  // What isn't welded, or doesn't touch, isn't one solid
  writeFileSync(
    join(two.design.folder, "b.stress"),
    `stress "Apart"\npart left, spare\n${load("left.left")}`.replace("post.top", "spare.top"),
  );
  await assert.rejects(judge(two.design, two.built, "b"), /don't all touch/);
});
