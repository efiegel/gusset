// How big a size, or how good a guess, has to be: the whole review again at other values, and where each of its checks starts to hold.
import { existsSync } from "node:fs";
import { altered, knob, knobs, typed, written, type Knob } from "../altered.ts";
import { valueOf } from "../calc/guess.ts";
import { openDesign, type Design } from "../design.ts";
import { fileOf } from "../files.ts";
import { UNRUN, review, type Item } from "../review/review.ts";
import { quit } from "./done.ts";
import { split } from "./words.ts";

const USE = `Use: gusset need DESIGN [FILE ...] NAME     where each check starts to hold, over the range of a size or a guess
     gusset need DESIGN NAME=2..6         over another range, or NAME=2,3,4 to try only those
     gusset need DESIGN                   each guess, and each size with a range, at both of its ends: which matter?
FILE, such as lid.fem, runs only that one's checks, which is quicker. A .stress file is only run if it's named. No file is changed.`;
const PARTS = 8, // a range is tried at this many steps, and then halved where a check changes
  FINER = 5;

/** One check at one value. */
type Seen = Pick<Item, "got" | "room" | "text"> & { ok: boolean };
/** Runs the review with this value. `like` is a value next to it, and the only files that say otherwise on its other side: the rest needn't be run again. */
type At = (k: Knob, value: string, share: number, like?: { from: Try; only: Set<string> }) => Promise<Try>;
type Try = {
  value: string;
  share: number;
  seen: Map<string, Seen>;
  /** Files that couldn't be run, and why. */ stuck: Map<string, string>;
};

export default async function run(args: string[]) {
  const {
      words: [folder, ...rest],
    } = split(args, [], USE),
    design = openDesign(folder),
    named = rest.filter((w) => /\.(calc|brief|fem|stress|asm)$/.test(w) && !w.includes("=")),
    asked = rest.filter((w) => !named.includes(w)),
    files = (f: string) => (named.length ? named.includes(f) : !f.endsWith(".stress"));
  const missing = named.find((f) => !existsSync(fileOf(folder, f)));
  if (missing) quit(`There's no ${missing} in ${folder}.`);
  if (asked.length > 1) quit(`One at a time. To hold another at some value meanwhile: --set ${asked[1].split("=")[0]}=VALUE\n${USE}`);
  const at: At = async (k, value, share, like) => {
    const out: Try = { value, share, seen: new Map(), stuck: new Map() },
      name = `${k.file.split(".")[0]}.${k.name}`;
    try {
      for (const [key, s] of like?.from.seen ?? []) if (!like!.only.has(fileIn(key))) out.seen.set(key, s);
      for (const [f, why] of like?.from.stuck ?? []) if (!like!.only.has(f)) out.stuck.set(f, why);
      const r = await review(openDesign(altered(folder, { [name]: value })), (f) => files(f) && (!like || like.only.has(f)));
      for (const { file, items } of r.sections)
        for (const i of items)
          if (i.text === UNRUN) out.stuck.set(file, i.got!);
          else if (i.says !== "asks") {
            // How the parts fit is told with its measurements in it, which change from one value to the next
            const key = `${file}\n${file === design.entry ? i.text.replace(/\d+\.\d+/g, "..") : i.text}`,
              had = out.seen.get(key);
            if (!had || had.ok) out.seen.set(key, { ok: i.says === "holds", got: i.got, room: i.room, text: i.text });
          }
    } catch (e) {
      out.stuck.set("", (e as Error).message);
    }
    return out;
  };
  return asked.length ? one(design, asked[0], at) : all(design, at);
}

/** A check that a value leaves out is one that only speaks up when something is wrong, unless its file, or the whole design, couldn't be run. */
const fileIn = (key: string) => key.split("\n")[0];
const holds = (t: Try, key: string) => !t.stuck.has("") && !t.stuck.has(fileIn(key)) && (t.seen.get(key)?.ok ?? true);
const got = (t: Try, key: string) => t.stuck.get("") ?? t.stuck.get(fileIn(key)) ?? t.seen.get(key)?.got;
const keysOf = (tries: Try[]) => {
  const seen = new Set(tries.flatMap((t) => [...t.seen.keys()])),
    known = new Set([...seen].map(fileIn)),
    // A file that never ran has no checks to list, so it's listed itself
    dumb = tries.flatMap((t) => [...t.stuck.keys()].filter((f) => (f ? !known.has(f) : !seen.size)).map((f) => `${f}\n${UNRUN}`));
  return [...new Set([...seen, ...dumb])];
};
/** The check in words, as it read where it failed. */
const say = (key: string, tries: Try[]) => {
  const seen = tries.flatMap((t) => t.seen.get(key) ?? []);
  return `${fileIn(key)}  ${(seen.find((s) => !s.ok) ?? seen[0])?.text ?? UNRUN}`.trim();
};

