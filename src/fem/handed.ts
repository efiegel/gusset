// Hands a part's loads over from a structural model to its solid: everything that touches it, on the face where it touches, in the part's own axes.
import type { Body } from "../design.ts";
import { closest, reach } from "../geometry/pick.ts";
import type { Mesh } from "../geometry/solid.ts";
import { add, cross, dot, size, times, type Point } from "../language/shapes.ts";
import type { Load } from "../solid/loads.ts";
import type { Holds } from "./hold.ts";
import { touch } from "./measure.ts";
import type { Part } from "./model.ts";
import type { Stood } from "./results.ts";
import type { Study } from "./stress.ts";

/** One thing's force on the part, and its moment about `at`: N and N mm, in the design's axes. */
export type Touch = {
  from: string;
  at: Point;
  /** the way of its pin, if it has one */ way?: Point;
  /** how thick its bolt is, if that clamps the two together */ clamps?: number;
  /** how close the bolt, weld or bought part there comes to its limit */ holds?: {
    factor: number;
    text: string;
    /** what a bolt is pulled with: nothing, if the two are pushed together */ along?: number;
  };
  F: Point;
  M: Point;
};

/** What a solved pose has for solids: all that touches each part in each case, and where each part stands. */
export type Handing = {
  parts: Record<string, { keep: number; cuts: string[]; volume: number; matrix: number[] }>;
  cases: { case: string; label: string; factors: Record<string, number>; touches: Record<string, Touch[]> }[];
  limits: { limit: number; part?: string }[];
};
export function handing(study: Study): Handing {
  const m = study.runs[0].result.model.ready,
    parts = [...m.parts.values()];
  return {
    parts: Object.fromEntries(
      parts.map((p) => [p.name, { keep: p.keep, cuts: p.cuts, volume: p.real.volume, matrix: [...p.body.matrix] }]),
    ),
    cases: study.runs.flatMap(({ label, result }) =>
      result.cases.flatMap((r) =>
        r.tips
          ? []
          : [
              {
                case: r.case,
                label,
                factors: Object.fromEntries(parts.map((p) => [p.name, r.parts[p.name].factor])),
                touches: Object.fromEntries(parts.map((p) => [p.name, touches(r, p)])),
              },
            ],
      ),
    ),
    limits: m.spec.checks.filter((c) => c.kind === "strength").map(({ limit, part }) => ({ limit, part })),
  };
}

const least = (holds: Holds[]) => {
  const [h] = [...holds].filter((h) => h.kind !== "clamped").sort((a, b) => a.factor - b.factor);
  return h && { factor: h.factor, text: h.text, along: h.along };
};
/** Everything that touches a part in a solved case. */
function touches(r: Stood, p: Part): Touch[] {
  const { name } = p,
    out: Touch[] = [];
  for (const j of r.joints)
    if (!j.open)
      for (const { a, b, s } of [
        { a: j.a, b: j.b, s: 1 },
        { a: j.b, b: j.a, s: -1 },
      ])
        if (a === name)
          out.push({ from: b, at: j.at, way: j.way, clamps: j.clamps, holds: least(j.holds), F: times(j.F, s), M: times(j.M, s) });
  for (const f of r.feet) if (f.part === name && !f.open) out.push({ from: "support", at: f.at, way: f.way, F: f.F, M: f.M });
  const mine = new Set(p.ids),
    all = r.m.cases[r.k].loads.filter(([n, , own]) => mine.has(n) && own !== true);
  // What the case puts on it, and what each spring does
  for (const from of new Set(all.map(([, , own]) => (typeof own === "string" ? own : "load")))) {
    const at = p.real.center;
    let F: Point = [0, 0, 0],
      M: Point = [0, 0, 0];
    for (const [n, f, own] of all) {
      if ((own ?? "load") !== from) continue;
      F = add(F, f.slice(0, 3));
      M = add(add(M, f.slice(3)), cross(add(r.m.nodes[n], at, -1), f));
    }
    const spring = r.m.springs.find((s) => from === `the spring ${s.name}`),
      end = spring && [spring.a, spring.b].find((e) => e?.p.name === name);
    out.push(spring && end ? { from: spring.name, at: end.at, F, M: add(M, cross(add(end.at, at, -1), F), -1) } : { from, at, F, M });
  }
  return out;
}

const corners = (m: Mesh, face: number): Point[] =>
  Array.from(m.indices.subarray(m.faces[face].first * 3, (m.faces[face].first + m.faces[face].count) * 3), (i) =>
    Array.from(m.positions.subarray(i * 3, i * 3 + 3)),
  );
