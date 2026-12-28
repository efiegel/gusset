// What a structural model says, short: first whether it holds, then what's thinnest, then what to look at. The detail of each case is in commands/fem.ts.
import { show, type Dim, type Quantity } from "../language/units.ts";
import type { Point } from "../language/shapes.ts";
import type { Foot, JointFares } from "./results.ts";
import { MORE, type Checked, type Model, type Study, type Verdict } from "./stress.ts";

type Row = { name: string; factor: number; why: string; case: string; pose: string; label: string; stress: number; grams: number };
/** How amounts are written, in the units that a design reports in. */
export type Units = {
  inch: boolean;
  /** All of these take mm, N, N mm and MPa. */ len: (v: number) => string;
  force: (v: number) => string;
  weigh: (v: number) => string;
  turn: (v: number) => string;
  press: (v: number) => string;
  at: (p: Point) => string;
  num: (v: number, kind: "force" | "turn") => number;
};
/** One pose of a model, solved at every end of its guesses, as plain data that a worker thread can hand over. */
export type Digest = {
  pose: string;
  cases: string[];
  only?: number;
  verdicts: Verdict[];
  runs: number;
  parts: Row[];
  /** Joints that something has to move: what holds each, or what it would take. */ held: {
    name: string;
    says: string;
    by: number;
    slides: boolean;
    case: string;
  }[];
  lifts: { who: string; case: string }[];
  /** `why` is the reason on its support line, if there is one. */ rubs: {
    who: string;
    need: number;
    /** What all the feet would need, if they shared the push. */ all: number;
    case: string;
    why: string;
  }[];
  pries: { who: string; force: number; times: number; case: string }[];
  tips: { case: string; why: string; label: string }[];
  /** Cases whose supports don't add up to the load, which no answer survives. */ off: string[];
  swings: { hz: number; part: string }[];
  springs: { name: string; force: number; long: number; slack: boolean; bottoms: boolean }[];
  /** What it's made of, and what to know about that. */ model: {
    title: string;
    inch: boolean;
    guesses: { name: string; text: string; file?: string; note: string; varies: boolean }[];
    kinds: Record<string, "beam" | "plate" | "block">;
    checks: { kind: string; part?: string }[];
    allowance: { of: string[] | null; share: number; note: string; used?: boolean }[];
    warnings: string[];
    unjudged: string[];
    notes: string[];
  };
};
function about(model: Model): Digest["model"] {
  const m = model.ready;
  return {
    title: m.spec.title,
    inch: model.inch,
    guesses: [...model.params.values()]
      .filter((p) => p.guess)
      .map(({ name, text, file, note, varies }) => ({ name, text, file, note, varies })),
    kinds: Object.fromEntries([...m.parts.values()].map((p) => [p.name, p.kind])),
    checks: m.spec.checks.map(({ kind, part }) => ({ kind, part })),
    allowance: m.spec.allowance.list,
    warnings: m.warnings,
    unjudged: m.unjudged,
    notes: m.notes,
  };
}

const SI: Record<string, [per: number, dim: Dim]> = {
  moves: [1e-3, [1, 0, 0, 0]],
  hold: [1, [1, 1, -2, 0]],
  turns: [1e-3, [2, 1, -2, 0]],
  support: [1, [1, 1, -2, 0]],
  weight: [1, [1, 1, -2, 0]],
};
/** What a check came to, in words. In a model, N, mm and MPa. */
export function measured(c: Pick<Checked, "kind" | "scale" | "turns">, v: number, inches: boolean): string {
  if (c.kind in MORE) return c.scale ? (v * c.scale.n).toFixed(2) : v.toFixed(2);
  if (!Number.isFinite(v)) return "tips over";
  if (c.kind === "frequency") return `${+v.toPrecision(3)} Hz`;
  const [per, dim] = SI[c.kind === "hold" && c.turns ? "turns" : c.kind],
    { n, dim: more } = c.scale ?? { n: 1, dim: [0, 0, 0, 0] },
    whole: Dim = dim.map((d, i) => d + more[i]) as Dim,
    q: Quantity = { is: "amount", n: v * per * n, dim: whole };
  if (Math.abs(q.n) < 1e-9) q.n = 0;
  if (c.kind === "weight" && !c.scale && !inches) return `${+(v / 9.80665).toPrecision(3)} kg`;
  return show(q, c.kind === "hold" && c.turns && !c.scale && inches ? "ft lb" : undefined, inches, 0, 3);
}
const WHY: Record<string, string> = { buckling: "bows out", rolling: "twists and rolls over" };

