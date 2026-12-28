// Which parts share room, from their exact shapes. A pair that's been looked at before, sitting the same way, isn't looked at again.
import { hash, notes } from "../cache.ts";
import { boltsOf } from "./bolts.ts";
import { exact, moved, whole, type Body, type Built } from "../design.ts";
import { engine, point, vec, type Shape } from "../geometry/engine.ts";
import { matches } from "../language/names.ts";
import { add, dot, type Point } from "../language/shapes.ts";

/** Two parts in one place: how much room they share in mm3, about how deep, and where. */
export type Clash = {
  pair: [string, string];
  volume: number;
  deep: number;
  at: Point;
  /** Why they may meet when something moves. */ stops?: string;
};
/** Two parts closer than was asked, and how far apart they are. 0 means that they touch. */
export type Near = { pair: [string, string]; gap: number };

type Found = { volume: number; deep: number; at: Point } | 0;
const seen = notes<Found>("clashes"),
  gaps = notes<number>("gaps");

const corners = (b: Body) => {
  const { low, high } = b.solid;
  return [low[0], high[0]].flatMap((x) => [low[1], high[1]].flatMap((y) => [low[2], high[2]].map((z) => [x, y, z])));
};
const box = (p: Point[]) => ({
  low: [0, 1, 2].map((k) => Math.min(...p.map((q) => q[k]))),
  high: [0, 1, 2].map((k) => Math.max(...p.map((q) => q[k]))),
});
type Box = ReturnType<typeof box>;
const apart = (a: Box, b: Box, by: number) => [0, 1, 2].some((k) => a.low[k] > b.high[k] + by || b.low[k] > a.high[k] + by);
/** From the design's axes into a part's own. */
const into = (m: number[], p: Point) => {
  const d = add(p, m.slice(12, 15), -1);
  return [0, 1, 2].map((c) => dot(m.slice(c * 4, c * 4 + 3), d));
};
/** Where `b` sits, seen from `a`. */
const between = (a: Body, b: Body) =>
  [0, 1, 2, 3].flatMap((c) => {
    const v = b.matrix.slice(c * 4, c * 4 + 3);
    return [...(c < 3 ? [0, 1, 2].map((k) => dot(a.matrix.slice(k * 4, k * 4 + 3), v)) : into(a.matrix, v)), c < 3 ? 0 : 1];
  });

/** Pairs whose boxes come within `by` of each other, whichever part's axes they're lined up with. */
function* close(bodies: Body[], by: number): Generator<[Body, Body, string]> {
  const world = bodies.map((b) => box(corners(b).map((p) => moved(b.matrix, p))));
  for (let i = 0; i < bodies.length; i++)
    for (let j = i + 1; j < bodies.length; j++) {
      const [a, b] = [bodies[i], bodies[j]];
      if (apart(world[i], world[j], by)) continue;
      if (
        [
          [a, b],
          [b, a],
        ].some(([p, q]) => apart(p.solid, box(corners(q).map((c) => into(p.matrix, moved(q.matrix, c)))), by))
      )
        continue;
      yield [a, b, hash([a.key, b.key, between(a, b).map((v) => Math.round(v * 1e4)), by])];
    }
}

