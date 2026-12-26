// A part's recipe to a real solid. Every face remembers which line of the file made it, through every cut that follows.
import type { OcctKernel } from "occt-wasm";
import { drawn } from "../language/units.ts";
import { Fault } from "../language/words.ts";
import type { Part, Step } from "../language/part.ts";
import type { Axis, Edges, Face, Frame, Place, Sketch, Solid } from "../language/evaluate.ts";
import { frame } from "../language/evaluate.ts";
import { add, cross, dot, runs, size, times, unit, type Area, type Mixed, type Point } from "../language/shapes.ts";
import { base, facing, lift, onto, point, vec, type Base, type Shape } from "./engine.ts";

/** Which feature a face came from, and which of its faces it is. A face where two meet flush has both. */
export type Tag = { of: string; name: string; side?: number };
type Tagged = { shape: Shape; tags: Tag[][] };
type Made = { do: "add" | "cut" | "keep"; tools: Tagged[]; axes: { at: Point; along: Point }[] };

const BOUND = 2 ** 30,
  FACE = 4,
  CLOSE = 1e-4;
const PLANES = {
  xy: base([0, 0, 0], [1, 0, 0], [0, 0, 1]),
  xz: { at: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], z: [0, 1, 0] },
  yz: base([0, 0, 0], [0, 1, 0], [1, 0, 0]),
};
const TOWARD: Record<string, Point> = {
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  back: [0, 1, 0],
  front: [0, -1, 0],
};

export class Builder {
  k: OcctKernel;
  private so_far?: Tagged;
  /** Added since the solid was last needed. Joining many at once is much quicker than one by one. */
  private waiting: Tagged[] = [];
  made = new Map<string, Made>();
  private units = "mm";

  constructor(k: OcctKernel, part: Part) {
    this.k = k;
    this.units = part.units;
    for (const step of part.steps)
      try {
        this.step(step);
      } catch (e) {
        throw e instanceof Fault ? e : new Fault(step.line, `The engine couldn't make ${step.name}. ${hint(step)}`);
      }
    void this.solid;
  }

  /** Welds another part's solid to this one, `by` a matrix of three rows, under the name that it goes by here. */
  weld(other: Builder, by: number[] | undefined, called: [from: string, to: string]) {
    this.waiting.push(other.placed(by, called));
  }
  /** This solid somewhere else, or turned over. */
  private placed(by: number[] | undefined, [from, to]: [string, string]): Tagged {
    const { k } = this,
      { shape, tags } = this.solid!,
      named = tags.map((l) => l.map((t) => (t.of === from ? { ...t, of: to } : t)));
    if (!by) return { shape, tags: named };
    const moved = k.transform(shape, by),
      spots = k.getSubShapes(shape, "face").map((f, i) => {
        const p = point(k.getSurfaceCenterOfMass(f));
        return { tags: named[i], at: [0, 4, 8].map((r) => dot(by.slice(r, r + 3), p) + by[r + 3]) };
      });
    return {
      shape: moved,
      tags: k.getSubShapes(moved, "face").map((f) => {
        const at = point(k.getSurfaceCenterOfMass(f));
        return spots.reduce((a, b) => (size(add(b.at, at, -1)) < size(add(a.at, at, -1)) ? b : a)).tags;
      }),
    };
  }
  /** The same solid under another name, and moved. */
  move(by: number[] | undefined, called: [from: string, to: string]) {
    this.solid = this.placed(by, called);
    return this;
  }

  get solid(): Tagged | undefined {
    if (this.waiting.length) {
      const [first, ...rest] = this.so_far ? [this.so_far, ...this.waiting] : this.waiting;
      this.waiting = [];
      this.so_far = this.join(0, first, rest);
    }
    return this.so_far;
  }
  set solid(s: Tagged) {
    this.so_far = s;
  }

  // ---------- Finding faces and edges

