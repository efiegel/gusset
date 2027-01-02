// A calc sheet: sums as an engineer would do them by hand, on the real parts. Units have to agree, bodies have to balance, and every
// formula says where it comes from.
import { existsSync, readdirSync } from "node:fs";
import { entryOf, fileOf, folderOf, named, ownerOf, text as read } from "../files.ts";
import { MEASURES, measures, path, type Measures } from "../assembly/measures.ts";
import { pushOf, reachOf } from "../assembly/springs.ts";
import { build, openDesign, readPose, travel, type Body, type Built } from "../design.ts";
import { ENTRIES } from "../assembly/place.ts";
import { like, parse, trees, type File, type Statement, type Tree } from "../language/parse.ts";
import { add, cross, dot, size, unit as way, type Point } from "../language/shapes.ts";
import { Mistakes, besides } from "../language/mistakes.ts";
import { Fault, within } from "../language/words.ts";
import { cut as slice, solid } from "../fem/measure.ts";
import { answers, type Answer } from "../fem/answers.ts";
import { models } from "../fem/stress.ts";
import { param, unitIn, valueOf, type End, type Param } from "./guess.ts";
import { ride, type Motion } from "./ride.ts";
import { several, sized, table, type Call } from "./table.ts";
import { FORCE, LENGTH, Later, MOMENT, Sums, weighed, is, no, of, type Several, type Value } from "./sums.ts";
import { balance, cut, type Act, type Unknown } from "./balance.ts";
import { alike, plain, show, unit, type Quantity } from "../language/units.ts";
import { handbook, type Rule } from "./rules.ts";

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
      /** How many times over it holds. */ room?: number;
      /** The same where it's closest along a travel, though it has none in places: a limit on something that also goes below nothing. */ least?: number;
      /** The guesses that it hangs on, if it only holds at some of their ends. */ on?: string[];
    };
export type Decided = { what: string; by: string; why: string };
export type Sheet = {
  name: string;
  title: string;
  rows: Row[];
  open: string[];
  /** What was settled, and by whom. Without a name, the designer settled it alone, which is for a person to look at. */ decided: Decided[];
  /** What nobody knows: each was tried at both ends. */ guesses: { name: string; text: string; why: string }[];
  /** The handbook's rules that it used. */ used: Rule[];
  /** Rules used where they don't hold. */ outside: string[];
  /** Everything with a name on it. What hangs on a guess is a range. */ values: Map<string, Value>;
};

const MM = 1e-3,
  WAYS = /^[xyz]$/;
/** The names of a folder's calc sheets. */
export const calcs = (folder: string) => named(folder, ".calc");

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

/** The names of a folder's briefs. */
export const briefs = (folder: string) => named(folder, ".brief");
/** Works out a sheet, at every end of what nobody knows. A folder needs no design yet: then it's sums alone. */
export const calc = (folder: string, name: string, built?: Built, kind: "calc" | "brief" = "calc"): Promise<Sheet> =>
  within(`${name}.${kind}`, async () => {
    const book = await open(folder, name, built, [], false, kind),
      guesses = book.guesses.map((g) => g.name);
    if (guesses.length > 6)
      throw new Fault(1, `${guesses.length} guesses make too many ways to try. Work out which six matter most, and settle the rest.`);
    return together(
      Array.from({ length: 2 ** guesses.length }, (_, k) => book.at((g) => ((k >> guesses.indexOf(g)) & 1 ? "high" : "low"))),
      guesses,
      name,
    );
  });
/** A sheet that's ready to be worked out, with its guesses wherever they're wanted. They're named as another file would, such as sums.push. */
export type Book = { guesses: Param[]; at: (end: (guess: string) => End | undefined) => Sheet; inches: boolean };
/**
 * Opens a sheet and those that it reads. `from` are the sheets that are waiting for this one. For a structural model (`bare`), what comes out of a structural model
 * itself is left out.
 */
