// Standard fasteners by name: "M8 8.8", "3/8-16 grade 5" or "0.5 inch". Areas are the usual tensile stress areas, from the
// thread's diameter and pitch. Strengths are the least that each grade's standard asks for, when pulled until it breaks.
import type { Fastener } from "../assembly/bolts.ts";

const KSI = 6.89476,
  IN = 25.4;
const COARSE: Record<number, number> = { 3: 0.5, 4: 0.7, 5: 0.8, 6: 1, 8: 1.25, 10: 1.5, 12: 1.75, 14: 2, 16: 2, 20: 2.5, 24: 3 }; // pitch, mm
const UNC: Record<number, number> = {
  0.138: 32,
  0.164: 32,
  0.19: 24,
  0.25: 20,
  0.3125: 18,
  0.375: 16,
  0.4375: 14,
  0.5: 13,
  0.5625: 12,
  0.625: 11,
  0.75: 10,
  0.875: 9,
  1: 8,
}; // threads per inch
const NUMBERS: Record<number, number> = { 4: 0.112, 5: 0.125, 6: 0.138, 8: 0.164, 10: 0.19, 12: 0.216 };
export const GRADES: Record<string, number> = {
  "grade 2": 60 * KSI,
  "grade 5": 120 * KSI,
  "grade 8": 150 * KSI,
  4.6: 400,
  8.8: 800,
  10.9: 1040,
  12.9: 1220,
  "A2-70": 700,
  "A4-70": 700,
  "A4-80": 800,
  AN: 125 * KSI,
};
/** What each grade's standard says it can be pulled to and spring back from, in MPa. */
const PROOF: Record<string, number> = {
  "grade 2": 55 * KSI,
  "grade 5": 85 * KSI,
  "grade 8": 120 * KSI,
  4.6: 225,
  8.8: 580,
  10.9: 830,
  12.9: 970,
  "A2-70": 450,
  "A4-70": 450,
  "A4-80": 600,
  AN: 85 * KSI,
};
const across = (d: number, p: number, inch: boolean) => (Math.PI / 4) * (d - (inch ? 0.9743 : 0.9382) * p) ** 2,
  round = (d: number) => (Math.PI / 4) * d * d;

/** { d, pitch, pull, shear, strength, proof, inch } in mm, mm2 and MPa, or null if the name isn't known. A smooth pin has no pitch. */
/** Without its length, which changes nothing about its strength: M6 x 30 is an M6, and M8x1 has a fine thread. */
const bare = (size: string) =>
  size
    .replace(/^(M(\d+)(?:\s*x\s*([\d.]+))?)\s*x\s*([\d.]+)(?:\s*mm)?$/, (_, upto, d, pitch, last) =>
      !pitch && +last < 0.3 * d ? `M${d}x${last}` : upto.replace(/\s/g, ""),
    )
    .replace(/^((?:#\d+|\d+\/\d+|1)-\d+)\s*x\s*[\d./ -]+(?:\s*in(?:ch)?)?$/, "$1");
export function fastener(name: string): Fastener | null {
  const m = /^(.*?)(?:\s+(grade [258]|4\.6|8\.8|10\.9|12\.9|A2-70|A4-70|A4-80|AN))?$/.exec(name.trim())!,
    size = bare(m[1]),
    grade = m[2];
  let d: number | undefined, p: number | undefined, k: RegExpExecArray | null;
  if ((k = /^M(\d+)(?:x([\d.]+))?$/.exec(size))) {
    d = +k[1];
    p = +(k[2] ?? COARSE[d]);
  } else if ((k = /^(?:#(\d+)|(?:(\d+)\/(\d+))|(1))-(\d+)$/.exec(size))) {
    d = (k[1] ? NUMBERS[+k[1]] : k[2] ? +k[2] / +k[3] : 1) * IN;
    p = IN / +k[5];
  } else if ((k = /^([\d.]+)\s*(mm|in|inch)$/.exec(size))) {
    // a smooth pin or shank: it's sheared where it's round, and pulled at a coarse thread
    d = +k[1] * (k[2] === "mm" ? 1 : IN);
    const near = [...Object.entries(COARSE).map(([a, b]) => [+a, b]), ...Object.entries(UNC).map(([a, b]) => [+a * IN, IN / b])].sort(
      (a, b) => Math.abs(a[0] - d!) - Math.abs(b[0] - d!),
    )[0];
    return {
      d,
      pull: across(d, near[1] * (d / near[0]), true),
      shear: round(d),
      strength: GRADES[grade] ?? GRADES["grade 5"],
      inch: k[2] !== "mm",
    };
  }
  if (!d || !p) return null;
  const inch = size[0] !== "M",
    a = across(d, p, inch),
    g = grade ?? (inch ? "grade 5" : "8.8");
  return { d, pitch: p, pull: a, shear: a, strength: GRADES[g], proof: PROOF[g], inch, size, grade: g }; // threads may cross the joint
}

/** How hard it's tightened, in N: as its torque says, or as usual, to three quarters of what it can spring back from. */
export const preload = (f: Pick<Fastener, "d" | "pull" | "proof" | "tight">) =>
  f.tight ? f.tight / (0.2 * f.d) : 0.75 * f.proof! * f.pull;
/** The torque for that, in N mm, for plain steel with a trace of oil. */
export const torque = (f: Fastener) => 0.2 * f.d * preload(f);
const LENGTHS = [
  10, 12, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200, 220, 240, 260, 280, 300,
];
/** The lengths that are sold: the shortest of at least `least`, or the longest of at most `most`. */
export function sold(
  f: { inch: boolean },
  { least, most }: { least: number; most?: undefined } | { most: number; least?: undefined },
): number | undefined {
  const all = f.inch ? Array.from({ length: 48 }, (_, i) => ((i + 2) / 4) * IN) : LENGTHS;
  return least !== undefined ? all.find((l) => l >= least - 0.01) : all.findLast((l) => l <= most + 0.01);
}
