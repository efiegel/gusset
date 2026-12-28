// Each part's finish comes from its material's name: wood, metal, plastic, rubber, glass, stone, fabric or plain.
// Draws a clean picture of a design, with soft shadows and wood grain. It follows rays of light, on every core.
// Use: gusset render FOLDER out.png [--turn 35] [--up 18] [--size 1000x800] [--samples 8] [--only a,b] [--pose JOINT=90] [--light soft|sun|dark] [--finish part=glass,part=metal]
import { matches } from "../language/names.ts";
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import type { Point } from "../language/shapes.ts";
import { FINISHES, finishOf, type Finish } from "./finish.ts";
import { png } from "./png.ts";
import { smooth } from "./smooth.ts";
import { Done } from "../commands/done.ts";

type Mood = "soft" | "sun" | "dark";
/** What was asked for, as it was typed. A --word with nothing after it has no value. */
type Options = Partial<Record<"turn" | "up" | "size" | "samples" | "light" | "finish" | "only" | "pose", string>>;
/** What a part looks like. `along` is the way that its grain runs, 0 to 2, and `seed` makes its grain its own. */
type Coat = { along: number; finish: Finish; wood: boolean; seed: number; color: Point };
/**
 * Every triangle, in nested boxes: its corners `P` and normals `N` in the room, its corners `L` in the part, and its part's number `B`.
 * `box` is each box's least and most. `kids` is [first, count] of a leaf's triangles, or [its other child, 0], and `axis` the way that a box is cut.
 */
type Tree = {
  P: Float32Array;
  N: Float32Array;
  L: Float32Array;
  B: Uint16Array;
  box: Float32Array;
  kids: Uint32Array;
  axis: Uint8Array;
};
type Scene = Tree & { looks: Coat[]; W: number; H: number; samples: number; turn: number; up: number; mood: Mood };
/** What every core works on. `rows` counts those that are taken, and `seen` is what each pixel shows. */
type Shared = Scene & { rows: Int32Array; seen: { own: Float32Array; light: Float32Array; facts: Float32Array } };

if (!isMainThread) work(workerData);

const isMood = (word: string | undefined): word is Mood => word === "soft" || word === "sun" || word === "dark";
const isFinish = (word: string | undefined): word is Finish => FINISHES.some((f) => f === word);

