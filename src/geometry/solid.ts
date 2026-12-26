// What the rest of the project needs to know about one built part, as plain figures: it can be kept on disk, and read without the engine.
import type { Part } from "../language/part.ts";
import type { Frame } from "../language/evaluate.ts";
import type { Point } from "../language/shapes.ts";
import { dot } from "../language/shapes.ts";
import { Builder, type Tag } from "./build.ts";
import { flatten, type Flat } from "./flat.ts";
import { point, type Shape } from "./engine.ts";
import type { OcctKernel } from "occt-wasm";

/** `first` and `count` are its triangles. A flat face has a `normal`, a round one an `axis` through `origin` and a `radius`. */
export type FaceFacts = {
  first: number;
  count: number;
  kind: string;
  area: number;
  origin: Point;
  normal?: Point;
  axis?: Point;
  radius?: number;
  minorRadius?: number;
  from: Tag[];
};
/** A smooth edge joins two faces with no corner, so drawings leave it out. */
export type EdgeFacts = { points: Float32Array; kind: string; length: number; bend: "sharp" | "smooth"; radius?: number };
export type Mesh = {
  /** Its least x, y, z, and its most. */ box: number[];
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faces: FaceFacts[];
  edges: EdgeFacts[];
};
/** In the part's own axes, in mm. A part with only frames has no mesh. */
export type SolidFacts = {
  volume: number;
  center: Point;
  low: Point;
  high: Point;
  mesh?: Mesh;
  frames: Record<string, Frame[]>;
  valid: boolean;
  pieces: number;
  /** The piece to cut, if it's bent from sheet. */ flat?: Flat;
};

type Made = { facts: SolidFacts; brep?: Uint8Array };
export const facts = (k: OcctKernel, part: Part): Made =>
  factsOf(
    k,
    () => new Builder(k, part),
    (b) =>
      Object.fromEntries(Object.entries(part.frames).map(([name, f]) => [name, f.flatMap((o) => (o.is === "axis" ? b.axes(o) : [o]))])),
    part.steps.some((s) => s.do === "add" && s.solid.is === "flange"),
  );
/** Pieces of one weldment as a single solid, as if the welds went right through. `by` moves a piece from its own axes to the first one's. */
export const welded = (k: OcctKernel, pieces: { part: Part; by?: number[]; called: string }[]): Made =>
  factsOf(k, () => {
    const all = pieces.map((p) => ({ ...p, made: new Builder(k, p.part), own: p.part.steps.find((s) => s.do === "add")!.name })),
      [first, ...rest] = all,
      b = first.made.move(first.by, [first.own, first.called]);
    for (const p of rest) b.weld(p.made, p.by, [p.own, p.called]);
    return b;
  });

function factsOf(k: OcctKernel, make: () => Builder, framed: (b: Builder) => SolidFacts["frames"] = () => ({}), bent = false): Made {
  const mark = k.checkpoint(),
    b = make();
  try {
    const frames = framed(b);
    if (!b.solid) return { facts: { volume: 0, center: [0, 0, 0], low: [0, 0, 0], high: [0, 0, 0], frames, valid: true, pieces: 0 } };
    const { shape, tags } = b.solid,
      box = k.getBoundingBox(shape);
    const m = mesh(k, b, shape, tags),
      volume = k.getVolume(shape);
    return {
      facts: {
        volume,
        center: point(k.getCenterOfMass(shape)),
        low: [box.xmin, box.ymin, box.zmin],
        high: [box.xmax, box.ymax, box.zmax],
        mesh: m,
        frames,
        valid: sealed(m, volume),
        pieces: k.subShapeCount(shape, "solid"),
        ...(bent && { flat: flatten(k, shape) }),
      },
      brep: k.toBREPBinary(shape),
    };
  } finally {
    k.releaseSince(mark);
  }
}

/** A sound solid's triangles hold the volume that the engine says. The engine's own check takes much longer. */
function sealed({ positions: p, indices: t }: Mesh, volume: number) {
  let six = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3,
      b = t[i + 1] * 3,
      c = t[i + 2] * 3;
    six +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) +
      p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return volume > 0 && Math.abs(six / 6 / volume - 1) < 0.05;
}

function mesh(k: OcctKernel, b: Builder, shape: Shape, tags: Tag[][]): Mesh {
  const m = k.meshShape(shape, { linearDeflection: 0.1, angularDeflection: 0.15 }),
    shapes = k.getSubShapes(shape, "face"),
    groups = m.faceGroups!,
    which = m.faceGroupsIndexed!;
  const faces = Array.from(which, (i, g): FaceFacts => {
    const face = shapes[i],
      s = k.surfaceData(face),
      at = "location" in s ? point(s.location) : [0, 0, 0],
      own = {
        first: groups[g * 3] / 3,
        count: groups[g * 3 + 1] / 3,
        kind: s.kind,
        area: k.getSurfaceArea(face),
        origin: at,
        from: tags[i],
      };
    if (s.kind === "plane") return { ...own, normal: b.flat(face)!.n };
    if (s.kind === "cylinder" || s.kind === "sphere") return { ...own, axis: point(s.axis), radius: s.radius };
    if (s.kind === "cone") return { ...own, axis: point(s.axis), radius: s.refRadius };
    return s.kind === "torus" ? { ...own, axis: point(s.axis), radius: s.majorRadius, minorRadius: s.minorRadius } : own;
  });
  const w = k.wireframe(shape, { source: "triangulation" }),
    all = k.getSubShapes(shape, "edge"),
    { offsets, values } = k.ancestorsIndexed(shape, "edge", "face");
  const edges = Array.from(w.edgeGroupsIndexed, (i, g): EdgeFacts => {
    const [start, count] = w.edgeGroups.subarray(g * 3),
      edge = all[i],
      kind = k.curveType(edge),
      c = kind === "circle" ? k.curveData(edge) : undefined,
      [f, h] = values.subarray(offsets[i], offsets[i + 1]);
    return {
      points: w.points.slice(start, start + count),
      kind,
      length: k.curveLength(edge),
      bend: h === undefined || smooth(k, edge, shapes[f], shapes[h]) ? "smooth" : "sharp",
      ...(c?.kind === "circle" && { radius: c.radius }),
    };
  });
  const box = k.getBoundingBox(shape);
  return {
    box: [box.xmin, box.ymin, box.zmin, box.xmax, box.ymax, box.zmax],
    positions: m.positions,
    normals: m.normals,
    indices: m.indices,
    faces,
    edges,
  };
}

function smooth(k: OcctKernel, edge: Shape, f: Shape, g: Shape) {
  const { first, last } = k.curveParameters(edge),
    p = k.curvePointAtParam(edge, (first + last) / 2);
  const [m, n] = [f, g].map((face) => {
    const { u, v } = k.uvFromPoint(face, p)!;
    return point(k.surfaceNormal(face, u, v));
  });
  return dot(m, n) > 0.9998;
}
