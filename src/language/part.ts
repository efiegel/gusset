// A part file to a recipe: the steps that make its solid, its sizes, and its frames. No engine here.
import { Fault } from "./words.ts";
import { Mistakes } from "./mistakes.ts";
import { like, parse, type File, type Tree } from "./parse.ts";
import {
  CALLS,
  Scope,
  frame,
  is,
  kindOf,
  out,
  type Axis,
  type Edges,
  type Face,
  type Frame,
  type Place,
  type Plane,
  type Solid,
  type Value,
} from "./evaluate.ts";
import { times, type Point } from "./shapes.ts";

export type Step = { name: string; line: number } & (
  | { do: "add" | "cut" | "keep"; solid: Solid }
  | { do: "through"; sketch: Extract<Value, { is: "sketch" }>; keep: boolean }
  | { do: "trim"; at: Plane | Face; side: "above" | "below" }
  | {
      do: "hole";
      on: Place;
      at: Point[];
      d: number;
      tap?: string;
      depth?: number;
      counterbore?: Point;
      countersink?: [number, number];
    }
  | { do: "fillet" | "chamfer"; edges: Edges[]; r: number }
  | { do: "copy"; of: string; across: Point }
  /** In a weldment: whole pieces, together, in several places, each moved so far from where it was. */
  | { do: "repeat"; of: string[]; by: Point[] }
  /** In a weldment: a cut with a shape of its own, which goes through every piece that it meets. */
  | { do: "clear"; solid: Solid; across?: Point; by?: Point }
  /** In a weldment: cut to fit the pieces above it. */
  | { do: "fit"; to: { name: string; solid: Solid; across?: Point; by?: Point }[] }
);
/** A size that can be changed, in mm, degrees or grams, with the reason for it. */
export type Size = {
  name: string;
  kind: "length" | "angle" | "mass" | "force" | "count";
  value: number;
  within?: [number, number];
  why: string;
  line: number;
};
export type About = {
  material?: string;
  properties: Record<string, number>;
  color?: string;
  made?: string;
  bought?: string;
  designation?: string;
  /** Not part of what's built: it leaves room for this, such as a driver. */ stands?: string;
  mass?: number;
  /** In a weldment: the leg of the fillet that joins it to the pieces above it, in mm, and what it's welded with. */ weld?: {
    leg: number;
    filler: string;
  };
};
export type Part = {
  kind: "part";
  /** What its file counts in. */ units: string;
  title: string;
  about: About;
  sizes: Size[];
  /** What its lets come to, for a sheet or a brief to read: those that are plainly a length, an angle or a mass. */ lets: Size[];
  steps: Step[];
  /** Each is one place or several, in the order that they're written. */ frames: Record<string, (Frame | Axis)[]>;
  /** What a drawing says beside a feature's faces. */
  notes: { of: string; face: string; text: string }[];
};