export default async function run(args: string[]): Promise<number> {
  const words: string[] = [],
    opt: Options = { turn: "35", up: "18", size: "1000x800", samples: "8", light: "soft" };
  for (let i = 0; i < args.length; i++)
    args[i].startsWith("--") ? Object.assign(opt, { [args[i].slice(2)]: args[++i] }) : words.push(args[i]);
  const [folder, out = "render.png"] = words,
    [W, H] = String(opt.size).split("x").map(Number);
  const [turn, up, samples] = [opt.turn, opt.up, opt.samples].map(Number);
  const chosen: Record<string, string> = Object.fromEntries(
    (opt.finish ?? "")
      .split(",")
      .filter(Boolean)
      .map((e) => e.split("=")),
  );
  if (
    !folder ||
    !(W > 0 && H > 0 && samples > 0) ||
    !Number.isFinite(turn + up) ||
    !isMood(opt.light) ||
    Object.values(chosen).some((f) => !isFinish(f))
  ) {
    console.log(
      "Use: gusset render FOLDER out.png [--turn 35] [--up 18] [--size 1000x800] [--samples 8] [--only a,b] [--pose JOINT=90] [--light soft|sun|dark] [--finish part=glass,part=metal]\n--turn goes round from the front, to the right. --up is the camera's height, in degrees.\nFinishes: " +
        FINISHES.join(" "),
    );
    throw new Done(1);
  }
  const { build, openDesign, readPose } = await import("../design.ts"),
    design = openDesign(folder);
  const built = await build(design, { pose: readPose(design, opt.pose) }),
    { bodies, problems } = built;
  for (const p of problems) console.log(`WARNING ${p}`);
  const only = opt.only?.split(",");
  const missing = [...(only ?? []), ...Object.keys(chosen)].filter((n) => !bodies.some((b) => matches(n, b.name)));
  if (missing.length) {
    console.log(`ERROR There's no part called ${missing.join(" or ")}. Parts: ${bodies.map((b) => b.name).join(", ")}`);
    throw new Done(2);
  }

  // Every triangle: its corners and normals in the room, its corners in the part, and its part's number.
  const P: number[] = [],
    N: number[] = [],
    L: number[] = [],
    B: number[] = [],
    looks: Coat[] = [];
  const { hardware, ZINC } = await import("./hardware.ts"),
    wanted = bodies.filter((b) => opt.only === undefined || matches(opt.only, b.name)),
    // A bolt comes with the part that its head is on
    bolts = hardware(built).filter((b) => wanted.includes(bodies[b.rides])),
    drawn = [
      ...wanted.map((b) => {
        const long = [0, 1, 2].map((a) => b.mesh.box[a + 3] - b.mesh.box[a]),
          given = chosen[b.name];
        return { ...b, along: long.indexOf(Math.max(...long)), finish: isFinish(given) ? given : finishOf(b.material ?? "") };
      }),
      ...bolts.map((b) => ({ matrix: b.matrix, mesh: b.shape, color: ZINC, along: 2, finish: "metal" as const })),
    ];
  for (const b of drawn) {
    const m = b.mesh,
      M = b.matrix,
      k = looks.length,
      { along, finish } = b;
    const hex = b.color && /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : "#abb2b8";
    looks.push({
      along,
      finish,
      wood: finish === "wood",
      seed: k * 37.7,
      color: calm([1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2)),
    });
    for (const i of m.indices) {
      const [x, y, z] = m.positions.subarray(i * 3, i * 3 + 3),
        [a, c, d] = m.normals.subarray(i * 3, i * 3 + 3);
      L.push(x, y, z);
      for (let r = 0; r < 3; r++) {
        P.push(M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r]);
        N.push(M[r] * a + M[4 + r] * c + M[8 + r] * d);
      }
    }
    for (let i = 0; i < m.indices.length; i += 3) B.push(k);
  }
  if (!B.length) {
    console.log("ERROR There's nothing to draw.");
    throw new Done(2);
  }

  const scene: Scene = {
    ...tree(new Float32Array(P), new Float32Array(N), new Float32Array(L), new Uint16Array(B)),
    looks,
    W,
    H,
    samples,
    turn,
    up,
    mood: opt.light,
  };
  const rows = new Int32Array(new SharedArrayBuffer(4)),
    share = (n: number) => new Float32Array(new SharedArrayBuffer(W * H * n * 4)),
    seen = { own: share(4), light: share(3), facts: share(8) };
  await Promise.all(
    Array.from(
      { length: availableParallelism() },
      () =>
        new Promise((done, fail) =>
          new Worker(new URL(import.meta.url), { workerData: { ...scene, rows, seen } satisfies Shared })
            .on("message", done)
            .on("error", fail),
        ),
    ),
  );
  // With enough samples, the plain average is better than any smoothing
  const { own, facts } = seen,
    box = scene.box,
    reach = (2.5 * Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2])) / W,
    lit = samples < 16 ? smooth(seen.light, facts, W, H, reach) : seen.light,
    image = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H * 3; i++) {
    const p = Math.floor(i / 3) * 4,
      a = i % 3,
      e = lit[i] * Math.max(1e-3, own[p + a]) + own[p + 3] * [0.975, 0.992, 1][a],
      soft = e < 0.8 ? e : 0.8 + 0.2 * (1 - Math.exp(-(e - 0.8) / 0.2));
    image[i] = Math.round(255 * soft ** (1 / 2.2));
  }
  writeFileSync(out, png(image, W, H));
  console.log(`Saved ${out}.`);
  return 0;
}

// Bounced light deepens colors, so start a little paler.
function calm(c: Point): Point {
  const gray = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  return c.map((v) => v * 0.88 + gray * 0.12);
}

