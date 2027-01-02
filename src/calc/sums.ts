// Works out sums on amounts that know their units. A calc sheet, a structural model and a handbook's rules all go through here.
import { MEASURES } from "../assembly/measures.ts";
import { like, type Tree } from "../language/parse.ts";
import type { Point } from "../language/shapes.ts";
import { Fault } from "../language/words.ts";
import { alike, combined, kind, plain, show, unit, type Dim, type Quantity } from "../language/units.ts";
import { usage, type Rule } from "./rules.ts";

export type Several = { is: "several"; of: Record<string, Value> };
export type Value =
  | Quantity
  | Value[]
  | string
  | Several
  | { is: "part"; name: string }
  | { is: "range"; from: Quantity; to: Quantity }
  | /** Not to be had yet, and why. */ { is: "later"; why: string };

export const FORCE: Dim = [1, 1, -2, 0],
  MOMENT: Dim = [2, 1, -2, 0],
  LENGTH: Dim = [1, 0, 0, 0],
  STRESS: Dim = [-1, 1, -2, 0],
  ENERGY = MOMENT;
export const of = (n: number, u: string): Quantity => {
  const one = unit(u, 0);
  return { ...one, n: n * one.n };
};
/** A mass where a force is wanted stands for what it weighs. */
export const weighed = (q: Quantity): Quantity => (alike(q.dim, [0, 1, 0, 0]) ? { ...q, n: q.n * 9.80665, dim: FORCE } : q);
export const is = <K extends string>(v: Value, k: K): v is Extract<Value, { is: K }> =>
  typeof v === "object" && !Array.isArray(v) && v.is === k;
export const say = (v: Value): string =>
  typeof v === "string"
    ? `"${v}"`
    : Array.isArray(v)
      ? "a list"
      : v.is === "amount"
        ? kind(v.dim)
        : `a ${v.is === "several" ? "set of answers" : v.is}`;
/** Something that this file can't have, because it comes from what's waiting for it. */
export class Later extends Fault {}
export const no = (line: number, message: string): never => {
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
  up: [0, 0, 1].map(plain),
  down: [0, 0, -1].map(plain),
  left: [-1, 0, 0].map(plain),
  right: [1, 0, 0].map(plain),
  front: [0, -1, 0].map(plain),
  back: [0, 1, 0].map(plain),
  rigid: plain(Infinity),
};

/** Works out sums. What it can't do itself, such as measure a part, it asks `more` for. */
export class Sums {
  names = new Map<string, Value>();
  rules: Map<string, Rule>;
  others: Map<string, Value>;
  used = new Set<Rule>();
  /** What a bare number is where a length is wanted, in m: the file's own unit, if it has one. */ bare: number | undefined = 1e-3;
  outside: string[] = [];
  more: (t: Tree) => Value | undefined = () => undefined;
  /** `others` are the answers of other sheets, by name. */
  constructor(rules: Map<string, Rule>, others: Map<string, Value> = new Map()) {
    this.rules = rules;
    this.others = others;
  }

