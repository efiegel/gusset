// A calc sheet: sums as an engineer would do them by hand, on the real parts. Units have to agree, bodies have to balance, and every
// formula says where it comes from.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { MEASURES, measures, path, type Measures } from "../assembly/measures.ts";
import { fastener, preload, torque } from "../catalog/bolts.js";
import { shelf } from "../catalog/shelf.js";
import { build, openDesign, type Body, type Built } from "../design.ts";
import { ENTRIES } from "../assembly/place.ts";
import { section } from "../language/sections.ts";
import { like, parse, type File, type Tree } from "../language/parse.ts";
import { edgesOf, size, unit as way, type Point } from "../language/shapes.ts";
import { Fault } from "../language/words.ts";
import { cut as slice, figures, filled, solid } from "../strength/measure.js";
import { models, stress } from "../strength/stress.js";
import { balance, cut, type Act, type Unknown } from "./balance.ts";
import { alike, combined, kind, phrase, plain, show, unit, type Dim, type Quantity } from "./quantity.ts";
import { handbook, usage, type Rule } from "./rules.ts";

type Several = { is: "several"; of: Record<string, Value> };
type Value = Quantity | Value[] | string | Several | { is: "part"; name: string } | { is: "range"; from: Quantity; to: Quantity };
export type Row =
  | { is: "sum"; name: string; got: string; why: string; n?: number }
  | { is: "body"; name: string; why: string; acts: { name: string; got: string; at?: string; found: boolean }[] }
  | {
      is: "check";
      text: string;
      got: string;
      ok: boolean;
      why: string;
      n?: number;
      /** The guesses that it hangs on, if it only holds at some of their ends. */ on?: string[];
    };
export type Sheet = {
  name: string;
  title: string;
  rows: Row[];
  open: string[];
  /** What nobody knows: each was tried at both ends. */ guesses: { name: string; text: string; why: string }[];
  /** The handbook's rules that it used. */ used: Rule[];
  /** Rules used where they don't hold. */ outside: string[];
  /** What a name on it came to, as text that a stress model can read: result("mesh.along") is "617.4 N". */
  result: (name: string) => string | undefined;
};

const MM = 1e-3;
const FORCE: Dim = [1, 1, -2, 0],
  MOMENT: Dim = [2, 1, -2, 0],
  LENGTH: Dim = [1, 0, 0, 0];
const of = (n: number, u: string): Quantity => {
  const one = unit(u, 0);
  return { ...one, n: n * one.n };
};
const is = <K extends string>(v: Value, k: K): v is Extract<Value, { is: K }> => typeof v === "object" && !Array.isArray(v) && v.is === k;
const say = (v: Value): string =>
  typeof v === "string"
    ? `"${v}"`
    : Array.isArray(v)
      ? "a list"
      : v.is === "amount"
        ? kind(v.dim)
        : `a ${v.is === "several" ? "set of answers" : v.is}`;
const no = (line: number, message: string): never => {
  throw new Fault(line, message);
};

const MATH: Record<string, (n: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  log: Math.log,
  log10: Math.log10,
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};
const known: Record<string, Value> = {
  pi: plain(Math.PI),
  gravity: of(9.80665, "m/s2"),
  x: [1, 0, 0].map(plain),
  y: [0, 1, 0].map(plain),
  z: [0, 0, 1].map(plain),
};

/** Works out sums. What it can't do itself, such as measure a part, it asks `more` for. */
class Sums {
  names = new Map<string, Value>();
  rules: Map<string, Rule>;
  used = new Set<Rule>();
  outside: string[] = [];
  more: (t: Tree) => Value | undefined = () => undefined;
  constructor(rules: Map<string, Rule>) {
    this.rules = rules;
  }

