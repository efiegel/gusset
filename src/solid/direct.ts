// Solves a part's equations directly, so there's nothing to converge. The part is cut in half again and again. Each piece is worked out by itself, and
// passes on only what its neighbors need.
import { readFileSync } from "node:fs";

const code = new WebAssembly.Module(readFileSync(new URL("../../solver/solid.wasm", import.meta.url)));
type Kernel = {
  memory: WebAssembly.Memory;
  factor(at: number, n: number, own: number): number;
  shape(list: number, count: number, xyz: number, tets: number, slopes: number, out: number): void;
  apply(list: number, count: number, tets: number, shapes: number, lam: number, mu: number, x: number, y: number): void;
  place(a: number, m: number, to: number, n: number, K: number): void;
  gather(a: number, m: number, to: number, n: number, rest: number): void;
  pack(a: number, m: number, from: number, to: number, out: number): void;
  stiffness(tet: number, shapes: number, lam: number, mu: number, out: number): void;
  stresses(
    list: number,
    count: number,
    nodes: number,
    tets: number,
    shapes: number,
    lam: number,
    mu: number,
    x: number,
    each: number,
    share: number,
    out: number,
    doubt: number,
    wrong: number,
  ): void;
  blocks(list: number, count: number, tets: number, shapes: number, lam: number, mu: number, out: number): void;
  through(columns: number, n: number, own: number, v: number, back: number): void;
  down(
    level: number,
    tets: number,
    shapes: number,
    lam: number,
    mu: number,
    top: number,
    sweeps: number,
    born: number,
    held: number,
    r: number,
    e: number,
    y: number,
  ): void;
  up(
    level: number,
    tets: number,
    shapes: number,
    lam: number,
    mu: number,
    top: number,
    sweeps: number,
    born: number,
    held: number,
    e: number,
    y: number,
  ): void;
  stiffest(level: number, tets: number, shapes: number, lam: number, mu: number, turns: number, x: number, y: number): number;
  carry(from: number, to: number, born: number, held: number, x: number): void;
  dot(n: number, a: number, b: number): number;
  gain(n: number, f: number, p: number, x: number): void;
};
/** The Rust code, with memory of its own. */
export const kernel = () => new WebAssembly.Instance(code, { env: { sqrt: Math.sqrt } }).exports as unknown as Kernel;
/** One piece: its nodes, then those that later pieces share with it, and its finished columns. */
type Piece = { own: number; nodes: Int32Array; /** where they begin */ columns: number };
export type Direct = {
  /** A node that nothing holds, or -1. */ loose: number;
  /** The least that's left of any movement's own stiffness once its neighbors have given way. Next to nothing means that it's free. */ firm: number;
  cut: ReturnType<typeof order>;
  solve(force: Float64Array): Float64Array;
};