// Sorts the triangles into nested boxes, so that a ray tests only a few.
function tree(P: Float32Array, N: Float32Array, L: Float32Array, B: Uint16Array): Tree {
  const n = B.length,
    order = Uint32Array.from({ length: n }, (_, i) => i),
    mid = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) {
    const t = Math.floor(i / 3) * 9,
      a = i % 3;
    mid[i] = (P[t + a] + P[t + 3 + a] + P[t + 6 + a]) / 3;
  }
  const box: number[] = [],
    kids: number[] = [];
  const axis: number[] = [];
  /** The cut that leaves the least box area to test: 16 places to cut, each way. */
  const cheapest = (from: number, to: number) => {
    const BINS = 16;
    let best: [axis: number, at: number, cost: number] = [0, 0, Infinity];
    for (let a = 0; a < 3; a++) {
      let low = Infinity,
        high = -Infinity;
      for (let i = from; i < to; i++) {
        const m = mid[order[i] * 3 + a];
        if (m < low) low = m;
        if (m > high) high = m;
      }
      if (!(high > low)) continue;
      const count = new Uint32Array(BINS),
        bins = Array.from({ length: BINS }, () => [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]);
      for (let i = from; i < to; i++) {
        const t = order[i],
          k = Math.min(BINS - 1, Math.floor(((mid[t * 3 + a] - low) / (high - low)) * BINS)),
          b = bins[k];
        count[k]++;
        for (let c = 0; c < 9; c++) {
          const v = P[t * 9 + c],
            d = c % 3;
          if (v < b[d]) b[d] = v;
          if (v > b[d + 3]) b[d + 3] = v;
        }
      }
      const sweep = (list: number[]) => {
        const b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
        let n = 0;
        return list.map((k) => {
          n += count[k];
          for (let d = 0; d < 3; d++) {
            b[d] = Math.min(b[d], bins[k][d]);
            b[d + 3] = Math.max(b[d + 3], bins[k][d + 3]);
          }
          const [x, y, z] = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
          return n && n * (x * y + y * z + z * x);
        });
      };
      const all = bins.map((_, k) => k),
        up = sweep(all),
        down = sweep(all.toReversed()).reverse();
      for (let k = 1; k < BINS; k++)
        if (up[k - 1] && down[k] && up[k - 1] + down[k] < best[2]) best = [a, low + ((high - low) * k) / BINS, up[k - 1] + down[k]];
    }
    return best;
  };
  const split = (from: number, to: number): number => {
    const id = kids.length / 2,
      lo = [1e9, 1e9, 1e9],
      hi = [-1e9, -1e9, -1e9];
    for (let i = from; i < to; i++)
      for (let c = 0; c < 9; c++) {
        const v = P[order[i] * 9 + c],
          a = c % 3;
        if (v < lo[a]) lo[a] = v;
        if (v > hi[a]) hi[a] = v;
      }
    box.push(...lo, ...hi);
    kids.push(from, to - from);
    if (to - from <= 4) return id;
    const [a, at] = cheapest(from, to);
    let half = from;
    for (let i = from; i < to; i++) if (mid[order[i] * 3 + a] < at) [order[i], order[half++]] = [order[half], order[i]];
    if (half === from || half === to) {
      order.subarray(from, to).sort((i, j) => mid[i * 3 + a] - mid[j * 3 + a]);
      half = (from + to) >> 1;
    }
    split(from, half);
    kids[id * 2] = split(half, to);
    kids[id * 2 + 1] = 0;
    axis[id] = a;
    return id;
  };
  split(0, n);
  const pick = (A: Float32Array, w: number) => {
    const o = new Float32Array(n * w);
    order.forEach((t, i) => o.set(A.subarray(t * w, t * w + w), i * w));
    return o;
  };
  return {
    P: pick(P, 9),
    N: pick(N, 9),
    L: pick(L, 9),
    B: Uint16Array.from(order, (t) => B[t]),
    box: new Float32Array(box),
    kids: new Uint32Array(kids),
    axis: Uint8Array.from({ length: kids.length / 2 }, (_, i) => axis[i] ?? 0),
  };
}