  value = (t: Tree): Value => {
    switch (t.is) {
      case "number": {
        const u = unit(t.unit ?? "", t.line);
        return { ...u, n: u.n * t.value };
      }
      case "text":
        return t.value;
      case "list":
        return t.items.map(this.value);
      case "range":
        return { is: "range", from: this.amount(t.from), to: this.amount(t.to) };
      case "minus": {
        const v = this.value(t.a);
        return this.each(v, t.line, (q) => ({ ...q, n: -q.n }));
      }
      case "name":
        return (
          this.names.get(t.value) ??
          this.more(t) ??
          known[t.value] ??
          no(t.line, `Nothing here is called ${t.value}.${like(t.value, [...this.names.keys()])} A name has to be set on an earlier line.`)
        );
      case "pick": {
        const own = this.more(t);
        if (own) return own;
        const list = this.value(t.of);
        if (!Array.isArray(list)) return no(t.line, `This is ${say(list)}, so it has no items to pick from.`);
        return list[this.amount(t.which).n] ?? no(t.line, `That list has ${list.length} items. The first is [0].`);
      }
      case "part": {
        const own = this.more(t);
        if (own) return own;
        const v = this.value(t.of);
        if (!is(v, "several")) return no(t.line, `This is ${say(v)}, so it has no "${t.name}".`);
        return (
          v.of[t.name] ??
          no(t.line, `There's no "${t.name}" in it.${like(t.name, Object.keys(v.of))} It has: ${Object.keys(v.of).join(", ")}.`)
        );
      }
      case "sum":
        return this.sum(t.sign, this.value(t.a), this.value(t.b), t.line);
      case "call":
        return this.call(t);
    }
    return no(t.line, "That's for shapes, not for sums.");
  };
  amount(t: Tree): Quantity {
    const v = this.value(t);
    if (!is(v, "amount")) return no(t.line, `Expected an amount here, not ${say(v)}.`);
    if (!Number.isFinite(v.n))
      no(t.line, "This doesn't come out as a number. Is something divided by zero, or a root taken of less than nothing?");
    return v;
  }
  /** Three amounts of one kind, as plain numbers in SI. */
  point(t: Tree, dim: Dim, what: string): Point {
    const v = this.value(t);
    if (!Array.isArray(v) || v.length !== 3) return no(t.line, `${what} needs three amounts, as in [0, 0, -2 kN], not ${say(v)}.`);
    return v.map((q) => {
      if (!is(q, "amount")) return no(t.line, `${what} needs three amounts.`);
      if (!alike(q.dim, dim) && q.n !== 0) no(t.line, `${what} should be ${kind(dim)}, and this is ${kind(q.dim)}.`);
      return q.n;
    });
  }
  private each(v: Value, line: number, f: (q: Quantity) => Quantity): Value {
    if (Array.isArray(v)) return v.map((q) => this.each(q, line, f));
    return is(v, "amount") ? f(v) : no(line, `I can't do sums with ${say(v)}.`);
  }
  private sum(sign: string, a: Value, b: Value, line: number): Value {
    if (Array.isArray(a) && Array.isArray(b)) {
      if (!"+-".includes(sign) || a.length !== b.length)
        return no(line, `Two lists can only be added or subtracted. There's also dot() and cross().`);
      return a.map((v, k) => this.sum(sign, v, b[k], line));
    }
    if (Array.isArray(a) && "*/".includes(sign)) return a.map((v) => this.sum(sign, v, b, line));
    if (Array.isArray(b) && sign === "*") return b.map((v) => this.sum(sign, a, v, line));
    if (!is(a, "amount") || !is(b, "amount")) return no(line, `I can't do sums with ${is(a, "amount") ? say(b) : say(a)}.`);
    if (sign === "*" || sign === "/")
      return { ...a, n: sign === "*" ? a.n * b.n : a.n / b.n, dim: combined(a.dim, b.dim, sign === "*" ? 1 : -1) };
    if (sign === "^") {
      if (!alike(b.dim, plain(1).dim)) no(line, "A power has to be a plain number.");
      return { ...a, n: a.n ** b.n, dim: a.dim.map((v) => v * b.n) as Dim };
    }
    // Nothing is nothing in any unit
    if (!alike(a.dim, b.dim) && a.n !== 0 && b.n !== 0)
      no(line, `${sign === "+" ? "Adding" : "Subtracting"} these makes no sense: one is ${kind(a.dim)} and the other ${kind(b.dim)}.`);
    return { is: "amount", n: sign === "+" ? a.n + b.n : a.n - b.n, dim: a.n === 0 ? b.dim : a.dim };
  }