/** The friction that all the feet need between them, once each has slid as far as it wants and the rest have taken its push. */
export function shared(feet: Foot[]): number {
  const on = feet.filter((f) => f.grips && !f.open),
    up = on.reduce((s, f) => s + f.up, 0),
    push = [0, 1, 2].map((k) => on.reduce((s, f) => s + f.F[k], 0));
  return up > 1e-6 ? Math.sqrt(Math.max(0, push.reduce((s, v) => s + v * v, 0) - up * up)) / up : Infinity;
}
/** One foot slides, and the whole doesn't: what that says, and what it can't. */
export const together = (need: number) =>
  `All the feet together need only ${need.toFixed(2)}, so the whole of it stays, but this can't tell how far one creeps or splays before the others hold it. To see that, let it slide, with rests`;

/** `only` is for one check, at one place along a joint's travel: then that's all there is to say. */
export function digest(study: Study, pose: string, only?: number): Digest {
  const verdicts = study.verdicts();
  if (only)
    return {
      pose,
      cases: [],
      only,
      verdicts,
      runs: study.runs.length,
      parts: [],
      held: [],
      lifts: [],
      rubs: [],
      pries: [],
      tips: [],
      off: [],
      swings: [],
      springs: [],
      model: about(study.runs[0].result.model),
    };
  const parts = new Map<string, Row>(),
    held: Digest["held"] = [],
    lifts = new Map<string, Digest["lifts"][number]>(),
    rubs = new Map<string, Digest["rubs"][number]>(),
    pries: Digest["pries"] = [],
    tips = new Map<string, Digest["tips"][number]>(),
    off = new Set<string>();
  let swings: Digest["swings"] = [];
  for (const { label, result } of study.runs)
    for (const r of result.cases) {
      if (r.tips) {
        if (!tips.has(r.case))
          tips.set(r.case, {
            case: r.case,
            label,
            why: r.skids ? `it slides or turns on the floor. ${r.tips}` : `it tips over or comes apart. ${r.tips}`,
          });
        continue;
      }
      if (r.gap > 0.005) off.add(r.case);
      if (r.swings && !swings.length) swings = r.swings;
      for (const [n, p] of Object.entries(r.parts)) {
        const was = parts.get(n);
        if (!Number.isFinite(p.factor) || (was && was.factor <= p.factor)) continue;
        const { grams } = r.m.parts.get(n)!.body;
        parts.set(n, { name: n, factor: p.factor, why: p.why ? WHY[p.why] : "", case: r.case, pose, label, stress: p.stress, grams });
      }
      for (const h of r.held) held.push({ ...h, case: r.case });
      const whole = shared(r.feet);
      for (const f of r.feet) {
        if (f.open) lifts.set(f.part, { who: f.part, case: r.case });
        const need = f.grips && !f.open && f.up > 1e-6 ? f.side / f.up : 0;
        if (need > 0.6 && need > (rubs.get(f.part)?.need ?? 0))
          rubs.set(f.part, { who: f.part, need, all: whole, case: r.case, why: f.note });
      }
      const huge = r.joints.reduce<JointFares | undefined>(
        (a, j) => (Math.hypot(...j.F) > Math.hypot(...(a?.F ?? [0])) ? j : a),
        undefined,
      );
      if (huge && r.applied && Math.hypot(...huge.F) > 10 * r.applied)
        pries.push({ who: `${huge.a} to ${huge.b}`, force: Math.hypot(...huge.F), times: Math.hypot(...huge.F) / r.applied, case: r.case });
    }
  return {
    pose,
    cases: study.runs[0].result.cases.map((c) => c.case),
    verdicts,
    runs: study.runs.length,
    parts: [...parts.values()],
    held,
    lifts: [...lifts.values()],
    rubs: [...rubs.values()],
    pries: pries.sort((a, b) => b.times - a.times).slice(0, 1),
    tips: [...tips.values()],
    off: [...off],
    swings,
    springs: study.runs[0].result.model.ready.springs.map((s) => ({
      name: s.name,
      force: s.force,
      long: s.long,
      slack: s.slack,
      bottoms: s.bottoms,
    })),
    model: about(study.runs[0].result.model),
  };
}

