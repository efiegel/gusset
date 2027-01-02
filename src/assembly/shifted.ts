// What a change did to how the parts sit: which came apart, which touch now, and which gaps are different.
import type { Body, Built } from "../design.ts";
import { gapOf, standing } from "./clash.ts";

/** Two parts whose gap changed, in mm. 0 means that they touch. `also` are pairs of their copies that did the same. */
export type Shift = { pair: [string, string]; was: number; now: number; also: [string, string][] };
export type Shifted = { opened: Shift[]; closed: Shift[]; gaps: Shift[]; gone: string[]; added: string[] };

const TOUCH = 1e-3,
  SAME = 0.02;

/** Compares two builds of a design, for pairs within `by` mm in either. Parts go by their names. */
export async function shifted(was: Built, now: Built, by = 10): Promise<Shifted> {
  const sides = [was, now].map((b) => new Map(b.bodies.map((o): [string, Body] => [o.name, o]))),
    [before, after] = [was, now].map((b) => standing(b, by)),
    gap = gapOf(),
    all: Shift[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const pair = key.split("|") as [string, string];
    if (before.get(key)?.how === after.get(key)?.how || !sides.every((s) => pair.every((n) => s.has(n)))) continue;
    const [a, b] = await Promise.all(sides.map((s) => gap(s.get(pair[0])!, s.get(pair[1])!)));
    if (Math.abs(a - b) > SAME && Math.min(a, b) <= by) all.push({ pair, was: a, now: b, also: [] });
  }
  return {
    opened: alike(all.filter((s) => s.was <= TOUCH)),
    closed: alike(all.filter((s) => s.now <= TOUCH)),
    gaps: alike(all.filter((s) => s.was > TOUCH && s.now > TOUCH)),
    gone: [...sides[0].keys()].filter((n) => !sides[1].has(n)),
    added: [...sides[1].keys()].filter((n) => !sides[0].has(n)),
  };
}
/** Copies that moved alike are one finding: legs[0] and base, and three more. */
function alike(list: Shift[]): Shift[] {
  const out = new Map<string, Shift>();
  for (const s of list) {
    const key = [...s.pair.map((n) => n.replace(/\[\d+\]/g, "[]")), s.was.toFixed(2), s.now.toFixed(2)].join("|"),
      had = out.get(key);
    had ? had.also.push(s.pair) : out.set(key, s);
  }
  return [...out.values()].sort((a, b) => Math.abs(b.now - b.was) - Math.abs(a.now - a.was));
}