  value = (t: Tree): Value => {
    const v = this.found(t);
    if (is(v, "later")) throw new Later(t.line, v.why);
    return v;
  };
  private found = (t: Tree): Value => {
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
          this.others.get(t.value) ??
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
          no(
            t.line,
            `There's no "${t.name}" in ${t.of.is === "name" ? t.of.value : "it"}.${like(t.name, Object.keys(v.of))} It has: ${Object.keys(v.of).join(", ")}.`,
          )
        );
      }
      case "sum":
        return this.sum(t.sign, this.beside(t.a, t), this.beside(t.b, t), t.line);
      case "call":
        return this.call(t);
    }
    return no(t.line, "That's for shapes, not for sums.");
  };
  /** One side of a sum. A number that's written bare, added to a length, is a length too: foot + 2. One that was worked out isn't. */
  private beside(t: Tree, whole: Extract<Tree, { is: "sum" }>): Value {
    const v = this.value(t);
    if (t.is !== "number" || t.unit || !"+-".includes(whole.sign)) return v;
    const other = this.value(t === whole.a ? whole.b : whole.a);
    return is(other, "amount") && alike(other.dim, LENGTH) ? this.long(v as Quantity, t.line)! : v;
  }
  amount(t: Tree): Quantity {
    const v = this.value(t);
    if (!is(v, "amount")) return no(t.line, `Expected an amount here, not ${say(v)}.`);
    if (!Number.isFinite(v.n))
      no(t.line, "This doesn't come out as a number. Is something divided by zero, or a root taken of less than nothing?");
    return v;
  }
  /** A length. A bare number is one in the file's own units. */
  length(t: Tree): Quantity {
    const q = this.amount(t);
    return this.long(q, t.line) ?? no(t.line, `This should be a length, and it's ${kind(q.dim)}.`);
  }
  /** An amount as a length, if it can be one. */
  long(q: Quantity, line: number): Quantity | undefined {
    if (alike(q.dim, LENGTH)) return q;
    if (!alike(q.dim, plain(1).dim)) return undefined;
    if (this.bare === undefined && q.n)
      no(line, `Say what ${+q.n.toPrecision(4)} is in, as in 5 mm: this file has no units line, and there's no design to take them from.`);
    return { is: "amount", n: q.n * (this.bare ?? 0), dim: LENGTH };
  }
  /** A force in N. A mass stands for its weight. */
  force(v: Value, line: number): number {
    const q = is(v, "amount") ? weighed(v) : no(line, `This should be a force, not ${say(v)}.`);
    return alike(q.dim, FORCE) ? q.n : no(line, `This should be a force, as in 200 lb or 900 N, and it's ${kind(q.dim)}.`);
  }
  /** Three amounts of one kind, as plain numbers in SI. */
  point(t: Tree, dim: Dim, what: string): Point {
    const v = this.value(t);
    if (!Array.isArray(v) || v.length !== 3) return no(t.line, `${what} needs three amounts, as in [0, 0, -2 kN], not ${say(v)}.`);
    return v.map((q) => {
      if (!is(q, "amount")) return no(t.line, `${what} needs three amounts.`);
      if (dim === FORCE) q = weighed(q);
      if (dim === LENGTH) q = this.long(q, t.line) ?? q;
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
    if (!alike(a.dim, b.dim) && a.n !== 0 && b.n !== 0) {
      const [bare] = [a, b].filter((q) => alike(q.dim, plain(1).dim));
      if (bare)
        no(
          line,
          `${sign === "+" ? "Adding" : "Subtracting"} these makes no sense: ${+bare.n.toPrecision(6)} has no unit, and the other is ${kind((bare === a ? b : a).dim)}.`,
        );
      no(line, `${sign === "+" ? "Adding" : "Subtracting"} these makes no sense: one is ${kind(a.dim)} and the other ${kind(b.dim)}.`);
    }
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
    if (f === "atan2") {
      const [y, x] = given.map((g) => this.amount(g));
      if (!x || !alike(y.dim, x.dim)) no(line, "atan2(up, along) takes two amounts of one kind.");
      return plain(Math.atan2(y.n, x.n));
    }
    if (f === "sqrt") return this.sum("^", this.amount(given[0]), plain(0.5), line);
    if (f === "abs") return this.each(this.value(given[0]), line, (q) => ({ ...q, n: Math.abs(q.n) }));
    if (f === "min" || f === "max") {
      const some = given.map((g) => this.amount(g)),
        { dim } = some.find((q) => q.n) ?? some[0],
        all = some.map((q) => (q.n ? q : { ...q, dim })); // 0 is nothing in any unit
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
      `I don't know ${f}().${like(f, [...this.rules.keys(), ...Object.keys(MATH), ...MEASURES, "landing", "rest", "solved"])} See the formulas with: gusset find formula`,
    );
  }

  /** Uses a rule: checks what it's given, and works through it with nothing else in sight. */
  apply(r: Rule, given: Record<string, Value>, line: number): Value {
    const inner = new Sums(this.rules);
    inner.bare = undefined;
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
      // A mass stands for its weight, for each length of a beam too
      const heavy = is(v, "amount") && want.map((w, i) => w - v.dim[i]);
      if (heavy && alike(heavy as Dim, [1, 0, -2, 0])) {
        inner.names.set(p.name, { ...(v as Quantity), n: (v as Quantity).n * 9.80665, dim: want });
        continue;
      }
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
      given = this.value(s.limit),
      // Beside a length, a bare number is one too
      sized = (q: Quantity) => (alike(got.dim, LENGTH) ? (this.long(q, s.line) ?? q) : q),
      limit: Value = is(given, "amount")
        ? sized(given)
        : is(given, "range")
          ? { ...given, from: sized(given.from), to: sized(given.to) }
          : given,
      force = [got, ...(is(limit, "range") ? [limit.from, limit.to] : is(limit, "amount") ? [limit] : [])].some((q) => alike(q.dim, FORCE)),
      own = (q: Quantity) => (force ? weighed(q) : q), // weight(pin) < 1 kg is what anyone would say
      over = (a: Quantity, b: Quantity) => (this.sum("-", own(a), own(b), s.line) as Quantity).n;
    // What's measured on a shape is off by parts in a billion, and a top that's 38 in high is within 32..38 in
    const near = 1e-6 * Math.abs(got.n);
    if (is(limit, "range")) return { got, ok: over(got, limit.from) >= -near && over(got, limit.to) <= near };
    if (!is(limit, "amount") || s.sign === "within")
      return no(
        s.line,
        s.sign === "within" ? "within takes a range, as in: check ratio within 0.9..1.1" : `Expected an amount, not ${say(limit)}.`,
      );
    return { got, ok: s.sign === "<" ? over(got, limit) <= near : over(got, limit) >= -near };
  }
}
