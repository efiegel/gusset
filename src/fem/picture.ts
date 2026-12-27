// Draws the solved cases as one PNG, for whoever can't open the 3D page: bent shapes, colored by strength used or bending.
import type { Ready } from "./model.ts";
import type { Stood } from "./results.ts";
import { png } from "../view/png.ts";

/** A place on the picture, with how near it is if that matters. */
type Spot = number[];
type Color = number[];
/** Left, top, right and bottom. */
type Panel = number[];

const RAMP = [
  [214, 226, 233],
  [127, 188, 190],
  [240, 196, 83],
  [222, 119, 51],
  [150, 28, 44],
];
const pick = (t: number): Color => {
  t = Math.max(0, Math.min(0.99999, t)) * 4;
  const i = Math.floor(t);
  return RAMP[i].map((v, k) => v + (RAMP[i + 1][k] - v) * (t - i));
};

/** One panel for each of `runs`, left to right and then down. `show` is "bending" or "strength". Returns { file, wide }. */
export function picture(m: Ready, runs: Stood[], show: "bending" | "strength") {
  const wide = Math.ceil(Math.sqrt(runs.length)),
    tall = Math.ceil(runs.length / wide),
    S = 2,
    size = Math.min(700, Math.floor(1600 / wide)),
    W = size * wide,
    H = size * tall,
    big = new Uint8Array(W * S * H * S * 3).fill(250);
  const fill = (pts: Spot[], [r, g, b]: Color, box: Panel) => {
    // a convex shape
    const y0 = Math.max(box[1], Math.floor(Math.min(...pts.map((p) => p[1])))),
      y1 = Math.min(box[3] - 1, Math.ceil(Math.max(...pts.map((p) => p[1]))));
    for (let y = y0; y <= y1; y++) {
      let a = Infinity,
        z = -Infinity;
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length],
          c = y + 0.5;
        if (p[1] <= c !== q[1] <= c) {
          const x = p[0] + ((q[0] - p[0]) * (c - p[1])) / (q[1] - p[1]);
          a = Math.min(a, x);
          z = Math.max(z, x);
        }
      });
      for (let x = Math.max(box[0], Math.round(a)); x < Math.min(box[2], Math.round(z)); x++) {
        const i = (y * W * S + x) * 3;
        big[i] = r;
        big[i + 1] = g;
        big[i + 2] = b;
      }
    }
  };
  const line = (p: Spot, q: Spot, w: number, color: Color, box: Panel) => {
    const d = [q[0] - p[0], q[1] - p[1]],
      l = Math.hypot(...d) || 1,
      n = [(-d[1] / l) * (w / 2), (d[0] / l) * (w / 2)],
      e = [(d[0] / l) * w * 0.25, (d[1] / l) * w * 0.25];
    fill(
      [
        [p[0] + n[0] - e[0], p[1] + n[1] - e[1]],
        [q[0] + n[0] + e[0], q[1] + n[1] + e[1]],
        [q[0] - n[0] + e[0], q[1] - n[1] + e[1]],
        [p[0] - n[0] - e[0], p[1] - n[1] - e[1]],
      ],
      color,
      box,
    );
  };
  const low = [0, 1, 2].map((k) => Math.min(...m.nodes.map((p) => p[k]))),
    high = [0, 1, 2].map((k) => Math.max(...m.nodes.map((p) => p[k]))),
    mid = low.map((v, k) => (v + high[k]) / 2),
    span = Math.hypot(...low.map((v, k) => high[k] - v)) || 1,
    tops: number[] = [];
  const [ca, sa, ct, st] = [Math.cos(-0.65), Math.sin(-0.65), Math.cos(0.3), Math.sin(0.3)];
  runs.forEach((r, n) => {
    const X = (n % wide) * size * S,
      Y = Math.floor(n / wide) * size * S,
      box = [X, Y, X + size * S, Y + size * S],
      k = (0.8 * size * S) / span,
      most = Math.max(...r.moved.map((u) => Math.hypot(u[0], u[1], u[2])), 1e-9),
      times = (span * 0.05) / most;
    const put = (p: Spot, u?: number[]): Spot => {
      const q = p.map((v, d) => v + (u ? u[d] * times : 0)),
        [x, y, z] = m.up[2] ? q.map((v, d) => v - mid[d]) : [q[0] - mid[0], mid[2] - q[2], q[1] - mid[1]];
      return [
        X + (size * S) / 2 + k * (ca * x + sa * y),
        Y + (size * S) / 2 - k * (-sa * st * x + ca * st * y + ct * z),
        sa * ct * x - ca * ct * y + st * z,
      ];
    };
    const used = (i: number) => r.beams[i].stress / (m.beams[i].part.material.strength * m.beams[i].part.keep),
      value = (i: number) => (show === "bending" ? r.beams[i].bend : used(i)),
      sheet = (i: number) => (show === "bending" ? undefined : r.plates[i].use / m.plates[i].part.keep);
    const top = Math.max(1e-12, ...m.beams.map((_, i) => value(i)), ...m.plates.map((_, i) => sheet(i) ?? 0)),
      P = m.nodes.map((p, i) => put(p, r.moved[i]));
    tops.push(top);
    if (n % wide) line([X, Y], [X, Y + size * S], 2, [221, 215, 202], box);
    if (n >= wide) line([X, Y], [X + size * S, Y], 2, [221, 215, 202], box);
    for (const b of m.beams) line(put(m.nodes[b.ends[0]]), put(m.nodes[b.ends[1]]), 2, [205, 200, 190], box); // where it was before it bent
    const all = [
      ...m.beams.map((b, i) => [(P[b.ends[0]][2] + P[b.ends[1]][2]) / 2, 0, i]),
      ...m.plates.map((p, i) => [p.corners.reduce((s, c) => s + P[c][2] / 4, 0), 1, i]),
    ].sort((a, b) => a[0] - b[0]);
    for (const [, kind, i] of all)
      if (kind)
        fill(
          m.plates[i].corners.map((c) => P[c]),
          ((v) => (v === undefined ? [217, 212, 198] : pick(v / top)))(sheet(i)),
          box,
        );
      else {
        const [p, q] = m.beams[i].ends.map((e) => P[e]),
          w = Math.max(5 * S, Math.min(14 * S, m.beams[i].deep * k * 0.3));
        line(p, q, w + 2 * S, [38, 35, 30], box);
        line(p, q, w, pick(value(i) / top), box);
      }
    // Green marks touch. Red ones have lifted: a foot off the floor, or a part off what it rested on.
    r.feet.forEach((f) => {
      const [x, y] = P[f.node],
        c = f.open ? [200, 30, 30] : [28, 122, 74];
      fill(
        [
          [x, y + 4 * S],
          [x + 8 * S, y + 18 * S],
          [x - 8 * S, y + 18 * S],
        ],
        c,
        box,
      );
    });
    r.joints.forEach((j, i) => {
      if (j.bears) {
        const [x, y] = P[m.joints[i].ends[1]],
          c = j.open ? [200, 30, 30] : [28, 122, 74],
          h = 3 * S;
        fill(
          [
            [x - h, y - h],
            [x + h, y - h],
            [x + h, y + h],
            [x - h, y + h],
          ],
          c,
          box,
        );
      }
    });
  });
  const small = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) s += big[((y * S + j) * W * S + x * S + i) * 3 + c];
        small[(y * W + x) * 3 + c] = s / (S * S);
      }
  return { file: png(small, W, H), wide, tops };
}