/** Whether the two surfaces come near each other anywhere, going by their triangles' boxes. Much quicker than an exact overlap. */
function meet(a: Body, b: Body) {
  const SLACK = 0.3,
    A = boxes(a.mesh.positions, a.mesh.indices),
    B = boxes(put(between(a, b), b.mesh.positions), b.mesh.indices),
    [wa, wb] = [around(A), around(B)];
  // One wholly inside the other's box could be buried in it without their surfaces meeting
  if (
    [
      [wa, wb],
      [wb, wa],
    ].some(([p, q]) => p[0] >= q[0] && p[1] >= q[1] && p[2] >= q[2] && p[3] <= q[3] && p[4] <= q[4] && p[5] <= q[5])
  )
    return true;
  const hit = (t: Float64Array, i: number, w: Float64Array, j: number) =>
    t[i] <= w[j + 3] + SLACK &&
    t[i + 3] >= w[j] - SLACK &&
    t[i + 1] <= w[j + 4] + SLACK &&
    t[i + 4] >= w[j + 1] - SLACK &&
    t[i + 2] <= w[j + 5] + SLACK &&
    t[i + 5] >= w[j + 2] - SLACK;
  const some = (t: Float64Array, w: Float64Array) => {
    const out: number[] = [];
    for (let i = 0; i < t.length; i += 6) if (hit(t, i, w, 0)) out.push(i);
    return out.sort((x, y) => t[x] - t[y]);
  };
  const la = some(A, wb),
    lb = some(B, wa);
  let open: number[] = [],
    next = 0;
  for (const i of la) {
    while (next < lb.length && B[lb[next]] <= A[i + 3] + SLACK) open.push(lb[next++]);
    open = open.filter((j) => B[j + 3] >= A[i] - SLACK);
    if (open.some((j) => hit(A, i, B, j))) return true;
  }
  return false;
}
function put(m: number[], p: ArrayLike<number>) {
  const out = new Float64Array(p.length);
  for (let i = 0; i < p.length; i += 3)
    for (let r = 0; r < 3; r++) out[i + r] = m[r] * p[i] + m[4 + r] * p[i + 1] + m[8 + r] * p[i + 2] + m[12 + r];
  return out;
}
/** Each triangle's box: its lowest corner, then its highest. */
function boxes(p: ArrayLike<number>, t: ArrayLike<number>) {
  const out = new Float64Array(t.length * 2);
  for (let i = 0; i < t.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const x = p[t[i] * 3 + k],
        y = p[t[i + 1] * 3 + k],
        z = p[t[i + 2] * 3 + k];
      out[i * 2 + k] = Math.min(x, y, z);
      out[i * 2 + 3 + k] = Math.max(x, y, z);
    }
  return out;
}
function around(t: Float64Array) {
  const w = Float64Array.of(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity);
  for (let i = 0; i < t.length; i += 6)
    for (let k = 0; k < 3; k++) {
      if (t[i + k] < w[k]) w[k] = t[i + k];
      if (t[i + 3 + k] > w[3 + k]) w[3 + k] = t[i + 3 + k];
    }
  return w;
}

async function shapes() {
  const k = await engine(),
    own = new Map<string, Shape>();
  return {
    k,
    at(b: Body) {
      const name = b.key + b.mirrored;
      if (!own.has(name)) {
        const s = k.fromBREPBinary(exact(b.key));
        own.set(name, b.mirrored ? k.mirror(s, vec([0, 0, 0]), vec([1, 0, 0])) : s);
      }
      // A mirrored part is turned over first, and what's left is a plain move.
      const m = b.matrix,
        x = b.mirrored ? -1 : 1;
      return k.located(
        own.get(name)!,
        [0, 1, 2].flatMap((r) => [x * m[r], m[4 + r], m[8 + r], m[12 + r]]),
      );
    },
  };
}

/** Every pair that shares room. Parts that only touch don't. */
export async function clashes({ bodies, overlaps }: Built): Promise<Clash[]> {
  const said = (a: Body, b: Body, moving: boolean) =>
      overlaps.find(
        (o) => !!o.moving === moving && ((matches(o.a, a.name) && matches(o.b, b.name)) || (matches(o.a, b.name) && matches(o.b, a.name))),
      ),
    meant = (a: Body, b: Body) => said(a, b, false),
    pairs = [...close(bodies, 0)].filter(([a, b]) => !meant(a, b));
  for (const [a, b, key] of pairs) if (!seen.has(key) && !meet(a, b)) seen.get(key, () => 0);
  const s = pairs.some(([, , key]) => !seen.has(key)) ? await shapes() : undefined;
  return pairs.flatMap(([a, b, key]) => {
    const f = seen.get(key, () => {
      const { k, at } = s!,
        both = k.common(at(a), at(b)),
        volume = k.subShapeCount(both, "solid") ? k.getVolume(both) : 0,
        deep = volume ? (2 * volume) / k.getSurfaceArea(both) : 0;
      return volume > 0.01 && deep > 0.005 ? { volume, deep, at: into(a.matrix, point(k.getCenterOfMass(both))) } : 0;
    });
    return f ? [{ pair: [a.name, b.name], ...f, at: moved(a.matrix, f.at), stops: said(a, b, true)?.why }] : [];
  });
}

