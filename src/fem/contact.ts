// Joints that push but can't pull: a top that rests on a rail, a foot on the floor. Finds which ones touch.
//
// A joint with `oneway: true` has its first axis pointing from its second part to its first. It holds while the second
// pushes the first along that axis. Once it would have to pull, it opens, and its other stiffnesses go with it.
import { solve, type Free, type Stands, type Structure } from "./solve.ts";
import type { Sprung } from "./joints.ts";
import { cross } from "./measure.ts";

/** How it stands once it's known what touches, or why that can't be said. */
export type Settled =
  | (Stands & { open: Set<number>; tips?: undefined; unsettled?: undefined })
  | { loose: Free; open: Set<number>; tips?: undefined; unsettled?: undefined }
  | { tips: Free; open: Set<number>; loose?: undefined; unsettled?: undefined }
  | { unsettled: number[]; open: Set<number>; loose?: undefined; tips?: undefined };

/**
 * Like `solve`, and also gives `open`, the numbers of the joints that lifted. `tips` means that nothing was left to hold it. `hint` is which ones were open in a model
 * much like this one, such as the same with a larger load. It saves looking for them again, and is checked like any other guess.
 */
export function settle(model: Structure & { joints: Sprung[] }, hint = new Set<number>()): Settled {
  const one = model.joints.flatMap((j, i) => (j.oneway && j.k[0] > 0 ? [i] : []));
  // While searching, an open joint keeps a trace of stiffness, so that a wrong guess can't leave the design in midair.
  const go = (open: Set<number>, trace: number) =>
    solve({ ...model, joints: model.joints.map((j, i) => (open.has(i) ? { ...j, k: j.k.map((v) => v * trace) } : j)) });
  let open = new Set(one.filter((i) => hint.has(i))),
    first = go(open, 0),
    sure = true; // solved with nothing left of the open ones
  if (open.size && first.loose) first = go((open = new Set()), 0);
  if (!one.length || first.loose) return { ...first, open: new Set<number>() };
  let r = first;
  const total = Math.max(
      1e-6,
      model.loads.reduce((s, [, f]) => s + Math.hypot(f[0], f[1], f[2]), 0),
    ),
    slip = total * 1e-6;
  const rise = (r: Stands, i: number) => {
    // how far the second part has moved into the first
    const { ends, at, axes } = model.joints[i],
      move = ends.map((n) => {
        const u = r.moved[n],
          turn = cross(
            u.slice(3),
            at.map((v, d) => v - model.nodes[n][d]),
          );
        return [0, 1, 2].map((d) => u[d] + turn[d]);
      });
    return axes[0].reduce((s, a, d) => s + a * (move[1][d] - move[0][d]), 0);
  };
  let careful = false,
    done = false;
  const seen = new Set([""]),
    changed = new Map(one.map((i) => [i, 0]));
  for (let n = 0; n < 40 + one.length * 3 && !done; n++) {
    const wrong = one
      .map((i): [number, number] => [i, open.has(i) ? rise(r, i) * model.joints[i].k[0] : -r.joints[i][0]])
      .filter(([, v]) => v > slip)
      .sort((a, b) => b[1] - a[1]);
    if (!wrong.length) {
      done = true;
      break;
    }
    const next = new Set(open);
    for (const [i] of careful ? wrong.slice(0, 1) : wrong) {
      next.has(i) ? next.delete(i) : next.add(i);
      changed.set(i, changed.get(i)! + 1);
    }
    const key = [...next].sort((a, b) => a - b).join();
    if (seen.has(key)) careful = true;
    seen.add(key); // going round in circles: change one at a time
    open = next;
    const got = go(open, 1e-7);
    if (got.loose) return { tips: got.loose, open };
    r = got;
    sure = !open.size;
  }
  if (!done) return { unsettled: one.filter((i) => changed.get(i)! > 2).slice(0, 4), open };
  if (open.size && !sure) {
    const got = go(open, 0);
    if (got.loose) return { tips: got.loose, open };
    r = got;
    // Rounding can leave something loose with a trace of stiffness. Then it "moves" farther than the design is big.
    const size = Math.hypot(...[0, 1, 2].map((d) => Math.max(...model.nodes.map((p) => p[d])) - Math.min(...model.nodes.map((p) => p[d])))),
      far = r.moved.map((u) => Math.hypot(u[0], u[1], u[2])),
      node = far.reduce((b, v, i) => (v > far[b] ? i : b), 0);
    if (far[node] > size) {
      const u = r.moved[node].slice(0, 3).map(Math.abs);
      return { tips: { node, way: u.indexOf(Math.max(...u)) }, open };
    }
  }
  return { ...r, open };
}