export async function open(
  folder: string,
  name: string,
  built?: Built,
  from: string[] = [],
  bare = false,
  kind = "calc",
  text = read(folder, `${name}.${kind}`),
): Promise<Book> {
  const file = parse(text, true);
  if (file.kind !== kind) throw new Fault(1, `Start with: ${kind} "${kind === "calc" ? "What it works out" : "What it has to do"}"`);
  return besides(file, async () => {
    if (!built && (entryOf(folder) || ENTRIES.some((f) => existsSync(fileOf(folder, f))))) built = await build(openDesign(folder));
    const inches = file.says ? file.units === "in" : !!built?.inches,
      rules = handbook(folder),
      on = built && (await measures(built)),
      studies = !bare && calls(file).has("solved") && built ? await solved(folder) : undefined,
      tested = !bare && built ? await peaks(folder, file, built) : undefined;
    const rides = built ? await ridden(folder, file) : new Map<string, Motion>(),
      scenes = bare ? new Map() : await posed(folder, file),
      others = await sheets(folder, file, built, kind === "calc" ? [...from, name] : [], bare),
      at = (end: (guess: string) => End | undefined, note?: (p: Param) => void) => {
        const sums = new Sums(rules, others.at(end));
        const counts = file.says ? file.units : built?.units;
        sums.bare = counts ? unit(counts, 0).n : undefined;
        return worked(file, folder, name, sums, built, on, bare ? "later" : studies, tested, inches, scenes, rides, (p) => {
          note?.(p);
          return end(p.name);
        });
      };
    const own: Param[] = [];
    at(
      () => "low",
      // Checks in other poses work the sheet out again, and meet the same guesses
      (p) => own.some((o) => o.name === p.name) || own.push(p),
    );
    return { guesses: [...own, ...others.guesses], at, inches };
  });
}
/** The other sheets that a file reads, as in sums.push, and those of their guesses that it hangs on. Each is worked out on the design that it belongs to. */
export async function sheets(
  folder: string,
  file: File,
  built: Built | undefined,
  from: string[] = [],
  bare = false,
  taken: string[] = [],
) {
  const wants = reads(file),
    books = new Map<string, Book>();
  for (const f of existsSync(folderOf(folder)) ? readdirSync(folderOf(folder)) : []) {
    const other = f.endsWith(".calc") ? f.slice(0, -5) : "",
      called = other.replaceAll("-", "_"); // a hyphen in a sum is a minus
    if (called !== other) minus(file, other, called);
    if (!wants.has(called) || taken.includes(other) || other === from.at(-1)) continue;
    if (from.includes(other))
      throw new Fault(1, `${from.at(-1)}.calc and ${other}.calc each take figures from the other. Leave one of them out.`);
    const owner = ownerOf(folder, other);
    books.set(called, await within(`${other}.calc`, () => open(owner, other, owner === folder ? built : undefined, from, bare)));
  }
  const at = (end: (guess: string) => End | undefined) =>
      new Map<string, Value>([...books].map(([n, b]) => [n, { is: "several", of: Object.fromEntries(b.at(end).values) }])),
    /** What this file takes, with the guesses at some ends. */
    taking = (end: (guess: string) => End) => {
      const all = at(end);
      return JSON.stringify([...wants].flatMap(([n, names]) => (all.has(n) ? [...names].map((v) => (all.get(n) as Several).of[v]) : [])));
    };
  const guesses = [...new Map([...books.values()].flatMap((b) => b.guesses.map((g) => [g.name, g]))).values()].filter((g) =>
    (["low", "high"] as const).some(
      (rest) => taking(() => rest) !== taking((n) => (n === g.name ? (rest === "low" ? "high" : "low") : rest)),
    ),
  );
  return { guesses, at };
}
/** Catches station-loads.push, which reads as station, less loads.push. */
function minus(file: File, other: string, called: string) {
  const last = (t: Tree): Tree => (t.is === "sum" ? last(t.b) : t),
    first = (t: Tree): Tree => (t.is === "sum" ? first(t.a) : t),
    [head, tail] = [other.slice(0, other.lastIndexOf("-")), other.slice(other.lastIndexOf("-") + 1)];
  for (const t of trees(file.statements)) {
    if (t.is !== "sum" || t.sign !== "-") continue;
    const [a, b] = [last(t.a), first(t.b)];
    if (a.is === "name" && a.value === head && b.is === "part" && b.of.is === "name" && b.of.value === tail)
      throw new Fault(t.line, `A hyphen is a minus here. For what's in ${other}.calc, write ${called}.${b.name}.`);
  }
}
/** What a file takes from others by name: sums.push is push, under sums. */
function reads(file: File): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const t of trees(file.statements))
    if (t.is === "part" && t.of.is === "name") out.set(t.of.value, (out.get(t.of.value) ?? new Set()).add(t.name));
  return out;
}
const calls = (file: File) =>
  new Set([...trees(file.statements)].flatMap((t) => (t.is === "call" && t.of.is === "name" ? [t.of.value] : [])));

