// Whether everything fits: as it stands, or through a joint's travel.
import { adrift, clashes, loose, type Clash } from "../assembly/clash.ts";
import { empties, troubles } from "../assembly/bolts.ts";
import { shifted, type Shift, type Shifted } from "../assembly/shifted.ts";
import type { Joint } from "../assembly/place.ts";
import { build, openDesign, readPose, travel, type Built, type Design } from "../design.ts";
import { matches } from "../language/names.ts";
import { reachOf, wrongOf } from "../assembly/springs.ts";
import { quit } from "./done.ts";
import { long, saveJson, split, spot } from "./words.ts";

const USE = `Use: gusset fit DESIGN [--pose raised]           what shares room, and whether every bolt and spring fits, as it stands
     gusset fit DESIGN --through JOINT[=0..90]   the same at steps along a joint's travel (--steps 24). "*" is every joint
     gusset fit DESIGN --against OLDER           and what came apart, touches now, or has another gap since an earlier copy
     --json out.json writes any of them for a script`;

export default async function run(args: string[]) {
  const {
      words: [folder],
      opt,
    } = split(args, ["pose", "through", "steps", "against", "json"], USE),
    design = openDesign(folder),
    pose = readPose(design, opt.pose),
    steps = Number(opt.steps ?? 24);
  if (opt.against && opt.through) quit("--against is for the design as it stands, or in a --pose, and not with --through.");
  const built = await build(design, { pose }),
    found = opt.through ? [] : await clashes(built);
  for (const p of built.problems) console.log(`WARNING ${p}`);
  for (const c of found) console.log(`CLASH ${say(design, c)}`);
  const unjoined = await loose(built);
  for (const { name, near } of unjoined)
    console.log(
      `LOOSE ${name} isn't joined to the rest of its weldment${near ? `: it's ${long(design, near.gap)} from ${near.pair.find((n) => n !== name)}` : ""}.`,
    );
  const amiss = troubles(built, (v) => long(design, v)),
    empty = empties(built),
    apart = opt.through ? [] : await adrift(built);
  for (const { text, count } of amiss) console.log(`BOLT ${text}${count > 1 ? `, on ${count} of them` : ""}`);
  for (const e of empty)
    console.log(`EMPTY ${e.part}: ${e.empty} of its ${e.of} ${e.hole} ${e.empty > 1 ? "have" : "has"} no bolt, near ${spot(design, e.at)}`);
  for (const g of apart)
    console.log(
      `APART ${g.slice(0, 6).join(", ")}${g.length > 6 ? ` and ${g.length - 6} more` : ""} ${g.length > 1 ? "touch only each other, and nothing else" : "touches nothing"}`,
    );
  const tight = opt.through ? [] : springs(built);
  for (const t of tight) console.log(`SPRING ${pressed(design, t)}`);
  const older = opt.against ? openDesign(opt.against) : undefined,
    since = older && (await shifted(await build(older, { pose: readPose(older, opt.pose) }), built));
  const bad = found.length || unjoined.length || amiss.length || tight.length ? 2 : 0;
  const moved = opt.through ? await through(design, opt.through, steps, pose) : [],
    code = bad || moved.some((m) => !m.ok) ? 2 : 0;
  if (opt.json)
    saveJson(opt.json, design.title, !code, {
      problems: built.problems,
      clashes: found.map(plain),
      loose: unjoined.map((l) => l.name),
      apart,
      bolts: amiss.map((a) => a.text),
      empty_holes: empty.map(({ part, hole, empty, of, at }) => ({ part, hole, empty, of, at })),
      springs: tight.map((t) => pressed(design, t)),
      ...(opt.through && { through: moved }),
      ...(since && { against: since }),
    });
  if (opt.through) return code;
  if (!found.length)
    console.log(
      `No clashes: ${built.bodies.length} parts, checked by their exact shapes, ${built.bolts.length && !amiss.length ? "with every bolt in its hole, " : ""}${opt.pose ? `at ${opt.pose}` : "as they stand"}.`,
    );
  if (since) tell(design, since);
  const free = built.joints.filter((j) => j.limit && !j.free && j.limit[1] > j.limit[0]);
  if (free.length)
    console.log(`Not moved: ${free.map((j) => j.name).join(", ")}. To try them: --through ${free.length > 1 ? '"*"' : free[0].name}`);
  return code;
}

/** What one joint meets on its way. `at` and the ends are in mm or degrees. */
type Through = {
  joint: string;
  from: number;
  to: number;
  ok: boolean;
  clashes: object[];
  stops: object[];
  always: string[];
  springs: string[];
  stuck: string[];
};
/** What's different since an earlier copy. Only its designer knows which of it was meant, so none of it fails. */
function tell(d: Design, { opened, closed, gaps, gone, added }: Shifted) {
  const gap = (v: number) => (v > 1e-3 ? `${long(d, v)} apart` : "touching"),
    line = (word: string, { pair, was, now, also }: Shift) =>
      console.log(
        `${word} ${pair.join(" and ")}: ${gap(was)} before, ${gap(now)} now${also.length ? `, and ${also.length} more like it` : ""}`,
      );
  for (const s of opened) line("OPENED", s);
  for (const s of closed) line("CLOSED", s);
  for (const s of gaps) line("GAP", s);
  const few = (l: string[]) => `${l.slice(0, 12).join(", ")}${l.length > 12 ? ` and ${l.length - 12} more` : ""}`;
  if (gone.length) console.log(`GONE ${few(gone)}`);
  if (added.length) console.log(`NEW ${few(added)}`);
  if (![opened, closed, gaps, gone, added].some((l) => l.length)) console.log("Every part sits against the others as it did.");
}
const plain = (c: Clash) => ({ parts: c.pair, deep: c.deep, at: c.at });

