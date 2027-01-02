// Works out the values in a design. Faces and edges stay names: only the engine knows where they are.
import { drawn } from "./units.ts";
import { Fault } from "./words.ts";
import { like, type Tree } from "./parse.ts";
import { SECTIONS, section } from "./sections.ts";
import {
  add,
  cross,
  crossed,
  dot,
  joined,
  moved,
  polygon,
  rect,
  size,
  slot,
  stroke,
  times,
  unit,
  type Area,
  type Point,
} from "./shapes.ts";

/** A point with directions. Joints, holes and sketches can sit on one. */
export type Frame = { is: "frame"; at: Point; z: Point; x: Point };
/** One of our planes: `at` is where it stands along the axis that it's square to. */
export type Plane = { is: "plane"; name: "xy" | "xz" | "yz"; at: number };
export type Face = { is: "face"; of: string; name: string; side?: number; near?: Point };
/** One hole's axis. Without `which` it means every hole of its line, and stands at the first. */
export type Axis = { is: "axis"; of: string; which?: number; at: Face };
export type Place = Plane | Frame | Face;
export type Sketch = { is: "sketch"; area: Area; on: Place };
export type Edges = { is: "edges"; between: Face[][]; only: string[]; near?: Point };
/** A spring's middle line, up the part's z from [r, 0, 0]. */
export type Helix = { is: "helix"; r: number; pitch: number; turns: number };
export type Solid =
  /** `from` is where its start face is, and `to` its end. Either can be the lower one. `into` counts them into a face. */
  | { is: "extrude"; sketch: Sketch; from: number; to: number; into?: boolean }
  | { is: "revolve"; sketch: Sketch; about: Point }
  | { is: "tube"; path: Point[] | Helix; r: number; inner: number; bend: number }
  /** A sheet's narrow edge, turned toward a direction. `long` is measured from where the outsides would meet, and `bend` is the inside radius. */
  | { is: "flange"; on: Face; toward: Point; long: number; bend: number; turn: number };
export type Value =
  | number
  | string
  | Value[]
  | { is: "area"; area: Area }
  | Helix
  | { is: "range"; from: number; to: number }
  | Frame
  | Place
  | Face
  | Axis
  | Sketch
  | Edges
  | Solid
  | { is: "all"; of: (Face | Edges)[] }
  | { is: "feature"; name: string };

const rad = Math.PI / 180;
const MATH: Record<string, (...n: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  sqrt: Math.sqrt,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sin: (a) => Math.sin(a * rad),
  cos: (a) => Math.cos(a * rad),
  tan: (a) => Math.tan(a * rad),
  asin: (v) => Math.asin(v) / rad,
  acos: (v) => Math.acos(v) / rad,
  atan: (v) => Math.atan(v) / rad,
  atan2: (y, x) => Math.atan2(y, x) / rad,
};
const FACES = ["top", "bottom", "left", "right", "front", "back", "start", "end", "sides", "wall", "floor"];
const EDGES = ["straight", "circular", "convex", "concave"];
const known: Record<string, Value> = {
  pi: Math.PI,
  true: 1,
  false: 0,
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
  ...Object.fromEntries(EDGES.map((e) => [e, e])),
};
export const is = <K extends string>(v: Value, ...kinds: K[]): v is Extract<Value, { is: K }> =>
  typeof v === "object" && !Array.isArray(v) && kinds.includes(v.is as K);
export const kindOf = (v: Value) =>
  typeof v === "number"
    ? "a number"
    : typeof v === "string"
      ? `"${v}"`
      : Array.isArray(v)
        ? "a list"
        : `${/^[aeiou]/.test(v.is) ? "an" : "a"} ${v.is}`;