/** Every pair closer than `by` mm that doesn't touch, or all of them with `touching`. */
export async function near({ bodies }: Pick<Built, "bodies">, by: number, touching = false): Promise<Near[]> {
  const pairs = [...close(bodies, by)],
    s = pairs.some(([, , key]) => !gaps.has(key)) ? await shapes() : undefined;
  return pairs
    .map(([a, b, key]): Near => ({ pair: [a.name, b.name], gap: gaps.get(key, () => s!.k.distanceBetween(s!.at(a), s!.at(b))) }))
    .filter((n) => n.gap <= by && (touching || n.gap > 1e-3));
}

/** Pieces of a weldment that nothing joins to the rest of it, and how far off the nearest piece is, if it's close. */
export async function loose({ bodies }: Pick<Built, "bodies">): Promise<{ name: string; near?: Near }[]> {
  const sets = new Map<string, Body[]>();
  for (const b of bodies) {
    const own = whole(b);
    if (own !== undefined) sets.set(own, [...(sets.get(own) ?? []), b]);
  }
  const out: { name: string; near?: Near }[] = [];
  for (const own of sets.values()) {
    const pairs = await near({ bodies: own }, 50, true),
      joined = new Set([own.reduce((a, b) => (b.solid.volume > a.solid.volume ? b : a)).name]);
    for (let more = true; more;) {
      more = false;
      for (const { pair, gap } of pairs)
        if (gap < 0.2 && joined.has(pair[0]) !== joined.has(pair[1])) {
          pair.forEach((n) => joined.add(n));
          more = true;
        }
    }
    for (const b of own)
      if (!joined.has(b.name))
        out.push({
          name: b.name,
          near: pairs.filter(({ pair }) => pair.includes(b.name) && pair.some((n) => joined.has(n))).sort((p, q) => p.gap - q.gap)[0],
        });
  }
  return out;
}

/** Parts that nothing joins to the rest: each by itself, or a few that touch only each other. Often somebody moved what they were on. */
export async function adrift(built: Built): Promise<string[][]> {
  const bodies = built.bodies.filter((b) => b.part.about.stands === undefined),
    group = new Map(bodies.map((b) => [b.name, [b.name]])),
    tie = (a: string, b: string) => {
      const [p, q] = [group.get(a), group.get(b)];
      if (!p || !q || p === q) return;
      p.push(...q);
      for (const n of q) group.set(n, p);
    };
  for (const { pair } of await near({ bodies }, 1.5, true)) tie(...pair);
  for (const { plies } of boltsOf(built)) for (const p of plies) tie(plies[0].body.name, p.body.name);
  // A joint's two sides may stand a little apart, with a washer or a bearing that isn't drawn
  for (const { on, moves } of built.pivots) {
    const [a, b] = [on, moves].map((w) => bodies.filter((o) => matches(w, o.name)));
    for (const p of a)
      for (const q of b)
        if (group.get(p.name) !== group.get(q.name) && (await near({ bodies: [p, q] }, 25, true)).length) tie(p.name, q.name);
  }
  const all = [...new Set(group.values())].sort((a, b) => b.length - a.length);
  return all.slice(1);
}

/** Gives a function for the least gap between two groups of parts. 0 means that they touch or overlap. */
export async function gapper() {
  const { k, at } = await shapes();
  return (a: Body[], b: Body[]) => {
    const boxes = (list: Body[]) => list.map((o) => ({ o, box: box(corners(o).map((p) => moved(o.matrix, p))) })),
      B = boxes(b),
      pairs = boxes(a)
        .flatMap((p) =>
          B.filter((q) => q.o !== p.o).map((q) => ({
            p,
            q,
            far: Math.hypot(...[0, 1, 2].map((i) => Math.max(0, p.box.low[i] - q.box.high[i], q.box.low[i] - p.box.high[i]))),
          })),
        )
        .sort((x, y) => x.far - y.far);
    let least = Infinity;
    for (const { p, q, far } of pairs) {
      if (far >= least) break; // no pair after this can be nearer
      least = Math.min(
        least,
        gaps.get(hash([p.o.key, q.o.key, between(p.o, q.o).map((v) => Math.round(v * 1e4)), "gap"]), () =>
          k.distanceBetween(at(p.o), at(q.o)),
        ),
      );
    }
    return least;
  };
}
