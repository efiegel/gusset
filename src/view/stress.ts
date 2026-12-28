// Draws a solved test as a PNG: the whole part, and a close-up of where the stress peaks, colored from none to the peak.
import { add, cross, dot, size, times, unit, type Point } from "../language/shapes.ts";
import type { Look } from "../solid/look.ts";
import { png } from "./png.ts";

const RAMP = [
    [214, 227, 232],
    [128, 189, 191],
    [240, 196, 84],
    [222, 120, 51],
    [150, 28, 43],
  ], // as on the 3D page
  PAPER = [246, 248, 249],
  INK = [40, 48, 56];
const color = (t: number) => {
  const x = Math.max(0, Math.min(0.99999, t)) * (RAMP.length - 1),
    i = Math.floor(x);
  return RAMP[i].map((v, k) => v + (RAMP[i + 1][k] - v) * (x - i));
};

/** Part of an ellipse, from one angle to another in degrees. 0 is to the right, and 90 is down. */
const arc = (x: number, y: number, rx: number, ry: number, from: number, to: number) =>
  Array.from({ length: 17 }, (_, i) => {
    const a = ((from + ((to - from) * i) / 16) * Math.PI) / 180;
    return [x + rx * Math.cos(a), y + ry * Math.sin(a)];
  });
/** Just the letters that a scale needs, as lines for a round pen: how wide each is, and its strokes. y goes down from 0 to 10. */
const LETTERS: Record<string, [wide: number, strokes: number[][][]]> = {
  0: [6, [arc(3, 5, 3, 5, 0, 360)]],
  1: [
    6,
    [
      [
        [1, 2],
        [3.4, 0],
        [3.4, 10],
      ],
    ],
  ],
  2: [6, [[...arc(3, 3, 2.8, 3, -170, 25), [0.2, 10], [6, 10]]]],
  3: [6, [[...arc(2.9, 2.5, 2.5, 2.5, -160, 90), ...arc(2.9, 7.4, 2.9, 2.6, -90, 160)]]],
  4: [
    6,
    [
      [
        [4.6, 10],
        [4.6, 0],
        [0, 7],
        [6.2, 7],
      ],
    ],
  ],
  5: [6, [[[5.4, 0], [1, 0], [0.6, 4.6], ...arc(2.9, 6.8, 3, 3.2, -130, 150)]]],
  6: [
    6,
    [
      arc(3, 6.8, 2.9, 3.2, 0, 360),
      [
        [4.6, 0],
        [0.5, 5.4],
      ],
    ],
  ],
  7: [
    6,
    [
      [
        [0, 0],
        [6, 0],
        [2, 10],
      ],
    ],
  ],
  8: [6, [arc(3, 2.4, 2.4, 2.4, 0, 360), arc(3, 7.3, 2.9, 2.7, 0, 360)]],
  9: [
    6,
    [
      arc(3, 3.2, 2.9, 3.2, 0, 360),
      [
        [5.5, 4.6],
        [1.4, 10],
      ],
    ],
  ],
  ".": [
    1,
    [
      [
        [0.5, 10],
        [0.5, 10],
      ],
    ],
  ],
  M: [
    8,
    [
      [
        [0, 10],
        [0, 0],
        [4, 7],
        [8, 0],
        [8, 10],
      ],
    ],
  ],
  P: [6, [[[0, 10], [0, 0], [3, 0], ...arc(3, 2.8, 2.8, 2.8, -90, 90), [0, 5.6]]]],
  a: [
    5,
    [
      arc(2.4, 6.9, 2.4, 3.1, 0, 360),
      [
        [4.9, 3.8],
        [4.9, 10],
      ],
    ],
  ],
  k: [
    5,
    [
      [
        [0, 0],
        [0, 10],
      ],
      [
        [4.6, 3.8],
        [0, 7.4],
      ],
      [
        [1.6, 6.2],
        [5, 10],
      ],
    ],
  ],
  s: [4.6, [[...arc(2.3, 5.4, 2, 1.6, -20, -270), ...arc(2.3, 8.5, 2.2, 1.5, -90, 160)]]],
  i: [
    0.6,
    [
      [
        [0.3, 3.8],
        [0.3, 10],
      ],
      [
        [0.3, 1],
        [0.3, 1],
      ],
    ],
  ],
  " ": [2, []],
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

  // Triangles that hardly turn from one to the next are a curve, and look smooth
  const around = new Map<string, Point[]>(),
    corner = (i: number) => `${p[i * 3].toFixed(3)},${p[i * 3 + 1].toFixed(3)},${p[i * 3 + 2].toFixed(3)}`;
  for (let i = 0; i < t.length; i += 3)
    for (const j of t.subarray(i, i + 3)) around.set(corner(j), [...(around.get(corner(j)) ?? []), outward(i)]);
  const smooth = (j: number, n: Point) =>
    unit((around.get(corner(j)) ?? []).filter((o) => dot(o, n) > 0.8).reduce((s, o) => add(s, o), times(n, 1e-6)));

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
        bright = [...t.subarray(i, i + 3)].map((j) => 0.66 + 0.4 * Math.max(0, dot(smooth(j, n), light)));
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
          for (let k = 0; k < 3; k++) rgb[o * 3 + k] = Math.min(255, q[k] * (bright[0] * (1 - v - w) + bright[1] * v + bright[2] * w));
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
  for (let v = 0; v < H; v++) for (let w = -1; w < 1; w++) dot1(side * S + w, v, [223, 228, 232]);
  // The scale
  const write = (text: string, x: number, y: number, tall: number) => {
    const per = tall / 10,
      pen = 0.062 * tall;
    for (const c of text) {
      const [wide, strokes] = LETTERS[c] ?? LETTERS[" "];
      for (const line of strokes)
        for (const [i, b] of line.entries()) {
          const [ax, ay, bx, by] = [...(line[i - 1] ?? b), ...b].map((v, k) => (k % 2 ? y : x) + v * per);
          for (let v = Math.floor(Math.min(ay, by) - pen - 1); v <= Math.max(ay, by) + pen + 1; v++)
            for (let u = Math.floor(Math.min(ax, bx) - pen - 1); u <= Math.max(ax, bx) + pen + 1; u++) {
              const f = Math.max(0, Math.min(1, ((u - ax) * (bx - ax) + (v - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1))),
                away = Math.hypot(u - ax - f * (bx - ax), v - ay - f * (by - ay)),
                ink = Math.max(0, Math.min(1, pen + 0.5 - away)),
                o = (v * W + u) * 3;
              for (let k = 0; k < 3; k++) rgb[o + k] = Math.min(rgb[o + k], PAPER[k] + (INK[k] - PAPER[k]) * ink);
            }
        }
      x += (wide + 2.2) * per;
    }
  };
  for (let v = 0; v < 260 * S; v++) for (let w = 0; w < 8 * S; w++) dot1(24 * S + w, H - 30 * S - v, color(v / (260 * S)));
  for (const f of [0, 0.5, 1]) write(label(top * f), 40 * S, H - 30 * S - f * 260 * S - 5 * S, 10.5 * S);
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