/** A frame at a point. Unless it's turned, x is the part's x, laid square to z, or its y if z runs along x. */
export function frame(at: Point, z: Point = [0, 0, 1], turn = 0): Frame {
  z = unit(z);
  const guide = Math.abs(z[0]) > 0.999 ? [0, 1, 0] : [1, 0, 0],
    x = unit(add(guide, z, -dot(guide, z)));
  return { is: "frame", at, z, x: turn ? add(times(x, Math.cos(turn * rad)), cross(z, x), Math.sin(turn * rad)) : x };
}
/** A point or direction in a frame's own axes, in those of the part. */
export function out({ x, z }: Frame, [a, b, c = 0]: Point): Point {
  // Written out, since closing a linkage does this a hundred thousand times
  return [
    x[0] * a + (z[1] * x[2] - z[2] * x[1]) * b + z[0] * c,
    x[1] * a + (z[2] * x[0] - z[0] * x[2]) * b + z[1] * c,
    x[2] * a + (z[0] * x[1] - z[1] * x[0]) * b + z[2] * c,
  ];
}

/** One file's names and units. Inside, numbers are in the file's own units. What comes out is in mm. */
export class Scope {
  names = new Map<string, Value>();
  /** What a name's amount is, where a unit says so: a length, an angle, a mass. */ kinds = new Map<string, string>();
  /** The same, and for a size without a unit, what it's taken as. */ likely = new Map<string, string>();
  /** Where each was named. */ lines = new Map<string, number>();
  mm: number;
  constructor(units: string) {
    this.mm = drawn(units)[1];
  }

  value = (t: Tree): Value => {
    const { mm } = this,
      wrong = (message: string): never => {
        throw new Fault(t.line, message);
      };
    switch (t.is) {
      case "number": {
        if (!t.unit) return t.value;
        const [kind, k] = drawn(t.unit, t.line);
        return (t.value * k) / (kind === "length" ? mm : 1);
      }
      case "text":
        return t.value;
      case "list":
        return t.items.map(this.value);
      case "range":
        return { is: "range", from: this.number(t.from), to: this.number(t.to) };
      case "minus": {
        const v = this.value(t.a);
        return Array.isArray(v) ? times(this.point(t.a), -1) : -this.number(t.a);
      }
      case "name":
        return (
          this.names.get(t.value) ??
          known[t.value] ??
          (["xy", "xz", "yz"].includes(t.value)
            ? { is: "plane", name: t.value as "xy", at: 0 }
            : wrong(`Nothing here is called ${t.value}.${like(t.value, [...this.names.keys()])} A name has to be set on an earlier line.`))
        );
      case "sum":
        return this.sum(t);
      case "pick": {
        const of = this.value(t.of);
        if (!Array.isArray(of)) return wrong(`${kindOf(of)} has no items to pick from.`);
        return of[this.number(t.which)] ?? wrong(`That list has ${of.length} items. The first is [0].`);
      }
      case "part":
        return this.face(t);
      case "on": {
        const a = this.value(t.a),
          on = this.value(t.place);
        if (!is(a, "area")) return wrong(`Only a flat shape goes on a plane or a face, not ${kindOf(a)}.`);
        if (!is(on, "plane", "frame", "face")) return wrong(`A shape goes on xy, xz, yz, a flat face or a frame, not on ${kindOf(on)}.`);
        return { is: "sketch", area: a.area, on };
      }
      case "turned": {
        const a = this.value(t.a),
          turn = t.by ? this.number(t.by) : 0;
        if (is(a, "frame")) {
          const f = frame([0, 0, 0], t.along ? this.point(t.along) : undefined, turn);
          return { is: "frame", at: a.at, z: out(a, f.z), x: out(a, f.x) };
        }
        return Array.isArray(a)
          ? frame(times(this.point(t.a), mm), t.along && this.point(t.along), turn)
          : wrong(`"along" and "turned" follow a point or a frame, not ${kindOf(a)}.`);
      }
      case "call":
        return this.call(t);
    }
    return wrong("That's for a structural model or a sheet, not for a shape.");
  };

