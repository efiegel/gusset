// A weldment file: each solid line is a piece of its own, cut to fit the pieces above it. This splits it into one recipe for each piece.
import { Fault } from "./words.ts";
import { parse, type File } from "./parse.ts";
import { readPart, type About, type Part, type Size, type Step } from "./part.ts";
import { out, type Face, type Frame, type Place, type Solid } from "./evaluate.ts";
import { add, dot, size, times, unit, type Area, type Point } from "./shapes.ts";

export type Piece = {
  name: string;
  part: Part;
  /** It's another piece, turned over across this direction. */ mirror?: Point;
  /** It's one of several, moved so far. */ by?: Point;
};
export type Weldment = {
  kind: "weldment";
  title: string;
  sizes: Size[];
  lets: Size[];
  pieces: Piece[];
  /** Its places, in order. A piece's own are found on that piece. */ frames: Record<string, (Frame | { piece: string })[]>;
};

export function readWeldment(file: File | string, given: Record<string, number> = {}): Weldment {
  if (typeof file === "string") file = parse(file, true);
  const whole = readPart(file, given),
    pieces: (Piece & { solid: Solid; across?: Point; shift?: Point })[] = [],
    /** The piece that each line works on. */ owner = new Map<string, Piece>(),
    /** What's copied from each piece: a later hole in it goes in those too. */ copies = new Map<Piece, Piece[]>(),
    /** What a repeated piece became. */ many = new Map<string, string[]>(),
    frames: Weldment["frames"] = {};
  // What's said about the material holds for every piece below it
  const lines = file.statements.filter((s) => s.is === "about" || s.is === "weld" || s.is === "make"),
    abouts = new Map<string, About>();
  for (let i = 0, said: File["statements"] = []; i < lines.length; i++) {
    const s = lines[i];
    if (s.is !== "make") said = [...said, s];
    else abouts.set(s.name, readPart({ ...file, statements: said }).about);
  }
  const start = (s: Step, own: { solid: Solid; across?: Point }, steps: Step[], mirror?: Point) => {
    const part: Part = {
        ...whole,
        title: `${file.title}: ${s.name.replaceAll("_", " ")}`,
        about: abouts.get(s.name)!,
        steps,
        frames: {},
        notes: [],
      },
      piece = { name: s.name, part, ...own, ...(mirror && { mirror }) };
    pieces.push(piece);
    owner.set(s.name, piece);
  };
  for (const s of whole.steps) {
    if (s.do === "add" && s.solid.is !== "flange") {
      if (s.solid.is !== "tube" && s.solid.sketch.on.is === "face")
        throw new Fault(s.line, "In a weldment, a piece stands on a plane or a frame, not on another piece's face.");
      const to = pieces
        .filter((p) => near(p.solid, s.solid))
        .map((p) => ({ name: p.name, solid: filled(p.solid), ...(p.across && { across: p.across }), ...(p.shift && { by: p.shift }) }));
      start(s, { solid: s.solid }, [{ ...s }, ...(to.length ? [{ name: `${s.name}_fit`, line: s.line, do: "fit" as const, to }] : [])]);
      continue;
    }
    if (s.do === "repeat") {
      for (const name of s.of) {
        const k = pieces.findIndex((p) => p.name === name),
          of = pieces[k],
          called = (i: number) => `${s.name}[${i}]${s.of.length > 1 ? `.${name}` : ""}`;
        if (!of || of.mirror || of.by)
          throw new Fault(s.line, "In a weldment, repeat() takes whole pieces that are above it, before anything is copied from them.");
        pieces.splice(
          k,
          1,
          ...s.by.map((by, i) => ({
            ...of,
            name: called(i),
            by,
            ...(of.solid.is === "tube" && Array.isArray(of.solid.path)
              ? { solid: { ...of.solid, path: of.solid.path.map((p) => add(p, by)) } }
              : { shift: by }),
          })),
        );
        many.set(
          name,
          s.by.map((_, i) => called(i)),
        );
      }
      continue;
    }
    if (s.do === "copy") {
      const of = pieces.find((p) => p.name === s.of);
      if (!of || of.mirror) throw new Fault(s.line, "In a weldment, copy() turns over a whole piece that's above it.");
      const across = unit(s.across);
      start(s, turned(of.solid, across), [...of.part.steps], across);
      const copy = pieces.at(-1)!;
      Object.assign(copy.part, { title: of.part.title });
      copies.set(of, [...(copies.get(of) ?? []), copy]);
      continue;
    }
    if (s.do === "cut" && !facesOf(s).length) {
      // With a shape of its own, it goes through every piece that it meets
      const hit = pieces.filter((p) => meets(boxOf(p), boxOf({ solid: s.solid })));
      if (!hit.length) throw new Fault(s.line, `${s.name} cuts nothing: it misses every piece above it.`);
      for (const p of hit) {
        const own = { name: s.name, line: s.line, do: "clear" as const, solid: s.solid };
        // A copy and a repeated piece are made where the first one is, and then moved
        const step: Step = p.mirror ? { ...own, across: p.mirror } : p.by ? { ...own, by: times(p.by, -1) } : own;
        p.part = { ...p.part, steps: [...p.part.steps, step] };
      }
      owner.set(s.name, hit[0]);
      continue;
    }
    const on = facesOf(s).map((f) => f.of)[0],
      piece = on ? owner.get(on) : pieces.at(-1);
    if (!piece) throw new Fault(s.line, `There's no piece above ${s.name} for it to work on.`);
    if (many.has(piece.name))
      throw new Fault(s.line, `${piece.name} is repeated above. Put this line before that one, and each of them gets it.`);
    if (piece.mirror) throw new Fault(s.line, `${piece.name} is a copy. Change the piece that it's a copy of, above it.`);
    for (const p of [piece, ...(copies.get(piece) ?? [])]) p.part.steps.push(s);
    owner.set(s.name, piece);
  }
  for (const [name, list] of Object.entries(whole.frames)) {
    frames[name] = [];
    for (const f of list) {
      if (f.is === "frame") {
        frames[name].push(f);
        continue;
      }
      const piece = owner.get(f.of)!,
        last = frames[name].at(-1);
      (piece.part.frames[name] ??= []).push(f);
      if (last && "piece" in last && (many.get(piece.name)?.at(-1) ?? piece.name) === last.piece) continue;
      if (frames[name].some((o) => "piece" in o && o.piece === piece.name))
        throw new Fault(1, `In frame ${name}, write the holes of ${piece.name} one after the other.`);
      for (const n of many.get(piece.name) ?? [piece.name]) frames[name].push({ piece: n });
    }
  }
  for (const n of whole.notes) owner.get(n.of)!.part.notes.push(n);
  return {
    kind: "weldment",
    title: whole.title,
    sizes: whole.sizes,
    lets: whole.lets,
    pieces: pieces.map(({ solid: _, across: __, shift: ___, ...p }) => p),
    frames,
  };
}

