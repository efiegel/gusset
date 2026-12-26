// How a solid part moves under its loads, and where it's stressed. It's linear: small movements, and material that springs back.
// The first mesh is solved directly. Each step that the mesh grows by is a level on top of it, and each solve starts from the answer before. To correct what's
// still wrong, each level smooths it just where the mesh changed, and hands the rest down to the next. The first mesh takes out what's left at the bottom.
import { direct, kernel, type Direct } from "./direct.ts";
import { BEST, MID } from "./shape.ts";
import { mises, type Answer } from "./solve.ts";
import type { Growing, Step } from "./grow.ts";

const EACH = 124; // numbers kept for each tet: slopes at four places, and their shares of its volume
const SWEEPS = 3; // of smoothing, on each level, before and after
const PATIENCE = 30; // rounds, before the whole mesh is solved directly instead

/** All the memory that a growing mesh and its solver share with the Rust code. */
export function room(nodes: number, tets: number) {
  const w = kernel(),
    at: Record<string, number> = {};
  let end = w.memory.buffer.byteLength;
  const want = {
    xyz: nodes * 24,
    tets: tets * 40,
    born: nodes * 24,
    held: nodes * 3,
    shapes: tets * EACH * 8,
    slopes: 960,
    list: tets * 4,
    x: nodes * 24,
    y: nodes * 24,
    r: nodes * 24,
    p: nodes * 24,
    z: nodes * 24,
    left: nodes * 24,
    blocks: nodes * 48,
    each: tets * 192,
    share: nodes * 8,
    stress: nodes * 48,
    doubt: nodes * 8,
    wrong: tets * 8,
    levels: nodes * 800,
  };
  for (const [n, b] of Object.entries(want)) {
    at[n] = end;
    end += Math.ceil(b / 16) * 16;
  }
  w.memory.grow(Math.ceil((end - w.memory.buffer.byteLength) / 65536));
  const B = w.memory.buffer,
    reals = (n: string, c: number) => new Float64Array(B, at[n], c),
    N = nodes * 3;
  reals("slopes", 120).set(BEST.flatMap((s) => [0, 1, 2].flatMap((k) => s.map((v) => v[k]))));
  return {
    w,
    at,
    end,
    xyz: reals("xyz", N),
    tets: new Uint32Array(B, at.tets, tets * 10),
    born: new Int32Array(B, at.born, nodes * 6),
    held: new Uint8Array(B, at.held, N),
    shapes: reals("shapes", tets * EACH),
    list: new Uint32Array(B, at.list, tets),
    x: reals("x", N),
    y: reals("y", N),
    r: reals("r", N),
    p: reals("p", N),
    z: reals("z", N),
    left: reals("left", N),
    blocks: reals("blocks", nodes * 6),
    stress: reals("stress", nodes * 6),
    doubt: reals("doubt", nodes),
    wrong: reals("wrong", tets),
  };
}
export type Room = ReturnType<typeof room>;

/** One step of growth, laid out in the shared memory as solid.rs reads it. `top` is the stiffest way that anything in it can move. */
type Level = { at: number; from: number; to: number; top: number };

export class Levels {
  /** How much has been done so far: every tet, each time that the whole mesh is gone through. The same on any machine, as a clock isn't. */ work = 0;
  #room: Room;
  #g: Growing;
  #lam: number;
  #mu: number;
  #levels: Level[] = [];
  /** The mesh that's solved directly: the first `#first` nodes. */
  #base!: Direct;
  #first = 0;
  #count: number;
  #next: number;
  /** A node that nothing holds, or -1. */
  readonly loose: number;

  /** The rough mesh's own nodes must be marked in the room's `held` by now, and those of each step before it's added. */
  constructor(r: Room, g: Growing, E: number, nu: number) {
    this.#room = r;
    this.#g = g;
    this.#lam = (E * nu) / ((1 + nu) * (1 - 2 * nu));
    this.#mu = E / (2 * (1 + nu));
    this.#count = g.nodes;
    this.#next = r.at.levels;
    this.#shape(g.live);
    this.#flatten();
    this.loose = this.#base.loose;
  }

