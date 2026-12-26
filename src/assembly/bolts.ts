// What each bolt really goes through, measured from the holes themselves: which parts, how thick, how wide the hole is, and how near an edge.
import { matches } from "../language/names.ts";
import { fastener, preload, sold } from "../handbook/bolts.js";
import { moved, type Body, type Built } from "../design.ts";
import { inside } from "./place.ts";
import { Fault } from "../language/words.ts";
import type { Frame } from "../language/evaluate.ts";
import { add, cross, dot, size, times, type Point } from "../language/shapes.ts";

export type Fastener = {
  d: number;
  pitch?: number;
  pull: number;
  shear: number;
  strength: number;
  proof?: number;
  inch: boolean;
  size?: string;
  grade?: string;
  /** Its torque in N mm, if the design gives one. */ tight?: number;
};
/** One part on a bolt: from `low` to `high` along it. */
export type Ply = {
  body: Body;
  low: number;
  high: number;
  hole: number;
  /** The thread that's cut in it. */ tap?: string;
  /** A flat head sits in it. */ sunk?: boolean;
  /** From the bolt's line to the middle of this hole, if it's a round one. */ off?: Point;
};
/** One bolt. `at` is where its frame is, and `way` the way that it points. `plies` are in order along it. */
export type Bolted = {
  name: string;
  size: string;
  why: string;
  line: number;
  f: Fastener;
  at: Point;
  way: Point;
  plies: Ply[];
  /** Something turns on it, so it isn't tightened. */ pivot: boolean;
};

type Hole = { low: number; high: number; r: number; tap?: string; sunk?: boolean; off?: Point };
/** Holes that a bolt on this line goes through: how wide, and from where to where along it. A slot counts, anywhere along it. */
function holes(b: Body, at: Point, way: Point, d: number): Hole[] {
  const { mesh, matrix: m } = b,
    turn = (v: Point) => add(moved(m, v), m.slice(12, 15), -1),
    // A bought rod end's ball lines itself up with its bolt
    straight = b.part.about.bought !== undefined ? 0.96 : 0.999,
    walls: (Hole & { of: string; off: Point; along: Point; turned: number })[] = [];
  for (const f of mesh.faces) {
    if (f.kind !== "cylinder" || f.radius! > d) continue;
    const along = turn(f.axis!);
    if (Math.abs(dot(along, way)) < straight) continue;
    const o = add(moved(m, f.origin), at, -1),
      off = add(o, along, -dot(o, way) / dot(along, way)); // where its middle line crosses the bolt's own plane
    if (size(off) > 6 * d) continue;
    let low = Infinity,
      high = -Infinity,
      hollow = 0;
    for (let i = f.first * 3; i < (f.first + f.count) * 3; i++) {
      const k = mesh.indices[i] * 3,
        p = Array.from(mesh.positions.subarray(k, k + 3)),
        h = dot(add(moved(m, p), at, -1), way),
        r = add(p, f.origin, -1);
      low = Math.min(low, h);
      high = Math.max(high, h);
      hollow -= dot(Array.from(mesh.normals.subarray(k, k + 3)), add(r, f.axis!, -dot(r, f.axis!)));
    }
    if (hollow <= 0) continue; // a pin or a shank, not a hole
    const step = b.part.steps.find((s) => s.do === "hole" && f.from.some((t) => t.of === s.name)),
      turned = f.area / (f.radius! * (high - low)); // 2 pi for a whole hole, pi for a slot's end
    walls.push({
      low,
      high,
      r: f.radius!,
      of: f.from[0]?.of ?? "",
      off,
      along,
      turned,
      ...(step?.do === "hole" && { tap: step.tap, sunk: !!step.countersink }),
    });
  }
  const near = 0.35 * d,
    // A tube's rounded inner corner is only a quarter turn. A hole that's drawn in two halves is a whole one
    round = (w: (typeof walls)[number]) =>
      walls.reduce((s, o) => s + (o.of === w.of && Math.abs(o.r - w.r) < 1e-3 && size(add(o.off, w.off, -1)) < 1e-2 ? o.turned : 0), 0),
    out: Hole[] = walls
      .filter((w) => size(w.off) < near && round(w) > 2)
      .map((w) => {
        if (round(w) <= 4) return { ...w, off: undefined };
        // At its own middle, as a rod end's ball may tilt
        const h = (w.low + w.high) / 2;
        return { ...w, off: add(add(w.off, w.along, h / dot(w.along, way)), way, -h) };
      });
  for (const [i, p] of walls.entries())
    for (const q of walls.slice(i + 1)) {
      if (p.of !== q.of || Math.abs(p.r - q.r) > 1e-3 || p.turned > 4 || q.turned > 4 || size(p.off) < near || size(q.off) < near) continue;
      const u = add(q.off, p.off, -1),
        t = -dot(p.off, u) / dot(u, u);
      if (t > 0 && t < 1 && size(add(p.off, u, t)) < near) out.push({ low: p.low, high: p.high, r: p.r });
    }
  return out;
}

