// The shapes that a structure takes most easily: the ones in which it bows under a squeeze, or swings by itself.
//
// Both are the same search, after Lanczos. `push` says what forces go with a movement (a squeeze's, or the weight's own inertia), and `again` how the
// structure moves under forces. The softer a shape, the more it's magnified on each round.

import type { Lump } from "./pieces.ts";
import type { Structure } from "./solve.ts";

type Flow = (x: Float64Array) => Float64Array;
/** One value, and how much of each `xs` is in its shape. */
type Top = { value: number; mix: number[] };

export const times = (a: Float64Array, b: Float64Array) => {
  let v = 0;
  for (let i = 0; i < a.length; i++) v += a[i] * b[i];
  return v;
};
export const less = (a: Float64Array, b: Float64Array, v: number) => {
  for (let i = 0; i < a.length; i++) a[i] -= v * b[i];
};

/** Starts from the forces `f`, and goes on until the `want` softest shapes stand still. `top` is their values, highest first, each with its `mix` of `xs`. */
export function softest(f: Float64Array, push: Flow, again: Flow, want = 2) {
  let x = again(f);
  const xs: Float64Array[] = [],
    fs: Float64Array[] = [],
    a: number[] = [],
    b: number[] = [];
  let was: number[] = Array(want).fill(0),
    calm = 0,
    top: Top[] = [];
  for (let n = 0; n < 60 * Math.max(1, want / 2); n++) {
    const s = times(x, f);
    if (!(s > 0)) break;
    const by = 1 / Math.sqrt(s);
    if (n) b.push(1 / by);
    if (n && 1 / by < 1e-9 * Math.max(...a.map(Math.abs), 1e-300)) break; // nothing new is left to find
    x = x.map((v) => v * by);
    f = f.map((v) => v * by);
    xs.push(x);
    fs.push(f);
    const g = push(x),
      y = again(g);
    a.push(times(y, f));
    top = shapes(a, b);
    const now = was.map((_, k) => top[k]?.value ?? 0);
    calm = now.every((v, k) => Math.abs(v - was[k]) < 1e-5 * Math.abs(want > 2 ? v : now[0])) ? calm + 1 : 0;
    was = now;
    if (calm >= 3) break;
    for (let twice = 0; twice < 2; twice++)
      xs.forEach((_, k) => {
        const v = times(y, fs[k]);
        less(y, xs[k], v);
        less(g, fs[k], v);
      });
    x = y;
    f = g;
  }
  return { top, xs, fs };
}

/** How it swings by itself: the lowest frequencies, in Hz, each with how every node moves. `mass` is each node's in tonnes, and `lumps` how a rigid lump resists turning. */
export function swings({ held, nodes }: Structure, again: Flow, mass: Float64Array, lumps: Lump[], want = 6) {
  const size = nodes.length * 6,
    push = (x: Float64Array) => {
      const f = new Float64Array(size);
      for (let n = 0; n < nodes.length; n++) for (let d = 0; d < 3; d++) f[n * 6 + d] = mass[n] * x[n * 6 + d];
      for (const { node, turn } of lumps)
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) f[node * 6 + 3 + r] += turn[r][c] * x[node * 6 + 3 + c];
      return f;
    },
    // A bit of every movement, so that no shape is missed
    first = Float64Array.from({ length: size }, (_, i) => Math.sin(i * 12.9898 + 1) + 0.3);
  for (const [n, d] of held) first[n * 6 + d] = 0;
  const { top, xs } = softest(push(again(push(first))), push, again, want);
  return top
    .filter((t) => t.value > 1e-9 * top[0].value)
    .slice(0, want)
    .map(({ value, mix }) => {
      const shape = new Float64Array(size);
      mix.forEach((v, k) => less(shape, xs[k], -v));
      return { hz: 1 / (2 * Math.PI * Math.sqrt(value)), shape };
    });
}

/** The values of a small matrix with `a` down its middle and `b` beside that, highest first, each with the mix that gives it. */
function shapes(a: number[], b: number[]): Top[] {
  const n = Math.min(a.length, b.length + 1),
    M = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => (i === j ? a[i] : Math.abs(i - j) === 1 ? b[Math.min(i, j)] : 0)),
    ),
    V: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  // Jacobi's method: turn away the largest leftovers until only the middle is left.
  for (let round = 0; round < 40; round++) {
    let left = 0;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        left += M[p][q] ** 2;
        if (Math.abs(M[p][q]) < 1e-300) continue;
        const h = (M[q][q] - M[p][p]) / (2 * M[p][q]),
          t = Math.sign(h || 1) / (Math.abs(h) + Math.hypot(h, 1)),
          c = 1 / Math.hypot(t, 1),
          s = t * c;
        for (let k = 0; k < n; k++) [M[k][p], M[k][q]] = [c * M[k][p] - s * M[k][q], s * M[k][p] + c * M[k][q]];
        for (let k = 0; k < n; k++) [M[p][k], M[q][k]] = [c * M[p][k] - s * M[q][k], s * M[p][k] + c * M[q][k]];
        for (let k = 0; k < n; k++) [V[k][p], V[k][q]] = [c * V[k][p] - s * V[k][q], s * V[k][p] + c * V[k][q]];
      }
    if (left < 1e-26 * Math.max(...a.map((v) => v * v), 1e-300)) break;
  }
  return M.map((row, i) => ({ value: row[i], mix: V.map((v) => v[i]) })).sort((u, v) => v.value - u.value);
}
