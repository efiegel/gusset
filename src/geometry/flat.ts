// A bent sheet, unfolded: the flat piece to cut, and where to bend it. It's read off the finished solid, so every hole and notch comes along.
import type { OcctKernel } from "occt-wasm";
import { add, cross, dot, size, times, unit, type Point } from "../language/shapes.ts";
import { point, type Shape } from "./engine.ts";

/** In mm, from the lower left of the flat piece. */
export type Flat = {
  thick: number;
  wide: number;
  high: number;
  area: number;
  /** Its outline and its holes. A curve that's neither straight nor round comes as points. */
  edges: (
    | { is: "line"; from: Point; to: Point }
    | { is: "arc"; from: Point; to: Point; via: Point }
    | { is: "circle"; center: Point; r: number }
    | { is: "curve"; points: Point[] }
  )[];
  /** Seen from the side that's drawn, an edge goes `up`, toward whoever looks, or down. `r` is the inside radius. */
  bends: { from: Point; to: Point; turn: number; r: number; up: boolean }[];
};

/**
 * How much flat metal a bend uses up. The line that neither stretches nor shrinks lies nearer the inside in a tight bend: DIN 6935's rule for
 * how near. A shop's own table for its own brake is better.
 */
export const allowance = (turn: number, r: number, t: number) =>
  ((turn * Math.PI) / 180) * (r + (t / 2) * Math.max(0, Math.min(1, 0.65 + 0.5 * Math.log10(r / t))));

/** Where a flat face goes when it's laid out: a point p of it lands on `to` + u2 (p - at).u + v2 (p - at).v. */
type Laid = { at: Point; u: Point; v: Point; to: Point; u2: Point; v2: Point };
const land = (l: Laid, p: Point): Point => {
  const d = add(p, l.at, -1);
  return add(add(l.to, l.u2, dot(d, l.u)), l.v2, dot(d, l.v));
};

