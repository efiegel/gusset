// The review page: one .html file, for any browser, where a person looks a design over and leaves notes for the agent.
// It has the parts in 3D, what the structural model says of each, the stress in what was solved as a solid, the reasons beside its sizes, the joints to move, and the loads.
// Use: gusset view FOLDER out.html [--pose JOINT=90]
//
// This gathers the facts. The page itself is in view/: page.html, scene.js (drawing), real.js (light) and panel.js (everything else).
import { readFileSync, writeFileSync } from "node:fs";
import { finishOf } from "./finish.ts";
import { review } from "../review/review.ts";
import { carried, hardware, ZINC, type Hardware } from "./hardware.ts";
import { solids, solve } from "../fem/solid.ts";
import { models, stress } from "../fem/stress.ts";
import type { Part } from "../fem/model.ts";
import type { Stood } from "../fem/results.ts";
import { clashes } from "../assembly/clash.ts";
import { quit } from "../commands/done.ts";
import { long } from "../commands/words.ts";
import { build, openDesign, readPose, type Body, type Built, type Design } from "../design.ts";
import type { Size } from "../language/part.ts";

const STEPS = 13; // places along each joint's travel
const text = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
const short = (v: number, digits = 5) => (Number.isFinite(v) ? +v.toPrecision(digits) : 0);

/** A part's triangles and the lines of its edges, as the bytes of their numbers. */
type Shape = {
  positions: string;
  normals: string;
  indices: string;
  lines: string;
  faces: { first: number; count: number; feature?: string; /** Across, if it's round. */ d?: number }[];
};
/** One case to show: how each node moves, how much of each part's strength is used at its nodes, and the pushes on nodes, as [node, x, y, z]. */
type Loaded = { name: string; says: string; moved: number[]; used?: Record<string, number[]>; pushes: number[][] };
/** What the structural model says of a part. */
type Judged = { kind: Part["kind"]; ids: number[]; worst?: { factor: number; why: string; load: string; fails: boolean } };

/** Every part and bolt, and the shapes that they share. */
function parts(design: Design, bodies: Body[], bolts: Hardware[]) {
  const shapes: Record<string, Shape> = {},
    list: object[] = [];
  for (const b of bodies) {
    const m = b.mesh,
      sides = [0, 1, 2].map((a) => m.box[a + 3] - m.box[a]);
    list.push({
      name: b.name,
      file: b.file,
      material: b.material,
      finish: finishOf(b.material ?? ""),
      along: sides.indexOf(Math.max(...sides)), // the way its grain runs
      grams: b.grams,
      stands: b.part.about.stands,
      color: b.color,
      matrix: [...b.matrix],
      shape: b.key,
      sizes: reasons(b.part.sizes),
    });
    shapes[b.key] ??= {
      positions: text(m.positions),
      normals: text(m.normals),
      indices: text(m.indices),
      lines: text(
        new Float32Array(
          m.edges.flatMap(({ points: e }) =>
            Array.from({ length: Math.max(0, e.length / 3 - 1) }, (_, i) => [...e.subarray(i * 3, i * 3 + 6)]).flat(),
          ),
        ),
      ),
      faces: m.faces.map(({ first, count, from, kind, radius }) => ({
        first,
        count,
        feature: from[0]?.of,
        ...(kind === "cylinder" && { d: short(2 * radius!) }),
      })),
    };
  }
  for (const { name, rides, size, long: l, more, why, matrix, shape: s } of bolts) {
    list.push({
      name: `bolts.${name}`,
      bolt: `${size}, ${long(design, l)} long${more}`,
      rides,
      why,
      finish: "metal",
      along: 2,
      color: ZINC,
      matrix,
      shape: s.key,
      sizes: [],
    });
    shapes[s.key] ??= {
      positions: text(s.positions),
      normals: text(s.normals),
      indices: text(s.indices),
      lines: text(s.lines),
      faces: [{ first: 0, count: s.indices.length / 3, feature: name }],
    };
  }
  return { list, shapes };
}