/** The parts on one bolt, from the hole that it's named on outward, as long as the next hole is within reach. */
export function plies(bodies: Body[], at: Point, way: Point, d: number): Ply[] {
  const all: Ply[] = [];
  for (const body of bodies) {
    if (!body.mesh || body.part.about.stands !== undefined) continue;
    const { low, high } = body.solid,
      middle = moved(body.matrix, times(add(low, high), 0.5)),
      off = add(middle, at, -1);
    if (size(add(off, way, -dot(off, way))) > size(add(high, low, -1)) / 2 + d) continue;
    // Its faces in runs: a wall that's split in two halves, or a counterbore over the hole, is one hole
    const runs: Hole[] = [];
    for (const h of holes(body, at, way, d).sort((a, b) => a.low - b.low)) {
      const last = runs.at(-1);
      if (last && h.low < last.high + 0.01)
        Object.assign(last, {
          high: Math.max(last.high, h.high),
          r: Math.min(last.r, h.r),
          tap: last.tap ?? h.tap,
          sunk: last.sunk || h.sunk,
        });
      else runs.push({ ...h });
    }
    for (const r of runs)
      all.push({
        body,
        low: r.low,
        high: r.high,
        hole: 2 * r.r,
        ...(r.tap && { tap: r.tap }),
        ...(r.sunk && { sunk: true }),
        ...(r.off && { off: r.off }),
      });
  }
  all.sort((a, b) => a.low - b.low);
  const start = all.reduce((best, p, i) => (gapTo(p) < gapTo(all[best]) ? i : best), 0);
  if (!all.length || gapTo(all[start]) > 2 * d) return [];
  let [from, to] = [start, start];
  // As far as the next part is within reach, and always to a tube's other wall
  const reaches = (p: Ply, q: Ply) => q.low - p.high < 5 * d || p.body === q.body;
  while (from > 0 && reaches(all[from - 1], all[from])) from--;
  while (to < all.length - 1 && reaches(all[to], all[to + 1])) to++;
  return all.slice(from, to + 1);
}
const gapTo = (p: Ply) => Math.max(0, p.low, -p.high);

const found = new WeakMap<Built, Bolted[]>();
/** Every bolt in a design, one for each hole that its frame stands on. */
export function boltsOf(built: Built): Bolted[] {
  if (!found.has(built)) found.set(built, placedBolts(built));
  return found.get(built)!;
}
function placedBolts(built: Built): Bolted[] {
  return built.bolts.flatMap((o) => {
    const usual = fastener(o.size) as Fastener | null;
    if (!usual)
      throw new Fault(
        o.line,
        `I don't know the bolt "${o.size}". Write "M8 8.8", "3/8-16 grade 5" or "#10-24 grade 2", or "12 mm" for a smooth pin.`,
      );
    const f = o.tight ? { ...usual, tight: o.tight } : usual,
      seen = new Set<string>(),
      spots = o.at
        .flatMap((r): Frame[] => {
          if (!r.part) return [r.moved];
          const named = [...built.skeletons, ...built.bodies].filter((b) => matches(r.part, b.name)),
            all = named.flatMap((b) => {
              const turn = (v: Point) => add(moved(b.matrix, v), b.matrix.slice(12, 15), -1),
                list = b.frames[r.frame] ?? [];
              return (r.which === undefined ? list : list.slice(r.which, r.which + 1)).map((w) =>
                inside({ is: "frame", at: moved(b.matrix, w.at), z: turn(w.z), x: turn(w.x) }, r.moved),
              );
            });
          if (!all.length)
            throw new Fault(
              o.line,
              `${r.part} has no frame called ${r.frame}. It has ${[...new Set(named.flatMap((b) => Object.keys(b.frames)))].join(", ") || "none"}. For a row of holes, name one in the part, as in: frame ${r.frame} = axis(holes, plate.top)`,
            );
          return all;
        })
        // A weldment and its piece can both have the frame
        .filter(({ at }) => ((key) => !seen.has(key) && seen.add(key))(at.map((v) => v.toFixed(2)).join()));
    return spots.map((s) => ({
      name: o.name,
      size: o.size,
      why: o.why,
      line: o.line,
      f,
      at: s.at,
      way: s.z,
      plies: plies(built.bodies, s.at, s.z, f.d),
      pivot: built.pivots.some(({ does, frame: { at, z } }) => {
        const d = add(s.at, at, -1);
        return does === "turns" && Math.abs(dot(z, s.z)) > 0.999 && size(add(d, z, -dot(d, z))) < 0.2 * f.d;
      }),
    }));
  });
}