/** Each check once, where it's worst over every pose, and along the travel that it asks about. */
export function merged(all: Digest[]) {
  const lines = [...new Set(all.flatMap((d) => d.verdicts.map((v) => v.line)))].sort((a, b) => a - b);
  return lines.map((line) => {
    const each = all.flatMap((d) => d.verdicts.flatMap((v) => (v.line === line ? [{ d, v }] : []))),
      [{ v: first }] = each,
      more = first.kind in MORE || first.kind === "support" || (first.kind === "frequency" && first.from === undefined),
      deep = (v: Verdict) => v.worst.ill ?? (more ? -v.worst.value : v.worst.value),
      { d, v } = each.reduce((a, b) => (deep(b.v) > deep(a.v) ? b : a)),
      says = each.some((o) => o.v.verdict === "fails") ? "FAILS" : each.some((o) => o.v.verdict === "depends") ? "DEPENDS" : "HOLDS";
    // Where a push changes its way, along a travel
    const turns = each.flatMap(({ d, v }, i) => {
      const was = each[i - 1]?.v.worst.value;
      return first.kind === "hold" && first.from !== undefined && first.through && was * v.worst.value < 0
        ? [`${each[i - 1].d.pose} and ${d.pose}`]
        : [];
    });
    return {
      line,
      v,
      pose: d.pose,
      says,
      on: [...new Set(each.flatMap((o) => (o.v.verdict === "depends" ? o.v.on : [])))],
      several: each.length > 1 || !!first.through,
      turns,
    };
  });
}

/** "legs[0]", "legs[1]" and "l1.tie_a", "l2.tie_a" as one: legs x2. */
export function grouped(names: string[], most = 12): string {
  const sets = new Map<string, string[]>();
  for (const n of names) {
    const k = n
      .replace(/\[\d+\]/g, "")
      .replace(/(^|\.)([a-z]+)\d+(?=\.|$)/gi, "$1$2*")
      .replace(/_[a-z]$/i, "_*"); // legs[0], tie1 and arm_l
    sets.set(k, [...(sets.get(k) ?? []), n]);
  }
  const all = [...sets].map(([k, v]) => (v.length === 1 ? v[0] : `${k} x${v.length}`));
  return `${all.slice(0, most).join(", ")}${all.length > most ? ` and ${all.length - most} more kinds` : ""}`;
}

