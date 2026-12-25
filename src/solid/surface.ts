// The true surface of each face, so that points added to a mesh land on the part and not on a flat piece of an earlier mesh.
import type { FaceFacts } from "../geometry/solid.ts";
import { add, dot, type Point } from "../language/shapes.ts";
import type { Mesh } from "./shape.ts";

const size = (v: Point) => Math.hypot(v[0], v[1], v[2]);

/** Moves a point onto a surface, and gives the direction straight out of it there, one way or the other. */
export type Onto = { (p: Point): Point; out(p: Point): Point };
const on = (onto: (p: Point) => Point, out: (p: Point) => Point): Onto => Object.assign(onto, { out });
const unit = (v: Point) => {
  const l = size(v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

function exact(f: FaceFacts, points: Point[]): Onto | undefined {
  const { origin: o, axis: z, radius: r = 0, minorRadius: q = 0 } = f;
  if (f.normal) {
    const n = f.normal,
      h = dot(o, n);
    return on(
      (p) => add(p, n, h - dot(p, n)),
      () => n,
    );
  }
  if (f.kind === "sphere")
    return on(
      (p) => {
        const d = add(p, o, -1);
        return add(o, d, r / size(d));
      },
      (p) => unit(add(p, o, -1)),
    );
  if (!z) return undefined;
  /** How far along the axis, and straight out from it. */
  const split = (p: Point) => {
    const d = add(p, o, -1),
      h = dot(d, z),
      out = add(d, z, -h),
      l = size(out);
    return { h, l, out: [out[0] / l, out[1] / l, out[2] / l] };
  };
  const place = (h: number, l: number, out: Point) => add(add(o, z, h), out, l);
  if (f.kind === "cylinder")
    return on(
      (p) => {
        const { h, out } = split(p);
        return place(h, r, out);
      },
      (p) => split(p).out,
    );
  if (f.kind === "torus")
    return on(
      (p) => {
        const { h, l, out } = split(p),
          a = l - r,
          d = Math.hypot(a, h);
        return place((h * q) / d, r + (a * q) / d, out);
      },
      (p) => {
        const { h, l, out } = split(p);
        return unit(add([out[0] * (l - r), out[1] * (l - r), out[2] * (l - r)], z, h));
      },
    );
  if (f.kind === "cone") {
    const all = points.map(split),
      low = all.reduce((a, b) => (b.h < a.h ? b : a)),
      high = all.reduce((a, b) => (b.h > a.h ? b : a)),
      long = Math.hypot(high.h - low.h, high.l - low.l),
      u = (high.h - low.h) / long,
      v = (high.l - low.l) / long;
    return on(
      (p) => {
        const { h, l, out } = split(p),
          t = (h - low.h) * u + (l - low.l) * v;
        return place(low.h + t * u, low.l + t * v, out);
      },
      (p) => add([split(p).out[0] * u, split(p).out[1] * u, split(p).out[2] * u], z, -v),
    );
  }
  return undefined;
}

/** The surface under each face, or nothing where it's a shape that has no simple formula. Each is tried on the mesh's own points first. */
export function surfaces(faces: FaceFacts[], { xyz, skins }: Mesh): (Onto | undefined)[] {
  return faces.map((f, i) => {
    const points = Array.from(new Set(Array.from(skins[i]).filter((_, k) => k % 6 < 3)), (n) => [
        xyz[n * 3],
        xyz[n * 3 + 1],
        xyz[n * 3 + 2],
      ]),
      onto = exact(f, points),
      slack = 1e-4 * (1 + Math.sqrt(f.area));
    return onto && points.every((p) => size(add(onto(p), p, -1)) < slack) ? onto : undefined;
  });
}

/** Where a point lands on one surface, or on the line where two or three meet. */
export function land(p: Point, on: (Onto | undefined)[]): Point {
  if (on.includes(undefined)) return p;
  let q = p;
  for (let k = 0; k < (on.length > 1 ? 30 : 1); k++) {
    const was = q;
    for (const f of on) q = f!(q);
    if (on.length > 1 && size(add(q, was, -1)) < 1e-9) break;
  }
  return q;
}
