// Turns "200 lb on this face" into forces on a mesh's nodes.
import type { FaceFacts } from "../geometry/solid.ts";
import { add, cross, dot, type Point } from "../language/shapes.ts";
import type { Mesh } from "./shape.ts";

/** A push on some faces: N, and N mm about `at`. With `within`, only that near to `at`. */
export type Load = {
  faces: number[];
  force: Point;
  moment: Point;
  at?: Point;
  within?: number;
  /** It's a bolt's, and this is under its washer. */ washer?: Washer;
};
/** Where a bolt clamps a part: a place on its axis, its way, and how far out its washer reaches. */
export type Washer = { at: Point; way: Point; r: number };

const size = (v: Point) => Math.hypot(...v);
/** Places in a triangle, with their shares. */
const SEVEN = [
  [1 / 3, 1 / 3, 0.225],
  ...[
    [0.0597158717, 0.4701420641, 0.1323941527],
    [0.7974269853, 0.1012865073, 0.1259391805],
  ].flatMap(([a, b, w]) => [
    [a, b, w],
    [b, a, w],
    [b, b, w],
  ]),
];

type Spot = { nodes: Uint32Array; shape: number[]; at: Point; area: number; out: Point };
/** Every place on some faces where the push is added up, and which way is out of the part there. */
function spots({ xyz, skins }: Mesh, faces: number[]): Spot[] {
  const all: Spot[] = [];
  for (const f of faces)
    for (let i = 0; i < skins[f].length; i += 6) {
      const nodes = skins[f].subarray(i, i + 6),
        P = Array.from(nodes, (n) => [xyz[n * 3], xyz[n * 3 + 1], xyz[n * 3 + 2]]);
      for (const [a, b, w] of SEVEN) {
        const c = 1 - a - b,
          mix = (q: number[]) => [0, 1, 2].map((k) => q.reduce((s, v, j) => s + v * P[j][k], 0));
        const shape = [c * (2 * c - 1), a * (2 * a - 1), b * (2 * b - 1), 4 * c * a, 4 * a * b, 4 * b * c],
          out = cross(
            mix([1 - 4 * c, 4 * a - 1, 0, 4 * (c - a), 4 * b, -4 * b]),
            mix([1 - 4 * c, 0, 4 * b - 1, -4 * a, 4 * a, 4 * (c - b)]),
          ),
          l = size(out);
        all.push({ nodes, shape, at: mix(shape), area: (l / 2) * w, out: out.map((v) => v / l) });
      }
    }
  return all;
}

/** Solves a small full set of equations. */
function small(a: number[][], b: number[]): number[] {
  const n = b.length,
    m = a.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    const p = m.slice(i).reduce((best, r, k) => (Math.abs(r[i]) > Math.abs(m[best][i]) ? k + i : best), i);
    [m[i], m[p]] = [m[p], m[i]];
    if (Math.abs(m[i][i]) < 1e-300) {
      m[i][n] = 0;
      m[i][i] = 1;
      continue;
    }
    for (let r = 0; r < n; r++)
      if (r !== i) {
        const f = m[r][i] / m[i][i];
        if (f) for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c];
      }
  }
  return m.map((r, i) => r[n] / r[i]);
}

/** Adds a push to the nodes' forces. In a hole, a sideways push bears only on the side that it's pushed against, as a pin does. */
export function push(m: Mesh, facts: FaceFacts[], load: Load, forces: Float64Array) {
  const all = spots(m, load.faces),
    area = all.reduce((s, q) => s + q.area, 0),
    middle = all.reduce((s, q) => add(s, q.at, q.area / area), [0, 0, 0]),
    at = load.at ?? middle,
    F = load.force;
  const round = facts[load.faces[0]].kind === "cylinder" && load.faces.every((f) => facts[f].kind === "cylinder"),
    axis = facts[load.faces[0]].axis;
  let weigh = (_: Spot) => 1;
  if (round && axis) {
    const across = add(F, axis, -dot(F, axis)),
      hollow = all.reduce((s, q) => s + q.area * dot(q.out, add(q.at, facts[load.faces[0]].origin, -1)), 0) < 0;
    // All the way round, its ways out cancel. A part of a round, such as a tube's coped end, is no hole: it's welded or clamped there
    const closed = size(all.reduce((s, q) => add(s, q.out, q.area / area), [0, 0, 0])) < 0.2;
    // A pin that's mostly being tilted bears on both
    const tilted = size(load.moment) > 3 * facts[load.faces[0]].radius! * size(across);
    if (hollow && closed && !tilted && size(across) > 0.3 * size(F) && size(F))
      weigh = (q) => Math.max(0, -dot(q.out, across) / size(across));
  }
  if (load.within) {
    const reach = load.within,
      side = weigh;
    weigh = (q) => side(q) * Math.max(0, 1 - (size(add(q.at, at, -1)) / reach) ** 2);
  }
  const W = all.map((q) => q.area * weigh(q)),
    sum = W.reduce((s, w) => s + w, 0);
  if (!(sum > 0)) throw Error("A load lands on nothing. Its place is farther from the face than its reach.");
  // A push that's the same all over, plus one that grows from side to side, so that both the force and the moment come out right
  const c = all.reduce((s, q, i) => add(s, q.at, W[i] / sum), [0, 0, 0]),
    arm = add(at, c, -1),
    M = add(load.moment, cross(arm, F)),
    I = [0, 1, 2].map(() => [0, 0, 0]);
  all.forEach((q, i) => {
    const r = add(q.at, c, -1),
      rr = dot(r, r);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) I[a][b] += W[i] * ((a === b ? rr : 0) - r[a] * r[b]);
  });
  const turn = size(M) > 1e-9 * (size(F) + 1) ? small(I, M) : [0, 0, 0];
  all.forEach((q, i) => {
    const t = add(
      F.map((v) => v / sum),
      cross(turn, add(q.at, c, -1)),
    );
    q.nodes.forEach((n, j) => {
      for (let k = 0; k < 3; k++) forces[n * 3 + k] += W[i] * q.shape[j] * t[k];
    });
  });
}

