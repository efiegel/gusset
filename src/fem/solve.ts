// Runs solver/solver.wasm (Rust) on a structural model.
import { readFileSync } from "node:fs";
import { direct, type Direct } from "../solid/direct.ts";
import type { Point } from "../language/shapes.ts";
import type { Sprung } from "./joints.ts";
import type { OnNode } from "./loads.ts";
import { cross, dot, length, sub, unit } from "./measure.ts";
import type { BeamPiece, PlatePiece } from "./pieces.ts";

/** One node's movement: 0 to 2 along x, y and z, and 3 to 5 about them. */
export type Free = { node: number; way: number };
export type StructureBeam = Pick<BeamPiece, "ends" | "E" | "G" | "A" | "Iy" | "Iz" | "J" | "Ay" | "Az" | "y"> & { e?: Point };
/** What the solver takes, in N, mm, MPa and tonnes. `held` are the movements that can't happen. */
export type Structure = {
  nodes: Point[];
  beams?: StructureBeam[];
  joints?: Sprung[];
  plates?: Omit<PlatePiece, "part">[];
  held: [node: number, way: number][];
  loads: OnNode[];
};
/** How a structure stands under its loads. For each beam, the forces and moments at its two ends in its own axes. */
export type Stands = {
  moved: number[][];
  react: number[][];
  beams: number[][];
  joints: number[][];
  plates: number[][];
  unknowns: number;
  /** How it moves under other loads: 6 numbers for each node, in one flat list. Quick, as the hard part is done. */
  again(f: Float64Array): Float64Array;
  /** The forces inside the beams for the movements that `again` gave last. */
  inside(): number[][];
  loose?: undefined;
};
type Loose = { loose: Free };
/** What the Rust code has. Each takes where the structure begins in its memory. */
type Solver = {
  memory: WebAssembly.Memory;
  plan(at: number): number;
  solve(at: number): number;
  again(at: number): void;
  finish(at: number): void;
  stiffness(at: number, one: number, to: number): void;
};
type Numbers = Float64Array | Uint32Array;
/** A list in that memory. */
type Listed<T> = {
  Kind: { new (at: ArrayBufferLike, from: number, count: number): T; BYTES_PER_ELEMENT: number };
  count: number;
  from: number;
};
type Split = { model: Structure; key?: string; under: (loads: OnNode[]) => Stands };

/** A beam's shear centre along its own y and z. Most sections' is at their middle, near enough. */
export function off({ e, y, A }: { e?: Point; y: Point; A: number }, x: Point): Point {
  if (!e || length(e) < 0.02 * Math.sqrt(A)) return [0, 0];
  return [dot(e, unit(y)), dot(e, unit(cross(x, y)))];
}

const code = new WebAssembly.Module(readFileSync(new URL("../../solver/solver.wasm", import.meta.url)));

/** Structures that were split lately. Cases differ mostly in their loads, and the hard part is the same for all of them. */
const split: Split[] = [];
/** How a structure was cut in pieces, by its nodes: the same again wherever the same things are joined. */
const cuts = new WeakMap<Point[], { near: Uint32Array; cut: Direct["cut"] }>();
const beamRow = (b: StructureBeam, nodes: Point[]) => {
  const x = sub(nodes[b.ends[1]], nodes[b.ends[0]]),
    [ey, ez] = off(b, x);
  return [b.E, b.G, b.A, b.Iy, b.Iz, b.J, b.Ay, b.Az, ...b.y, ey, ez];
};
const plateRow = (p: Omit<PlatePiece, "part">) => [p.t, p.E1, p.E2, p.nu, p.G12, p.G13, p.G23, ...p.along];
/** All that a structure is, but for its loads. */
const text = ({ nodes, beams = [], joints = [], plates = [], held }: Structure) =>
  JSON.stringify([
    nodes,
    beams.map((b) => [b.ends, beamRow(b, nodes)]),
    joints.map((j) => [j.ends, j.at, j.axes, j.k]),
    plates.map((p) => [p.corners, plateRow(p)]),
    held,
  ]);
const alike = (a: Structure, b: Structure) =>
  a.nodes === b.nodes &&
  a.beams === b.beams &&
  a.plates === b.plates &&
  a.held.length === b.held.length &&
  a.held.every(([i, d], k) => i === b.held[k][0] && d === b.held[k][1]) &&
  a.joints?.length === b.joints?.length &&
  (a.joints ?? []).every((j, i) => {
    const o = b.joints![i];
    return j === o || (j.ends === o.ends && j.at === o.at && j.axes === o.axes && j.k.every((v, d) => v === o.k[d]));
  });

