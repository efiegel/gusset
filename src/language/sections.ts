// Standard steel sections by name, as flat shapes about their middle, y up the web. Sizes are the published nominal ones. Rounded corners where a web meets its
// flange are left out, so an I-beam comes out a percent or two light. The tests hold each against the weight in its own name.
import { polygon, rect, type Area, type Point } from "./shapes.ts";

const IN = 25.4;
/** Depth, width, web and flange, in inches. */
const W: Record<string, number[]> = {
  W4x13: [4.16, 4.06, 0.28, 0.345],
  W6x15: [5.99, 5.99, 0.23, 0.26],
  W6x20: [6.2, 6.02, 0.26, 0.365],
  W6x25: [6.38, 6.08, 0.32, 0.455],
  W8x13: [7.99, 4, 0.23, 0.255],
  W8x18: [8.14, 5.25, 0.23, 0.33],
  W8x24: [7.93, 6.5, 0.245, 0.4],
  W8x31: [8, 8, 0.285, 0.435],
  W10x15: [9.99, 4, 0.23, 0.27],
  W10x22: [10.2, 5.75, 0.24, 0.36],
  W10x33: [9.73, 7.96, 0.29, 0.435],
  W12x16: [12, 3.99, 0.22, 0.265],
  W12x26: [12.2, 6.49, 0.23, 0.38],
  W12x40: [11.9, 8.01, 0.295, 0.515],
};
/** Depth, width, web and mean flange, in inches. */
const C: Record<string, number[]> = {
  "C3x4.1": [3, 1.41, 0.17, 0.273],
  "C4x5.4": [4, 1.58, 0.184, 0.296],
  "C6x8.2": [6, 1.92, 0.2, 0.343],
  "C8x11.5": [8, 2.26, 0.22, 0.39],
};
/** The same in mm. */
const I: Record<string, number[]> = {
  "IPE 100": [100, 55, 4.1, 5.7],
  "IPE 120": [120, 64, 4.4, 6.3],
  "IPE 140": [140, 73, 4.7, 6.9],
  "IPE 160": [160, 82, 5, 7.4],
  "IPE 200": [200, 100, 5.6, 8.5],
  "IPE 240": [240, 120, 6.2, 9.8],
  "IPE 300": [300, 150, 7.1, 10.7],
  "HEA 100": [96, 100, 5, 8],
  "HEA 120": [114, 120, 5, 8],
  "HEA 140": [133, 140, 5.5, 8.5],
  "HEA 160": [152, 160, 6, 9],
  "HEA 200": [190, 200, 6.5, 10],
};
const U: Record<string, number[]> = {
  "UPN 80": [80, 45, 6, 8],
  "UPN 100": [100, 50, 6, 8.5],
  "UPN 120": [120, 55, 7, 9],
  "UPN 160": [160, 65, 7.5, 10.5],
  "UPN 200": [200, 75, 8.5, 11.5],
};
/** Pipe, by its nominal size: outside, and the walls of schedules 40 and 80, in inches. */
const PIPE: Record<string, number[]> = {
  "1": [1.315, 0.133, 0.179],
  "1-1/4": [1.66, 0.14, 0.191],
  "1-1/2": [1.9, 0.145, 0.2],
  "2": [2.375, 0.154, 0.218],
  "2-1/2": [2.875, 0.203, 0.276],
  "3": [3.5, 0.216, 0.3],
  "4": [4.5, 0.237, 0.337],
  "5": [5.563, 0.258, 0.375],
  "6": [6.625, 0.28, 0.432],
  "8": [8.625, 0.322, 0.5],
};
export const SECTIONS = [...[W, C, I, U].flatMap((t) => Object.keys(t)), ...Object.keys(PIPE).map((p) => `pipe ${p} sch 40`)];