  /** What an amount is, by the units in it. Bare numbers could be anything, so they aren't judged. */
  kind(t: Tree, likely = false): string | undefined {
    const of = (o: Tree) => this.kind(o, likely),
      either = (a: Tree, b: Tree) => of(a) ?? of(b);
    switch (t.is) {
      case "number":
        return t.unit && drawn(t.unit, t.line)[0];
      case "name":
        return this.kinds.get(t.value) ?? (likely ? this.likely.get(t.value) : undefined);
      case "minus":
        return of(t.a);
      case "range":
        return either(t.from, t.to);
      case "sum": {
        if ("+-&".includes(t.sign)) return either(t.a, t.b);
        const [a, b] = [t.a, t.b].map(of);
        return a && b ? (t.sign === "/" && a === b ? undefined : "product") : t.sign === "/" && b ? "product" : (a ?? b);
      }
      case "call": {
        const f = t.of.is === "name" ? t.of.value : "";
        return ["asin", "acos", "atan", "atan2"].includes(f)
          ? "angle"
          : ["min", "max", "abs", "round", "floor", "ceil"].includes(f) && t.given[0]
            ? of(t.given[0])
            : undefined;
      }
    }
    return undefined;
  }
  /** Every amount in a call that makes a shape is a length, but for a few. */
  fits(t: Extract<Tree, { is: "call" }>) {
    const f = t.of.is === "name" ? t.of.value : "",
      look = (o: Tree, what: string, want = "length") => {
        if (o.is === "list") return o.items.forEach((i, k) => look(i, what, what === "countersink" && k ? "angle" : want));
        const got = this.kind(o);
        if (got && got !== "product" && got !== want)
          throw new Fault(o.line, `${f}() takes ${say(want)} ${what ? `for its ${what}` : "here"}, and this is ${say(got)}.`);
      };
    const say = (k: string) => (k === "angle" ? "an angle" : `a ${k}`);
    t.given.forEach((o) => look(o, ""));
    for (const [k, o] of Object.entries(t.named)) look(o, k, k === "angle" ? "angle" : "length");
  }

  number(t: Tree | undefined, or?: number): number {
    if (!t) return or ?? NaN;
    const v = this.value(t);
    if (typeof v !== "number") throw new Fault(t.line, `Expected a number here, not ${kindOf(v)}.`);
    if (!Number.isFinite(v)) throw new Fault(t.line, "This doesn't come out as a number. Is something divided by zero?");
    return v;
  }
  point(t: Tree): Point {
    const v = this.value(t);
    if (!Array.isArray(v) || v.length < 2 || !v.every((n) => typeof n === "number"))
      throw new Fault(t.line, `Expected a point here, such as [10, 0], not ${kindOf(v)}.`);
    return v as Point;
  }
  /** A list of points, in mm. One point counts as a list of one. */
  points(t: Tree): Point[] {
    const v = this.value(t);
    if (!Array.isArray(v)) throw new Fault(t.line, `Expected points here, not ${kindOf(v)}.`);
    return (typeof v[0] === "number" ? [v] : v).map((p) => times(p as Point, this.mm));
  }

