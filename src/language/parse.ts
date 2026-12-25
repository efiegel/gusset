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
  | {
      is: "let";
      name: string;
      value: Tree;
      as?: string;
      why: string;
      /** Nobody knows it: a range, and both ends are tried. */ guess?: boolean;
    }
  | { is: "frame"; name: string; value: Tree }
  | { is: "make"; name: string; value: Tree }
  | { is: "about"; word: string; text: string; named: Record<string, Tree> }
  | { is: "note"; of: string; face: string; text: string }
  | { is: "use"; name: string; file: string; named: Record<string, Tree> }
  | { is: "put"; moving: Tree; onto: Tree; facing: boolean }
  | { is: "joint"; name: string; value: Tree; closes: boolean }
  | { is: "pose"; name: string; named: Record<string, Tree> }
  | { is: "bolt"; name: string; size: string; at: Tree; why: string }
  | { is: "weld"; leg: Tree; filler: string }
  | { is: "buy"; count: Tree; what: string; why: string }
  | { is: "check"; text: string; value: Tree; sign: "<" | ">" | "within"; limit: Tree; why: string }
  | { is: "open"; what: string }
  // On a calc sheet
  | { is: "body"; name: string; why: string }
  | { is: "act"; kind: "force" | "moment"; name: string; value: Tree; at?: Tree; why: string }
  | { is: "unknown"; kind: "force" | "moment"; name: string; at?: Tree; along: Tree[]; why: string }
  | { is: "cut"; name: string; of: string; at: Tree; along: Tree }
  // In a handbook
  | { is: "rule"; name: string; title: string }
  | { is: "source"; text: string }
  | { is: "takes"; name: string; unit: string; or?: Tree; why: string }
  | { is: "gives"; name?: string; value?: Tree; as?: string; why: string }
  | { is: "columns"; names: string[] }
  | { is: "row"; over?: Tree; upto: Tree; values: Tree[] }
  | { is: "example"; named: Record<string, Tree>; value: Tree; of?: string; why: string }
);

export type File = {
  kind: "part" | "assembly" | "weldment" | "brief" | "calc" | "handbook";
  title: string;
  units: string;
  /** Whether it says its units, or leaves them to the design that it goes with. */ says: boolean;
  /** What reports are written in: "in" also means pounds. */ show: string;
  statements: Statement[];
};

