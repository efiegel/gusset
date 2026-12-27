// Starts OpenCascade, once. Only this folder talks to it.
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import { add, cross, dot, times, type Point } from "../language/shapes.ts";

export type Shape = ShapeHandle;
let started: Promise<OcctKernel> | undefined;
export const engine = () => (started ??= start());
/** OpenCascade keeps the `console.log` that it finds as it starts, and prints a page with it for each STEP file. So it gets one that goes quiet. */
async function start() {
  const { log } = console;
  let up = false;
  console.log = (...words) => void (up || log(...words));
  try {
    return await OcctKernel.init();
  } finally {
    up = true;
    console.log = log;
  }
}

export const vec = ([x, y, z]: Point) => ({ x, y, z: z ?? 0 });
export const point = ({ x, y, z }: { x: number; y: number; z: number }): Point => [x, y, z];

/** Where a flat outline lies: its [0, 0], and the ways that its x, its y and its outside point. */
export type Base = { at: Point; x: Point; y: Point; z: Point };
export const base = (at: Point, x: Point, z: Point): Base => ({ at, x, y: cross(z, x), z });
export const lift = (b: Base, p: Point, up = 0) => add(add(add(b.at, b.x, p[0]), b.y, p[1]), b.z, up);
/** A 3D point moved straight onto the plane, or a flat one lifted from it. */
export const onto = (b: Base, p: Point) => (p.length === 3 ? add(p, b.z, -dot(add(p, b.at, -1), b.z)) : lift(b, p));
/** The plane's own [0, 0] is the part's origin, moved straight onto it. */
export const facing = (at: Point, n: Point): Base => {
  const flat = Math.hypot(n[0], n[1]),
    x = flat < 1e-5 ? [1, 0, 0] : [-n[1] / flat, n[0] / flat, 0];
  return base(times(n, dot(n, at)), x, n);
};