  /** A flat face's middle and the way it faces. Nothing for a round one. */
  flat(face: Shape): { at: Point; n: Point } | undefined {
    if (this.k.surfaceType(face) !== "plane") return;
    const { uMin, uMax, vMin, vMax } = this.k.uvBounds(face);
    return { at: point(this.k.getSurfaceCenterOfMass(face)), n: point(this.k.surfaceNormal(face, (uMin + uMax) / 2, (vMin + vMax) / 2)) };
  }

  /** The faces that a name means, by their place in the solid's list. */
  private pick(on: Tagged, f: Face): number[] {
    const faces = this.k.getSubShapes(on.shape, "face"),
      n = TOWARD[f.name];
    let hits = on.tags.flatMap((tags, i) =>
      tags.some(
        (t) =>
          t.of === f.of &&
          (n ||
            f.name === "all" ||
            (f.name === "side"
              ? t.side === f.side
              : f.name === "sides" || f.name === "wall"
                ? t.name === "side"
                : t.name === (f.name === "floor" ? "end" : f.name))),
      )
        ? [i]
        : [],
    );
    if (n) {
      const flat = hits.flatMap((i) => {
        const p = this.flat(faces[i]);
        return p && dot(p.n, n) > 0.99999 ? [{ i, h: dot(p.at, n) }] : [];
      });
      const far = Math.max(...flat.map((p) => p.h));
      hits = flat.filter((p) => f.near || p.h > far - CLOSE).map((p) => p.i);
    }
    if (f.near) {
      const v = this.k.makeVertex(f.near[0], f.near[1], f.near[2]),
        apart = hits.map((i) => ({ i, d: this.k.distanceBetween(v, faces[i]) }));
      hits = apart
        .sort((a, b) => a.d - b.d)
        .slice(0, 1)
        .map((a) => a.i);
    }
    return hits;
  }

  /** The faces that a name means now. If later cuts took them all away, as they were when the feature was made. */
  faces(f: Face): Shape[] {
    const from = (on: Tagged) => {
      const all = this.k.getSubShapes(on.shape, "face");
      return this.pick(on, f).map((i) => all[i]);
    };
    const now = this.solid ? from(this.solid) : [];
    return now.length ? now : (this.made.get(f.of)?.tools.flatMap(from) ?? []);
  }

  /** The plane that a sketch or a hole sits on. */
  private where(on: Place, line: number): Base {
    if (on.is === "plane") {
      const p = PLANES[on.name];
      return { ...p, at: times(p.z, on.at) };
    }
    if (on.is === "frame") return base(on.at, on.x, on.z);
    const face = this.faces(on)
      .map((f) => this.flat(f))
      .find((f) => f);
    if (!face) throw new Fault(line, `${on.of} has no flat ${on.name === "side" ? `side(${on.side})` : on.name}.`);
    return facing(face.at, face.n);
  }