/** One sheet from the same one worked out at every end of its guesses. */
export function together(all: Sheet[], guesses: string[], name: string): Sheet {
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
    values: new Map(
      [...first.values].flatMap(([k, v]): [string, Value][] => {
        const same = all.map((s) => s.values.get(k)!);
        if (same.every((w) => JSON.stringify(w) === JSON.stringify(v))) return [[k, v]];
        if (!same.every((w) => is(w, "amount"))) return []; // a force that hangs on a guess has no single range
        const by = (same as Quantity[]).sort((a, b) => a.n - b.n);
        return [[k, { is: "range", from: by[0], to: by.at(-1)! }]];
      }),
    ),
    rows: first.rows.map((r, i): Row => {
      const same = all.map((s) => s.rows[i]);
      if (r.is === "body") {
        const end = last.rows[i] as typeof r;
        return { ...r, acts: r.acts.map((a, k) => (a.got === end.acts[k].got ? a : { ...a, got: `${a.got}, up to ${end.acts[k].got}` })) };
      }
      // Through a joint's travel each end has a range of its own already, so it's the worst end that's told
      const far = same.flatMap((s) => (s.is === "check" && / at \S/.test(s.got) ? [s] : [])),
        got = far.length
          ? `${far.reduce((a, b) => ((Number(b.ok) - Number(a.ok) || (b.least ?? Infinity) - (a.least ?? Infinity)) < 0 ? b : a)).got}, with its guesses at their worst`
          : spread(same as { got: string; n?: number }[]);
      if (r.is === "sum") return { ...r, got };
      const ok = same.map((s) => s.is === "check" && s.ok),
        on = guesses
          .filter((_, g) => ok.some((v, k) => v !== ok[k ^ (1 << g)]))
          .map((g) => (g.startsWith(`${name}.`) ? g.slice(name.length + 1) : g));
      const rooms = same.flatMap((s) => (s.is === "check" && s.room !== undefined ? [s.room] : []));
      return { ...r, got, ok: ok.every(Boolean), ...(rooms.length && { room: Math.min(...rooms) }), ...(on.length && { on }) };
    }),
  };
}
const rideOf = (t: Call) =>
  [t.named.on, t.named.through]
    .map((v) => (v ? path(v, () => NaN) : no(t.line, "Say where it lands and which joint gives: on: tire.contact, through: travel")))
    .join(" ");
