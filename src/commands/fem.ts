// Solves a design's structural model, and answers questions about it. A thin layer over fem/stress.ts.
import { existsSync, writeFileSync } from "node:fs";
import { models, MORE, scenes, stress, type Checked, type Model, type Scene, type Study, type Verdict } from "../fem/stress.ts";
import type { Lasts } from "../fem/fatigue.ts";
import type { Touch } from "../fem/handed.ts";
import type { Holds } from "../fem/hold.ts";
import type { Made } from "../fem/joints.ts";
import type { Part, Ready } from "../fem/model.ts";
import type { Foot, JointFares } from "../fem/results.ts";
import type { Point } from "../language/shapes.ts";
import { faultIn } from "../language/words.ts";
import { about, solids } from "../fem/solid.ts";
import { holding, type Case } from "../fem/loads.ts";
import { everywhere, solved } from "../fem/answers.ts";
import { digest, measured, report, type Digest, type Units } from "../fem/report.ts";
import { build, openDesign } from "../design.ts";
import { matches } from "../language/names.ts";
import { Done, quit } from "./done.ts";

type Opt = { [K in "full" | "look" | "pose" | "case" | "json" | "picture" | "show" | "deck" | "on"]?: string };
/** Joints of one pair of parts, from one line. */
type Alike = { q: string; l: number; note: string; list: Made[] };
/** Keeps the worst row for each name. */
const lower = <T extends { factor: number }>(worst: Map<string, T>, name: string, row: T) => {
  const had = worst.get(name);
  if (!had || !(had.factor <= row.factor)) worst.set(name, row);
};