  /** Solves the mesh as it is now directly, and builds on from there. */
  #flatten() {
    const { w, at, xyz, tets, held, x } = this.#room,
      { live } = this.#g,
      n = (this.#first = this.#count),
      mine = new Uint32Array(live.length * 10),
      K = new Float64Array(x.buffer, at.blocks, 900);
    live.forEach((t, i) => mine.set(tets.subarray(t * 10, t * 10 + 10), i * 10));
    this.#levels = [];
    this.#next = at.levels;
    this.#base = direct(
      xyz.slice(0, n * 3),
      mine,
      10,
      (t) => (w.stiffness(live[t / 10], at.shapes, this.#lam, this.#mu, at.blocks), K),
      held.slice(0, n * 3),
    );
  }

  #shape(list: Int32Array) {
    const { w, at } = this.#room;
    this.#room.list.set(list);
    w.shape(at.list, list.length, at.xyz, at.tets, at.slopes, at.shapes);
  }

  /** Takes in one step of growth. Says whether there was room for it. */
  add({ from, to, changed }: Step): boolean {
    if (!changed.length) return true;
    const g = this.#g,
      { w, at, end, tets, blocks, list, held } = this.#room,
      lam = this.#lam,
      mu = this.#mu,
      T = tets;
    this.#shape(changed);
    const on = new Uint8Array(to),
      nodes: number[] = [];
    for (const t of changed)
      for (let o = t * 10, e = o + 10; o < e; o++) {
        const n = T[o];
        if (!on[n]) {
          on[n] = 1;
          nodes.push(n);
        }
      }
    const frees = nodes.length,
      around = g.live.filter((t) => {
        for (let o = t * 10, e = o + 10; o < e; o++) if (on[T[o]] === 1) return true;
        return false;
      });
    for (const t of around)
      for (let o = t * 10, e = o + 10; o < e; o++) {
        const n = T[o];
        if (!on[n]) {
          on[n] = 2;
          nodes.push(n);
        }
      }
    const B = w.memory.buffer,
      me = this.#next,
      put = (bytes: number) => {
        const a = this.#next;
        this.#next += Math.ceil(bytes / 16) * 16;
        return a;
      };
    put(48);
    const lists = [put(nodes.length * 4), put(around.length * 4), put(frees * 48), put(frees * 24), put(frees * 24), put(frees * 24)];
    if (this.#next > end) return false;
    new Uint32Array(B, me, 12).set([
      lists[0],
      frees,
      lists[1],
      around.length,
      lists[0],
      nodes.length,
      lists[2],
      lists[3],
      lists[4],
      lists[5],
      from,
      to,
    ]);
    new Uint32Array(B, lists[0], nodes.length).set(nodes);
    new Uint32Array(B, lists[1], around.length).set(around);
    // Each node's own block, turned inside out. A way that's held gets nothing
    for (const n of nodes) blocks.fill(0, n * 6, n * 6 + 6);
    list.set(around);
    w.blocks(at.list, around.length, at.tets, at.shapes, lam, mu, at.blocks);
    const inverse = new Float64Array(B, lists[2], frees * 6),
      d = new Float64Array(B, lists[5], frees * 3);
    for (let i = 0, q = 0; i < frees; i++, q += 6) {
      const n = nodes[i],
        o = n * 6,
        x = held[n * 3],
        y = held[n * 3 + 1],
        z = held[n * 3 + 2],
        a = x ? 1 : blocks[o],
        b = y ? 1 : blocks[o + 1],
        c = z ? 1 : blocks[o + 2],
        d = x || y ? 0 : blocks[o + 3],
        e = y || z ? 0 : blocks[o + 4],
        f = z || x ? 0 : blocks[o + 5];
      const A = b * c - e * e,
        D = f * e - d * c,
        F = d * e - f * b,
        det = a * A + d * D + f * F;
      inverse[q] = x ? 0 : A / det;
      inverse[q + 1] = y ? 0 : (a * c - f * f) / det;
      inverse[q + 2] = z ? 0 : (a * b - d * d) / det;
      inverse[q + 3] = D / det;
      inverse[q + 4] = (d * f - a * e) / det;
      inverse[q + 5] = F / det;
    }
    let s = 1;
    for (let i = 0; i < d.length; i++) d[i] = (s = (s * 48271) % 2147483647) / 2147483647 - 0.5;
    this.#levels.push({ at: me, from, to, top: 1.15 * w.stiffest(me, at.tets, at.shapes, lam, mu, 10, at.x, at.y) });
    this.#count = to;
    return true;
  }

  /** z = a good guess at what movement would undo r. */
  #ease() {
    const { w, at, r, left, z } = this.#room,
      L = this.#levels,
      N = this.#count * 3,
      first = this.#first * 3,
      lam = this.#lam,
      mu = this.#mu;
    this.work += this.#g.live.length;
    left.set(r.subarray(0, N));
    for (let i = L.length - 1; i >= 0; i--)
      w.down(L[i].at, at.tets, at.shapes, lam, mu, L[i].top, SWEEPS, at.born, at.held, at.left, at.z, at.y);
    z.set(this.#base.solve(left.subarray(0, first)));
    for (const l of L) w.up(l.at, at.tets, at.shapes, lam, mu, l.top, SWEEPS, at.born, at.held, at.z, at.y);
  }

  /** The forces whose movement, times any other forces, gives the von Mises stress at a node that those others make: to see what the answer there leans on. */
  probe(node: number, stress: Float64Array): Float64Array {
    const { tets, shapes } = this.#room,
      mu = this.#mu,
      F = new Float64Array(this.#count * 3),
      s = stress.subarray(node * 6, node * 6 + 6),
      top = mises(stress, node * 6),
      m = (s[0] + s[1] + s[2]) / 3,
      c = (3 * mu) / top;
    // How the stress there changes with each stretch
    const S = [
        [s[0] - m, s[3], s[5]],
        [s[3], s[1] - m, s[4]],
        [s[5], s[4], s[2] - m],
      ].map((r) => r.map((v) => v * c)),
      around: [number, number][] = [];
    for (const t of this.#g.live) for (let k = 0; k < 10; k++) if (tets[t * 10 + k] === node) around.push([t, k]);
    for (const [t, k] of around) {
      const ends = k < 4 ? [k, k] : MID[k - 4];
      for (let g = 0; g < 4; g++) {
        const w = (-0.309016994374947 + 1.118033988749895 * (+(ends[0] === g) + +(ends[1] === g))) / around.length,
          o = t * EACH + g * 30;
        for (let n = 0; n < 10; n++)
          for (let i = 0; i < 3; i++)
            F[tets[t * 10 + n] * 3 + i] += w * (S[i][0] * shapes[o + n] + S[i][1] * shapes[o + 10 + n] + S[i][2] * shapes[o + 20 + n]);
      }
    }
    return F;
  }

  /** The stress at each node. The room's `wrong` gets how much energy each tet's own stress is off by, against that. */
  answer(moves: Float64Array): Answer {
    const { w, at, x, list, stress, doubt } = this.#room,
      live = this.#g.live,
      n = this.#count;
    x.set(moves);
    list.set(live);
    w.stresses(at.list, live.length, n, at.tets, at.shapes, this.#lam, this.#mu, at.x, at.each, at.share, at.stress, at.doubt, at.wrong);
    return { moves, stress: stress.slice(0, n * 6), doubt: doubt.slice(0, n) };
  }

  /** How everything moves under `force`. `guess` is the answer from before the mesh last grew. Stops when the error is below `enough`, as a share of the whole. */
  solve(force: Float64Array, guess?: Float64Array, enough = 1e-5): Float64Array {
    const { w, at, x, y, r, p, z, held, list } = this.#room,
      live = this.#g.live,
      N = this.#count * 3;
    if (!this.#levels.length) return this.#base.solve(force);
    x.fill(0, 0, N);
    if (guess) {
      x.set(guess);
      w.carry(guess.length / 3, this.#count, at.born, at.held, at.x);
    }
    list.set(live);
    /** y = what the whole mesh pushes back with */
    const push = (v: number) => {
      y.fill(0, 0, N);
      w.apply(at.list, live.length, at.tets, at.shapes, this.#lam, this.#mu, v, at.y);
    };
    push(at.x);
    let work = 0;
    for (let j = 0; j < N; j++) {
      r[j] = held[j] ? 0 : force[j] - y[j];
      work += force[j] * x[j];
    }
    // Conjugate gradients: each round goes a new way, and as far that way as helps
    this.#ease();
    let left = w.dot(N, at.r, at.z);
    p.set(z.subarray(0, N));
    if (!work) work = left;
    for (let round = 0; left > work * enough ** 2; round++) {
      // Large tets in thin walls can hold it up. Then it's quicker to solve the whole mesh directly, and to build on from there
      if (round === PATIENCE) {
        this.#flatten();
        return this.#base.solve(force);
      }
      push(at.p);
      for (let j = 0; j < N; j++) if (held[j]) y[j] = 0;
      const far = left / w.dot(N, at.p, at.y);
      w.gain(N, far, at.p, at.x);
      w.gain(N, -far, at.y, at.r);
      this.#ease();
      const now = w.dot(N, at.r, at.z),
        keep = now / left;
      left = now;
      for (let j = 0; j < N; j++) p[j] = z[j] + keep * p[j];
    }
    return x.slice(0, N);
  }
}