  private sum(t: Extract<Tree, { is: "sum" }>): Value {
    const a = this.value(t.a),
      b = this.value(t.b),
      wrong = () => {
        throw new Fault(t.line, `${kindOf(a)} ${t.sign} ${kindOf(b)} doesn't mean anything.`);
      };
    if (typeof a === "number" && typeof b === "number")
      return t.sign === "+"
        ? a + b
        : t.sign === "-"
          ? a - b
          : t.sign === "*"
            ? a * b
            : t.sign === "/"
              ? a / b
              : t.sign === "^"
                ? a ** b
                : wrong();
    if (is(a, "area") && is(b, "area"))
      return t.sign === "*" || t.sign === "/"
        ? wrong()
        : { is: "area", area: { is: t.sign === "+" ? "join" : t.sign === "-" ? "cut" : "both", a: a.area, b: b.area } };
    if (is(a, "frame") && Array.isArray(b) && t.sign === "+") return { ...a, at: add(a.at, out(a, times(b as Point, this.mm))) };
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && "+-".includes(t.sign))
      return add(a as Point, b as Point, t.sign === "+" ? 1 : -1);
    const point = (v: Value): v is Point => Array.isArray(v) && v.every((n) => typeof n === "number");
    if (point(a) && typeof b === "number" && "*/".includes(t.sign)) return times(a, t.sign === "*" ? b : 1 / b);
    if (typeof a === "number" && point(b) && t.sign === "*") return times(b, a);
    if (is(a, "face", "all", "edges") && is(b, "face", "all", "edges") && t.sign === "+")
      return { is: "all", of: [a, b].flatMap((v) => (v.is === "all" ? v.of : [v])) };
    return wrong();
  }

  private face(t: Extract<Tree, { is: "part" }>): Value {
    if (t.of.is === "name" && !this.names.has(t.of.value))
      throw new Fault(
        t.line,
        `Nothing in this file is called ${t.of.value}.${like(t.of.value, [...this.names.keys()])} A sum here can use only what this file names on an earlier line. To share a size, keep it in the assembly and pass it down.`,
      );
    const of = this.value(t.of);
    if (!is(of, "feature")) throw new Fault(t.line, `Only a feature has faces, and this is ${kindOf(of)}.`);
    if (!FACES.includes(t.name))
      throw new Fault(t.line, `There's no face called ${t.name}.${like(t.name, FACES)} Faces: ${FACES.join(", ")}, or side(0).`);
    return { is: "face", of: of.name, name: t.name };
  }

  private call(t: Extract<Tree, { is: "call" }>): Value {
    const { mm } = this,
      { of, given, named } = t,
      wrong = (message: string): never => {
        throw new Fault(t.line, message);
      };
    if (of.is === "part") {
      // block.side(2), and plate.top.near([0, 0, 5])
      const on = this.value(of.of);
      if (of.name === "side" && is(on, "feature")) return { is: "face", of: on.name, name: "side", side: this.number(given[0]) };
      if (of.name === "near" && is(on, "face")) return { ...on, near: times(this.point(given[0]), mm) };
      return wrong(`There's no ${of.name}() for ${kindOf(on)}.`);
    }
    if (of.is !== "name") return wrong("Only a name can have brackets after it.");
    const f = of.value,
      plan = CALLS[f];
    if (MATH[f]) return MATH[f](...given.map((g) => this.number(g)));
    if (f === "xy" || f === "xz" || f === "yz") return { is: "plane", name: f, at: this.number(given[0]) * mm };
    if (!plan) return wrong(`I don't know ${f}().${like(f, [...Object.keys(CALLS), ...Object.keys(MATH)])}`);
    for (const k of Object.keys(named))
      if (!plan.named.includes(k))
        wrong(`${f}() has no "${k}:".${like(k, plan.named)}${plan.named.length ? ` It has ${plan.named.join(", ")}.` : ""}`);
    if (given.length < plan.given[0] || given.length > plan.given[1]) wrong(`${f}() is written ${plan.like}`);
    this.fits(t);
    const n = (k: string | number, or?: number) => this.number(typeof k === "number" ? given[k] : named[k], or),
      long = (k: string | number, or?: number) => n(k, or) * mm;
    const one = <K extends string>(k: number, what: string, ...kinds: K[]) => {
      const v = this.value(given[k]);
      return is(v, ...kinds) ? v : wrong(`${f}() takes ${what} here, not ${kindOf(v)}. It's written ${plan.like}`);
    };
    const center = named.center ? times(this.point(named.center), mm) : [0, 0],
      area = (a: Area): Value => ({ is: "area", area: a });
    const corner = () => {
      if (!named.corner) return 0;
      const v = this.value(named.corner);
      return typeof v === "number" ? v * mm : times(v as Point, mm);
    };
    const faces = (v: Value): Face[] =>
      is(v, "face")
        ? [v]
        : is(v, "feature")
          ? [{ is: "face", of: v.name, name: "all" }]
          : is(v, "all")
            ? v.of.filter((o) => o.is === "face")
            : wrong(`${f}() takes faces, not ${kindOf(v)}.`);
    switch (f) {
      case "circle": {
        if (!named.d && !named.r) wrong(`circle() is written ${plan.like}`);
        return area({ is: "circle", center, r: named.r ? long("r") : long("d") / 2 });
      }
      case "rect":
        return area(rect(long(0), long(1), center, corner()));
      case "polygon":
        const corners = this.points(given[0]),
          bad = crossed(corners);
        if (bad)
          throw new Fault(
            t.line,
            `This outline crosses itself: the side after corner ${bad[0]} meets the one after corner ${bad[1]}. List its corners in order, all the way round.`,
          );
        return area(polygon(corners, corner()));
      case "slot":
        return area(slot(times(this.point(given[0]), mm), times(this.point(given[1]), mm), long("width")));
      case "stroke":
        return area(stroke(this.points(given[0]), long("width")));
      case "section": {
        const name = this.value(given[0]);
        return typeof name === "string"
          ? area(section(name) ?? wrong(`I don't know the section "${name}".${like(name, SECTIONS)} See them with: gusset find section`))
          : wrong(`section() is written ${plan.like}`);
      }
      case "ngon": {
        const count = n(0),
          r = long("across") / 2 / Math.cos(Math.PI / count);
        return area(
          polygon(
            Array.from({ length: count }, (_, k) =>
              add(center, [r * Math.cos((2 * k * Math.PI) / count), r * Math.sin((2 * k * Math.PI) / count)]),
            ),
          ),
        );
      }
      case "repeat": {
        const s = one(0, "a flat shape", "area"),
          at = this.points(named.at ?? given[1]);
        return area(joined(at.map((by) => moved(s.area, (p) => add(p, by)))));
      }
      case "mirror": {
        const s = one(0, "a flat shape", "area"),
          m = unit(this.point(named.across ?? given[1])).slice(0, 2);
        return area(moved(s.area, (p) => add(times(m, 2 * dot(p, m)), p, -1)));
      }
      case "row": {
        const count = n("count"),
          a = this.point(given[0]),
          by = add(this.point(given[1]), a, -1);
        return Array.from({ length: count }, (_, k) => add(a, by, count > 1 ? k / (count - 1) : 0));
      }
      case "grid": {
        const [cols, rows] = this.point(named.count),
          step = this.point(named.step),
          c = named.center ? this.point(named.center) : [0, 0];
        return Array.from({ length: cols * rows }, (_, k) => [
          c[0] + ((k % cols) - (cols - 1) / 2) * step[0],
          c[1] + (Math.floor(k / cols) - (rows - 1) / 2) * step[1],
        ]);
      }
      case "extrude": {
        const sketch = one(0, "a shape on a plane or a face", "sketch"),
          h = this.value(given[1]);
        const [a, b] = is(h, "range") ? [h.from, h.to] : [0, this.number(given[1])],
          both = n("both", 0) ? (b - a) / 2 : 0;
        return a === b ? wrong("This extrude has no height.") : { is: "extrude", sketch, from: (a - both) * mm, to: (b - both) * mm };
      }
      case "revolve":
        return {
          is: "revolve",
          sketch: one(0, "a shape on a plane", "sketch"),
          about: unit(this.point(named.about ?? wrong(`revolve() is written ${plan.like}`))),
        };
      case "tube": {
        const along = this.value(given[0]),
          path = is(along, "helix") ? along : this.points(given[0]),
          r = long("d") / 2;
        if (!named.d) wrong(`tube() is written ${plan.like}`);
        return Array.isArray(path) && path.length < 2
          ? wrong("A tube needs two points or more.")
          : { is: "tube", path, r, inner: named.wall ? r - long("wall") : 0, bend: long("bend", 0) };
      }
      case "bar": {
        const ends = this.points(given[0]),
          area = one(1, "a flat shape, such as a section", "area").area;
        if (ends.length !== 2) wrong("A bar runs between two points.");
        const z = unit(add(ends[1], ends[0], -1)),
          up = named.up ? this.point(named.up) : Math.abs(z[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1],
          y = add(up, z, -dot(up, z));
        if (size(y) < 1e-6) wrong("up can't point along the bar.");
        const on: Frame = { is: "frame", at: ends[0], z, x: cross(unit(y), z) };
        return { is: "extrude", sketch: { is: "sketch", area, on }, from: 0, to: size(add(ends[1], ends[0], -1)) };
      }
      case "flange": {
        const r = long("bend", 0),
          turn = n("angle", 90);
        if (!named.bend || !named.toward || !(r > 0)) wrong(`flange() is written ${plan.like}`);
        if (!(turn > 0 && turn < 180)) wrong("A flange turns by more than 0 and less than 180 deg.");
        return {
          is: "flange",
          on: one(0, "a sheet's narrow edge face", "face"),
          long: long(1),
          toward: unit(this.point(named.toward)),
          bend: r,
          turn,
        };
      }
      case "helix":
        return { is: "helix", r: long("d") / 2, pitch: long("pitch"), turns: n("turns") };
      case "axis": {
        const on = given[0].is === "pick" ? given[0] : undefined,
          of = this.value(on ? on.of : given[0]);
        return is(of, "feature")
          ? { is: "axis", of: of.name, ...(on && { which: this.number(on.which) }), at: one(1, "a face", "face") }
          : wrong(`axis() is written ${plan.like}`);
      }
      case "edges": {
        const v = given.map(this.value),
          only = v.filter((o) => typeof o === "string"),
          between = v.filter((o) => typeof o !== "string").map(faces);
        return { is: "edges", between, only, ...(named.near && { near: times(this.point(named.near), mm) }) };
      }
    }
    return wrong(`${f}() makes something, so it needs a name: ${f}_1 = ${plan.like}`);
  }
}

