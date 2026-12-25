// What the peak leans on. A mesh can be fine around the peak and still too rough elsewhere, so that the wrong share of the load gets there.
//
// It's found with a second solve, of the same part pushed just at the peak (Becker and Rannacher, 2001). By the reciprocal theorem, that shows how much a small
// push anywhere would change the stress at the peak. Where that's a lot, and the stress still jumps from tet to tet (Zienkiewicz and Zhu, 1987), the mesh matters.
import type { Growing } from "./grow.ts";
import type { Levels, Room } from "./levels.ts";
import { mises, type Answer } from "./solve.ts";

/** This much away from the peak, as shares of it added up, is too much. The errors partly cancel: on parts where it could be seen, about a tenth of it was real. */
export const LEAN = 0.3;

/** How much the tets away from the peak could change it, all added up, and the ones to make finer: those that hold half of it. `size` is that of the tets there. */
export function lean(levels: Levels, room: Room, g: Growing, node: number, a: Answer, size: number): { share: number; worst: number[] } {
  const { xyz, tets, wrong } = room,
    top = mises(a.stress, node * 6),
    mine = wrong.slice(0, g.slots);
  levels.answer(levels.solve(levels.probe(node, a.stress), undefined, 1e-2));
  const each = new Float64Array(g.slots),
    [x, y, z] = xyz.subarray(node * 3, node * 3 + 3);
  let near = 0,
    share = 0;
  for (const t of g.live) {
    const n = tets[t * 10] * 3,
      v = (each[t] = (2 * Math.sqrt(mine[t] * wrong[t])) / top);
    if (Math.hypot(xyz[n] - x, xyz[n + 1] - y, xyz[n + 2] - z) < 3 * size) near += v;
    else share += v;
  }
  const worst: number[] = [];
  if (share > LEAN) {
    let left = (near + share) / 2;
    for (const t of g.live.slice().sort((p, q) => each[q] - each[p])) {
      if (left < 0) break;
      left -= each[t];
      worst.push(t);
    }
  }
  return { share, worst };
}