/** Whether a size is an angle shows in how it's written: 15 deg. */
/** Reads sizes and lets, the same in parts and assemblies. True if the line was one. */
export function named(
  s: File["statements"][number],
  scope: Scope,
  sizes: Size[],
  given: Record<string, number>,
  lets: Size[] = [],
): boolean {
  if (s.is !== "size" && s.is !== "let" && s.is !== "frame" && s.is !== "make") return false;
  if (scope.names.has(s.name)) {
    const at = scope.lines.get(s.name);
    throw new Fault(s.line, `There's already something called ${s.name}${at ? `, on line ${at}` : ""}. Each name is used once.`);
  }
  scope.lines.set(s.name, s.line);
  if (["x", "y", "z"].includes(s.name))
    throw new Fault(s.line, `${s.name} is a direction here, as in copy(ear, across: ${s.name}). Call this something else.`);
  if (s.is === "let") {
    const value = scope.value(s.value),
      what = scope.kind(s.value),
      likely = scope.kind(s.value, true);
    scope.names.set(s.name, value);
    if (what) scope.kinds.set(s.name, what);
    if (likely) scope.likely.set(s.name, likely);
    if (typeof value === "number" && (likely === "length" || likely === "angle" || likely === "mass" || likely === "force"))
      lets.push({ name: s.name, kind: likely, value: value * (likely === "length" ? scope.mm : 1), why: s.why, line: s.line });
    return true;
  }
  if (s.is !== "size") return false;
  const said = scope.kind(s.value),
    kind = s.kind === "count" ? "count" : said === "angle" || said === "mass" || said === "force" ? said : "length",
    k = kind === "length" ? scope.mm : 1;
  const value = given[s.name] ?? scope.number(s.value) * k,
    range = s.within ? scope.value(s.within) : undefined;
  if (range !== undefined && !is(range, "range")) throw new Fault(s.line, `A range is written: size ${s.name} = 80 within 40..120`);
  sizes.push({
    name: s.name,
    kind,
    value,
    ...(range && { within: [range.from * k, range.to * k] as [number, number] }),
    why: s.why,
    line: s.line,
  });
  scope.names.set(s.name, value / k);
  if (said) scope.kinds.set(s.name, said);
  if (kind !== "count") scope.likely.set(s.name, kind);
  return true;
}

export function readPart(file: File | string, given: Record<string, number> = {}): Part {
  if (typeof file === "string") file = parse(file, true);
  const found = new Mistakes(file);
  const scope = new Scope(file.units),
    part: Part = {
      kind: "part",
      units: file.units,
      title: file.title,
      about: { properties: {} },
      sizes: [],
      lets: [],
      steps: [],
      frames: {},
      notes: [],
    };
  for (const g of Object.keys(given)) {
    const sizes = file.statements.flatMap((s) => (s.is === "size" ? [s.name] : []));
    if (!sizes.includes(g)) throw new Fault(1, `This part has no size called ${g}.${like(g, sizes)}`);
  }
  const read = (s: File["statements"][number]) => {
    // A frame may go by the name of what it marks. In here that name goes on meaning the other thing, and arm.pin from outside is the frame
    const shares = s.is === "frame" && scope.lines.has(s.name) && !part.frames[s.name];
    if (!shares && named(s, scope, part.sizes, given, part.lets)) return;
    if (s.is === "about") {
      const values = Object.fromEntries(Object.entries(s.named).map(([k, v]) => [k, scope.number(v)]));
      if (s.word === "material") Object.assign(part.about, { material: s.text, properties: values });
      else if (s.word === "mass") part.about.mass = values.value;
      else part.about[s.word === "made by" ? "made" : s.word === "stands for" ? "stands" : (s.word as "color")] = s.text;
    } else if (s.is === "weld") part.about.weld = { leg: scope.number(s.leg) * scope.mm, filler: s.filler };
    else if (s.is === "frame") {
      const all = s.values.flatMap((t) => places(t, scope));
      part.frames[s.name] = all;
      if (!shares) scope.names.set(s.name, all.length > 1 ? all : all[0]);
    } else if (s.is === "note") {
      const made = part.steps.map((p) => p.name);
      if (!made.includes(s.of)) throw new Fault(s.line, `There's no ${s.of} above this line to put a note on.${like(s.of, made)}`);
      part.notes.push({ of: s.of, face: s.face, text: s.text });
    } else if (s.is === "make") {
      part.steps.push({ name: s.name, line: s.line, ...step(s.value, scope) });
      scope.names.set(s.name, { is: "feature", name: s.name });
    } else throw new Fault(s.line, `"${s.is}" belongs in an assembly, and this is a part.`);
  };
  for (const s of file.statements) found.line(s, () => read(s));
  found.end();
  return part;
}

