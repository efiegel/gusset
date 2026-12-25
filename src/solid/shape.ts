// What goes in, a part's exact shape, and what it's turned into: a mesh of ten-node tetrahedra with curved sides.
import type { FaceFacts } from "../geometry/solid.ts";

/** A part to test. `brep` is its exact shape, as OpenCascade writes it, and `faces` says what's known of each face, in the same order. All in mm. */
export type Part = { name: string; brep: string; faces: FaceFacts[]; volume: number; low: number[]; high: number[] };

/** Points, ten nodes for each tet, and six nodes for each triangle of each face of the part, in the part's own order of faces. */
export type Mesh = { xyz: Float64Array; tets: Uint32Array; skins: Uint32Array[] };

/** Which corners each of the last six nodes lies between. */
export const MID = [
  [0, 1],
  [1, 2],
  [2, 0],
  [3, 0],
  [3, 2],
  [3, 1],
];

/** Slopes of the ten shape functions at a place in the tet. */
export function slopes([a, b, c]: number[]): number[][] {
  const l = [1 - a - b - c, a, b, c],
    d = [
      [-1, -1, -1],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
  return [
    ...d.map((g, i) => g.map((v) => (4 * l[i] - 1) * v)),
    ...MID.map(([i, j]) => [0, 1, 2].map((k) => 4 * (l[i] * d[j][k] + l[j] * d[i][k]))),
  ];
}
const G = 0.1381966011250105,
  H = 0.5854101966249685;
/** The four places in each tet where stress comes out best. */
export const BEST = [
  [G, G, G],
  [H, G, G],
  [G, H, G],
  [G, G, H],
].map(slopes);
/** Where a tet's shape is checked: there, and at its corners. */
const SPOTS = [
  ...[
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map(slopes),
  ...BEST,
];

/** Whether the tet whose nodes start at t is folded: turned inside out somewhere, or nearly. */
export function folded(xyz: Float64Array, tets: Uint32Array, t: number): boolean {
  let low = Infinity,
    high = 0;
  for (const s of SPOTS) {
    let a = 0,
      b = 0,
      c = 0,
      d = 0,
      e = 0,
      f = 0,
      g = 0,
      h = 0,
      i = 0;
    for (let n = 0; n < 10; n++) {
      const q = tets[t + n] * 3,
        r = s[n],
        X = xyz[q],
        Y = xyz[q + 1],
        Z = xyz[q + 2];
      a += X * r[0];
      b += X * r[1];
      c += X * r[2];
      d += Y * r[0];
      e += Y * r[1];
      f += Y * r[2];
      g += Z * r[0];
      h += Z * r[1];
      i += Z * r[2];
    }
    const size = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (size < low) low = size;
    if (size > high) high = size;
  }
  return !(low > 0.03 * high);
}

/**
 * Bends the sides inside the part along with those on its skin. Gmsh leaves them straight, so in a thin curved wall the tets would fold. Each side's middle
 * moves as much as the others in its tets do, on average, and those on the skin stay where they are.
 */
export function bend({ xyz, tets, skins }: Mesh, turns = 2) {
  const N = xyz.length / 3,
    off = new Float64Array(N * 3),
    sum = new Float64Array(N * 3),
    count = new Uint16Array(N),
    skin = new Uint8Array(N);
  for (const s of skins) for (const n of s) skin[n] = 1;
  for (let t = 0; t < tets.length; t += 10)
    MID.forEach(([a, b], k) => {
      const p = tets[t + a] * 3,
        q = tets[t + b] * 3,
        r = tets[t + 4 + k] * 3;
      for (let j = 0; j < 3; j++) off[r + j] = xyz[r + j] - (xyz[p + j] + xyz[q + j]) / 2;
    });
  const was = off.slice();
  for (let turn = 0; turn < turns; turn++) {
    sum.fill(0);
    count.fill(0);
    for (let t = 0; t < tets.length; t += 10) {
      let x = 0,
        y = 0,
        z = 0;
      for (let k = 4; k < 10; k++) {
        const r = tets[t + k] * 3;
        x += off[r];
        y += off[r + 1];
        z += off[r + 2];
      }
      for (let k = 4; k < 10; k++) {
        const n = tets[t + k],
          r = n * 3;
        if (skin[n]) continue;
        sum[r] += x - off[r];
        sum[r + 1] += y - off[r + 1];
        sum[r + 2] += z - off[r + 2];
        count[n] += 5;
      }
    }
    for (let n = 0; n < N; n++) if (count[n]) for (let j = 0; j < 3; j++) off[n * 3 + j] = sum[n * 3 + j] / count[n];
  }
  for (let j = 0; j < off.length; j++) xyz[j] += off[j] - was[j];
}

/**
 * Straightens a folded tet's sides: first those inside the part, and if they're straight already, those on its skin too. Gives the middles that it moved.
 * With straight sides no tet is folded, so doing this again and again always ends.
 */
export function unfold(xyz: Float64Array, tets: Uint32Array, t: number, skin: (n: number) => boolean): number[] {
  for (const all of [false, true]) {
    const moved: number[] = [];
    MID.forEach(([a, b], k) => {
      const n = tets[t + 4 + k],
        p = tets[t + a] * 3,
        q = tets[t + b] * 3,
        r = n * 3;
      if (!all && skin(n)) return;
      let change = 0;
      for (let j = 0; j < 3; j++) {
        const v = (xyz[p + j] + xyz[q + j]) / 2;
        change += Math.abs(v - xyz[r + j]);
        xyz[r + j] = v;
      }
      if (change > 1e-9) moved.push(n);
    });
    if (moved.length) return moved;
  }
  return [];
}

/** Unfolds every tet of a mesh. */
export function straighten({ xyz, tets, skins }: Mesh) {
  const skin = new Uint8Array(xyz.length / 3);
  for (const s of skins) for (const n of s) skin[n] = 1;
  for (let more = true; more;) {
    more = false;
    for (let t = 0; t < tets.length; t += 10) if (folded(xyz, tets, t) && unfold(xyz, tets, t, (n) => skin[n] === 1).length) more = true;
  }
}

/** How flat the flattest tet is: its volume over what its longest side could hold. Once in a while Gmsh makes one of nothing at all, beside a crack. */
export function flattest({ xyz, tets }: Mesh): number {
  let worst = Infinity;
  for (let t = 0; t < tets.length; t += 10) {
    const [o, a, b, c] = [0, 1, 2, 3].map((k) => tets[t + k] * 3),
      side = (p: number, q: number) => [0, 1, 2].map((k) => xyz[q + k] - xyz[p + k]);
    const [u, v, w] = [side(o, a), side(o, b), side(o, c)],
      size = Math.abs(u[0] * (v[1] * w[2] - v[2] * w[1]) + u[1] * (v[2] * w[0] - v[0] * w[2]) + u[2] * (v[0] * w[1] - v[1] * w[0]));
    worst = Math.min(worst, size / Math.max(...[u, v, w, side(a, b), side(b, c), side(c, a)].map((s) => Math.hypot(...s))) ** 3);
  }
  return worst;
}

/** Leaves out points that no tet uses. Gmsh gives one now and then. */
export function tidied({ xyz, tets, skins }: Mesh): Mesh {
  const name = new Int32Array(xyz.length / 3).fill(-1);
  let count = 0;
  for (const n of tets) if (name[n] < 0) name[n] = count++;
  const points = new Float64Array(count * 3);
  name.forEach((to, n) => {
    if (to >= 0) points.set(xyz.subarray(n * 3, n * 3 + 3), to * 3);
  });
  return { xyz: points, tets: tets.map((n) => name[n]), skins: skins.map((s) => s.map((n) => name[n])) };
}

/** The area that the mesh has on each face. */
export const covers = ({ xyz, skins }: Mesh): number[] =>
  skins.map((s) => {
    let sum = 0;
    // Each curved triangle as four flat ones
    for (let i = 0; i < s.length; i += 6)
      for (const three of FOUR) {
        const [a, b, c] = three.map((k) => s[i + k] * 3),
          u = [0, 1, 2].map((k) => xyz[b + k] - xyz[a + k]),
          v = [0, 1, 2].map((k) => xyz[c + k] - xyz[a + k]);
        sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      }
    return sum;
  });

/** A six-node triangle as four flat ones: one at each corner, and the middle. */
export const FOUR = [
  [0, 3, 5],
  [1, 4, 3],
  [2, 5, 4],
  [3, 4, 5],
];
