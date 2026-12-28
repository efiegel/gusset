// The bolts, nuts and washers that `bolt` lines put in a design, as shapes to look at. Only the pictures and the 3D page have them:
// nothing is checked against them, and their threads are left plain.
import { boltsOf, lengthOf, type Bolted } from "../assembly/bolts.ts";
import type { Built } from "../design.ts";
import { cross, unit, type Point } from "../language/shapes.ts";

export type Hardware = {
  name: string;
  /** What to buy, in words, and how long it is, in mm. */ size: string;
  long: number;
  /** What goes on it. */ more: string;
  why: string;
  /** The part that its head is on. It goes wherever that goes. */ rides: number;
  /** Where it is, as `Body.matrix`, with z along it. */ matrix: number[];
  shape: Drawn;
};
/** Triangles with their normals, and the lines of the edges, two points for each. */
export type Drawn = { key: string; positions: Float32Array; normals: Float32Array; indices: Uint32Array; lines: Float32Array };
export const ZINC = "#c3c8cc";

const ROUND = 28;
/** Builds a shape out of rings. */
class Shape {
  P: number[] = [];
  N: number[] = [];
  I: number[] = [];
  L: number[] = [];
  /** A wall from one ring to another, and an end cap where a ring has nothing beside it. `sides` of 6 has flat faces. */
  turned(rings: [z: number, r: number][], sides = ROUND) {
    const flat = sides < 12,
      at = (z: number, r: number, i: number) => {
        const a = (2 * Math.PI * i) / sides;
        return [r * Math.cos(a), r * Math.sin(a), z];
      };
    rings.slice(1).forEach(([z1, r1], k) => {
      const [z0, r0] = rings[k],
        long = Math.hypot(z1 - z0, r1 - r0) || 1,
        [out, up] = [(z1 - z0) / long, (r0 - r1) / long];
      for (let i = 0; i < sides; i++) {
        const n = (j: number) => {
            const a = (2 * Math.PI * (flat ? i + 0.5 : j)) / sides;
            return [out * Math.cos(a), out * Math.sin(a), up];
          },
          first = this.P.length / 3;
        this.P.push(...at(z0, r0, i), ...at(z0, r0, i + 1), ...at(z1, r1, i + 1), ...at(z1, r1, i));
        this.N.push(...n(i), ...n(i + 1), ...n(i + 1), ...n(i));
        this.I.push(first, first + 1, first + 2, first, first + 2, first + 3);
        if (flat && z1 !== z0) this.L.push(...at(z0, r0, i), ...at(z1, r1, i));
      }
    });
    // Every ring where the outline turns a corner is an edge
    for (const [z, r] of rings) if (r) for (let i = 0; i < sides; i++) this.L.push(...at(z, r, i), ...at(z, r, i + 1));
  }
}

/** Whether its head is at the far end of what it goes through, along its frame: the end that isn't threaded, or is sunk, or that the frame is on. */
function headFar({ plies: p }: Bolted): boolean {
  const [first, last] = [p[0], p.at(-1)!];
  if (!first.tap !== !last.tap) return !!first.tap;
  if (!first.sunk !== !last.sunk) return !!last.sunk;
  return Math.abs(last.high) <= Math.abs(first.low);
}
/** Its shape, with its head at the start and z along it from there. */
function drawn(b: Bolted, far: boolean): Drawn {
  const { d, pitch } = b.f,
    ends = [b.plies[0].low, b.plies.at(-1)!.high],
    [low, high] = far ? [-ends[1], -ends[0]] : ends,
    sunk = (far ? b.plies.at(-1)! : b.plies[0]).sunk,
    { long, tapped } = lengthOf(b),
    key = ["bolt", d, low, high, long, !!tapped, !!pitch, sunk].join("|"),
    s = new Shape(),
    r = d / 2,
    thick = 0.16 * d,
    hex = (0.75 * d) / Math.cos(Math.PI / 6);
  if (!pitch)
    s.turned([
      [low - 0.25 * d, 0],
      [low - 0.25 * d, r],
      [high + 0.25 * d, r],
      [high + 0.25 * d, 0],
    ]);
  else {
    const washer = (z: number) =>
      s.turned([
        [z, 0],
        [z, d],
        [z + thick, d],
        [z + thick, 0],
      ]);
    const nut = (z: number, tall: number) =>
      s.turned(
        [
          [z, 0],
          [z, hex],
          [z + tall, hex],
          [z + tall, 0],
        ],
        6,
      );
    const under = sunk ? low : low - thick; // where the head sits
    if (sunk)
      s.turned([
        [low, 0],
        [low, d * 0.95],
        [low + 0.5 * d, r],
      ]);
    else {
      washer(low - thick);
      nut(under - 0.65 * d, 0.65 * d);
    }
    const tip = Math.max(under + long, high + (tapped ? 0 : 0.875 * d + thick));
    s.turned([
      [under, r],
      [tip - 0.08 * d, r],
      [tip, r * 0.86],
      [tip, 0],
    ]);
    if (!tapped) {
      washer(high);
      nut(high + thick, 0.875 * d);
    }
  }
  return {
    key,
    positions: new Float32Array(s.P),
    normals: new Float32Array(s.N),
    indices: new Uint32Array(s.I),
    lines: new Float32Array(s.L),
  };
}

/** Every bolt that goes through something. */
export function hardware(built: Built): Hardware[] {
  const nth = new Map<string, number>();
  return boltsOf(built).flatMap((b) => {
    if (!b.plies.length) return [];
    const far = headFar(b),
      z = unit(b.way).map((v) => (far ? -v : v)),
      x = unit(cross(Math.abs(z[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], z)),
      y: Point = cross(z, x),
      n = nth.get(b.name) ?? 0,
      { long, tapped } = lengthOf(b);
    nth.set(b.name, n + 1);
    return [
      {
        name: `${b.name}[${n}]`,
        size: b.size,
        long,
        more: b.f.pitch ? (tapped ? ", with a washer" : ", with a nut and two washers") : "",
        why: b.why,
        rides: built.bodies.indexOf((far ? b.plies.at(-1)! : b.plies[0]).body),
        matrix: [...x, 0, ...y, 0, ...z, 0, ...b.at, 1],
        shape: drawn(b, far),
      },
    ];
  });
}
/** Where a bolt goes when the part that it rides moves from one place to another. */
export function carried(bolt: number[], from: number[], to: number[]): number[] {
  // A part's matrix only turns, moves and mirrors, so its turning part's inverse is its transpose
  const back = (v: number[]) => [0, 1, 2].map((r) => from[4 * r] * v[0] + from[4 * r + 1] * v[1] + from[4 * r + 2] * v[2]),
    on = (v: number[]) => [0, 1, 2].map((r) => to[r] * v[0] + to[4 + r] * v[1] + to[8 + r] * v[2]),
    way = (k: number) => on(back(bolt.slice(4 * k, 4 * k + 3))),
    at = on(back([0, 1, 2].map((k) => bolt[12 + k] - from[12 + k]))).map((v, k) => v + to[12 + k]);
  return [...way(0), 0, ...way(1), 0, ...way(2), 0, ...at, 1];
}
