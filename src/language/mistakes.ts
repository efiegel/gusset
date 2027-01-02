// Tries every line of a file, so that all of its mistakes are said at once and not one each time it's run.
import { trees, type File, type Statement } from "./parse.ts";
import { Fault } from "./words.ts";

/** What a file's lines got wrong. A line that uses what a mistaken one was to make is passed over: what it would say isn't news. */
export class Mistakes {
  private found: Fault[] = [];
  /** Names that a mistaken line was to make. */ private lost = new Set<string>();
  constructor(file?: File) {
    if (file) this.read(file);
  }
  /** Takes over what reading a file already found. */
  read(file: File) {
    for (const f of file.faults) this.add(f);
    for (const n of file.lost) this.lost.add(n);
  }
  /** Does some work that makes some names and uses others, such as arms or arms[0].foot. */
  try(work: () => void, makes: string[] = [], uses: string[] = []) {
    const heads = uses.map((n) => /^[\w*]*/.exec(n)![0]),
      moot = this.lost.size > 0 && heads.some((n) => this.lost.has(n) || n.includes("*"));
    if (!moot)
      try {
        return work();
      } catch (e) {
        if (!(e instanceof Fault)) throw e;
        this.add(e);
      }
    for (const n of makes) this.lost.add(n);
  }
  line(s: Statement, work: () => void) {
    this.try(work, "name" in s && s.name ? [s.name] : [], this.lost.size ? usedIn(s) : []);
  }
  add(e: Fault) {
    for (const f of [e, ...e.more]) if (!this.found.some((o) => o.message === f.message && o.line === f.line)) this.found.push(f);
  }
  /** How many there are so far. */
  get count() {
    return this.found.length;
  }
  /** Throws what was found, if anything was: the first, and the rest with it. */
  end() {
    const [first, ...rest] = this.found;
    if (first) throw Object.assign(first, { more: rest });
  }
  /** Another mistake, after those that were found before it. */
  and(e: unknown): unknown {
    if (!(e instanceof Fault)) return e;
    this.add(e);
    const [first, ...rest] = this.found;
    return Object.assign(first, { more: rest });
  }
}
/** Does some work on a file. Whatever stops it, the mistakes that reading the file found are said too. */
export async function besides<T>(file: File, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw new Mistakes(file).and(e);
  }
}
function usedIn(s: Statement): string[] {
  const names = [...trees(s)].flatMap((t) => (t.is === "name" ? [t.value] : []));
  if (s.is === "overlap") names.push(...s.parts);
  if (s.is === "note") names.push(s.of);
  if (s.is === "pose") names.push(...Object.keys(s.named));
  return names;
}