/** How big a hole is, if that's where a push lands. */
const bore = (m: Mesh, faces: number[]) => Math.max(0, ...faces.map((i) => m.faces[i].radius ?? 0));
type Spot = { faces: number[]; at: Point; on: Point; within?: number; /** It only took the nearest spot. */ guess?: boolean };

/** Something beside a part, with its shape put in the part's own axes. Which of the part's faces lie against it takes the longest to find, so that's kept. */
type Neighbor = { mesh: Mesh; own: (p: Point) => Point; against?: number[] };
/** Where a neighbor's push lands on a part: in a hole, on a flat face that they share, or else on the nearest spot. All in the part's own axes. */
export function land(m: Mesh, at: Point, way?: Point, neighbor?: Neighbor, holes = true): Spot {
  const all = m.faces.map((_, i) => i),
    span = size(add(m.box.slice(3), m.box.slice(0, 3), -1));
  // A hole, or a round shank, whose middle line passes through the joint
  const round = all
    .flatMap((i) => {
      const f = m.faces[i];
      if (f.kind !== "cylinder") return [];
      const along = f.axis!,
        d = add(at, f.origin, -1),
        h = dot(d, along),
        off = size(add(d, along, -h)),
        P = corners(m, i),
        hs = P.map((p) => dot(add(p, f.origin, -1), along)),
        low = Math.min(...hs),
        high = Math.max(...hs),
        out = cross(add(P[1], P[0], -1), add(P[2], P[0], -1)),
        r = add(P[0], f.origin, -1),
        hollow = dot(out, add(r, along, -dot(r, along))) < 0;
      const away = Math.max(0, low - h, h - high);
      return off < 0.35 * f.radius! && away < (way ? 0.5 * span : 8 * f.radius!) && !(way && Math.abs(dot(way, along)) < 0.9)
        ? [{ i, hollow, away, r: f.radius!, along, low, high }]
        : [];
    })
    .sort((a, b) => +b.hollow - +a.hollow || a.away - b.away || a.r - b.r);
  if (round.length && holes) {
    const [a] = round,
      mates = round.filter((b) => b.hollow === a.hollow && Math.abs(b.r / a.r - 1) < 0.01 && (a.away > 0.5 || b.away < 0.5)),
      long = Math.max(...mates.map((b) => b.high)) - Math.min(...mates.map((b) => b.low)) > 6 * a.r && a.away < 0.5;
    return { faces: mates.map((b) => b.i), at, on: reach(m, a.i, at).at, ...(long && { within: 2 * a.r }) };
  }
  // Whole faces that lie against the neighbor, such as a coped end on its tube
  if (neighbor) {
    const NEAR = 0.4;
    const lies = () => {
      // Each of the neighbor's triangles that comes near this part, with its box
      const other = neighbor.mesh.faces
        .flatMap((_, i) => {
          const P = corners(neighbor.mesh, i).map(neighbor.own);
          return Array.from({ length: P.length / 3 }, (_, t) => P.slice(t * 3, t * 3 + 3));
        })
        .map((T) => ({
          T,
          low: [0, 1, 2].map((k) => Math.min(T[0][k], T[1][k], T[2][k]) - NEAR),
          high: [0, 1, 2].map((k) => Math.max(T[0][k], T[1][k], T[2][k]) + NEAR),
        }))
        .filter(({ low, high }) => [0, 1, 2].every((k) => low[k] <= m.box[k + 3] && high[k] >= m.box[k]));
      const touching = (p: Point) =>
        other.some(
          ({ T, low, high }) =>
            p[0] >= low[0] &&
            p[0] <= high[0] &&
            p[1] >= low[1] &&
            p[1] <= high[1] &&
            p[2] >= low[2] &&
            p[2] <= high[2] &&
            size(add(p, closest(p, T[0], T[1], T[2]), -1)) < NEAR,
        );
      return all.filter((i) => {
        const P = corners(m, i),
          step = Math.max(1, Math.floor(P.length / 3 / 24)) * 3;
        let hit = 0,
          tried = 0;
        for (let t = 0; t < P.length; t += step, tried++) if (touching(times(add(add(P[t], P[t + 1]), P[t + 2]), 1 / 3))) hit++;
        return hit > 0.7 * tried;
      });
    };
    const against = (neighbor.against ??= lies()).filter((i) => reach(m, i, at).far < 0.25 * span);
    if (against.length) return { faces: against, at, on: reach(m, against[0], at).at };
  }
  // A flat face that lies against one of the neighbor's
  if (neighbor) {
    let best: (Spot & { far: number }) | undefined;
    const theirs = neighbor.mesh.faces
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f.normal)
      .map(({ i }) => corners(neighbor.mesh, i).map(neighbor.own));
    for (const i of all) {
      const n = m.faces[i].normal;
      if (!n) continue;
      const mine = corners(m, i),
        u = Math.abs(n[2]) < 0.9 ? cross(n, [0, 0, 1]) : cross(n, [1, 0, 0]),
        x = times(u, 1 / size(u)),
        y = cross(n, x),
        h = dot(mine[0], n),
        box = (P: Point[]) =>
          [x, y].map((d) => {
            const v = P.map((p) => dot(p, d));
            return [Math.min(...v), Math.max(...v)];
          }),
        A = box(mine);
      for (const P of theirs) {
        if (P.some((p) => Math.abs(dot(p, n) - h) > 0.3)) continue;
        const B = box(P),
          both = [0, 1].map((k) => [Math.max(A[k][0], B[k][0]), Math.min(A[k][1], B[k][1])]),
          wide = both.map(([a, b]) => b - a);
        if (wide[0] <= 0 || wide[1] <= 0) continue;
        const middle = both.map(([a, b]) => (a + b) / 2),
          on = reach(m, i, add(add(times(n, h), x, middle[0]), y, middle[1])).at,
          far = size(add(on, at, -1)),
          whole = [0, 1].every((k) => wide[k] > 0.95 * (A[k][1] - A[k][0]));
        if (!best || far < best.far)
          best = {
            faces: [i],
            at: whole ? at : on,
            on,
            far,
            ...(!whole && { within: Math.max(0.02 * span, 0.65 * Math.sqrt(wide[0] * wide[1])) }),
          };
      }
    }
    if (best && best.far < 0.5 * span) return best;
    // Part of a face, such as where a coped tube is welded to the side of a boss
    const boxed = (triangles: Point[][]) => ({
        triangles,
        low: [0, 1, 2].map((k) => Math.min(...triangles.flat().map((p) => p[k]))),
        high: [0, 1, 2].map((k) => Math.max(...triangles.flat().map((p) => p[k]))),
      }),
      cut = (mesh: Mesh, by: (p: Point) => Point) =>
        mesh.faces.flatMap((_, i) => {
          const P = corners(mesh, i).map(by);
          return Array.from({ length: P.length / 3 }, (_, t) => P.slice(3 * t, 3 * t + 3));
        }),
      met = touch(boxed(cut(m, (p) => p)), boxed(cut(neighbor.mesh, neighbor.own)));
    if (met) {
      const face = all.map((i) => ({ i, ...reach(m, i, met.at) })).reduce((a, b) => (b.far < a.far ? b : a));
      return { faces: [face.i], at: face.at, on: face.at, within: met.far * 1.05 };
    }
  }
  const near = all.map((i) => ({ i, ...reach(m, i, at) })).reduce((a, b) => (b.far < a.far ? b : a));
  // The ground, or a load that the model put on one of its faces: in the middle of a face it's on all of it
  if (!neighbor && near.far < 0.5) {
    const P = corners(m, near.i),
      box = [0, 1, 2].map((k) => P.map((p) => p[k])).map((v) => (Math.min(...v) + Math.max(...v)) / 2),
      whole = size(add(box, near.at, -1)) < 0.1 * span;
    return { faces: [near.i], at, on: near.at, ...(!whole && { within: 0.12 * span }) };
  }
  return { faces: [near.i], at: near.at, on: near.at, within: 0.06 * span, guess: true };
}

