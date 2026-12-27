// When does the whole structure bow out sideways? Finds the lowest load factor at which its beams lose their stiffness.
//
// Squeezing a beam makes it easier to bend, and pulling it makes it harder. Bending a deep one makes it easier to tip over sideways: once it twists a little,
// the load on it bends it the weak way, which twists it more. With K the structure's stiffness and S what the
// loads do to it, it gives way at the smallest positive factor f where (K + f S) x = 0 for some shape x.
// This finds x by Lanczos's method: about 20 cheap solves with the matrix that the solver has already split.
import { less, softest, times } from "./modes.ts";
import { cross, length, sub, unit } from "./measure.ts";
import type { Point } from "../language/shapes.ts";
import type { Stands, Structure, StructureBeam } from "./solve.ts";

/** A shape in which the structure bows: at how many times the loads, how much they push it that way, how it moves, and the forces that puts in every beam. */
type Bow = { factor: number; by: number; shape: Float64Array; beams: number[][] };
export type Buckling =
  | { factor: number; modes: Bow[]; share: number[]; rolled: number[] }
  | { /** No load could do it. */ factor: number; modes?: undefined; share?: undefined; rolled?: undefined };
/** One of the two ways that a beam bows: along `e`, turning about `turn`. */
type Side = { e: Point; turn: Point };
/** A beam piece with its squeeze `N`, and how hard it's bent at its two ends each way, if it can roll. */
type Squeezed = ReturnType<typeof ways> & { N: number; round: number; M?: [number, number][] };

/** A beam piece's own direction, and the two ways that it can bow. */
function ways(model: Structure, b: StructureBeam) {
  const [i, j] = b.ends,
    along = sub(model.nodes[j], model.nodes[i]),
    x = unit(along),
    y = unit(b.y),
    z = cross(x, y);
  return { i, j, x, L: length(along), sides: [y, z].map((e): Side => ({ e, turn: cross(x, e) })) };
}

/**
 * `r` is what `settle` gave for `model`. Gives `factor`, how many times bigger the loads could be for a perfectly straight structure,
 * and `modes`, the first few shapes in which it bows, softest first. Each has its own `factor`, how much the loads push it that way
 * (`by`), the forces inside every `beam` for that shape, and how it `moves`. `share` is how much each beam piece's squeeze has to do
 * with the first. The factor is Infinity if no load could do it.
 */