/** One line's places: a point or several, a frame, or the axis of a hole on a face. */
function places(t: Tree, scope: Scope): (Frame | Axis)[] {
  const from = t.is === "turned" ? t.a : t,
    v = scope.value(from),
    framed = (o: Value): Frame | Axis => {
      if (Array.isArray(o) && o.length > 1 && o.every((n) => typeof n === "number"))
        return at(times([...(o as Point), 0].slice(0, 3), scope.mm));
      if (is(o, "axis") && t === from) return o;
      if (!is(o, "frame"))
        throw new Fault(
          t.line,
          `A frame is a point, such as [0, 0, 10] along x, several of them, or axis(bore, block.top). This is ${kindOf(o)}.`,
        );
      return t.is === "turned" ? turnedIn(o, at([0, 0, 0])) : o;
    },
    at = (p: Point) =>
      frame(p, t.is === "turned" && t.along ? scope.point(t.along) : undefined, t.is === "turned" && t.by ? scope.number(t.by) : 0);
  const list = Array.isArray(v) && typeof v[0] !== "number" ? (v as Value[]) : [v];
  if (!list.length) throw new Fault(t.line, "There are no places here.");
  return list.map(framed);
}
/** A frame turned in its own axes. */
const turnedIn = (o: Frame, f: Frame): Frame => ({ is: "frame", at: o.at, z: out(o, f.z), x: out(o, f.x) });

const COARSE: Record<string, number> = {
  M2: 0.4,
  "M2.5": 0.45,
  M3: 0.5,
  M4: 0.7,
  M5: 0.8,
  M6: 1,
  M8: 1.25,
  M10: 1.5,
  M12: 1.75,
  M14: 2,
  M16: 2,
  M20: 2.5,
  M24: 3,
};
/** The hole to drill for a thread: its outside, less one pitch. "M8", "M8x1", "1/4-20" or "1-8". */
function tapped(t: Tree): { d: number; tap: string } {
  const tap = t.is === "text" ? t.value : "",
    metric = /^(M[\d.]+)(?:x([\d.]+))?$/.exec(tap),
    inch = /^(\d+)(?:\/(\d+))?-(\d+)$/.exec(tap),
    small = /^#(\d+)-(\d+)$/.exec(tap); // #10 is 0.19 in across
  const pitch = metric && (Number(metric[2]) || COARSE[metric[1]]);
  if (metric && pitch) return { d: Number(metric[1].slice(1)) - pitch, tap };
  if (small) return { d: 25.4 * (0.06 + 0.013 * Number(small[1]) - 1 / Number(small[2])), tap };
  if (inch && !inch[2] && Number(inch[1]) > 4)
    throw new Fault(t.line, `A thread that's ${inch[1]} in across? For a number ${inch[1]} screw, write "#${tap}".`);
  if (inch) return { d: 25.4 * (Number(inch[1]) / Number(inch[2] ?? 1) - 1 / Number(inch[3])), tap };
  throw new Fault(t.line, `A thread is written "M8", "M8x1" or "1/4-20".`);
}