const beam = ([d, b, w, f]: number[]): Point[] => [
  [-b / 2, -d / 2],
  [b / 2, -d / 2],
  [b / 2, f - d / 2],
  [w / 2, f - d / 2],
  [w / 2, d / 2 - f],
  [b / 2, d / 2 - f],
  [b / 2, d / 2],
  [-b / 2, d / 2],
  [-b / 2, d / 2 - f],
  [-w / 2, d / 2 - f],
  [-w / 2, f - d / 2],
  [-b / 2, f - d / 2],
];
const channel = ([d, b, w, f]: number[]): Point[] => [
  [0, -d / 2],
  [b, -d / 2],
  [b, f - d / 2],
  [w, f - d / 2],
  [w, d / 2 - f],
  [b, d / 2 - f],
  [b, d / 2],
  [0, d / 2],
];
const inch = (s: string): number =>
  s.split("-").reduce((sum, part) => {
    const [a, b] = part.split("/");
    return sum + Number(a) / Number(b ?? 1);
  }, 0);

/** How far apart an I-beam's flanges are, middle to middle, in mm. Nothing for other sections. */
export function flanges(name: string): number | undefined {
  const plain = name.toLowerCase().replaceAll(" ", "");
  for (const [table, k] of [
    [W, IN],
    [I, 1],
  ] as const)
    for (const [n, [d, , , f]] of Object.entries(table)) if (n.toLowerCase().replaceAll(" ", "") === plain) return (d - f) * k;
  return undefined;
}

/** A section by its name, in mm, or nothing if it isn't known. "HSS 4x4x1/4", "SHS 40x40x3", "L 2x2x1/4" and "L 50x50x5" work at any size. */
export function section(name: string): Area | undefined {
  const plain = name.trim().replace(/\s+/g, " "),
    is = (area: Area): Area => ({ ...area, name: plain }),
    scaled = (list: number[]) => list.map((v) => v * IN);
  const key = (table: Record<string, number[]>) =>
    Object.keys(table).find((k) => k.toLowerCase().replaceAll(" ", "") === plain.toLowerCase().replaceAll(" ", ""));
  for (const [table, k, shape] of [
    [W, IN, beam],
    [I, 1, beam],
    [C, IN, channel],
    [U, 1, channel],
  ] as const) {
    const row = key(table);
    if (row) return is(polygon(shape(k === 1 ? table[row] : scaled(table[row]))));
  }
  let m = /^(HSS|SHS|RHS) ?([\d/.-]+)x([\d/.-]+)x([\d/.-]+)$/i.exec(plain);
  if (m) {
    const [a, b, t] = m.slice(2).map(inch),
      us = m[1].toUpperCase() === "HSS",
      // American tube is made to the thin side of its nominal wall, and that's what its published figures use
      [h, w, wall] = us ? [a * IN, b * IN, 0.93 * t * IN] : [a, b, t];
    return is({ is: "cut", a: rect(w, h, [0, 0], 2 * wall), b: rect(w - 2 * wall, h - 2 * wall, [0, 0], wall) });
  }
  m = /^L ?([\d/.-]+)x([\d/.-]+)x([\d/.-]+)$/i.exec(plain);
  if (m) {
    // Legs under 10 are inches: nobody rolls a 9 mm angle
    const v = m.slice(1).map(inch),
      [h, w, t] = v[0] < 10 ? scaled(v) : v;
    return is(
      polygon([
        [0, 0],
        [w, 0],
        [w, t],
        [t, t],
        [t, h],
        [0, h],
      ]),
    );
  }
  m = /^pipe ([\d/-]+) sch ?(40|80)$/i.exec(plain);
  const row = m && PIPE[m[1]];
  if (m && row) {
    const r = (row[0] * IN) / 2;
    return is({
      is: "cut",
      a: { is: "circle", center: [0, 0], r },
      b: { is: "circle", center: [0, 0], r: r - row[m[2] === "40" ? 1 : 2] * IN },
    });
  }
  return undefined;
}
