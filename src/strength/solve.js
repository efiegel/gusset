// Runs program/fem/solver.wasm (Rust) on a stress model.
//
// model = {
//   nodes:  [[x, y, z], ...]                                                       mm
//   beams:  [{ ends: [i, j], E, G, A, Iy, Iz, J, Ay, Az, y: [x, y, z] }]           N, mm, MPa. Ay and Az are shear areas.
//   joints: [{ ends: [i, j], at: [x, y, z], axes: [[..], [..], [..]], k: [6] }]    N/mm and N mm/rad
//   plates: [{ corners: [i, j, k, l], t, E1, E2, nu, G12, G13, G23, along: [..] }]
//   held:   [[node, movement 0 to 5], ...]
//   loads:  [[node, [fx, fy, fz, mx, my, mz]], ...]                                N and N mm. Buckling also reads a fourth item: how far off the node it acts
// }
import { readFileSync } from "node:fs";

const code = new WebAssembly.Module(readFileSync(new URL("../../solver/solver.wasm", import.meta.url)));

export function solve(model) {
  const { nodes, beams = [], joints = [], plates = [], held, loads } = model;
  const { memory, plan, solve: run, again, finish } = new WebAssembly.Instance(code, { env: { sqrt: Math.sqrt } }).exports;
  const n = nodes.length,
    all = beams.length + joints.length + plates.length;
  // Lay everything out after the solver's own memory: 8 bytes for each number and 4 for each whole number.
  let end = memory.buffer.byteLength;
  const list = (Kind, count) => {
    const from = end;
    end += Math.ceil((count * Kind.BYTES_PER_ELEMENT) / 8) * 8;
    return { Kind, count, from };
  };
  const F = Float64Array,
    U = Uint32Array;
  const at = {
    xyz: list(F, n * 3),
    beamEnds: list(U, beams.length * 2),
    beam: list(F, beams.length * 11),
    jointEnds: list(U, joints.length * 2),
    joint: list(F, joints.length * 18),
    corners: list(U, plates.length * 4),
    plate: list(F, plates.length * 10),
    held: list(U, n * 6),
    load: list(F, n * 6),
    order: list(U, n),
    first: list(U, n * 6 + 1),
    work: list(U, n * 3 + 2 + all * 24),
    matrix: null,
    moved: list(F, n * 6),
    react: list(F, n * 6),
    beamOut: list(F, beams.length * 12),
    jointOut: list(F, joints.length * 6),
    plateOut: list(F, plates.length * 8),
  };
  const head = list(U, 4 + Object.keys(at).length);
  at.matrix = { Kind: F, count: 0, from: end };
  const room = (bytes) => {
    const more = Math.ceil((bytes - memory.buffer.byteLength) / 65536);
    if (more > 0) memory.grow(more);
  };
  const see = ({ Kind, from, count }) => new Kind(memory.buffer, from, count);
  room(end);
  see(head).set([n, beams.length, joints.length, plates.length, ...Object.values(at).map((l) => l.from)]);
  const fill = (l, rows) => {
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
    beams.map((b) => [b.E, b.G, b.A, b.Iy, b.Iz, b.J, b.Ay, b.Az, ...b.y]),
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
  fill(
    at.plate,
    plates.map((p) => [p.t, p.E1, p.E2, p.nu, p.G12, p.G13, p.G23, ...p.along]),
  );
  for (const [i, d] of held) see(at.held)[i * 6 + d] = 1;
  for (const [i, f] of loads)
    f.forEach((v, d) => {
      see(at.load)[i * 6 + d] += v;
    });
  const count = plan(head.from);
  if (end + count * 8 > 3.9e9)
    throw Error(`This model needs ${((count * 8) / 1e9).toFixed(1)} GB to solve, and this solver can use about 4. Use larger plates.`);
  room(end + count * 8);
  const loose = run(head.from);
  if (loose) return { loose: { node: Math.floor((loose - 1) / 6), way: (loose - 1) % 6 } };
  const rows = (l, w) => {
    const a = see(l);
    return Array.from({ length: l.count / w }, (_, i) => Array.from(a.subarray(i * w, i * w + w)));
  };
  return {
    moved: rows(at.moved, 6),
    react: rows(at.react, 6),
    beams: rows(at.beamOut, 12),
    joints: rows(at.jointOut, 6),
    plates: rows(at.plateOut, 8),
    unknowns: n * 6 - held.length,
    /** How it moves under other loads: 6 numbers for each node, in one flat list. Quick, as the hard part is done. */
    again(f) {
      see(at.load).set(f);
      again(head.from);
      return Float64Array.from(see(at.moved));
    },
    /** The forces inside the beams for the movements that `again` gave last. */
    inside() {
      finish(head.from);
      return rows(at.beamOut, 12);
    },
  };
}
