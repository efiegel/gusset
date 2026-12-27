// The solver and the sums around it, against answers from textbooks and published tables.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fastener } from "../src/handbook/bolts.ts";
import { buckling } from "../src/fem/buckling.ts";
import { settle, type Settled } from "../src/fem/contact.ts";
import { solve, type Stands, type Structure, type StructureBeam } from "../src/fem/solve.ts";
import type { Sprung } from "../src/fem/joints.ts";
import type { Point } from "../src/language/shapes.ts";

type Held = Structure["held"];
type Loads = Structure["loads"];
type Plates = NonNullable<Structure["plates"]>;

/** Near enough, as a share of the answer. */
const say = (name: string, got: number, want: number, within = 0.001) => {
  const off = want === 0 ? Math.abs(got) : Math.abs(got / want - 1);
  assert.ok(off <= within, `${name}: ${got}, expected ${want}`);
};
/** The answer of a structure that has to stand. */
const firm = (r: ReturnType<typeof solve> | Settled): Stands => {
  assert.ok("moved" in r, "it doesn't stand");
  return r;
};
const E = 200000,
  G = 77000,
  all = (n: number): Held => [0, 1, 2, 3, 4, 5].map((d) => [n, d]);
const unit = (v: Point) => {
  const l = Math.hypot(...v);
  return v.map((x) => x / l);
};
const cross = (a: Point, b: Point) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const flat = (b: number, h: number) => ({
  E,
  G,
  A: b * h,
  Iy: (h * b ** 3) / 12,
  Iz: (b * h ** 3) / 12,
  J: (b * h ** 3) / 20,
  Ay: (5 / 6) * b * h,
  Az: (5 / 6) * b * h,
});

const grid = (
  nx: number,
  ny: number,
  a: number,
  b: number,
  t: number,
  more: Partial<Plates[number]> = {},
  bend = (x: number, y: number) => [x, y, 0],
) => {
  const nodes: Point[] = [],
    plates: Plates = [],
    id = (i: number, j: number) => j * (nx + 1) + i;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) nodes.push(bend((a * i) / nx, (b * j) / ny));
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      plates.push({
        corners: [id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)],
        t,
        E1: E,
        E2: E,
        nu: 0.3,
        G12: E / 2.6,
        G13: E / 2.6,
        G23: E / 2.6,
        along: [1, 0, 0],
        ...more,
      });
  return { nodes, plates, id };
};

test("A cantilever that points an odd way", async () => {
  // A cantilever that points an odd way, pushed and twisted at its tip.
  const x = unit([1, 2, 0.5]),
    y = unit(cross([0, 0, 1], x)),
    z = cross(x, y),
    L = 500,
    s = flat(10, 30),
    N = 5;
  const nodes = Array.from({ length: N + 1 }, (_, i) => x.map((v) => (v * L * i) / N));
  const beams: StructureBeam[] = Array.from({ length: N }, (_, i) => ({ ends: [i, i + 1], ...s, y }));
  const tip = (load: number[]) => {
    const r = firm(solve({ nodes, beams, held: all(0), loads: [[N, load]] }));
    return { u: r.moved[N], r };
  };
  const P = 1000,
    a = tip([...y.map((v) => v * P), 0, 0, 0]);
  say("Cantilever, pushed the stiff way", dot(a.u, y), (P * L ** 3) / (3 * E * s.Iz) + (P * L) / (G * s.Ay));
  say("  moment at the wall", a.r.beams[0][5], -P * L);
  const b = tip([...z.map((v) => v * P), 0, 0, 0]);
  say("Cantilever, pushed the soft way", dot(b.u, z), (P * L ** 3) / (3 * E * s.Iy) + (P * L) / (G * s.Az));
  const c = tip([0, 0, 0, ...x.map((v) => v * 1e5)]);
  say("Cantilever, twisted", dot(c.u.slice(3), x), (1e5 * L) / (G * s.J));
  const d = tip([...x.map((v) => v * P), 0, 0, 0]);
  say("Cantilever, stretched", dot(d.u, x), (P * L) / (E * s.A));
});

