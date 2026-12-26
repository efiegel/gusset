// Words to trees: names, amounts, points, sums and calls, the same in every kind of file. What a line means is in parse.ts, and nothing is worked out here.
import { Fault, words, type Word } from "./words.ts";

export type Tree = { line: number } & (
  | { is: "number"; value: number; unit?: string }
  | { is: "text"; value: string }
  | { is: "name"; value: string }
  | { is: "list"; items: Tree[] }
  | { is: "range"; from: Tree; to: Tree }
  | { is: "sum"; sign: string; a: Tree; b: Tree }
  | { is: "minus"; a: Tree }
  | { is: "call"; of: Tree; given: Tree[]; named: Record<string, Tree> }
  | { is: "pick"; of: Tree; which: Tree }
  | { is: "part"; of: Tree; name: string }
  | { is: "on"; a: Tree; place: Tree }
  | { is: "turned"; a: Tree; along?: Tree; by?: Tree }
  /** A part at the place nearest to another: rail at skeleton.wheel */
  | { is: "at"; a: Tree; place: Tree }
  | { is: "except"; a: Tree[]; b: Tree[] }
);

/** Every tree in some statements. */
export function* trees(from: unknown): Generator<Tree> {
  if (!from || typeof from !== "object") return;
  if ("is" in from && "line" in from) yield from as Tree;
  for (const v of Object.values(from)) yield* trees(v);
}

/** Goes through a file's words, one at a time. `sums` is for files that work things out, such as a sheet or a structural model: they have powers, and places after `at`. */
export class Reader {
  all: Word[];
  lines: string[];
  sums: boolean;
  i = 0;
  constructor(text: string, sums = true) {
    this.all = words(text);
    this.lines = text.split("\n");
    this.sums = sums;
  }

  get here(): Word {
    return this.all[this.i] ?? { is: "end", line: this.all.at(-1)?.line ?? 1 };
  }
  get next(): Word | undefined {
    return this.all[this.i + 1];
  }
  get done() {
    return this.i >= this.all.length;
  }
  isSign(s: string) {
    const w = this.here;
    return w.is === "sign" && w.value === s;
  }
  isName(s: string) {
    const w = this.here;
    return w.is === "name" && w.value === s;
  }
  /** Whether a word or a sign is next. If so, it's passed. */
  take = (s: string) => (this.isSign(s) || this.isName(s) ? (this.i++, true) : false);
  need(s: string) {
    if (!this.take(s)) throw new Fault(this.here.line, `Expected "${s}" here, but found ${show(this.here)}.`);
  }
  name(what: string) {
    const w = this.here;
    if (w.is !== "name") throw new Fault(w.line, `Expected ${what} here, but found ${show(w)}.`);
    this.i++;
    return w.value;
  }
  quoted() {
    const w = this.here;
    if (w.is !== "text") return undefined;
    this.i++;
    return w.value;
  }