/** How the design rides on its springs, for each landing() and rest() on a sheet. */
async function ridden(folder: string, file: File): Promise<Map<string, Motion>> {
  const out = new Map<string, Motion>();
  for (const t of trees(file.statements))
    if (t.is === "call" && t.of.is === "name" && ["landing", "rest"].includes(t.of.value) && !out.has(rideOf(t))) {
      const [on, through] = rideOf(t).split(" ");
      try {
        out.set(rideOf(t), await ride(openDesign(folder), on, through));
      } catch (e) {
        throw new Fault(t.line, (e as Error).message);
      }
    }
  return out;
}
/** The design in another place: `at` says where, if it's one of several. */
type Scene = { at?: string; built: Built; on: Measures };
type Asks = { when?: string; through?: string; over?: Extract<Tree, { is: "range" }> };
const spelled = (t: Tree): string => (t.is === "number" ? `${t.value}` : t.is === "minus" ? `-${spelled(t.a)}` : "?");
/** The part of a joint's travel that's asked about, as it's written: 45..95 deg */
const overOf = ({ over }: Asks) => (over ? ` ${spelled(over.from)}..${spelled(over.to)} ${unitIn(over) ?? ""}`.trimEnd() : "");
const sceneOf = (s: Asks) => `${s.when ?? ""}|${s.through ?? ""}${overOf(s)}`;
const STEPS = 16; // along a joint's travel
/** The ends of a part of a joint's travel, in degrees or mm. */
function ends({ from, to, line }: Extract<Tree, { is: "range" }>): [number, number] {
  const u = unitIn({ is: "range", from, to, line }) ?? no(line, "Say what it's in, as in: through swing 45..95 deg"),
    { n, dim } = unit(u, line),
    per = alike(dim, LENGTH) ? n / MM : (n * 180) / Math.PI;
  return [Number(spelled(from)) * per, Number(spelled(to)) * per];
}
/** The design in every pose, and at steps along every travel, that some check asks about. */
async function posed(folder: string, file: File): Promise<Map<string, Scene[]>> {
  const out = new Map<string, Scene[]>();
  for (const s of file.statements) {
    if (s.is !== "check" || !(s.when || s.through) || out.has(sceneOf(s))) continue;
    const design = openDesign(folder);
    try {
      const pose = readPose(design, s.when) ?? {},
        scene = async (pose: Record<string, number>, at?: string): Promise<Scene> => {
          const built = await build(design, { pose });
          return { at, built, on: await measures(built) };
        };
      if (!s.through) out.set(sceneOf(s), [await scene(pose)]);
      else {
        const list: Scene[] = [];
        for (const { value, at } of await travel(design, s.through, pose, STEPS, s.over && ends(s.over)))
          list.push(await scene({ ...pose, ...value }, at));
        out.set(sceneOf(s), list);
      }
    } catch (e) {
      throw e instanceof Fault ? e : new Fault(s.line, (e as Error).message);
    }
  }
  return out;
}
/** Works a sheet out once, with each guess at one of its ends. */
function worked(
  file: File,
  folder: string,
  name: string,
  sums: Sums,
  built: Built | undefined,
  on: Measures | undefined,
  studies: Answer[] | "later" | undefined,
  tested: Peaks | undefined,
  inches: boolean,
  scenes: Map<string, Scene[]>,
  rides: Map<string, Motion>,
  end: (guess: Param) => End | undefined,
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
              : is(v, "later")
                ? "later"
                : `${show(v.from, undefined, inches)} to ${show(v.to, undefined, inches)}`;
  if (built) sums.more = design(built, on!, folder, sums, studies, tested, rides);
  else
    sums.more = (t) =>
      t.is === "call" && t.of.is === "name" && [...MEASURES, "mass", "solved", "tested"].includes(t.of.value)
        ? no(t.line, `${t.of.value}() needs a design to measure, and ${folder} has none yet.`)
        : t.is === "call" && t.of.is === "name"
          ? table(t, folder)
          : undefined;

  const out: Sheet = { name, title: file.title, rows: [], open: [], decided: [], guesses: [], used: [], outside: [], values: sums.names },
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
    built && [
      ...[...built.sizes, ...built.lets].map((s) => s.name),
      ...[...built.bodies, ...built.skeletons].map((b) => b.name.split(/[.[]/)[0]),
    ],
  );
  const step = (s: Statement) => {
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
      if (WAYS.test(s.name)) no(s.line, `${s.name} is a direction here, as in along ${s.name}. Call this something else.`);
      const all = sums.value(s.value);
      if (s.guess && !is(all, "range"))
        no(s.line, `A guess is a range, and both of its ends are tried: let ${s.name} = guess 30..150 lb "Why"`);
      if (is(all, "range") && !s.guess)
        no(s.line, `Is ${s.name} a guess? Then say so, and both ends are tried: let ${s.name} = guess ... "Why"`);
      let v = all;
      if (is(all, "range")) {
        const p = param({
          name: `${name}.${s.name}`,
          guess: true,
          from: all.from,
          to: all.to,
          unit: s.as ?? unitIn(s.value),
          note: s.why,
          line: s.line,
          file: `${name}.calc`,
        });
        v = valueOf(p, end(p));
        out.guesses.push({ name: s.name, text: shown(all), why: s.why });
      }
      if (is(v, "amount") && !Number.isFinite(v.n)) no(s.line, `${s.name} doesn't come out as a number.`);
      sums.names.set(s.name, v);
      out.rows.push({
        is: "sum",
        name: s.name,
        got: shown(v, s.as ?? (turned(s.value) ? "deg" : undefined), s.line),
        why: s.why,
        ...(is(v, "amount") && { n: v.n }),
      });
    } else if (s.is === "check" && (s.when || s.through)) {
      if (studies === "later") return; // a structural model wants a sheet's figures, and not its checks
      // The same sheet again, on the design as it stands in each of those places
      const { when: _, through: __, over: ___, ...plainly } = s,
        before = file.statements.slice(0, file.statements.indexOf(s)).filter((o) => !["check", "open", "decided"].includes(o.is)),
        each = (scenes.get(sceneOf(s)) ?? []).map((scene) => {
          const own = new Sums(sums.rules, sums.others);
          own.bare = sums.bare;
          const { rows } = worked(
            { ...file, statements: [...before, plainly] },
            folder,
            name,
            own,
            scene.built,
            scene.on,
            studies,
            tested,
            inches,
            scenes,
            rides,
            end,
          );
          return { ...(rows.at(-1) as Extract<Row, { is: "check" }>), at: scene.at };
        }),
        bad = each.filter((r) => !r.ok),
        by = [...each].sort((a, b) => a.n! - b.n!),
        rooms = each.flatMap((r) => (r.room === undefined ? [] : [r.room]));
      const [low, high] = [by[0], by.at(-1)!],
        worst = bad[0] ?? (rooms.length ? each.find((r) => r.room === Math.min(...rooms)) : undefined);
      out.rows.push({
        is: "check",
        text: `${s.text}${s.through ? ` through ${s.through}${overOf(s)}` : ""}${s.when ? ` when ${s.when}` : ""}`,
        got: `${low.got === high.got ? low.got : `${low.got} to ${high.got}`}${worst?.at ? `, ${bad.length ? "failing" : "closest"} at ${worst.at}` : ""}`,
        ok: !bad.length,
        why: s.why,
        n: worst?.n ?? low.n,
        ...(rooms.length === each.length && { room: Math.min(...rooms) }),
        ...(rooms.length && { least: Math.min(...rooms) }),
      });
    } else if (s.is === "check") {
      if (
        s.value.is === "call" &&
        s.value.of.is === "name" &&
        ["slope", "heading"].includes(s.value.of.value) &&
        !asked(s.limit) &&
        !zero(s.limit)
      )
        no(s.line, "Say what the limit is in: 5 deg.");
      const { ok, got } = sums.judge(s);
      const as = asked(s.limit),
        own = as && !alike(got.dim, unit(as, s.line).dim) ? { ...got, n: got.n / 9.80665, dim: unit(as, s.line).dim } : got; // a weight, against a mass
      out.rows.push({
        is: "check",
        text: s.text,
        got: shown(
          own,
          as ?? (alike(got.dim, LENGTH) ? (file.says ? file.units : built?.units && (built.inches ? "in" : built.units)) : undefined),
        ),
        ok,
        why: s.why,
        n: got.n,
        room: spare(got, s, sums),
      });
    } else if (s.is === "open") out.open.push(s.what);
    else if (s.is === "decided") out.decided.push({ what: s.what, by: s.by, why: s.why });
  };
  const wrongs = new Mistakes(file),
    missing = { is: "later" as const, why: "It's on a line with a mistake." };
  for (const n of file.lost) sums.names.set(n, missing);
  let lost = false; // a body that hangs on what isn't there yet, or has a mistake
  for (const s of file.statements) {
    const on = s.is === "act" || s.is === "unknown";
    try {
      if (lost && on) throw new Later(s.line, "Its body hangs on what comes out of a structural model.");
      lost = false;
      step(s);
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      if (!(e instanceof Later)) wrongs.add(e);
      if ("name" in s && s.name) sums.names.set(s.name, { is: "later", why: e.message });
      if (on) {
        lost = true;
        body = undefined;
      }
    }
  }
  wrongs.try(close);
  wrongs.end();
  return { ...out, used: [...sums.used], outside: [...new Set(sums.outside)] };
}
const spare = (got: Quantity, s: { sign: string; limit: Tree }, sums: Sums) => {
  const said = sums.value(s.limit),
    limit = is(said, "amount") && alike(got.dim, LENGTH) ? (sums.long(said, s.limit.line) ?? said) : said;
  if (!is(limit, "amount") || !(got.n > 0) || !(limit.n > 0)) return undefined;
  const [a, b] = alike(got.dim, limit.dim) ? [got.n, limit.n] : [weighed(got).n, weighed(limit).n];
  return s.sign === "<" ? b / a : a / b;
};
/** Whether it's plainly an angle, which is best read in degrees. */
const turned = (t: Tree): boolean =>
  t.is === "minus"
    ? turned(t.a)
    : (t.is === "number" && t.unit === "deg") ||
      (t.is === "call" && t.of.is === "name" && ["slope", "heading", "asin", "acos", "atan", "atan2"].includes(t.of.value));