/** Three corners that keep a part from drifting. They carry nothing once the loads balance. */
export function pins({ xyz, tets }: Mesh, held: Uint8Array) {
  const corners = [...new Set(Array.from(tets).filter((_, i) => i % 10 < 4))],
    P = (n: number) => [xyz[n * 3], xyz[n * 3 + 1], xyz[n * 3 + 2]],
    far = (n: number, o: number) => size(add(P(n), P(o), -1));
  const a = corners[0],
    b = corners.reduce((p, c) => (far(c, a) > far(p, a) ? c : p)),
    way = add(P(b), P(a), -1).map((v) => v / far(a, b)),
    /** How a node moves if the part spins about the line through the first two. */
    spin = (n: number) => cross(way, add(P(n), P(a), -1)),
    c = corners.reduce((p, q) => (size(spin(q)) > size(spin(p)) ? q : p));
  /** The axis that a direction is closest to. */
  const main = (v: Point) => v.reduce((best, x, k) => (Math.abs(x) > Math.abs(v[best]) ? k : best), 0);
  held.fill(1, a * 3, a * 3 + 3);
  for (const k of [0, 1, 2]) if (k !== main(way)) held[b * 3 + k] = 1;
  held[c * 3 + main(spin(c))] = 1;
}

/** Spreads what doesn't balance through the whole part, as if it were speeding up. Gives how large that was, as a share of the loads. */
export function balance({ xyz, tets }: Mesh, forces: Float64Array): number {
  const n = xyz.length / 3,
    mass = new Float64Array(n);
  let all = 0;
  for (let t = 0; t < tets.length; t += 10) {
    const [o, a, b, c] = [tets[t] * 3, tets[t + 1] * 3, tets[t + 2] * 3, tets[t + 3] * 3],
      [d, e, f] = [xyz[a] - xyz[o], xyz[a + 1] - xyz[o + 1], xyz[a + 2] - xyz[o + 2]],
      [g, h, i] = [xyz[b] - xyz[o], xyz[b + 1] - xyz[o + 1], xyz[b + 2] - xyz[o + 2]],
      [j, k, l] = [xyz[c] - xyz[o], xyz[c + 1] - xyz[o + 1], xyz[c + 2] - xyz[o + 2]],
      share = Math.abs(d * (h * l - i * k) - e * (g * l - i * j) + f * (g * k - h * j)) / 36;
    for (let q = 4; q < 10; q++) mass[tets[t + q]] += share;
    all += share * 6;
  }
  const c = [0, 0, 0],
    F = [0, 0, 0],
    M = [0, 0, 0],
    I = [0, 1, 2].map(() => [0, 0, 0]);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) c[k] += (mass[i] * xyz[i * 3 + k]) / all;
  let total = 0,
    span = 0;
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const x = xyz[j] - c[0],
      y = xyz[j + 1] - c[1],
      z = xyz[j + 2] - c[2],
      [u, v, w] = [forces[j], forces[j + 1], forces[j + 2]],
      m = mass[i];
    if (u || v || w) {
      F[0] += u;
      F[1] += v;
      F[2] += w;
      M[0] += y * w - z * v;
      M[1] += z * u - x * w;
      M[2] += x * v - y * u;
      total += Math.sqrt(u * u + v * v + w * w);
    }
    span = Math.max(span, x * x + y * y + z * z);
    I[0][0] += m * (y * y + z * z);
    I[1][1] += m * (z * z + x * x);
    I[2][2] += m * (x * x + y * y);
    I[0][1] -= m * x * y;
    I[1][2] -= m * y * z;
    I[0][2] -= m * z * x;
  }
  I[1][0] = I[0][1];
  I[2][1] = I[1][2];
  I[2][0] = I[0][2];
  const [p, q, r] = small(I, M);
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const x = xyz[j] - c[0],
      y = xyz[j + 1] - c[1],
      z = xyz[j + 2] - c[2];
    forces[j] -= mass[i] * (F[0] / all + q * z - r * y);
    forces[j + 1] -= mass[i] * (F[1] / all + r * x - p * z);
    forces[j + 2] -= mass[i] * (F[2] / all + p * y - q * x);
  }
  return total ? Math.max(size(F), size(M) / Math.sqrt(span)) / total : 0;
}