/** `units` is for files that count in more than lengths: see words(). */
export function parse(text: string, units?: (text: string) => string): File {
  const all = words(text, units),
    lines = text.split("\n");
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
    if (take("-")) return { line, is: "minus", a: units ? power() : one() };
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
      } else if (take(".")) a = { line, is: "part", of: a, name: take("*") ? "*" : name("a name") };
      else return a;
    }
  };
  const power = (): Tree => {
    const { line } = here(),
      a = one();
    return units && take("^") ? { line, is: "sum", sign: "^", a, b: power() } : a;
  };
  const product = chain(power, ["*", "/"]),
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

  /** What to write an amount in: as kN m */
  const unit = () => {
    if (!units || !take("as")) return undefined;
    let text = "";
    for (let w = here(); w.is === "name" || w.is === "number" || (w.is === "sign" && w.value === "/"); w = here()) {
      text += w.is === "name" && text && !text.endsWith("/") ? ` ${w.value}` : w.value;
      i++;
    }
    return text;
  };
  /** Lines that only a calc sheet or a handbook has. */
  const HAND: Record<string, (line: number) => Statement> = {
    body: (line) => ({ line, is: "body", name: name("a name"), why: quoted() ?? "" }),
    force: (line) => act(line, "force"),
    moment: (line) => act(line, "moment"),
    unknown: (line) => {
      const kind = take("moment") ? "moment" : "force",
        own = name("a name"),
        at = take("at") ? sum() : undefined,
        along: Tree[] = [];
      if (!take(kind === "moment" ? "about" : "along"))
        throw new Fault(line, "An unknown is written: unknown left at shaft.left along y, z   or: unknown moment brake about x");
      do along.push(product());
      while (take(","));
      return { line, is: "unknown", kind, name: own, at, along, why: quoted() ?? "" };
    },
    cut: (line) => {
      const own = name("a name");
      need("=");
      const of = name("a body"),
        at = take("at") ? sum() : undefined,
        along = take("along") ? product() : undefined;
      if (!at || !along) throw new Fault(line, `A cut is written: cut ${own} = ${of} at shaft.gear along x`);
      return { line, is: "cut", name: own, of, at, along };
    },
    rule: (line) => ({ line, is: "rule", name: name("a name"), title: quoted() ?? "" }),
    source: (line) => ({ line, is: "source", text: quoted() ?? "" }),
    takes: (line) => {
      const own = name("a name");
      need(":");
      i--;
      const w = all[i];
      if (w.is === "sign") w.value = "as"; // what follows is a unit
      const text = unit() ?? "";
      return { line, is: "takes", name: own, unit: text, or: take("=") ? sum() : undefined, why: quoted() ?? "" };
    },
    gives: (line) => {
      const next = all[i + 1],
        own =
          here().is === "name" &&
          ((next.is === "sign" && next.value === "=") ||
            next.is === "end" ||
            next.is === "text" ||
            (next.is === "name" && next.value === "as"));
      const called = own ? name("a name") : undefined,
        value = !own || take("=") ? sum() : undefined;
      return { line, is: "gives", name: called, value, as: unit(), why: quoted() ?? "" };
    },
    columns: (line) => {
      const names = [name("a name")];
      while (take(",")) names.push(name("a name"));
      return { line, is: "columns", names };
    },
    row: (line) => {
      const a = sum(),
        upto = take("to") ? sum() : undefined;
      need(":");
      const values = [sum()];
      while (take(",")) values.push(sum());
      return { line, is: "row", over: upto && a, upto: upto ?? a, values };
    },
    example: (line) => {
      const { named } = inside(),
        of = take(".") ? name("what it gives") : undefined;
      need("=");
      return { line, is: "example", named, of, value: sum(), why: quoted() ?? "" };
    },
  };
  const act = (line: number, kind: "force" | "moment"): Statement => {
    const own = name("a name");
    need("=");
    return { line, is: "act", kind, name: own, value: sum(), at: take("at") ? sum() : undefined, why: quoted() ?? "" };
  };

  while (here().is === "end" && i < all.length) i++;
  const kind = name(`"part", "weldment" or "assembly"`);
  if (kind !== "part" && kind !== "assembly" && kind !== "weldment" && kind !== "brief" && kind !== "calc" && kind !== "handbook")
    throw new Fault(here().line, `A file starts with "part", "weldment", "assembly", "brief" or "calc", and then its title in quotes.`);
  const file: File = { kind, title: quoted() ?? "", units: "mm", says: false, show: "", statements: [] },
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
      file.says = true;
      if (take("show")) file.show = unit();
    } else if (word === "size" || word === "count") {
      const own = name("a name");
      need("=");
      const value = sum(),
        within = take("within") ? range() : undefined;
      put.push({ line, is: "size", kind: word, name: own, value, within, why: quoted() ?? "" });
    } else if (word === "let") {
      const own = name("a name");
      need("=");
      const guess = !!units && take("guess"),
        value = whole();
      if (guess && value.is !== "range")
        throw new Fault(line, `A guess is a range, and both of its ends are tried: let ${own} = guess 30..150 lb "Why"`);
      put.push({ line, is: word, name: own, value, as: unit(), why: quoted() ?? "", ...(guess && { guess }) });
    } else if (word === "frame") {
      const own = name("a name");
      need("=");
      put.push({ line, is: word, name: own, value: whole() });
    } else if (units && word in HAND) {
      put.push(HAND[word](line));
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
    } else if (word === "stands") {
      need("for");
      put.push({ line, is: "about", word: "stands for", text: quoted() ?? "", named: {} });
    } else if (word === "mass") put.push({ line, is: "about", word, text: "", named: { value: sum() } });
    else if (word === "note") {
      const of = here(),
        face = /^\s*note\s+([^"]*?)\s*"/.exec(lines[line - 1])?.[1] ?? "";
      if (of.is !== "name") throw new Fault(line, `A note is written: note bore.sides "H7, reamed"`);
      one();
      put.push({ line, is: "note", of: of.value, face, text: quoted() ?? "" });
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
    } else if (word === "bolt") {
      const own = name("a name");
      need("=");
      const size = quoted();
      if (size === undefined || !take("at"))
        throw new Fault(line, `A bolt is written: bolt ${own} = "M10 10.9" at hub.bolts "Why this size"`);
      put.push({ line, is: "bolt", name: own, size, at: turned(), why: quoted() ?? "" });
    } else if (word === "weld") put.push({ line, is: "weld", leg: product(), filler: quoted() ?? "" });
    else if (word === "buy") {
      const count = sum(),
        what = quoted();
      if (what === undefined) throw new Fault(line, 'Write what to buy as: buy 8 "M10 x 35 bolt, 10.9" "Axle bearings"');
      put.push({ line, is: "buy", count, what, why: quoted() ?? "" });
    } else if (word === "open") put.push({ line, is: "open", what: quoted() ?? "" });
    else if (word === "check") {
      const text = (lines[line - 1] ?? "").replace(/^\s*check\s+/, "").replace(/\s*("[^"]*"\s*)?(\/\/.*)?$/, ""),
        value = sum(),
        sign = (["<", ">", "within"] as const).find(take);
      if (!sign) throw new Fault(line, `Expected <, > or within here, as in: check weight() < 85 kg "Two people can lift it"`);
      take("="); // at a real thing's size, < and <= are the same
      put.push({ line, is: "check", text, value, sign, limit: range(), why: quoted() ?? "" });
    } else if (word === "pose") put.push({ line, is: "pose", name: name("a name"), named: only() });
    else
      throw new Fault(line, `I don't know "${word}" at the start of a line.${like(word, STARTS)} To name something, write ${word} = ...`);
    if (here().is !== "end") throw new Fault(here().line, `I didn't expect ${show(here())} here.`);
  }
  file.show ||= file.units;
  return file;
}

const STARTS = [
  "body",
  "force",
  "moment",
  "unknown",
  "cut",
  "part",
  "weldment",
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
  "stands",
  "designation",
  "mass",
  "use",
  "put",
  "joint",
  "bolt",
  "weld",
  "buy",
  "check",
  "open",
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