export default async function run(args: string[]) {
  const USE = `MODEL is NAME.fem in DESIGN. It can be left out if there's only one.

  gusset fem DESIGN [MODEL]            solve every case, at both ends of every guess, and judge the checks
     --look                            before solving: what stands for what, and where every joint, load and support landed
     --on PART                         everything that acts on one part, adding up to zero
     --on "frame, legs"                a table of these parts, each where it's worst. "*" for all of them
     --on "plate to post"              what passes between them: each bolt, weld or place, in its worst case
     --case WORDS                      only the cases with these words in their names, in full. --full shows them all
     --pose raised, or JOINT=10        with a mechanism somewhere else, in degrees or in the design's units
     --picture out.png [--show bending|strength], --deck out.bdf (Nastran), --json out.json
See gusset guide fem.`;
  let word = "solve";
  const words: string[] = [],
    opt: Opt = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--full" || a === "--look") {
      opt[a === "--full" ? "full" : "look"] = "yes";
      continue;
    }
    if (!a.startsWith("--")) {
      words.push(a);
      continue;
    }
    const v = args[++i],
      k = (["pose", "case", "json", "picture", "show", "deck", "on"] as const).find((o) => o === a.slice(2));
    if (!k || v === undefined) return quit(`I don't know ${a}${v === undefined ? " without a value" : ""}.\n\n${USE}`);
    opt[k] = v;
  }
  if (opt.look) word = "look";
  if (opt.on) {
    word = "ask";
    words.push(opt.on);
  }
  const folder = words.shift() ?? quit(USE);
  if (!existsSync(folder)) quit(`There's no folder ${folder}.`);
  const found = models(folder);
  if (!found.length) quit(`${folder} has no structural model yet. Write one as NAME.fem: see gusset guide fem.`);
  const given = words[0]?.replace(/\.fem$/, ""),
    chosen = given && found.includes(given) ? (words.shift(), [given]) : found;
  if (word === "solve" && words.length) quit(`There's no ${words[0]}.fem in ${folder}. It has: ${found.join(", ")}.`);
  if (chosen.length > 1 && (word !== "solve" || Object.keys(opt).length)) quit(`Name one structural model: ${chosen.join(", ")}.`);

  // ---------- Words for numbers ----------
  function units(model: { inch: boolean }): Units {
    const inch = model.inch,
      r = (v: number, n: number) => +v.toPrecision(n);
    return {
      inch,
      len: (v) => (!Number.isFinite(v) ? "tips over" : Math.abs(v) < 1e-3 ? "0" : inch ? `${r(v / 25.4, 3)} in` : `${r(v, 3)} mm`),
      force: (v) => (inch ? `${Math.round(v / 4.4482216).toLocaleString("en-US")} lb` : `${Math.round(v).toLocaleString("en-US")} N`),
      weigh: (v) => (inch ? `${r(v / 4.4482216, 3)} lb` : `${r(v / 9.80665, 3)} kg`),
      turn: (v) => (inch ? `${+(v / 1355.818).toFixed(1)} ft lb` : `${+(v / 1000).toFixed(1)} N m`),
      press: (v) => (inch ? `${Math.round(v / 0.00689476).toLocaleString("en-US")} psi` : `${v.toFixed(1)} MPa`),
      at: (p) => `[${p.map((v) => (inch ? +(v / 25.4).toFixed(2) : +v.toFixed(1)) + 0).join(", ")}]${inch ? " in" : ""}`,
      num: (v, u) => (u === "force" ? Math.round(v / (inch ? 4.4482216 : 1)) + 0 : +(v / (inch ? 1355.818 : 1000)).toFixed(1) + 0),
    };
  }
  /** "3 to 9 ft lb", or one of them if they read the same. */
  const span = (list: number[], fmt: (v: number) => string) => {
    const s = [...list].sort((a, b) => a - b).map(fmt),
      [a, b] = [s[0], s.at(-1)!];
    return a === b
      ? a
      : a.split(" ").slice(1).join(" ") === b.split(" ").slice(1).join(" ")
        ? `${a.split(" ")[0]} to ${b}`
        : `${a} to ${b}`;
  };
  const value = (u: Units, c: Checked) =>
    c.kind in MORE && c.where?.tips
      ? "tips over"
      : `${c.kind in MORE && !c.scale ? "factor " : ""}${measured(c, c.value, u.inch)}${c.kind === "frequency" ? `, ${Math.round(c.value * 60)} rpm` : ""}`;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  /** "front_post_0" to "front_post_3" become front_post_0..3. */
  function gather(names: string[]) {
    const sets = new Map<string, number[]>();
    for (const n of names) {
      const m = /^(.*?)(\[?)(\d+)(\]?)$/.exec(n),
        k = m ? `${m[1]}${m[2]}#${m[4]}` : n;
      sets.set(k, [...(sets.get(k) ?? []), ...(m ? [Number(m[3])] : [])]);
    }
    return [...sets]
      .map(([k, v]) =>
        !v.length
          ? k
          : k.replace(
              "#",
              v.length === 1
                ? `${v[0]}`
                : v.sort((a, b) => a - b).every((x, i) => !i || x === v[i - 1] + 1)
                  ? `${v[0]}..${v.at(-1)}`
                  : v.join(","),
            ),
      )
      .join(", ");
  }

  function describe(model: Model, m: Ready, u: Units) {
    const kinds = [...m.parts.values()],
      count = (k: Part["kind"]) => kinds.filter((p) => p.kind === k).length;
    console.log(
      `STRUCTURE ${m.spec.title}: ${[count("beam") && `${plural(count("beam"), "part")} as beams (${m.beams.length} pieces)`, count("plate") && `${plural(count("plate"), "part")} as plates (${m.plates.length} pieces)`, count("block") && `${plural(count("block"), "part")} as rigid blocks`, plural(m.joints.length, "joint")].filter(Boolean).join(", ")}`,
    );
    const same = new Map<string, string[]>();
    for (const p of kinds) {
      if (p.kind === "block") {
        same.set("rigid block: test it as a solid", [...(same.get("rigid block: test it as a solid") ?? []), p.name]);
        continue;
      }
      const t = `${p.kind === "beam" ? `beam ${u.len(p.to - p.from)} long, ${u.len(p.size[0])} x ${u.len(p.size[1])} at the middle` : `plate ${u.len(p.plate.typical)} thick`}, ${Math.round(p.match * 100)}% of the part's volume`;
      same.set(t, [...(same.get(t) ?? []), p.name]);
    }
    for (const [t, names] of same) console.log(`  ${gather(names)}: ${t}`);
    for (const p of model.params.values())
      if (p.varies || p.guess || model.values[p.name] !== undefined)
        console.log(
          `${p.guess ? "GUESS" : "VALUE"} ${p.name} = ${model.values[p.name] !== undefined ? `${model.say(p.name, model.values[p.name])}, set for this run` : p.text}${p.file ? ` (${p.file})` : ""}${p.guess && !p.varies ? ". Give it a range, as in 3..30, to learn whether it matters" : ""}${p.note ? ` "${p.note}"` : ""}`,
        );
    const ends = ["low", "high"].map((e) => model.with(Object.fromEntries(model.open.map((n) => [n, e]))).ready.spec.lets),
      short = (t: string) => t.replace(/[\d.]+/, (n) => String(+Number(n).toPrecision(4)));
    m.spec.lets.forEach((l, i) => {
      if (l.formula === l.value) return;
      const [a, b] = ends.map((e) => short(e[i].value));
      console.log(`LET ${l.name} = ${l.formula} = ${a === b ? a : `${a} to ${b}`}${l.note ? ` "${l.note}"` : ""}`);
    });
    console.log(`Weighs ${u.weigh(model.weight())} in all.`);
    for (const w of m.warnings) console.log(`WARNING ${w}`);
    for (const w of m.notes) console.log(`NOTE ${w}`);
    if (!m.spec.params.length)
      console.log(
        "NOTE Nothing here is marked as a guess. Loads that you judged, and joints that nobody measured, are guesses: give each a range, as in: let stop = guess 300..900 lb",
      );
    for (const c of m.spec.allowance.list)
      console.log(
        c.used
          ? `NOTE Counts ${Math.round(c.share * 100)}% of the strength of ${c.of?.join(", ") ?? "every part"}: ${c.note}.`
          : `WARNING An allowance fits nothing: ${c.of!.join(", ")}. A material goes in quotes, by its full name.`,
      );
  }

  // ---------- solve ----------
  /** Prints what the supports must hold: the hardest few, for choosing what fixes them to a wall or a floor. */
  function held(study: Study, u: Units) {
    const spots = new Map<string, Foot & { big: number; case: string }>();
    for (const run of study.runs)
      for (const r of run.result.cases)
        for (const f of r.feet ?? []) {
          const key = `${f.part} ${f.at.map(Math.round)}`,
            big = Math.hypot(...f.F);
          if (f.rests || f.open || big <= (spots.get(key)?.big ?? 2)) continue;
          spots.set(key, { ...f, big, case: r.case });
        }
    if (!spots.size) return;
    console.log("\nSUPPORTS, hardest first: what each gives the part, along x, y and z:");
    for (const f of [...spots.values()].sort((a, b) => b.big - a.big).slice(0, 4))
      console.log(`  ${f.part} at ${u.at(f.at)}: [${f.F.map((v) => u.force(Math.abs(v) < 0.5 ? 0 : v)).join(", ")}] (${f.case})`);
  }

  /** Prints how hard each part works in its worst case: what to look at next, and where there's weight to save. */
  function worked(study: Study, u: Units) {
    const { model } = study.runs[0].result,
      rows = new Map<string, { name: string; factor: number; why: string; case: string }>();
    for (const run of study.runs)
      for (const r of run.result.cases)
        for (const [n, p] of Object.entries(r.parts ?? {})) {
          const name = n.replace(/\[\d+\]$/, "");
          if (Number.isFinite(p.factor))
            lower(rows, name, {
              name,
              factor: p.factor,
              why: p.why ? { buckling: "bows out", rolling: "rolls over" }[p.why] : "",
              case: r.case,
            });
        }
    const all = [...rows.values()].sort((a, b) => a.factor - b.factor),
      say = (r: (typeof all)[number]) =>
        `${r.name} ${r.factor < 20 ? r.factor.toFixed(2) : "over 20"}${r.why ? `, ${r.why}` : ""} (${r.case}, ${u.force(model.weight(r.name))})`;
    if (all.length < 2) return;
    console.log("\nPARTS, hardest worked first, each in its worst case:");
    for (const r of all.slice(0, 6)) console.log(`  ${say(r)}`);
    const spare = all
      .slice(6)
      .filter((r) => r.factor > 3)
      .sort((a, b) => model.weight(b.name) - model.weight(a.name))
      .slice(0, 4);
    if (spare.length) console.log(`  Most to spare, heaviest first: ${spare.map(say).join("; ")}`);
  }

  /** Prints what the `repeats` lines do to each part and weld. */
  function lasting(study: Study, u: Units, many: boolean) {
    const { spec, parts } = study.runs[0].result.model.ready;
    console.log(
      `\nFATIGUE after ${spec.repeats.map((r) => `${r.cycles.toLocaleString("en-US")} times ${r.cases.join(" to ")}${r.cases[1] ? "" : " and back to nothing"}`).join(", and ")}, most worn first:`,
    );
    const worst = new Map<string, Lasts & { label: string }>();
    for (const run of study.runs) for (const f of run.result.fatigue()) lower(worst, f.name, { ...f, label: run.label });
    const rows = [...worst.values()].sort((a, b) => a.factor - b.factor);
    for (const f of rows.slice(0, 8))
      console.log(
        `  ${f.name}: every load could be ${f.factor.toFixed(2)} times as big. ${f.life > 1000 ? "Lasts far longer than this" : f.life >= 1 ? `Lasts ${f.life < 10 ? f.life.toFixed(1) : Math.round(f.life)} times this` : `FAILS after ${Math.round(f.life * 100)}% of this`}. Stress swings ${u.press(f.stress)} each way${f.steady && f.steady > 0.1 * f.stress ? ` about ${u.press(f.steady)}` : ""}${f.where ? ` in ${f.where}` : ""}${many ? ` (${f.label})` : ""}.`,
      );
    if (rows.length > 8) console.log(`  and ${rows.length - 8} more that last longer.`);
    const beams = spec.allowance.fatigue;
    if (beams) console.log(`  Counts ${Math.round(beams * 100)}% of a polished sample's endurance: ${spec.allowance.why}.`);
    const left = [...parts.values()].filter((p) => p.kind !== "beam").map((p) => p.name);
    if (left.length) console.log(`  NOT COVERED: ${left.join(", ")}. This only judges beams and welds, not plates, blocks or bolts.`);
  }

  /** Prints each check, and says whether any of them doesn't hold. */
  function checked(verdicts: Verdict[], many: boolean, u: Units) {
    let bad = false;
    for (const c of verdicts) {
      if (c.verdict !== "holds") bad = true;
      const where = (g: Checked) =>
        g.where?.part && !g.where.tips
          ? `, in ${[g.where.part, g.where.why && { buckling: "which bows out", rolling: "which rolls over" }[g.where.why], g.where.case].filter(Boolean).join(", ")}`
          : "";
      if (c.verdict === "depends")
        console.log(
          `CHECK ${c.text}: DEPENDS on ${c.on.join(" and ") || "the guesses together"}. It holds at best (${value(u, c.best)} with ${c.best.label}), and fails at worst (${value(u, c.worst)} with ${c.worst.label}). See: gusset need`,
        );
      else
        console.log(
          `CHECK ${c.text}: ${c.verdict === "holds" ? "HOLDS" : "FAILS"}${many ? " whatever the guesses" : ""} (${many && value(u, c.best) !== value(u, c.worst) ? `${value(u, c.worst)} at worst, ${value(u, c.best)} at best` : value(u, c.worst)}${where(c.worst)})`,
        );
    }
    return bad;
  }

  async function solve(model: Model) {
    const u = units(model),
      study = model.study(),
      m0 = model.with(study.runs[0].values).ready,
      many = study.runs.length > 1;
    describe(model, m0, u);
    if (many)
      console.log(
        `Solved ${study.runs.length} times${study.runs.length <= 4 ? `: ${study.runs.map((r) => r.label).join("; ")}` : ", with the guesses at their ends"}.`,
      );
    let broken = false;
    m0.cases.forEach((c, k) => {
      if (opt.case && !c.name.toLowerCase().includes(opt.case.toLowerCase())) return;
      const every = study.runs.map((r) => ({ label: r.label, ...r.result.cases[k] })),
        all = every.flatMap((r) => (r.tips ? [] : [r])),
        fell = every.flatMap((r) => (r.tips ? [r] : [])),
        of = (r: { label: string }) => (many ? ` (${r.label})` : "");
      console.log(`\nCASE ${c.name}`);
      if (fell.length)
        console.log(
          `  FAILS${fell.length < every.length ? ` for ${fell.map((r) => r.label).join("; ")}` : ""}: ${
            fell[0].skids
              ? `it slides or turns on the floor, which may not be tipping. ${fell[0].tips}. Two feet that grip stop it from turning: give another one rests, grips.`
              : `it tips over or comes apart. ${fell[0].tips}. Under this load it needs holding down, or a wider stance, more weight or less push.`
          }`,
        );
      if (!all.length) return;
      for (const r of all)
        if (r.gap > 0.005) {
          broken = true;
          console.log(
            `  ERROR The supports carry ${(r.gap * 100).toFixed(1)}% more or less than the load${of(r)}. Don't use these figures.`,
          );
        }
      const weak = all
          .map((r) => {
            const [n, p] = Object.entries(r.parts).sort((a, b) => a[1].factor - b[1].factor)[0];
            return { r, n, p };
          })
          .sort((a, b) => a.p.factor - b.p.factor),
        far = all.map((r) => ({ r, n: r.m.tag[r.most].part, d: Math.hypot(...r.moved[r.most].slice(0, 3)) })).sort((a, b) => b.d - a.d);
      console.log(
        `  Closest to failing: ${weak[0].n}, factor ${weak[0].p.factor.toFixed(2)} (${weak[0].p.why ? { buckling: "it bows out sideways, ", rolling: "it twists and rolls over, " }[weak[0].p.why] : ""}${u.press(weak[0].p.stress)})${of(weak[0].r)}${many && weak.at(-1)!.p.factor.toFixed(1) !== weak[0].p.factor.toFixed(1) ? `. At best ${weak.at(-1)!.p.factor.toFixed(2)}, in ${weak.at(-1)!.n}${of(weak.at(-1)!.r)}` : ""}.`,
      );
      console.log(
        `  Moves most: ${far[0].n}, ${u.len(far[0].d)}${of(far[0].r)}${many && u.len(far.at(-1)!.d) !== u.len(far[0].d) ? `. At best ${u.len(far.at(-1)!.d)}, ${far.at(-1)!.n}${of(far.at(-1)!.r)}` : ""}.`,
      );
      const size = Math.max(...[0, 1, 2].map((a) => Math.max(...m0.nodes.map((q) => q[a])) - Math.min(...m0.nodes.map((q) => q[a]))));
      if (far[0].d > size * 0.05)
        console.log("  WARNING That's a large movement for its size, so these figures, which assume small ones, are rough.");
      // What lifted.
      const gone = new Map<string, { t: number; n: number[] }>();
      for (const r of all) {
        const here = new Map<string, [number, number]>();
        for (const j of r.joints)
          if (j.bears) {
            const g: [number, number] = here.get(`${j.a} off ${j.b}`) ?? [0, 0];
            g[1]++;
            if (j.open) g[0]++;
            here.set(`${j.a} off ${j.b}`, g);
          }
        for (const f of r.feet) if (f.open) here.set(`${f.part} off the floor`, [1, 1]);
        for (const [q, [n, t]] of here)
          if (n) {
            const g = gone.get(q) ?? { t, n: [] };
            g.n.push(n);
            gone.set(q, g);
          }
      }
      if (gone.size)
        console.log(
          `  LIFTS: ${[...gone].map(([q, { t, n }]) => `${q}${t > 1 ? ` at ${Math.min(...n) === Math.max(...n) ? n[0] : `${Math.min(...n)} to ${Math.max(...n)}`} of ${t} points` : ""}`).join(", ")}.`,
        );
      // Would any foot slide? Each one counts by itself, since two can push apart and cancel out.
      const rub = all
        .flatMap((r) => r.feet.filter((f) => f.grips && !f.open && f.up > 1e-6).map((f) => ({ f, r, need: f.side / f.up })))
        .sort((a, b) => b.need - a.need)[0];
      if (rub?.need > 0.05)
        console.log(
          `  ${rub.need > 0.6 ? "WARNING" : "FRICTION"} ${rub.f.part} pushes sideways on the floor with ${u.force(rub.f.side)} under ${u.force(rub.f.up)} of weight${of(rub.r)}, so it needs friction of ${rub.need.toFixed(2)}. ${rub.need > 0.6 ? "No ordinary floor grips that hard: it would slide until the push eases. Let one side slide, with rests, and see what changes." : "It slides on anything slicker."}`,
        );
      const tugs = new Map<string, number>();
      for (const r of all)
        for (const f of r.feet) if (!f.rests && !f.note && f.up < -2) tugs.set(f.part, Math.max(tugs.get(f.part) ?? 0, -f.up));
      if (tugs.size)
        console.log(
          `  WARNING ${[...tugs].map(([p, f]) => `${p}'s support pulls down with ${u.force(f)}`).join(", ")}. If it only rests there, it would really lift: use rests, or rests, grips. If it's bolted down, say so in a note.`,
        );
      const pulls = new Set(
        all.flatMap((r) =>
          r.joints.filter((j, i) => j.link && !j.bears && !j.note && pullOf(r.m, r.m.joints[i], j) > 0.5).map((j) => `${j.a} and ${j.b}`),
        ),
      );
      if (pulls.size)
        console.log(
          `  WARNING ${[...pulls].join(", ")}: somewhere here the link pulls them together. If they only rest on each other, that can't happen: use bears.`,
        );
      // Forces far bigger than the load usually mean that supports or stiff joints are prying against each other.
      const huge = all.flatMap((r) => r.joints.map((j) => ({ r, j, f: Math.hypot(...j.F) }))).sort((a, b) => b.f - a.f)[0];
      if (huge?.r.applied && huge.f > 4 * huge.r.applied)
        console.log(
          `  WARNING ${huge.j.a} to ${huge.j.b} carries ${u.force(huge.f)}, ${(huge.f / huge.r.applied).toFixed(0)} times everything that's applied${of(huge.r)}. That can be real leverage, but often two supports pry against each other. Look with: --on "${huge.j.a} to ${huge.j.b}"`,
        );
      // Loads through the joints: the worst of each pair, over every run.
      const pairs = new Map<string, JointFares[][]>();
      all[0].joints.forEach((j, i) => {
        const q = `${j.a} to ${j.b}`;
        pairs.set(q, [...(pairs.get(q) ?? []), all.map((r) => r.joints[i])]);
      });
      const rows = [...pairs]
        .map(([q, list]) => ({
          q,
          n: list.length,
          row: list.sort((a, b) => Math.max(...b.map((j) => j.bend)) - Math.max(...a.map((j) => j.bend)))[0],
        }))
        .sort((a, b) => Math.max(...b.row.map((j) => j.bend)) - Math.max(...a.row.map((j) => j.bend)));
      if (all[0].swings)
        console.log(
          `  SWINGS by itself at ${all[0].swings.map((s) => `${+s.hz.toPrecision(3)} Hz (most in ${s.part})`).join(", ")}${of(all[0])}`,
        );
      console.log("  JOINTS, most bent first:");
      const live = rows.filter(({ row }) => row.some((j) => j.bend > 50 || j.twist > 50 || Math.hypot(...j.F) > 2));
      if (live.length < rows.length) rows.splice(0, rows.length, ...live);
      for (const { q, n, row } of rows.slice(0, 6)) {
        const pull = row.map((j) => j.pull),
          same = pull.every((v) => v >= 0) || pull.every((v) => v < 0);
        console.log(
          `    ${q}${n > 1 ? ` (worst of ${n})` : ""}: bend ${span(
            row.map((j) => j.bend),
            u.turn,
          )}, twist ${span(
            row.map((j) => j.twist),
            u.turn,
          )}, shear ${span(
            row.map((j) => j.shear),
            u.force,
          )}, ${same ? `${pull[0] >= 0 ? "pulled" : "pushed"} ${span(pull.map(Math.abs), u.force)}` : `pushed ${u.force(-Math.min(...pull))} to pulled ${u.force(Math.max(...pull))}`}`,
        );
      }
      if (rows.length > 6) console.log(`    and ${rows.length - 6} more pairs, all bent less. --json lists every joint.`);
      for (const [kind, title] of [
        ["bolts", "BOLTS, the worst of each joint, judged on breaking"],
        ...(m0.spec.checks.some((c) => c.kind === "clamped")
          ? [["clamped", "CLAMPING, the worst of each joint: how much more before it slips or opens, if it's tightened as usual"]]
          : []),
        ["welds", "WELDS, the worst of each joint, judged on the filler or the metal beside it breaking"],
        ["components", "COMPONENTS, the worst of each joint, judged on the maker's rating"],
      ]) {
        const worst = new Map<string, Holds & { r: { label: string } }>();
        for (const r of all)
          for (const j of r.joints) for (const h of j.holds) if (h.kind === kind) lower(worst, `${j.a} to ${j.b}`, { ...h, r });
        if (worst.size) console.log(`  ${title}:`);
        const rows = [...worst].sort((a, b) => a[1].factor - b[1].factor);
        for (const [q, h] of rows.slice(0, 6))
          console.log(
            h.factor > 50
              ? `    ${q}: ${h.text}, hardly loaded`
              : `    ${q}: ${h.text}, ${u.force(h.across)} across, ${u.force(h.along)} along, factor ${h.factor.toFixed(1)}${of(h.r)}`,
          );
        if (rows.length > 6) console.log(`    and ${rows.length - 6} more, all less loaded.`);
      }
    });
    if (study.runs[0].result.cases.length) worked(study, u);
    held(study, u);
    if (m0.spec.repeats.length) lasting(study, u, many);
    console.log("");
    // A check can't speak for a part that has no figure.
    const tested = solids(folder).flatMap((t) => about(folder, t)),
      blocks = [...m0.parts.values()].filter((p) => p.kind === "block" && !tested.includes(p.name)).map((p) => p.name);
    if (blocks.length && m0.spec.checks.some((c) => c.kind in MORE))
      console.log(
        `NOT JUDGED: ${blocks.join(", ")}. A block has no stress here. For the ones that matter, a .stress file: gusset guide stress`,
      );
    const bad = checked(study.verdicts(), many, u) || broken;
    if (!study.verdicts().some((c) => c.kind === "strength")) {
      const f = study.runs.map((r) => r.result.factor()).sort((a, b) => a.factor - b.factor)[0];
      console.log(`Lowest factor: ${f.factor.toFixed(2)}, in ${f.part}, ${f.case}. Add a line such as "check strength >= 2" to judge it.`);
    }
    console.log(
      `ESTIMATE: it leaves out the joints' own strength (${m0.joints.some((j) => j.joint.weld) ? "glue, tenons, screws, the metal beside a weld" : "glue, welds, tenons, screws"}), sharp corners and splitting. A part's own shape is judged by gusset stress.`,
    );
    await save(study, m0, u);
    return bad ? 2 : 0;
  }
  /** How hard a link pulls its two parts together, along the line between them. */
  function pullOf(m: Ready, joint: Made, j: JointFares) {
    const d = [0, 1, 2].map((k) => m.nodes[joint.ends[0]][k] - m.nodes[joint.ends[1]][k]),
      l = Math.hypot(...d);
    return l < 1e-6 ? 0 : -j.F.reduce((s, v, k) => s + (v * d[k]) / l, 0);
  }

  async function save(study: Study, m0: Ready, u: Units) {
    const good = study.runs.flatMap((r) =>
        r.result.cases.flatMap((c) =>
          c.tips || (opt.case && !c.case.toLowerCase().includes(opt.case.toLowerCase()))
            ? []
            : [{ ...c, label: study.runs.length > 1 ? r.label : "" }],
        ),
      ),
      clean = (s: string) =>
        s
          .replace(/[^\w.]+/g, "_")
          .replace(/^_|_$/g, "")
          .toLowerCase();
    if (opt.json) {
      writeFileSync(
        opt.json,
        JSON.stringify(
          {
            title: m0.spec.title,
            units: "N, mm, MPa",
            params: m0.spec.params.map(({ name, text, guess }) => ({ name, text, guess })),
            checks: study.verdicts().map((c) => ({
              check: c.text,
              verdict: c.verdict,
              depends_on: c.on,
              worst: c.worst.value,
              best: c.best.value,
            })),
            results: study.runs.flatMap((r) =>
              r.result.cases.map((c) =>
                c.tips
                  ? { case: c.case, params: r.values, tips: c.tips }
                  : { case: c.case, params: r.values, parts: c.parts, joints: c.joints, supports: c.feet },
              ),
            ),
          },
          (k, v) => (v === Infinity ? null : typeof v === "number" ? +v.toPrecision(6) : v),
          1,
        ),
      );
      console.log(`Saved ${opt.json}.`);
    }
    if (opt.deck)
      for (const r of good) {
        const { deck } = await import("../fem/deck.ts"),
          file = opt.deck.replace(/(\.\w+)?$/, `-${clean(r.case)}${r.label ? `-${clean(r.label)}` : ""}$1`);
        writeFileSync(file, deck(r.m, r));
        console.log(`Saved ${file}, a Nastran deck in N, mm and MPa.`);
      }
    if (opt.picture) {
      // The worst run of each case, since that's the one to worry about.
      const { picture } = await import("../fem/picture.ts"),
        show = opt.show === "strength" ? "strength" : "bending",
        worst = new Map<number, { d: number; r: (typeof good)[number] }>();
      for (const r of good) {
        const d = Math.hypot(...r.moved[r.most].slice(0, 3)),
          o = worst.get(r.k);
        if (!o || d > o.d) worst.set(r.k, { d, r });
      }
      const runs = [...worst.values()].map((o) => o.r);
      if (runs.length) {
        const { file, wide, tops } = picture(m0, runs, show);
        writeFileSync(opt.picture, file);
        console.log(
          `Saved ${opt.picture}: ${show === "bending" ? "bending" : "strength used"}, pale for none to dark red for each panel's most. Panels, ${wide} across:`,
        );
        runs.forEach((r, i) =>
          console.log(
            `  ${i + 1}. ${r.case}${r.label ? `, ${r.label}, where it moves most` : ""}: ${show === "bending" ? u.turn(tops[i]) : `${Math.round(tops[i] * 100)}%`}`,
          ),
        );
        console.log("  Movement is exaggerated. Green marks touch, and red ones have lifted.");
      }
    }
  }

  // ---------- look ----------
  async function look(model: Model) {
    const u = units(model),
      m = model.ready;
    describe(model, m, u);
    console.log("\nJOINTS, where they are, and how far that is from each part's middle line:");
    const rows = new Map<string, Alike>();
    for (const j of m.joints) {
      const { a, b, spot, note, line: l } = j.joint,
        q = `${a.name} to ${b.name}${spot === "along" || spot === "bearing" ? `, ${spot}` : ""}`;
      const row = rows.get(q) ?? { q, l, note, list: [] };
      row.list.push(j);
      rows.set(q, row);
    }
    // Copies on one line that are joined alike take one line here, with the one that's farthest off
    const sets = new Map<string, Alike[]>();
    for (const [q, row] of rows) {
      const k = opt.full ? q : `${row.l} ${q.replace(/\[\d+\]/g, "")} ${row.list.length > 1}`;
      sets.set(k, [...(sets.get(k) ?? []), row]);
    }
    const worst = ({ list }: Alike) =>
      Math.max(...list.flatMap((j) => [0, 1].map((e) => Math.hypot(...m.nodes[j.ends[e]].map((v, d) => v - j.at[d])))));
    for (const own of sets.values()) {
      const { q, l, note, list } = own.reduce((a, b) => (worst(b) > worst(a) + 0.5 ? b : a));
      const off = (e: 0 | 1) => Math.max(...list.map((j) => Math.hypot(...m.nodes[j.ends[e]].map((v, d) => v - j.at[d]))));
      console.log(
        `  line ${l}: ${q}${list.length > 1 ? ` at ${list.length} points, ${u.at(list[0].at)} to ${u.at(list.at(-1)!.at)}` : ` at ${u.at(list[0].at)}`}, ${u.len(off(0))} and ${u.len(off(1))} away${note ? ` "${note}"` : ""}${own.length > 1 ? `, and ${own.length - 1} more pair${own.length > 2 ? "s" : ""} like it, no farther` : ""}`,
      );
    }
    const joined = new Set(m.joints.flatMap((j) => [j.joint.a.name, j.joint.b.name])),
      alone = [...m.parts.keys()].filter((n) => !joined.has(n));
    if (alone.length && m.parts.size > 1) console.log(`  Joined to nothing: ${alone.join(", ")}`);
    const held = (c: Case, k: number) => [
        ...m.grounds
          .filter((g) => holding(g.on, k))
          .map(
            (g) =>
              `  held: ${g.part} at ${u.at(g.at)}, ${u.len(Math.hypot(...m.nodes[g.ends[0]].map((v, d) => v - g.at[d])))} from its middle line${g.oneway ? ", can lift" : ""}`,
          ),
        ...c.touched.map((t) => `  held: ${t.part} at ${u.at(m.nodes[t.node])}, on its middle line`),
      ],
      first = held(m.cases[0], 0);
    m.cases.forEach((c, k) => {
      console.log(`\nCASE ${c.name}`);
      const sum = c.loads.filter((l) => !l[2]).reduce((s, [, f]) => s.map((v, d) => v + f[d]), [0, 0, 0]),
        own = c.loads.filter((l) => l[2]).reduce((s, [, f]) => s.map((v, d) => v + f[d]), [0, 0, 0]);
      console.log(
        `  Applied in all: [${sum.map((v) => u.num(v, "force")).join(", ")}] ${model.inch ? "lb" : "N"} right, back, up. Own weight ${u.force(Math.hypot(...own))}.`,
      );
      const holds = held(c, k);
      if (k && holds.join() === first.join()) console.log("  held as in the first case");
      else holds.forEach((l) => console.log(l));
    });
    const far = m.landed.filter((l) => l.away > 0.5);
    if (far.length) {
      console.log("\nPLACES that aren't on the part's middle line (a force there also turns it):");
      for (const l of far) console.log(`  line ${l.line}: ${l.place} is ${u.len(l.away)} from ${l.part}'s`);
    }
    console.log("\nNothing was solved.");
    return 0;
  }

  // ---------- ask ----------
  /** Everything about some parts, or about what passes between two, each at its worst over every case and pose. */
  async function tables(n: string, on: string) {
    const all = opt.pose ? [await solved(folder, n, { pose: opt.pose })] : (await everywhere(folder, n)).filter((k) => !k.digest.only),
      u = units(all[0].digest.model),
      [a, b] = on.split(/\s+to\s+/),
      names = Object.keys(all[0].digest.model.kinds),
      some = (p: string) => {
        const list = names.filter((n) => matches(p, n));
        if (!list.length) throw Error(`There's no part called ${p}. Parts: ${names.join(", ")}.`);
        return list;
      },
      posed = (d: Digest) => (all.length > 1 ? (d.pose === "drawn" ? ", as drawn" : `, ${d.pose}`) : ""),
      print = (rows: string[][]) => {
        const wide = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
        for (const r of rows) console.log(`  ${r.map((v, i) => (i === r.length - 1 ? v : v.padEnd(wide[i]))).join("  ")}`);
      };
    if (b === undefined) {
      const worst = new Map<string, Digest["parts"][number] & { d: Digest }>();
      for (const { digest: d } of all) for (const p of d.parts) lower(worst, p.name, { ...p, d });
      const rows = some(a)
        .flatMap((n) => worst.get(n) ?? [])
        .sort((p, q) => p.factor - q.factor);
      console.log(
        `${on === "*" ? "Every part" : on}, where it's worst, against yielding. A rigid block has no stress here, so it's left out.`,
      );
      print([
        ["part", "factor", "stress", "how", "case"],
        ...rows.map((p) => [
          p.name,
          p.factor < 100 ? p.factor.toFixed(2) : "over 100",
          u.press(p.stress),
          p.why || "yields",
          `${p.case}${posed(p.d)}${p.label ? ` (${p.label})` : ""}`,
        ]),
      ]);
      return 0;
    }
    const [A, B] = [some(a), some(b)],
      places = new Map<string, { n: string; t: Touch; along?: number; across: number; turn: number; use: number; where: string }>();
    for (const { digest: d, handing } of all)
      for (const c of handing.cases)
        for (const n of A) {
          const seen = new Map<string, number>(); // in one pose, a place keeps its number
          for (const t of c.touches[n]) {
            if (!B.includes(t.from)) continue;
            const i = seen.get(t.from) ?? 0;
            seen.set(t.from, i + 1);
            const { way } = t,
              along = way && Math.abs(t.F.reduce((s, v, k) => s + v * way[k], 0)),
              hard = Math.hypot(...t.F),
              across = along === undefined ? hard : Math.sqrt(Math.max(0, hard ** 2 - along ** 2)),
              key = `${n} to ${t.from} ${t.at.map((v) => Math.round(v)).join()} ${d.pose}`,
              was = places.get(key),
              row = {
                n,
                t,
                along,
                across,
                turn: Math.hypot(...t.M),
                use: t.holds?.factor ?? 1e9 / (hard + 1e-9),
                where: `${c.case}${posed(d)}${c.label ? ` (${c.label})` : ""}`,
              };
            if (!was || row.use < was.use) places.set(key, row);
          }
        }
    if (!places.size) throw Error(`Nothing passes between ${a} and ${b} in this model.`);
    console.log(`What passes from ${b} to ${a}, at each place, in the case that's hardest on it.`);
    const pins = [...places.values()].some((r) => r.along !== undefined);
    print([
      ["place", ...(pins ? ["across", "pulled"] : ["force"]), "moment", "factor", "case"],
      ...[...places.values()]
        .sort((p, q) => p.use - q.use)
        .map((r) => [
          `${r.n}, ${r.t.from} at ${u.at(r.t.at)}`,
          u.force(r.across),
          ...(pins
            ? [
                r.along === undefined
                  ? ""
                  : `${u.force(r.along)}${r.along > 1 && !(r.t.holds?.along && r.t.holds.along > 1e-6) ? " pushed" : ""}`,
              ]
            : []),
          r.turn > 1 ? u.turn(r.turn) : "0",
          r.t.holds ? `${r.t.holds.factor.toFixed(2)} ${r.t.holds.text}` : "",
          r.where,
        ]),
    ]);
    return 0;
  }
  async function ask(model: Model, part: string) {
    const u = units(model);
    const study = model.study(),
      many = study.runs.length > 1,
      unit = model.inch ? ["lb", "ft lb"] : ["N", "N m"],
      v3 = (v: Point, k: "force" | "turn") => `[${v.map((x) => String(u.num(x, k)).padStart(6)).join(",")}]`;
    model.ready.cases.forEach((c, k) => {
      if (opt.case && !c.name.toLowerCase().includes(opt.case.toLowerCase())) return;
      for (const r of study.runs) {
        if (r.result.cases[k].tips) {
          console.log(`\n${part} in "${c.name}"${many ? ` (${r.label})` : ""}: it tips over.`);
          continue;
        }
        const p = r.result.part(part, k + 1);
        console.log(
          `\n${part} in "${c.name}"${many ? ` (${r.label})` : ""}: ${p.factor === Infinity ? "a rigid block" : `factor ${p.factor.toFixed(2)}`}, moves ${u.len(p.moves)}${p.inside ? `. Inside it: bend ${u.turn(p.inside.bend)}, shear ${u.force(p.inside.shear)}, ${p.inside.pull >= 0 ? "pulled" : "pushed"} ${u.force(Math.abs(p.inside.pull))}, twist ${u.turn(p.inside.twist)}` : ""}`,
        );
        const { peak } = p;
        if (peak) {
          const { made } = peak,
            of =
              made &&
              (["pull", "bending", "warping", "twist", "shear"] as const)
                .filter((n) => Math.abs(made[n]) > 0.02 * peak.stress)
                .map(
                  (n) =>
                    `${n === "pull" && made.pull < 0 ? "squeeze" : n} ${u.press(Math.abs(made[n]))}${n === "warping" ? ", as its flanges bend when it twists" : ""}`,
                );
          console.log(
            `  stressed most at ${u.at(peak.at)}: ${u.press(peak.stress)}${of?.length ? `, from ${of.join(", ")}` : ""}${made?.times && made.twist + made.shear > 0.1 * peak.stress ? `. This wood is ${made.times.toFixed(0)} times weaker in shear, so twist and shear count that much more here` : ""}`,
          );
        }
        console.log(`  ${"what acts on it".padEnd(26)} force ${unit[0]}: right, back, up    moment ${unit[1]} about its center`);
        for (const f of p.forces)
          console.log(
            `  ${f.from.padEnd(26)} ${v3(f.F, "force").padEnd(30)} ${v3(f.M, "turn")}${f.n > 1 && !/weight|load/.test(f.from) ? `   at ${f.n} points` : ""}`,
          );
        console.log(`  ${"adds up to".padEnd(26)} ${v3(p.left, "force").padEnd(30)} ${v3(p.turn, "turn")}`);
      }
    });
    return 0;
  }

  const names = async (f: string) => (await build(openDesign(f))).bodies.map((b) => b.name);

  // ---------- Do it ----------
  let code = 0;
  for (const n of chosen) {
    try {
      // One part gets all that acts on it. Several, or two with "to" between them, get a table
      if (opt.on && (/\sto\s/.test(opt.on) || !(await names(folder)).includes(opt.on))) {
        code = await tables(n, opt.on);
        continue;
      }
      if (word !== "solve" || opt.full || opt.case) {
        const model = await stress(folder, n, { pose: opt.pose });
        code = Math.max(code, await (opt.on ? ask(model, opt.on) : opt.look ? look(model) : solve(model)));
        continue;
      }
      const at: Scene[] = opt.pose ? [{ pose: opt.pose }] : await scenes(folder, n),
        files = !!(opt.json || opt.deck || opt.picture), // these need more than what's kept
        all: Digest[] = [];
      let first: Study | undefined;
      if (!files) all.push(...(opt.pose ? [await solved(folder, n, at[0])] : await everywhere(folder, n)).map((k) => k.digest));
      else
        for (const s of at) {
          const one = (await stress(folder, n, s)).study();
          first ??= one;
          all.push(digest(one, s.at ?? s.pose ?? "drawn", s.only));
        }
      if (n !== chosen[0]) console.log("");
      if (report(n, all, units(all[0].model), value)) code = 2;
      if (first) await save(first, first.runs[0].result.model.ready, units(first.model));
    } catch (e) {
      if (e instanceof Done) throw e;
      console.log(`ERROR ${faultIn(`${n}.fem`, e).message}`);
      if (process.env.FEM_TRACE) console.log((e as Error).stack);
      code = 2;
    }
  }
  throw new Done(code);
}