  private call(t: Extract<Tree, { is: "call" }>): Value {
    if (t.of.is !== "name") return no(t.line, "Only a name can have brackets after it.");
    const f = t.of.value,
      { given, line } = t;
    if (this.rules.has(f)) {
      const rule = this.rules.get(f)!;
      if (given.length) no(line, `Name what you give it: ${usage(rule)}`);
      return this.apply(rule, Object.fromEntries(Object.entries(t.named).map(([k, v]) => [k, this.value(v)])), line);
    }
    const own = this.more(t);
    if (own) return own;
    if (MATH[f]) {
      const q = this.amount(given[0]);
      if (!alike(q.dim, plain(1).dim)) no(line, `${f}() takes a plain number or an angle, and this is ${kind(q.dim)}.`);
      return plain(MATH[f](q.n));
    }
    if (f === "sqrt") return this.sum("^", this.amount(given[0]), plain(0.5), line);
    if (f === "abs") return this.each(this.value(given[0]), line, (q) => ({ ...q, n: Math.abs(q.n) }));
    if (f === "min" || f === "max") {
      const all = given.map((g) => this.amount(g));
      return all.reduce((a, b) => ((this.sum("-", a, b, line) as Quantity).n > 0 === (f === "max") ? a : b));
    }
    if (f === "size" || f === "dot" || f === "cross") {
      const [a, b = a] = given.map(this.value);
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
        return no(line, `${f}() takes lists, such as a force [Fx, Fy, Fz].`);
      const times = (i: number, j: number) => this.sum("*", a[i], b[j], line);
      if (f === "cross") return [0, 1, 2].map((k) => this.sum("-", times((k + 1) % 3, (k + 2) % 3), times((k + 2) % 3, (k + 1) % 3), line));
      const all = a.map((_, k) => times(k, k)).reduce((p, q) => this.sum("+", p, q, line)) as Quantity;
      return f === "dot" ? all : this.sum("^", all, plain(0.5), line);
    }
    return no(
      line,
      `I don't know ${f}().${like(f, [...this.rules.keys(), ...Object.keys(MATH), ...MEASURES])} See the handbook with: gusset handbook`,
    );
  }

  /** Uses a rule: checks what it's given, and works through it with nothing else in sight. */
  apply(r: Rule, given: Record<string, Value>, line: number): Value {
    const inner = new Sums(this.rules);
    for (const k of Object.keys(given))
      if (!r.takes.some((p) => p.name === k))
        no(
          line,
          `${r.name}() has no "${k}:".${like(
            k,
            r.takes.map((p) => p.name),
          )} It's used as ${usage(r)}`,
        );
    for (const p of r.takes) {
      const v =
          given[p.name] ??
          (p.or ? inner.value(p.or) : no(line, `${r.name}() needs ${p.name}${p.why ? `: ${p.why}` : ""}. It's used as ${usage(r)}`)),
        want = unit(p.unit, p.line).dim;
      if (!is(v, "amount") || !alike(v.dim, want)) no(line, `${r.name}() wants ${p.name} ${kind(want)}, and this is ${say(v)}.`);
      inner.names.set(p.name, v);
    }
    const inside = (at: number, e: unknown): never => {
      throw e instanceof Fault ? new Fault(line, `In the handbook's ${r.name}, ${r.file} line ${at}: ${e.message}`) : e;
    };
    try {
      if (r.rows.length) this.look(r, inner, line);
      for (const s of r.steps)
        if (s.is === "let") inner.names.set(s.name, inner.value(s.value));
        else if (!inner.judge(s).ok) this.outside.push(`${r.name}: it only holds for ${s.text}${s.why ? `. ${s.why}` : ""}`);
      const out = r.gives.map(
        (g) =>
          [
            g.name ?? "",
            g.value ? inner.value(g.value) : (inner.names.get(g.name!) ?? no(g.line, `Nothing in this rule is called ${g.name}.`)),
          ] as const,
      );
      this.used.add(r);
      inner.used.forEach((u) => this.used.add(u));
      this.outside.push(...inner.outside);
      return out.length === 1 && !out[0][0] ? out[0][1] : { is: "several", of: Object.fromEntries(out) };
    } catch (e) {
      return inside(e instanceof Fault ? e.line : 0, e);
    }
  }
  /** Finds a table's row. "10 mm to 12 mm" holds for all in between. Rows with one amount are points, and between two it goes straight. */
  private look(r: Rule, inner: Sums, line: number) {
    const key = r.takes[0],
      at = inner.names.get(key.name) as Quantity,
      rows = r.rows.map((w) => ({
        from: w.over && inner.amount(w.over).n,
        to: inner.amount(w.upto).n,
        values: w.values.map((v) => inner.amount(v)),
      })),
      steps = rows[0].from !== undefined,
      close = 1e-9 * Math.abs(at.n),
      i = rows.findIndex((w) => at.n <= w.to + close),
      row = rows[i],
      before = rows[i - 1];
    if (!row || (steps ? at.n < row.from! - close : !before && at.n < row.to - close))
      no(
        line,
        `${r.name} has no row for ${key.name} = ${show(at)}. It runs from ${show({ ...at, n: rows[0].from ?? rows[0].to })} to ${show({ ...at, n: rows.at(-1)!.to })}.`,
      );
    row.values.forEach((v, k) => {
      const share = steps || !before ? 1 : (at.n - before.to) / (row.to - before.to);
      if (r.columns[k])
        inner.names.set(r.columns[k], share === 1 ? v : { ...v, n: before.values[k].n + share * (v.n - before.values[k].n) });
    });
  }

