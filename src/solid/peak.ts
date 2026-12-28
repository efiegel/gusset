// Reads one round's answer: where the stress peaks, how high it could be elsewhere, and whether it's settled.
import type { Washer } from "./loads.ts";
import type { Found } from "./look.ts";
import { dot } from "../language/shapes.ts";
import type { Mesh } from "./shape.ts";
import type { Risk } from "./sizes.ts";
import type { Onto } from "./surface.ts";
import { mises, type Answer } from "./solve.ts";

/**
 * How much higher the true stress at a node could be. Measured on 11 real parts against meshes 8 times as fine: of the nodes that read at least 0.7 of the
 * peak, about 99 in 100 were within the first two, and those that read near the peak already were closer. The last is for a round edge that the mesh doesn't
 * follow, whose small false kinks read up to a tenth too high or low.
 */
const room = (top: number, read: number, doubt: number, size: number, bend: number) =>
  top *
  (0.2 * Math.min(1, size) * Math.min(1, (1.1 - read / top) / 0.3) +
    0.3 * Math.min(doubt / top, 1) +
    0.1 * Math.min(1, Math.max(0, bend - SMOOTH)));
const STEP = 3; // toward a sharp corner, tets get this much smaller at a time
const KINK = Math.cos(0.05); // about 3 degrees
const SMOOTH = 0.45; // radians: tets this fine follow a curve well, about 14 to a full circle

/**
 * Brings `f` up to date with one more round, and gives the places that need a closer look, the peak among them. `fine` keeps the size of the tets around the peak, round by
 * round. `current` is the size of the tets at each node, and `coarse` the size that the first mesh was asked for.
 */
export function judge(
  f: Found,
  fine: number[],
  m: Mesh,
  a: Answer,
  near: ReturnType<typeof corners>,
  { keep, current, coarse }: { keep: number; current: Float64Array; coarse: number },
): { risks: Risk[]; /** where the peak is */ node: number } {
  const p = peak(m, a, near, keep),
    before = f.rounds.at(-1),
    round = f.rounds.push(p.top),
    risks: Risk[] = [];
  Object.assign(f, { peak: p.top, at: p.at, corner: p.corner, clamped: p.clamped });
  // Anywhere that might be the peak gets a closer look, not just the place that is
  let might = 0,
    sum = 0,
    count = 0;
  /** Half the size, or as fine as a curve there needs. */
  const finerAt = (n: number) => current[n] * Math.min(0.5, SMOOTH / 1.5 / (near.bend[n] || 1e-9));
  for (const n of near.skin) {
    const h = current[n];
    if (near.sharp[n] === 1 && !near.under[n] && h > 0.7 * keep) {
      // Tets this big can't show the stress that's `keep` away from a sharp corner. The corner itself reads what's truly about 0.6 of
      // a tet away (measured), and stress near a square corner falls with the distance to the power of 0.45 (Williams, 1952)
      const could = (mises(a.stress, n * 6) + 0.5 * a.doubt[n]) * ((0.6 * h) / keep) ** 0.45;
      if (could > p.top) {
        might = Math.max(might, could);
        risks.push({ node: n, risk: could / p.top, size: Math.max(0.35 * keep, h / STEP) });
      }
    }
    if (near.far[n] < keep) continue;
    const s = mises(a.stress, n * 6),
      could = s + room(p.top, s, a.doubt[n], current[n] / coarse, near.bend[n]);
    might = Math.max(might, could);
    if (s > 0.95 * p.top) {
      sum += current[n];
      count++;
    }
    if (could > p.top) risks.push({ node: n, risk: could / p.top, size: finerAt(n) });
  }
  risks.push({
    node: p.node,
    risk: Infinity,
    size: Math.min(finerAt(p.node), near.far[p.node] > 2 * keep ? Infinity : Math.max(0.35 * keep, current[p.node] / STEP)),
  }); // and the peak itself, always
  const here = count ? sum / count : current[p.node];
  fine.push(here);
  // Settled: nowhere else could be much higher, and the peak held still while the mesh around it really got finer.
  // An answer that nobody looked at more closely holds still too
  const still = (rounds: number, within: number, finer: number) => {
    const r = f.rounds.slice(-1 - rounds);
    return r.length > rounds && Math.max(...r) / Math.min(...r) < 1 + within && here < finer * fine.at(-1 - rounds)!;
  };
  // Next to a sharp corner, where stress falls off steeply, the mesh has to be finer than the distance it's read at, and one quiet round isn't enough
  const open = near.far[p.node] > 2 * keep;
  f.settled =
    round > 2 &&
    might < 1.1 * p.top &&
    (open || here < 0.7 * keep) &&
    ((open && still(1, 0.03, 0.8)) || still(2, 0.05, 0.6) || still(3, 0.02, Infinity) || still(2, 0.005, Infinity));
  f.upTo = f.settled ? p.top : Math.max(might, p.top * (1 + (before ? Math.abs(p.top / before - 1) : 0.25)));
  return { risks, node: p.node };
}

