// A mesh that grows where it's told to. A tet is cut in two across its longest side, and so is every other tet around that side, so that no gap opens.
// Each new point knows which old ones it lies between: that's how an answer on the old mesh carries over to the new one.
import type { FaceFacts } from "../geometry/solid.ts";
import { cross, dot } from "../language/shapes.ts";
import { folded, MID, unfold, type Mesh } from "./shape.ts";
import { land, surfaces, type Onto } from "./surface.ts";

/** The slot of the node between two corners. */
const BETWEEN = [0, 1, 2, 3].map((i) =>
  [0, 1, 2, 3].map((j) => 4 + MID.findIndex(([a, b]) => (a === i && b === j) || (a === j && b === i))),
);
/** The side across from each corner, seen from outside. */
const ACROSS = [
  [1, 2, 3],
  [0, 3, 2],
  [0, 1, 3],
  [0, 2, 1],
];

/** Putting a point on the true surface mustn't make a tet flatter than this. */
const FLAT = 0.02;

export type Step = { /** nodes before, and after */ from: number; to: number; /** the tets that are new or changed */ changed: Int32Array };

export class Growing {
  nodes: number;
  /** Every tet there ever was: ten nodes each. Those that were cut stay, for the solver, but aren't in `live`. */
  slots: number;
  xyz: Float64Array;
  tets: Uint32Array;
  live: Int32Array;
  /** For each new point: one of its two kinds, and the nodes that it comes from. */
  born: Int32Array;
  #skin: Int16Array;
  #dead: Uint8Array;
  #made?: (n: number) => void;
  #mids = new Map<number, number>();
  #on: number[][] = [];
  readonly onto: (Onto | undefined)[];
  #faces: number;
  /** Points that had to stay off the true surface. */
  readonly off = new Set<number>();
  full = false;

