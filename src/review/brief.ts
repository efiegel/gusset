// What a design has to do, from a NAME.brief file: figures to check against the real parts, and questions for a person.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { MEASURES, measures, path } from "../assembly/measures.ts";
import type { Body, Built, Design } from "../design.ts";
import { Scope, is, type Value } from "../language/evaluate.ts";
import { parse, type Tree } from "../language/parse.ts";
import { size, times } from "../language/shapes.ts";
import { Fault, UNITS } from "../language/words.ts";

export type Checked = { text: string; why: string; line: number; ok: boolean; got: string };
export type Brief = { name: string; title: string; checks: Checked[]; open: string[] };

export const briefs = (folder: string) =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".brief"))
    .map((f) => f.slice(0, -6))
    .sort();

export async function judge(design: Design, built: Built, name: string): Promise<Brief> {
  const file = parse(readFileSync(join(design.folder, `${name}.brief`), "utf8"));
  if (file.kind !== "brief") throw new Fault(1, `Start with: brief "What it has to do"`);
  const units = file.says ? file.units : design.units,
    scope = new Scope(units),
    { mm } = scope,
    on = await measures(built);
  for (const s of built.sizes) scope.names.set(s.name, s.kind === "length" ? s.value / mm : s.value);

  const longs = new Set(built.sizes.filter((s) => s.kind === "length").map((s) => s.name));
  /** Whether a sum is plainly a length: a size, a measured distance, or some of those added up. */
  const lengthy = (t: Tree): boolean =>
    t.is === "name"
      ? longs.has(t.value)
      : t.is === "call"
        ? t.of.is === "name" && MEASURES.includes(t.of.value) && !["weight", "center"].includes(t.of.value)
        : t.is === "sum" && "+-".includes(t.sign) && lengthy(t.a) && lengthy(t.b);
  const parts = (list: Tree[]): Body[] =>
    list.flatMap((t) =>
      on.parts(
        path(t, (n) => scope.number(n)),
        t.line,
      ),
    );
  const usual = scope.value;
  scope.value = (t: Tree): Value => {
    const body = t.is === "part" && on.body(path(t.of, (n) => scope.number(n)));
    if (t.is === "part" && body) return times(on.spot(body, t.name, t.line), 1 / mm);
    if (t.is === "number" && t.unit && UNITS[t.unit][0] === "mass") return t.value * UNITS[t.unit][1];
    if (t.is !== "call" || t.of.is !== "name" || !MEASURES.includes(t.of.value)) return usual(t);
    const f = t.of.value,
      { given } = t;
    if (f === "distance") {
      if (given.length !== 2) throw new Fault(t.line, "Write distance(axle.middle, frame.seat): two points.");
      const [a, b] = given.map((g) => scope.point(g));
      return size(a.map((v, k) => v - b[k]));
    }
    if (f === "gap") {
      if (given.length !== 2) throw new Fault(t.line, "Write gap(driver, engine): two parts, or two groups such as frame.*");
      const [a, b] = given.map((g) => parts([g]));
      return on.gap(a, b) / mm;
    }
    const some = given.length ? parts(given) : on.real;
    if (f === "weight") return on.weight(some);
    if (f === "center") return times(on.center(some, t.line), 1 / mm);
    const [low, high] = on.reach(some, f === "wide" ? 0 : f === "deep" ? 1 : 2);
    return (f === "low" ? low : f === "high" ? high : high - low) / mm;
  };

  const out: Brief = { name, title: file.title, checks: [], open: [] };
  for (const s of file.statements) {
    if (s.is === "let") scope.names.set(s.name, scope.value(s.value));
    else if (s.is === "open") out.open.push(s.what);
    else if (s.is === "check") {
      const got = scope.number(s.value),
        limit = scope.value(s.limit),
        ok = is(limit, "range")
          ? got >= limit.from - 1e-6 && got <= limit.to + 1e-6
          : s.sign === "within"
            ? wrong(s.line, "within takes a range, as in: check wheelbase within 1010..1070 mm")
            : s.sign === "<"
              ? got <= scope.number(s.limit) + 1e-6
              : got >= scope.number(s.limit) - 1e-6;
      // Said back in the unit that it was asked in
      const unit = unitOf(s.limit),
        [kind, k] = unit ? UNITS[unit] : ["", 1],
        // A limit that's worked out from sizes has no unit of its own, but a length is still one
        length = !unit && lengthy(s.value) ? units : unit,
        shown = +(kind === "length" ? (got * mm) / k : got / k).toPrecision(4);
      out.checks.push({ text: s.text, why: s.why, line: s.line, ok, got: `${shown}${length ? ` ${length}` : ""}` });
    } else throw new Fault(s.line, "A brief has let, check and open lines.");
  }
  return out;
}
const wrong = (line: number, message: string): never => {
  throw new Fault(line, message);
};
const unitOf = (t: Tree): string | undefined =>
  t.is === "number"
    ? t.unit
    : t.is === "range"
      ? (unitOf(t.to) ?? unitOf(t.from))
      : t.is === "minus"
        ? unitOf(t.a)
        : t.is === "sum"
          ? (unitOf(t.a) ?? unitOf(t.b))
          : undefined;