/** Factors the whole. `tets` has W nodes for each, and `matrix` gives the stiffness of the one that starts at t, by rows. */
/** `cut` is the order that one with the same nodes and tets was cut in, if there was one. */
export function direct(
  xyz: Float64Array,
  tets: Uint32Array,
  W: number,
  matrix: (t: number) => Float64Array,
  held: Uint8Array,
  cut = order(xyz, tets, W),
): Direct {
  const count = xyz.length / 3,
    { groups, parents } = cut,
    home = new Int32Array(count).fill(-1),
    place = new Int32Array(count);
  let c = 0;
  groups.forEach((g, i) => {
    for (const n of g) {
      home[n] = i;
      place[n] = c++;
    }
  });
  // Each tet belongs to the first group that any of its nodes is in
  const by: number[][] = groups.map(() => []),
    kids: number[][] = groups.map(() => []);
  for (let t = 0; t < tets.length; t += W) {
    let first = groups.length;
    for (let k = 0; k < W; k++) first = Math.min(first, home[tets[t + k]]);
    by[first].push(t);
  }
  parents.forEach((p, i) => {
    if (p >= 0) kids[p].push(i);
  });

  // Every piece's nodes: its own, and then those that it shares with later ones, in the order of those
  const seen = new Int32Array(count).fill(-1),
    lists: Int32Array[] = [];
  groups.forEach((own, g) => {
    const later: number[] = [],
      add = (n: number) => {
        if (seen[n] !== g) {
          seen[n] = g;
          later.push(n);
        }
      };
    for (const n of own) seen[n] = g;
    for (const t of by[g]) for (let k = 0; k < W; k++) add(tets[t + k]);
    for (const k of kids[g]) lists[k].subarray(groups[k].length).forEach(add);
    const list = new Int32Array(own.length + later.length);
    list.set(own);
    list.set(
      later.sort((a, b) => place[a] - place[b]),
      own.length,
    );
    lists.push(list);
  });

  // In the Rust code's memory: the finished columns, room for a few lists, what pieces have passed on and not yet used, and then the piece at hand
  const w = kernel(),
    size = lists.reduce((s, l, g) => s + (groups[g].length * 3 * (2 * l.length * 3 - groups[g].length * 3 + 1)) / 2, 0),
    widest = lists.reduce((s, l) => Math.max(s, l.length * 3), 0),
    N = W * 3,
    start = w.memory.buffer.byteLength,
    room = start + size * 8, // numbers for each row of a piece, or whole numbers
    one = room + Math.max(widest, N) * 8, // one tet's stiffness
    passed = one + N * N * 8;
  const at = new Int32Array(count).fill(-1),
    left: { at: number; nodes: Int32Array }[] = [],
    pieces: Piece[] = [];
  const stiff = new Float64Array(count * 3); // each movement's own stiffness
  let loose = -1,
    firm = 1,
    filled = start,
    top = passed;
  /** Makes sure that the memory reaches this far. */
  const reach = (end: number) => {
    const short = end - w.memory.buffer.byteLength;
    if (short > 0) w.memory.grow(Math.ceil(Math.max(short, w.memory.buffer.byteLength / 8) / 65536));
  };
  reach(passed);
  for (let g = 0; g < groups.length; g++) {
    const list = lists[g],
      own = groups[g].length * 3,
      m = list.length * 3,
      base = Math.ceil(top / 16) * 16;
    list.forEach((n, i) => (at[n] = i * 3));
    reach(base + m * m * 8);
    const B = w.memory.buffer;
    new Float64Array(B, base, m * m).fill(0);
    const to = new Uint32Array(B, room, Math.max(widest, N)),
      K = new Float64Array(B, one, N * N);
    for (const t of by[g]) {
      K.set(matrix(t));
      for (let p = 0, i = 0; p < W; p++)
        for (let n = tets[t + p], k = 0; k < 3; k++, i++) {
          to[i] = held[n * 3 + k] ? -1 : at[n] + k;
          stiff[n * 3 + k] += K[i * N + i];
        }
      w.place(base, m, room, N, one);
    }
    // Those that pass on to this one are always the last that did
    for (let k = kids[g].length; k > 0; k--) {
      const { nodes, at: from } = left.pop()!;
      nodes.forEach((n, i) => (to[i] = at[n]));
      w.gather(base, m, room, nodes.length * 3, from);
      top = from;
    }
    const a = new Float64Array(B, base, m * m);
    for (let i = 0; i < own; i++) if (held[list[(i / 3) | 0] * 3 + (i % 3)]) a[i * m + i] = 1;
    const bad = w.factor(base, m, own);
    if (bad && loose < 0) loose = list[((bad - 1) / 3) | 0];
    for (let i = 0; i < own; i++) {
      const k = list[(i / 3) | 0] * 3 + (i % 3);
      if (!held[k]) firm = Math.min(firm, a[i * m + i] ** 2 / stiff[k]);
    }
    w.pack(base, m, 0, own, filled);
    w.pack(base, m, own, m, top);
    left.push({ at: top, nodes: list.subarray(own / 3) });
    top += (m - own) * (m - own + 1) * 4;
    pieces.push({ own, nodes: list, columns: filled });
    filled += own * (2 * m - own + 1) * 4;
    for (const q of list) at[q] = -1;
  }

  return {
    loose,
    firm: loose < 0 ? firm : 0,
    cut,
    solve(force: Float64Array): Float64Array {
      const b = Float64Array.from(force, (v, i) => (held[i] ? 0 : v)),
        v = new Float64Array(w.memory.buffer, room, widest);
      const go = ({ nodes, own, columns }: Piece, back: number) => {
        for (let i = 0, j = 0; i < nodes.length; i++) for (let k = nodes[i] * 3, e = k + 3; k < e;) v[j++] = b[k++];
        w.through(columns, nodes.length * 3, own, room, back);
        for (let i = 0, j = 0; i < nodes.length; i++) for (let k = nodes[i] * 3, e = k + 3; k < e;) b[k++] = v[j++];
      };
      for (const p of pieces) go(p, 0);
      for (let i = pieces.length - 1; i >= 0; i--) go(pieces[i], 1);
      return b;
    },
  };
}