/** Where something goes that moves with a part: `m` was its place while the part's was `from`, and now that one's is `to`. */
function placed(m: number[], from: number[], to: number[]): number[] {
  if (from.every((v, i) => v === to[i])) return m;
  const turn = (v: Point) => {
      const own = [0, 1, 2].map((k) => dot(from.slice(k * 4, k * 4 + 3), v));
      return [0, 1, 2].map((r) => to[r] * own[0] + to[4 + r] * own[1] + to[8 + r] * own[2]);
    },
    at = add(turn(add(m.slice(12, 15), from.slice(12, 15), -1)), to.slice(12, 15));
  return [...[0, 4, 8].flatMap((c) => [...turn(m.slice(c, c + 3)), 0]), ...at, 1];
}

/** One case of a solid test, with loads on its faces. */
export type Handed = {
  name: string;
  loads: (Load & { from: string; /** It touches no face that I can find, so this is only the nearest spot. */ guess?: boolean })[];
};
/**
 * Every push on a part in some solved cases, on the face where it lands and in the part's own axes. `names` are the pieces, if several are welded into one `body`.
 * `placed` says on which faces a neighbor's push goes, for one that can't be found.
 */
export function handed(
  names: string[],
  body: Body,
  cases: { r: Handing["cases"][number]; name: string }[],
  /** Where every part stands in the model, */ parts: Handing["parts"],
  /** and its shape. */ bodies: Body[],
  /** Where the first of them was when the body was where it is. A copy, or another pose, puts both somewhere else. */ from: number[],
  chosen: (from: string) => { faces: number[]; at?: Point; within?: number } | undefined = () => undefined,
): Handed[] {
  const spots = new Map<string, Spot>(),
    beside = new Map<string, Neighbor>();
  /** A neighbor that pushes on one face in several places, such as a shelf along its beam, pushes on it near each, and not on all of it. */
  const { mesh } = body;
  const apart = (list: Handed["loads"]) =>
    list.map((l) => {
      if (l.within) return l;
      const rest = list.filter((o) => o !== l && !o.within && o.from === l.from && o.faces.join() === l.faces.join()),
        near = Math.min(...rest.map((o) => size(add(o.at!, l.at!, -1))).filter((d) => d > 0.5));
      if (near === Infinity) return l;
      const on = l.faces.map((i) => reach(mesh, i, l.at!)).reduce((a, b) => (b.far < a.far ? b : a)).at;
      return { ...l, at: on, moment: add(l.moment, cross(add(l.at!, on, -1), l.force)), within: near * 0.6 };
    });
  return cases.map(({ r, name }) => {
    // In another pose the part stands elsewhere, so its axes do too
    const M = placed(body.matrix, from, parts[names[0]].matrix),
      axes = [0, 1, 2].map((k) => M.slice(k * 4, k * 4 + 3)),
      flip = Math.sign(dot(cross(axes[0], axes[1]), axes[2])),
      turn = (v: Point) => axes.map((a) => dot(a, v)),
      own = (x: Point) => turn(add(x, M.slice(12, 15), -1));
    const every = names.flatMap((n) => r.touches[n].filter((t) => !names.includes(t.from))), // what passes between them stays inside
      most = Math.max(...every.map((t) => size(t.F))),
      all = every.filter((t) => size(t.F) > 1e-3 * most || size(t.M) > most); // N mm against N: a turn of more than 1 mm times the largest push
    return {
      name,
      loads: apart(
        all.flatMap((t) => {
          const other = bodies.find((b) => b.name === t.from),
            stands = parts[t.from]?.matrix,
            back = (x: Point) => own([0, 1, 2].map((k) => stands[k] * x[0] + stands[4 + k] * x[1] + stands[8 + k] * x[2] + stands[12 + k])),
            at = own(t.at),
            said = chosen(t.from),
            key = `${t.from} ${at.map((v) => v.toFixed(1))}`,
            neighbor = other && (beside.get(t.from) ?? { mesh: other.mesh, own: back }),
            found = (key: string, find: () => Spot) => spots.get(key) ?? (spots.set(key, find()), spots.get(key)!),
            s: Spot = said
              ? { faces: said.faces, at: said.at ?? at, on: at, within: said.within }
              : found(key, () => land(body.mesh, at, t.way && turn(t.way), neighbor)),
            F = turn(t.F),
            M = times(turn(t.M), flip);
          if (neighbor) beside.set(t.from, neighbor);
          const on = (s: Spot, force: Point, moment: Point) => ({
            from: t.from,
            faces: s.faces,
            at: s.at,
            ...(s.within && { within: s.within }),
            force,
            moment: add(moment, cross(add(at, s.at, -1), force)),
            ...(s.guess && { guess: true }),
            ...(t.clamps && t.way && { washer: { at, way: turn(t.way), r: t.clamps } }), // a washer is about twice as wide as its bolt
          });
          // A bolt only pushes and pulls. What keeps the two from turning on it is the faces that it clamps, round the hole
          const flat =
            !said && t.way && neighbor && size(M) > 1 && found(`${key} flat`, () => land(body.mesh, at, undefined, neighbor, false));
          return flat && !flat.guess
            ? [on(s, F, [0, 0, 0]), on({ ...flat, at, within: 6 * bore(body.mesh, s.faces) || flat.within }, [0, 0, 0], M)]
            : [on(s, F, M)];
        }),
      ),
    };
  });
}