export function buckling(model: Structure & { beams: StructureBeam[] }, r: Stands): Buckling {
  const size = model.nodes.length * 6,
    pushes = model.beams.map((b, n): Squeezed => {
      const f = r.beams[n],
        // A closed tube or a round bar is too stiff in twist to roll over
        rolls = b.J < 0.5 * Math.max(b.Iy, b.Iz);
      // How hard it's bent at its two ends: by its y, and by its z
      return {
        ...ways(model, b),
        N: -f[0],
        round: (b.Iy + b.Iz) / b.A,
        ...(rolls && {
          M: [
            [-f[5], f[11]],
            [f[4], -f[10]],
          ],
        }),
      };
    });
  const most = Math.max(0, ...pushes.map((p) => -p.N)),
    bends = Math.max(0, ...pushes.map((p) => (p.M ? Math.max(...p.M.flat().map(Math.abs)) / p.L : 0)));
  if (!(most > 1e-6) && !(bends > 1e-6)) return { factor: Infinity };
  const read = (x: Float64Array, n: number, d: Point, at: number) =>
    x[n * 6 + at] * d[0] + x[n * 6 + at + 1] * d[1] + x[n * 6 + at + 2] * d[2];
  // What the squeeze does to one beam in one plane: the forces [f1, m1, f2, m2] for movements [u1, t1, u2, t2]
  const feel = ({ N, L }: Squeezed, [u1, t1, u2, t2]: number[]) => {
    const u = u1 - u2;
    return [
      (N / L) * (1.2 * u + (L / 10) * (t1 + t2)),
      (N / L) * ((L / 10) * u + ((L * L) / 30) * (4 * t1 - t2)),
      (N / L) * (-1.2 * u - (L / 10) * (t1 + t2)),
      (N / L) * ((L / 10) * u + ((L * L) / 30) * (4 * t2 - t1)),
    ];
  };
  // What stands on top of a beam that can roll tips it further as it leans, and what hangs below pulls it straight. Only for such
  // beams, about their own line: a wheel turns too, but the ground's push doesn't go round with it.
  const line = new Map(pushes.flatMap((p) => (p.M ? [p.i, p.j].map((n): [number, Point] => [n, p.x]) : [])));
  const tips = [
    ...model.loads.flatMap(([n, f, , arm]) => (arm ? [{ n, F: f.slice(0, 3), arm }] : [])),
    ...(model.joints ?? []).flatMap(({ ends, at, axes }, i) =>
      ends.map((n, side) => ({
        n,
        F: [0, 1, 2].map((d) => (side ? -1 : 1) * axes.reduce((s, a, k) => s + a[d] * r.joints[i][k], 0)),
        arm: sub(at, model.nodes[n]),
      })),
    ),
  ].flatMap(({ n, F, arm }) => {
    const x = line.get(n);
    return x
      ? [
          {
            n,
            x,
            by:
              arm.reduce((s, v, k) => s + v * x[k], 0) * F.reduce((s, v, k) => s + v * x[k], 0) - arm.reduce((s, v, k) => s + v * F[k], 0),
          },
        ]
      : [];
  });
  // And what its bending does: twisted by q, it's bent the other way by q times as much. The same forces for [u1, t1, u2, t2] in each plane, and for the two twists
  const roll = (M: [number, number][], L: number, planes: number[][], [q1, q2]: number[]) => {
    const f = [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ],
      g = [0, 0];
    for (const at of [0.5 - Math.sqrt(1 / 12), 0.5 + Math.sqrt(1 / 12)]) {
      const curve = [(12 * at - 6) / L ** 2, (6 * at - 4) / L, (6 - 12 * at) / L ** 2, (6 * at - 2) / L],
        [m, n] = M.map(([a, b]) => a + (b - a) * at),
        q = q1 + (q2 - q1) * at,
        [v, w] = planes.map((p) => p.reduce((s, x, k) => s + x * curve[k], 0)),
        turn = (m * w - n * v) * (L / 2);
      g[0] += turn * (1 - at);
      g[1] += turn * at;
      curve.forEach((c, k) => {
        f[0][k] -= n * q * c * (L / 2);
        f[1][k] += m * q * c * (L / 2);
      });
    }
    return { f, g };
  };
  const bent = (p: Squeezed, x: Float64Array, s: Side) => [
    read(x, p.i, s.e, 0),
    read(x, p.i, s.turn, 3),
    read(x, p.j, s.e, 0),
    read(x, p.j, s.turn, 3),
  ];
  // A squeezed beam also gives way by twisting, each fibre leaning out round its line. That's how a thin angle or a cross fails
  const spun = ({ N, L, round, i, j, x: own }: Squeezed, x: Float64Array) => ((N * round) / L) * (read(x, i, own, 3) - read(x, j, own, 3));
  const push = (x: Float64Array) => {
    const f = new Float64Array(size),
      put = (n: number, at: number, d: Point, v: number) => d.forEach((c, k) => (f[n * 6 + at + k] -= c * v));
    for (const p of pushes)
      for (const s of p.sides) {
        const [f1, m1, f2, m2] = feel(p, bent(p, x, s));
        put(p.i, 0, s.e, f1);
        put(p.i, 3, s.turn, m1);
        put(p.j, 0, s.e, f2);
        put(p.j, 3, s.turn, m2);
      }
    for (const p of pushes) {
      if (!p.M) continue;
      const { f: own, g } = roll(
        p.M,
        p.L,
        p.sides.map((s) => bent(p, x, s)),
        [read(x, p.i, p.x, 3), read(x, p.j, p.x, 3)],
      );
      own.forEach(([f1, m1, f2, m2], k) => {
        const s = p.sides[k];
        put(p.i, 0, s.e, f1);
        put(p.i, 3, s.turn, m1);
        put(p.j, 0, s.e, f2);
        put(p.j, 3, s.turn, m2);
      });
      put(p.i, 3, p.x, g[0]);
      put(p.j, 3, p.x, g[1]);
    }
    for (const p of pushes) {
      const t = spun(p, x);
      put(p.i, 3, p.x, t);
      put(p.j, 3, p.x, -t);
    }
    for (const { n, x: own, by } of tips) put(n, 3, own, -by * read(x, n, own, 3));
    return f;
  };
  // Start from the way the loads bend it, so that where two shapes are equally soft, it finds the one that they push. A bit of
  // everything else, the same each time, finds the ones that they don't.
  const load = new Float64Array(size);
  for (const [n, v] of model.loads) v.forEach((c, d) => (load[n * 6 + d] += c));
  let f: Float64Array = Float64Array.from({ length: size }, (_, i) => Math.sin(i * 12.9898 + 1) + 0.3);
  for (const [n, d] of model.held) f[n * 6 + d] = 0;
  const bent1 = r.again(load),
    other = r.again(f),
    little = (1e-3 * Math.sqrt(Math.abs(times(bent1, load)))) / Math.sqrt(Math.abs(times(other, f)) || 1);
  f = push(bent1.map((v, i) => v + little * other[i]));
  const { top, xs, fs } = softest(f, push, r.again);
  const found = top.filter((t) => t.value > 1e-9 && t.value > top[0].value * 0.05).slice(0, 4);
  if (!found.length) return { factor: Infinity };
  const modes = found.map(({ value, mix }) => {
    const shape = new Float64Array(size),
      held = new Float64Array(size); // the loads that would hold it in that shape
    mix.forEach((v, k) => (less(shape, xs[k], -v), less(held, fs[k], -v)));
    r.again(held);
    return { factor: 1 / value, by: times(shape, load), shape, beams: r.inside() };
  });
  const share = pushes.map((p) =>
    p.sides.reduce((sum, s) => {
      const q = bent(p, modes[0].shape, s);
      return sum - feel(p, q).reduce((t, v, k) => t + v * q[k], 0);
    }, 0),
  );
  // The same for bending. If a part gives way because it's bent, it rolls over
  const rolled = pushes.map((p) => {
    const q = [read(modes[0].shape, p.i, p.x, 3), read(modes[0].shape, p.j, p.x, 3)],
      turned = -spun(p, modes[0].shape) * (q[0] - q[1]);
    if (!p.M) return turned;
    return (
      turned -
      2 *
        roll(
          p.M,
          p.L,
          p.sides.map((s) => bent(p, modes[0].shape, s)),
          q,
        ).g.reduce((t, v, k) => t + v * q[k], 0)
    );
  });
  return { factor: modes[0].factor, modes, share: share.map((v, i) => v + rolled[i]), rolled };
}