/** The length to buy. Into a thread, it's as long as the thread allows. Otherwise it leaves room for a nut and two washers. */
export function lengthOf({ f, plies: p }: Bolted): { long: number; tapped?: Ply; engaged?: number } {
  const tapped = p.find((q) => q.tap),
    grip = p.length ? p.at(-1)!.high - p[0].low : 0;
  if (!tapped) return { long: sold(f, { least: grip + 1.4 * f.d + (f.pitch ? 2 * f.pitch : 0) }) ?? grip + 2 * f.d };
  const deep = tapped.high - tapped.low,
    under = grip - deep + 0.15 * f.d, // and a washer
    long = sold(f, { most: under + Math.min(deep - (f.pitch ?? 0), 2 * f.d) }) ?? under + deep;
  return { long, tapped, engaged: Math.max(0, Math.min(deep, long - under)) };
}

/** A part's triangles where it sits, nine numbers each. */
const placed = new WeakMap<Body, Float64Array>();
function triangles(b: Body): Float64Array {
  const has = placed.get(b);
  if (has) return has;
  const { positions: p, indices: t } = b.mesh,
    M = b.matrix,
    out = new Float64Array(t.length * 3);
  for (let i = 0; i < t.length; i++) {
    const [x, y, z] = p.subarray(3 * t[i], 3 * t[i] + 3);
    for (let r = 0; r < 3; r++) out[3 * i + r] = M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r];
  }
  placed.set(b, out);
  return out;
}
/** How far along a line it goes in and out of a part. */
function crossings(b: Body, from: Point, n: Point): number[] {
  const T = triangles(b),
    hits: number[] = [],
    [nx, ny, nz] = n;
  for (let t = 0; t < T.length; t += 9) {
    const ax = T[t] - from[0],
      ay = T[t + 1] - from[1],
      az = T[t + 2] - from[2],
      ex = T[t + 3] - T[t],
      ey = T[t + 4] - T[t + 1],
      ez = T[t + 5] - T[t + 2],
      gx = T[t + 6] - T[t],
      gy = T[t + 7] - T[t + 1],
      gz = T[t + 8] - T[t + 2],
      hx = ny * gz - nz * gy,
      hy = nz * gx - nx * gz,
      hz = nx * gy - ny * gx,
      det = ex * hx + ey * hy + ez * hz;
    if (Math.abs(det) < 1e-12) continue;
    const v = -(ax * hx + ay * hy + az * hz) / det;
    if (v < -1e-9 || v > 1 + 1e-9) continue;
    const qx = -(ay * ez - az * ey),
      qy = -(az * ex - ax * ez),
      qz = -(ax * ey - ay * ex),
      w = (nx * qx + ny * qy + nz * qz) / det;
    if (w >= -1e-9 && v + w <= 1 + 1e-9) hits.push((gx * qx + gy * qy + gz * qz) / det);
  }
  hits.sort((a, b) => a - b);
  return hits.filter((x, i) => !i || x - hits[i - 1] > 1e-3); // on the seam between two triangles, it's met twice
}
/** How much metal there is from a hole's edge to the part's edge, or to the next hole, going one way from its middle. */
export function clear(ply: Ply, { at, way }: { at: Point; way: Point }, toward: Point): number {
  const from = add(add(at, way, (ply.low + ply.high) / 2), ply.off ?? [0, 0, 0]),
    u = add(toward, way, -dot(toward, way)),
    hits = crossings(ply.body, from, times(u, 1 / size(u))).filter((x) => x > ply.hole * 0.45);
  return hits.length > 1 ? hits[1] - hits[0] : hits.length ? 0 : Infinity;
}
/** Ways out from a bolt, evenly around it. */
function around(way: Point, count: number): Point[] {
  const x = Math.abs(way[2]) < 0.9 ? cross(way, [0, 0, 1]) : cross(way, [1, 0, 0]),
    u = times(x, 1 / size(x)),
    v = cross(way, u);
  return Array.from({ length: count }, (_, i) =>
    add(times(u, Math.cos((2 * Math.PI * i) / count)), v, Math.sin((2 * Math.PI * i) / count)),
  );
}

