// Words to statements. Nothing is worked out here.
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
);

export type Statement = { line: number } & (
  | { is: "size"; kind: "size" | "count"; name: string; value: Tree; within?: Tree; why: string }
  | { is: "let"; name: string; value: Tree }
  | { is: "frame"; name: string; value: Tree }
  | { is: "make"; name: string; value: Tree }
  | { is: "about"; word: string; text: string; named: Record<string, Tree> }
  | { is: "note"; of: string; name?: string; text: string }
  | { is: "use"; name: string; file: string; named: Record<string, Tree> }
  | { is: "put"; moving: Tree; onto: Tree; facing: boolean }
  | { is: "joint"; name: string; value: Tree; closes: boolean }
  | { is: "pose"; name: string; named: Record<string, Tree> }
);

export type File = {
  kind: "part" | "assembly";
  title: string;
  units: string;
  /** What reports are written in: "in" also means pounds. */ show: string;
  statements: Statement[];
};

export function parse(text: string): File {
  const all = words(text);
  let i = 0;
  const here = () => all[i] ?? { is: "end" as const, line: all.at(-1)?.line ?? 1 };
  const isSign = (s: string) => {
    const w = here();
    return w.is === "sign" && w.value === s;
  };
  const isName = (s: string) => {
    const w = here();
    return w.is === "name" && w.value === s;
  };
  const take = (s: string) => (isSign(s) || isName(s) ? (i++, true) : false);
  const show = (w: Word) => (w.is === "end" ? "the end of the line" : `"${w.value}"`);
  const need = (s: string) => {
    if (!take(s)) throw new Fault(here().line, `Expected "${s}" here, but found ${show(here())}.`);
  };
  const name = (what: string) => {
    const w = here();
    if (w.is !== "name") throw new Fault(w.line, `Expected ${what} here, but found ${show(w)}.`);
    i++;
    return w.value;
  };
  const quoted = () => {
    const w = here();
    if (w.is !== "text") return undefined;
    i++;
    return w.value;
  };

  const whole = (): Tree => {
    const { line } = here(),
      a = range();
    return take("on") ? { line, is: "on", a, place: range() } : a;
  };
  const range = (): Tree => {
    const { line } = here(),
      from = turned();
    if (!take("..")) return from;
    const to = turned(),
      bare = from.is === "minus" ? from.a : from,
      end = to.is === "minus" ? to.a : to;
    if (bare.is === "number" && end.is === "number") bare.unit ??= end.unit; // in 32..40 in, both are inches
    return { line, is: "range", from, to };
  };
  const turned = (): Tree => {
    const { line } = here(),
      a = sum(),
      along = take("along") ? product() : undefined,
      by = take("turned") ? sum() : undefined;
    return along || by ? { line, is: "turned", a, along, by } : a;
  };
  const chain = (next: () => Tree, signs: string[]) => () => {
    let a = next();
    for (let sign; (sign = signs.find(isSign));) {
      const { line } = here();
      i++;
      a = { line, is: "sum", sign, a, b: next() };
    }
    return a;
  };
  const one = (): Tree => {
    const w = here(),
      { line } = w;
    if (take("-")) return { line, is: "minus", a: one() };
    let a: Tree;
    if (take("(")) {
      a = whole();
      need(")");
    } else if (take("[")) {
      const items: Tree[] = [];
      while (!take("]")) {
        items.push(whole());
        if (!isSign("]")) need(",");
      }
      a = { line, is: "list", items };
    } else if (w.is === "number" || w.is === "text" || w.is === "name") {
      i++;
      a = { ...w };
    } else throw new Fault(line, `Expected a value here, but found ${show(w)}.`);
    for (;;) {
      if (isSign("(")) a = { line, is: "call", of: a, ...inside() };
      else if (take("[")) {
        a = { line, is: "pick", of: a, which: sum() };
        need("]");
      } else if (take(".")) a = { line, is: "part", of: a, name: name("a name") };
      else return a;
    }
  };
  const product = chain(one, ["*", "/"]),
    sum = chain(product, ["+", "-", "&"]);
  /** What's in a call's brackets: values, and values with a name. */
  const inside = () => {
    const given: Tree[] = [],
      named: Record<string, Tree> = {};
    need("(");
    while (!take(")")) {
      const next = all[i + 1];
      if (here().is === "name" && next?.is === "sign" && next.value === ":") {
        const key = name("a name");
        i++;
        named[key] = whole();
      } else given.push(whole());
      if (!isSign(")")) need(",");
    }
    return { given, named };
  };
  const only = () => (isSign("(") ? inside().named : {});

  while (here().is === "end" && i < all.length) i++;
  const kind = name(`"part" or "assembly"`);
  if (kind !== "part" && kind !== "assembly")
    throw new Fault(here().line, `A file starts with "part" or "assembly", and then its title in quotes.`);
  const file: File = { kind, title: quoted() ?? "", units: "mm", show: "", statements: [] },
    put = file.statements;
  while (i < all.length) {
    if (here().is === "end") {
      i++;
      continue;
    }
    const { line } = here(),
      word = name("a word");
    if (isSign("=")) {
      i++;
      put.push({ line, is: "make", name: word, value: whole() });
    } else if (word === "units") {
      const unit = () => {
        const w = name("mm, cm or in");
        if (!["mm", "cm", "in", "inch"].includes(w)) throw new Fault(line, `Units are mm, cm or in, not ${w}.`);
        return w === "inch" ? "in" : w;
      };
      file.units = unit();
      if (take("show")) file.show = unit();
    } else if (word === "size" || word === "count") {
      const own = name("a name");
      need("=");
      const value = sum(),
        within = take("within") ? range() : undefined;
      put.push({ line, is: "size", kind: word, name: own, value, within, why: quoted() ?? "" });
    } else if (word === "let" || word === "frame") {
      const own = name("a name");
      need("=");
      put.push({ line, is: word, name: own, value: whole() });
    } else if (["material", "color", "bought", "designation"].includes(word)) {
      const text = quoted() ?? "";
      put.push({ line, is: "about", word, text, named: only() });
    } else if (word === "made") {
      need("by");
      let text = "";
      while (here().is !== "end") {
        const w = here();
        if (w.is !== "end") text += ` ${w.value}`;
        i++;
      }
      put.push({ line, is: "about", word: "made by", text: text.trim(), named: {} });
    } else if (word === "mass") put.push({ line, is: "about", word, text: "", named: { value: sum() } });
    else if (word === "note") {
      const of = name("a feature"),
        side = take(".") ? name("one of its faces") : undefined;
      put.push({ line, is: "note", of, name: side, text: quoted() ?? "" });
    } else if (word === "use") {
      const own = name("a name"),
        other = take("=") ? name("a file's name") : own;
      put.push({ line, is: "use", name: own, file: other, named: only() });
    } else if (word === "put") {
      const moving = one(),
        facing = isName("facing");
      if (!facing) need("on");
      else i++;
      put.push({ line, is: "put", moving, onto: turned(), facing });
    } else if (word === "joint" || word === "close") {
      const own = name("a name");
      need("=");
      put.push({ line, is: "joint", name: own, value: one(), closes: word === "close" });
    } else if (word === "pose") put.push({ line, is: "pose", name: name("a name"), named: only() });
    else
      throw new Fault(line, `I don't know "${word}" at the start of a line.${like(word, STARTS)} To name something, write ${word} = ...`);
    if (here().is !== "end") throw new Fault(here().line, `I didn't expect ${show(here())} here.`);
  }
  file.show ||= file.units;
  return file;
}

const STARTS = [
  "part",
  "assembly",
  "units",
  "size",
  "count",
  "let",
  "frame",
  "material",
  "color",
  "made",
  "bought",
  "designation",
  "mass",
  "use",
  "put",
  "joint",
  "close",
  "pose",
  "note",
];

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