  whole = (): Tree => {
    const { line } = this.here,
      a = this.range();
    if (this.take("on")) return { line, is: "on", a, place: this.range() };
    if (this.sums && this.take("at")) return { line, is: "at", a, place: this.sum() };
    return this.sums && this.take("except") ? { line, is: "except", a: [a], b: [this.sum()] } : a;
  };
  range = (): Tree => {
    const { line } = this.here,
      from = this.turned();
    if (!this.take("..")) return from;
    const to = this.turned(),
      bare = from.is === "minus" ? from.a : from,
      end = to.is === "minus" ? to.a : to;
    if (bare.is === "number" && end.is === "number") bare.unit ??= end.unit; // in 32..40 in, both are inches
    return { line, is: "range", from, to };
  };
  turned = (): Tree => {
    const { line } = this.here,
      a = this.sum(),
      along = this.take("along") ? this.product() : undefined,
      by = this.take("turned") ? this.sum() : undefined;
    return along || by ? { line, is: "turned", a, along, by } : a;
  };
  private chain(next: () => Tree, signs: string[]): Tree {
    let a = next();
    for (let sign; (sign = signs.find((s) => this.isSign(s)));) {
      const { line } = this.here;
      this.i++;
      a = { line, is: "sum", sign, a, b: next() };
    }
    return a;
  }
  sum = (): Tree => this.chain(this.product, ["+", "-", "&"]);
  product = (): Tree => this.chain(this.power, ["*", "/"]);
  private power = (): Tree => {
    const { line } = this.here,
      a = this.one();
    return this.sums && this.take("^") ? { line, is: "sum", sign: "^", a, b: this.power() } : a;
  };
  one = (): Tree => {
    const w = this.here,
      { line } = w;
    if (this.take("-")) return { line, is: "minus", a: this.sums ? this.power() : this.one() };
    let a: Tree;
    if (this.take("(")) {
      a = this.whole();
      this.need(")");
    } else if (this.take("[")) a = this.list(line);
    else if (this.isSign("*") || w.is === "name") a = { line, is: "name", value: this.starred() };
    else if (w.is === "number" || w.is === "text") {
      this.i++;
      a = { ...w };
    } else throw new Fault(line, `Expected a value here, but found ${show(w)}.`);
    for (;;) {
      if (this.isSign("(")) a = { line, is: "call", of: a, ...this.inside() };
      else if (this.take("[")) {
        a = { line, is: "pick", of: a, which: this.range() };
        this.need("]");
      } else if (this.take(".")) {
        a = { line, is: "part", of: a, name: this.starred() };
      } else return a;
    }
  };
  /** A * that stands for part of a name, and isn't the sign in a sum: rail_*, frame.* or *_rail. */
  private star(before: boolean): string {
    const { next } = this,
      ends =
        !next ||
        next.is === "end" ||
        next.is === "text" ||
        (next.is === "sign" ? ")],:.<>".includes(next.value) : next.is === "name" && (before || AFTER.includes(next.value))),
      { here } = this;
    return here.is === "sign" && here.value === "*" && (before || here.tight) && ends ? (this.i++, "*") : "";
  }
  private starred(): string {
    const first = this.star(true);
    const { here } = this;
    if (first && (here.is !== "name" || AFTER.includes(here.value))) return first;
    return first + this.name("a name") + this.star(false);
  }
  /** A list, once its bracket is open. One unit may follow it all: [1, 2, 0] in */
  private list(line: number): Tree {
    const items: Tree[] = [];
    while (!this.take("]")) {
      items.push(this.whole());
      if (!this.isSign("]")) this.need(",");
    }
    const u = this.here;
    if (u.is === "unit") {
      this.i++;
      for (const t of items) {
        const n = t.is === "minus" ? t.a : t;
        if (n.is === "number") n.unit ??= u.value;
      }
    }
    return { line, is: "list", items };
  }
  /** What's in a call's brackets: values, and values with a name. */
  inside() {
    const given: Tree[] = [],
      named: Record<string, Tree> = {};
    this.need("(");
    while (!this.take(")")) {
      const { next } = this;
      if (this.here.is === "name" && next?.is === "sign" && next.value === ":") {
        const key = this.name("a name");
        this.i++;
        named[key] = this.whole();
      } else given.push(this.whole());
      if (!this.isSign(")")) this.need(",");
    }
    return { given, named };
  }
  /** Values with a name, if there are brackets. */
  named = () => (this.isSign("(") ? this.inside().named : {});

  /** What to write an amount in: as kN m */
  unit() {
    if (!this.sums || !this.take("as")) return undefined;
    let text = "";
    for (let w = this.here; w.is === "name" || w.is === "number" || (w.is === "sign" && w.value === "/"); w = this.here) {
      text += w.is === "name" && text && !text.endsWith("/") ? ` ${w.value}` : w.value;
      this.i++;
    }
    return text;
  }
}
/** Words that end a group of names. */
const AFTER = ["to", "at", "as", "except", "along", "toward", "about", "when", "through", "on", "from"];
const show = (w: Word) => (w.is === "end" ? "the end of the line" : `"${w.value}"`);
export { show as shown };

/** " Did you mean X?", if one of the words is close. */
export function like(word: string, known: string[]): string {
  const far = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, k) => k);
    for (let i = 1; i <= a.length; i++)
      row = row.reduce<number[]>(
        (next, up, j) => [...next, j ? Math.min(up + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i],
        [],
      );
    return [...a].sort().join() === [...b].sort().join() ? Math.min(1, row[b.length]) : row[b.length]; // swapped letters are one slip
  };
  const best = known.map((k) => ({ k, d: far(word.toLowerCase(), k.toLowerCase()) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d <= Math.max(1, Math.floor(word.length / 3)) ? ` Did you mean "${best.k}"?` : "";
}