  /** How far a face reaches in its own x and y, for a message. */
  private spans(on: Place, b: Base): string {
    if (on.is !== "face") return "";
    const { k } = this,
      P = this.faces(on).flatMap((f) => k.getSubShapes(f, "vertex").map((v) => point(k.vertexPosition(v)))),
      unit = drawn(this.units)[1],
      [x, y] = [b.x, b.y].map((d) => {
        const all = P.map((p) => dot(add(p, b.at, -1), d) / unit);
        return `${+Math.min(...all).toPrecision(4) + 0} to ${+Math.max(...all).toPrecision(4) + 0}`;
      });
    const way = (d: Point) => ["x", "y", "z"].flatMap((n, i) => (Math.abs(d[i]) > 0.999 ? [`${d[i] < 0 ? "-" : ""}${n}`] : []))[0];
    return `On ${on.of}.${on.name === "side" ? `side(${on.side})` : on.name}, x is ${x}${way(b.x) ? ` (the part's ${way(b.x)})` : ""} and y is ${y}${way(b.y) ? ` (its ${way(b.y)})` : ""}.`;
  }

  /** A hole's axis, where it meets a face: one, or all that a line made. */
  axes(a: Axis, line = 1): Frame[] {
    const all = this.made.get(a.of)?.axes ?? [],
      holes = a.which === undefined ? all : all.slice(a.which, a.which + 1),
      face = this.where(a.at, line);
    if (!holes.length)
      throw new Fault(
        line,
        `${a.of} has no axis${a.which ? ` number ${a.which}` : ""}. A hole does, and so does a round extrude, a revolve or a straight tube.`,
      );
    return holes.map((hole) => {
      const lean = dot(hole.along, face.z);
      if (Math.abs(lean) < 1e-6) throw new Fault(line, `The axis of ${a.of} never meets ${a.at.of}.${a.at.name}.`);
      return frame(add(hole.at, hole.along, dot(add(face.at, hole.at, -1), face.z) / lean), face.z);
    });
  }

  private edges(e: Edges, line: number): Shape[] {
    const { k } = this,
      { shape } = this.solid!,
      [a, b] = e.between.map((faces) => new Set(faces.flatMap((f) => this.pick(this.solid!, f))));
    const { offsets, values } = k.ancestorsIndexed(shape, "edge", "face"),
      faces = k.getSubShapes(shape, "face");
    const hits = k.getSubShapes(shape, "edge").filter((edge, i) => {
      const [f, g] = values.slice(offsets[i], offsets[i + 1]);
      if (g === undefined || f === g) return false;
      if (a && !(b ? (a.has(f) && b.has(g)) || (a.has(g) && b.has(f)) : a.has(f) !== a.has(g))) return false;
      return e.only.every((o) =>
        o === "straight"
          ? k.curveType(edge) === "line"
          : o === "circular"
            ? k.curveType(edge) === "circle"
            : this.hollow(edge, faces[f], faces[g]) === (o === "concave"),
      );
    });
    if (!hits.length) throw new Fault(line, "No edges fit that description.");
    if (!e.near) return hits;
    const v = k.makeVertex(e.near[0], e.near[1], e.near[2]);
    return [hits.map((h) => ({ h, d: k.distanceBetween(v, h) })).sort((p, q) => p.d - q.d)[0].h];
  }
  /** Whether an edge is an inside corner. */
  private hollow(edge: Shape, f: Shape, g: Shape) {
    const { k } = this,
      { first, last } = k.curveParameters(edge),
      p = k.curvePointAtParam(edge, (first + last) / 2);
    const [m, n] = [f, g].map((face) => {
      const { u, v } = k.uvFromPoint(face, p);
      return point(k.surfaceNormal(face, u, v));
    });
    return k.containsPoint(this.solid!.shape, vec(add(point(p), unit(add(m, n, -1)), 0.01)));
  }

  // ---------- Making shapes

  /** A flat outline as faces, on its plane, moved `up` from it. */
  private sheet(area: Area, on: Base, up: number): Shape[] {
    const { k } = this,
      at = (p: Point) => vec(lift(on, p, up));
    if (area.is === "circle") return [k.makeFace(k.makeWire([k.makeCircleEdge(at(area.center), vec(on.z), area.r)]))];
    if (area.is === "loop") {
      const { pieces } = area;
      const edges = pieces.flatMap((g, i) => {
        const from = pieces.at(i - 1)!.to;
        return size(add(g.to, from, -1)) < 1e-6
          ? []
          : [g.via ? k.makeArcEdge(at(from), at(g.via), at(g.to)) : k.makeLineEdge(at(from), at(g.to))];
      });
      return [k.makeFace(k.makeWire(edges))];
    }
    const spread = (a: Area, op: string): Area[] =>
      a.is !== op || !mixed(a) ? [a] : [...spread(a.a, op), ...(op === "join" ? spread(a.b, op) : [a.b])];
    const [first, ...rest] = spread(area, area.is).map((a) => this.sheet(a, on, up)),
      op = { join: 0, cut: 1, both: 2 }[area.is];
    return k.getSubShapes(k.booleanOp(op, first, rest.flat(), { simplifyAngularTolerance: 1e-4 }).result, "face");
  }

  private extrude(name: string, { area, on }: Sketch, from: number, to: number, line: number, into = false): Tagged[] {
    const { k } = this,
      b = this.where(on, line),
      sign = into ? -1 : 1,
      up = times(b.z, sign * (to - from));
    const sides = straight(area).map((s) => ({ side: s.side, at: lift(b, s.middle, (sign * (from + to)) / 2) }));
    return this.sheet(area, b, sign * from).map((face) => {
      const shape = k.extrude(face, up[0], up[1], up[2]);
      return {
        shape,
        tags: k.getSubShapes(shape, "face").map((f) => {
          const p = this.flat(f),
            h = p && Math.abs(dot(p.n, b.z)) > 0.99999 ? sign * dot(add(p.at, b.at, -1), b.z) : undefined;
          if (h !== undefined) return [{ of: name, name: Math.abs(h - from) < Math.abs(h - to) ? "start" : "end" }];
          const side =
            p && sides.find((s) => Math.abs(dot(add(s.at, p.at, -1), p.n)) < CLOSE && size(add(s.at, p.at, -1)) < size(up) + 1e4)?.side;
          return [{ of: name, name: "side", ...(side !== undefined && { side }) }];
        }),
      };
    });
  }

  private rod(name: string, at: Point, along: Point, r: number, h: number): Tagged {
    const { k } = this,
      face = k.makeFace(k.makeWire([k.makeCircleEdge(vec(at), vec(along), r)])),
      shape = k.extrude(face, ...(times(along, h) as [number, number, number]));
    return { shape, tags: this.ends(shape, name, at, add(at, along, h)) };
  }
  /** Names a round thing's faces by the ends that they're at. */
  private ends(shape: Shape, name: string, start: Point, end: Point): Tag[][] {
    return this.k.getSubShapes(shape, "face").map((f) => {
      const p = this.flat(f);
      return [{ of: name, name: p && size(add(p.at, start, -1)) < 0.01 ? "start" : p && size(add(p.at, end, -1)) < 0.01 ? "end" : "side" }];
    });
  }

  /** A bend at a sheet's edge, and the flat beyond it. */
  private flange(name: string, s: Extract<Solid, { is: "flange" }>, line: number): { tools: Tagged[]; axes: Made["axes"] } {
    // The edge as it was made, less what's been cut off since: next to another flange, the two ends are flush, and look like one face
    const { k } = this,
      made = this.made.get(s.on.of)?.tools.flatMap((t) => {
        const all = k.getSubShapes(t.shape, "face");
        return this.pick(t, s.on).map((i) => all[i]);
      }),
      left = (made ?? []).flatMap((f) => k.getSubShapes(k.common(f, this.solid!.shape), "face"));
    if (!left.some((f) => this.flat(f))) throw new Fault(line, `${s.on.of} has no flat ${s.on.name} to turn up.`);
    return { tools: left.flatMap((f) => (this.flat(f) ? this.turned(name, s, f, line) : [])), axes: [] };
  }
  private turned(name: string, s: Extract<Solid, { is: "flange" }>, face: Shape, line: number): Tagged[] {
    const { k } = this,
      flat = this.flat(face)!;
    const { n } = flat,
      up = unit(add(s.toward, n, -dot(s.toward, n))),
      hs = k.getSubShapes(face, "vertex").map((v) => dot(point(k.vertexPosition(v)), up)),
      [low, high] = [Math.min(...hs), Math.max(...hs)],
      thick = high - low,
      turn = (s.turn * Math.PI) / 180,
      beyond = s.long - (s.bend + thick) * Math.tan(turn / 2);
    if (size(cross(s.toward, n)) < 1e-6)
      throw new Fault(line, "It has to turn away from the way that this face looks: toward the sheet's own thickness.");
    if (Math.abs(k.getSurfaceArea(face) / thick) < 2 * thick)
      throw new Fault(
        line,
        `That face is ${+thick.toFixed(1)} mm thick that way, so it isn't a sheet's narrow edge. Turn it the other way, or pick another face.`,
      );
    if (beyond < 0.01)
      throw new Fault(
        line,
        `This flange is all bend. With a ${+s.bend.toFixed(2)} mm bend in ${+thick.toFixed(2)} mm sheet, it has to be longer than ${+(s.long - beyond).toFixed(2)} mm.`,
      );
    const about = add(flat.at, up, high + s.bend - dot(flat.at, up)),
      axis = { point: vec(about), direction: vec(cross(n, up)) },
      bent = k.revolve(face, axis, turn),
      out = add(times(n, Math.cos(turn)), up, Math.sin(turn)),
      wall = k.extrude(k.rotate(face, axis, turn), ...(times(out, beyond) as [number, number, number])),
      tip = (f: Shape) => {
        const p = this.flat(f);
        return !!p && dot(p.n, out) > 0.99999;
      },
      tagged = (shape: Shape, ends: boolean): Tagged => ({
        shape,
        tags: k.getSubShapes(shape, "face").map((f) => [{ of: name, name: ends && tip(f) ? "end" : "side" }]),
      });
    return [tagged(bent, false), tagged(wall, true)];
  }

  private tube(name: string, s: Extract<Solid, { is: "tube" }>): { tools: Tagged[]; axes: Made["axes"] } {
    const { k } = this,
      { path } = s;
    if (!Array.isArray(path)) {
      const spine = k.makeHelixWire(vec([0, 0, 0]), vec([0, 0, 1]), path.pitch, path.pitch * path.turns, path.r),
        start = [path.r, 0, 0],
        along = unit([0, 2 * Math.PI * path.r, path.pitch]);
      const shape = k.sweepPipeShell(k.makeWire([k.makeCircleEdge(vec(start), vec(along), s.r)]), spine, true, false);
      return { tools: [{ shape, tags: k.getSubShapes(shape, "face").map(() => [{ of: name, name: "side" }]) }], axes: [] };
    }
    const first = path[0],
      along = unit(add(path[1], first, -1)),
      last = path.at(-1)!;
    if (path.length === 2) {
      const outside = this.rod(name, first, along, s.r, size(add(last, first, -1)));
      const tools = s.inner > 0 ? [this.join(1, outside, [this.rod(name, first, along, s.inner, size(add(last, first, -1)))])] : [outside];
      return { tools, axes: [{ at: first, along }] };
    }
    const spine = runs(path, s.bend).map(({ from, to, via }) =>
      via ? k.makeArcEdge(vec(from), vec(via), vec(to)) : k.makeLineEdge(vec(from), vec(to)),
    );
    const sweep = (r: number): Tagged => {
      const shape = k.sweep(k.makeWire([k.makeCircleEdge(vec(first), vec(along), r)]), k.makeWire(spine), s.bend ? 0 : 1);
      return { shape, tags: this.ends(shape, name, first, last) };
    };
    return { tools: [s.inner > 0 ? this.join(1, sweep(s.r), [sweep(s.inner)]) : sweep(s.r)], axes: [] };
  }

  private solidOf(name: string, s: Solid, line: number): { tools: Tagged[]; axes: Made["axes"] } {
    const { k } = this;
    if (s.is === "tube") return this.tube(name, s);
    if (s.is === "flange") return this.flange(name, s, line);
    const b = this.where(s.sketch.on, line);
    if (s.is === "extrude") {
      const { area } = s.sketch;
      return {
        tools: this.extrude(name, s.sketch, s.from, s.to, line, s.into),
        axes: area.is === "circle" ? [{ at: lift(b, area.center), along: b.z }] : [],
      };
    }
    if (Math.abs(dot(s.about, b.z)) > 1e-6)
      throw new Fault(line, "A revolve turns about a line in its own plane. This axis sticks out of it.");
    const tools = this.sheet(s.sketch.area, b, 0).map((face) => {
      const shape = k.revolve(face, { point: vec(b.at), direction: vec(s.about) }, 2 * Math.PI);
      return { shape, tags: k.getSubShapes(shape, "face").map(() => [{ of: name, name: "side" }]) };
    });
    return { tools, axes: [{ at: b.at, along: s.about }] };
  }

  // ---------- Joining and cutting

  /** Follows each face into the result, so that it keeps its names. */
  private follow(inputs: Tagged[], r: { result: Shape; modifiedIndexed: number[] }): Tagged {
    const { k } = this,
      whole = r.result,
      tags: Tag[][] = Array.from({ length: k.subShapeCount(whole, "face") }, () => []);
    const give = (to: number, from: Tag[]) => {
      for (const t of from) if (!tags[to].some((o) => o.of === t.of && o.name === t.name && o.side === t.side)) tags[to].push(t);
    };
    inputs.forEach((x) => k.subShapesIndexed(whole, x.shape, "face").forEach((to, from) => to >= 0 && give(to, x.tags[from])));
    for (let i = 0, m = r.modifiedIndexed; i < m.length;) {
      const [input, face, count] = m.slice(i, i + 3);
      for (let j = 0; j < count; j++) if (m[i + 3 + 2 * j] === FACE) give(m[i + 4 + 2 * j], inputs[input].tags[face]);
      i += 3 + 2 * count;
    }
    const solids = k.getSubShapes(whole, "solid");
    if (solids.length !== 1 || k.getShapeType(whole) === "solid") return { shape: whole, tags };
    return { shape: solids[0], tags: k.subShapesIndexed(whole, solids[0], "face").map((i) => tags[i]) };
  }
  private marks = (x: Tagged[]) => ({
    inputFaceHashes: x.flatMap((t) => this.k.subShapeHashes(t.shape, "face", BOUND)),
    hashUpperBound: BOUND,
  });
  private join(op: 0 | 1 | 2, to: Tagged, tools: Tagged[]): Tagged {
    if (!tools.length) return to;
    const all = [to, ...tools],
      out = this.follow(
        all,
        this.k.booleanOp(
          op,
          [to.shape],
          tools.map((t) => t.shape),
          this.marks(all),
        ),
      );
    if (op) return out;
    return this.follow([out], this.k.unifySameDomainWithHistory(out.shape, this.marks([out]).inputFaceHashes, BOUND)); // flush faces become one
  }

  private apply(name: string, made: Made, line: number) {
    this.made.set(name, made);
    if (made.do === "add") return void this.waiting.push(...made.tools);
    const solid = this.solid;
    if (!solid) throw new Fault(line, `There's nothing to cut yet. Make something solid before ${name}.`);
    if (made.do === "keep")
      this.solid = this.join(2, solid, made.tools.length > 1 ? [this.join(0, made.tools[0], made.tools.slice(1))] : made.tools);
    else this.solid = this.join(1, solid, made.tools);
    if (!this.k.subShapeCount(this.solid!.shape, "face"))
      throw new Fault(
        line,
        name.endsWith("_fit")
          ? `Nothing is left of ${name.slice(0, -4)}: the pieces above it fill all of its room, and a tube counts as solid there. Put it above them, and they're cut to fit it instead.`
          : `Nothing is left after ${name}.`,
      );
  }
  /** The middles of the faces that a step has just left on the solid. */
  private left(name: string): Point[] {
    const { shape, tags } = this.solid!;
    return this.k
      .getSubShapes(shape, "face")
      .flatMap((f, i) => (tags[i].some((t) => t.of === name) ? [point(this.k.getSurfaceCenterOfMass(f))] : []));
  }
  /** Longer than the solid, whichever way it's crossed. */
  private far(from: Point) {
    const b = this.k.getBoundingBox(this.solid!.shape);
    return (
      Math.max(
        ...[b.xmin, b.xmax].flatMap((x) => [b.ymin, b.ymax].flatMap((y) => [b.zmin, b.zmax].map((z) => size(add([x, y, z], from, -1))))),
      ) + 10
    );
  }

  /** An end that's cut to fit can leave a stub on its neighbor's far side. That goes. */
  private stub(name: string, s: Extract<Step, { do: "fit" }>, line: number) {
    const { k } = this,
      { shape, tags } = this.solid!,
      lumps = k
        .getSubShapes(shape, "solid")
        .map((shape) => ({ shape, volume: k.getVolume(shape) }))
        .sort((a, b) => b.volume - a.volume);
    if (lumps.length < 2) return;
    if (lumps[1].volume > 0.2 * lumps[0].volume)
      throw new Fault(
        line,
        `${name.replace(/_fit$/, "")} is cut in two by ${s.to.map((t) => t.name).join(" or ")}. List it above that one, or make it two pieces.`,
      );
    this.solid = { shape: lumps[0].shape, tags: k.subShapesIndexed(shape, lumps[0].shape, "face").map((i) => tags[i]) };
  }

  private step(s: Step) {
    const { k } = this,
      { name, line } = s;
    if (s.do !== "add" && !this.solid) throw new Fault(line, `There's nothing to cut yet. Make something solid before ${name}.`);
    if (s.do === "add" || s.do === "cut" || s.do === "keep") {
      this.apply(name, { do: s.do, ...this.solidOf(name, s.solid, line) }, line);
      if (s.do === "cut" && !this.left(name).length) throw new Fault(line, `${name} cuts nothing: it misses the part.`);
      return;
    }
    if (s.do === "through") {
      const b = this.where(s.sketch.on, line),
        far = this.far(b.at),
        { area } = s.sketch;
      return this.apply(
        name,
        {
          do: s.keep ? "keep" : "cut",
          tools: this.extrude(name, s.sketch, -far, far, line),
          axes: area.is === "circle" ? [{ at: lift(b, area.center), along: b.z }] : [],
        },
        line,
      );
    }
    if (s.do === "trim") {
      const b = this.where(s.at, line),
        far = this.far(b.at),
        up = s.side === "above" ? 1 : -1,
        square: Area = {
          is: "loop",
          pieces: [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].map((p) => ({ to: times(p, far) })),
        };
      const tools = this.extrude(name, { is: "sketch", area: square, on: { is: "frame", at: b.at, x: b.x, z: b.z } }, 0, up * far, line);
      return this.apply(name, { do: "cut", tools, axes: [] }, line);
    }
    if (s.do === "hole") {
      const b = this.where(s.on, line),
        out = s.on.is === "face" ? 0.01 : 0;
      const spots = s.at.map((p) => onto(b, p)),
        down = times(b.z, -1);
      const tools = spots.flatMap((at) => {
        const deep = s.depth ?? this.far(at),
          up = s.on.is === "face" ? 0 : s.depth ? 0 : deep,
          rod = (r: number, h: number, extra = 0) => this.rod(name, add(at, b.z, extra), down, r, h + extra);
        const sink =
          s.countersink &&
          k.revolve(
            this.sheet(
              {
                is: "loop",
                pieces: [
                  [0, 0],
                  [s.countersink[0] / 2, 0],
                  [0, -s.countersink[0] / 2 / Math.tan((s.countersink[1] * Math.PI) / 360)],
                ].map((p) => ({ to: p })),
              },
              { at, x: b.x, y: b.z, z: cross(b.x, b.z) },
              0,
            )[0],
            { point: vec(at), direction: vec(b.z) },
            2 * Math.PI,
          );
        return [
          rod(s.d / 2, deep, up || out),
          ...(s.counterbore ? [rod(s.counterbore[0] / 2, s.counterbore[1], up || out)] : []),
          ...(sink ? [{ shape: sink, tags: k.getSubShapes(sink, "face").map(() => [{ of: name, name: "side" }]) }] : []),
        ];
      });
      this.apply(name, { do: "cut", tools, axes: spots.map((at) => ({ at, along: b.z })) }, line);
      // One that's off the part changes nothing, so nobody would notice
      const walls = this.left(name),
        wide = Math.max(s.d, s.counterbore?.[0] ?? 0, s.countersink?.[0] ?? 0);
      const lost = spots.findIndex((at) => !walls.some((c) => size(cross(add(c, at, -1), b.z)) < 0.51 * wide));
      if (lost >= 0)
        throw new Fault(
          line,
          `${spots.length > 1 ? `${name}[${lost}]` : name} misses the part, at [${spots[lost].map((v) => +(v / drawn(this.units)[1]).toPrecision(4)).join(", ")}] ${this.units}. ${this.spans(s.on, b)}`,
        );
      return;
    }
    if (s.do === "fit" || s.do === "clear") {
      const tools = (s.do === "fit" ? s.to : [s]).flatMap((t) => {
        const { tools } = this.solidOf(name, t.solid, line);
        if (t.across) return tools.map((x) => ({ ...x, shape: k.mirror(x.shape, vec([0, 0, 0]), vec(t.across!)) }));
        const [x, y, z] = t.by ?? [];
        return t.by ? tools.map((o) => ({ ...o, shape: k.transform(o.shape, [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z]) })) : tools;
      });
      this.apply(name, { do: "cut", tools, axes: [] }, line);
      return s.do === "fit" ? this.stub(name, s, line) : undefined;
    }
    if (s.do === "repeat")
      throw new Fault(
        line,
        "In a part, repeat() is for a flat shape: repeat(circle(d: 5), at: ...). A whole piece is repeated in a weldment.",
      );
    if (s.do === "copy") {
      const from = this.made.get(s.of);
      if (!from) throw new Fault(line, `Only something solid or a cut can be copied, and ${s.of} is neither.`);
      const n = unit(s.across),
        over = (p: Point) => add(p, n, -2 * dot(p, n));
      const tools = from.tools.map((t) => {
        const shape = k.mirror(t.shape, vec([0, 0, 0]), vec(n)),
          middles = t.tags.map((tags, i) => ({ tags, at: over(point(k.getSurfaceCenterOfMass(k.getSubShapes(t.shape, "face")[i]))) }));
        return {
          shape,
          tags: k.getSubShapes(shape, "face").map((f) => {
            const at = point(k.getSurfaceCenterOfMass(f));
            return middles.sort((p, q) => size(add(p.at, at, -1)) - size(add(q.at, at, -1)))[0].tags.map((x) => ({ ...x, of: name }));
          }),
        };
      });
      return this.apply(name, { ...from, tools, axes: from.axes.map((a) => ({ at: over(a.at), along: over(a.along) })) }, line);
    }
    if (s.do !== "fillet" && s.do !== "chamfer") return;
    const edges = [...new Set(s.edges.flatMap((e) => this.edges(e, line)))],
      solid = this.solid!;
    const { inputFaceHashes } = this.marks([solid]),
      r =
        s.do === "fillet"
          ? k.filletWithHistory(solid.shape, edges, s.r, inputFaceHashes, BOUND)
          : k.chamferWithHistory(solid.shape, edges, s.r, inputFaceHashes, BOUND);
    this.solid = this.follow([solid], r);
    this.solid.tags.forEach((t) => t.length || t.push({ of: name, name: "side" }));
    this.made.set(name, { do: "cut", tools: [], axes: [] });
  }
}

const mixed = (a: Area): a is Mixed => a.is === "join" || a.is === "cut" || a.is === "both";

const hint = (s: Step) =>
  s.do === "fillet" || s.do === "chamfer"
    ? "Often the edge has no room for it: try a smaller one, or fewer edges."
    : "Check that its outline doesn't cross itself.";

/** The straight sides of a plain outline. Side 0 runs from its first corner to its second. */
function straight(area: Area): { side: number; middle: Point }[] {
  if (mixed(area)) return straight(area.a);
  if (area.is === "circle") return [];
  const sides = area.pieces.flatMap((g, i) => (g.via ? [] : [{ to: g.to, middle: times(add(area.pieces.at(i - 1)!.to, g.to), 0.5) }]));
  return sides.map((s, i) => ({ side: (i + sides.length - 1) % sides.length, middle: s.middle }));
}