/** What's wrong with how the bolts sit, in words, and on how many of each. Nothing here needs a load. */
export function troubles(built: Built, long: (mm: number) => string): { text: string; count: number }[] {
  const seen = new Map<string, number>();
  for (const b of boltsOf(built))
    for (const t of amiss(b, built, long)) seen.set(`${b.name}: ${t}`, (seen.get(`${b.name}: ${t}`) ?? 0) + 1);
  return [...seen].map(([text, count]) => ({ text, count }));
}
function amiss(b: Bolted, built: Built, long: (mm: number) => string): string[] {
  const out: string[] = [],
    { d } = b.f;
  if (!b.plies.length) return ["no part has a hole there that it goes through"];
  const tapped = b.plies.filter((p) => p.tap),
    { engaged } = lengthOf(b),
    plain = (p: Ply) => p.body.name.replace(/\[\d+\]$/, "");
  if (b.plies.length === 1) out.push(`it only goes through ${plain(b.plies[0])}. Nothing else has a hole in line with it`);
  for (const p of b.plies) {
    const name = plain(p);
    if (p.tap) {
      if (b.f.size && threadOf(p.tap) !== threadOf(b.f.size)) out.push(`${name} is tapped ${p.tap}`);
      continue;
    }
    if (p.hole < d - 0.01) out.push(`its hole in ${name} is only ${long(p.hole)} across`);
    else if (p.hole > 1.25 * d + 1 && !b.plies.some((q) => q !== p && q.hole < p.hole && q.low < p.high && q.high > p.low))
      out.push(`its hole in ${name} is ${long(p.hole)} across, too loose for it`);
    // It can lean on one side of each hole
    const room =
      p.hole / 2 - d / 2 + Math.max(0, ...b.plies.filter((q) => q !== p && size(q.off ?? [0, 0, 0]) < 0.01).map((q) => (q.hole - d) / 2));
    if (p.off && size(p.off) > room + 0.02)
      out.push(
        `its hole in ${name} is ${long(size(p.off))} out of line with the rest, and there's only room for ${long(Math.max(0, room))}`,
      );
    if (p.body.part.about.bought !== undefined) continue; // its maker chose where its holes go
    const edges = around(b.way, 24).map((w) => clear(p, b, w)),
      edge = Math.min(...edges) + p.hole / 2;
    if (Math.max(...edges) < 1.2 * Math.min(...edges)) continue; // the same all round: a spacer or a washer
    if (edge < 1.25 * d - 0.05)
      out.push(`its middle is ${long(edge)} from an edge of ${name}, or from the next hole, and ${long(1.5 * d)} is usual`);
  }
  if (b.f.tight && b.f.proof && preload(b.f) > b.f.proof * b.f.pull)
    out.push(
      `it would stretch for good if it's made that tight. ${b.size} takes ${((0.2 * d * b.f.proof * b.f.pull) / 1000).toPrecision(2)} N m at most`,
    );
  if (tapped.length > 1) out.push(`${tapped.map(plain).join(" and ")} are both tapped, so it can't pull them together`);
  if (engaged !== undefined && engaged < 0.99 * d)
    out.push(`it's only ${long(engaged)} into its thread, and ${long(d)} is the least for steel`);
  else if (engaged && b.f.proof && !b.pivot && tapped[0].body.breaks) {
    // Its threads shear off a cylinder a little under the bolt's outside. A wrench can overshoot by a third
    const holds = 0.6 * tapped[0].body.breaks * 0.875 * Math.PI * d * engaged;
    if (holds < 1.3 * preload(b.f))
      out.push(
        `tightened as usual, it would strip its thread in ${plain(tapped[0])}: ${long(engaged)} of it isn't enough in that material. Go deeper, put a steel insert in, or tighten it less`,
      );
  }
  if (b.f.pitch && b.plies.length > 1) out.push(...cramped(b, built).map((n) => `there's no room for its head or nut: ${n} is in the way`));
  for (let i = 1; i < b.plies.length && !b.pivot; i++) {
    const [p, q] = [b.plies[i - 1], b.plies[i]];
    if (p.body !== q.body && q.low - p.high > 1.6 && !spaced(b, p, q, built))
      out.push(`there's a ${long(q.low - p.high)} gap between ${plain(p)} and ${plain(q)} on it, so tightening it bends them`);
  }
  return out;
}
/** What stands where a bolt's head or nut goes. Even a socket head is one and a half times as wide as the bolt. */
function cramped(b: Bolted, built: Built): string[] {
  const { d } = b.f,
    [first, last] = [b.plies[0], b.plies.at(-1)!],
    ends = [...(first.tap || first.sunk ? [] : [first.low - 0.4 * d]), ...(last.tap || last.sunk ? [] : [last.high + 0.4 * d])],
    inside = (o: Body, p: Point) => {
      const { low, high } = o.solid,
        far = size(add(moved(o.matrix, times(add(low, high), 0.5)), p, -1)) > size(add(high, low, -1)) / 2;
      return !far && crossings(o, p, b.way).filter((x) => x > 0).length % 2 === 1;
    },
    shank = add(b.at, b.way, (first.low + last.high) / 2);
  return built.bodies
    .filter(
      (o) =>
        o.part.about.stands === undefined &&
        !(o.part.about.bought !== undefined && b.plies.some((p) => p.body === o)) && // its maker left room at its own holes
        !inside(o, shank) && // the bolt itself, if someone drew it
        ends.some((h) => around(b.way, 12).some((w) => inside(o, add(add(b.at, b.way, h), w, 0.72 * d)))),
    )
    .map((o) => o.name);
}
/** The hollow part, if there's one, that a bolt would squeeze flat: it goes through both walls, and nothing between them holds them apart. */
export const squeezed = (b: Bolted, built: Built): Body | undefined =>
  b.plies.find((q, i) => {
    const p = b.plies[i - 1];
    return p?.body === q.body && q.low - p.high > 1.6 && !spaced(b, p, q, built, 1.5);
  })?.body;

