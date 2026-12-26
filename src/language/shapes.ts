// Flat outlines: closed loops of straight lines and arcs, circles, and what's joined or cut from them. All in mm.
export type Point = number[];
/** To a point: straight, or as an arc through `via`. */
export type Piece = { to: Point; via?: Point };
/** Two outlines put together: joined, the second cut from the first, or only what is in both. */
export type Mixed = { is: "join" | "cut" | "both"; a: Area; b: Area };
export type Area = ({ is: "loop"; pieces: Piece[] } | { is: "circle"; center: Point; r: number } | Mixed) & {
  /** A standard section, by its name. */ name?: string;
};

export const add = (a: Point, b: Point, k = 1) => a.map((v, i) => v + k * (b[i] ?? 0));
export const times = (a: Point, k: number) => a.map((v) => v * k);
export const dot = (a: Point, b: Point) => a.reduce((s, v, i) => s + v * b[i], 0);
export const cross = (a: Point, b: Point) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const size = (a: Point) => Math.hypot(...a);
export const unit = (a: Point) => times(a, 1 / size(a));

/** Straight lines through the points, and back to the first. `corner` rounds them all, or one by one. */
export function polygon(points: Point[], corner: number | number[] = 0): Area {
  const n = points.length;
  const pieces = points.flatMap((p, k): Piece[] => {
    const r = Array.isArray(corner) ? (corner[k] ?? 0) : corner;
    if (!r) return [{ to: p }];
    const u = unit(add(points[(k + n - 1) % n], p, -1)),
      v = unit(add(points[(k + 1) % n], p, -1)),
      half = Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) / 2,
      back = r / Math.tan(half);
    const middle = add(p, unit(add(u, v)), r / Math.sin(half));
    return [{ to: add(p, u, back) }, { to: add(p, v, back), via: add(middle, unit(add(p, middle, -1)), r) }];
  });
  return { is: "loop", pieces };
}

/** Which two sides of an outline cross, if any do. */
export function crossed(points: Point[]): [number, number] | undefined {
  const n = points.length,
    turn = (a: Point, b: Point, c: Point) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (!i && j === n - 1) continue; // they share the first corner
      const [a, b, c, d] = [points[i], points[i + 1], points[j], points[(j + 1) % n]];
      if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) return [i + 1, j + 1];
    }
  return undefined;
}

export const rect = (w: number, h: number, c: Point, corner?: number | number[]) =>
  polygon(
    [
      [c[0] - w / 2, c[1] - h / 2],
      [c[0] + w / 2, c[1] - h / 2],
      [c[0] + w / 2, c[1] + h / 2],
      [c[0] - w / 2, c[1] + h / 2],
    ],
    corner,
  );

export function slot(a: Point, b: Point, width: number): Area {
  const u = unit(add(b, a, -1)),
    v = [-u[1], u[0]],
    r = width / 2;
  return {
    is: "loop",
    pieces: [
      { to: add(a, v, -r), via: add(a, u, -r) },
      { to: add(b, v, -r) },
      { to: add(b, v, r), via: add(b, u, r) },
      { to: add(a, v, r) },
    ],
  };
}

/** A line with a width, and square ends. */
export function stroke(points: Point[], width: number): Area {
  const side = (s: number) =>
    points.map((p, k) => {
      const before = k ? unit(add(p, points[k - 1], -1)) : undefined,
        after = k < points.length - 1 ? unit(add(points[k + 1], p, -1)) : undefined;
      const n = [before, after].filter((d) => d !== undefined).map((d) => [-d[1], d[0]]),
        m = unit(n.reduce((a, b) => add(a, b)));
      return add(p, m, (s * width) / 2 / dot(m, n[0]));
    });
  return polygon([...side(-1), ...side(1).reverse()]);
}