/** The angle between two directions, in radians. */
const turn = (a: number[], b: number[]) => Math.acos(Math.min(1, dot(a, b)));

/** How a six-node triangle's points change along its two sides, at each of its corners and mid-sides. */
const ALONG = [
  [0, 0],
  [1, 0],
  [0, 1],
  [0.5, 0],
  [0.5, 0.5],
  [0, 0.5],
].map(([u, v]) => {
  const c = 1 - u - v;
  return [
    [1 - 4 * c, 4 * u - 1, 0, 4 * (c - u), 4 * v, -4 * v],
    [1 - 4 * c, 0, 4 * v - 1, -4 * u, 4 * u, 4 * (c - v)],
  ];
});

/**
 * The nodes on the part's skin. `far` is how far each is from a sharp inner corner or the rim of a support, where stress has no true answer. `bend` is
 * how much the surface turns there from one side of a tet to the other, in radians. If that's a lot, the mesh doesn't have the part's true shape. Under a washer,
 * `far` is short too: a bolt squeezes and bears on the metal there, and that's judged by the usual rules for bolts.
 */
export function corners(
  m: Mesh,
  held: number[],
  keep: number,
  onto: (Onto | undefined)[] = [],
  loaded: Set<number> = new Set(),
  washers: Washer[] = [],
) {
  const { xyz, skins } = m,
    count = xyz.length / 3,
    bend = new Float64Array(count),
    on: { face: number; out: number[]; mid: number[]; weight: number }[][] = [],
    P = (n: number) => [xyz[n * 3], xyz[n * 3 + 1], xyz[n * 3 + 2]];
  skins.forEach((s, face) => {
    for (let i = 0; i < s.length; i += 6) {
      // Which way is out at each node, by the true curve: flat pieces would make a rough mesh's fillets look like corners
      const Q = [0, 1, 2, 3, 4, 5].map((j) => P(s[i + j])),
        mid = [0, 1, 2].map((k) => (Q[3][k] + Q[4][k] + Q[5][k]) / 3),
        outs = ALONG.map(([A, B]) => {
          let a = 0,
            b = 0,
            c = 0,
            d = 0,
            e = 0,
            f = 0;
          for (let n = 0; n < 6; n++) {
            const [x, y, z] = Q[n];
            a += A[n] * x;
            b += A[n] * y;
            c += A[n] * z;
            d += B[n] * x;
            e += B[n] * y;
            f += B[n] * z;
          }
          const u = b * f - c * e,
            v = c * d - a * f,
            w = a * e - b * d,
            l = Math.sqrt(u * u + v * v + w * w);
          return [u / l, v / l, w / l];
        });
      // Stress gathers in a hollow, and on the outside of a shaft, but not on an edge that's only rounded a little. A rough curve does less harm there
      const hollow = [3, 4, 5].some(
          (j) =>
            dot(
              outs[j],
              [0, 1, 2].map((k) => 2 * Q[j][k] - Q[j - 3][k] - Q[(j - 2) % 3][k]),
            ) <
            -1e-6 * Math.abs(Q[0][0] - Q[1][0]) - 1e-9,
        ),
        turns = [0, 1, 2].map((j) => turn(outs[j], outs[(j + 1) % 3])),
        round = Math.min(...turns.map((v, j) => Math.hypot(...Q[j].map((w, k) => w - Q[(j + 1) % 3][k])) / (v + 1e-9))), // about its radius
        weight = hollow ? 1 : Math.min(1, Math.max(0.3, round / (2 * keep))),
        most = weight * Math.max(...turns);
      for (let j = 0; j < 6; j++) {
        const n = s[i + j];
        (on[n] ??= []).push({ face, out: outs[j], mid, weight });
        if (most > bend[n]) bend[n] = most;
      }
    }
  });
  const skin: number[] = [],
    sharp = new Uint8Array(count),
    fixed = new Set(held);
  on.forEach((list, n) => {
    skin.push(n);
    for (const a of list)
      for (const b of list)
        if (a !== b && a.face === b.face) bend[n] = Math.max(bend[n], turn(a.out, b.out) * Math.max(a.weight, b.weight));
    const p = P(n),
      grip = list.some((t) => fixed.has(t.face));
    if (grip) {
      sharp[n] = list.some((t) => !fixed.has(t.face)) ? 1 : 2;
      return;
    }
    if (list.every((t) => t.face === list[0].face)) return;
    // Where two faces meet, their true surfaces say whether there's a kink, however slight. Stress has no true answer there either, if it's an inner one
    const outs = list.map((t) => {
      const o = onto[t.face]?.out(p);
      return o && (dot(o, t.out) < 0 ? o.map((v) => -v) : o);
    });
    if (
      list.some((a, i) =>
        list.some((b, j) => {
          if (a.face === b.face) return false;
          const u = outs[i] ?? a.out,
            v = outs[j] ?? b.out;
          // A push along the surface that stops short, where the surface goes on smoothly, has no true answer either
          if (dot(u, v) > (outs[i] && outs[j] ? KINK : 0.94)) return loaded.has(a.face) !== loaded.has(b.face);
          // Along the second face, away from the edge: if that leads out of the first one, it's an inner corner
          const d = b.mid.map((w, k) => w - p[k]),
            h = dot(d, v),
            e = d.map((w, k) => w - h * v[k]);
          return dot(u, e) > 0.02 * Math.hypot(...e);
        }),
      )
    )
      sharp[n] = 1;
  });
  // The sharp edges themselves, as short straight pieces, sorted into a grid
  const step = keep * 2,
    cell = (p: number[]) => p.map((v) => Math.floor(v / step)),
    grid = new Map<string, number[][]>(),
    done = new Set<string>();
  for (const s of skins)
    for (let i = 0; i < s.length; i += 6)
      for (const [a, b, c] of [
        [0, 3, 1],
        [1, 4, 2],
        [2, 5, 0],
      ])
        for (const [p, q] of [
          [s[i + a], s[i + b]],
          [s[i + b], s[i + c]],
        ]) {
          if (!sharp[p] || !sharp[q] || !sharp[s[i + b]]) continue;
          const key = p < q ? `${p},${q}` : `${q},${p}`;
          if (done.has(key)) continue;
          done.add(key);
          const A = P(p),
            B = P(q),
            low = cell(A.map((v, k) => Math.min(v, B[k]) - keep)),
            high = cell(A.map((v, k) => Math.max(v, B[k]) + keep));
          for (let x = low[0]; x <= high[0]; x++)
            for (let y = low[1]; y <= high[1]; y++)
              for (let z = low[2]; z <= high[2]; z++) {
                const k = `${x},${y},${z}`;
                if (!grid.has(k)) grid.set(k, []);
                grid.get(k)!.push([...A, ...B]);
              }
        }
  const far = new Float64Array(count).fill(Infinity);
  for (const n of skin) {
    if (sharp[n]) {
      far[n] = 0;
      continue;
    }
    const p = P(n);
    for (const g of grid.get(cell(p).join()) ?? []) {
      const d = [g[3] - g[0], g[4] - g[1], g[5] - g[2]],
        r = [p[0] - g[0], p[1] - g[1], p[2] - g[2]],
        t = Math.max(0, Math.min(1, (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1)));
      far[n] = Math.min(far[n], Math.hypot(r[0] - t * d[0], r[1] - t * d[1], r[2] - t * d[2]));
    }
  }
  const under = new Uint8Array(count);
  for (const { at, way, r } of washers)
    for (const n of skin) {
      const v = P(n).map((w, k) => w - at[k]),
        h = dot(v, way),
        off = Math.hypot(...v.map((w, k) => w - h * way[k]));
      if (Math.abs(h) > 2 * r || off > 2 * r) continue;
      far[n] = Math.min(far[n], (keep * off) / r);
      if (off < r) under[n] = 1;
    }
  return { skin, far, sharp, bend, under };
}