const say = (d: Design, c: Clash) => `${c.pair.join(" and ")}: about ${long(d, c.deep)} deep, near ${spot(d, c.at)}`;
type Tight = { name: string; long: number; end: number; way: "short" | "long" };
/** The springs that would have to be shorter than they can go, and the gas struts that would be pulled past their ends. */
const springs = (built: Built): Tight[] =>
  built.springs.flatMap((s) => {
    const way = wrongOf(s);
    return way ? [{ name: s.name, long: reachOf(s), end: way === "short" ? s.shortest : s.free, way }] : [];
  });
const pressed = (d: Design, s: Tight) =>
  `${s.name} would be ${long(d, s.long)} long, and it can't go ${s.way === "short" ? "below" : "beyond"} ${long(d, s.end)}`;

async function through(design: Design, asked: string, steps: number, pose = {}): Promise<Through[]> {
  const [, name, from, to] = /^([^=]+)(?:=(-?[\d.]+)\.\.(-?[\d.]+))?$/.exec(asked) ?? quit(USE),
    { joints } = await build(design, { pose }),
    // Those that something moves, unless one is named outright
    some = joints.filter((j) => matches(name, j.name) && (j.name === name || (!j.free && j.limit && j.limit[1] > j.limit[0])));
  if (!some.length)
    return quit(
      `There's no joint called ${name}${name.includes("*") ? " that something moves" : ""}. It has: ${joints.map((j) => j.name).join(", ") || "none"}.`,
    );
  const all: Through[] = [];
  for (const j of some) {
    const per = j.does === "slides" && design.inches ? 25.4 : 1;
    all.push(await along(design, j, steps, pose, from ? [Number(from) * per, Number(to) * per] : undefined));
  }
  return all;
}
async function along(design: Design, joint: Joint, steps: number, pose: Record<string, number>, ends?: [number, number]): Promise<Through> {
  const inch = joint.does === "slides" && design.inches,
    shown = (v: number) => +(v / (inch ? 25.4 : 1)).toFixed(inch ? 3 : 2),
    unit = inch ? "in" : joint.does === "slides" ? "mm" : "deg",
    at = (await travel(design, joint.name, pose, steps, ends)).map((t) => t.value[joint.name]),
    met = new Map<string, { on: number[]; worst: Clash }>(),
    tight = new Map<string, Tight & { at: number }>(),
    stuck: string[] = [];
  let seen = 0;
  for (const [i, v] of at.entries()) {
    let built;
    try {
      built = await build(design, { pose: { ...pose, [joint.name]: v } });
    } catch (e) {
      stuck.push(`${shown(v)} ${unit}: ${(e as Error).message}`);
      continue;
    }
    seen++;
    for (const s of springs(built)) {
      const had = tight.get(s.name);
      if (!had || Math.abs(s.long - s.end) > Math.abs(had.long - had.end)) tight.set(s.name, { ...s, at: v });
    }
    for (const c of await clashes(built)) {
      const key = c.pair.join(" and "),
        was = met.get(key);
      met.set(key, { on: [...(was?.on ?? []), i], worst: was && was.worst.deep > c.deep ? was.worst : c });
    }
  }
  // Runs of steps as ranges: 0 to 12, and 85 to 98
  const runs = (on: number[]) =>
    on
      .reduce<[number, number][]>((r, i) => {
        r.at(-1)?.[1] === i - 1 ? (r.at(-1)![1] = i) : r.push([i, i]);
        return r;
      }, [])
      .map(([a, b]) => (a === b ? `${shown(at[a])}` : `${shown(at[a])} to ${shown(at[b])}`))
      .join(", and ");
  const stops = [...met].filter(([, m]) => m.worst.stops),
    moving = [...met].filter(([, m]) => m.on.length < seen && !m.worst.stops),
    always = [...met].filter(([, m]) => m.on.length === seen && !m.worst.stops),
    clear = !moving.length && !stuck.length && !tight.size;
  console.log(
    `${joint.name}, ${shown(at[0])} to ${shown(at.at(-1)!)} ${unit}, ${seen} positions: ${clear ? (stops.length ? "nothing in the way but what's meant to stop it" : "nothing in the way") : "it meets something"}. A clash between two of them wouldn't show.`,
  );
  for (const [pair, { on, worst }] of stops) console.log(`STOP at ${runs(on)} ${unit}. ${pair}, "${worst.stops}"`);
  for (const [, { on, worst }] of moving) console.log(`CLASH at ${runs(on)} ${unit}. ${say(design, worst)}`);
  if (always.length)
    console.log(
      `At every position, so the motion isn't the cause: ${always.map(([k]) => k).join("; ")}. If they're pressed or glued together, say so: overlap ${always[0][0].replace(" and ", ", ")} "Why"`,
    );
  for (const t of tight.values()) console.log(`SPRING at ${shown(t.at)} ${unit}, ${pressed(design, t)}`);
  for (const s of stuck.slice(0, 3)) console.log(`STUCK at ${s}`);
  const hit = ([, { on, worst }]: (typeof stops)[number]) => ({ ...plain(worst), when: on.map((i) => at[i]) });
  return {
    joint: joint.name,
    from: at[0],
    to: at.at(-1)!,
    ok: clear,
    clashes: moving.map(hit),
    stops: stops.map((s) => ({ ...hit(s), why: s[1].worst.stops })),
    always: always.map(([k]) => k),
    springs: [...tight.values()].map((t) => pressed(design, t)),
    stuck,
  };
}
