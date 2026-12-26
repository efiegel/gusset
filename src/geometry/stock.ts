// What a part is cut from: a length of tube, with its bends and how its ends are coped, or a bar, a plate or a block.
import type { Part } from "../language/part.ts";
import type { Solid } from "../language/evaluate.ts";
import { add, cross, dot, edgesOf, runs, size, unit, type Area, type Point } from "../language/shapes.ts";
import type { SolidFacts } from "./solid.ts";

/** `at` is where the bend starts, along the tube from its first end. `spin` is how far to roll the tube since the bend before. */
export type Bend = { at: number; turn: number; spin: number; radius: number };
/** An end that's cut to fit a neighbor: how wide that is, and the angle between the two. 90 is square to it. */
export type Cope = { to: string; d: number; angle: number };
export type Stock =
  | { form: "tube" | "bar"; d: number; wall: number; long: number; bends: Bend[]; ends: [Cope?, Cope?] }
  /** Square or rectangular tube. */
  | { form: "box"; high: number; wide: number; wall: number; long: number }
  | { form: "section"; name: string; long: number }
  /** `bends` is how many a sheet has: then these are the sizes of the flat piece. */
  | { form: "plate" | "block"; thick: number; long: number; wide: number; bends?: number };
type Tube = Extract<Solid, { is: "tube" }> & { path: Point[] };

/** The part's only tube, if that's all that it's made of. Cuts don't matter. */
function tubeOf({ steps }: Part): Tube | undefined {
  const made = steps.flatMap((s) => (s.do === "add" ? [s.solid] : []));
  return made.length === 1 && made[0].is === "tube" && Array.isArray(made[0].path) ? (made[0] as Tube) : undefined;
}

/** A tube's middle line as points close together, 5 degrees apart round its bends. */
export function middle(part: Part): { points: Point[]; r: number } | undefined {
  const tube = tubeOf(part);
  if (!tube) return undefined;
  const points = [tube.path[0]];
  for (const { from, to, via, turn } of runs(tube.path, tube.bend)) {
    if (!via) {
      points.push(to);
      continue;
    }
    const n = Math.ceil(turn! / 5),
      half = ((turn! / 2) * Math.PI) / 180,
      chord = add(to, from, -1),
      r = size(chord) / 2 / Math.sin(half),
      x = unit(chord),
      y = unit(add(via, add(from, chord, 0.5), -1)),
      center = add(via, y, -r);
    for (let i = 1; i <= n; i++) {
      const a = -half + (2 * half * i) / n;
      points.push(add(add(center, x, r * Math.sin(a)), y, r * Math.cos(a)));
    }
  }
  return { points, r: tube.r };
}
/** How far along a line of points each of them is. */
export const run = (points: Point[]) => {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + size(add(points[i], points[i - 1], -1)));
  return at;
};
/** The point that's so far along a line of points. */
export function spotAt(points: Point[], at: number[], t: number): Point {
  let i = 1;
  while (i < at.length - 1 && at[i] < t) i++;
  return add(points[i - 1], add(points[i], points[i - 1], -1), (t - at[i - 1]) / (at[i] - at[i - 1]));
}
/** The nearest place on a line of points: how far off, and how far along. */
export function closest(points: Point[], at: number[], p: Point): { d: number; t: number } {
  // Asked hundreds of thousands of times in a stress run, so it makes no arrays
  let near = Infinity,
    t = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]],
      ex = b[0] - a[0],
      ey = b[1] - a[1],
      ez = b[2] - a[2],
      px = p[0] - a[0],
      py = p[1] - a[1],
      pz = p[2] - a[2],
      f = Math.max(0, Math.min(1, (px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez))),
      d = (px - ex * f) ** 2 + (py - ey * f) ** 2 + (pz - ez * f) ** 2;
    if (d < near) {
      near = d;
      t = at[i - 1] + f * (at[i] - at[i - 1]);
    }
  }
  return { d: Math.sqrt(near), t };
}

const deg = (a: number) => (a * 180) / Math.PI,
  between = (u: Point, v: Point) => deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v)))));

