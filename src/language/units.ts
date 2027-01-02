// Every unit there is, for every kind of file, and amounts that know theirs. Inside, all of them are in m, kg, s and K, and forces are pounds or newtons, never kilograms.
import { Fault } from "./words.ts";

/** Powers of length, mass, time and temperature: a force is [1, 1, -2, 0]. */
export type Dim = [number, number, number, number];
export type Quantity = { is: "amount"; n: number; dim: Dim };

const NONE: Dim = [0, 0, 0, 0],
  LENGTH: Dim = [1, 0, 0, 0],
  MASS: Dim = [0, 1, 0, 0],
  TIME: Dim = [0, 0, 1, 0],
  FORCE: Dim = [1, 1, -2, 0],
  STRESS: Dim = [-1, 1, -2, 0],
  RATE: Dim = [0, 0, -1, 0],
  ENERGY: Dim = [2, 1, -2, 0],
  POWER: Dim = [2, 1, -3, 0];
const LB = 4.4482216152605,
  IN = 0.0254;
const UNITS: Record<string, [Dim, number]> = {
  um: [LENGTH, 1e-6],
  mm: [LENGTH, 1e-3],
  cm: [LENGTH, 1e-2],
  m: [LENGTH, 1],
  km: [LENGTH, 1e3],
  in: [LENGTH, IN],
  inch: [LENGTH, IN],
  ft: [LENGTH, 12 * IN],
  ml: [[3, 0, 0, 0], 1e-6],
  g: [MASS, 1e-3],
  kg: [MASS, 1],
  t: [MASS, 1e3],
  lbm: [MASS, 0.45359237],
  ms: [TIME, 1e-3],
  s: [TIME, 1],
  min: [TIME, 60],
  h: [TIME, 3600],
  N: [FORCE, 1],
  kN: [FORCE, 1e3],
  MN: [FORCE, 1e6],
  lb: [FORCE, LB],
  lbf: [FORCE, LB],
  gf: [FORCE, 9.80665e-3],
  kgf: [FORCE, 9.80665],
  kip: [FORCE, 1e3 * LB],
  Pa: [STRESS, 1],
  kPa: [STRESS, 1e3],
  MPa: [STRESS, 1e6],
  GPa: [STRESS, 1e9],
  bar: [STRESS, 1e5],
  psi: [STRESS, LB / IN ** 2],
  ksi: [STRESS, (1e3 * LB) / IN ** 2],
  rad: [NONE, 1],
  deg: [NONE, Math.PI / 180],
  rev: [NONE, 2 * Math.PI],
  rpm: [RATE, Math.PI / 30],
  Hz: [RATE, 2 * Math.PI],
  mph: [[1, 0, -1, 0], 0.44704],
  J: [ENERGY, 1],
  kJ: [ENERGY, 1e3],
  W: [POWER, 1],
  kW: [POWER, 1e3],
  hp: [POWER, 550 * 12 * IN * LB],
  K: [[0, 0, 0, 1], 1],
};
const NAMES = Object.keys(UNITS).sort((a, b) => b.length - a.length),
  // 0.9 in^2 is nine tenths of a square inch, as anyone would read it, and the same as 0.9 in2
  ONE = `(?:${NAMES.join("|")})(?:\\^?[2346])?(?![A-Za-z0-9_])`,
  // "N m", "kg/m3" and "kN m/rad". A slash with a space is a division, so that 20 N / m can mean something called m.
  PHRASE = new RegExp(`^\\s*${ONE}(?:[ ]+${ONE})*(?:\\/${ONE})*`);

/** The unit that a text starts with, for words(). */
export const phrase = (text: string): string => PHRASE.exec(text)?.[0] ?? "";

export const plain = (n: number): Quantity => ({ is: "amount", n, dim: NONE });
export const alike = (a: Dim, b: Dim) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
export const combined = (a: Dim, b: Dim, k: number) => a.map((v, i) => v + k * b[i]) as Dim;

/** One of a unit, as an amount: "kN m/rad", or "" and "number" for a plain number. */
export function unit(text: string, line: number): Quantity {
  let n = 1,
    dim = NONE;
  if (text === "" || text === "number") return plain(1);
  text.split("/").forEach((side, k) => {
    for (const word of side.trim().split(/\s+/)) {
      const [, name, power] = new RegExp(`^(${NAMES.join("|")})(?:\\^?([2346]))?$`).exec(word) ?? [];
      if (!name) throw new Fault(line, `I don't know the unit "${word}". Units: ${Object.keys(UNITS).join(", ")}, and powers such as mm2.`);
      const by = Number(power || 1) * (k ? -1 : 1);
      n *= UNITS[name][1] ** by;
      dim = combined(dim, UNITS[name][0], by);
    }
  });
  return { is: "amount", n, dim };
}

