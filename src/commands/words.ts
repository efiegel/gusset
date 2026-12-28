import { writeFileSync } from "node:fs";
import { quit } from "./done.ts";
import type { Design } from "../design.ts";

/** A command's plain words, and its options such as --pose swing=90. `flags` are options with nothing after them. */
export function split(args: string[], options: string[], use: string, flags: string[] = []) {
  const words: string[] = [],
    opt: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const name = args[i].slice(2);
    if (!args[i].startsWith("--")) words.push(args[i]);
    else if (name in opt)
      quit(`--${name} is given twice.${name === "pose" ? ` Put them together: --pose ${opt.pose},${args[i + 1]}` : " Give it once."}`);
    else if (flags.includes(name)) opt[name] = "yes";
    else if (options.includes(name) && args[i + 1] !== undefined) opt[name] = args[++i];
    else quit(`I don't know ${args[i]}${options.includes(name) ? " without a value" : ""}.\n${use}`);
  }
  if (!words.length) quit(use);
  return { words, opt };
}

const UNITS = { length: "mm", mass: "g", force: "N", stress: "MPa", angle: "deg" };
/**
 * What a command found, for a script to read. Every one starts the same way, and has the same units whatever the design's are. `ok` is false when the command ends with 2.
 * `gusset` is the format's number. It goes up if something in it is renamed or goes away, and not when something is added. */
export function saveJson(file: string, title: string, ok: boolean, found: object) {
  const round = (_: string, v: unknown) => (typeof v !== "number" ? v : Number.isFinite(v) ? +v.toPrecision(8) : null);
  writeFileSync(file, `${JSON.stringify({ gusset: 1, title, units: UNITS, ok, ...found }, round, 1)}\n`);
  console.log(`Saved ${file}.`);
}

/** A length in the design's own units. */
export const long = (d: Design, mm: number, digits = 3) =>
  d.inches ? `${+(mm / 25.4).toFixed(digits)} in` : `${+mm.toFixed(Math.max(1, digits - 1))} mm`;
export const spot = (d: Design, p: number[]) =>
  `[${p.map((v) => +(d.inches ? v / 25.4 : v).toFixed(d.inches ? 2 : 1)).join(", ")}]${d.inches ? " in" : " mm"}`;
export const weight = (d: Design, g: number) =>
  d.inches
    ? `${(g / 453.59237).toLocaleString("en", { maximumFractionDigits: g < 4536 ? 2 : 1 })} lb`
    : g < 1000
      ? `${+g.toFixed(1)} g`
      : `${(g / 1000).toLocaleString("en", { maximumFractionDigits: 2 })} kg`;
/** One line for copies: rods[0..2]. */
export function alike<T>(items: T[], name: (t: T) => string, same: (t: T) => string): { name: string; count: number; item: T }[] {
  const groups = new Map<string, T[]>();
  for (const t of items) {
    const key = `${name(t).replace(/\[\d+\]$/, "")}|${same(t)}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.values()].map((g) => ({
    name: g.length > 1 ? `${name(g[0]).replace(/\[\d+\]$/, "")} x${g.length}` : name(g[0]),
    count: g.length,
    item: g[0],
  }));
}
