// Standard fasteners by name: "M8 8.8", "3/8-16 grade 5" or "0.5 inch". Areas are the usual tensile stress areas, from the
// thread's diameter and pitch. Strengths are the least that each grade's standard asks for, when pulled until it breaks.
const KSI = 6.89476,
  IN = 25.4;
const COARSE = { 3: 0.5, 4: 0.7, 5: 0.8, 6: 1, 8: 1.25, 10: 1.5, 12: 1.75, 14: 2, 16: 2, 20: 2.5, 24: 3 }; // pitch, mm
const UNC = {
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
const NUMBERS = { 4: 0.112, 5: 0.125, 6: 0.138, 8: 0.164, 10: 0.19, 12: 0.216 };
export const GRADES = {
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
const across = (d, p, inch) => (Math.PI / 4) * (d - (inch ? 0.9743 : 0.9382) * p) ** 2,
  round = (d) => (Math.PI / 4) * d * d;

/** { d, pull, shear, strength } in mm, mm2 and MPa, or null if the name isn't known. */
export function fastener(name) {
  const m = /^(.*?)(?:\s+(grade [258]|4\.6|8\.8|10\.9|12\.9|A2-70|A4-70|A4-80|AN))?$/.exec(name.trim()),
    size = m[1],
    grade = m[2];
  let d, p, k;
  if ((k = /^M(\d+)(?:x([\d.]+))?$/.exec(size))) {
    d = +k[1];
    p = +(k[2] ?? COARSE[d]);
  } else if ((k = /^(?:#(\d+)|(?:(\d+)\/(\d+))|(1))-(\d+)$/.exec(size))) {
    d = (k[1] ? NUMBERS[k[1]] : k[2] ? k[2] / k[3] : 1) * IN;
    p = IN / k[5];
  } else if ((k = /^([\d.]+)\s*(mm|in|inch)$/.exec(size))) {
    // a smooth pin or shank: it's sheared where it's round, and pulled at a coarse thread
    d = k[1] * (k[2] === "mm" ? 1 : IN);
    const near = [...Object.entries(COARSE).map(([a, b]) => [+a, b]), ...Object.entries(UNC).map(([a, b]) => [a * IN, IN / b])].sort(
      (a, b) => Math.abs(a[0] - d) - Math.abs(b[0] - d),
    )[0];
    return {
      d,
      pull: across(d, near[1] * (d / near[0]), true),
      shear: round(d),
      strength: GRADES[grade] ?? GRADES["grade 5"],
    };
  }
  if (!d || !p) return null;
  const a = across(d, p, size[0] !== "M");
  return { d, pull: a, shear: a, strength: GRADES[grade] ?? (size[0] === "M" ? GRADES["8.8"] : GRADES["grade 5"]) }; // threads may cross the joint
}
