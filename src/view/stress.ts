// Draws a solved test as a PNG: the whole part, and a close-up of where the stress peaks, colored from none to the peak.
import { add, cross, dot, size, times, unit, type Point } from "../language/shapes.ts";
import type { Look } from "../solid/look.ts";
import { png } from "./png.js";

const RAMP = [
    [44, 72, 140],
    [52, 140, 176],
    [118, 190, 140],
    [240, 214, 92],
    [232, 126, 48],
    [178, 24, 38],
  ],
  PAPER = [250, 250, 248],
  INK = [40, 44, 52];
const color = (t: number) => {
  const x = Math.max(0, Math.min(0.99999, t)) * (RAMP.length - 1),
    i = Math.floor(x);
  return RAMP[i].map((v, k) => v + (RAMP[i + 1][k] - v) * (x - i));
};

/** Just the letters that a scale needs: 5 wide and 7 tall, a row in each number. */
const LETTERS: Record<string, number[]> = {
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 2, 4, 8, 31],
  3: [31, 2, 4, 2, 1, 17, 14],
  4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14],
  6: [6, 8, 16, 30, 17, 17, 14],
  7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 2, 12],
  ".": [0, 0, 0, 0, 0, 12, 12],
  M: [17, 27, 21, 21, 17, 17, 17],
  P: [30, 17, 17, 30, 16, 16, 16],
  a: [0, 0, 14, 1, 15, 17, 15],
  k: [16, 16, 18, 20, 24, 20, 18],
  s: [0, 0, 15, 16, 14, 1, 30],
  i: [4, 0, 12, 4, 4, 4, 14],
  " ": [0, 0, 0, 0, 0, 0, 0],
};