/** The most stress on the skin that's at least `keep` from a sharp corner. Between nodes, it's read exactly that far away. */
function peak(m: Mesh, a: Answer, { skin, far, sharp, under }: ReturnType<typeof corners>, keep: number) {
  let top = 0,
    node = skin[0],
    at = [0, 0, 0],
    /** The most in a sharp corner or beside it. */ left = { at: [0, 0, 0], reads: 0 },
    clamped = 0;
  const P = (n: number) => Array.from(m.xyz.subarray(n * 3, n * 3 + 3)),
    S = (n: number) => mises(a.stress, n * 6);
  for (const n of skin) {
    const s = S(n);
    if (far[n] >= keep) {
      if (s > top) {
        top = s;
        node = n;
        at = P(n);
      }
    } else if (under[n]) clamped = Math.max(clamped, s);
    else if (sharp[n] !== 2 && s > left.reads) left = { at: P(n), reads: s };
  }
  for (const s of m.skins)
    for (let i = 0; i < s.length; i += 6)
      for (const [p, q, r] of [
        [0, 3, 1],
        [1, 4, 2],
        [2, 5, 0],
      ])
        for (const [x, y] of [
          [s[i + p], s[i + q]],
          [s[i + q], s[i + r]],
        ]) {
          if (far[x] < keep === far[y] < keep || !Number.isFinite(far[x] + far[y])) continue;
          const t = (keep - far[x]) / (far[y] - far[x]),
            v = S(x) + t * (S(y) - S(x));
          if (v > top) {
            top = v;
            node = far[x] < keep ? y : x;
            at = P(x).map((c, k) => c + t * (P(y)[k] - c));
          }
        }
  return { top, node, at, corner: left.reads > top * 1.02 ? { ...left, within: keep } : undefined, clamped };
}
