// A weldment file: each solid line is a piece of its own, cut to fit the pieces above it. This splits it into one recipe for each piece.
import { Fault } from "./words.ts";
import { parse, type File } from "./parse.ts";
import { readPart, type About, type Part, type Size, type Step } from "./part.ts";
import type { Face, Frame, Axis, Place, Solid } from "./evaluate.ts";
import { add, dot, size, times, unit, type Point } from "./shapes.ts";

export type Piece = { name: string; part: Part; /** It's another piece, turned over across this direction. */ mirror?: Point };
export type Weldment = { kind: "weldment"; title: string; sizes: Size[]; pieces: Piece[]; frames: Record<string, Frame> };

export function readWeldment(file: File | string, given: Record<string, number> = {}): Weldment {
  if (typeof file === "string") file = parse(file);
  const whole = readPart(file, given),
    pieces: (Piece & { solid: Solid; across?: Point })[] = [],
    /** The piece that each line works on. */ owner = new Map<string, Piece>(),
    frames: Record<string, Frame> = {};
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
    if (s.do === "add") {
      if (s.solid.is !== "tube" && s.solid.sketch.on.is === "face")
        throw new Fault(s.line, "In a weldment, a piece stands on a plane or a frame, not on another piece's face.");
      const to = pieces
        .filter((p) => near(p.solid, s.solid))
        .map((p) => ({ name: p.name, solid: filled(p.solid), ...(p.across && { across: p.across }) }));
      start(s, { solid: s.solid }, [{ ...s }, ...(to.length ? [{ name: `${s.name}_fit`, line: s.line, do: "fit" as const, to }] : [])]);
      continue;
    }
    if (s.do === "copy") {
      const of = pieces.find((p) => p.name === s.of);
      if (!of || of.mirror) throw new Fault(s.line, "In a weldment, copy() turns over a whole piece that's above it.");
      const across = unit(s.across);
      start(s, turned(of.solid, across), of.part.steps, across);
      Object.assign(pieces.at(-1)!.part, { title: of.part.title });
      continue;
    }
    const on = facesOf(s).map((f) => f.of)[0],
      piece = on ? owner.get(on) : pieces.at(-1);
    if (!piece) throw new Fault(s.line, `There's no piece above ${s.name} for it to work on.`);
    if (piece.mirror) throw new Fault(s.line, `${piece.name} is a copy. Change the piece that it's a copy of, above it.`);
    piece.part.steps.push(s);
    owner.set(s.name, piece);
  }
  for (const [name, f] of Object.entries(whole.frames))
    if (f.is === "frame") frames[name] = f;
    else owner.get(f.of)!.part.frames[name] = f;
  for (const n of whole.notes) owner.get(n.of)!.part.notes.push(n);
  return {
    kind: "weldment",
    title: whole.title,
    sizes: whole.sizes,
    pieces: pieces.map(({ solid: _, across: __, ...p }) => p),
    frames,
  };
}

const facesOf = (s: Step): Face[] => {
  const on = (p: Place) => (p.is === "face" ? [p] : []);
  return s.do === "hole"
    ? on(s.on)
    : s.do === "through"
      ? on(s.sketch.on)
      : s.do === "trim"
        ? on(s.at)
        : s.do === "fillet" || s.do === "chamfer"
          ? s.edges.flatMap((e) => e.between.flat())
          : (s.do === "cut" || s.do === "keep") && s.solid.is !== "tube"
            ? on(s.solid.sketch.on)
            : [];
};
/** What a neighbor is cut by: a tube counts as a bar, and so does a hollow section. */
function filled(s: Solid): Solid {
  if (s.is === "tube") return { ...s, inner: 0 };
  let { area } = s.sketch;
  while (area.is === "cut") area = area.a;
  return { ...s, sketch: { ...s.sketch, area } };
}
/** A solid turned over. The engine does it for all but a tube. */
const turned = (solid: Solid, across: Point): { solid: Solid; across?: Point } =>
  solid.is === "tube" && Array.isArray(solid.path)
    ? { solid: { ...solid, path: solid.path.map((p) => add(p, across, -2 * dot(p, across))) } }
    : { solid, across };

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
