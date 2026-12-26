// The solid solver by itself, on meshes made here: what any tets have to get exactly right, NAFEMS's thick plate, and CalculiX on the same mesh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Growing } from "../src/solid/grow.ts";
import { Levels, room } from "../src/solid/levels.ts";
import { MID, type Mesh } from "../src/solid/shape.ts";
import { mises, prepare } from "../src/solid/solve.ts";
import { TARGET, thickPlate } from "../validation/thick-plate.ts";

const E = 200000,
  nu = 0.3,
  most = (list: Iterable<number>) => Array.from(list).reduce((a, v) => Math.max(a, Math.abs(v)), 0);

/** A block of 2 x 2 x 2 boxes of tets, 60 x 40 x 30, with the point in its middle pushed out of line so that no two tets are alike. */
function block() {
  const xyz: number[] = [],
    names = new Map<string, number>(),
    tets: number[] = [],
    corner = ([i, j, k]: number[]) => (i === 1 && j === 1 && k === 1 ? [36, 15, 18] : [i * 30, j * 20, k * 15]);
  const node = (a: number[], b = a) => {
    const key = a.map((v, i) => v + b[i]).join();
    if (!names.has(key)) {
      const [p, q] = [corner(a), corner(b)];
      names.set(key, xyz.length / 3);
      xyz.push(...p.map((v, i) => (v + q[i]) / 2));
    }
    return names.get(key)!;
  };
  for (const i of [0, 1])
    for (const j of [0, 1])
      for (const k of [0, 1])
        for (const four of ["0137", "0327", "0267", "0647", "0457", "0517"]) {
          const P = [...four].map(Number).map((n) => [i + (n & 1), j + ((n >> 1) & 1), k + (n >> 2)]);
          tets.push(...P.map((p) => node(p)), ...MID.map(([a, b]) => node(P[a], P[b])));
        }
  return { xyz: Float64Array.from(xyz), tets: Uint32Array.from(tets), skins: [] } as Mesh;
}
/** Solves for how a mesh moves, or reads the stress from how it's said to move. */
function solver(m: Mesh, held = new Uint8Array(m.xyz.length)) {
  const q = room(m.xyz.length / 3, m.tets.length / 10);
  q.held.set(held);
  return new Levels(q, new Growing(m, [], q), E, nu);
}
const moved = (m: Mesh, to: (p: number[]) => number[]) =>
  Float64Array.from(Array.from({ length: m.xyz.length / 3 }, (_, n) => to(Array.from(m.xyz.subarray(n * 3, n * 3 + 3)))).flat());

test("Moved or turned without being bent, there's no stress", () => {
  const m = block(),
    { stress } = solver(m).answer(moved(m, ([x, y, z]) => [5 + 1e-3 * z - 2e-3 * y, -3 + 2e-3 * x - 4e-3 * z, 7 + 4e-3 * y - 1e-3 * x]));
  assert.ok(most(stress) < 1e-8, `${most(stress)} MPa`);
});

test("Stretched and sheared evenly, the stress is the same everywhere, and it's Hooke's", () => {
  const m = block(),
    [ex, ey, ez, gxy, gyz, gzx] = [1e-3, -4e-4, 2e-4, 6e-4, -3e-4, 5e-4],
    { stress } = solver(m).answer(moved(m, ([x, y, z]) => [ex * x + gxy * y + gzx * z, ey * y + gyz * z, ez * z])),
    G = E / (2 * (1 + nu)),
    lam = (E * nu) / ((1 + nu) * (1 - 2 * nu)),
    all = lam * (ex + ey + ez),
    want = [all + 2 * G * ex, all + 2 * G * ey, all + 2 * G * ez, G * gxy, G * gyz, G * gzx];
  assert.ok(most(stress.map((s, i) => s - want[i % 6])) < 1e-8);
});

test("A pushes B as far as B pushes A, and nothing moves by itself", () => {
  const m = block(),
    held = Uint8Array.from(m.xyz, (_, i) => (m.xyz[i - (i % 3)] === 0 ? 1 : 0)),
    { solve } = prepare(m, E, nu, held),
    free = Array.from(m.xyz.keys()).filter((i) => !held[i]),
    [a, b] = [free[10], free.at(-20)!],
    push = (i: number) => {
      const f = new Float64Array(m.xyz.length);
      f[i] = 1000;
      return solve(f).moves;
    },
    [byA, byB] = [push(a), push(b)];
  assert.ok(Math.abs(byA[b]) > 1e-6 && Math.abs(byA[b] / byB[a] - 1) < 1e-4, `${byA[b]} and ${byB[a]}`);
  assert.equal(most(solve(new Float64Array(m.xyz.length)).moves), 0);
});

// CalculiX (C3D10) on the coarsest of these meshes: xx yy zz xy yz zx in MPa, then x y z in mm. To make them again: validation/calculix.ts
const THEIRS: [number, number[], number[]][] = [
  [36, [-0.677791, -5.22452, -1.22923, 0.0248725, -0.233387, -0.312128], [-0.0275257, 0, -0.0981644]],
  [40, [0.555826, -3.26636, -1.05322, -0.0380457, -0.00892363, 0.153809], [-0.0255955, 0, -0.069313]],
  [200, [-1.98183, 1.96995, 0.244536, -0.400558, 0.00632821, 0.128108], [0.0233521, 0.00270096, -0.0546946]],
  [333, [-3.89826, -0.836234, -0.509896, -0.327423, 0.292786, 1.35358], [0.00590457, 0.000813856, -0.0174156]],
  [500, [3.09511, 0.521004, -4.66297, 1.6082, 0.883864, 1.85033], [0, 0, -0.00464933]],
];
test("NAFEMS's thick plate: its published stress, and CalculiX's on the same mesh", () => {
  const { m, held, forces } = thickPlate(4, 6, 2),
    { stress, moves } = prepare(m, 210000, 0.3, held).solve(forces);
  for (const [n, s, u] of THEIRS) {
    s.forEach((v, k) => assert.ok(Math.abs(stress[n * 6 + k] - v) < 5e-4, `node ${n}, stress ${k}: ${stress[n * 6 + k]}, CalculiX ${v}`));
    u.forEach((v, k) => assert.ok(Math.abs(moves[n * 3 + k] - v) < 2e-6, `node ${n}, movement ${k}: ${moves[n * 3 + k]}, CalculiX ${v}`));
  }
  const fine = thickPlate(10, 16, 6),
    got = prepare(fine.m, 210000, 0.3, fine.held).solve(fine.forces).stress[fine.D * 6 + 1];
  assert.ok(Math.abs(got / TARGET - 1) < 0.03, `${got}, published ${TARGET}`);
});

test("One figure from six: von Mises", () => {
  assert.equal(mises([100, 0, 0, 0, 0, 0]), 100);
  assert.ok(Math.abs(mises([0, 0, 0, 100, 0, 0]) - 100 * Math.sqrt(3)) < 1e-9);
  assert.equal(mises([50, 50, 50, 0, 0, 0]), 0);
});
