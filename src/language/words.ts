// Text to words. A line ends a statement, unless a bracket is still open.

import { phrase } from "./units.ts";

/** A mistake in a design, with the line it's on. */
export class Fault extends Error {
  line: number;
  file?: string;
  /** What else is wrong, if more was found at once. */ more: Fault[] = [];
  constructor(line: number, message: string, file?: string) {
    super(file ? `In ${file}${line ? `, line ${line}` : ""}: ${message}` : message);
    this.line = line;
    this.file = file;
  }
}
/** Does some work on a file. A mistake found on the way says which file it's in. */
export function within<T>(file: string, work: () => T): T {
  try {
    const done = work();
    return done instanceof Promise ? (done.catch((e) => Promise.reject(faultIn(file, e))) as T) : done;
  } catch (e) {
    throw faultIn(file, e);
  }
}
/** A mistake that knows its file. The first file named is the one it's in. */
export const faultIn = (file: string, e: unknown): Error =>
  e instanceof Fault
    ? Object.assign(e.file ? e : new Fault(e.line, e.message, file), { more: e.more.map((f) => faultIn(file, f)) })
    : isOurs(e)
      ? new Fault(0, told(e), file)
      : (e as Error);
/** Whether gusset itself broke, and not something in the design. */
const isOurs = (e: unknown): e is Error => e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError;
/** Everything that went wrong, one line for each. */
export function allOf(e: unknown, most = 12): string[] {
  // The same words about several lines are one mistake, such as a name that's missing
  const all = new Map<string, { says: string; lines: number[] }>();
  for (const f of [e, ...(e instanceof Fault ? e.more : [])]) {
    const says = told(f),
      key = says.replace(/^(In [^:]*), line \d+: /, "$1: "),
      had = all.get(key);
    if (!had) all.set(key, { says, lines: [] });
    else if (f instanceof Fault && f.line) had.lines.push(f.line);
  }
  const list = [...all.values()].map(({ says, lines }) => (lines.length ? `${says} The same on line ${lines.join(", ")}.` : says));
  return list.length > most ? [...list.slice(0, most), `There are ${list.length - most} more like these.`] : list;
}
/** What went wrong, in words for whoever ran it. */
export const told = (e: unknown) =>
  isOurs(e)
    ? `gusset itself broke here, at ${/([\w.-]+\.\w+:\d+):\d+/.exec(e.stack ?? "")?.[1] ?? "an unknown place"}. That's a bug in it, and not in the design: ${e.message}`
    : (e as Error).message;

export type Word = { line: number } & (
  | { is: "number"; value: number; unit?: string }
  | { is: "text"; value: string }
  | { is: "name"; value: string }
  | { is: "sign"; value: string; /** It follows what's before it with no space. */ tight?: boolean }
  | { is: "unit"; value: string }
  | { is: "end" }
);

const WORD =
  /\s*(?:\/\/.*|"([^"]*)"|(?:(\d+)(?:\s+|-))?(\d+)\/(\d+)(?:\s*(in|inch|ft)\b|(?<=\d(?:\s+|-)\d+\/\d+)(?![\d^]|\.\d))|(\d+(?:\.\d+)?(?:e-?\d+)?|\.\d+)|([A-Za-z_]\w*(?:\*(?=\.[A-Za-z_*]))?)|(\.\.|.))/y;

export function words(text: string): Word[] {
  const found: Word[] = [];
  let open = 0;
  text.split("\n").forEach((source, i) => {
    const line = i + 1;
    WORD.lastIndex = 0;
    const before = found.length;
    while (source.slice(WORD.lastIndex).trim()) {
      const [, quoted, whole, top, bottom, unit, number, name, sign] = WORD.exec(source)!;
      if (quoted !== undefined) found.push({ line, is: "text", value: quoted });
      else if (top) found.push({ line, is: "number", value: Number(whole ?? 0) + Number(top) / Number(bottom), unit });
      else if (number) {
        const unit = phrase(source.slice(WORD.lastIndex));
        WORD.lastIndex += unit.length;
        found.push({ line, is: "number", value: Number(number), ...(unit && { unit: unit.trim() }) });
      } else if (name) {
        found.push({ line, is: "name", value: name });
      } else if (sign) {
        if ("([".includes(sign)) open++;
        if (")]".includes(sign)) open--;
        found.push({ line, is: "sign", value: sign, ...(sign === "*" && /\S/.test(source[WORD.lastIndex - 2] ?? " ") && { tight: true }) });
        // One unit for a whole list: [60, 0, 0] mm
        const unit = sign === "]" && phrase(source.slice(WORD.lastIndex));
        if (unit) {
          WORD.lastIndex += unit.length;
          found.push({ line, is: "unit", value: unit.trim() });
        }
      }
    }
    if (open <= 0 && found.length > before) found.push({ line, is: "end" });
  });
  if (open > 0) throw new Fault(found.findLast((w) => w.is === "sign" && "([".includes(w.value))!.line, "This bracket is never closed.");
  return found;
}
