// What nobody knows, and what else can be tried otherwise: a guess has two ends, and a load or a stiffness that's typed as one amount can be set to another.
import { Reader, type Tree } from "../language/reader.ts";
import type { File } from "../language/parse.ts";
import { alike, show, type Quantity } from "../language/units.ts";
import { Sums, is, no, of } from "./sums.ts";

/** A named value that can be tried otherwise. A guess has two ends. */
export type Param = {
  name: string;
  guess: boolean;
  from: Quantity;
  to: Quantity;
  /** What it was written in. */ unit?: string;
  text: string;
  varies: boolean;
  note: string;
  line: number;
  /** The sheet that it comes from, if it isn't the model's own. */ file?: string;
};
/** One of a param's ends, a share of the way between them, or another value, as typed. */
export type End = "low" | "high" | { share: number } | number | string;

export const numeric = (t: Tree): boolean =>
  t.is === "number" ||
  (t.is === "minus" && numeric(t.a)) ||
  (t.is === "range" && numeric(t.from) && (numeric(t.to) || (t.to.is === "name" && t.to.value === "rigid")));
export const unitIn = (t: Tree): string | undefined =>
  t.is === "number" ? t.unit : t.is === "minus" ? unitIn(t.a) : t.is === "range" ? (unitIn(t.from) ?? unitIn(t.to)) : undefined;

/** An amount in a param's own unit. */
export const said = (p: { unit?: string }, q: Quantity): string => (q.n === Infinity ? "rigid" : show(q, p.unit));
const spoken = (p: Omit<Param, "text">) => {
  if (!p.varies) return said(p, p.from);
  const [a, b] = [p.from, p.to].map((q) => said(p, q));
  return p.to.n === Infinity ? `${a}..${b}` : `${a.split(" ")[0]}..${b}`;
};
export const param = (p: Omit<Param, "text" | "varies">): Param => {
  const varies = p.from.n !== p.to.n;
  return { ...p, varies, text: spoken({ ...p, varies }) };
};
/** The model's own values that stand for themselves, such as a guess or a load, and aren't worked out from others. */
export function params(file: File, start: () => Sums): Map<string, Param> {
  const out = new Map<string, Param>();
  for (const s of file.statements) {
    if (s.is !== "let" || !(s.guess || numeric(s.value))) continue;
    const v = start().value(s.value);
    if (s.guess ? !is(v, "range") : !is(v, "amount"))
      no(
        s.line,
        s.guess
          ? `A guess is a range, and both of its ends are tried: let ${s.name} = guess 30..150 lb "Why"`
          : `Is ${s.name} a guess? Then say so, and both ends are tried: let ${s.name} = guess ... "Why"`,
      );
    const [from, to] = is(v, "range") ? [v.from, v.to] : [v as Quantity, v as Quantity];
    if (to.n === Infinity) to.dim = from.dim;
    out.set(s.name, param({ name: s.name, guess: !!s.guess, from, to, unit: unitIn(s.value), note: s.why, line: s.line }));
  }
  return out;
}
/** What a param is at one of its ends, or part of the way. */
export function valueOf(p: Param, v: End | undefined): Quantity {
  if (v === undefined || v === "high") return p.to;
  if (v === "low") return p.from;
  if (typeof v === "object") {
    if (v.share >= 1) return p.to;
    if (v.share <= 0) return p.from;
    const lo = p.from.n,
      hi = p.to.n === Infinity ? lo * 1e4 : p.to.n; // up to rigid is taken as 10,000 times stiffer
    return { ...p.from, n: lo > 0 && hi > 0 ? lo * (hi / lo) ** v.share : lo + (hi - lo) * v.share };
  }
  if (typeof v === "number" || /^\s*[-+]?[\d.]+(e[-+]?\d+)?\s*$/i.test(v)) return of(Number(v), p.unit ?? "");
  if (v.trim() === "rigid") return { ...p.from, n: Infinity };
  const sums = new Sums(new Map()),
    q = sums.amount(new Reader(v).sum());
  if (q.n === Infinity) q.dim = p.from.dim;
  if (!alike(q.dim, p.from.dim)) throw Error(`${p.name} is ${p.text}, so it can't be ${v}.`);
  return q;
}