  constructor(m: Mesh, faces: FaceFacts[], room: { xyz: Float64Array; tets: Uint32Array; born: Int32Array }) {
    this.xyz = room.xyz;
    this.tets = room.tets;
    this.xyz.set(m.xyz);
    this.tets.set(m.tets);
    this.nodes = m.xyz.length / 3;
    this.slots = m.tets.length / 10;
    this.live = Int32Array.from({ length: this.slots }, (_, i) => i);
    this.#dead = new Uint8Array(room.tets.length / 10);
    this.#skin = new Int16Array((room.tets.length / 10) * 4).fill(-1);
    this.born = room.born;
    this.#faces = m.skins.length;
    this.onto = surfaces(faces, m);
    // A triangle is known by the two lowest of its mid-side nodes
    const side = new Map<number, number>(),
      key = (a: number, b: number, c: number) => {
        const [x, y] = [a, b, c].sort((p, q) => p - q);
        return x * 0x4000000 + y;
      };
    m.skins.forEach((s, f) => {
      for (let i = 0; i < s.length; i += 6) {
        side.set(key(s[i + 3], s[i + 4], s[i + 5]), f);
        for (let k = 3; k < 6; k++) {
          const on = (this.#on[s[i + k]] ??= []);
          if (!on.includes(f)) on.push(f);
        }
      }
    });
    this.#on.forEach((on, n) => {
      const p = Array.from(this.xyz.subarray(n * 3, n * 3 + 3)),
        q = land(
          p,
          on.map((f) => this.onto[f]),
        );
      if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > 1e-6) this.off.add(n);
    });
    const T = this.tets;
    for (let t = 0; t < this.slots; t++) {
      const o = t * 10;
      MID.forEach(([a, b], k) => this.#mids.set(this.#key(T[o + a], T[o + b]), T[o + 4 + k]));
      ACROSS.forEach(([a, b, c], i) => {
        const f = side.get(key(T[o + BETWEEN[a][b]], T[o + BETWEEN[b][c]], T[o + BETWEEN[c][a]]));
        if (f !== undefined) this.#skin[t * 4 + i] = f;
      });
    }
    this.#separate();
    this.#straighten(this.live);
    this.#settle(new Set());
  }
  /**
   * A tet with two sides on the same smooth surface has no volume along the edge between them, once it's curved. So the edge across from that one is cut, and the
   * cut point goes wherever the tets around it come out best. The new nodes count as part of the first mesh.
   */
  #separate() {
    const { tets, xyz } = this;
    for (let more = true; more;) {
      more = false;
      const flat = new Map<number, number[]>(),
        taken = new Set<number>();
      for (const t of this.live) {
        const two = [0, 1, 2, 3].filter((q) => this.#skin[t * 4 + q] >= 0);
        for (const i of two)
          for (const j of two) {
            const n = tets[t * 10 + BETWEEN[i][j]];
            if (i < j && !this.#on[n] && this.#level(t, i, j)) flat.set(n, []);
          }
      }
      if (!flat.size) return;
      for (const t of this.live) for (let k = 4; k < 10; k++) flat.get(tets[t * 10 + k])?.push(t);
      const was = this.slots;
      for (const [m, around] of flat) {
        if (around.some((t) => taken.has(t)) || (this.slots + 2 * around.length) * 10 > tets.length) continue;
        for (const t of around) taken.add(t);
        const from = this.slots,
          ring = new Set<number>();
        for (const t of around) this.#cut(t, 4 + [4, 5, 6, 7, 8, 9].findIndex((k) => tets[t * 10 + k] === m));
        for (let t = from; t < this.slots; t++) for (let k = 0; k < 4; k++) if (tets[t * 10 + k] !== m) ring.add(tets[t * 10 + k]);
        const [a, b] = this.#ends(around[0], m),
          start = [0, 1, 2].map((k) => (xyz[a * 3 + k] + xyz[b * 3 + k]) / 2),
          middle = [0, 0, 0];
        // Halfway along the straight edge, nothing can be inside out
        for (const n of ring) for (let k = 0; k < 3; k++) middle[k] += xyz[n * 3 + k] / ring.size;
        let best = -Infinity,
          at = start;
        for (let part = 0; part <= 1; part += 0.1) {
          const p = start.map((v, k) => v + part * (middle[k] - v));
          xyz.set(p, m * 3);
          let low = Infinity;
          for (let t = from; t < this.slots; t++)
            low = Math.min(low, this.#shape(tets[t * 10], tets[t * 10 + 1], tets[t * 10 + 2], tets[t * 10 + 3]));
          if (low > best) [best, at] = [low, p];
        }
        xyz.set(at, m * 3);
        for (let t = from; t < this.slots; t++)
          MID.forEach(([a, b], k) => {
            const [p, q, r] = [tets[t * 10 + a], tets[t * 10 + b], tets[t * 10 + 4 + k] * 3];
            if (p === m || q === m) for (let j = 0; j < 3; j++) xyz[r + j] = (xyz[p * 3 + j] + xyz[q * 3 + j]) / 2;
          });
        more = true;
      }
      this.live = Int32Array.from([
        ...this.live.filter((t) => !this.#dead[t]),
        ...Array.from({ length: this.slots - was }, (_, i) => was + i),
      ]);
    }
  }
  /** The corners that a middle is between. */
  #ends(t: number, m: number): number[] {
    const k = [0, 1, 2, 3, 4, 5].find((j) => this.tets[t * 10 + 4 + j] === m)!;
    return MID[k].map((c) => this.tets[t * 10 + c]);
  }
  /** Whether two sides of a tet, across from corners i and j, lie nearly in one plane. */
  #level(t: number, i: number, j: number): boolean {
    const { tets, xyz } = this,
      out = [i, j].map((q) => {
        const [a, b, c] = ACROSS[q].map((k) => tets[t * 10 + k] * 3),
          [u, v] = [b, c].map((n) => [0, 1, 2].map((k) => xyz[n + k] - xyz[a + k]));
        return cross(u, v);
      });
    return dot(out[0], out[1]) > 0.7 * Math.hypot(...out[0]) * Math.hypot(...out[1]);
  }

  /** The faces that a mid-side node is on. */
  on(n: number): number[] {
    return this.#on[n] ?? [];
  }
  #key(a: number, b: number) {
    return a < b ? a * 0x4000000 + b : b * 0x4000000 + a;
  }

  /** The average length of a tet's sides. */
  size(t: number): number {
    const { xyz, tets } = this,
      o = t * 10;
    let s = 0;
    for (const [a, b] of MID) {
      const p = tets[o + a] * 3,
        q = tets[o + b] * 3;
      s += Math.sqrt((xyz[p] - xyz[q]) ** 2 + (xyz[p + 1] - xyz[q + 1]) ** 2 + (xyz[p + 2] - xyz[q + 2]) ** 2);
    }
    return s / 6;
  }

  /** Makes a point between others: along half of a cut side (kind 1), or from its middle to a third corner (kind 2). */
  #make(a: number, b: number, on: number[] | undefined, from: number[]): number {
    const key = this.#key(a, b),
      had = this.#mids.get(key);
    if (had !== undefined) return had;
    const n = this.nodes++,
      x = this.xyz;
    this.#mids.set(key, n);
    this.born.set(from, n * 6);
    let p = [0, 1, 2].map((k) => carry(this.born, n, (o) => x[o * 3 + k]));
    if (on?.length) {
      this.#on[n] = on;
      p = land(
        p,
        on.map((f) => this.onto[f]),
      );
      if (on.some((f) => !this.onto[f])) this.off.add(n);
    }
    x.set(p, n * 3);
    this.#made?.(n);
    return n;
  }

  #cut(t: number, slot: number) {
    const { tets } = this,
      o = t * 10,
      [i, j] = MID[slot - 4],
      [k, l] = [0, 1, 2, 3].filter((q) => q !== i && q !== j),
      a = tets[o + i],
      b = tets[o + j],
      c = tets[o + k],
      d = tets[o + l],
      m = tets[o + slot],
      at = (x: number, y: number) => tets[o + BETWEEN[x][y]];
    const am = this.#make(a, m, this.#on[m], [1, a, b, m, 0, 0]),
      mb = this.#make(m, b, this.#on[m], [1, b, a, m, 0, 0]);
    const skin = (q: number) => {
      const f = this.#skin[t * 4 + q];
      return f < 0 ? undefined : [f];
    };
    const mc = this.#make(m, c, skin(l), [2, a, b, m, at(j, k), at(i, k)]),
      md = this.#make(m, d, skin(k), [2, a, b, m, at(j, l), at(i, l)]);
    for (const [gone, kept, half] of [
      [j, i, am],
      [i, j, mb],
    ]) {
      const s = this.slots++,
        r = s * 10;
      for (let q = 0; q < 10; q++) tets[r + q] = tets[o + q];
      tets[r + gone] = m;
      tets[r + BETWEEN[gone][kept]] = half;
      tets[r + BETWEEN[gone][k]] = mc;
      tets[r + BETWEEN[gone][l]] = md;
      for (let q = 0; q < 4; q++) this.#skin[s * 4 + q] = this.#skin[t * 4 + q];
      this.#skin[s * 4 + kept] = -1;
    }
    this.#dead[t] = 1;
  }

  /** The slot of the longest side. Two tets that share it must agree, so a tie goes to the older node. */
  #longest(t: number): number {
    const { xyz, tets } = this,
      o = t * 10;
    let best = 0,
      long = -1;
    for (let k = 0; k < 6; k++) {
      const p = tets[o + MID[k][0]] * 3,
        q = tets[o + MID[k][1]] * 3,
        l = (xyz[p] - xyz[q]) ** 2 + (xyz[p + 1] - xyz[q + 1]) ** 2 + (xyz[p + 2] - xyz[q + 2]) ** 2;
      if (l > long * (1 + 1e-9) || (l > long * (1 - 1e-9) && tets[o + 4 + k] < tets[o + best])) {
        long = l;
        best = 4 + k;
      }
    }
    return best;
  }

  /** Cuts every tet that `wanted` picks, up to three times over, which halves its size. Stops cleanly, with no gaps, if there's no room for more. */
  grow(wanted: (t: number) => boolean, most: number, made?: (n: number) => void): Step {
    this.#made = made;
    const from = this.nodes,
      old = this.slots,
      { tets, xyz } = this,
      mark = new Uint8Array(xyz.length / 3),
      long = new Uint8Array(tets.length / 10);
    const longest = (t: number) => long[t] || (long[t] = this.#longest(t));
    for (let turn = 0; turn < 3 && !this.full; turn++) {
      let any = false;
      for (const t of this.live)
        if (wanted(t)) {
          mark[tets[t * 10 + longest(t)]] = 1;
          any = true;
        }
      if (!any) break;
      while (any) {
        // If any side is to be cut, the longest is cut first. A side has to wait until it's the longest of every tet around it: so there's never a gap
        const waits = new Uint8Array(this.nodes);
        for (let more = true; more;) {
          more = false;
          for (const t of this.live) {
            const o = t * 10,
              l = longest(t);
            for (let k = 4; k < 10; k++) {
              const n = tets[o + k];
              if (k === l || !mark[n]) continue;
              waits[n] = 1;
              if (!mark[tets[o + l]]) {
                mark[tets[o + l]] = 1;
                more = true;
              }
            }
          }
        }
        const was = this.slots,
          cut = this.live.filter((t) => {
            const n = tets[t * 10 + longest(t)];
            return mark[n] && !waits[n];
          });
        any = cut.length > 0;
        if (!any) break;
        if (
          this.live.length + cut.length > most ||
          (this.slots + 2 * cut.length) * 10 > tets.length ||
          (this.nodes + 4 * cut.length) * 3 > xyz.length
        ) {
          this.full = true;
          break;
        }
        this.#place(cut, longest);
        for (const t of cut) this.#cut(t, longest(t));
        const live = new Int32Array(this.live.length + cut.length);
        let c = 0;
        for (const t of this.live) if (!this.#dead[t]) live[c++] = t;
        for (let t = was; t < this.slots; t++) live[c++] = t;
        this.live = live;
      }
    }
    const fresh = this.live.filter((t) => t >= old),
      moved = this.#straighten(fresh);
    return this.#step(from, old, moved);
  }

  /** The points of a step that belong on a face with no formula, and which faces. Something else has to say where they go. */
  lost({ from, to }: Step): { node: number; faces: number[]; at: number[] }[] {
    return [...this.off]
      .filter((n) => n >= from && n < to && !this.#told.has(n) && this.#on[n].some((f) => !this.onto[f]))
      .map((node) => ({ node, faces: this.#on[node], at: Array.from(this.xyz.subarray(node * 3, node * 3 + 3)) }));
  }
  /** Where those points go. */
  tell({ from, changed }: Step, places: { node: number; at: number[] }[]): Step {
    for (const { node, at } of places) this.#told.set(node, at);
    return this.#step(from, 0, new Set(), changed);
  }
  #told = new Map<number, number[]>();

  #step(from: number, old: number, moved: Set<number>, already?: Int32Array): Step {
    const { tets } = this,
      was = new Set(already);
    this.#settle(moved);
    const is = (t: number) => (already ? was.has(t) : t >= old);
    const changed = this.live.filter((t) => is(t) || (moved.size && tets.subarray(t * 10, t * 10 + 10).some((n) => moved.has(n))));
    return { from, to: this.nodes, changed };
  }

  /**
   * The middle of each side that's to be cut becomes a corner. It goes on the true surface, unless that would turn a tet inside out, even with straight sides.
   * Then it goes halfway along the straight line between the side's ends, where nothing can go wrong.
   */
  #place(cut: Int32Array, longest: (t: number) => number) {
    const { xyz, tets } = this,
      straight = new Map<number, number[]>(),
      bad = new Set<number>();
    for (const t of cut) {
      const o = t * 10,
        l = longest(t),
        m = tets[o + l],
        [i, j] = MID[l - 4],
        on = this.#on[m];
      if (!straight.has(m)) {
        const p = tets[o + i] * 3,
          q = tets[o + j] * 3;
        straight.set(
          m,
          [0, 1, 2].map((k) => (xyz[p + k] + xyz[q + k]) / 2),
        );
        if (on)
          xyz.set(
            land(
              Array.from(xyz.subarray(m * 3, m * 3 + 3)),
              on.map((f) => this.onto[f]),
            ),
            m * 3,
          );
      }
    }
    const halves = (t: number): number => {
      const o = t * 10,
        l = longest(t),
        [i, j] = MID[l - 4],
        c = [0, 1, 2, 3].map((k) => tets[o + k]),
        m = tets[o + l],
        one = c.with(j, m),
        two = c.with(i, m);
      return Math.min(this.#shape(one[0], one[1], one[2], one[3]), this.#shape(two[0], two[1], two[2], two[3]));
    };
    for (const t of cut) {
      const m = tets[t * 10 + longest(t)],
        p = xyz.slice(m * 3, m * 3 + 3),
        now = halves(t);
      if (now >= FLAT) continue;
      xyz.set(straight.get(m)!, m * 3);
      if (now < 0.8 * halves(t)) bad.add(m);
      xyz.set(p, m * 3);
    }
    for (const m of bad) {
      xyz.set(straight.get(m)!, m * 3);
      if (this.#on[m]) this.off.add(m);
    }
    for (const m of straight.keys()) if (!bad.has(m) && this.#on[m]?.every((f) => this.onto[f])) this.off.delete(m);
  }
  /** Tries again to put every point that's off the true surface onto it: once its neighbors have been cut, there may be room. */
  #settle(moved: Set<number>) {
    const { xyz, tets, off } = this;
    for (let turn = 0, more = off.size > 0; more && turn < 4; turn++) {
      more = false;
      const around = new Map<number, number[]>();
      for (const n of off) around.set(n, []);
      for (const t of this.live) for (let o = t * 10, e = o + 10; o < e; o++) around.get(tets[o])?.push(t);
      for (const [n, list] of around) {
        const p = Array.from(xyz.subarray(n * 3, n * 3 + 3)),
          goal = this.#goal(n, p);
        if (!goal) continue;
        const far = [0, 1, 2].map((k) => goal[k] - p[k]);
        if (!list.length || Math.hypot(far[0], far[1], far[2]) < 1e-9) {
          off.delete(n);
          continue;
        }
        const old = list.map((t) => {
          const o = t * 10;
          return Math.min(FLAT, this.#shape(tets[o], tets[o + 1], tets[o + 2], tets[o + 3]));
        });
        for (const part of [1, 0.5, 0.2]) {
          const was = new Map<number, number[]>([[n, p]]);
          xyz.set(
            p.map((v, k) => v + part * far[k]),
            n * 3,
          );
          // If it's a corner, the middles of its sides go along
          for (const t of list)
            for (let k = 0; k < 6; k++) {
              const o = t * 10,
                r = tets[o + 4 + k];
              if ((tets[o + MID[k][0]] !== n && tets[o + MID[k][1]] !== n) || was.has(r)) continue;
              const c = Array.from(xyz.subarray(r * 3, r * 3 + 3)),
                to = c.map((v, k) => v + (part * far[k]) / 2);
              was.set(r, c);
              xyz.set(this.#on[r] && !off.has(r) ? (this.#goal(r, to) ?? to) : to, r * 3);
            }
          if (
            list.every((t, i) => {
              const o = t * 10;
              return !folded(xyz, tets, t * 10) && this.#shape(tets[o], tets[o + 1], tets[o + 2], tets[o + 3]) >= old[i] - 1e-9;
            })
          ) {
            for (const r of was.keys()) moved.add(r);
            if (part === 1) off.delete(n);
            more = true;
            break;
          }
          for (const [r, c] of was) xyz.set(c, r * 3);
        }
      }
    }
  }
  /** Where a point belongs on the true surface, if that's known. */
  #goal(n: number, p: number[]): number[] | undefined {
    const on = this.#on[n].map((f) => this.onto[f]);
    return on.includes(undefined) ? this.#told.get(n) : land(p, on);
  }
  /** How good a tet's shape is, by its corners: 1 at best, 0 if it's flat, and less if it's inside out. */
  #shape(a: number, b: number, c: number, d: number): number {
    const x = this.xyz,
      o = a * 3,
      p = b * 3,
      q = c * 3,
      r = d * 3,
      u = x[p] - x[o],
      v = x[p + 1] - x[o + 1],
      w = x[p + 2] - x[o + 2],
      f = x[q] - x[o],
      g = x[q + 1] - x[o + 1],
      h = x[q + 2] - x[o + 2],
      i = x[r] - x[o],
      j = x[r + 1] - x[o + 1],
      k = x[r + 2] - x[o + 2];
    const sides =
      u * u +
      v * v +
      w * w +
      f * f +
      g * g +
      h * h +
      i * i +
      j * j +
      k * k +
      (f - u) ** 2 +
      (g - v) ** 2 +
      (h - w) ** 2 +
      (i - u) ** 2 +
      (j - v) ** 2 +
      (k - w) ** 2 +
      (i - f) ** 2 +
      (j - g) ** 2 +
      (k - h) ** 2;
    return (Math.SQRT2 * (u * (g * k - h * j) - v * (f * k - h * i) + w * (f * j - g * i))) / (sides / 6) ** 1.5;
  }

  /** Unfolds whatever is folded. That can fold a neighbor, so it's next. */
  #straighten(list: Int32Array): Set<number> {
    const { xyz, tets } = this,
      moved = new Set<number>();
    while (list.length) {
      const now = new Set<number>();
      for (const t of list) if (folded(xyz, tets, t * 10)) for (const n of unfold(xyz, tets, t * 10, (n) => !!this.#on[n])) now.add(n);
      if (!now.size) break;
      for (const n of now) {
        moved.add(n);
        if (this.#on[n]) this.off.add(n);
      }
      list = this.live.filter((t) => {
        for (let o = t * 10 + 4, e = o + 6; o < e; o++) if (now.has(tets[o])) return true;
        return false;
      });
    }
    return moved;
  }

  /** The mesh as it is now, in the usual form. */
  mesh(): Mesh {
    const { tets, live } = this,
      all = new Uint32Array(live.length * 10),
      skins: number[][] = Array.from({ length: this.#faces }, () => []);
    live.forEach((t, i) => {
      const o = t * 10;
      for (let k = 0; k < 10; k++) all[i * 10 + k] = tets[o + k];
      for (let q = 0; q < 4; q++) {
        const f = this.#skin[t * 4 + q];
        if (f >= 0) {
          const [a, b, c] = ACROSS[q];
          skins[f].push(tets[o + a], tets[o + b], tets[o + c], tets[o + BETWEEN[a][b]], tets[o + BETWEEN[b][c]], tets[o + BETWEEN[c][a]]);
        }
      }
    });
    return { xyz: this.xyz.subarray(0, this.nodes * 3), tets: all, skins: skins.map((s) => Uint32Array.from(s)) };
  }
}

/** What a new node reads, from the nodes that it was born of. */
export function carry(born: Int32Array, n: number, read: (o: number) => number): number {
  const b = n * 6;
  return born[b] === 1
    ? 0.375 * read(born[b + 1]) - 0.125 * read(born[b + 2]) + 0.75 * read(born[b + 3])
    : -0.125 * (read(born[b + 1]) + read(born[b + 2])) + 0.25 * read(born[b + 3]) + 0.5 * (read(born[b + 4]) + read(born[b + 5]));
}
