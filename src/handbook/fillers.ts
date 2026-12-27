// How strong welding fillers are, from their names. Aluminium: the least shear strength of a fillet, from the AWS and Aluminum Association tables.
import { Fault } from "../language/words.ts";

const ALUMINIUM: Record<number, number> = {
  1100: 7.5,
  2319: 16,
  4043: 11.5,
  4643: 13.5,
  5183: 18.5,
  5356: 17,
  5554: 17,
  5556: 20,
  5654: 12,
};
/** The strength of a weld in shear is 60% of its filler's when pulled. For aluminium the shear is what's published, so it's that over 0.6. In ksi. */
const FILLERS: [like: RegExp, ksi: (m: RegExpExecArray) => number][] = [
  [/^(?:ER?)?(1100|2319|4043|4643|5183|5356|5554|5556|5654)$/, (m) => ALUMINIUM[+m[1]] / 0.6],
  [/^ER?(?:308|309|316|347)/, (m) => (/316/.test(m[0]) ? 70 : 75)],
  [/^E(1[0-2]0)\d\d/, (m) => +m[1]], // E11018
  [/^E([6-9])[0-9]T/, (m) => 10 * +m[1]], // E71T-1
  [/^E(?:R|C)?(1[0-2]0|[6-9]0)(?:\d\d)?(?!\d)/, (m) => +m[1]], // E70, E7018, ER70S-6
];
/** A filler's strength when it's pulled, in MPa, from its name. */
export function filler(name: string, line: number): number {
  const word = name
    .trim()
    .replace(/^AWS\s+/i, "")
    .split(/\s/)[0];
  for (const [like, ksi] of FILLERS) {
    const m = like.exec(word);
    if (m) return ksi(m) * 6.89476;
  }
  const own = /^([\d.]+)\s*(MPa|ksi)$/.exec(name.trim());
  if (own) return +own[1] * (own[2] === "ksi" ? 6.89476 : 1);
  throw new Fault(
    line,
    `I don't know how strong the filler "${name}" is. Write it as "E70", "E7018", "ER70S-6" or "ER4043", or give its strength when pulled: "480 MPa".`,
  );
}