/** What amounts of a kind are written in, in metric and in inches. */
const USUAL: [Dim, string, string][] = [
  [LENGTH, "mm", "in"],
  [[2, 0, 0, 0], "mm2", "in2"],
  [[3, 0, 0, 0], "mm3", "in3"],
  [[4, 0, 0, 0], "mm4", "in4"],
  [MASS, "kg", "lbm"],
  [TIME, "s", "s"],
  [FORCE, "N", "lb"],
  [ENERGY, "N m", "in lb"],
  [STRESS, "MPa", "psi"],
  [POWER, "W", "hp"],
  [[0, 1, -2, 0], "N/mm", "lb/in"],
  [[0, -1, 2, 0], "mm/N", "in/lb"],
  [[1, 0, -1, 0], "m/s", "ft/s"],
  [[1, 0, -2, 0], "m/s2", "ft/s2"],
  [[-3, 1, 0, 0], "kg/m3", "lbm/in3"],
  [[-1, 1, 0, 0], "kg/m", "lbm/ft"],
  [RATE, "rpm", "rpm"],
  [[0, 0, 0, 1], "K", "K"],
];
/** A name for a kind of amount, for messages. */
export function kind(dim: Dim): string {
  if (alike(dim, NONE)) return "a plain number";
  const names = ["m", "kg", "s", "K"].flatMap((u, i) => (dim[i] ? [`${u}${dim[i] === 1 ? "" : `^${+dim[i].toFixed(3)}`}`] : []));
  return `in ${USUAL.find(([d]) => alike(d, dim))?.[1] ?? names.join(" ")}`;
}
/** An amount as text. Without a unit to use, it's in the usual one. */
export function show(q: Quantity, as?: string, inches = false, line = 0, digits = 4): string {
  const u = as ?? USUAL.find(([d]) => alike(d, q.dim))?.[inches ? 2 : 1] ?? "",
    one = unit(u, line);
  if (!alike(one.dim, q.dim)) {
    if (as !== undefined)
      throw new Fault(
        line,
        `This is ${kind(q.dim)}, so it can't be written in ${as || "a plain number"}.${alike(q.dim, FORCE) && alike(one.dim, MASS) ? " weight() is a force. For kg, write mass()." : ""}`,
      );
    return `${+q.n.toPrecision(4)} ${kind(q.dim).slice(3)}`;
  }
  const v = q.n / one.n;
  return `${Math.abs(v) >= 1e6 || (v && Math.abs(v) < 1e-3) ? v.toExponential(digits - 1) : +v.toPrecision(digits)}${u && u !== "number" ? ` ${u}` : ""}`;
}

export type Kind = "length" | "angle" | "mass" | "density" | "stress" | "force" | "torque" | "rate" | "damping";
/** What a unit is in a drawing's own numbers: mm, degrees, g, g/mm3, MPa, N, N/mm and N s/mm. Beside a part, a pound is how heavy it is. */
export function drawn(text: string, line = 0): [Kind, number] {
  const { n, dim } = unit(text, line),
    heavy = /^(?:lb|lbf|kip|gf|kgf)\b/.test(text) ? 1 / 9.80665 : 0,
    found = (
      [
        [LENGTH, "length", 1e3],
        [NONE, "angle", 180 / Math.PI],
        [MASS, "mass", 1e3],
        [[-3, 1, 0, 0], "density", 1e-6],
        [STRESS, "stress", 1e-6],
        [FORCE, heavy ? "mass" : "force", heavy ? heavy * 1e3 : 1],
        [[-2, 1, -2, 0], "density", heavy * 1e-6],
        [[2, 1, -2, 0], "torque", 1e3],
        [[0, 1, -2, 0], "rate", 1e-3],
        [[0, 1, -1, 0], "damping", 1e-3],
      ] as [Dim, Kind, number][]
    ).find(([d]) => alike(d, dim));
  if (!found) throw new Fault(line, `${text} isn't a unit for this.`);
  return [found[1], n * found[2]];
}