/** `which` is one of the solved cases. `label` writes a stress out. */
export function picture({ skin, found }: Look, which: number, label: (v: number) => string, { mesh = false, side = 700 } = {}): Buffer {
  const S = 2,
    W = side * 2 * S,
    H = side * S,
    rgb = new Float32Array(W * H * 3),
    depth = new Float32Array(W * H),
    { points: p, triangles: t } = skin,
    stress = skin.stress[which]!,
    { at: peak, peak: top } = found[which],
    P = (i: number): Point => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  for (let i = 0; i < rgb.length; i++) rgb[i] = PAPER[i % 3];
  // Look from the corner that faces the peak best, with nothing in the way
  const low = [0, 1, 2].map((k) => {
      let v = Infinity;
      for (let i = k; i < p.length; i += 3) v = Math.min(v, p[i]);
      return v;
    }),
    high = [0, 1, 2].map((k) => {
      let v = -Infinity;
      for (let i = k; i < p.length; i += 3) v = Math.max(v, p[i]);
      return v;
    }),
    middle = times(add(low, high), 0.5),
    span = size(add(high, low, -1));
  let near = 0,
    far = Infinity;
  for (let i = 0; i < t.length; i += 3) {
    const d = size(add(P(t[i]), peak, -1));
    if (d < far) {
      far = d;
      near = i;
    }
  }
  const outward = (i: number) => unit(cross(add(P(t[i + 1]), P(t[i]), -1), add(P(t[i + 2]), P(t[i]), -1))),
    out = outward(near);
  const blocked = (d: Point) => {
    const from = add(add(peak, out, 1e-3 * span), d, 1e-3 * span);
    for (let i = 0; i < t.length; i += 3) {
      const a = P(t[i]),
        e = add(P(t[i + 1]), a, -1),
        f = add(P(t[i + 2]), a, -1),
        h = cross(d, f),
        k = dot(e, h);
      if (Math.abs(k) < 1e-12) continue;
      const s = add(from, a, -1),
        u = dot(s, h) / k,
        q = cross(s, e),
        v = dot(d, q) / k;
      if (u >= 0 && v >= 0 && u + v <= 1 && dot(f, q) / k > 0) return true;
    }
    return false;
  };
  const ways = [-1, 1]
    .flatMap((x) => [-1, 1].flatMap((y) => [-0.55, 0.65].map((z) => unit([0.75 * x, y, z]))))
    .map((d) => ({ d, good: dot(d, out) - (blocked(d) ? 2 : 0) + 0.15 * d[2] }))
    .sort((a, b) => b.good - a.good);
  const eye = ways[0].d,
    right = unit(cross([0, 0, 1], eye)),
    up = cross(eye, right),
    light = unit(add(add(eye, up, 0.6), right, -0.35));

  const panel = (left: number, center: Point, wide: number, lines: number) => {
    const scale = (0.86 * side * S) / wide,
      put = (q: Point) => {
        const d = add(q, center, -1);
        return [left + (side * S) / 2 + (left ? 0 : 0.07 * side * S) + dot(d, right) * scale, H / 2 - dot(d, up) * scale, dot(d, eye)];
      };
    const spots = Array.from({ length: p.length / 3 }, (_, i) => put(P(i)));
    for (let y = 0; y < H; y++) depth.fill(-Infinity, y * W + left, y * W + left + side * S);
    for (let i = 0; i < t.length; i += 3) {
      const n = outward(i),
        bright = 0.62 + 0.42 * Math.max(0, dot(n, light));
      if (dot(n, eye) < -0.2) continue;
      const [a, b, c] = [spots[t[i]], spots[t[i + 1]], spots[t[i + 2]]],
        area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (!area) continue;
      const x0 = Math.max(left, Math.floor(Math.min(a[0], b[0], c[0]))),
        x1 = Math.min(left + side * S - 1, Math.ceil(Math.max(a[0], b[0], c[0]))),
        y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))),
        y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const v = ((x + 0.5 - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y + 0.5 - a[1])) / area,
            w = ((b[0] - a[0]) * (y + 0.5 - a[1]) - (x + 0.5 - a[0]) * (b[1] - a[1])) / area;
          if (v < 0 || w < 0 || v + w > 1) continue;
          const z = a[2] + v * (b[2] - a[2]) + w * (c[2] - a[2]),
            o = y * W + x;
          if (z <= depth[o]) continue;
          depth[o] = z;
          const q = color((stress[t[i]] * (1 - v - w) + stress[t[i + 1]] * v + stress[t[i + 2]] * w) / top);
          for (let k = 0; k < 3; k++) rgb[o * 3 + k] = Math.min(255, q[k] * bright);
        }
    }
    if (lines)
      for (let i = 0; i < t.length; i += 12) {
        // four small triangles for each side of a tet: its rim is 0 3 1 4 2 5
        const n = outward(i + 9),
          [q0, q3, q5, q1, q4, , q2] = t.subarray(i, i + 9);
        if (dot(n, eye) <= 0) continue;
        for (const [g, h] of [
          [q0, q3],
          [q3, q1],
          [q1, q4],
          [q4, q2],
          [q2, q5],
          [q5, q0],
        ]) {
          const a = spots[g],
            b = spots[h],
            steps = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])));
          if (Math.max(a[0], b[0]) < left || Math.min(a[0], b[0]) >= left + side * S) continue;
          for (let s = 0; s <= steps; s++) {
            const f = s / (steps || 1),
              x = Math.round(a[0] + f * (b[0] - a[0])),
              y = Math.round(a[1] + f * (b[1] - a[1])),
              o = y * W + x;
            if (x < left || x >= left + side * S || y < 0 || y >= H || a[2] + f * (b[2] - a[2]) < depth[o] - 0.004 * wide) continue;
            for (let k = 0; k < 3; k++) rgb[o * 3 + k] += (INK[k] - rgb[o * 3 + k]) * lines;
          }
        }
      }
    return put;
  };
  const wide = Math.max(
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
      const c = add([i & 1 ? high[0] : low[0], i & 2 ? high[1] : low[1], i & 4 ? high[2] : low[2]], middle, -1);
      return 2 * Math.max(Math.abs(dot(c, right)), Math.abs(dot(c, up)));
    }),
  );
  const put = panel(0, middle, wide * 1.2, mesh ? 0.35 : 0),
    close = Math.max(0.16 * wide, 24 * Math.sqrt(size(cross(add(P(t[near + 1]), P(t[near]), -1), add(P(t[near + 2]), P(t[near]), -1)))));
  panel(side * S, peak, Math.min(close, wide * 0.6), 0.45);
  const dot1 = (x: number, y: number, c: number[]) => {
    if (x >= 0 && x < W && y >= 0 && y < H) for (let k = 0; k < 3; k++) rgb[(Math.round(y) * W + Math.round(x)) * 3 + k] = c[k];
  };
  const ring = (x: number, y: number, r: number) => {
    for (let a = 0; a < 6.29; a += 0.3 / r)
      for (let w = -1.5; w <= 1.5; w += 0.5) dot1(x + (r + w) * Math.cos(a), y + (r + w) * Math.sin(a), INK);
  };
  const [x, y] = put(peak);
  ring(x, y, 20 * S);
  ring(side * 1.5 * S, H / 2, 20 * S);
  for (let v = 0; v < H; v++) for (let w = -1; w < 1; w++) dot1(side * S + w, v, [214, 214, 210]);
  // The scale
  const write = (text: string, x: number, y: number, big: number) => {
    for (const c of text) {
      LETTERS[c]?.forEach((row, j) => {
        for (let i = 0; i < 5; i++)
          if (row & (16 >> i)) for (let a = 0; a < big; a++) for (let b = 0; b < big; b++) dot1(x + i * big + a, y + j * big + b, INK);
      });
      x += 6 * big;
    }
  };
  for (let v = 0; v < 260 * S; v++) for (let w = 0; w < 14 * S; w++) dot1(20 * S + w, H - 30 * S - v, color(v / (260 * S)));
  for (const f of [0, 0.5, 1]) write(label(top * f), 40 * S, H - 30 * S - f * 260 * S - 7, 2 * S);
  const small = new Uint8Array(side * 2 * side * 3);
  for (let v = 0; v < side; v++)
    for (let u = 0; u < side * 2; u++)
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) s += rgb[((v * S + a) * W + u * S + b) * 3 + k];
        small[(v * side * 2 + u) * 3 + k] = s / S / S;
      }
  return png(small, side * 2, side);
}
