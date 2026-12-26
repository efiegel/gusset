// NAFEMS LE10: a quarter of a thick plate between two ellipses, pressed on top with 1 MPa. On a regular mesh, so that it tests the tets and the solver alone.
import type { FaceFacts } from "../src/geometry/solid.ts";
import { push } from "../src/solid/loads.ts";
import { MID, type Mesh } from "../src/solid/shape.ts";

/** The published answer: the stress along y at D, on top of the inside edge, in MPa. */
export const TARGET = -5.38;
/** `across` x `round` x `up` boxes of six tets each, with its supports and forces, and the node at D. */
export function thickPlate(across: number, round: number, up: number) {
  const xyz: number[] = [],
    names = new Map<string, number>(),
    tets: number[] = [],
    top: number[] = [];
  /** A node, by its place in the grid in half steps. */
  const node = (i: number, j: number, h: number) => {
    const key = `${i},${j},${h}`;
    if (!names.has(key)) {
      const r = i / 2 / across,
        a = ((j / 2 / round) * Math.PI) / 2;
      names.set(key, xyz.length / 3);
      xyz.push(Math.cos(a) * (2000 + 1250 * r), Math.sin(a) * (1000 + 1750 * r), (h / 2 / up) * 600);
    }
    return names.get(key)!;
  };
  const between = (p: number[], q: number[]) => node((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
  for (let i = 0; i < across; i++)
    for (let j = 0; j < round; j++)
      for (let h = 0; h < up; h++) {
        const c = (n: number) => [2 * (i + (n & 1)), 2 * (j + ((n >> 1) & 1)), 2 * (h + (n >> 2))];
        for (const four of [
          [0, 1, 3, 7],
          [0, 3, 2, 7],
          [0, 2, 6, 7],
          [0, 6, 4, 7],
          [0, 4, 5, 7],
          [0, 5, 1, 7],
        ]) {
          const P = four.map(c);
          tets.push(...P.map(([a, b, d]) => node(a, b, d)), ...MID.map(([a, b]) => between(P[a], P[b])));
        }
        if (h === up - 1)
          for (const three of [
            [4, 5, 7],
            [4, 7, 6],
          ]) {
            const P = three.map(c);
            top.push(...P.map(([a, b, d]) => node(a, b, d)), between(P[0], P[1]), between(P[1], P[2]), between(P[2], P[0]));
          }
      }
  const m: Mesh = { xyz: Float64Array.from(xyz), tets: Uint32Array.from(tets), skins: [Uint32Array.from(top)] },
    held = new Uint8Array(xyz.length),
    forces = new Float64Array(xyz.length);
  for (const [key, n] of names) {
    const [i, j, h] = key.split(",").map(Number);
    if (j === 0 || i === 2 * across) held[n * 3 + 1] = 1;
    if (j === 2 * round || i === 2 * across) held[n * 3] = 1;
    if (i === 2 * across && h === up) held[n * 3 + 2] = 1; // the line halfway up the outside
  }
  push(
    m,
    [{ kind: "plane" } as FaceFacts],
    { faces: [0], force: [0, 0, (-Math.PI / 4) * (3250 * 2750 - 2000 * 1000)], moment: [0, 0, 0] },
    forces,
  );
  return { m, held, forces, D: node(0, 0, 2 * up) };
}