/** Every call: how many values it takes, the names it knows, and an example for when it's written wrong. */
export const CALLS: Record<string, { given: [number, number]; named: string[]; like: string }> = {
  circle: { given: [0, 0], named: ["d", "r", "center"], like: "circle(d: 12, center: [5, 0])" },
  rect: { given: [2, 2], named: ["center", "corner"], like: "rect(40, 20, center: [5, 0], corner: 3)" },
  polygon: { given: [1, 1], named: ["corner"], like: "polygon([[0, 0], [30, 0], [0, 20]], corner: 2)" },
  slot: { given: [2, 2], named: ["width"], like: "slot([0, 0], [30, 0], width: 8)" },
  stroke: { given: [1, 1], named: ["width"], like: "stroke([[0, 0], [30, 0], [30, 25]], width: 2)" },
  section: { given: [1, 1], named: [], like: `section("HSS 4x4x1/4")` },
  ngon: { given: [1, 1], named: ["across", "center"], like: "ngon(6, across: 13)" },
  repeat: { given: [1, 2], named: ["at"], like: "repeat(circle(d: 5), at: [[0, 0], [20, 0]])" },
  mirror: { given: [1, 2], named: ["across"], like: "mirror(ear, across: y)" },
  row: { given: [2, 2], named: ["count"], like: "row([0, 0], [60, 0], count: 4)" },
  grid: { given: [0, 0], named: ["count", "step", "center"], like: "grid(count: [3, 2], step: [20, 15])" },
  extrude: { given: [2, 2], named: ["both"], like: "extrude(rect(40, 20) on xy, 10)" },
  revolve: { given: [1, 1], named: ["about"], like: "revolve(polygon([...]) on xz, about: z)" },
  tube: { given: [1, 1], named: ["d", "wall", "bend"], like: "tube([[0, 0, 0], [0, 0, 100]], d: 20, wall: 2)" },
  bar: { given: [2, 2], named: ["up"], like: `bar([[0, 0, 0], [0, 1200, 0]], section("W8x13"), up: z)` },
  flange: { given: [2, 2], named: ["toward", "bend", "angle"], like: "flange(plate.right, 40, toward: z, bend: 2)" },
  helix: { given: [0, 0], named: ["d", "pitch", "turns"], like: "helix(d: 14, pitch: 6, turns: 3)" },
  axis: { given: [2, 2], named: [], like: "axis(bore, block.top)" },
  edges: { given: [0, 3], named: ["near"], like: "edges(block.top, block.sides)" },
  hole: {
    given: [1, 1],
    named: ["at", "d", "tap", "depth", "counterbore", "countersink"],
    like: "hole(block.top, at: [0, 0], d: 5, depth: 12)",
  },
  cut: { given: [1, 2], named: ["above", "below", "both"], like: "cut(rect(20, 10) on block.top, 5)" },
  keep: { given: [1, 2], named: ["both"], like: "keep(circle(d: 50) on xy)" },
  fillet: { given: [2, 2], named: [], like: "fillet(edges(block.top, block.sides), 2)" },
  chamfer: { given: [2, 2], named: [], like: "chamfer(edges(block.bottom), 1)" },
  copy: { given: [1, 1], named: ["across"], like: "copy(ear, across: x)" },
};