/** The flat piece, or nothing if the solid isn't a sheet of one thickness. */
export function flatten(k: OcctKernel, shape: Shape): Flat | undefined {
  const faces = k.getSubShapes(shape, "face"),
    edges = k.getSubShapes(shape, "edge"),
    { offsets, values } = k.ancestorsIndexed(shape, "edge", "face"),
    sides = edges.map((_, e) => [...new Set(values.subarray(offsets[e], offsets[e + 1]))]),
    about = faces.map((f) => ({ kind: k.surfaceType(f), area: k.getSurfaceArea(f), middle: point(k.getSurfaceCenterOfMass(f)) })),
    normal = (f: number, p: Point) => {
      const { u, v } = k.uvFromPoint(faces[f], { x: p[0], y: p[1], z: p[2] });
      return point(k.surfaceNormal(faces[f], u, v));
    },
    along = (e: number, share: number) => {
      const { first, last } = k.curveParameters(edges[e]);
      return point(k.curvePointAtParam(edges[e], first + (last - first) * share));
    },
    of = faces.map((_, f) => edges.flatMap((_, e) => (sides[e].includes(f) ? [e] : [])));
  const flats = about.flatMap((a, f) => (a.kind === "plane" ? [f] : []));
  if (!flats.length) return undefined;
  const start = flats.reduce((a, b) => (about[b].area > about[a].area * 1.000001 ? b : a)),
    n = normal(start, along(of[start][0], 0.5));
  // Its other side is the nearest flat face that looks the other way, behind it
  const thick = Math.min(
    ...flats.flatMap((f) => {
      const d = dot(add(along(of[start][0], 0.5), along(of[f][0], 0.5), -1), n);
      return d > 1e-3 && dot(normal(f, along(of[f][0], 0.5)), n) < -0.9999 && about[f].area > 0.2 * about[start].area ? [d] : [];
    }),
  );
  if (!Number.isFinite(thick)) return undefined;

  const straight = of[start].filter((e) => k.curveType(edges[e]) === "line"),
    longest = straight.length ? straight.reduce((a, b) => (k.curveLength(edges[b]) > k.curveLength(edges[a]) ? b : a)) : undefined,
    x =
      longest === undefined
        ? unit(cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], n))
        : unit(add(along(longest, 1), along(longest, 0), -1)),
    laid = new Map<number, (p: Point) => Point>(),
    flat = new Map<number, Laid>([[start, { at: about[start].middle, u: x, v: cross(n, x), to: [0, 0], u2: [1, 0], v2: [0, 1] }]]),
    bends: Flat["bends"] = [];
  laid.set(start, (p) => land(flat.get(start)!, p));
  for (const f of flat.keys()) {
    const here = flat.get(f)!;
    for (const e of of[f]) {
      const c = sides[e].find((s) => s !== f && about[s].kind === "cylinder" && !laid.has(s));
      if (c === undefined || k.curveType(edges[e]) !== "line") continue;
      const a = along(e, 0),
        d = unit(add(along(e, 1), a, -1)),
        mine = normal(f, a);
      if (dot(mine, normal(c, a)) < 0.999) continue; // a hole's wall, or a corner that isn't bent
      const data = k.surfaceData(faces[c]) as {
          axis: { x: number; y: number; z: number };
          location: { x: number; y: number; z: number };
          radius: number;
        },
        axis = point(data.axis),
        r = data.radius;
      if (Math.abs(dot(axis, d)) < 0.9999) continue;
      const out = (p: Point) => {
          const v = add(p, point(data.location), -1);
          return unit(add(v, axis, -dot(v, axis)));
        },
        from = out(a),
        // The bend's far side: its other straight edges, on the next flat face or at the sheet's end
        far = of[c].filter(
          (o) =>
            o !== e &&
            k.curveType(edges[o]) === "line" &&
            dot(out(along(o, 0)), from) < 0.99999 &&
            Math.abs(dot(unit(add(along(o, 1), along(o, 0), -1)), d)) > 0.999,
        );
      if (!far.length) continue;
      const turnOf = (p: Point) => Math.acos(Math.max(-1, Math.min(1, dot(out(p), from)))),
        most = Math.max(...far.map((o) => turnOf(along(o, 0)))),
        b = along(
          far.reduce((p, q) => (turnOf(along(q, 0)) > turnOf(along(p, 0)) ? q : p)),
          0,
        ),
        side = cross(mine, d),
        w = dot(side, add(b, a, -1)) > 0 ? side : times(side, -1),
        hollow = dot(mine, from) < 0, // the face is inside the bend, so the sheet comes up at whoever looks
        inner = hollow ? r : r - thick,
        long = allowance((most * 180) / Math.PI, inner, thick);
      if (inner < -1e-6) continue;
      // The same two ways on the sheet
      const flatWay = (v: Point) => add(times(here.u2, dot(v, here.u)), here.v2, dot(v, here.v)),
        d2 = flatWay(d),
        w2 = flatWay(w),
        a2 = land(here, a),
        put = (p: Point, over: number) => add(add(a2, d2, dot(add(p, a, -1), d)), w2, over);
      laid.set(c, (p) => put(p, (turnOf(p) / most) * long));
      const ends = [along(e, 0), along(e, 1)].map((p) => put(p, long / 2));
      bends.push({ from: ends[0], to: ends[1], turn: (most * 180) / Math.PI, r: inner, up: hollow });
      for (const o of far) {
        const g = sides[o].find((s) => s !== c && about[s].kind === "plane" && !laid.has(s)),
          p = along(o, 0);
        if (g === undefined) continue;
        const n2 = normal(g, p);
        if (dot(n2, normal(c, p)) < 0.999) continue;
        // The way on, turned with the bend
        const flip = cross(n2, d),
          before = add(times(w, Math.cos(most)), mine, (hollow ? 1 : -1) * Math.sin(most)),
          next: Laid = { at: p, u: d, v: dot(flip, before) > 0 ? flip : times(flip, -1), to: put(p, long), u2: d2, v2: w2 };
        flat.set(g, next);
        laid.set(g, (q) => land(next, q));
      }
    }
  }

  // What's cut is every edge with only one of these faces on it
  const all: Flat["edges"] = [];
  edges.forEach((edge, e) => {
    const on = sides[e].filter((f) => laid.has(f));
    if (on.length !== 1) return;
    const [f] = on,
      go = laid.get(f)!,
      kind = k.curveType(edge);
    if (kind === "line") all.push({ is: "line", from: go(along(e, 0)), to: go(along(e, 1)) });
    else if (kind === "circle" && flat.has(f)) {
      const c = k.curveData(edge) as { center?: { x: number; y: number; z: number }; radius: number };
      if (k.curveIsClosed(edge)) {
        const [p, q] = [go(along(e, 0)), go(along(e, 0.5))];
        all.push({ is: "circle", center: times(add(p, q), 0.5), r: c.radius });
      } else all.push({ is: "arc", from: go(along(e, 0)), via: go(along(e, 0.5)), to: go(along(e, 1)) });
    } else {
      // The end of a bend is round on the part, and straight when it's laid out
      const points = Array.from({ length: 33 }, (_, i) => go(along(e, i / 32)));
      all.push(
        points.every((p) => off(p, points[0], points[32]) < 1e-3)
          ? { is: "line", from: points[0], to: points[32] }
          : { is: "curve", points },
      );
    }
  });
  runs(all);
  const spots = all.flatMap((o) =>
      o.is === "circle"
        ? [add(o.center, [-o.r, -o.r]), add(o.center, [o.r, o.r])]
        : o.is === "curve"
          ? o.points
          : o.is === "arc"
            ? Array.from({ length: 17 }, (_, i) => round(o.from, o.via, o.to, i / 16))
            : [o.from, o.to],
    ),
    low = [0, 1].map((a) => Math.min(...spots.map((p) => p[a]))),
    high = [0, 1].map((a) => Math.max(...spots.map((p) => p[a]))),
    down = (p: Point) => add(p, low, -1);
  const area = [...laid.keys()].reduce((s, f) => s + about[f].area, 0),
    volume = k.getVolume(shape);
  // A sheet is its faces times its thickness. The skin of a bend is a little longer outside than in, so allow for that
  if (Math.abs((area * thick) / volume - 1) > 0.02 + bends.length * 0.03 || size(add(high, low, -1)) < thick) return undefined;
  return {
    thick,
    wide: high[0] - low[0],
    high: high[1] - low[1],
    area: volume / thick,
    edges: all.map((o) =>
      o.is === "circle"
        ? { ...o, center: down(o.center) }
        : o.is === "curve"
          ? { ...o, points: o.points.map(down) }
          : o.is === "arc"
            ? { ...o, from: down(o.from), via: down(o.via), to: down(o.to) }
            : { ...o, from: down(o.from), to: down(o.to) },
    ),
    bends: bends.map((b) => ({ ...b, from: down(b.from), to: down(b.to) })),
  };
}