  judge(s: { value: Tree; sign: string; limit: Tree; line: number }): { ok: boolean; got: Quantity } {
    const got = this.amount(s.value),
      limit = this.value(s.limit),
      over = (a: Quantity, b: Quantity) => (this.sum("-", a, b, s.line) as Quantity).n;
    const near = 1e-9 * Math.abs(got.n);
    if (is(limit, "range")) return { got, ok: over(got, limit.from) >= -near && over(got, limit.to) <= near };
    if (!is(limit, "amount") || s.sign === "within")
      return no(
        s.line,
        s.sign === "within" ? "within takes a range, as in: check ratio within 0.9..1.1" : `Expected an amount, not ${say(limit)}.`,
      );
    return { got, ok: s.sign === "<" ? over(got, limit) <= near : over(got, limit) >= -near };
  }
}

/** The names of a folder's calc sheets. */
export const calcs = (folder: string) =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".calc"))
    .map((f) => f.slice(0, -5))
    .sort();

/** Tries a rule's own examples. For the tests, and for a rule that someone has just written. */
export function proven(r: Rule, rules: Map<string, Rule>): { text: string; ok: boolean }[] {
  return r.examples.map((e) => {
    const sums = new Sums(rules),
      out = sums.apply(r, Object.fromEntries(Object.entries(e.named).map(([k, v]) => [k, sums.value(v)])), e.line),
      got = (e.of ? is(out, "several") && out.of[e.of] : out) as Quantity,
      want = sums.amount(e.value);
    if (!got || !is(got, "amount"))
      return { text: `${r.name}: say which answer the example is for, as in: example (...).${r.gives[0].name} = ...`, ok: false };
    const u = e.value.is === "number" ? e.value.unit : undefined;
    return {
      text: `${r.name}: ${show(got, u, false, e.line)}, and its example says ${show(want, u, false, e.line)}`,
      ok: alike(got.dim, want.dim) && Math.abs(got.n - want.n) <= 0.01 * Math.abs(want.n),
    };
  });
}