const facesOf = (s: Step): Face[] => {
  if (s.do === "add") return s.solid.is === "flange" ? [s.solid.on] : [];
  const on = (p: Place) => (p.is === "face" ? [p] : []);
  return s.do === "hole"
    ? on(s.on)
    : s.do === "through"
      ? on(s.sketch.on)
      : s.do === "trim"
        ? on(s.at)
        : s.do === "fillet" || s.do === "chamfer"
          ? s.edges.flatMap((e) => e.between.flat())
          : (s.do === "cut" || s.do === "keep") && s.solid.is !== "tube" && s.solid.is !== "flange"
            ? on(s.solid.sketch.on)
            : [];
};
/** What a neighbor is cut by: a tube counts as a bar, and so does a hollow section. */
function filled(s: Solid): Solid {
  if (s.is === "tube") return { ...s, inner: 0 };
  if (s.is === "flange") return s;
  let { area } = s.sketch;
  while (area.is === "cut") area = area.a;
  return { ...s, sketch: { ...s.sketch, area } };
}
/** A solid turned over. The engine does it for all but a tube. */
const turned = (solid: Solid, across: Point): { solid: Solid; across?: Point } =>
  solid.is === "tube" && Array.isArray(solid.path)
    ? { solid: { ...solid, path: solid.path.map((p) => add(p, across, -2 * dot(p, across))) } }
    : { solid, across };