test("A portal frame with fixed feet", async () => {
  // A portal frame with fixed feet and a sideways push. Slope-deflection theory, with stretch and shear made tiny.
  const h = 3000,
    L = 4000,
    I = 8e6,
    s = { E, G: 1e9, A: 1e9, Iy: I, Iz: I, J: I, Ay: 1e9, Az: 1e9 },
    P = 5000,
    k = h / L;
  const r = firm(
    solve({
      nodes: [
        [0, 0, 0],
        [0, 0, h],
        [L, 0, h],
        [L, 0, 0],
      ],
      beams: [
        { ends: [0, 1], ...s, y: [0, 1, 0] },
        { ends: [1, 2], ...s, y: [0, 1, 0] },
        { ends: [2, 3], ...s, y: [0, 1, 0] },
      ],
      held: [...all(0), ...all(3)],
      loads: [[1, [P, 0, 0, 0, 0, 0]]],
    }),
  );
  say("Portal frame, sway", r.moved[1][0], ((P * h ** 3) / (12 * E * I)) * ((3 * k + 2) / (6 * k + 1)));
  say("  moment at a foot", Math.abs(r.react[0][4]), ((P * h) / 2) * ((3 * k + 1) / (6 * k + 1)));
});

test("A springy joint away from its nodes", async () => {
  // A joint that can turn, at the wall, with its point away from both nodes.
  const s = flat(20, 20),
    L = 400,
    K = 5e6,
    P = 100,
    axes = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    big = 1e9;
  const r = firm(
    solve({
      nodes: [
        [0, 0, 0],
        [30, 0, 0],
        [30 + L, 0, 0],
      ],
      beams: [{ ends: [1, 2], ...s, y: [0, 1, 0] }],
      joints: [{ ends: [0, 1], at: [10, 0, 0], axes, k: [big, big, big, 1e13, K, K] }],
      held: all(0),
      loads: [[2, [0, 0, -P, 0, 0, 0]]],
    }),
  );
  const arm = L + 20;
  say("Springy joint away from its nodes", -r.moved[2][2], (P * L ** 3) / (3 * E * s.Iy) + (P * L) / (G * s.Az) + (P * arm * arm) / K);
  say("  moment in the joint", Math.abs(r.joints[0][4]), P * arm);
});

test("Plates, with their edges resting and clamped", async () => {
  for (const [name, a, b, simple, factor] of [
    ["Square plate, edges resting", 1000, 1000, true, 0.00406],
    ["Square plate, edges clamped", 1000, 1000, false, 0.00126],
    ["2 to 1 plate, edges resting", 2000, 1000, true, 0.01013],
  ] as const) {
    const m = 20,
      g = grid(m, m, a, b, 10),
      q = 0.01,
      held: Held = [],
      loads: Loads = [];
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= m; i++) {
        const x = i === 0 || i === m,
          y = j === 0 || j === m,
          n = g.id(i, j);
        loads.push([n, [0, 0, -q * (a / m) * (b / m) * (x ? 0.5 : 1) * (y ? 0.5 : 1), 0, 0, 0]]);
        if (x || y) held.push(...(simple ? [2, ...(x ? [3] : []), ...(y ? [4] : [])].map((d): Held[number] => [n, d]) : all(n)));
      }
    if (simple) held.push([0, 0], [0, 1], [m, 1]);
    const r = firm(solve({ ...g, held, loads })),
      D = (E * 1000) / (12 * (1 - 0.09));
    say(`${name}, middle`, -r.moved[g.id(m / 2, m / 2)][2], (factor * q * Math.min(a, b) ** 4) / D, 0.012);
  }
});

test("Thin, uneven and in-plane plates", async () => {
  // Thin plates mustn't lock, and odd-shaped ones must still carry a steady pull exactly.
  const g = grid(10, 2, 500, 50, 1),
    r = firm(
      solve({
        ...g,
        held: [0, 1, 2].flatMap((j) => all(g.id(0, j))),
        loads: [0, 1, 2].map((j) => [g.id(10, j), [0, 0, j === 1 ? -0.5 : -0.25, 0, 0, 0]]),
      }),
    );
  say("Thin strip as a cantilever", -r.moved[g.id(10, 1)][2], (1 * 500 ** 3) / (3 * E * (50 / 12)), 0.02);
  const f = grid(2, 2, 100, 100, 2, {}, (x, y) => (x === 50 && y === 50 ? [62, 41, 0] : [x, y, 0])),
    pull: Loads = [0, 1, 2].map((j) => [f.id(2, j), [j === 1 ? 1000 : 500, 0, 0, 0, 0, 0]]);
  const p = firm(
    solve({
      ...f,
      held: [
        ...[0, 1, 2].flatMap((j): Held => [
          [f.id(0, j), 0],
          [f.id(0, j), 2],
          [f.id(0, j), 3],
          [f.id(0, j), 4],
        ]),
        [0, 1],
      ],
      loads: pull,
    }),
  );
  say("Uneven plates, steady pull", p.moved[f.id(2, 1)][0], ((2000 / 200) * 100) / E);
  say("  force in one of them", p.plates[3][0], 20);
  const d = grid(10, 1, 500, 50, 5),
    w = firm(
      solve({
        ...d,
        held: [0, 1].flatMap((j) => all(d.id(0, j))),
        loads: [0, 1].map((j) => [d.id(10, j), [0, 500, 0, 0, 0, 0]]),
      }),
    ),
    I = (5 * 50 ** 3) / 12;
  say(
    "Strip bent in its own plane",
    w.moved[d.id(10, 0)][1],
    (1000 * 500 ** 3) / (3 * E * I) + (1000 * 500) / ((5 / 6) * (E / 2.6) * 250),
    0.02,
  );
});

