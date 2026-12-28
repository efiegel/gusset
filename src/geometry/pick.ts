// Finds a built part's faces by the names that its file gives them, and names a face the same way.
import { add, cross, dot, size, type Point } from "../language/shapes.ts";
import type { Mesh } from "./solid.ts";

const TOWARD: Record<string, Point> = {
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  back: [0, 1, 0],
  front: [0, -1, 0],
};
const NAME = /^(\w+(?:\[\d+\])?)(?:\.(\w+)(?:\((\d+)\))?)?(?:\.near\(\[([^\]]+)\]\))?$/;

/** The closest point of a triangle. */
export function closest(p: Point, a: Point, b: Point, c: Point): Point {
  const ab = add(b, a, -1),
    ac = add(c, a, -1),
    n = cross(ab, ac),
    nn = dot(n, n),
    ap = add(p, a, -1);
  if (nn > 0) {
    const v = dot(cross(ap, ac), n) / nn,
      w = dot(cross(ab, ap), n) / nn;
    if (v >= 0 && w >= 0 && v + w <= 1) return add(add(a, ab, v), ac, w);
  }
  const side = (s: Point, e: Point) => {
    const d = add(e, s, -1),
      t = Math.max(0, Math.min(1, dot(add(p, s, -1), d) / (dot(d, d) || 1)));
    return add(s, d, t);
  };
  return [side(a, b), side(b, c), side(c, a)].reduce((x, y) => (size(add(p, y, -1)) < size(add(p, x, -1)) ? y : x));
}

/** The closest point of a face, and how far it is. */
export function reach(m: Mesh, face: number, p: Point): { at: Point; far: number } {
  const { first, count } = m.faces[face],
    P = (i: number) => Array.from(m.positions.subarray(m.indices[i] * 3, m.indices[i] * 3 + 3));
  let best = { at: p, far: Infinity };
  for (let i = first * 3; i < (first + count) * 3; i += 3) {
    const at = closest(p, P(i), P(i + 1), P(i + 2)),
      far = size(add(p, at, -1));
    if (far < best.far) best = { at, far };
  }
  return best;
}

/** The faces that a name means, such as bore.side, block.top or lug.sides.near([0, 0, 5]). A feature's name alone means all of its faces. */
export function pick(m: Mesh, name: string): number[] {
  const [, of, what = "all", number, near] = NAME.exec(name.replace(/\s+/g, "")) ?? [],
    way = TOWARD[what];
  if (!of) return [];
  let hits = m.faces.flatMap((f, i) => {
    const own = f.from.filter((t) => t.of === of);
    if (way) return own.length && f.normal && dot(f.normal, way) > 0.99999 ? [i] : [];
    return own.some(
      (t) =>
        what === "all" ||
        (number !== undefined ? t.side === +number : t.name === ({ sides: "side", wall: "side", floor: "end" }[what] ?? what)),
    )
      ? [i]
      : [];
  });
  if (way && !near) {
    const h = (i: number) => dot(m.faces[i].origin, way),
      far = Math.max(...hits.map(h));
    hits = hits.filter((i) => h(i) > far - 1e-4);
  }
  if (near) {
    const p = near.split(",").map(Number),
      far = new Map(hits.map((i) => [i, reach(m, i, p).far]));
    hits = hits.sort((a, b) => far.get(a)! - far.get(b)!).slice(0, 1);
  }
  return hits;
}

/** What to call a face, so that `pick` finds just that one. `at` is a place on it, to tell it from others. */
export function nameOf(m: Mesh, face: number, at: Point): string {
  const f = m.faces[face],
    alone = (n: string) => {
      const got = pick(m, n);
      return got.length === 1 && got[0] === face;
    },
    names = f.from.flatMap((t) => {
      const ways = f.normal ? Object.keys(TOWARD).filter((w) => dot(f.normal!, TOWARD[w]) > 0.99999) : [];
      return [...ways, ...(t.side !== undefined ? [`side(${t.side})`] : []), t.name === "side" ? "sides" : t.name].map(
        (n) => `${t.of}.${n}`,
      );
    });
  return names.find(alone) ?? names.map((n) => `${n}.near([${at.map((v) => +v.toFixed(1)).join(", ")}])`).find(alone) ?? names[0];
}

/** Every name that could be used, to help with one that couldn't. */
export const known = (m: Mesh): string[] => [
  ...new Set(
    m.faces.flatMap((f, i) =>
      f.from.map((t) => (f.normal || t.name !== "side" ? nameOf(m, i, f.origin).split(".near")[0] : `${t.of}.sides`)),
    ),
  ),
];
