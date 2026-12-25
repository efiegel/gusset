// Reads forces, stresses and lengths with their units.
import { Fault } from "../language/words.ts";

const PI = Math.PI;
export const UNITS = {
  length: { mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4, inches: 25.4, ft: 304.8 },
  force: { N: 1, kN: 1000, lb: 4.4482216, lbf: 4.4482216, kg: 9.80665, kip: 4448.2216 },
  stress: { MPa: 1, GPa: 1000, Pa: 1e-6, psi: 0.00689476, ksi: 6.89476, msi: 6894.76 },
  turn: { rad: 1, deg: 180 / PI, degree: 180 / PI }, // "for each"
};
export const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?`;

/** A place with one unit for all three, as in [1, 2, 3] in, becomes [1 in, 2 in, 3 in]. */
export const spread = (place) => {
  const [, inside, unit] = /^\[([^\]]*)\]\s*([a-z]+)$/.exec(place) ?? [];
  return unit ? `[${inside.split(",").map((v) => `${v.trim()} ${unit}`)}]` : place;
};
/** A bare number is mm. In a design that counts in inches, that's far likelier to be a slip than meant, and nothing after this would show it. */
export function bare(place, design, line) {
  const inside = /^\[([^\]]*)\]$/.exec(place.trim())?.[1];
  if (design.units !== "mm" && inside?.split(",").some((v) => /^\s*[-+]?[\d.]+\s*$/.test(v) && Number(v)))
    throw new Fault(line, `This design counts in inches, so say what ${place} is in: ${place} in, or ${place} mm.`);
}

/** "3.5 inch" to mm, "100 lb" to N and so on. */
export function amount(text, kind, line, fallback) {
  text = String(text)
    .trim()
    .replace(/^(\d+)\/(\d+)(?=\s)/, (_, a, b) => a / b); // 3/16 inch
  const m = new RegExp(`^(${NUMBER})\\s*([A-Za-z]*)$`).exec(text.trim()),
    unit = m?.[2] || fallback;
  if (!m || !(unit in UNITS[kind]))
    throw new Fault(
      line,
      `"${text.trim()}" isn't a ${kind} that I can read. Use a number and one of: ${Object.keys(UNITS[kind]).join(", ")}.`,
    );
  return m[1] * UNITS[kind][unit];
}
