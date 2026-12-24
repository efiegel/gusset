// Solves a design's stress model, and answers questions about it. A thin layer over strength/stress.js.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { models, MORE, stress } from "../strength/stress.js";
import { amount, readPose } from "../design.ts";
import { valueOf } from "../strength/read.js";
import { Done, quit } from "./done.ts";

export default async function run(args) {
  const USE = `NAME is the stress model NAME.fem in FOLDER. It can be left out if there's only one.

  gusset fem FOLDER [NAME]             solve every case, at both ends of every guess, and judge the checks
  gusset look FOLDER [NAME]            before solving: what stands for what, and where every joint, load and support landed
  gusset ask FOLDER [NAME] PART        everything that acts on one part, adding up to zero
  gusset vary FOLDER [NAME] [GUESS]    which guess matters. GUESS=3,10,30 tries those values
  gusset need FOLDER [NAME] [GUESS]    how far must the guesses go, together, before each check holds?
  gusset vary|need FOLDER SIZE         the same for the design's own sizes, as in wall or strut.wall=2..6, in its units. Changes no files
  gusset isolate FOLDER [NAME] PART    write a solid test of one part, with its loads from here (--hold NEIGHBOR)
  gusset isolate FOLDER                after a change, bring the loads in all of those tests up to date
  gusset against FOLDER OLDER          side by side with another folder's model

  --set NAME=VALUE    use this value for a guess or a size (as often as you like)
  --case WORDS        only the cases with these words in their names
  --pose JOINT=10     with a mechanism in another position, in degrees or mm
  --joint A:B         loads for a solid test of part A where it meets B
  --picture out.png [--show bending|strength], --deck out.bdf (Nastran), --json out.json
See gusset guide stress.`;
  const word = args.shift(), // the verb, which gusset gives: solve, look, ask, vary, need, against or isolate
    words = [],
    opt = {},
    set = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) {
      words.push(a);
      continue;
    }
    const k = a.slice(2),
      v = args[++i];
    if (!["set", "pose", "case", "hold", "joint", "json", "picture", "show", "deck"].includes(k) || v === undefined)
      quit(`I don't know ${a}${v === undefined ? " without a value" : ""}.\n\n${USE}`);
    if (k === "set") {
      const e = v.indexOf("=");
      if (e < 1) quit("Write --set NAME=VALUE.");
      set[v.slice(0, e)] = v.slice(e + 1);
    } else opt[k] = v;
  }
  const folder = words.shift();
  if (!folder) quit(USE);
  if (!existsSync(folder)) quit(`There's no folder ${folder}.`);
  const found = models(folder);
  if (!found.length) quit(`${folder} has no stress model yet. Write one as NAME.fem: see gusset guide stress.`);
  const given = words[0]?.replace(/\.fem$/, ""),
    chosen = found.includes(given) ? (words.shift(), [given]) : found;
  if (word === "solve" && words.length) quit(`There's no ${words[0]}.fem in ${folder}. It has: ${found.join(", ")}.`);
  if (chosen.length > 1 && (word !== "solve" || Object.keys(opt).length)) quit(`Name one stress model: ${chosen.join(", ")}.`);

  /** The model with everything from --set, whether it's a param of the model or a size of the design. */
  async function chosenModel(f, n) {
    const m = await stress(f, n, { pose: readPose(opt.pose) }),
      sizes = Object.fromEntries(Object.entries(set).filter(([k]) => !m.params.has(k) && m.size(k))),
      rest = Object.fromEntries(Object.entries(set).filter(([k]) => !(k in sizes)));
    return (Object.keys(sizes).length ? await m.resize(sizes) : m).with(rest);
  }

  // ---------- Words for numbers ----------
  function units(model) {
    const inch = model.inch,
      r = (v, n) => +v.toPrecision(n);
    return {
      len: (v) => (!Number.isFinite(v) ? "tips over" : Math.abs(v) < 1e-3 ? "0" : inch ? `${r(v / 25.4, 3)} in` : `${r(v, 3)} mm`),
      force: (v) => (inch ? `${Math.round(v / 4.4482216).toLocaleString("en-US")} lb` : `${Math.round(v).toLocaleString("en-US")} N`),
      weigh: (v) => (inch ? `${r(v / 4.4482216, 3)} lb` : `${r(v / 9.80665, 3)} kg`),
      size: (z, v) =>
        z.kind !== "length"
          ? `${r(v, 4)}${z.kind === "angle" ? " deg" : ""}`
          : inch
            ? `${r(v / 25.4, 3)} in (${r(v, 4)} mm)`
            : `${r(v, 4)} mm`,
      turn: (v) => (inch ? `${+(v / 1355.818).toFixed(1)} ft lb` : `${+(v / 1000).toFixed(1)} N m`),
      press: (v) => (inch ? `${Math.round(v / 0.00689476).toLocaleString("en-US")} psi` : `${v.toFixed(1)} MPa`),
      at: (p) => `[${p.map((v) => (inch ? +(v / 25.4).toFixed(2) : +v.toFixed(1)) + 0).join(", ")}]${inch ? " in" : ""}`,
      num: (v, u) => (u === "force" ? Math.round(v / (inch ? 4.4482216 : 1)) + 0 : +(v / (inch ? 1355.818 : 1000)).toFixed(1) + 0),
    };
  }
  /** "3 to 9 ft lb", or one of them if they read the same. */
  const span = (list, fmt) => {
    const s = [...list].sort((a, b) => a - b).map(fmt),
      [a, b] = [s[0], s.at(-1)];
    return a === b
      ? a
      : a.split(" ").slice(1).join(" ") === b.split(" ").slice(1).join(" ")
        ? `${a.split(" ")[0]} to ${b}`
        : `${a} to ${b}`;
  };
  const value = (u, c) =>
    c.kind in MORE
      ? c.where?.tips
        ? "tips over"
        : `factor ${c.value.toFixed(2)}`
      : c.kind === "weight"
        ? u.weigh(c.value)
        : u.len(c.value);
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const line = (f) => JSON.stringify(f).replace(/,"/g, ', "').replace(/":/g, '": ');
  /** "front_post_0" to "front_post_3" become front_post_0..3. */
  function gather(names) {
    const sets = new Map();
    for (const n of names) {
      const m = /^(.*?)(\[?)(\d+)(\]?)$/.exec(n),
        k = m ? `${m[1]}${m[2]}#${m[4]}` : n;
      sets.set(k, [...(sets.get(k) ?? []), m ? Number(m[3]) : null]);
    }
    return [...sets]
      .map(([k, v]) =>
        v[0] === null
          ? k
          : k.replace(
              "#",
              v.length === 1
                ? v[0]
                : v.sort((a, b) => a - b).every((x, i) => !i || x === v[i - 1] + 1)
                  ? `${v[0]}..${v.at(-1)}`
                  : v.join(","),
            ),
      )
      .join(", ");
  }

  function describe(model, m, u) {
    const kinds = [...m.parts.values()],
      count = (k) => kinds.filter((p) => p.kind === k).length;
    console.log(
      `STRESS MODEL ${m.spec.title}: ${[count("beam") && `${plural(count("beam"), "part")} as beams (${m.beams.length} pieces)`, count("plate") && `${plural(count("plate"), "part")} as plates (${m.plates.length} pieces)`, count("block") && `${plural(count("block"), "part")} as rigid blocks`, plural(m.joints.length, "joint")].filter(Boolean).join(", ")}`,
    );
    const same = new Map();
    for (const p of kinds) {
      const t = `${p.kind === "beam" ? `beam ${u.len(p.to - p.from)} long, ${u.len(p.size[0])} x ${u.len(p.size[1])} at the middle` : `plate ${u.len(p.plate.typical)} thick`}, ${Math.round(p.match * 100)}% of the part's volume`;
      if (p.kind === "block") {
        same.set("rigid block: test it as a solid", [...(same.get("rigid block: test it as a solid") ?? []), p.name]);
        continue;
      }
      same.set(t, [...(same.get(t) ?? []), p.name]);
    }
    for (const [t, names] of same) console.log(`  ${gather(names)}: ${t}`);
    for (const p of model.params.values())
      if (p.varies || p.guess || model.values[p.name] !== undefined)
        console.log(
          `${p.guess ? "GUESS" : "PARAM"} ${p.inline ? "" : `${p.name} = `}${model.values[p.name] !== undefined ? `${valueOf(p, model.values[p.name])}, set for this run` : p.text}${p.guess && !p.varies ? ". Give it a range, as in 3..30, to learn whether it matters" : ""}${p.note ? ` "${p.note}"` : ""}`,
        );
    const ends = ["low", "high"].map((e) => model.with(Object.fromEntries(model.open.map((n) => [n, e]))).ready.spec.lets),
      short = (t) => t.replace(/[\d.]+/, (n) => String(+Number(n).toPrecision(4)));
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
        "NOTE Nothing here is marked as a guess. Loads that you judged, and joints that nobody measured, are guesses: give each a range, as in: param stop = guess 300..900 lb",
      );
    for (const c of m.spec.allowance.list)
      console.log(
        c.used
          ? `NOTE Counts ${Math.round(c.share * 100)}% of the strength of ${c.of?.join(", ") ?? "every part"}: ${c.note}.`
          : `WARNING An allowance fits nothing: ${c.of.join(", ")}. A material goes in quotes, by its full name.`,
      );
  }

  // ---------- solve ----------
  /** Prints what the supports must hold: the hardest few, for choosing what fixes them to a wall or a floor. */
  function held(study, u) {
    const spots = new Map();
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
      console.log(
        `  ${f.part} at [${f.at.map(Math.round).join(", ")}] mm: [${f.F.map((v) => u.force(Math.abs(v) < 0.5 ? 0 : v)).join(", ")}] (${f.case})`,
      );
  }

  /** Prints how hard each part works in its worst case: what to look at next, and where there's weight to save. */
  function worked(study, u) {
    const { model } = study.runs[0].result,
      rows = new Map();
    for (const run of study.runs)
      for (const r of run.result.cases)
        for (const [n, p] of Object.entries(r.parts ?? {})) {
          const name = n.replace(/\[\d+\]$/, "");
          if (!Number.isFinite(p.factor) || rows.get(name)?.factor <= p.factor) continue;
          rows.set(name, { name, factor: p.factor, why: p.why === "buckling" ? "bows out" : "", case: r.case });
        }
    const all = [...rows.values()].sort((a, b) => a.factor - b.factor),
      say = (r) =>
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
  function lasting(study, u, many) {
    const { spec, parts } = study.runs[0].result.model.ready;
    console.log(
      `\nFATIGUE after ${spec.repeats.map((r) => `${r.cycles.toLocaleString("en-US")} times ${r.cases.join(" to ")}${r.cases[1] ? "" : " and back to nothing"}`).join(", and ")}, most worn first:`,
    );
    const worst = new Map();
    for (const run of study.runs)
      for (const f of run.result.fatigue()) if (!(worst.get(f.name)?.factor <= f.factor)) worst.set(f.name, { ...f, label: run.label });
    const rows = [...worst.values()].sort((a, b) => a.factor - b.factor);
    for (const f of rows.slice(0, 8))
      console.log(
        `  ${f.name}: every load could be ${f.factor.toFixed(2)} times as big. ${f.life > 1000 ? "Lasts far longer than this" : f.life >= 1 ? `Lasts ${f.life < 10 ? f.life.toFixed(1) : Math.round(f.life)} times this` : `FAILS after ${Math.round(f.life * 100)}% of this`}. Stress swings ${u.press(f.stress)} each way${f.steady > 0.1 * f.stress ? ` about ${u.press(f.steady)}` : ""}${f.where ? ` in ${f.where}` : ""}${many ? ` (${f.label})` : ""}.`,
      );
    if (rows.length > 8) console.log(`  and ${rows.length - 8} more that last longer.`);
    const beams = spec.allowance.fatigue;
    if (beams) console.log(`  Counts ${Math.round(beams * 100)}% of a polished sample's endurance: ${spec.allowance.why}.`);
    const left = [...parts.values()].filter((p) => p.kind !== "beam").map((p) => p.name);
    if (left.length) console.log(`  NOT COVERED: ${left.join(", ")}. This only judges beams and welds, not plates, blocks or bolts.`);
  }

  async function solve(model) {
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
        all = every.filter((r) => !r.tips),
        fell = every.filter((r) => r.tips),
        of = (r) => (many ? ` (${r.label})` : "");
      console.log(`\nCASE ${c.name}`);
      if (fell.length)
        console.log(
          `  FAILS${fell.length < every.length ? ` for ${fell.map((r) => r.label).join("; ")}` : ""}: it tips over or comes apart. ${fell[0].tips}. Under this load it needs holding down, or a wider stance, more weight or less push.`,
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
        `  Closest to failing: ${weak[0].n}, factor ${weak[0].p.factor.toFixed(2)} (${weak[0].p.why === "buckling" ? "it bows out sideways, " : ""}${u.press(weak[0].p.stress)})${of(weak[0].r)}${many && weak.at(-1).p.factor.toFixed(1) !== weak[0].p.factor.toFixed(1) ? `. At best ${weak.at(-1).p.factor.toFixed(2)}, in ${weak.at(-1).n}${of(weak.at(-1).r)}` : ""}.`,
      );
      console.log(
        `  Moves most: ${far[0].n}, ${u.len(far[0].d)}${of(far[0].r)}${many && u.len(far.at(-1).d) !== u.len(far[0].d) ? `. At best ${u.len(far.at(-1).d)}, ${far.at(-1).n}${of(far.at(-1).r)}` : ""}.`,
      );
      const size = Math.max(...[0, 1, 2].map((a) => Math.max(...m0.nodes.map((q) => q[a])) - Math.min(...m0.nodes.map((q) => q[a]))));
      if (far[0].d > size * 0.05)
        console.log("  WARNING That's a large movement for its size, so these figures, which assume small ones, are rough.");
      // What lifted.
      const gone = new Map();
      for (const r of all) {
        const here = new Map();
        for (const j of r.joints)
          if (j.bears) {
            const g = here.get(`${j.a} off ${j.b}`) ?? [0, 0];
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
      const tugs = new Map();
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
      if (huge && huge.f > 4 * huge.r.applied)
        console.log(
          `  WARNING ${huge.j.a} to ${huge.j.b} carries ${u.force(huge.f)}, ${(huge.f / huge.r.applied).toFixed(0)} times everything that's applied${of(huge.r)}. That can be real leverage, but often two supports pry against each other. Look with: ask FOLDER ${huge.j.a}`,
        );
      // Loads through the joints: the worst of each pair, over every run.
      const pairs = new Map();
      all[0].joints.forEach((j, i) => {
        const q = `${j.a} to ${j.b}`;
        if (!pairs.has(q)) pairs.set(q, []);
        pairs.get(q).push(all.map((r) => r.joints[i]));
      });
      const rows = [...pairs]
        .map(([q, list]) => ({
          q,
          n: list.length,
          row: list.sort((a, b) => Math.max(...b.map((j) => j.bend)) - Math.max(...a.map((j) => j.bend)))[0],
        }))
        .sort((a, b) => Math.max(...b.row.map((j) => j.bend)) - Math.max(...a.row.map((j) => j.bend)));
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
        ["welds", "WELDS, the worst of each joint, judged on the filler breaking"],
        ["components", "COMPONENTS, the worst of each joint, judged on the maker's rating"],
      ]) {
        const worst = new Map();
        for (const r of all)
          for (const j of r.joints)
            for (const h of j.holds)
              if (h.kind === kind && !(worst.get(`${j.a} to ${j.b}`)?.factor <= h.factor)) worst.set(`${j.a} to ${j.b}`, { ...h, r });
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
      if (opt.joint) {
        const [a, b] = opt.joint.split(":"),
          list = study.runs.flatMap((r) => r.result.joint(a, b, k + 1).map((j) => ({ r, j })));
        if (!list.length)
          throw Error(
            `These two aren't joined that way round: ${opt.joint}. Joints: ${[...pairs.keys()].map((q) => q.replace(" to ", ":")).join(", ")}.`,
          );
        for (const { r, j } of list) {
          console.log(
            `  ${a} where it meets ${b}${of(r)}: bend ${u.turn(j.bend)}, shear ${u.force(j.shear)}, ${j.pull >= 0 ? "pulled" : "pushed"} ${u.force(Math.abs(j.pull))}.${j.forces ? " Clamp it there, and use these as its forces:" : ` ${a} is a mirror image, so test the part that it mirrors.`}`,
          );
          for (const f of j.forces ?? []) console.log(`    ${line(f)}`);
        }
      }
    });
    if (study.runs[0].result.cases.length) worked(study, u);
    held(study, u);
    if (m0.spec.repeats.length) lasting(study, u, many);
    console.log("");
    // A check can't speak for a part that has no figure.
    const tested = readdirSync(folder)
        .filter((f) => f.endsWith(".test"))
        .map((f) => JSON.parse(readFileSync(join(folder, f), "utf8")).body),
      blocks = [...m0.parts.values()].filter((p) => p.kind === "block" && !tested.includes(p.name)).map((p) => p.name);
    if (blocks.length && m0.spec.checks.some((c) => c.kind in MORE))
      console.log(
        `NOT JUDGED: ${blocks.join(", ")}. Solid blocks have no figure here. To see what each must carry: isolate ${folder} ${blocks[0]}`,
      );
    let bad = broken;
    const v = study.verdicts();
    for (const c of v) {
      if (c.verdict !== "holds") bad = true;
      const where = (g) =>
        g.where?.part && !g.where.tips
          ? `, in ${[g.where.part, g.where.why === "buckling" && "which bows out", g.where.case].filter(Boolean).join(", ")}`
          : "";
      if (c.verdict === "depends")
        console.log(
          `CHECK ${c.text}: DEPENDS on ${c.on.join(" and ") || "the guesses together"}. It holds at best (${value(u, c.best)} with ${c.best.label}), and fails at worst (${value(u, c.worst)} with ${c.worst.label}). Run vary to see which guess matters, and need to see how good it must be.`,
        );
      else
        console.log(
          `CHECK ${c.text}: ${c.verdict === "holds" ? "HOLDS" : "FAILS"}${many ? " whatever the guesses" : ""} (${many && value(u, c.best) !== value(u, c.worst) ? `${value(u, c.worst)} at worst, ${value(u, c.best)} at best` : value(u, c.worst)}${where(c.worst)})`,
        );
    }
    if (!v.some((c) => c.kind === "strength")) {
      const f = study.runs.map((r) => r.result.factor()).sort((a, b) => a.factor - b.factor)[0];
      console.log(`Lowest factor: ${f.factor.toFixed(2)}, in ${f.part}, ${f.case}. Add a line such as "check strength >= 2" to judge it.`);
    }
    console.log(
      `ESTIMATE: it leaves out the joints' own strength (${m0.joints.some((j) => j.joint.weld) ? "glue, tenons, screws, the metal beside a weld" : "glue, welds, tenons, screws"}), sharp corners and splitting. Test the worst joint as a solid: --joint A:B gives its loads.`,
    );
    await save(model, study, m0, u);
    return bad ? 2 : 0;
  }
  /** How hard a link pulls its two parts together, along the line between them. */
  function pullOf(m, joint, j) {
    const d = [0, 1, 2].map((k) => m.nodes[joint.ends[0]][k] - m.nodes[joint.ends[1]][k]),
      l = Math.hypot(...d);
    return l < 1e-6 ? 0 : -j.F.reduce((s, v, k) => s + (v * d[k]) / l, 0);
  }

  async function save(model, study, m0, u) {
    const good = study.runs.flatMap((r) =>
        r.result.cases
          .filter((c) => !c.tips && (!opt.case || c.case.toLowerCase().includes(opt.case.toLowerCase())))
          .map((c) => ({ ...c, label: study.runs.length > 1 ? r.label : "" })),
      ),
      clean = (s) =>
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
        const { deck } = await import("../strength/deck.js"),
          file = opt.deck.replace(/(\.\w+)?$/, `-${clean(r.case)}${r.label ? `-${clean(r.label)}` : ""}$1`);
        writeFileSync(file, deck(r.m, r));
        console.log(`Saved ${file}, a Nastran deck in N, mm and MPa.`);
      }
    if (opt.picture) {
      // The worst run of each case, since that's the one to worry about.
      const { picture } = await import("../strength/picture.js"),
        show = opt.show ?? "bending",
        worst = new Map();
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
  async function look(model) {
    const u = units(model),
      m = model.ready;
    describe(model, m, u);
    console.log("\nJOINTS, where they are, and how far that is from each part's middle line:");
    const rows = new Map();
    for (const j of m.joints) {
      const { a, b, spot, note, line: l } = j.joint,
        q = `${a.name} to ${b.name}${spot === "along" || spot === "bearing" ? `, ${spot}` : ""}`;
      if (!rows.has(q)) rows.set(q, { l, note, list: [] });
      rows.get(q).list.push(j);
    }
    for (const [q, { l, note, list }] of rows) {
      const off = (e) => Math.max(...list.map((j) => Math.hypot(...m.nodes[j.ends[e]].map((v, d) => v - j.at[d]))));
      console.log(
        `  line ${l}: ${q}${list.length > 1 ? ` at ${list.length} points, ${u.at(list[0].at)} to ${u.at(list.at(-1).at)}` : ` at ${u.at(list[0].at)}`}, ${u.len(off(0))} and ${u.len(off(1))} away${note ? ` "${note}"` : ""}`,
      );
    }
    const joined = new Set(m.joints.flatMap((j) => [j.joint.a.name, j.joint.b.name])),
      alone = [...m.parts.keys()].filter((n) => !joined.has(n));
    if (alone.length && m.parts.size > 1) console.log(`  Joined to nothing: ${alone.join(", ")}`);
    m.cases.forEach((c, k) => {
      console.log(`\nCASE ${c.name}`);
      const sum = c.loads.filter((l) => !l[2]).reduce((s, [, f]) => s.map((v, d) => v + f[d]), [0, 0, 0]),
        own = c.loads.filter((l) => l[2]).reduce((s, [, f]) => s.map((v, d) => v + f[d]), [0, 0, 0]);
      console.log(
        `  Applied in all: [${sum.map((v) => u.num(v, "force")).join(", ")}] ${model.inch ? "lb" : "N"} right, back, up. Own weight ${u.force(Math.hypot(...own))}.`,
      );
      for (const g of m.grounds.filter((g) => g.on === -1 || g.on === k))
        console.log(
          `  held: ${g.part} at ${u.at(g.at)}, ${u.len(Math.hypot(...m.nodes[g.ends[0]].map((v, d) => v - g.at[d])))} from its middle line${g.oneway ? ", can lift" : ""}`,
        );
      for (const t of c.touched) console.log(`  held: ${t.part} at ${u.at(m.nodes[t.node])}, on its middle line`);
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
  async function ask(model) {
    const u = units(model),
      part = words[0];
    if (!part) throw Error(`Name a part, as in: ask FOLDER ${[...model.ready.parts.keys()][0]}`);
    const study = model.study(),
      many = study.runs.length > 1,
      unit = model.inch ? ["lb", "ft lb"] : ["N", "N m"],
      v3 = (v, k) => `[${v.map((x) => String(u.num(x, k)).padStart(6)).join(",")}]`;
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

  // ---------- vary and need ----------
  /** A size's name and the values or ends given for it, as in wall=2,3,4 or wall=2..6. */
  const asked = (w) => {
    const at = w.indexOf("="),
      [name, text] = at < 0 ? [w] : [w.slice(0, at), w.slice(at + 1)],
      ends = text?.includes("..") && text.split("..").map((t) => t.trim());
    return { name, ends, values: text && !ends ? text.split(",").map((t) => t.trim()) : null };
  };
  /** Checks in one line, each at the worst end of every guess. */
  const judged = (u, model) =>
    model
      .study()
      .verdicts()
      .map((c) => `${c.text}: ${value(u, c.worst)}${c.verdict === "holds" ? "" : c.verdict === "fails" ? " FAILS" : " DEPENDS"}`)
      .join("   ");

  async function vary(model) {
    const u = units(model),
      list = words.map(asked),
      sweep = list.find((w) => w.values || (w.ends && model.params.has(w.name))),
      own = list.filter((w) => !model.params.has(w.name));
    if (own.length) {
      console.log("Sizes of the design, one at a time, with every guess at its worst. No file changes.");
      for (const w of own) {
        const z = model.size(w.name);
        if (!z) await model.resize({ [w.name]: 0 });
        w.ends &&= w.ends.map((t) => amount(model.found.design, z, t));
        const tries =
          w.values?.map((t) => amount(model.found.design, z, t)) ??
          [...new Set([...(w.ends ?? z.within ?? []), z.value])].sort((a, b) => a - b);
        console.log(`\n${w.name}, now ${u.size(z, z.value)}`);
        if (tries.length < 2)
          console.log(
            `  It has no range, so give some values, as in ${w.name}=${[0.8, 1.25].map((k) => +((z.value * k) / (z.kind === "length" && model.inch ? 25.4 : 1)).toPrecision(2)).join(",")}`,
          );
        const same = new Set();
        for (const v of tries) {
          let text;
          try {
            text = judged(u, await model.resize({ [w.name]: v }));
            same.add(text);
          } catch (e) {
            if (e instanceof Done) throw e;
            text = e.message;
          }
          console.log(`  ${u.size(z, v).padEnd(24)} ${text}`);
        }
        if (tries.length > 1 && same.size === 1)
          console.log("  It changes nothing here. If an assembly gives this part its size, name the assembly's own.");
      }
      return 0;
    }
    if (sweep) {
      const name = sweep.name,
        values = sweep.values ?? sweep.ends,
        rest = model.open.filter((n) => n !== name);
      for (const end of rest.length ? ["low", "high"] : ["high"]) {
        const rows = model.sweep(name, values, end);
        console.log(`\n${name}${rest.length ? `, with ${rest.join(", ")} ${end}` : ""}`);
        for (const r of rows)
          console.log(`  ${r.value.padEnd(24)} ${r.checks.map((c) => `${c.text}: ${value(u, c)}${c.ok ? "" : " FAILS"}`).join("   ")}`);
      }
      return 0;
    }
    if (!model.open.length)
      throw Error("There's nothing to vary. Give a param a range, as in: param post_joint = guess turns 3..30 kN m/rad");
    const names = list.length ? list.map((w) => w.name) : model.open;
    for (const n of names) if (!model.open.includes(n)) throw Error(`${n} isn't an open range. Ranges: ${model.open.join(", ")}.`);
    const r = model.vary(names),
      t = (c) => `${value(u, c)}${c.ok ? "" : " FAILS"}`;
    r.checks.forEach((c, i) => {
      const one = names.length === 1 && model.open.length === 1,
        lo = r.low[i],
        hi = r.high[i];
      console.log(`\n${lo.text}`);
      console.log(`  all low: ${t(lo)}. All high: ${t(hi)}.`);
      if (one) return;
      const log = (v) => Math.log(Math.max(v, 1e-9)),
        full = Math.abs(log(hi.value) - log(lo.value)),
        rows = r.rows
          .map((o) => ({
            ...o,
            a: o.up[i],
            b: o.down[i],
            share:
              full < 0.02 || !Number.isFinite(full)
                ? 0
                : (Math.abs(log(o.up[i].value) - log(lo.value)) + Math.abs(log(hi.value) - log(o.down[i].value))) / 2 / full,
          }))
          .sort((p, q) => q.share - p.share);
      if (full < 0.02) {
        console.log("  None of these guesses matters here.");
        return;
      }
      for (const o of rows)
        console.log(
          `  ${o.name.padEnd(22)} only it high: ${t(o.a).padEnd(18)} only it low: ${t(o.b).padEnd(18)} ${o.share > 0.6 ? "matters most" : o.share > 0.12 ? "matters" : "hardly matters"}`,
        );
      const big = rows.filter((o) => o.share > 0.12);
      if (big.length > 1 && lo.ok !== hi.ok && !big.some((o) => o.a.ok))
        console.log(`  No single one is enough: ${big.map((o) => o.name).join(" and ")} must be good together.`);
    });
    return 0;
  }
  async function need(model) {
    const u = units(model),
      list = words.map(asked),
      names = list.length ? list.map((w) => w.name) : model.open;
    if (!names.length) throw Error("Name a param or a size, as in: need FOLDER strut_wall=2..6, or give a param a range.");
    const sizes = names.filter((n) => !model.params.has(n)),
      rest = sizes.length ? [] : model.open.filter((n) => !names.includes(n)),
      ranges = Object.fromEntries(
        list
          .filter((w) => w.ends)
          .map((w) => [w.name, model.size(w.name) ? w.ends.map((t) => amount(model.found.design, model.size(w.name), t)) : w.ends]),
      ),
      say = (v) => (sizes.length ? u.size(model.size(v.name), v.value) : v.value);
    if (sizes.length)
      console.log(
        `Trying ${names
          .map((n) => {
            const z = model.size(n),
              r = ranges[n] ?? z?.within;
            return z && r ? `${n} from ${u.size(z, r[0])} to ${u.size(z, r[1])}, now ${u.size(z, z.value)}` : n;
          })
          .join("; ")}. Every guess is at its worst.`,
      );
    for (const end of rest.length ? ["low", "high"] : ["low"]) {
      if (rest.length) console.log(`\nWith ${rest.join(", ")} ${end}:`);
      for (const r of await model.need(names, end, ranges)) {
        if (r.always !== undefined)
          console.log(
            `${r.check.text}: ${r.always ? "holds" : "fails"} from one end to the other (${value(u, r.low)} to ${value(u, r.high)}).${r.always ? "" : ` These ${sizes.length ? "sizes" : "guesses"} can't fix it: change something else.`}`,
          );
        else
          console.log(
            `${r.check.text}: ${r.up ? "needs at least" : "needs at most"} ${r.value.map((v) => `${v.name} = ${say(v)}`).join(", ")}${r.value.length > 1 ? ", moved together" : ""} (${value(u, r.got)}).`,
          );
      }
    }
    return 0;
  }

  // ---------- against ----------
  async function against(model) {
    const u = units(model),
      other = words[0];
    if (!other || !existsSync(other)) throw Error("Name the older folder, as in: against designs/gear designs/gear-rough");
    const old = await stress(other, models(other).includes(chosen[0]) ? chosen[0] : undefined),
      worst = (m) => {
        const out = new Map();
        for (const r of m.study().runs)
          for (const c of r.result.cases)
            if (!c.tips)
              for (const [n, p] of Object.entries(c.parts)) {
                const o = out.get(n) ?? { factor: Infinity, moves: 0 };
                out.set(n, { factor: Math.min(o.factor, p.factor), moves: Math.max(o.moves, p.moves) });
              }
        return out;
      };
    const [a, b] = [worst(old), worst(model)],
      text = (m, o, n) =>
        o
          ? `${o.factor === Infinity ? "rigid block" : `factor ${o.factor.toFixed(2)}`}, moves ${u.len(o.moves)}, ${u.weigh(m.weight(n))}`
          : "not there";
    console.log(`Each part at its worst, ${other} then ${folder}:`);
    for (const n of new Set([...a.keys(), ...b.keys()]))
      console.log(`  ${n.padEnd(18)} ${text(old, a.get(n), n).padEnd(48)} ${text(model, b.get(n), n)}`);
    console.log(`  ${"all of it".padEnd(18)} ${u.weigh(old.weight()).padEnd(48)} ${u.weigh(model.weight())}`);
    const was = new Map(
      old
        .study()
        .verdicts()
        .map((c) => [c.text, c]),
    );
    for (const c of model.study().verdicts()) {
      const o = was.get(c.text);
      console.log(`CHECK ${c.text}: ${o ? `${o.verdict} (${value(u, o.worst)})` : "new"} then ${c.verdict} (${value(u, c.worst)})`);
    }
    return 0;
  }

  // ---------- isolate ----------
  async function isolate(model) {
    const u = units(model),
      part = words[0],
      study = model.study();
    if (!part) {
      let n = 0;
      for (const f of readdirSync(folder).filter((f) => f.endsWith(".test"))) {
        const was = JSON.parse(readFileSync(join(folder, f), "utf8"));
        const held = was.clamps?.[0]?.name?.replace(/, area \d+$/, ""),
          hold = held?.toLowerCase() === "support" ? "support" : held;
        if (!model.ready.parts.has(was.body) || (hold !== "support" && !model.ready.parts.has(hold))) continue;
        n++;
        const size = (t) => Math.hypot(...t.forces.flatMap((o) => o.newtons)),
          only = f === `${was.body.replace(/\W+/g, "_").replace(/_$/, "")}.test` ? undefined : was.title;
        const got = study.piece(was.body, { hold, which: only, was });
        if (got.stale) {
          console.log(`${f}: what touches ${was.body} has changed. Delete the file, and write it again with isolate ${folder} ${was.body}`);
          continue;
        }
        writeFileSync(join(folder, f), JSON.stringify({ ...got.test, title: got.case }, null, 1) + "\n");
        console.log(`${f}: "${got.case}", ${u.force(size(was))} in all is now ${u.force(size(got.test))}`);
      }
      if (!n) throw Error(`No test here came from this model. Name a part, as in: isolate FOLDER ${[...model.ready.parts.keys()][0]}`);
      console.log(`Loads are up to date. Solve them again.`);
      return 0;
    }
    const name = `${part.replace(/\W+/g, "_").replace(/_$/, "")}${opt.case ? `_${opt.case.toLowerCase().replace(/\W+/g, "_")}` : ""}`,
      file = join(folder, `${name}.test`),
      was = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
    const got = study.piece(part, { hold: opt.hold, which: opt.case, was });
    if (got.stale) throw Error(`${name}.test exists, and what touches ${part} has changed since. Delete it, and run this again.`);
    if (was && !opt.case && was.title !== got.case) console.log(`NOTE The hardest case is now "${got.case}". It was "${was.title}".`);
    writeFileSync(file, JSON.stringify({ ...got.test, title: got.case }, null, 1) + "\n");
    console.log(
      `${was ? `Brought the loads in ${name}.test up to date. Its faces and clamps are as they were` : `Wrote ${name}.test`}: "${got.case}"${got.label ? `, with ${got.label}` : ""}, the case that loads ${part} hardest${opt.case ? " of those you named" : ""}.`,
    );
    console.log(
      `  Held where ${got.hold === "support" ? "its supports hold it" : `${got.hold} holds it`}, ${plural(
        got.test.clamps.reduce((n, c) => n + c.faces.length, 0),
        "place",
      )}${got.walls ? ", which are its walls" : ""}. To hold it elsewhere: --hold NEIGHBOR`,
    );
    if (got.round)
      console.log(
        "  WARNING It's a round tube, and all of its outline is clamped, so this can read far too safe. Hold it only where its wall is.",
      );
    if (got.vague?.length)
      console.log(`  WARNING ${got.vague.join(", ")} would press on a whole face. Give each a \`spot\` where it really touches.`);
    for (const f of got.test.forces)
      console.log(
        `  ${f.name}: ${u.force(Math.hypot(...f.newtons))}${Math.hypot(...(f.torque_Nmm ?? [0])) > 100 ? ` and ${u.turn(Math.hypot(...f.torque_Nmm))}` : ""}`,
      );
    console.log(
      "gusset can't solve a solid part yet: these are the loads and faces to give a program that can. Check that each is on the right face. They're found from the joint's place, so a joint that isn't in a hole can miss.",
    );
    return 0;
  }

  // ---------- Do it ----------
  let code = 0;
  for (const n of chosen) {
    try {
      code = Math.max(code, await { solve, look, ask, vary, need, against, isolate }[word](await chosenModel(folder, n)));
    } catch (e) {
      if (e instanceof Done) throw e;
      console.log(`ERROR ${n}.fem${e.line ? `:${e.line}` : ""} ${e.message}`);
      if (process.env.FEM_TRACE) console.log(e.stack);
      code = 2;
    }
  }
  throw new Done(code);
}
