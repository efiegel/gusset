// A design beside an earlier copy of it: what grew, which limits moved, and which questions went away.
import { measures } from "../assembly/measures.ts";
import { build, type Built, type Design } from "../design.ts";
import { calc, calcs } from "../calc/calc.ts";
import { briefs, judge, type Decided } from "./brief.ts";
import type { Item, Review } from "./review.ts";

type Check = { text: string; got: string; why: string };
/** `was` without `now` is gone, and `now` without `was` is new. */
export type Change = { was?: Check; now?: Check };
export type Side = {
  built: Built;
  parts: number;
  grams: number;
  /** Overall, in mm. */ across: number[];
  checks: Check[];
  open: string[];
  decided: Decided[];
};
export type Against = {
  was: Side;
  now: Side;
  checks: Change[];
  gone: string[];
  asked: string[];
  decided: Decided[];
  sizes: { name: string; was: number; now: number; length: boolean }[];
};

async function side(design: Design): Promise<Side> {
  const built = await build(design),
    on = await measures(built),
    out: Side = {
      built,
      parts: on.real.length,
      grams: on.real.reduce((s, b) => s + b.grams, 0),
      across: [0, 1, 2].map((k) => {
        const [low, high] = on.reach(on.real, k);
        return high - low;
      }),
      checks: [],
      open: [],
      decided: [],
    };
  const add = (checks: Check[], open: string[]) => {
    out.checks.push(...checks.map(({ text, got, why }) => ({ text, got, why })));
    out.open.push(...open);
  };
  for (const name of briefs(design.folder)) {
    const b = await judge(design, built, name);
    add(b.checks, b.open);
    out.decided.push(...b.decided);
  }
  for (const name of calcs(design.folder)) {
    const s = await calc(design.folder, name, built);
    add(
      s.rows.flatMap((r) => (r.is === "check" ? [r] : [])),
      s.open,
    );
  }
  return out;
}

/** What a check is about, whatever its limit. */
const about = (c: Check) => c.text.split(/\s*(?:[<>]=?|\bwithin\b)/)[0];

/** Which checks changed their limit, went away or are new. */
function changes(was: Check[], now: Check[]): Change[] {
  // The same words first, so that a check that didn't change is never taken for another one's new limit
  const left = now.filter((n) => !was.some((w) => w.text === n.text)),
    out = was
      .filter((w) => !now.some((n) => n.text === w.text))
      .map((c): Change => {
        const k = [(o: Check) => bare(o) === bare(c), (o: Check) => about(o) === about(c)]
          .map((f) => left.findIndex(f))
          .find((i) => i >= 0);
        return { was: c, ...(k !== undefined && { now: left.splice(k, 1)[0] }) };
      });
  return [...out, ...left.map((c) => ({ now: c }))].sort((a, b) => Number(eased(b) === "looser") - Number(eased(a) === "looser"));
}
const LIMIT = /([<>]=?)\s*(-?[\d.]+)/,
  bare = (c: Check) => c.text.replace(LIMIT, "$1");
/** Whether a limit asks for less than it did, or for more. Neither, if it isn't one number against another in the same units. */
export function eased({ was, now }: Change): "looser" | "tighter" | undefined {
  const [a, b] = [was, now].map((c) => c && LIMIT.exec(c.text));
  if (!a || !b || bare(was!) !== bare(now!)) return undefined;
  return Number(b[2]) < Number(a[2]) === a[1].startsWith(">") ? "looser" : "tighter";
}

export async function against(design: Design, older: Design): Promise<Against> {
  const [was, now] = [await side(older), await side(design)];
  return {
    was,
    now,
    checks: changes(was.checks, now.checks),
    gone: was.open.filter((q) => !now.open.includes(q)),
    asked: now.open.filter((q) => !was.open.includes(q)),
    decided: now.decided.filter((d) => !was.decided.some((o) => o.what === d.what && o.by === d.by)),
    sizes: now.built.sizes.flatMap((s) => {
      const o = was.built.sizes.find((o) => o.name === s.name);
      return o && Math.abs(o.value - s.value) > 1e-6 ? [{ name: s.name, was: o.value, now: s.value, length: s.kind === "length" }] : [];
    }),
  };
}

/** One check in both reviews. `file` is where it's written. */
export type Moved = { file: string; was: Item; now: Item };

/** What a change did to the checks that both have: which of them turned, which moved, and which hand checks gave exactly the same answer. */
export function turned(was: Review, now: Review) {
  const both = now.sections.flatMap(({ file, items }): Moved[] => {
      const old = (was.sections.find((s) => s.file === file)?.items ?? []).filter((i) => i.says !== "asks");
      return items.flatMap((i) => {
        const k = i.says === "asks" ? -1 : old.findIndex((o) => o.text === i.text);
        return k < 0 ? [] : [{ file, was: old.splice(k, 1)[0], now: i }];
      });
    }),
    same = both.filter((m) => m.was.says === m.now.says),
    moved = same.filter((m) => m.was.got !== m.now.got);
  /** The checks in the structural models and the solids. `against` has the rest. */
  const limits = (r: Review) =>
    r.sections
      .filter((s) => /\.(fem|stress)$/.test(s.file))
      .flatMap((s) =>
        s.items.flatMap((i) => (LIMIT.test(i.text) ? [{ text: `${s.file}: ${i.text}`, got: i.got ?? "", why: i.why ?? "" }] : [])),
      );
  return {
    checks: changes(limits(was), limits(now)),
    turns: both.filter((m) => m.was.says !== m.now.says),
    moved: moved.sort((a, b) => (a.now.room ?? Infinity) - (b.now.room ?? Infinity)),
    /** Worth a look when others moved: a number typed in from an earlier answer never will. */
    still: same.filter((m) => m.was.got === m.now.got && m.file.endsWith(".calc")),
  };
}
