// A weld as it really runs: along the edges of one part that lie on another. It's taken as a line that can be pushed any way, and spreads a load as evenly as a stiff
// joint lets it. For a flat outline that's the usual "weld as a line" method.
import type { Body } from "../design.ts";
import type { Point } from "../language/shapes.ts";
import { add, cross, dot, length, sub, unit, type Edge, type Triangle } from "./measure.ts";

/** A short stretch of a weld, by its middle and its length. */
export type Stretch = { at: Point; long: number };
/** An edge's own stretch of one, with where it begins and ends. `own` if the edge is the first part's. */
type Run = Stretch & { ends: Edge; own: boolean };
type Box = { low: Point; high: Point };
type Facing = Box & { t: Triangle; n: Point };
type Sits = Pick<Body, "matrix" | "mesh">;

/**
 * The seam between two parts, in the design's axes: short stretches, each with its middle and its length. Nothing if they don't touch. Where they do, the weld also
 * fills a gap that's no wider than its leg, as where a channel lands on the rounded corner of a tube.
 */
export function seam(a: Sits, b: Sits, leg = 0): Stretch[] | undefined {
  const close = along(a, b, TOUCH);
  return close && leg > TOUCH ? along(a, b, leg) : close;
}
/** Places along the middle of a seam that runs straight, on one side of a plate or on both, no farther than `step` apart. Nothing for one that goes round something. */
export function stations(line: Stretch[], step: number): Point[] {
  if (line.length < 2) return [];
  const all = line.reduce((s, l) => s + l.long, 0),
    middle = line.reduce((s, l) => add(s, l.at, l.long / all), [0, 0, 0]),
    from = line.map((l) => sub(l.at, middle));
  let way = from.reduce((a, d) => (length(d) > length(a) ? d : a));
  if (!(length(way) > step)) return [];
  for (let i = 0; i < 5; i++) way = unit(from.reduce<Point>((s, d) => add(s, d, dot(d, way)), [0, 0, 0]));
  if (from.some((d) => length(cross(d, way)) > step)) return [];
  const ends = line.flatMap((l, i) => [dot(from[i], way) - l.long / 2, dot(from[i], way) + l.long / 2]),
    [low, high] = [Math.min(...ends), Math.max(...ends)],
    n = Math.ceil((high - low) / step);
  return Array.from({ length: n + 1 }, (_, i) => add(middle, way, low + ((high - low) * i) / n));
}
const TOUCH = 0.35;
function along(a: Sits, b: Sits, SLACK: number): Run[] | undefined {
  const world = ({ matrix: m }: Sits, p: ArrayLike<number>): Point =>
    [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
  const skin = (o: Sits) => {
    const had = skins.get(o);
    if (had) return had;
    const { positions: p, indices: t } = o.mesh,
      at = Array.from({ length: p.length / 3 }, (_, i) => world(o, p.subarray(3 * i, 3 * i + 3)));
    const made = Array.from({ length: t.length / 3 }, (_, i) => boxed([at[t[3 * i]], at[t[3 * i + 1]], at[t[3 * i + 2]]]));
    skins.set(o, made);
    return made;
  };
  const loops: Run[] = [];
  for (const [own, other] of [
    [a, b],
    [b, a],
  ]) {
    // Only the triangles near the other part matter, and most pairs never meet at all
    const at = around(skin(own)),
      near = skin(other).filter((t) => [0, 1, 2].every((k) => t.low[k] <= at.high[k] + SLACK && t.high[k] >= at.low[k] - SLACK));
    if (!near.length) return undefined;
    const room = around(near);
    for (const e of own.mesh.edges) {
      if (e.bend === "smooth") continue;
      const P = Array.from({ length: e.points.length / 3 }, (_, i) => world(own, e.points.subarray(3 * i, 3 * i + 3)));
      for (let i = 1; i < P.length; i++) {
        const run = sub(P[i], P[i - 1]),
          long = length(run),
          // Across a gap, only an edge that runs along the other's surface is welded to it, and not one that leads away
          welds = (q: Point, t: Facing) => {
            const d = off(q, t.t);
            return d < TOUCH || (d < SLACK && Math.abs(dot(run, t.n)) < 0.3 * long);
          },
          n = Math.max(1, Math.ceil(long / 3));
        for (let k = 0; k < n; k++) {
          const q = add(P[i - 1], sub(P[i], P[i - 1]), (k + 0.5) / n);
          if (!inside(q, room, SLACK) || !near.some((t) => inside(q, t, SLACK) && welds(q, t))) continue;
          const half = add([0, 0, 0], sub(P[i], P[i - 1]), 0.5 / n);
          loops.push({ at: q, long: long / n, ends: [sub(q, half), add(q, half)], own: own === a });
        }
      }
    }
  }
  if (!loops.length) return undefined;
  // Where edges of both parts run together, one is enough
  const mine = loops.filter((l) => l.own),
    all = [...mine, ...loops.filter((l) => !l.own && !mine.some((o) => length(sub(o.at, l.at)) < Math.max(1, 0.75 * (o.long + l.long))))];
  return outer(all);
}
/** Each part's triangles where it sits, kept. */
const skins = new WeakMap<Sits, Facing[]>();
const boxed = (t: Triangle): Facing => ({
  t,
  n: normal(t),
  low: [0, 1, 2].map((k) => Math.min(t[0][k], t[1][k], t[2][k])),
  high: [0, 1, 2].map((k) => Math.max(t[0][k], t[1][k], t[2][k])),
});
function normal([a, b, c]: Triangle): Point {
  const n = cross(sub(b, a), sub(c, a)),
    l = length(n);
  return l < 1e-9 ? [0, 0, 0] : n.map((v) => v / l);
}
const around = (all: Box[]): Box => ({
  low: [0, 1, 2].map((k) => all.reduce((v, t) => Math.min(v, t.low[k]), Infinity)),
  high: [0, 1, 2].map((k) => all.reduce((v, t) => Math.max(v, t.high[k]), -Infinity)),
});
const inside = (p: Point, { low, high }: Box, by: number) => [0, 1, 2].every((k) => p[k] >= low[k] - by && p[k] <= high[k] + by);
function off(p: Point, [a, b, c]: Triangle) {
  const n = cross(sub(b, a), sub(c, a)),
    size = length(n);
  if (size < 1e-9) return Infinity;
  const h = dot(sub(p, a), n) / size,
    q = add(p, n, -h / size),
    sides = [
      [a, b],
      [b, c],
      [c, a],
    ];
  if (sides.every(([u, v]) => dot(cross(sub(v, u), sub(q, u)), n) >= 0)) return Math.abs(h);
  return Math.min(
    ...sides.map(([u, v]) => {
      const w = sub(v, u),
        s = Math.max(0, Math.min(1, dot(sub(p, u), w) / (dot(w, w) || 1)));
      return length(sub(p, add(u, w, s)));
    }),
  );
}
/** Nobody can weld inside a tube: of loops that share a middle, only the longest counts. */
function outer(all: Run[]): Run[] {
  const left = new Set(all),
    sets: { set: Run[]; long: number; at: Point; reach: number }[] = [];
  while (left.size) {
    const [first] = left,
      set = [first];
    left.delete(first);
    for (const one of set)
      for (const o of left)
        if (one.ends.some((p) => o.ends.some((q) => length(sub(p, q)) < 0.6))) {
          set.push(o);
          left.delete(o);
        }
    const long = set.reduce((s, l) => s + l.long, 0),
      at = set.reduce((s, l) => add(s, l.at, l.long / long), [0, 0, 0]);
    sets.push({ set, long, at, reach: Math.max(...set.map((l) => length(sub(l.at, at)))) });
  }
  return sets
    .filter((s) => !sets.some((o) => o !== s && o.long > s.long && s.reach < o.reach * 0.98 && length(sub(o.at, s.at)) < 0.3 * o.reach))
    .flatMap((s) => s.set);
}

/** The most force on any mm of a seam, in N, from force F and moment M at a point. */
export function carried(line: Stretch[], at: Point, F: Point, M: Point) {
  const whole = line.reduce((s, l) => s + l.long, 0),
    c = line.reduce((s, l) => add(s, l.at, l.long / whole), [0, 0, 0]),
    m = add(M, cross(sub(at, c), F));
  // Each mm pushes back with a share of F, and with w x r for the turn w that balances m
  const I = [0, 1, 2].map((i) =>
    [0, 1, 2].map((j) =>
      line.reduce((s, l) => {
        const r = sub(l.at, c);
        return s + l.long * ((i === j ? dot(r, r) : 0) - r[i] * r[j]);
      }, 0),
    ),
  );
  const w = solve3(I, m, whole);
  return Math.max(...line.map((l) => length(add(add([0, 0, 0], F, 1 / whole), cross(w, sub(l.at, c))))));
}
/** A straight weld can't stop a turn about its own length, so that direction is made just barely stiff. */
function solve3(A: number[][], b: Point, whole: number): Point {
  const least = 1e-6 * Math.max(A[0][0], A[1][1], A[2][2], whole),
    m = A.map((r, i) => [...r.map((v, j) => v + (i === j ? least : 0)), b[i]]);
  for (let i = 0; i < 3; i++) {
    const p = [i, i + 1, i + 2].filter((k) => k < 3).reduce((x, y) => (Math.abs(m[y][i]) > Math.abs(m[x][i]) ? y : x));
    [m[i], m[p]] = [m[p], m[i]];
    for (let r = 0; r < 3; r++)
      if (r !== i) {
        const f = m[r][i] / m[i][i];
        for (let k = i; k < 4; k++) m[r][k] -= f * m[i][k];
      }
  }
  return m.map((r, i) => r[3] / r[i]);
}