async function one(design: Design, word: string, at: At) {
  const [name, range] = word.split("="),
    k = knob(design, name),
    now = k.is === "size" ? written(design, k, k.size.value) : k.param.text,
    list = range && !range.includes("..") ? range.split(",").map((v) => typed(design, k, v)) : undefined,
    ends = range?.includes("..") ? range.split("..").map((v) => typed(design, k, v)) : undefined;
  // A value a share of the way along, in words that the file can hold
  let along: (share: number) => string, /** Where it is now. */ here: number | undefined;
  if (k.is === "let") {
    const p = ends ? { ...k.param, from: valueOf(k.param, ends[0]), to: valueOf(k.param, ends[1]) } : k.param;
    if (!list && p.from.n === p.to.n) quit(`${name} is ${now}, with no range. Give one, as in: ${name}=LOW..HIGH`);
    along = (share) => written(design, k, valueOf(p, { share }).n);
    const [a, b, n] = [p.from.n, p.to.n, k.param.from.n];
    if (!k.param.varies) here = a > 0 && b > 0 ? Math.log(n / a) / Math.log(b / a) : (n - a) / (b - a);
  } else {
    const [a, b] = ends?.map((v) => Number.parseFloat(v) * (k.size.kind === "length" && design.inches ? 25.4 : 1)) ?? k.size.within ?? [];
    if (!list && b === undefined) quit(`${name} is ${now}, with no range. Give one, as in: ${name}=LOW..HIGH`);
    const whole = k.size.kind === "count" && [a, b, k.size.value].every(Number.isInteger);
    here = (k.size.value - a) / (b - a);
    along = (share) => {
      const v = a + (b - a) * share;
      return written(design, k, whole ? Math.round(v) : v);
    };
  }
  const tries: Try[] = [];
  if (list) for (const [i, v] of list.entries()) tries.push(await at(k, v, i));
  else {
    const added = async (share: number, like?: Parameters<At>[3]) => {
      const value = along(share);
      if (tries.some((t) => t.value === value)) return;
      tries.push(await at(k, value, share, like));
      tries.sort((x, y) => x.share - y.share);
    };
    for (let i = 0; i <= PARTS; i++) {
      const from = performance.now();
      await added(i / PARTS);
      const each = (performance.now() - from) / 1000;
      if (i === 1 && each > 5) console.log(`Each value takes ${Math.round(each)} s. With a FILE named, only its checks are run.`);
    }
    if (here !== undefined && here > 0 && here < 1) await added(here);
    for (let i = 0; i < FINER; i++) {
      const keys = keysOf(tries);
      for (const [a, b] of tries.slice(1).map((t, j) => [tries[j], t])) {
        const only = new Set(keys.filter((key) => holds(a, key) !== holds(b, key)).map(fileIn)),
          whole = [a, b].some((t) => t.stuck.has(""));
        if (only.size) await added((a.share + b.share) / 2, whole ? undefined : { from: a, only });
      }
    }
  }
  const keys = keysOf(tries),
    fine = tries.map((t) => keys.map((key) => holds(t, key))),
    always = keys.filter((_, i) => fine.every((f) => f[i])),
    never = keys.filter((_, i) => fine.every((f) => !f[i])),
    turns = keys.filter((key) => !always.includes(key) && !never.includes(key)),
    /** Where something is so: "from 2 in to 3 in, and at 5 in". */
    where = (ok: (t: Try) => boolean) => {
      if (list)
        return `at ${
          tries
            .filter(ok)
            .map((t) => t.value)
            .join(", ") || "none of them"
        }`;
      const runs: Try[][] = [];
      tries.forEach((t, i) => {
        if (!ok(t)) return;
        if (i && ok(tries[i - 1])) runs.at(-1)!.push(t);
        else runs.push([t]);
      });
      return (
        runs.map((r) => (r.length > 1 ? `from ${r[0].value} to ${r.at(-1)!.value}` : `only at ${r[0].value}`)).join(", and ") || "nowhere"
      );
    };
  console.log(
    `${name}, now ${now}, tried ${list ? `at ${tries.map((t) => t.value).join(", ")}` : `from ${tries[0].value} to ${tries.at(-1)!.value}`}. Other guesses are at their worst.`,
  );
  if (turns.length)
    console.log(`${never.length ? "All the rest holds" : "Everything holds"} ${where((t) => turns.every((key) => holds(t, key)))}.`);
  // What can't even be run fails every check in it at once, so it's said once
  const mute = (t: Try, key: string) => t.stuck.has("") || t.stuck.has(fileIn(key));
  for (const f of new Set(tries.flatMap((t) => [...t.stuck.keys()]))) {
    const first = tries.find((t) => t.stuck.has(f))!;
    if (!never.includes(`${f}\n${UNRUN}`))
      console.log(`  ${f || "The design"} can't be run ${where((t) => t.stuck.has(f))}: ${first.stuck.get(f)}`);
  }
  for (const key of turns) {
    if (tries.every((t) => mute(t, key) || holds(t, key))) continue;
    const far = [tries[0], tries.at(-1)!].filter((t) => !holds(t, key) && !mute(t, key)),
      shown = (far.length ? far : tries.filter((t) => !holds(t, key) && !mute(t, key)).slice(0, 1)).map(
        (t) => `At ${t.value}: ${got(t, key) ?? "it fails"}`,
      );
    console.log(`  ${say(key, tries)}\n    holds ${where((t) => holds(t, key))}. ${shown.join(". ")}`);
  }
  if (never.length) {
    console.log("\nNONE OF THESE VALUES IS ENOUGH FOR");
    for (const key of never)
      console.log(
        `  ${say(key, tries)}: ${[...new Set([tries[0], tries.at(-1)!].map((t) => got(t, key) ?? ""))].filter(Boolean).join(" to ")}`,
      );
  }
  const edge = [tries[0], tries.at(-1)!],
    close = always
      .map((key) => ({ key, room: Math.min(...edge.map((t) => t.seen.get(key)?.room ?? Infinity)) }))
      .filter((c) => c.room < Infinity)
      .sort((a, b) => a.room - b.room);
  console.log(
    `\nHOLDS AT EVERY ONE: ${always.length} check${always.length === 1 ? "" : "s"}${close.length ? ". The nearest to their limits, at each end:" : ""}`,
  );
  for (const { key } of close.slice(0, 3))
    console.log(`  ${say(key, tries)}: ${[...new Set(edge.map((t) => got(t, key)))].join(", then ")}`);
  return turns.length || !never.length ? 0 : 2;
}