/** Rows of holes that have a bolt in some and not in the others: where, and how many of how many. */
export function empties(built: Built): { part: string; hole: string; empty: number; of: number; at: Point }[] {
  const bolts = boltsOf(built);
  return built.bodies.flatMap((body) => {
    const { part, mesh, matrix, name } = body;
    if (!mesh || part.about.bought !== undefined || part.about.stands !== undefined) return [];
    const mine = bolts.filter((b) => b.plies.some((p) => p.body === body));
    return part.steps.flatMap((s) => {
      if (s.do !== "hole" || !mine.length) return [];
      const spots = new Map<string, boolean>();
      let at: Point | undefined;
      for (const f of mesh.faces) {
        const tag = f.from.find((t) => t.of === s.name);
        if (!tag || f.kind !== "cylinder") continue;
        const here = moved(matrix, f.origin),
          full = mine.some((b) => {
            const d = add(here, b.at, -1);
            return size(add(d, b.way, -dot(d, b.way))) < f.radius!;
          }),
          key = add(f.origin, f.axis!, -dot(f.origin, f.axis!))
            .map((v) => Math.round(v * 10))
            .join();
        if (!full) at ??= here;
        spots.set(key, full || !!spots.get(key));
      }
      const empty = [...spots.values()].filter((v) => !v).length;
      return empty && empty < spots.size ? [{ part: name, hole: s.name, empty, of: spots.size, at: at! }] : [];
    });
  });
}
/** Whether something else fills the gap between two parts beside the bolt, as the tube does that a clamp goes around. */
function spaced(b: Bolted, p: Ply, q: Ply, built: Built, near = 6): boolean {
  const from = add(b.at, b.way, (p.high + q.low) / 2);
  return built.bodies.some(
    (o) =>
      o !== p.body &&
      o !== q.body &&
      o.part.about.stands === undefined &&
      around(b.way, 8).some((w) => crossings(o, from, w).some((x) => x > 0 && x < near * b.f.d)),
  );
}
/** M8 and M8x1.25 are the same thread. */
const threadOf = (s: string) => {
  const f = fastener(s) as Fastener | null;
  return f?.pitch ? `${f.d.toFixed(3)}x${f.pitch.toFixed(3)}` : s;
};