const zero = (t: Tree) => t.is === "number" && !t.value;
/** The unit that a limit is written in. */
const asked = (t: Tree): string | undefined =>
  t.is === "number" ? t.unit : t.is === "range" ? (asked(t.to) ?? asked(t.from)) : t.is === "minus" ? asked(t.a) : undefined;

const solved = async (folder: string): Promise<Answer[]> => {
  if (!models(folder).length) throw Error("solved() compares with a structural model, and there's no .fem file yet.");
  const out: Answer[] = [];
  for (const name of models(folder)) out.push(...(await answers(folder, name)));
  return out;
};
/** What the solid tests found, by name: the least that each holds, and the highest that its stress peaks. */
type Peaks = Map<string, { factor: number; stress: number }>;
async function peaks(folder: string, file: File, built: Built): Promise<Peaks> {
  const out: Peaks = new Map();
  for (const t of trees(file.statements))
    if (t.is === "call" && t.of.is === "name" && t.of.value === "tested") {
      const name = t.given[0] ? path(t.given[0], () => NaN) : no(t.line, "Say which, as in: tested(hinge).factor, for hinge.stress");
      if (out.has(name)) continue;
      const { solve } = await import("../fem/solid.ts"),
        { verdicts, look } = await solve(openDesign(folder), built, name);
      out.set(name, {
        factor: Math.min(...verdicts.filter((v) => v.kind === "strength").map((v) => v.factor)),
        stress: Math.max(...look.found.map((f) => f.upTo)),
      });
    }
  return out;
}
/** What only a real design can say: its points, sizes, weights, cuts, and what its structural models found. */
function design(
  built: Built,
  on: Measures,
  folder: string,
  sums: Sums,
  studies: Answer[] | "later" | undefined,
  tested: Peaks | undefined,
  rides: Map<string, Motion>,
) {
  const mm = (n: number): Quantity => ({ is: "amount", n: n * MM, dim: LENGTH }),
    kg = (g: number): Quantity => ({ is: "amount", n: g / 1000, dim: [0, 1, 0, 0] }),
    number = (t: Tree) => sums.amount(t).n;
  const main = new Map([...built.lets, ...built.sizes].map((s) => [s.name, s]));
  const sizeOf = (s: { kind: string; value: number }): Quantity =>
    s.kind === "length"
      ? mm(s.value)
      : s.kind === "mass"
        ? kg(s.value)
        : s.kind === "force"
          ? of(s.value, "N")
          : plain(s.kind === "angle" ? (s.value * Math.PI) / 180 : s.value);
  /** A design that's one part. Its points go by their own names, as its sizes do. */
  const alone = built.bodies.length === 1 && built.bodies[0].name === "main" ? built.bodies[0] : undefined;
  const list = (t: Tree) => on.parts(path(t, number), t.line);
  return (t: Tree): Value | undefined => {
    if (t.is === "name")
      return main.has(t.value)
        ? sizeOf(main.get(t.value)!)
        : on.body(t.value)
          ? { is: "part", name: t.value }
          : alone?.frames[t.value]
            ? on.spot(alone, t.value, t.line).map(mm)
            : undefined;
    if (t.is === "part" || t.is === "pick") {
      const root = path(t, number).split(/[.[]/)[0];
      if (root === "?" || sums.names.has(root)) return undefined; // something worked out, and not a part
      if (on.body(path(t, number))) return { is: "part", name: path(t, number) };
      if (t.is === "pick") {
        // The third of a point's several places. Of a single place, it's how far up
        const of = t.of.is === "part" ? on.body(path(t.of.of, number)) : alone,
          point = t.of.is === "part" ? t.of.name : t.of.is === "name" ? t.of.value : "";
        return of && of.frames[point]?.length > 1 ? on.spot(of, `${point}[${number(t.which)}]`, t.line).map(mm) : undefined;
      }
      const body: Body | undefined = on.body(path(t.of, number));
      // The design's own, written as a part's are: main.reach
      if (!body && path(t.of, number) === "main")
        return main.has(t.name)
          ? sizeOf(main.get(t.name)!)
          : no(t.line, `The design has no size called ${t.name}.${like(t.name, [...main.keys()])}`);
      if (!body) {
        const s = built.springs.find((s) => s.name === path(t.of, number));
        return (
          s &&
          (t.name === "push"
            ? of(pushOf(s, reachOf(s)), "N")
            : t.name === "long"
              ? mm(reachOf(s))
              : no(t.line, `A spring has a push and a long, not "${t.name}".`))
        );
      }
      const own = on.size(body, t.name);
      return own ? sizeOf(own) : on.spot(body, t.name, t.line).map(mm);
    }
    if (t.is !== "call" || t.of.is !== "name") return undefined;
    const f = t.of.value,
      { given, named } = t;
    if (f === "distance") {
      if (given.length !== 2)
        no(t.line, "Write distance(shaft.left, shaft.gear), or distance(shaft.left, shaft.gear, along: y): two points.");
      const [a, b] = given.map((g) => sums.point(g, LENGTH, "A place")),
        by = a.map((v, k) => v - b[k]),
        along = named.along && way(sums.point(named.along, plain(1).dim, "A direction"));
      return { is: "amount", n: along ? Math.abs(dot(by, along)) : size(by), dim: LENGTH };
    }
    if (f === "landing" || f === "rest") {
      const ride = rides.get(rideOf(t))!,
        q = (k: string, eg: string) => sums.value(named[k] ?? no(t.line, `Write ${f}(${eg}, on: tire.contact, through: travel)`)),
        kg = sums.force(q("mass", f === "rest" ? "mass: 60 kg" : "mass: 60 kg, from: 150 mm"), t.line) / 9.80665,
        r =
          f === "rest" ? ride.rest(kg) : ride.land(kg, sums.length(named.from ?? no(t.line, "Say how far it drops: from: 150 mm")).n / MM),
        turns = ride.joint.does !== "slides";
      if (r.bottoms)
        no(
          t.line,
          f === "rest"
            ? "The springs can't hold that much: it sits on its stop."
            : "It hits its stop, and then the force depends on the stop. Use a stiffer or a longer spring, or more damping.",
        );
      if (r.hangs) no(t.line, "That little weight doesn't move the springs: it hangs at its stop.");
      return several({
        force: of(r.force, "N"),
        travel: mm(r.s),
        at: `${ride.joint.name}=${+(r.at / (turns || !built.inches ? 1 : 25.4)).toFixed(2)}`,
      });
    }
    if (f === "slope" || f === "heading") {
      // How a face or an axis stands: its frame's z, up from level, or around from x as seen from above
      const all = given[0] ? path(given[0], number) : "",
        cut = all.lastIndexOf("."),
        body = cut > 0 ? on.body(all.slice(0, cut)) : undefined;
      if (!body) return no(t.line, `Write ${f}(lid.face): a part's frame. It goes by the frame's z.`);
      const [x, y, z] = on.way(body, all.slice(cut + 1), t.line);
      return plain(f === "slope" ? Math.atan2(z, Math.hypot(x, y)) : Math.atan2(y, x));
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
      return table(t, folder, body.material ?? no(t.line, `${body.name} has no material.`), body.part.about.properties);
    }
    if (f === "tested") {
      const got = tested?.get(path(given[0], number));
      if (!got) throw new Later(t.line, "It comes out of a solid test, so an analysis can't take its loads from it.");
      return several({ factor: plain(got.factor), stress: of(got.stress, "MPa") });
    }
    if (f === "solved") {
      if (studies === "later")
        throw new Later(t.line, "It comes out of a structural model, so a structural model can't take its loads from it.");
      const name = path(given[0], number),
        other = given[1] && path(given[1], number),
        only = named.case && String(sums.value(named.case)).toLowerCase(),
        fits = (called: string) => {
          const all = new Set(on.parts(called, t.line).map((b) => b.name));
          return (n: string) => all.has(n);
        },
        mine = fits(name),
        cases = (studies as Answer[]).filter((c) => !only || c.case.toLowerCase().includes(only));
      if (other) {
        // What passes between two parts, over all the places where they join. Of groups, it's the pair with the most
        const its = fits(other),
          pairs = cases.flatMap((c) => [
            ...Map.groupBy(
              c.joints.flatMap((j) => (mine(j.a) && its(j.b) ? [{ ...j, way: 1 }] : its(j.a) && mine(j.b) ? [{ ...j, way: -1 }] : [])),
              (j) => [j.a, j.b].sort().join(" "),
            ).values(),
          ]),
          each = pairs.map((all) => {
            const sum = (f: (j: (typeof all)[0]) => Point) => all.reduce((s, j) => add(s, f(j), j.way), [0, 0, 0] as Point),
              middle = all.reduce((s, j) => add(s, j.at, 1 / all.length), [0, 0, 0] as Point);
            return { force: size(sum((j) => j.F)), moment: size(sum((j) => add(j.M, cross(add(j.at, middle, -1), j.F)))) };
          });
        if (!each.length) no(t.line, `No structural model joins ${name} to ${other}.`);
        return several({
          force: of(Math.max(...each.map((e) => e.force)), "N"),
          moment: of(Math.max(...each.map((e) => e.moment)) / 1000, "N m"),
        });
      }
      const rows = cases.flatMap((c) => Object.entries(c.parts).flatMap(([n, p]) => (mine(n) ? [p] : []))),
        feet = cases.flatMap((c) => c.feet.filter((f) => mine(f.part))),
        inside = cases.flatMap((c) => Object.entries(c.inside).flatMap(([n, p]) => (mine(n) ? [p] : []))),
        most = (list: number[]) => list.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
      if (!rows.length) no(t.line, `No structural model has ${name}${only ? ` in a case called "${only}"` : ""} in it.`);
      return several({
        factor: plain(Math.min(...rows.map((p) => p.factor))),
        stress: of(Math.max(...rows.map((p) => p.stress ?? 0)), "MPa"),
        moves: mm(Math.max(...rows.map((p) => p.moves))),
        pull: of(most(inside.map((s) => s.pull)), "N"),
        shear: of(most(inside.map((s) => s.shear)), "N"),
        bend: of(most(inside.map((s) => s.bend)) / 1000, "N m"),
        twist: of(most(inside.map((s) => s.twist)) / 1000, "N m"),
        // The most that the ground gives any one of them
        ...(feet.length && { support: of(Math.max(...feet.map((f) => size(f.F))), "N") }),
      });
    }
    if (f === "mass" || MEASURES.includes(f)) {
      const some = given.length ? on.parts(given.map((g) => path(g, number)).join(", "), t.line) : on.real;
      if (f === "mass") return kg(on.weight(some));
      if (f === "weight") return of((on.weight(some) / 1000) * 9.80665, "N");
      if (f === "center") return on.center(some, t.line).map(mm);
      return mm(on.far(some, f));
    }
    return table(t, folder);
  };
}