export function solve(model: Structure): Stands | Loose {
  let key: string | undefined;
  const found = split.find((o) => alike(o.model, model)) ?? split.find((o) => (o.key ??= text(o.model)) === (key ??= text(model)));
  if (found) {
    split.splice(split.indexOf(found), 1);
    split.unshift(found);
    return found.under(model.loads);
  }
  const made = structure(model);
  if ("loose" in made) return made;
  split.unshift({ model, key, under: made.under });
  split.length = Math.min(split.length, 6);
  return made.first;
}
function structure(model: Structure): Loose | { first: Stands; under: Split["under"] } {
  const { nodes, beams = [], joints = [], plates = [], held, loads } = model;
  const {
    memory,
    plan,
    solve: run,
    again,
    finish,
    stiffness,
  } = new WebAssembly.Instance(code, { env: { sqrt: Math.sqrt } }).exports as unknown as Solver;
  const n = nodes.length,
    all = beams.length + joints.length + plates.length;
  // Lay everything out after the solver's own memory: 8 bytes for each number and 4 for each whole number.
  let end = memory.buffer.byteLength;
  const list = <T extends Numbers>(Kind: Listed<T>["Kind"], count: number): Listed<T> => {
    const from = end;
    end += Math.ceil((count * Kind.BYTES_PER_ELEMENT) / 8) * 8;
    return { Kind, count, from };
  };
  const F = Float64Array,
    U = Uint32Array;
  const at = {
    xyz: list(F, n * 3),
    beamEnds: list(U, beams.length * 2),
    beam: list(F, beams.length * 13),
    jointEnds: list(U, joints.length * 2),
    joint: list(F, joints.length * 18),
    corners: list(U, plates.length * 4),
    plate: list(F, plates.length * 10),
    held: list(U, n * 6),
    load: list(F, n * 6),
    order: list(U, n),
    first: list(U, n * 6 + 1),
    work: list(U, n * 3 + 2 + all * 24),
    matrix: { Kind: F, count: 0, from: 0 },
    moved: list(F, n * 6),
    react: list(F, n * 6),
    beamOut: list(F, beams.length * 12),
    jointOut: list(F, joints.length * 6),
    plateOut: list(F, plates.length * 8),
  };
  const head = list(U, 4 + Object.keys(at).length);
  at.matrix.from = end;
  const room = (bytes: number) => {
    const more = Math.ceil((bytes - memory.buffer.byteLength) / 65536);
    if (more > 0) memory.grow(more);
  };
  const see = <T extends Numbers>({ Kind, from, count }: Listed<T>): T => new Kind(memory.buffer, from, count);
  room(end);
  see(head).set([n, beams.length, joints.length, plates.length, ...Object.values(at).map((l) => l.from)]);
  const fill = (l: Listed<Numbers>, rows: number[][]) => {
    const a = see(l);
    let i = 0;
    for (const r of rows) for (const v of r) a[i++] = v;
  };
  fill(at.xyz, nodes);
  fill(
    at.beamEnds,
    beams.map((b) => b.ends),
  );
  fill(
    at.beam,
    beams.map((b) => beamRow(b, nodes)),
  );
  fill(
    at.jointEnds,
    joints.map((j) => j.ends),
  );
  fill(
    at.joint,
    joints.map((j) => [...j.at, ...j.axes.flat(), ...j.k]),
  );
  fill(
    at.corners,
    plates.map((p) => p.corners),
  );
  fill(at.plate, plates.map(plateRow));
  for (const [i, d] of held) see(at.held)[i * 6 + d] = 1;
  const put = (loads: OnNode[]) => {
    const a = see(at.load).fill(0);
    for (const [i, f] of loads) for (let d = 0; d < 6; d++) a[i * 6 + d] += f[d];
  };
  put(loads);
  // A large one is cut in pieces, which is far quicker. If something in it is loose, the plain way says what.
  const cut = n > 400 && pieces();
  const go = () => (cut ? see(at.moved).set(cut.solve(see(at.load))) : again(head.from));
  if (cut) {
    go();
    finish(head.from);
  } else {
    const loose = plainly();
    if (loose) return { loose: { node: Math.floor((loose - 1) / 6), way: (loose - 1) % 6 } };
  }
  /** Each node goes in as two halves, of three movements each, as the solver for solids has it. */
  function pieces() {
    const xyz = new F(n * 6),
      near = new U(all * 8);
    nodes.forEach((p, i) => (xyz.set(p, i * 6), xyz.set(p, i * 6 + 3)));
    [...beams, ...joints].forEach(({ ends: [i, j] }, e) =>
      near.set(
        [i, j, i, j].flatMap((v) => [v * 2, v * 2 + 1]),
        e * 8,
      ),
    );
    plates.forEach((p, e) =>
      near.set(
        p.corners.flatMap((v) => [v * 2, v * 2 + 1]),
        (beams.length + joints.length + e) * 8,
      ),
    );
    const one = list(F, 576);
    room(end);
    const had = cuts.get(nodes),
      again = had?.near.length === near.length && had.near.every((v, i) => v === near[i]),
      stiff = (t: number) => (stiffness(head.from, t / 8, one.from), see(one)),
      made = direct(xyz, near, 8, stiff, Uint8Array.from(see(at.held)), again ? had.cut : undefined);
    cuts.set(nodes, { near, cut: made.cut });
    return made.firm > 1e-10 && made;
  }
  function plainly() {
    const count = plan(head.from);
    if (end + count * 8 > 3.9e9)
      throw Error(`This model needs ${((count * 8) / 1e9).toFixed(1)} GB to solve, and this solver can use about 4. Use larger plates.`);
    room(end + count * 8);
    return run(head.from);
  }
  const rows = (l: Listed<Float64Array>, w: number): number[][] => {
    const a = see(l);
    return Array.from({ length: l.count / w }, (_, i) => Array.from(a.subarray(i * w, i * w + w)));
  };
  const answer = (): Stands => ({
    moved: rows(at.moved, 6),
    react: rows(at.react, 6),
    beams: rows(at.beamOut, 12),
    joints: rows(at.jointOut, 6),
    plates: rows(at.plateOut, 8),
    unknowns: n * 6 - held.length,
    again(f) {
      see(at.load).set(f);
      go();
      return Float64Array.from(see(at.moved));
    },
    inside() {
      finish(head.from);
      return rows(at.beamOut, 12);
    },
  });
  return {
    first: answer(),
    /** The same structure under other loads. */
    under(loads) {
      put(loads);
      go();
      finish(head.from);
      return answer();
    },
  };
}