test("Wood, along and across the grain", async () => {
  // Wood: twelve times softer across the grain.
  for (const [name, along, e] of [
    ["along", [1, 0, 0], 12000],
    ["across", [0, 1, 0], 1000],
  ] satisfies [string, Point, number][]) {
    const g = grid(20, 2, 400, 40, 10, { E1: 12000, E2: 1000, nu: 0, G12: 800, G13: 800, G23: 150, along }),
      r = firm(
        solve({
          ...g,
          held: [0, 1, 2].flatMap((j) => all(g.id(0, j))),
          loads: [0, 1, 2].map((j) => [g.id(20, j), [0, 0, j === 1 ? -5 : -2.5, 0, 0, 0]]),
        }),
      );
    say(
      `Wood strip bent ${name} the grain`,
      -r.moved[g.id(20, 1)][2],
      (10 * 400 ** 3) / (3 * e * ((40 * 1000) / 12)) + (10 * 400) / ((5 / 6) * (name === "along" ? 800 : 150) * 400),
      0.01,
    );
  }
});

test("Something loose is reported, not solved", async () => {
  // Something loose must be reported, not solved.
  const s = flat(20, 20),
    r = solve({
      nodes: [
        [0, 0, 0],
        [100, 0, 0],
      ],
      beams: [{ ends: [0, 1], ...s, y: [0, 1, 0] }],
      held: [
        [0, 0],
        [0, 1],
        [0, 2],
      ],
      loads: [[1, [0, 0, -1, 0, 0, 0]]],
    });
  assert.ok(r.loose);
});

test("A beam that lifts off a post", async () => {
  // Contact: a beam that rests on three posts, pushed down in its first span, lifts off the far one.
  const s = flat(20, 30),
    L = 1000,
    N = 8,
    P = 500,
    axes = [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ],
    beam: Point[] = Array.from({ length: 2 * N + 1 }, (_, i) => [(L * i) / N, 0, 0]),
    posts = [0, N, 2 * N],
    nodes = [...beam, ...posts.map((i) => beam[i])];
  const model = (load: number, at: number): Structure & { joints: Sprung[] } => ({
    nodes,
    beams: Array.from({ length: 2 * N }, (_, i) => ({ ends: [i, i + 1], ...s, Iy: s.Iz, Az: 1e12, y: [0, 1, 0] })),
    joints: posts.map((i, k) => ({
      ends: [i, 2 * N + 1 + k],
      at: beam[i],
      axes,
      k: [1e9, 1e6, 1e6, 0, 0, 0],
      oneway: true,
    })),
    held: [...posts.flatMap((_, k) => all(2 * N + 1 + k)), [0, 3], [0, 5]],
    loads: [[at, [0, 0, -load, 0, 0, 0]]],
  });
  const r = firm(settle(model(P, N / 2))),
    slope = (P * L * L) / (16 * E * s.Iz);
  say("Beam resting on three posts, sag", -r.moved[N / 2][2], (P * L ** 3) / (48 * E * s.Iz));
  say("  rise off the far post", r.moved[2 * N][2], slope * L);
  say("  push from each other post", r.joints[1][0], P / 2);
  const both = firm(
    settle({
      ...model(P, N / 2),
      loads: [
        [N / 2, [0, 0, -P, 0, 0, 0]],
        [N + N / 2, [0, 0, -P, 0, 0, 0]],
      ],
    }),
  );
  say("  loaded in both spans, so all touch: middle post", both.joints[1][0], (11 / 8) * P);
  const off = model(P, 2 * N);
  off.joints = off.joints.slice(0, 2);
  off.held = off.held.filter(([n]) => n !== 2 * N + 3);
  off.nodes = nodes.slice(0, -1);
  const t = settle(off);
  assert.ok(t.tips);
});

test("Thread areas, against the published tables", async () => {
  // Thread areas, against the published tables, and the least load that breaks each.
  for (const [name, area] of [
    ["1/4-20", 0.0318],
    ["5/16-18", 0.0524],
    ["3/8-16", 0.0775],
    ["3/8-24", 0.0878],
    ["1/2-13", 0.1419],
  ] as const)
    say(`Thread ${name}, square inches`, fastener(name)!.pull / 645.16, area, 0.003);
  for (const [name, area] of [
    ["M5", 14.2],
    ["M6", 20.1],
    ["M8", 36.6],
    ["M10", 58],
    ["M12", 84.3],
  ] as const)
    say(`Thread ${name}, mm2`, fastener(name)!.pull, area, 0.005);
});