/** How far a point is from the line through two others. */
const off = (p: Point, a: Point, b: Point) => {
  const d = add(b, a, -1),
    v = add(p, a, -1);
  return Math.abs(d[0] * v[1] - d[1] * v[0]) / (size(d) || 1);
};
/** Joins lines that carry straight on from each other, so that a cutter sees one. */
function runs(all: Flat["edges"]) {
  for (let i = 0; i < all.length; i++) {
    const a = all[i];
    if (a.is !== "line") continue;
    for (let j = all.length - 1; j > i; j--) {
      const b = all[j];
      if (b.is !== "line") continue;
      const met = [a.from, a.to].flatMap((p, k) => [b.from, b.to].flatMap((q, l) => (size(add(p, q, -1)) < 1e-3 ? [[k, l]] : [])))[0];
      if (!met) continue;
      const [p, q] = [met[0] ? a.from : a.to, met[1] ? b.from : b.to];
      if (
        off(met[0] ? a.to : a.from, p, q) > 1e-3 ||
        size(add(p, q, -1)) < Math.max(size(add(a.from, a.to, -1)), size(add(b.from, b.to, -1)))
      )
        continue;
      [a.from, a.to] = [p, q];
      all.splice(j, 1);
      j = all.length; // it's longer now, so look again
    }
  }
}

/** An arc's middle, and the angles it runs between, counterclockwise. */
export function arc(from: Point, via: Point, to: Point): { center: Point; r: number; start: number; end: number } {
  const [ax, ay] = add(via, from, -1),
    [bx, by] = add(to, from, -1),
    d = 2 * (ax * by - ay * bx),
    a = ax * ax + ay * ay,
    b = bx * bx + by * by,
    center = [from[0] + (by * a - ay * b) / d, from[1] + (ax * b - bx * a) / d],
    angle = (p: Point) => Math.atan2(p[1] - center[1], p[0] - center[0]),
    [start, end] = d > 0 ? [angle(from), angle(to)] : [angle(to), angle(from)];
  return { center, r: size(add(from, center, -1)), start, end: end < start ? end + 2 * Math.PI : end };
}
function round(from: Point, via: Point, to: Point, share: number): Point {
  const { center, r, start, end } = arc(from, via, to),
    a = start + (end - start) * share;
  return [center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)];
}

/** The flat piece as a DXF, in mm: what's cut on one layer, and bend lines on another. */
export function dxf(f: Flat): string {
  const out: (string | number)[] = [
      0,
      "SECTION",
      2,
      "HEADER",
      9,
      "$ACADVER",
      1,
      "AC1009",
      9,
      "$INSUNITS",
      70,
      4,
      0,
      "ENDSEC",
      0,
      "SECTION",
      2,
      "ENTITIES",
    ],
    n = (v: number) => +v.toFixed(5) + 0,
    deg = (a: number) => n(((a * 180) / Math.PI + 720) % 360),
    line = (layer: string, [a, b]: Point, [c, d]: Point) => out.push(0, "LINE", 8, layer, 10, n(a), 20, n(b), 11, n(c), 21, n(d));
  for (const e of f.edges)
    if (e.is === "line") line("CUT", e.from, e.to);
    else if (e.is === "circle") out.push(0, "CIRCLE", 8, "CUT", 10, n(e.center[0]), 20, n(e.center[1]), 40, n(e.r));
    else if (e.is === "arc") {
      const a = arc(e.from, e.via, e.to);
      out.push(0, "ARC", 8, "CUT", 10, n(a.center[0]), 20, n(a.center[1]), 40, n(a.r), 50, deg(a.start), 51, deg(a.end));
    } else e.points.slice(1).forEach((p, i) => line("CUT", e.points[i], p));
  for (const b of f.bends) line("BEND", b.from, b.to);
  out.push(0, "ENDSEC", 0, "EOF");
  return out.join("\n") + "\n";
}
