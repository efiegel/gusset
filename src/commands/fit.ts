// Whether everything fits: as it stands, through a joint's travel, or at both ends of every size's range.
import { adrift, clashes, loose, type Clash } from "../assembly/clash.ts";
import { empties, troubles } from "../assembly/bolts.ts";
import type { Joint } from "../assembly/place.ts";
import { build, openDesign, readPose, setSize, sizes, travel, type Built, type Design } from "../design.ts";
import { matches } from "../language/names.ts";
import { reachOf, wrongOf } from "../assembly/springs.ts";
import { quit } from "./done.ts";
import { long, split, spot } from "./words.ts";

const USE = `Use: gusset fit DESIGN [--pose raised]           what shares room, and whether every bolt and spring fits, as it stands
     gusset fit DESIGN --through JOINT[=0..90]   the same at steps along a joint's travel (--steps 24). "*" is every joint
     gusset fit DESIGN --ranges                  does it still build and fit, with each size at the ends of its range?
Give --ranges and --through JOINT together to move the joint at each of those too.`;

export default async function run(args: string[]) {
  const {
      words: [folder],
      opt,
    } = split(args, ["pose", "through", "steps"], USE, ["ranges"]),
    design = openDesign(folder),
    pose = readPose(design, opt.pose),
    steps = Number(opt.steps ?? 24);
  if (opt.ranges) return ranges(design, opt.through && ((d) => through(d, opt.through, steps, pose)));
  const built = await build(design, { pose }),
    found = opt.through ? [] : await clashes(built);
  for (const p of built.problems) console.log(`WARNING ${p}`);
  for (const c of found) console.log(`CLASH ${say(design, c)}`);
  const unjoined = await loose(built);
  for (const { name, near } of unjoined)
    console.log(
      `LOOSE ${name} isn't joined to the rest of its weldment${near ? `: it's ${long(design, near.gap)} from ${near.pair.find((n) => n !== name)}` : ""}.`,
    );
  const amiss = troubles(built, (v) => long(design, v));
  for (const { text, count } of amiss) console.log(`BOLT ${text}${count > 1 ? `, on ${count} of them` : ""}`);
  for (const e of empties(built))
    console.log(`EMPTY ${e.part}: ${e.empty} of its ${e.of} ${e.hole} ${e.empty > 1 ? "have" : "has"} no bolt, near ${spot(design, e.at)}`);
  for (const g of opt.through ? [] : await adrift(built))
    console.log(
      `APART ${g.slice(0, 6).join(", ")}${g.length > 6 ? ` and ${g.length - 6} more` : ""} ${g.length > 1 ? "touch only each other, and nothing else" : "touches nothing"}`,
    );
  const tight = opt.through ? [] : springs(built);
  for (const t of tight) console.log(`SPRING ${pressed(design, t)}`);
  const bad = found.length || unjoined.length || amiss.length || tight.length ? 2 : 0;
  if (opt.through) return Math.max(bad, await through(design, opt.through, steps, pose));
  if (!found.length)
    console.log(
      `No clashes: ${built.bodies.length} parts, checked by their exact shapes, ${built.bolts.length && !amiss.length ? "with every bolt in its hole, " : ""}${opt.pose ? `at ${opt.pose}` : "as they stand"}.`,
    );
  const free = built.joints.filter((j) => j.limit && !j.free && j.limit[1] > j.limit[0]);
  if (free.length)
    console.log(`Not moved: ${free.map((j) => j.name).join(", ")}. To try them: --through ${free.length > 1 ? '"*"' : free[0].name}`);
  return bad;
}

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

async function through(design: Design, asked: string, steps: number, pose = {}): Promise<number> {
  const [, name, from, to] = /^([^=]+)(?:=(-?[\d.]+)\.\.(-?[\d.]+))?$/.exec(asked) ?? quit(USE),
    { joints } = await build(design, { pose }),
    // Those that something moves, unless one is named outright
    some = joints.filter((j) => matches(name, j.name) && (j.name === name || (!j.free && j.limit && j.limit[1] > j.limit[0])));
  if (!some.length)
    return quit(
      `There's no joint called ${name}${name.includes("*") ? " that something moves" : ""}. It has: ${joints.map((j) => j.name).join(", ") || "none"}.`,
    );
  let code = 0;
  for (const j of some) {
    const per = j.does === "slides" && design.inches ? 25.4 : 1;
    code = Math.max(code, await along(design, j, steps, pose, from ? [Number(from) * per, Number(to) * per] : undefined));
  }
  return code;
}
async function along(design: Design, joint: Joint, steps: number, pose: Record<string, number>, ends?: [number, number]) {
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
  const moving = [...met].filter(([, m]) => m.on.length < seen),
    always = [...met].filter(([, m]) => m.on.length === seen),
    clear = !moving.length && !stuck.length && !tight.size;
  console.log(
    `${joint.name}, ${shown(at[0])} to ${shown(at.at(-1)!)} ${unit}, ${seen} positions: ${clear ? "nothing in the way" : "it meets something"}. A clash between two of them wouldn't show.`,
  );
  for (const [, { on, worst }] of moving) console.log(`CLASH at ${runs(on)} ${unit}. ${say(design, worst)}`);
  if (always.length)
    console.log(
      `At every position, so the motion isn't the cause: ${always.map(([k]) => k).join("; ")}. If they're pressed or glued together, say so: overlap ${always[0][0].replace(" and ", ", ")} "Why"`,
    );
  for (const t of tight.values()) console.log(`SPRING at ${shown(t.at)} ${unit}, ${pressed(design, t)}`);
  for (const s of stuck.slice(0, 3)) console.log(`STUCK at ${s}`);
  return clear ? 0 : 2;
}

async function ranges(design: Design, move?: "" | ((d: Design) => Promise<number>)) {
  const main = sizes(design).filter((s) => s.file === design.entry && s.within);
  if (!main.length) return quit(`${design.entry} has no size with a range, as in: size width = 400 within 350..500 "Fits the doorway"`);
  const now = new Set((await clashes(await build(design))).map((c) => c.pair.join()));
  let bad = 0;
  for (const s of main)
    for (const value of s.within!) {
      const copy = { ...design, files: { ...design.files } },
        shown = s.kind === "length" ? long(design, value) : `${+value.toFixed(3)}${s.kind === "angle" ? " deg" : ""}`;
      setSize(copy, s.file, s.name, value);
      let wrong = "";
      try {
        const c = (await clashes(await build(copy))).filter((x) => !now.has(x.pair.join()));
        if (c.length) wrong = c.map((x) => say(design, x)).join("; ");
      } catch (e) {
        wrong = (e as Error).message;
      }
      if (wrong) bad++;
      console.log(`${wrong ? "FAIL" : "OK  "} ${s.name} = ${shown}${wrong ? `: ${wrong}` : ""}`);
      if (move && !wrong && (await move(copy))) bad++;
    }
  return bad ? 2 : 0;
}