function work({ P, N, L, B, box, kids, axis, looks, W, H, samples, turn, up, mood, rows, seen }: Shared) {
  const clear = looks.map((k) => k.finish === "glass");
  const hit = { t: 0, tri: -1, u: 0, v: 0 },
    stack = new Uint32Array(64);
  function trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, any: boolean): boolean {
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz;
    let top = 0,
      node = 0;
    hit.t = far;
    hit.tri = -1;
    for (;;) {
      const b = node * 6;
      const x0 = (box[b] - ox) * ix,
        x1 = (box[b + 3] - ox) * ix,
        y0 = (box[b + 1] - oy) * iy,
        y1 = (box[b + 4] - oy) * iy,
        z0 = (box[b + 2] - oz) * iz,
        z1 = (box[b + 5] - oz) * iz;
      const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0),
        end = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), hit.t);
      if (near <= end) {
        const first = kids[node * 2],
          count = kids[node * 2 + 1];
        if (!count) {
          const a = axis[node],
            other = (a ? (a > 1 ? dz : dy) : dx) < 0; // the nearer side first
          stack[top++] = other ? node + 1 : first;
          node = other ? first : node + 1;
          continue;
        }
        for (let t = first; t < first + count; t++) {
          if (any && clear[B[t]]) continue;
          const p = t * 9,
            ax = P[p],
            ay = P[p + 1],
            az = P[p + 2];
          const e1 = P[p + 3] - ax,
            e2 = P[p + 4] - ay,
            e3 = P[p + 5] - az,
            f1 = P[p + 6] - ax,
            f2 = P[p + 7] - ay,
            f3 = P[p + 8] - az;
          const hx = dy * f3 - dz * f2,
            hy = dz * f1 - dx * f3,
            hz = dx * f2 - dy * f1,
            det = e1 * hx + e2 * hy + e3 * hz;
          if (Math.abs(det) < 1e-9) continue;
          const s1 = ox - ax,
            s2 = oy - ay,
            s3 = oz - az,
            u = (s1 * hx + s2 * hy + s3 * hz) / det;
          if (u < 0 || u > 1) continue;
          const qx = s2 * e3 - s3 * e2,
            qy = s3 * e1 - s1 * e3,
            qz = s1 * e2 - s2 * e1,
            v = (dx * qx + dy * qy + dz * qz) / det;
          if (v < 0 || u + v > 1) continue;
          const d = (f1 * qx + f2 * qy + f3 * qz) / det;
          if (d > 1e-4 && d < hit.t) {
            hit.t = d;
            hit.tri = t;
            hit.u = u;
            hit.v = v;
            if (any) return true;
          }
        }
      }
      if (!top) return hit.tri >= 0;
      node = stack[--top];
    }
  }
  const hash = (x: number, y: number, z: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  function noise(x: number, y: number, z: number) {
    const X = Math.floor(x),
      Y = Math.floor(y),
      Z = Math.floor(z),
      s = (t: number) => t * t * (3 - 2 * t),
      a = s(x - X),
      b = s(y - Y),
      c = s(z - Z);
    const m = (p: number, q: number, t: number) => p + (q - p) * t,
      h = (i: number, j: number, k: number) => hash(X + i, Y + j, Z + k);
    return m(
      m(m(h(0, 0, 0), h(1, 0, 0), a), m(h(0, 1, 0), h(1, 1, 0), a), b),
      m(m(h(0, 0, 1), h(1, 0, 1), a), m(h(0, 1, 1), h(1, 1, 1), a), b),
      c,
    );
  }
  // Growth rings round a center line beside the part, along its longest side. The board's look, not its real grain.
  function grain(k: Coat, p: Point) {
    const s = k.seed,
      l = p[k.along],
      a = p[(k.along + 1) % 3],
      b = p[(k.along + 2) % 3];
    const wave = noise(l / 260 + s, a / 60, b / 60) * 14 + noise(l / 90, a / 25 + s, b / 25) * 3;
    const ring = (Math.hypot(a + 38 + (s % 23), b + 95) + wave) / 5.5,
      f = ring - Math.floor(ring);
    const line = f < 0.8 ? f / 0.8 : (1 - f) / 0.2;
    const pore = noise(l / 9, a * 1.7 + s, b * 1.7);
    return 1.07 - 0.2 * line * line - 0.1 * pore + 0.08 * (noise(l / 300, a / 40, s) - 0.5);
  }

  const lo = box.subarray(0, 3),
    hi = box.subarray(3, 6),
    floor = lo[2];
  const mid = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2),
    R = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
  const T = (turn * Math.PI) / 180,
    U = (Math.max(-5, Math.min(89, up)) * Math.PI) / 180;
  const back = [Math.sin(T) * Math.cos(U), -Math.cos(T) * Math.cos(U), Math.sin(U)],
    right = [Math.cos(T), Math.sin(T), 0];
  const over = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  const lens = Math.tan((13 * Math.PI) / 180); // a long lens, so that it doesn't look stretched
  // Look at the middle of what will be seen, and stand just far enough back for all of it, and a little of the floor.
  const across = (i: number, v: Point) => P[i] * v[0] + P[i + 1] * v[1] + P[i + 2] * v[2],
    ends = [right, over, back].map((v) => {
      let [least, most] = [Infinity, -Infinity];
      for (let i = 0; i < P.length; i += 3) {
        const d = across(i, v);
        if (d < least) least = d;
        if (d > most) most = d;
      }
      return (least + most) / 2;
    });
  let D = 0;
  for (let i = 0; i < P.length; i += 3) {
    const [x, y, z] = [right, over, back].map((v, k) => across(i, v) - ends[k]);
    D = Math.max(D, z + (Math.abs(y) * 1.2) / lens, z + (Math.abs(x) * 1.14) / (lens * (W / H)));
  }
  const eye = mid.map((_, a) => right[a] * ends[0] + over[a] * ends[1] + back[a] * (ends[2] + D)),
    eps = R * 1e-4;
  // The main light is up on the camera's left, and wide, so that shadows are soft.
  const sun = [0, 1, 2].map((a) => -right[a] * 0.5 + back[a] * 0.75 + (a === 2 ? 0.95 : 0)),
    sl = Math.hypot(...sun);
  for (let a = 0; a < 3; a++) sun[a] /= sl;
  const M = {
    soft: { spread: 0.2, sun: 1.02, tint: [1.02, 1, 0.965], room: 0.46, paper: 0.86, floor: 0.63 },
    sun: { spread: 0.025, sun: 1.6, tint: [1.08, 0.98, 0.84], room: 0.36, paper: 0.86, floor: 0.5 },
    dark: { spread: 0.16, sun: 1.5, tint: [1.03, 1, 0.95], room: 0.26, paper: 0.035, floor: 0.04 },
  }[mood];
  const sky = (z: number) => 0.8 + 0.3 * Math.max(0, z),
    c = [0, 0, 0];

  let seed = 0;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Evenly spread pairs, shifted for each pixel: less speckle than plain chance.
  const shift = new Float64Array(6);
  let turnNo = 0;
  const pair = (k: number) => [(shift[k] + turnNo * 0.7548776662) % 1, (shift[k + 1] + turnNo * 0.569840291) % 1];
  const ball = (k: number) => {
    const [u, v] = pair(k),
      z = u * 2 - 1,
      a = v * 6.283185,
      r = Math.sqrt(1 - z * z);
    return [r * Math.cos(a), r * Math.sin(a), z];
  };

  const SHINE: Partial<Record<Finish, number>> = { wood: 0.1, rubber: 0.03, plain: 0.06 };
  // What a shiny part sees when it looks past the design: a pale room with one large, bright window.
  function around(d: Point) {
    const near = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2],
      win = Math.min(1, Math.max(0, (near - 0.8) / 0.08));
    const wall = (0.28 + 0.5 * Math.max(0, d[2]) + 0.3 * Math.max(0, -d[0] * right[0] - d[1] * right[1])) * (mood === "dark" ? 0.45 : 1);
    for (let a = 0; a < 3; a++) c[a] = wall + win * 1.5 * M.tint[a];
  }
  // What a pixel's ray met first: its own color, which way its face looks, where it is, and which part
  const first = { own: [1, 1, 1], n: [0, 0, 0], p: [0, 0, 0], part: -2 };
  const met = (own: Point, n: Point, p: Point, part: number) => Object.assign(first, { own, n, p, part });
  // Follows one ray, through glass and off metal. Returns how much the backdrop shows.
  function look(o: Point, d: Point, deep: number): number {
    if (trace(o[0], o[1], o[2], d[0], d[1], d[2], 1e9, false)) {
      const { t, tri, u, v } = hit,
        w = 1 - u - v,
        at = tri * 9,
        k = looks[B[tri]],
        q = [0, 1, 2];
      const at3 = (A: Float32Array) => q.map((a) => A[at + a] * w + A[at + 3 + a] * u + A[at + 6 + a] * v);
      let n = at3(N);
      const nl = Math.hypot(...n) || 1,
        inside = n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0,
        flip = inside ? -1 : 1;
      n = n.map((e) => (e / nl) * flip);
      const p = q.map((a) => o[a] + d[a] * t),
        cos = Math.min(1, -(n[0] * d[0] + n[1] * d[1] + n[2] * d[2])),
        f = k.finish;
      const bounce = (rough: number) => {
        const j = rough ? ball(2) : [0, 0, 0];
        let e = q.map((a) => d[a] + 2 * cos * n[a] + j[a] * rough);
        if (e[0] * n[0] + e[1] * n[1] + e[2] * n[2] < 0.01) e = q.map((a) => e[a] + n[a] * 0.1);
        const l = Math.hypot(...e);
        return e.map((x) => x / l);
      };
      const off = (s: number) => q.map((a) => p[a] + n[a] * eps * s);
      if (!deep) met(f === "glass" ? [1, 1, 1] : k.color, n, p, B[tri]);
      if (deep < 8 && (f === "metal" || f === "glass" || f === "gloss" || f === "plastic")) {
        if (f === "metal") {
          look(off(1), bounce(0.13), deep + 1);
          const e = (1 - cos) ** 5;
          for (const a of q) c[a] *= k.color[a] + (1 - k.color[a]) * e;
          return 0;
        }
        const base = f === "plastic" ? 0.03 : 0.04,
          fres = base + (1 - base) * (1 - cos) ** 5;
        if (f !== "glass") {
          // the reflection on top, over the color below
          look(off(1), bounce(f === "plastic" ? 0.12 : 0), 8);
          const top = c.map((e) => e * fres);
          light(
            p,
            n,
            k.color.map((e) => e * (1 - fres)),
            null,
            d,
          );
          for (const a of q) c[a] += top[a];
          return 0;
        } else {
          const r = inside ? 1.5 : 1 / 1.5,
            under = 1 - r * r * (1 - cos * cos);
          if (under <= 0 || rnd() < fres) {
            look(off(1), bounce(0), deep + 1);
            return 0;
          }
          const m = r * cos - Math.sqrt(under),
            e = q.map((a) => d[a] * r + n[a] * m);
          const mix = look(off(-1), e, deep + 1);
          for (const a of q) c[a] = (c[a] * (1 - mix) + M.paper * mix) * (0.8 + 0.2 * k.color[a]);
          return 0;
        }
      }
      let tone = 1;
      const g = f === "wood" || f === "stone" || f === "fabric" ? at3(L) : [];
      if (f === "wood") tone = grain(k, g);
      else if (f === "stone")
        tone = 0.72 + 0.32 * noise(g[0] / 1.6, g[1] / 1.6, g[2] / 1.6) + 0.24 * noise(g[0] / 25 + k.seed, g[1] / 25, g[2] / 25);
      else if (f === "fabric") tone = 0.9 + 0.1 * Math.sin(g[0] * 3) * Math.sin(g[1] * 3 + g[2] * 3);
      const own = k.color.map((e, a) => e * (f === "wood" ? tone ** [0.8, 1.1, 1.5][a] : tone));
      if (!deep) first.own = own;
      light(p, n, own, k, d);
      return 0;
    }
    if (d[2] < -1e-4) {
      const t = (floor - o[2]) / d[2],
        p = [o[0] + d[0] * t, o[1] + d[1] * t, floor];
      if (t > 0) {
        const gone = Math.hypot(p[0] - mid[0], p[1] - mid[1]) / R;
        const own = [M.floor * 0.975, M.floor * 0.992, M.floor];
        if (!deep) met(own, [0, 0, 1], p, -1);
        light(p, [0, 0, 1], own, null, d);
        return Math.min(1, Math.max(0, (gone - 1.5) / 4));
      }
    }
    if (deep) {
      around(d);
      return 0;
    }
    met([1, 1, 1], [0, 0, 1], [0, 0, 0], -2);
    return 1;
  }

  function light(p: Point, n: Point, base: Point, k: Coat | null, d: Point) {
    const q = [p[0] + n[0] * eps, p[1] + n[1] * eps, p[2] + n[2] * eps];
    let j = ball(0),
      s = [sun[0] + j[0] * M.spread, sun[1] + j[1] * M.spread, sun[2] + j[2] * M.spread],
      l = Math.hypot(...s);
    s = s.map((v) => v / l);
    const face = n[0] * s[0] + n[1] * s[1] + n[2] * s[2];
    const lit = face > 0 && !trace(q[0], q[1], q[2], s[0], s[1], s[2], 1e9, true) ? face * M.sun : 0;
    // One bounce: light from the room, or colored light off a part or the floor.
    j = ball(2);
    let b = [n[0] + j[0], n[1] + j[1], n[2] + j[2]];
    l = Math.hypot(...b) || 1;
    b = b.map((v) => v / l);
    let room = [1, 1, 1];
    if (trace(q[0], q[1], q[2], b[0], b[1], b[2], 1e9, false)) {
      const o = looks[B[hit.tri]].color;
      room = o.map((v) => v * 0.42);
    } else {
      const g = b[2] < -1e-3 ? 0.55 : sky(b[2]);
      room = [g, g, g * 1.01];
    }
    for (let a = 0; a < 3; a++) c[a] = base[a] * (lit * M.tint[a] + room[a] * M.room);
    const shiny = k && SHINE[k.finish];
    if (shiny) {
      const h = [s[0] - d[0], s[1] - d[1], s[2] - d[2]],
        hl = Math.hypot(...h),
        nh = Math.max(0, (n[0] * h[0] + n[1] * h[1] + n[2] * h[2]) / hl);
      const edge = (1 - Math.max(0, -(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]))) ** 5;
      const shine = (lit > 0 ? nh ** 30 * shiny : 0) + edge * 0.12 * room[0];
      for (let a = 0; a < 3; a++) c[a] += shine;
    }
  }

  for (let y; (y = Atomics.add(rows, 0, 1)) < H;)
    for (let x = 0; x < W; x++) {
      const own = [0, 0, 0, 0],
        color = [0, 0, 0],
        at = y * W + x;
      let sum = 0,
        squares = 0;
      seed = Math.imul(at + 1, 0x9e3779b1);
      for (let i = 0; i < 6; i++) shift[i] = rnd();
      for (let i = 0; i < samples; i++) {
        turnNo = i;
        const [jx, jy] = pair(4);
        const px = (((x + jx) / W) * 2 - 1) * lens * (W / H),
          py = (1 - ((y + jy) / H) * 2) * lens;
        let d = [0, 1, 2].map((a) => -back[a] + right[a] * px + over[a] * py);
        const l = Math.hypot(...d);
        d = d.map((v) => v / l);
        const mix = look(eye, d, 0);
        for (let a = 0; a < 3; a++) {
          own[a] += (first.own[a] * (1 - mix)) / samples;
          color[a] += (Math.min(1.5, c[a]) * (1 - mix)) / samples;
        }
        own[3] += (M.paper * mix) / samples;
        const bright = c[1] / Math.max(0.01, first.own[1]);
        sum += bright / samples;
        squares += (bright * bright) / samples;
        if (!i) seen.facts.set([...first.n, ...first.p, first.part], at * 8);
        else if (seen.facts[at * 8 + 6] !== first.part) seen.facts[at * 8 + 6] = -2; // an edge, which its samples already blend
      }
      seen.own.set(own, at * 4);
      seen.light.set(
        color.map((v, a) => v / Math.max(1e-3, own[a])),
        at * 3,
      );
      seen.facts[at * 8 + 7] = Math.max(0, squares - sum * sum) / samples;
    }
  parentPort!.postMessage("done");
}