type Making = Step extends infer S ? (S extends Step ? Omit<S, "name" | "line"> : never) : never;
function step(t: Tree, scope: Scope): Making {
  const wrong = (message: string): never => {
      throw new Fault(t.line, message);
    },
    { mm } = scope;
  const f = t.is === "call" && t.of.is === "name" ? t.of.value : "";
  if (t.is === "call" && f === "repeat" && t.given[0]?.is === "name" && is(scope.names.get(t.given[0].value) ?? 0, "feature"))
    return {
      do: "repeat",
      of: t.given.map((g) => {
        const v = scope.value(g);
        return is(v, "feature") ? v.name : wrong(`repeat() takes the names of whole pieces, and then at:. This is ${kindOf(v)}.`);
      }),
      by: scope
        .points(t.named.at ?? wrong("Say where: repeat(rung, at: row([0, 0, 0], [0, 0, 1600], count: 3))"))
        .map((p) => [...p, 0].slice(0, 3)),
    };
  if (t.is === "call" && ["hole", "cut", "keep", "fillet", "chamfer", "copy"].includes(f)) {
    const plan = CALLS[f],
      { given } = t,
      by = t.named;
    for (const k of Object.keys(by))
      if (!plan.named.includes(k))
        wrong(`${f}() has no "${k}:".${like(k, plan.named)}${plan.named.length ? ` It has ${plan.named.join(", ")}.` : ""}`);
    if (f === "cut" && (by.above || by.below)) {
      const at = scope.value(by.above ?? by.below);
      return typeof at === "object" && !Array.isArray(at) && (at.is === "plane" || at.is === "face")
        ? { do: "trim", at, side: by.above ? "above" : "below" }
        : wrong("cut(above: ...) takes a plane or a face, such as xy(15).");
    }
    if (given.length < plan.given[0] || given.length > plan.given[1]) wrong(`${f}() is written ${plan.like}`);
    scope.fits(t);
    const first = scope.value(given[0]),
      long = (x: Tree) => scope.number(x) * mm;
    if (typeof first !== "object" || Array.isArray(first))
      return wrong(`${f}() is written ${plan.like}, and this starts with ${kindOf(first)}.`);
    /** How wide a countersink is, and its angle: 90 deg unless it says. */
    const sink = (x: Tree): [number, number] => (x.is === "list" ? [scope.point(x)[0] * mm, scope.point(x)[1]] : [long(x), 90]);
    if (f === "hole") {
      if (first.is !== "plane" && first.is !== "face" && first.is !== "frame")
        return wrong(`A hole goes into a flat face, or a frame. This is ${kindOf(first)}.`);
      if (!(by.d || by.tap) || !by.at) wrong(`hole() is written ${plan.like}`);
      const bore = by.counterbore && scope.point(by.counterbore);
      return {
        do: "hole",
        on: first,
        at: scope.points(by.at),
        ...(by.tap ? tapped(by.tap) : { d: long(by.d) }),
        ...(by.depth && { depth: long(by.depth) }),
        ...(bore && { counterbore: times(bore, mm) }),
        ...(by.countersink && { countersink: sink(by.countersink) }),
      };
    }
    if (f === "copy")
      return first.is === "feature"
        ? { do: "copy", of: first.name, across: scope.point(by.across ?? wrong(`copy() is written ${plan.like}`)) }
        : wrong(`copy() is written ${plan.like}`);
    if (f === "fillet" || f === "chamfer") {
      const edges = first.is === "edges" ? [first] : first.is === "all" ? first.of.filter((e) => e.is === "edges") : [];
      return edges.length ? { do: f, edges, r: long(given[1]) } : wrong(`${f}() is written ${plan.like}`);
    }
    if (first.is === "extrude" || first.is === "revolve" || first.is === "tube")
      return given[1] ? wrong(`This ${first.is} already says how deep the cut is.`) : { do: f as "cut", solid: first };
    if (first.is !== "sketch") return wrong(`${f}() is written ${plan.like}, and this starts with ${kindOf(first)}.`);
    if (!given[1]) return { do: "through", sketch: first, keep: f === "keep" };
    const deep = scope.value(given[1]),
      h = is(deep, "range") ? 0 : scope.number(given[1]),
      [from, to] = is(deep, "range") ? [deep.from, deep.to] : by.both ? [-h / 2, h / 2] : [0, h];
    return {
      do: f as "cut",
      solid: { is: "extrude", sketch: first, from: from * mm, to: to * mm, into: first.on.is !== "plane" },
    };
  }
  const v = scope.value(t);
  if (typeof v === "object" && !Array.isArray(v) && (v.is === "extrude" || v.is === "revolve" || v.is === "tube" || v.is === "flange"))
    return { do: "add", solid: v };
  return wrong(`A line like this makes something solid, and this is ${kindOf(v)}. To name a value, write: let name = ...`);
}