type Box = { low: Point; high: Point };
const around = (points: Point[], room = 0): Box => ({
  low: [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k])) - room),
  high: [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])) + room),
});
const meets = (a: Box, b: Box) => [0, 1, 2].every((k) => a.low[k] < b.high[k] && b.low[k] < a.high[k]);
/** The corners of a flat shape's box. */
const spread = (a: Area): Point[] => {
  if (a.is === "circle") return [-1, 1].flatMap((x) => [-1, 1].map((y) => add(a.center, [x * a.r, y * a.r])));
  if (a.is === "loop") return a.pieces.flatMap((p) => [p.to, ...(p.via ? [p.via] : [])]);
  return a.is === "join" ? [...spread(a.a), ...spread(a.b)] : spread(a.a);
};
/** A box that holds a piece, turned over or moved as it is. It may be a little too large. */
function boxOf({ solid: s, across, shift }: { solid: Solid; across?: Point; shift?: Point }): Box {
  if (s.is === "flange") return { low: [-Infinity, -Infinity, -Infinity], high: [Infinity, Infinity, Infinity] };
  let points: Point[],
    room = 0;
  if (s.is === "tube") {
    if (!Array.isArray(s.path)) return { low: [-Infinity, -Infinity, -Infinity], high: [Infinity, Infinity, Infinity] };
    [points, room] = [s.path, s.r];
  } else {
    const { area, on } = s.sketch,
      at = ([x, y]: Point, up: number): Point => {
        if (on.is === "frame") return add(on.at, out(on, [x, y, up]));
        const h = up + (on.is === "plane" ? on.at : 0);
        return on.is === "plane" && on.name === "xz" ? [x, h, y] : on.is === "plane" && on.name === "yz" ? [h, x, y] : [x, y, h];
      },
      middle = at([0, 0], 0);
    if (s.is === "extrude") points = spread(area).flatMap((p) => [s.from, s.to].map((up) => at(p, up)));
    else [points, room] = [[middle], Math.max(...spread(area).map((p) => size(add(at(p, 0), middle, -1))))];
  }
  if (across) points = points.map((p) => add(p, across, -2 * dot(p, across)));
  return around(shift ? points.map((p) => add(p, shift)) : points, room);
}

/** Whether two pieces could touch. Only tubes are looked at closely, and the rest may. */
function near(a: Solid, b: Solid) {
  if (a.is !== "tube" || b.is !== "tube" || !Array.isArray(a.path) || !Array.isArray(b.path)) return true;
  const runs = (p: Point[]) => p.slice(1).map((q, i) => [p[i], q] as const),
    room = a.r + b.r + 1;
  return runs(a.path).some((s) => runs(b.path as Point[]).some((t) => apart(s, t) < room));
}
/** The least distance between two straight runs, closely enough: by turns, the nearest point on each. */
function apart([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]) {
  const on = (p: Point, q: Point, to: Point) => {
    const u = add(q, p, -1),
      t = Math.max(0, Math.min(1, dot(add(to, p, -1), u) / dot(u, u)));
    return add(p, times(u, t));
  };
  return Math.min(
    ...[a, b, times(add(a, b), 0.5)].map((p) => {
      for (let i = 0; i < 40; i++) p = on(a, b, on(c, d, p));
      return size(add(p, on(c, d, p), -1));
    }),
  );
}
