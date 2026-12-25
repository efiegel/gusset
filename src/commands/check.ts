// Whether everything fits: as it stands, through a joint's travel, or at both ends of every size's range.
import { clashes, loose, type Clash } from "../assembly/clash.ts";
import { troubles } from "../assembly/bolts.ts";
import { build, openDesign, readPose, setSize, sizes, type Design } from "../design.ts";
import { quit } from "./done.ts";
import { long, split, spot } from "./words.ts";

const USE = `Use: gusset check FOLDER [--pose JOINT=90]          clashes, as it stands
     gusset check FOLDER --through JOINT[=0..90]    clashes at steps along a joint's travel (--steps 24)
     gusset check FOLDER --ranges                   does it still build and fit, with each size at the ends of its range?
Give --ranges and --through JOINT together to move the joint at each of those too.`;

export default async function run(args: string[]) {
  const {
      words: [folder],
      opt,
    } = split(args, ["pose", "through", "steps"], USE, ["ranges"]),
    design = openDesign(folder),
    pose = readPose(design, opt.pose);
  if (opt.ranges) return ranges(design, opt.through && ((d) => through(d, opt.through, Number(opt.steps ?? 24), pose)));
  if (opt.through) return through(design, opt.through, Number(opt.steps ?? 24), pose);
  const built = await build(design, { pose }),
    found = await clashes(built);
  for (const p of built.problems) console.log(`WARNING ${p}`);
  for (const c of found) console.log(`CLASH ${say(design, c)}`);
  const adrift = await loose(built);
  for (const { name, near } of adrift)
    console.log(
      `LOOSE ${name} isn't joined to the rest of its weldment${near ? `: it's ${long(design, near.gap)} from ${near.pair.find((n) => n !== name)}` : ""}.`,
    );
  const amiss = troubles(built, (v) => long(design, v));
  for (const { text, count } of amiss) console.log(`BOLT ${text}${count > 1 ? `, on ${count} of them` : ""}`);
  if (!found.length)
    console.log(
      `No clashes: ${built.bodies.length} parts, checked by their exact shapes, ${built.bolts.length && !amiss.length ? "with every bolt in its hole, " : ""}${opt.pose ? `at ${opt.pose}` : "as they stand"}.`,
    );
  return found.length || adrift.length || amiss.length ? 2 : 0;
}

const say = (d: Design, c: Clash) => `${c.pair.join(" and ")}: about ${long(d, c.deep)} deep, near ${spot(d, c.at)}`;

async function through(design: Design, asked: string, steps: number, pose = {}) {
  const [, name, from, to] = /^([^=]+)(?:=(-?[\d.]+)\.\.(-?[\d.]+))?$/.exec(asked) ?? quit(USE),
    joint = (await build(design, { pose })).joints.find((j) => j.name === name);
  if (!joint) return quit(`There's no joint called ${name}.`);
  const inch = joint.does === "slides" && design.inches,
    per = inch ? 25.4 : 1,
    shown = (v: number) => +(v / per).toFixed(inch ? 3 : 2);
  const [low, high] = from
      ? [from, to].map((v) => Number(v) * per)
      : (joint.limit ?? quit(`${name} has no limits, so say how far it goes, as in: --through ${name}=0..90`)),
    unit = inch ? "in" : joint.does === "slides" ? "mm" : "deg";
  const at = Array.from({ length: steps + 1 }, (_, i) => +(low + ((high - low) * i) / steps).toFixed(2)),
    met = new Map<string, { on: number[]; worst: Clash }>(),
    stuck: string[] = [];
  let seen = 0;
  for (const [i, v] of at.entries()) {
    let built;
    try {
      built = await build(design, { pose: { ...pose, [name]: v } });
    } catch (e) {
      stuck.push(`${shown(v)} ${unit}: ${(e as Error).message}`);
      continue;
    }
    seen++;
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
    always = [...met].filter(([, m]) => m.on.length === seen);
  console.log(
    `${name}, ${shown(low)} to ${shown(high)} ${unit}: looked at ${seen} positions, ${shown((high - low) / steps)} ${unit} apart. A clash between two of them wouldn't show.`,
  );
  for (const [, { on, worst }] of moving) console.log(`CLASH at ${runs(on)} ${unit}. ${say(design, worst)}`);
  if (always.length)
    console.log(
      `At every position, so the motion isn't the cause: ${always.map(([k]) => k).join("; ")}. Fine for parts that are welded or pressed together.`,
    );
  for (const s of stuck.slice(0, 3)) console.log(`STUCK at ${s}`);
  if (!moving.length && !stuck.length) console.log("No clashes on the way.");
  return moving.length || stuck.length ? 2 : 0;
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
