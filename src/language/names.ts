// Names of parts, and what fits them. The same in every file and on every command line.

const known = new Map<string, (name: string) => boolean>();
function fits(pattern: string, rest: string): (name: string) => boolean {
  const key = `${rest} ${pattern}`;
  let test = known.get(key);
  if (!test) {
    const word = (w: string) =>
        w
          .replace(/\[(\d+)-(\d+)\]/g, (_, a, b) => `<${Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => +a + i).join("|")}>`)
          .replace(/[[\]]/g, "\\$&")
          .replaceAll("*", ".*")
          .replace(/<([^>]*)>/g, "\\[($1)\\]") + (/[\]*]$/.test(w) ? "" : "(\\[\\d+\\])?"),
      one = (p: string) =>
        new RegExp(
          `^${p
            .trim()
            .replace(/(\d)\.\.(\d)/g, "$1-$2")
            .split(".")
            .map(word)
            .join("\\.")}${rest}$`,
        ),
      [some, not = []] = pattern.split(/\s+except\s+/).map((l) => l.split(",").map(one));
    test = (n) => some.some((r) => r.test(n)) && !not.some((r) => r.test(n));
    known.set(key, test);
  }
  return test;
}
/**
 * Whether a part's name fits a pattern. "leg" means every copy of it, and "leg[0]" one. "frame" means everything in it, if it's a weldment or an assembly,
 * and "frame.rail_*" some of it. "leg[0..3]" is four copies, and "legs except legs[2]" all but one. A list fits if any of them does, "rail, leg[0]",
 * and what comes after "except" never does.
 */
export const matches = (pattern: string, name: string): boolean => fits(pattern, "(\\..*)?")(name);
/** The same, for a name by itself: "frame" isn't what's in it. */
export const only = (pattern: string, name: string): boolean => fits(pattern, "")(name);
