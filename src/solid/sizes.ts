// How fine the mesh should be, and where.
import type { Growing } from "./grow.ts";
import type { Sizes } from "./mesh.ts";
import type { Mesh } from "./shape.ts";

/** A place that needs tets of this size. */
export type Spot = { at: number[]; size: number };
/** A node that might be the peak: how high it could be, as a share of the peak, and the size that it should get. */
export type Risk = { node: number; risk: number; size: number };

const GRADE = 0.35; // away from a spot, a fresh mesh's tets may grow by this much per mm
const SLACK = 1.3; // tets this much too large are left alone, since a cut makes them a good deal smaller

/** The size of the tets around each node: the average length of their sides. */
export function nodeSizes({ xyz, tets }: Mesh): Float64Array {
  const sum = new Float64Array(xyz.length / 3),
    count = new Float64Array(sum.length);
  for (let t = 0; t < tets.length; t += 10) {
    let l = 0;
    for (let a = 0; a < 4; a++)
      for (let b = 0; b < a; b++) {
        const p = tets[t + a] * 3,
          q = tets[t + b] * 3;
        l += Math.sqrt((xyz[p] - xyz[q]) ** 2 + (xyz[p + 1] - xyz[q + 1]) ** 2 + (xyz[p + 2] - xyz[q + 2]) ** 2) / 6;
      }
    for (let k = 0; k < 10; k++) {
      sum[tets[t + k]] += l;
      count[tets[t + k]]++;
    }
  }
  return sum.map((v, i) => (count[i] ? v / count[i] : 0));
}

/** The sizes that a growing mesh is asked for, node by node. */
export class Goals {
  #g: Growing;
  #size: Float64Array;

  constructor(g: Growing) {
    this.#g = g;
    this.#size = new Float64Array(g.xyz.length / 3).fill(Infinity);
  }

  /** Asks for a size around one node. */
  ask(node: number, size: number) {
    this.#size[node] = Math.min(this.#size[node], size);
  }

  /** Whether a tet should be cut. */
  wants = (t: number): boolean => {
    let low = Infinity;
    for (let o = t * 10, e = o + 10; o < e; o++) low = Math.min(low, this.#size[this.#g.tets[o]]);
    return low < Infinity && this.#g.size(t) > SLACK * low;
  };

  /** Gives a new node the size of the largest that it was born of. So between two that need to be fine, it's fine too. */
  inherit = (n: number) => {
    const { born } = this.#g,
      b = n * 6,
      s = this.#size;
    s[n] = born[b] === 1 ? Math.max(s[born[b + 1]], s[born[b + 3]]) : Math.max(s[born[b + 3]], s[born[b + 4]], s[born[b + 5]]);
  };

  /** Asks for what each risk needs, the riskiest first, for as long as the mesh should stay under `limit` tets. */
  plan(risks: Risk[], limit: number) {
    const { nodes, slots, live, tets } = this.#g,
      first = new Int32Array(nodes + 1),
      size = new Float64Array(slots),
      pieces = new Float64Array(slots).fill(1);
    for (const t of live) {
      size[t] = this.#g.size(t);
      for (let k = 0; k < 10; k++) first[tets[t * 10 + k] + 1]++;
    }
    for (let n = 0; n < nodes; n++) first[n + 1] += first[n];
    const around = new Int32Array(live.length * 10),
      next = first.slice();
    for (const t of live) for (let k = 0; k < 10; k++) around[next[tets[t * 10 + k]]++] = t;
    let hope = live.length;
    for (const { node, size: want } of risks.sort((a, b) => b.risk - a.risk)) {
      if (hope > limit) break;
      if (want >= this.#size[node]) continue;
      this.#size[node] = want;
      for (let e = first[node]; e < first[node + 1]; e++) {
        const t = around[e],
          now = Math.max(pieces[t], Math.max(1, size[t] / want) ** 3);
        hope += now - pieces[t];
        pieces[t] = now;
      }
    }
  }
}

/** Sizes for a fresh mesh, as Gmsh takes them: about what they are now, but finer around each spot. For each tet, its corners' x, y and z, and then the size at each. */
export function fresh(m: Mesh, current: Float64Array, spots: Spot[]): Sizes {
  const { xyz, tets } = m,
    count = tets.length / 10,
    data = new Float64Array(count * 16),
    field = current.map((v) => v * 1.3); // Gmsh makes them a little smaller than it's asked to
  for (const { at, size } of spots)
    for (let n = 0, i = 0; n < field.length; n++, i += 3) {
      const s = size + GRADE * Math.max(0, Math.sqrt((xyz[i] - at[0]) ** 2 + (xyz[i + 1] - at[1]) ** 2 + (xyz[i + 2] - at[2]) ** 2) - size);
      if (s < field[n]) field[n] = s;
    }
  for (let t = 0; t < count; t++)
    for (let k = 0; k < 4; k++) {
      const n = tets[t * 10 + k];
      data[t * 16 + k] = xyz[n * 3];
      data[t * 16 + 4 + k] = xyz[n * 3 + 1];
      data[t * 16 + 8 + k] = xyz[n * 3 + 2];
      data[t * 16 + 12 + k] = field[n];
    }
  return { count, data };
}