/** Works out a sheet. A folder needs no design yet: then it's sums alone. */
export async function calc(folder: string, name: string, built?: Built): Promise<Sheet> {
  const text = readFileSync(join(folder, `${name}.calc`), "utf8"),
    file = parse(text, phrase);
  if (file.kind !== "calc") throw new Fault(1, `Start with: calc "What it works out"`);
  if (!built && ENTRIES.some((f) => existsSync(join(folder, f)))) built = await build(openDesign(folder));
  const inches = file.says ? file.units === "in" : !!built?.inches,
    rules = handbook(folder),
    on = built && (await measures(built)),
    studies = /\bsolved\s*\(/.test(text) && built ? await solved(folder) : undefined,
    guesses = file.statements.flatMap((s) => (s.is === "let" && s.guess ? [s.name] : []));
  if (guesses.length > 6)
    throw new Fault(1, `${guesses.length} guesses make too many ways to try. Work out which six matter most, and settle the rest.`);
  const all = Array.from({ length: 2 ** guesses.length }, (_, k) =>
    worked(file, folder, name, new Sums(rules), built, on, studies, inches, (g) => (k >> guesses.indexOf(g)) & 1),
  );
  return together(all, guesses);
}
/** One sheet from the same one worked out at every end of its guesses. */
function together(all: Sheet[], guesses: string[]): Sheet {
  const [first] = all,
    last = all.at(-1)!;
  if (all.length === 1) return first;
  const spread = (rows: { got: string; n?: number }[]) => {
    const said = [...new Set(rows.map((r) => r.got))];
    if (said.length === 1) return said[0];
    if (rows.some((r) => r.n === undefined)) return `${rows[0].got}, up to ${rows.at(-1)!.got}`;
    const by = [...rows].sort((a, b) => a.n! - b.n!);
    return `${by[0].got} to ${by.at(-1)!.got}`;
  };
  return {
    ...first,
    used: [...new Set(all.flatMap((s) => s.used))],
    outside: [...new Set(all.flatMap((s) => s.outside))],
    result(path) {
      if (first.result(path) !== undefined && all.some((s) => s.result(path) !== first.result(path)))
        throw Error(
          `${first.name}.${path} hangs on a guess in ${first.name}.calc. Make that guess in the .fem instead, as a param, so that both ends of it are solved.`,
        );
      return first.result(path);
    },
    rows: first.rows.map((r, i): Row => {
      const same = all.map((s) => s.rows[i]);
      if (r.is === "body") {
        const end = last.rows[i] as typeof r;
        return { ...r, acts: r.acts.map((a, k) => (a.got === end.acts[k].got ? a : { ...a, got: `${a.got}, up to ${end.acts[k].got}` })) };
      }
      const got = spread(same as { got: string; n?: number }[]);
      if (r.is === "sum") return { ...r, got };
      const ok = same.map((s) => s.is === "check" && s.ok),
        on = guesses.filter((_, g) => ok.some((v, k) => v !== ok[k ^ (1 << g)]));
      return { ...r, got, ok: ok.every(Boolean), ...(on.length && { on }) };
    }),
  };
}
type Studies = Awaited<ReturnType<typeof solved>>;
/** Works a sheet out once, with each guess at one of its ends. */
function worked(
  file: File,
  folder: string,
  name: string,
  sums: Sums,
  built: Built | undefined,
  on: Measures | undefined,
  studies: Studies | undefined,
  inches: boolean,
  end: (guess: string) => number,
): Sheet {
  const shown = (v: Value, as?: string, line = 0): string =>
    Array.isArray(v)
      ? `[${v.map((q) => shown(q, as, line)).join(", ")}]`
      : typeof v === "string"
        ? v
        : is(v, "amount")
          ? show(v, as, inches, line)
          : is(v, "several")
            ? Object.entries(v.of)
                .map(([k, q]) => `${k} ${shown(q)}`)
                .join(", ")
            : is(v, "part")
              ? v.name
              : `${show(v.from, undefined, inches)} to ${show(v.to, undefined, inches)}`;
  if (built) sums.more = design(built, on!, folder, sums, studies);
  else
    sums.more = (t) =>
      t.is === "call" && t.of.is === "name" && [...MEASURES, "mass", "solved"].includes(t.of.value)
        ? no(t.line, `${t.of.value}() needs a design to measure, and ${folder} has none yet.`)
        : t.is === "call" && t.of.is === "name"
          ? table(t, folder, sums)
          : undefined;

  const result = (name: string) => {
    let v: Value | undefined;
    for (const [k, word] of name.split(".").entries()) v = k ? (v && is(v, "several") ? v.of[word] : undefined) : sums.names.get(word);
    return v && is(v, "amount") ? show(v, undefined, inches, 0, 7) : undefined;
  };
  const out: Sheet = { name, title: file.title, rows: [], open: [], guesses: [], used: [], outside: [], result },
    bodies = new Map<string, Act[]>();
  let body: { name: string; line: number; acts: Act[]; unknowns: Unknown[]; row: Extract<Row, { is: "body" }> } | undefined;
  /** A body is done when something else comes. Then its unknowns can be found. */
  const close = () => {
    if (!body) return;
    const { acts, unknowns, row, line } = body,
      found = balance(acts, unknowns, line),
      by = new Map<string, Act>();
    unknowns.forEach((u, k) => {
      const had = by.get(u.name) ?? { name: u.name, at: u.at, F: [0, 0, 0], M: [0, 0, 0] },
        add = (p: Point) => p.map((v, i) => v + u.way[i] * found[k]);
      by.set(u.name, u.kind === "force" ? { ...had, F: add(had.F) } : { ...had, M: add(had.M) });
    });
    for (const a of [...acts, ...by.values()]) {
      const twist = by.has(a.name) ? unknowns.find((u) => u.name === a.name)!.kind === "moment" : size(a.F) === 0,
        v = (twist ? a.M : a.F).map((n): Quantity => ({
          is: "amount",
          n: Math.abs(n) < 1e-9 * size(twist ? a.M : a.F) ? 0 : n,
          dim: twist ? MOMENT : FORCE,
        }));
      sums.names.set(a.name, v);
      row.acts.push({
        name: a.name,
        got: shown(v),
        at: a.at && shown(a.at.map((n): Quantity => ({ is: "amount", n, dim: LENGTH }))),
        found: by.has(a.name),
      });
    }
    bodies.set(body.name, [...acts, ...by.values()]);
    body = undefined;
  };
  const place = (t?: Tree) => t && sums.point(t, LENGTH, "A place"),
    direction = (t: Tree) => way(sums.point(t, plain(1).dim, "A direction"));
  const taken = new Set(
    built && [...built.sizes.map((s) => s.name), ...[...built.bodies, ...built.skeletons].map((b) => b.name.split(/[.[]/)[0])],
  );
  for (const s of file.statements) {
    if ("name" in s && s.name && taken.has(s.name))
      no(s.line, `${s.name} is already a part or a size in this design, so call this something else.`);
    if (s.is !== "act" && s.is !== "unknown") close();
    if (s.is === "act") {
      if (!body) return no(s.line, `Say which body it acts on first, on a line of its own: body shaft "Cut free of its bearings"`);
      const v = sums.point(s.value, s.kind === "force" ? FORCE : MOMENT, `A ${s.kind}`),
        at = place(s.at);
      if (s.kind === "force" && !at) no(s.line, `Say where it acts: force ${s.name} = ... at ...`);
      body.acts.push({ name: s.name, at, F: s.kind === "force" ? v : [0, 0, 0], M: s.kind === "force" ? [0, 0, 0] : v });
    } else if (s.is === "unknown") {
      if (!body) return no(s.line, `Say which body it holds first, on a line of its own: body shaft "Cut free of its bearings"`);
      const at = place(s.at);
      if (s.kind === "force" && !at) no(s.line, `Say where it acts: unknown ${s.name} at ... along ...`);
      for (const w of s.along) body.unknowns.push({ name: s.name, kind: s.kind, at, way: direction(w), line: s.line });
    } else if (s.is === "body") {
      const row: Row = { is: "body", name: s.name, why: s.why, acts: [] };
      out.rows.push(row);
      body = { name: s.name, line: s.line, acts: [], unknowns: [], row };
    } else if (s.is === "cut") {
      const acts = bodies.get(s.of) ?? no(s.line, `There's no body called ${s.of} above.${like(s.of, [...bodies.keys()])}`),
        c = cut(acts, place(s.at)!, direction(s.along), s.line);
      const v: Several = {
        is: "several",
        of: {
          bend: { is: "amount", n: c.bend, dim: MOMENT },
          twist: { is: "amount", n: c.twist, dim: MOMENT },
          shear: { is: "amount", n: c.shear, dim: FORCE },
          pull: { is: "amount", n: c.pull, dim: FORCE },
        },
      };
      sums.names.set(s.name, v);
      out.rows.push({ is: "sum", name: s.name, got: shown(v), why: "" });
    } else if (s.is === "let") {
      const all = sums.value(s.value),
        v = is(all, "range") ? (end(s.name) ? all.to : all.from) : all;
      if (is(all, "range") && !s.guess)
        no(s.line, `Is ${s.name} a guess? Then say so, and both ends are tried: let ${s.name} = guess ... "Why"`);
      if (s.guess) out.guesses.push({ name: s.name, text: shown(all), why: s.why });
      if (is(v, "amount") && !Number.isFinite(v.n)) no(s.line, `${s.name} doesn't come out as a number.`);
      sums.names.set(s.name, v);
      out.rows.push({ is: "sum", name: s.name, got: shown(v, s.as, s.line), why: s.why, ...(is(v, "amount") && { n: v.n }) });
    } else if (s.is === "check") {
      const { ok, got } = sums.judge(s);
      out.rows.push({ is: "check", text: s.text, got: shown(got, asked(s.limit)), ok, why: s.why, n: got.n });
    } else if (s.is === "open") out.open.push(s.what);
    else no(s.line, "A calc sheet has let, body, force, moment, unknown, cut, check and open lines.");
  }
  close();
  return { ...out, used: [...sums.used], outside: [...new Set(sums.outside)] };
}
/** The unit that a limit is written in. */
const asked = (t: Tree): string | undefined =>
  t.is === "number" ? t.unit : t.is === "range" ? (asked(t.to) ?? asked(t.from)) : t.is === "minus" ? asked(t.a) : undefined;

type Call = Extract<Tree, { is: "call" }>;
const several = (of: Record<string, Quantity | undefined>): Several => ({
  is: "several",
  of: Object.fromEntries(Object.entries(of).filter(([, v]) => v)) as Record<string, Value>,
});
/** What the catalog knows: material("A36"), section("W8x18"), bolt("M10 10.9") and component("SKF 6004"). */
function table(t: Call, folder: string, sums: Sums, name?: string): Value | undefined {
  const f = t.of.is === "name" ? t.of.value : "",
    first = t.given[0],
    word = name ?? (first?.is === "text" ? first.value : undefined);
  if (word === undefined) return undefined;
  const { materials, components } = shelf(folder);
  if (f === "material") {
    const m =
        materials.get(word.toLowerCase()) ??
        no(t.line, `There's no material "${word}" in the catalog. See them with: gusset catalog material`),
      mpa = (v?: number) => (v === undefined ? undefined : of(v, "MPa"));
    return several({
      modulus: mpa(m.modulus),
      yield: mpa(m.yield),
      ultimate: mpa(m.ultimate),
      endurance: mpa(m.endurance),
      density: m.density && of(m.density * 1e6, "kg/m3"),
    });
  }
  if (f === "component") {
    const c =
        components.get(word.toLowerCase()) ??
        no(t.line, `There's no component "${word}" in the catalog. Add it in a .catalog file, with the maker's ratings.`),
      row: Record<string, Quantity | undefined> = {};
    for (const part of c.text.split(/,\s*/)) {
      const [key, text] = part.split(/:\s*/),
        [, n, u] = /^([\d.]+)\s*(.*)$/.exec(text) ?? [];
      if (n && phrase(u) === u) row[key] = of(Number(n), u);
    }
    return several(row);
  }
  if (f === "bolt") {
    const b: any =
      fastener(word) ?? no(t.line, `I don't know the bolt "${word}". Write it as in bolt("M10 10.9") or bolt("1/2-13 grade 5").`);
    return several({
      d: of(b.d, "mm"),
      area: of(b.pull, "mm2"),
      ultimate: of(b.strength, "MPa"),
      proof: b.proof && of(b.proof, "MPa"),
      tight: b.proof && of(preload(b), "N"),
      torque: b.proof && of(torque(b) / 1000, "N m"),
    });
  }
  if (f === "section") {
    const area = section(word) ?? no(t.line, `I don't know the section "${word}". See them with: gusset catalog section`);
    return sized(filled(edgesOf(area)));
  }
  return undefined;
}
/** A cut's figures, as a table of sections gives them. */
function sized(c: any): Several {
  if (!c) return several({});
  const s = figures(c),
    mm = (n: number, k: number): Quantity => ({ is: "amount", n: n * MM ** k, dim: [k, 0, 0, 0] });
  const far = (k: number) => Math.max(...s.rim.map((p: number[]) => Math.abs(p[k])));
  return several({
    area: mm(s.A, 2),
    I: mm(s.Iz, 4),
    I_weak: mm(s.Iy, 4),
    Z: mm(s.Iz / far(0), 3),
    Z_weak: mm(s.Iy / far(1), 3),
    J: mm(s.J, 4),
    deep: mm(s.deep, 1),
    wide: mm(s.wide, 1),
  });
}

const solved = async (folder: string) => {
  if (!models(folder).length) throw Error("solved() compares with a stress model, and there's no .fem file yet.");
  return Promise.all(models(folder).map(async (n) => (await stress(folder, n)).study()));
};
/** What only a real design can say: its points, sizes, weights, cuts, and what its stress models found. */
function design(built: Built, on: Measures, folder: string, sums: Sums, studies?: any[]) {
  const mm = (n: number): Quantity => ({ is: "amount", n: n * MM, dim: LENGTH }),
    kg = (g: number): Quantity => ({ is: "amount", n: g / 1000, dim: [0, 1, 0, 0] }),
    number = (t: Tree) => sums.amount(t).n;
  const main = new Map(built.sizes.map((s) => [s.name, s]));
  const sizeOf = (s: { kind: string; value: number }): Quantity =>
    s.kind === "length" ? mm(s.value) : plain(s.kind === "angle" ? (s.value * Math.PI) / 180 : s.value);
  const list = (t: Tree) => on.parts(path(t, number), t.line);
  return (t: Tree): Value | undefined => {
    if (t.is === "name")
      return main.has(t.value) ? sizeOf(main.get(t.value)!) : on.body(t.value) ? { is: "part", name: t.value } : undefined;
    if (t.is === "part" || t.is === "pick") {
      const root = path(t, number).split(/[.[]/)[0];
      if (root === "?" || sums.names.has(root)) return undefined; // something worked out, and not a part
      if (on.body(path(t, number))) return { is: "part", name: path(t, number) };
      if (t.is === "pick") return undefined;
      const body: Body | undefined = on.body(path(t.of, number));
      if (!body) return undefined;
      const own = body.part.sizes.find((s) => s.name === t.name);
      if (own && !body.frames[t.name]) return sizeOf(own);
      if (!body.frames[t.name])
        no(
          t.line,
          `${body.name} has no point or size called ${t.name}. It has: ${[...Object.keys(body.frames), ...body.part.sizes.map((s) => s.name)].join(", ") || "none"}.`,
        );
      return on.spot(body, t.name, t.line).map(mm);
    }
    if (t.is !== "call" || t.of.is !== "name") return undefined;
    const f = t.of.value,
      { given, named } = t;
    if (f === "distance") {
      if (given.length !== 2) no(t.line, "Write distance(shaft.left, shaft.gear): two points.");
      const [a, b] = given.map((g) => sums.point(g, LENGTH, "A place"));
      return { is: "amount", n: size(a.map((v, k) => v - b[k])), dim: LENGTH };
    }
    if (f === "gap") {
      if (given.length !== 2) no(t.line, "Write gap(shaft, housing): two parts, or two groups such as frame.*");
      return mm(on.gap(list(given[0]), list(given[1])));
    }
    if (f === "section" && named.at && named.along) {
      const [body] = list(given[0]),
        c = slice(
          solid(body.mesh, body.matrix),
          sums.point(named.at, LENGTH, "A place").map((v) => v / MM),
          way(sums.point(named.along, plain(1).dim, "A direction")),
        );
      return c ? sized(c) : no(t.line, `That cut misses ${body.name}.`);
    }
    if (f === "material" && given[0]?.is !== "text") {
      const [body] = list(given[0]);
      return table(t, folder, sums, body.material ?? no(t.line, `${body.name} has no material.`));
    }
    if (f === "solved") {
      const name = path(given[0], number),
        only = named.case && sums.value(named.case);
      let worst = { factor: Infinity, stress: 0, moves: 0 };
      for (const { runs } of studies!)
        for (const { result } of runs)
          for (const c of result.cases) {
            if (only && !c.case.toLowerCase().includes(String(only).toLowerCase())) continue;
            for (const [n, p] of Object.entries<any>(c.parts ?? {}))
              if (on.parts(name, t.line).some((b) => b.name === n))
                worst = {
                  factor: Math.min(worst.factor, p.factor),
                  stress: Math.max(worst.stress, p.stress),
                  moves: Math.max(worst.moves, p.moves),
                };
          }
      if (worst.factor === Infinity)
        no(t.line, `No stress model has ${name}${only ? ` in a case called "${only}"` : ""} as a beam or a plate.`);
      return several({ factor: plain(worst.factor), stress: of(worst.stress, "MPa"), moves: mm(worst.moves) });
    }
    if (f === "mass" || MEASURES.includes(f)) {
      const some = given.length ? given.flatMap(list) : on.real;
      if (f === "mass") return kg(on.weight(some));
      if (f === "weight") return of((on.weight(some) / 1000) * 9.80665, "N");
      if (f === "center") return on.center(some, t.line).map(mm);
      const [low, high] = on.reach(some, f === "wide" ? 0 : f === "deep" ? 1 : 2);
      return mm(f === "low" ? low : f === "high" ? high : high - low);
    }
    return table(t, folder, sums);
  };
}
