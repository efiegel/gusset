// What comes out of the solver, and the shortest way to solve a mesh that's already made.
import { Growing } from "./grow.ts";
import { Levels, room } from "./levels.ts";
import type { Mesh } from "./shape.ts";

export type Answer = {
  /** x, y, z for each node, mm */ moves: Float64Array;
  /** xx yy zz xy yz zx for each node, MPa */ stress: Float64Array;
  /** how far apart its neighbors' stresses are, MPa */ doubt: Float64Array;
};

/** The one figure that's held against yield. */
export const mises = (s: ArrayLike<number>, i = 0) =>
  Math.sqrt(
    ((s[i] - s[i + 1]) ** 2 + (s[i + 1] - s[i + 2]) ** 2 + (s[i + 2] - s[i]) ** 2) / 2 +
      3 * (s[i + 3] ** 2 + s[i + 4] ** 2 + s[i + 5] ** 2),
  );

/** Makes one mesh ready, as it is: any number of loads can then be solved, each in a moment. `held` marks directions that can't move. */
export function prepare(m: Mesh, E: number, nu: number, held: Uint8Array) {
  const q = room(m.xyz.length / 3, m.tets.length / 10);
  q.held.set(held);
  const levels = new Levels(q, new Growing(m, [], q), E, nu);
  return { loose: levels.loose, solve: (forces: Float64Array): Answer => levels.answer(levels.solve(forces)) };
}