/** The outside of a rectangular tube and its wall, if that's what an outline is: one rectangle less another, the same all round. */
export function boxed(area: Area): { high: number; wide: number; wall: number } | undefined {
  if (area.is !== "cut" || area.a.is !== "loop" || area.b.is !== "loop") return undefined;
  const [out, inner] = [area.a, area.b].map(({ pieces }) =>
      [0, 1].map((k) => [Math.min(...pieces.map((p) => p.to[k])), Math.max(...pieces.map((p) => p.to[k]))]),
    ),
    walls = [0, 1].flatMap((k) => [inner[k][0] - out[k][0], out[k][1] - inner[k][1]]),
    [wide, high] = out.map(([low, top]) => top - low),
    // both have to be rectangles, though their corners may be round
    full = [area.a, area.b].every((a, i) => {
      const [w, h] = (i ? inner : out).map(([low, top]) => top - low),
        own = edgesOf(a).reduce((t, [p, q]) => t + (p[0] * q[1] - q[0] * p[1]) / 2, 0);
      return own > 0.9 * w * h;
    });
  return full && walls[0] > 0 && walls.every((w) => Math.abs(w - walls[0]) < 0.02 * walls[0])
    ? { high: Math.max(high, wide), wide: Math.min(high, wide), wall: walls[0] }
    : undefined;
}
/** A circle with a smaller one taken from its middle. */
const ringed = (a: Area): { r: number; inner: number } | undefined =>
  a.is === "cut" && a.a.is === "circle" && a.b.is === "circle" && size(add(a.a.center, a.b.center, -1)) < 1e-6
    ? { r: a.a.r, inner: a.b.r }
    : undefined;
/** Whether a part is only its stock, sawn off square: its size says it all, and it needs no drawing. */
export function sawn(part: Part, solid: SolidFacts): boolean {
  // However small, a hole or a boss needs a drawing. Fitting against a tube's rounded corner takes a sliver, and the weld fills it.
  if (part.steps.some((o) => o.do !== "add" && o.do !== "fit") || part.steps.filter((o) => o.do === "add").length !== 1) return false;
  const s = stock(part, solid),
    first = part.steps.find((o) => o.do === "add"),
    area = first?.do === "add" && first.solid.is === "extrude" ? first.solid.sketch.area : undefined;
  let full: number;
  if (solid.flat) return false;
  if ("d" in s) {
    if (s.bends.length || s.ends.some((e) => e)) return false;
    full = (Math.PI / 4) * (s.d ** 2 - (s.wall ? s.d - 2 * s.wall : 0) ** 2) * s.long;
  } else if (s.form === "plate" || s.form === "block") full = s.thick * s.wide * s.long;
  else full = edgesOf(area!).reduce((t, [p, q]) => t + (p[0] * q[1] - q[0] * p[1]) / 2, 0) * s.long;
  return Math.abs(solid.volume / full - 1) < 0.01;
}