/** Where the parts are as each joint moves alone, and which run into each other on the way. */
async function travels(design: Design, { bodies, skeletons, joints }: Built, bolts: Hardware[], pose?: Record<string, number>) {
  const free = joints.filter((j) => j.limit && !j.free && j.limit[1] > j.limit[0]).slice(0, 6),
    list = [];
  for (const j of free) {
    const [low, high] = j.limit!,
      steps: (number[][] | undefined)[] = [],
      met = new Map<string, number[]>();
    for (let i = 0; i < STEPS; i++) {
      let r;
      try {
        r = await build(design, { pose: { ...pose, [j.name]: low + ((high - low) * i) / (STEPS - 1) } });
      } catch {
        steps.push(undefined); // a linkage that can't reach this far
        continue;
      }
      const at = r.bodies.map((b) => b.matrix);
      steps.push([...at, ...bolts.map((b) => carried(b.matrix, bodies[b.rides].matrix, at[b.rides])), ...r.skeletons.map((b) => b.matrix)]);
      for (const { pair } of await clashes(r)) met.set(pair.join(" and "), [...(met.get(pair.join(" and ")) ?? []), i]);
    }
    if (steps.filter(Boolean).length < 2) continue;
    const moves = [...bodies, ...bolts, ...skeletons].flatMap((b, n) =>
      steps.some((s) => s?.[n].some((v, k) => Math.abs(v - b.matrix[k]) > 1e-4)) ? [n] : [],
    );
    if (!moves.length) continue;
    list.push({
      name: j.name,
      slides: j.does === "slides",
      low,
      high,
      at: j.at,
      parts: moves,
      steps: steps.map((s) => s && moves.map((n) => [...s[n]].map((v) => +v.toFixed(5)))),
      // what overlaps at every step is welded, pressed or drawn so. The motion doesn't cause it
      clashes: [...met]
        .filter(([, on]) => on.length < steps.filter(Boolean).length)
        .map(([pair, on]) => ({ pair, from: on[0], to: on.at(-1) })),
    });
  }
  return list;
}

type Modeled = {
  /** Where each model's points are, and which of them each part has. */ models: {
    name: string;
    nodes: number[][];
    parts: Record<string, Judged>;
  }[];
  loads: (Loaded & { /** Its model's place in `models`. */ of: number })[];
};
/** What the structural models say: each part's worst, and each case's movements. */
async function strength(folder: string, pose?: Record<string, number>): Promise<Modeled | undefined> {
  const out: Modeled = { models: [], loads: [] };
  for (const name of models(folder)) {
    // One that can't run is among the review's checks
    const got = await modeled(folder, name, pose).catch(() => undefined);
    if (!got) continue;
    out.loads.push(...got.loads.map((l) => ({ ...l, of: out.models.length })));
    out.models.push({ name, nodes: got.nodes, parts: got.parts });
  }
  return out.models.length ? out : undefined;
}
async function modeled(folder: string, name: string, pose?: Record<string, number>) {
  const study = (await stress(folder, name, { pose })).study(),
    m = study.runs[0].result.model.ready,
    checks = study.verdicts(),
    runs = study.runs.flatMap((r) => r.result.cases.flatMap((c) => (c.tips ? [] : [c])));
  const limit = Math.max(0, ...checks.filter((c) => c.kind === "strength" && !c.part).map((c) => c.limit)),
    parts: Record<string, Judged> = {};
  for (const p of m.parts.values()) {
    const worst = runs.reduce<Stood | undefined>(
      (w, r) => (r.parts[p.name].factor < (w?.parts[p.name].factor ?? Infinity) ? r : w),
      undefined,
    );
    parts[p.name] = {
      kind: p.kind,
      ids: p.ids,
      worst: worst && {
        factor: worst.parts[p.name].factor,
        why: { buckling: "bows out", rolling: "rolls over", yielding: "" }[worst.parts[p.name].why ?? "yielding"],
        load: worst.case,
        fails: worst.parts[p.name].factor < limit,
      },
    };
  }
  // Of the runs that differ only in their guesses, show each case's worst.
  const least = (r: Stood) => Math.min(...Object.values(r.parts).map((p) => p.factor)),
    cases = m.cases.flatMap((c) => {
      const mine = runs.filter((r) => r.case === c.name);
      return mine.length ? [mine.reduce((a, b) => (least(b) < least(a) ? b : a))] : [];
    });
  const loads: Loaded[] = cases.map((r) => {
    const used: Record<string, number[]> = {};
    for (const p of m.parts.values()) if (p.kind !== "block") used[p.name] = p.ids.map(() => 0);
    const most = (p: Part, i: number, v: number) => {
      const k = p.ids.indexOf(i);
      used[p.name][k] = Math.max(used[p.name][k], short(v, 3));
    };
    r.m.beams.forEach((b, i) => b.ends.forEach((e) => most(b.part, e, r.beams[i].stress / (b.part.material.strength * b.part.keep))));
    r.m.plates.forEach((q, i) => q.corners.forEach((e) => most(q.part, e, r.plates[i].use / q.part.keep)));
    const notes = r.m.spec.cases[r.k].loads.map((l) => l.note).filter(Boolean);
    return {
      name: r.case,
      says: notes.join(". "),
      moved: r.moved.flat().map((v) => short(v, 4)),
      used,
      pushes: r.m.cases[r.k].loads.filter((l) => !l[2]).map(([n, f]) => [n, ...f.slice(0, 3).map((v) => short(v, 4))]),
    };
  });
  const soft = cases.reduce<Stood | undefined>((a, b) => (b.bows.factor < (a?.bows.factor ?? 10) ? b : a), undefined);
  if (soft?.bows.moves)
    loads.push({
      name: "how it would bow out",
      says: `If it were perfectly straight, ${soft.bows.part} would bow out at ${soft.bows.factor.toFixed(1)} times "${soft.case}". Real ones go sooner, and the figures allow for that.`,
      moved: [...soft.bows.moves].map((v) => short(v, 4)),
      pushes: [],
    });
  return {
    nodes: m.nodes.map((p) => p.map((v) => +v.toFixed(2))),
    parts,
    loads,
  };
}