test("Euler's columns", async () => {
  // Euler's columns: a square bar squeezed end to end. Then two bars in a line, first locked together and then hinged.
  const L = 2000,
    s = { ...flat(20, 30), Ay: 1e9, Az: 1e9 },
    N = 8,
    euler = (Math.PI ** 2 * E * s.Iy) / L ** 2,
    nodes = Array.from({ length: N + 1 }, (_, i) => [(L * i) / N, 0, 0]),
    beams: StructureBeam[] = Array.from({ length: N }, (_, i) => ({ ends: [i, i + 1], ...s, y: [0, 1, 0] })),
    slide: Held = [
      [N, 1],
      [N, 2],
    ],
    pinned: Held = [[0, 0], [0, 1], [0, 2], [0, 3], ...slide],
    go = (held: Held, push = -1000, more: Partial<Structure> = {}) => {
      const model: Structure & { beams: StructureBeam[] } = { nodes, beams, held, loads: [[N, [push, 0, 0, 0, 0, 0]]], ...more };
      return (buckling(model, firm(solve(model))).factor * 1000) / euler;
    };
  say("Column, pinned at both ends", go(pinned), 1);
  say("  fixed at one, free at the other", go(all(0)), 0.25);
  say("  fixed at one, pinned at the other", go([...all(0), ...slide]), 2.0457);
  say("  fixed at both", go([...all(0), ...slide, [N, 4], [N, 5]]), 4, 0.002);
  say("  pulled instead: it never bows", go(pinned, 1000) === Infinity ? 1 : 0, 1);
});

test("Beams that roll over, against Timoshenko", async () => {
  // A deep narrow strip. P L^2 / sqrt(E I G J), for a load at its middle line: Timoshenko and Gere, Theory of Elastic Stability, chapter 6
  const L = 2000,
    s = { ...flat(100, 6), Ay: 1e9, Az: 1e9 }, // 100 deep, along z
    N = 24,
    weak = Math.min(s.Iy, s.Iz),
    G = E / 2.6,
    root = Math.sqrt(E * weak * G * s.J) / L ** 2,
    nodes = Array.from({ length: N + 1 }, (_, i) => [(L * i) / N, 0, 0]),
    beams: StructureBeam[] = Array.from({ length: N }, (_, i) => ({ ends: [i, i + 1], ...s, E, G, y: [0, 1, 0] }));
  const go = (held: Held, loads: Loads) => {
    const model = { nodes, beams, held, loads };
    return buckling(model, firm(solve(model))).factor;
  };
  // Held upright at both ends, free to turn there: it can't twist, but it can bow both ways
  const ends: Held = [
    [0, 0],
    [0, 1],
    [0, 2],
    [0, 3],
    [N, 1],
    [N, 2],
    [N, 3],
  ];
  const none = go(all(0), [[N, [0, -1, 0, 0, 0, 0]]]);
  assert.ok(none > 60 * root, `bent flat, it is nowhere near rolling over: ${none / root}`);
  say("Strip, a load at its free end", go(all(0), [[N, [0, 0, -1, 0, 0, 0]]]) / root, 4.013, 0.01);
  say("  held at both ends, a load in the middle", go(ends, [[N / 2, [0, 0, -1, 0, 0, 0]]]) / root, 16.94, 0.01);
  // Standing on top, it rolls over sooner. For a small height h: 4.013 (1 - (h / L) sqrt(E I / G J)), from the same book
  const h = 40,
    high = (up: number) => go(all(0), [[N, [0, 0, -1, 0, 0, 0], undefined, [0, 0, up]]]) / root,
    less = 1 - (h / L) * Math.sqrt((E * weak) / (G * s.J));
  say("  a load that stands on top", high(h), 4.013 * less, 0.01);
  say("  or hangs below", high(-h), 4.013 * (2 - less), 0.01);
  say(
    "  bent evenly",
    go(ends, [
      [0, [0, 0, 0, 0, 1, 0]],
      [N, [0, 0, 0, 0, -1, 0]],
    ]) /
      (root * L),
    Math.PI,
    0.01,
  );
  say(
    "  bent evenly the other way",
    go(ends, [
      [0, [0, 0, 0, 0, -1, 0]],
      [N, [0, 0, 0, 0, 1, 0]],
    ]) /
      (root * L),
    Math.PI,
    0.01,
  );
});