const known = new WeakMap<SolidFacts, Stock>();
export function stock(part: Part, solid: SolidFacts): Stock {
  if (!known.has(solid)) known.set(solid, worked(part, solid));
  return known.get(solid)!;
}
function worked(part: Part, solid: SolidFacts): Stock {
  const spots: Point[] = [],
    p = solid.mesh!.positions;
  for (let i = 0; i < p.length; i += 3) spots.push([p[i], p[i + 1], p[i + 2]]);
  const { flat } = solid;
  if (flat) {
    const [wide, long] = [flat.wide, flat.high].sort((a, b) => a - b);
    return { form: "plate", thick: flat.thick, wide, long, bends: flat.bends.length };
  }
  const tube = tubeOf(part);
  if (tube) {
    const { points } = middle(part)!,
      at = run(points),
      // measured to its longest lip, which is how long to saw it
      on = spots.map((q) => closest(points, at, q).t),
      [from, to] = [Math.min(...on), Math.max(...on)];
    let gone = 0,
      last: Point | undefined;
    const bends: Bend[] = [];
    runs(tube.path, tube.bend).forEach(({ from: a, to: b, via, turn, corner }) => {
      if (via) {
        const u = unit(add(a, corner!, -1)),
          v = unit(add(b, corner!, -1)),
          n = unit(cross(v, u)),
          angle = last ? between(last, n) : 0,
          roll = angle > 179.95 ? 180 : last && dot(cross(last, n), u) < 0 ? -angle : angle;
        bends.push({ at: gone - from, turn: turn!, spin: roll, radius: tube.bend });
        last = n;
      }
      gone += via ? (tube.bend * turn! * Math.PI) / 180 : size(add(b, a, -1));
    });
    const fits = part.steps.flatMap((s) => (s.do === "fit" ? s.to : [])),
      end = (e: 0 | 1): Cope | undefined => {
        const tip = spotAt(points, at, e ? to : from),
          way = unit(add(tip, tube.path.at(e ? -2 : 1)!, -1));
        for (const f of fits) {
          if (f.solid.is !== "tube" || !Array.isArray(f.solid.path)) continue;
          const its = f.solid.path;
          for (const { from: a, to: b } of runs(its, 0))
            if (closest([a, b], run([a, b]), tip).d < f.solid.r + 1) {
              const angle = between(way, unit(add(b, a, -1)));
              if (angle > 10 && angle < 170) return { to: f.name, d: f.solid.r * 2, angle: Math.min(angle, 180 - angle) };
            }
        }
        return undefined;
      };
    return {
      form: tube.inner > 0 ? "tube" : "bar",
      d: tube.r * 2,
      wall: tube.inner > 0 ? tube.r - tube.inner : 0,
      long: to - from,
      bends,
      ends: [end(0), end(1)],
    };
  }
  // Anything else is measured square to what it was first drawn on
  const first = part.steps.find((s) => s.do === "add"),
    sketch = first?.do === "add" && (first.solid.is === "extrude" || first.solid.is === "revolve") ? first.solid.sketch : undefined,
    on = sketch?.on,
    axes =
      on?.is === "frame"
        ? [on.x, cross(on.z, on.x), on.z]
        : [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ];
  const spans = axes.map((a) => {
    const h = spots.map((q) => dot(q, a));
    return Math.max(...h) - Math.min(...h);
  });
  /** Which of the three runs the way that it's extruded. */
  const along = on?.is === "plane" ? { yz: 0, xz: 1, xy: 2 }[on.name] : 2;
  if (first?.do === "add" && first.solid.is === "extrude" && sketch!.area.name)
    return { form: "section", name: sketch!.area.name, long: spans[along] };
  const hollow = first?.do === "add" && first.solid.is === "extrude" && boxed(sketch!.area);
  if (hollow) return { form: "box", ...hollow, long: spans[along] };
  const ring = first?.do === "add" && first.solid.is === "extrude" && ringed(sketch!.area);
  if (ring && spans[along] > ring.r && part.steps.filter((s) => s.do === "add").length === 1)
    return { form: "tube", d: ring.r * 2, wall: ring.r - ring.inner, long: spans[along], bends: [], ends: [undefined, undefined] };
  if (
    first?.do === "add" &&
    first.solid.is === "extrude" &&
    sketch!.area.is === "circle" &&
    part.steps.filter((s) => s.do === "add").length === 1
  ) {
    if (spans[along] > sketch!.area.r)
      return { form: "bar", d: sketch!.area.r * 2, wall: 0, long: spans[along], bends: [], ends: [undefined, undefined] };
  }
  // Turned from round: the same across both ways, whether it's a shaft or a disc
  const about = first?.do === "add" && first.solid.is === "revolve" ? first.solid.about : undefined,
    round = (a: Area): boolean => a.is === "circle" || (a.is === "cut" && round(a.a)),
    way = about
      ? about.findIndex((v) => Math.abs(v) > 0.9999)
      : first?.do === "add" && first.solid.is === "extrude" && round(sketch!.area)
        ? along
        : -1,
    across = spans.filter((_, k) => k !== way);
  if (way >= 0 && Math.abs(across[0] - across[1]) < 0.01 * across[0])
    return { form: "bar", d: Math.max(...across), wall: 0, long: spans[way], bends: [], ends: [undefined, undefined] };
  const [thick, wide, long] = [...spans].sort((a, b) => a - b);
  return { form: thick < wide / 4 ? "plate" : "block", thick, wide, long };
}