/** Every part that has a stress file, in its worst case: its surface, and the stress all over it. */
async function solved(design: Design, built: Built) {
  const out = [];
  for (const name of solids(design.folder)) {
    try {
      const { body, look, yields, verdicts } = await solve(design, built, name),
        i = look.found.reduce((b, f, k, all) => (f.upTo > all[b].upTo ? k : b), 0),
        { peak, name: load } = look.found[i],
        [first, ...more] = body.name.split(" + "); // pieces that are welded into one
      if (!look.skin.stress[i]) continue;
      out.push({
        name,
        parts: [first, ...more.map((n) => first.slice(0, first.lastIndexOf(".") + 1) + n)],
        load,
        peak: short(peak, 4),
        factor: short(yields / look.found[i].upTo, 4),
        fails: verdicts.some((v) => v.ok !== "holds"),
        matrix: [...body.matrix],
        points: text(look.skin.points),
        triangles: text(look.skin.triangles),
        stress: text(look.skin.stress[i]),
      });
    } catch (e) {
      console.log(`WARNING ${name}.stress isn't on the page: ${(e as Error).message}`);
    }
  }
  return out;
}

/** The sizes that matter, and why. */
const reasons = (sizes: Size[]) => sizes.map(({ name, kind, value, why }) => ({ name, kind, value, why }));

export default async function run(args: string[]): Promise<void> {
  const words = [...args],
    flag = words.indexOf("--pose"),
    asked = flag < 0 ? undefined : words.splice(flag, 2)[1],
    [folder, out = "view.html"] = words;
  if (!folder) quit("Use: gusset view FOLDER out.html [--pose JOINT=90]");
  const design = openDesign(folder),
    pose = readPose(design, asked),
    built = await build(design, { pose }),
    { bodies, skeletons, sizes, problems } = built;
  for (const p of problems) console.log(`WARNING ${p}`);
  const bolts = hardware(built),
    { list, shapes } = parts(design, bodies, bolts),
    found = await review(design);
  const data = {
    title: design.title,
    inches: design.inches,
    sizes: reasons(sizes),
    bodies: list,
    shapes,
    skeletons: skeletons.map(({ name, matrix, frames, part }) => ({
      name,
      matrix,
      frames: Object.fromEntries(Object.entries(frames).map(([k, f]) => [k, f.map(({ at, x, z }) => ({ o: at, x, z }))])),
      sizes: reasons(part.sizes),
    })),
    joints: await travels(design, built, bolts, pose),
    fem: await strength(folder, pose),
    solids: await solved(design, built),
    review: { sections: found.sections, unseen: found.unseen, posed: asked },
  };
  const file = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8"),
    safe = data.title.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"));
  writeFileSync(
    out,
    file("page.html")
      .replace("SCRIPT", () => ["scene.js", "real.js", "panel.js"].map(file).join("\n"))
      .replaceAll("TITLE", () => safe)
      .replace("DATA", () => JSON.stringify(data).replaceAll("<", "\\u003c")),
  );
  console.log(`Saved ${out}. Open it in a browser.`);
}
