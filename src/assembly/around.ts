// What a part would meet if it were slid straight along each axis while everything else stays put: what it's against, what stops it next, and which way it's free.
// It's seen along a grid of lines through the part, so it can miss what's finer than the grid, which is said with the answer.
import { moved, type Body } from "../design.ts";

export type Way = {
  axis: 0 | 1 | 2;
  sign: 1 | -1;
  /** Parts in the way, all the way out, nearest first, and how far off each is, in mm. 0 is touching. */ meets: {
    name: string;
    gap: number;
  }[];
};
export type Around = { /** In mm. */ low: number[]; high: number[]; ways: Way[]; /** Between the lines, in mm. */ grid: number };

const LINES = 60_000,
  FINEST = 0.4,
  /** Parts that bear on each other overlap by a little in a mesh. */ BITE = 0.5,
  TOUCH = 0.05;

type Solid = { name: string; points: Float64Array; indices: Uint32Array; low: number[]; high: number[] };
function placed({ name, mesh, matrix }: Body): Solid {
  const points = new Float64Array(mesh.positions.length),
    low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 3)
    moved(matrix, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]).forEach((v, k) => {
      points[i + k] = v;
      low[k] = Math.min(low[k], v);
      high[k] = Math.max(high[k], v);
    });
  return { name, points, indices: mesh.indices, low, high };
}

export function around(bodies: Body[], own: Body[]): Around {
  const mine = own.map(placed),
    rest = bodies.filter((b) => b.mesh && !own.includes(b)).map(placed),
    low = [0, 1, 2].map((k) => Math.min(...mine.map((s) => s.low[k]))),
    high = [0, 1, 2].map((k) => Math.max(...mine.map((s) => s.high[k]))),
    ways: Way[] = [];
  let grid = 0;
  for (const axis of [0, 1, 2] as const) {
    const [u, v] = [0, 1, 2].filter((k) => k !== axis),
      step = Math.max(FINEST, Math.sqrt(((high[u] - low[u]) * (high[v] - low[v])) / LINES)),
      wide = Math.ceil((high[u] - low[u]) / step) + 1;
    grid = Math.max(grid, step);
    /** Where each line goes in and out of a solid. They're off the round numbers, so that none runs along an edge. */
    const through = (s: Solid) => {
      const lines = new Map<number, number[]>();
      for (let t = 0; t < s.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => 3 * s.indices[t + k]),
          P = s.points,
          [au, av, bu, bv, cu, cv] = [P[a + u], P[a + v], P[b + u], P[b + v], P[c + u], P[c + v]],
          area = (bu - au) * (cv - av) - (cu - au) * (bv - av);
        if (Math.abs(area) < 1e-12) continue;
        const from = (x: number, l: number, off: number) => Math.max(0, Math.ceil((x - l) / step - off)),
          iEnd = Math.min(Math.max(au, bu, cu), high[u]),
          jEnd = Math.min(Math.max(av, bv, cv), high[v]);
        for (let i = from(Math.min(au, bu, cu), low[u], 0.3713); low[u] + (i + 0.3713) * step <= iEnd; i++)
          for (let j = from(Math.min(av, bv, cv), low[v], 0.4177); low[v] + (j + 0.4177) * step <= jEnd; j++) {
            const x = low[u] + (i + 0.3713) * step - au,
              y = low[v] + (j + 0.4177) * step - av,
              p = (x * (cv - av) - (cu - au) * y) / area,
              q = ((bu - au) * y - x * (bv - av)) / area;
            if (p < 0 || q < 0 || p + q > 1) continue;
            const at = P[a + axis] + p * (P[b + axis] - P[a + axis]) + q * (P[c + axis] - P[a + axis]),
              line = lines.get(j * wide + i);
            line ? line.push(at) : lines.set(j * wide + i, [at]);
          }
      }
      for (const l of lines.values()) l.sort((a, b) => a - b);
      return lines;
    };
    const ours = mine.map(through),
      met: Record<1 | -1, Map<string, number>> = { 1: new Map(), [-1]: new Map() };
    for (const s of rest) {
      if (s.low[u] > high[u] || s.high[u] < low[u] || s.low[v] > high[v] || s.high[v] < low[v]) continue;
      const theirs = through(s),
        gaps: Record<1 | -1, number[]> = { 1: [], [-1]: [] };
      for (const lines of ours)
        for (const [key, p] of lines) {
          const q = theirs.get(key);
          if (!q) continue;
          let [ahead, behind] = [Infinity, Infinity];
          for (let i = 0; i + 1 < p.length; i += 2)
            for (let j = 0; j + 1 < q.length; j += 2) {
              if (q[j] - p[i + 1] > -BITE) ahead = Math.min(ahead, q[j] - p[i + 1]);
              if (p[i] - q[j + 1] > -BITE) behind = Math.min(behind, p[i] - q[j + 1]);
            }
          if (ahead < Infinity) gaps[1].push(ahead);
          if (behind < Infinity) gaps[-1].push(behind);
        }
      // One line alone may only graze an edge
      for (const sign of [1, -1] as const)
        if (gaps[sign].length > 1) met[sign].set(s.name, Math.max(0, gaps[sign].sort((a, b) => a - b)[1]));
    }
    for (const sign of [1, -1] as const)
      ways.push({
        axis,
        sign,
        meets: [...met[sign]].map(([name, gap]) => ({ name, gap: gap < TOUCH ? 0 : gap })).sort((a, b) => a.gap - b.gap),
      });
  }
  return { low, high, ways, grid };
}