/** Groups of nodes, in the order that they're dealt with, and which later group each one passes on to. */
function order(xyz: Float64Array, tets: Uint32Array, W: number) {
  const count = xyz.length / 3,
    first = new Int32Array(count + 1);
  for (const n of tets) first[n + 1]++;
  for (let i = 0; i < count; i++) first[i + 1] += first[i];
  const near = new Int32Array(tets.length),
    fill = first.slice(); // the tets around each node
  tets.forEach((n, i) => (near[fill[n]++] = i - (i % W)));
  const groups: Int32Array[] = [],
    parents: number[] = [],
    side = new Uint8Array(count),
    mine = near.map((t) => t / W),
    low = new Int32Array(tets.length / W),
    high = new Int32Array(tets.length / W),
    key = new Float64Array(count);
  /** The fewest nodes that keep the two sides from touching: pair up nodes across the cut, then take one of each pair (König's theorem). */
  const barrier = (nodes: Int32Array): Set<number> => {
    const across = new Map<number, number[]>(),
      pair = new Map<number, number>(),
      from: number[] = [];
    for (const n of nodes)
      if (side[n] === 1) {
        const far = new Set<number>();
        for (let e = first[n]; e < first[n + 1]; e++)
          for (let k = 0; k < W; k++) {
            const o = tets[near[e] + k];
            if (side[o] === 2) far.add(o);
          }
        if (far.size) {
          across.set(n, [...far]);
          from.push(n);
        }
      }
    let seen = new Set<number>();
    const match = (n: number): boolean => {
      for (const o of across.get(n)!) {
        if (seen.has(o)) continue;
        seen.add(o);
        const p = pair.get(o);
        if (p === undefined || match(p)) {
          pair.set(o, n);
          return true;
        }
      }
      return false;
    };
    const alone = from.filter((n) => {
        seen = new Set();
        return !match(n);
      }),
      reached = new Set(alone),
      far = new Set<number>();
    for (const n of reached)
      for (const o of across.get(n)!)
        if (!far.has(o)) {
          far.add(o);
          const p = pair.get(o);
          if (p !== undefined) reached.add(p);
        }
    return new Set([...from.filter((n) => !reached.has(n)), ...far]);
  };
  /** In order of their keys. Each key and its place go into one number, so that they sort as plain numbers do: far quicker than asking about each pair. */
  const inOrder = (nodes: Int32Array): Int32Array => {
    let low = Infinity,
      high = -Infinity;
    for (const n of nodes) {
      if (key[n] < low) low = key[n];
      if (key[n] > high) high = key[n];
    }
    const scale = 0x1fffffff / (high - low || 1),
      pack = Float64Array.from(nodes, (n) => Math.round((key[n] - low) * scale) * 0x800000 + n).sort();
    return Int32Array.from(pack, (v) => v % 0x800000);
  };
  const split = (nodes: Int32Array): number => {
    const kids: number[] = [];
    if (nodes.length > 40) {
      // Line the nodes up a few ways, try every cut near the middle, and keep the one with the least in between:
      // along x, y and z, and outward from the middle of the crowd, for a mesh that's finest in one place
      let best = { cost: Infinity, sorted: nodes, half: 0 };
      const count = nodes.length,
        middle = [0, 1, 2].map((k) => {
          let sum = 0;
          for (const n of nodes) sum += xyz[n * 3 + k];
          return sum / count;
        });
      for (let k = 0; k < (count > 300 ? 4 : 3); k++) {
        for (const n of nodes)
          key[n] = k < 3 ? xyz[n * 3 + k] : Math.hypot(xyz[n * 3] - middle[0], xyz[n * 3 + 1] - middle[1], xyz[n * 3 + 2] - middle[2]);
        const sorted = inOrder(nodes);
        for (const n of nodes)
          for (let e = first[n]; e < first[n + 1]; e++) {
            low[mine[e]] = count;
            high[mine[e]] = -1;
          }
        sorted.forEach((n, i) => {
          for (let e = first[n]; e < first[n + 1]; e++) {
            const t = mine[e];
            if (i < low[t]) low[t] = i;
            if (i > high[t]) high[t] = i;
          }
        });
        // With the cut before place h, a node before it touches the far side if one of its tets reaches h or beyond
        const one = new Int32Array(count + 2),
          two = new Int32Array(count + 2);
        sorted.forEach((n, i) => {
          let l = i,
            r = i;
          for (let e = first[n]; e < first[n + 1]; e++) {
            const t = mine[e];
            if (low[t] < l) l = low[t];
            if (high[t] > r) r = high[t];
          }
          one[i + 1]++;
          one[r + 1]--;
          two[l + 1]++;
          two[i + 1]--;
        });
        for (let h = 1, a = 0, b = 0; h < 0.75 * count; h++) {
          a += one[h];
          b += two[h];
          if (h < 0.25 * count) continue;
          const cost = Math.min(a, b) ** 1.5 * (1 + Math.max(h, count - h) / count);
          if (cost < best.cost) best = { cost, sorted, half: h };
        }
      }
      const { sorted, half } = best;
      for (let i = 0; i < sorted.length; i++) side[sorted[i]] = i < half ? 1 : 2;
      const between = barrier(sorted),
        a = sorted.filter((n) => side[n] === 1 && !between.has(n)),
        other = sorted.filter((n) => side[n] === 2 && !between.has(n));
      for (const n of nodes) side[n] = 0;
      if (a.length) kids.push(split(a));
      if (other.length) kids.push(split(other));
      nodes = Int32Array.from(between);
    }
    groups.push(nodes);
    parents.push(-1);
    for (const k of kids) parents[k] = groups.length - 1;
    return groups.length - 1;
  };
  split(Int32Array.from({ length: count }, (_, i) => i).filter((n) => first[n + 1] > first[n]));
  return { groups, parents };
}