async function all(design: Design, at: At) {
  const some = knobs(design).filter((k) => (k.is === "let" ? k.param.varies : k.file === design.entry && k.size.within));
  if (!some.length) quit("It has no guess, and no size with a range. Name one to try: gusset need DESIGN NAME=LOW..HIGH");
  const rows: { text: string[]; turns: number; most: number }[] = [];
  for (const k of some) {
    const [low, high] = k.is === "let" ? [k.param.from.n, valueOf(k.param, "high").n] : k.size.within!,
      ends = [await at(k, written(design, k, low), 0), await at(k, written(design, k, high), 1)],
      moved = keysOf(ends)
        .map((key) => {
          const [a, b] = ends.map((t) => t.seen.get(key)?.room);
          return { key, turns: holds(ends[0], key) !== holds(ends[1], key), by: a && b ? Math.abs(Math.log(a / b)) : 0 };
        })
        .filter((m) => m.turns || m.by > 0.05)
        .sort((a, b) => Number(b.turns) - Number(a.turns) || b.by - a.by);
    rows.push({
      turns: moved.filter((m) => m.turns).length,
      most: moved[0]?.by ?? 0,
      text: [
        `${k.file === design.entry ? k.name : `${k.file.split(".")[0]}.${k.name}`}, ${ends.map((t) => t.value).join(" to ")}${moved.length ? "" : ": hardly matters"}`,
        ...moved
          .slice(0, 3)
          .map(
            ({ key }) =>
              `    ${say(key, ends)}: ${ends.map((t) => `${got(t, key) ?? ""}${holds(t, key) ? "" : " FAILS"}`.trim() || "holds").join(", then ")}`,
          ),
        ...(moved.length > 3 ? [`    and ${moved.length - 3} more move`] : []),
      ],
    });
  }
  console.log("Each at its low end, then its high end, with the other guesses at their worst. What matters most comes first.\n");
  for (const r of rows.sort((a, b) => b.turns - a.turns || b.most - a.most)) console.log(r.text.join("\n"));
  return 0;
}