/** Every point of an outline, moved. Turning it over is fine, as a piece has no direction. */
export const moved = (s: Area, by: (p: Point) => Point): Area =>
  s.is === "loop"
    ? { is: "loop", pieces: s.pieces.map((g) => (g.via ? { to: by(g.to), via: by(g.via) } : { to: by(g.to) })) }
    : s.is === "circle"
      ? { ...s, center: by(s.center) }
      : { is: s.is, a: moved(s.a, by), b: moved(s.b, by) };
export const joined = (all: Area[]) => all.reduce((a, b) => ({ is: "join", a, b }));

/**
 * A straight stretch of a tube, or a bend: `via` is a point halfway round it, and `turn` how many degrees it goes round, and `corner`
 * is where its two sides would meet. */
export type Run = { from: Point; to: Point; via?: Point; turn?: number; corner?: Point };
/** A tube's path as straight stretches, with an arc of the bend's radius in each corner. With no bend, they meet in a miter. */
export function runs(path: Point[], bend: number): Run[] {
  const all: Run[] = [];
  let from = path[0];
  path.slice(1).forEach((p, i) => {
    const next = path[i + 2];
    if (!next || !bend) {
      all.push({ from, to: p });
      from = p;
      return;
    }
    const u = unit(add(path[i], p, -1)),
      v = unit(add(next, p, -1)),
      half = Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) / 2;
    if (half > Math.PI / 2 - 1e-4) return;
    const back = bend / Math.tan(half),
      a = add(p, u, back),
      b = add(p, v, back),
      middle = add(p, unit(add(u, v)), bend / Math.sin(half));
    if (size(add(a, from, -1)) > 1e-6) all.push({ from, to: a });
    all.push({ from: a, to: b, via: add(middle, unit(add(p, middle, -1)), bend), turn: 180 - (half * 360) / Math.PI, corner: p });
    from = b;
  });
  return all;
}

/** An outline's edges as short straight lines, counterclockwise round it and the other way round what's cut from it. Nothing may cross. */
export function edgesOf(s: Area): [Point, Point][] {
  if (s.is === "join" || s.is === "both") throw Error("Only a plain outline with holes has edges that are this easy to find.");
  if (s.is === "cut") {
    const { a, b } = s as Mixed;
    return [...edgesOf(a), ...edgesOf(b).map(([p, q]): [Point, Point] => [q, p])];
  }
  let points: Point[];
  const { pieces } = s as { pieces: Piece[] };
  if (s.is === "circle")
    points = Array.from({ length: 180 }, (_, k) => [
      s.center[0] + s.r * Math.cos(k * (Math.PI / 90)),
      s.center[1] + s.r * Math.sin(k * (Math.PI / 90)),
    ]);
  else
    points = pieces.flatMap(({ to, via }, k) => {
      if (!via) return [to];
      const from = pieces.at(k - 1)!.to,
        half = add(times(add(from, to), 0.5), via, -1),
        chord = add(to, from, -1),
        rise = size(half),
        r = (size(chord) ** 2 / 4 + rise ** 2) / (2 * rise),
        middle = add(via, half, r / rise),
        n = 8;
      const [a, b, c] = [from, via, to].map((p) => Math.atan2(p[1] - middle[1], p[0] - middle[0])),
        turn = (v: number, up: boolean) => (up ? (v + 4 * Math.PI) % (2 * Math.PI) : -((4 * Math.PI - v) % (2 * Math.PI))),
        up = turn(b - a, true) < turn(c - a, true);
      return Array.from({ length: n }, (_, i) => {
        const g = a + (turn(c - a, up) * (i + 1)) / n;
        return [middle[0] + r * Math.cos(g), middle[1] + r * Math.sin(g)];
      });
    });
  const area = points.reduce((t, p, k) => t + p[0] * points[(k + 1) % points.length][1] - points[(k + 1) % points.length][0] * p[1], 0);
  if (area < 0) points.reverse();
  return points.map((p, k) => [p, points[(k + 1) % points.length]]);
}