/** Prints one model over all of its poses. True if anything doesn't hold. */
export function report(name: string, all: Digest[], u: Units, value: (u: Units, c: Checked) => string): boolean {
  const [{ model: m }] = all,
    say = (text = "") => console.log(text),
    count = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`,
    posed = (p: string) => (all.length > 1 ? (p === "drawn" ? ", as drawn" : `, ${p}`) : ""),
    { guesses } = m;
  let bad = false;
  const along = all.filter((d) => d.only),
    fixed = all.filter((d) => !d.only);
  say(
    `${name}.fem  ${m.title}: ${count(Object.keys(m.kinds).length, "part")}, ${count(new Set(fixed.flatMap((d) => d.cases)).size, "case")}${fixed.length > 1 ? `, ${count(fixed.length, "pose")}` : ""}${along.length ? `, and ${along.length} places along a travel` : ""}${all[0].runs > 1 ? `, at ${all[0].runs} ends of ${count(guesses.length, "guess").replace("guesss", "guesses")}` : ""}\n`,
  );
  for (const { v, says, on, pose, several, turns } of merged(all)) {
    const w = v.worst;
    if (says !== "HOLDS") bad = true;
    say(
      `${says.padEnd(7)} ${v.text}${v.through ? ` through ${v.through}` : ""}${v.when ? ` when ${v.when}` : ""}: ${value(u, w)}${w.where?.part && !w.where.tips ? `, ${w.where.part}${w.where.why ? `, which ${WHY[w.where.why]}` : ""}${w.where.case ? `, ${w.where.case}` : ""}` : ""}${several ? posed(pose) : ""}${turns.length ? `. It's nothing between ${turns.join(", and between ")}` : ""}${
        says === "DEPENDS"
          ? `. It hangs on ${on.join(" and ") || "the guesses together"}: at best ${value(u, v.best)}. See: gusset need`
          : ""
      }`,
    );
  }
  if (!all[0].verdicts.some((v) => v.kind === "strength")) {
    const least = all.flatMap((d) => d.parts).sort((a, b) => a.factor - b.factor)[0];
    if (least)
      say(
        `NO CHECK on strength. The lowest factor is ${least.factor.toFixed(2)}, ${least.name}, ${least.case}${posed(least.pose)}. Add one, as in: check strength() > 2`,
      );
  }
  const fell = all.flatMap((d) => d.tips.map((t) => ({ ...t, pose: d.pose })));
  for (const t of fell) {
    bad = true;
    say(`FALLS   ${t.case}${posed(t.pose)}: ${t.why}${all[0].runs > 1 ? ` (${t.label})` : ""}`);
  }
  for (const d of all)
    for (const c of d.off) {
      bad = true;
      say(`ERROR   ${c}${posed(d.pose)}: the supports don't carry what was put on, so don't use these figures.`);
    }

  const worst = new Map<string, Row>();
  for (const d of all) for (const p of d.parts) if (!(worst.get(p.name)!?.factor <= p.factor)) worst.set(p.name, p);
  const rows = [...worst.values()].sort((a, b) => a.factor - b.factor),
    kinds = new Map<string, Row>();
  for (const r of rows) {
    const k = r.name.replace(/\[\d+\]/g, "");
    if (!kinds.has(k)) kinds.set(k, r);
  }
  const top = [...kinds.values()].slice(0, 5),
    wide = Math.max(0, ...top.map((r) => r.name.length));
  if (top.length > 1) {
    say("\nTHINNEST, each where it's worst");
    for (const r of top)
      say(
        `  ${r.name.padEnd(wide)}  ${(r.factor < 20 ? r.factor.toFixed(2) : "over 20").padStart(6)}  ${u.press(r.stress)}${r.why ? `, ${r.why}` : ""}, ${r.case}${posed(r.pose)}`,
      );
    const spare = rows
      .filter((r) => r.factor > 5 && !top.includes(r))
      .sort((a, b) => b.grams - a.grams)
      .slice(0, 3);
    if (spare.length)
      say(`  To spare, heaviest first: ${spare.map((r) => `${r.name} ${r.factor < 20 ? r.factor.toFixed(1) : "over 20"}`).join(", ")}`);
  }

  const look: string[] = [],
    held = new Map<string, (Digest["held"][number] & { pose: string })[]>();
  for (const d of all) for (const h of d.held) held.set(h.name, [...(held.get(h.name) ?? []), { ...h, pose: d.pose }]);
  const amount = (h: { by: number; slides: boolean }) => (h.slides ? u.force(h.by) : u.turn(h.by));
  for (const s of new Set(fixed.flatMap((d) => d.springs.map((s) => s.name)))) {
    const each = fixed.map((d) => ({ d, s: d.springs.find((o) => o.name === s)! }));
    look.push(
      `SPRING ${s}: ${each.map(({ d, s }) => `${s.slack ? "slack" : u.force(s.force)}${posed(d.pose)}, ${u.len(s.long)} long${s.bottoms ? ", shorter than it can go" : ""}`).join("; ")}`,
    );
  }
  for (const [n, list] of held) {
    const need = list.filter((h) => h.says === "HOLD");
    if (need.length) {
      const by = all.flatMap((d) => {
        const most = need.filter((h) => h.pose === d.pose).sort((a, b) => b.by - a.by)[0];
        return most ? [`${amount(most)}${posed(d.pose)}, ${most.case}`] : [];
      });
      look.push(`HOLD   ${n}: ${by.slice(0, 4).join("; ")}. Nothing here holds it, so that's what a lock, a screw or a crank must give`);
    } else if (list.every((h) => h.says === "FREE")) look.push(`FREE   ${n}: nothing here turns or slides it`);
    else look.push(`HELD   ${n}, by the other joints`);
  }
  const lifts = all.flatMap((d) => d.lifts),
    rubs = all.flatMap((d) => d.rubs.filter((r) => !r.why)).sort((a, b) => b.need - a.need),
    [pry] = all.flatMap((d) => d.pries).sort((a, b) => b.times - a.times);
  if (lifts.length)
    look.push(`LIFTS  ${grouped([...new Set(lifts.map((l) => l.who))])}: ${[...new Set(lifts.map((l) => l.case))].join("; ")}`);
  if (rubs.length)
    look.push(
      `SLIDES ${rubs[0].who} would need friction of ${rubs[0].need.toFixed(2)}, more than any floor has: ${rubs[0].case}${rubs[0].all > 0.6 ? "" : `. ${together(rubs[0].all)}`}${rubs.length > 1 ? `. So would ${grouped([...new Set(rubs.slice(1).map((r) => r.who))])}` : ""}`,
    );
  if (pry)
    look.push(
      `PRIES  ${pry.who} carries ${u.force(pry.force)}, ${pry.times.toFixed(0)} times all that's applied: real leverage, or two supports working against each other? ${pry.case}`,
    );
  const stubby = m.warnings.filter((w) => /rough stand-in/.test(w)),
    rest = m.warnings.filter((w) => !stubby.includes(w));
  if (stubby.length)
    look.push(
      `ROUGH  ${grouped(stubby.map((w) => w.split(" ")[0]))}: too short for a beam to say much. Test the ones that matter as solids`,
    );
  for (const w of rest) look.push(`CHECK  ${w}`);
  const pins = new Map<string, string[]>();
  for (const w of m.unjudged) {
    const [n, ...why] = w.split(": "),
      k = why.join(": ");
    pins.set(k, [...(pins.get(k) ?? []), n]);
  }
  for (const [k, names] of pins) look.push(`PIN    ${grouped(names)}: ${k}`);
  if (all[0].swings.length)
    look.push(
      `SWINGS by itself at ${all[0].swings
        .slice(0, 4)
        .map((s) => `${+s.hz.toPrecision(3)} Hz (${s.part})`)
        .join(", ")}`,
    );
  if (look.length) {
    say("\nLOOK AT");
    for (const l of look) say(`  ${l}`);
  }

  const blocks = Object.keys(m.kinds).filter((n) => m.kinds[n] === "block");
  say();
  for (const p of guesses) {
    const by = all.some((d) => d.verdicts.some((v) => v.on.includes(p.name)));
    say(
      `GUESS   ${p.name} = ${p.text}${p.file ? ` (${p.file})` : ""}${p.varies ? (by ? "" : ": no check hangs on it") : ". Give it a range, to learn whether it matters"}`,
    );
  }
  for (const n of m.notes) say(`NOTE    ${n}`);
  for (const c of m.allowance)
    if (c.used) say(`NOTE    Counts ${Math.round(c.share * 100)}% of the strength of ${c.of?.join(", ") ?? "every part"}: ${c.note}`);
    else say(`CHECK   An allowance fits nothing: ${c.of?.join(", ")}. A material goes in quotes, by its full name`);
  if (blocks.length)
    say(
      `NOT JUDGED  ${blocks.length} rigid block${blocks.length > 1 ? "s" : ""}: ${grouped(blocks, 6)}. A block has no stress here. Those that matter can be solids: loads from ${name}`,
    );
  say(`ESTIMATE. One case in full: --case "${all[0].cases[0].split(" ").slice(0, 2).join(" ")}". Every case: --full. One part: --on PART`);
  return bad;
}
