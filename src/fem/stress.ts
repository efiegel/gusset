// The structural model as an object. Every `fem` command is a thin layer over this, and scripts can use it the same way:
//
//   import { stress } from "./src/fem/stress.ts";
//   const bridge = await stress("designs/bridge");              // builds and measures the design, once
//   const base = bridge.solve();                                // quick, so solve as often as you like
//   const stiff = bridge.with({ post_joint: "rigid" }).solve(); // a new model: no file changes
//   base.moves("front_top"); stiff.moves("front_top");          // mm. Forces are in N, and moments in N mm.
//   base.part("floor_0", "Guard load");                         // everything that acts on one part, which adds up to zero
import { besides } from "../language/mistakes.ts";
import { matches } from "../language/names.ts";
import { named, text } from "../files.ts";
import { openDesign, readPose, travel } from "../design.ts";
import { prepare, survey, type Found, type Ready, type Source } from "./model.ts";
import { opened, standing, type Check } from "./read.ts";
import { params, said, valueOf, type End, type Param } from "../calc/guess.ts";
import { path } from "../assembly/measures.ts";
import { Sums } from "../calc/sums.ts";
import { table } from "../calc/table.ts";
import { handbook } from "../calc/rules.ts";
import { plain, unit } from "../language/units.ts";
import { Fault, within } from "../language/words.ts";
import { fatigue, type Lasts } from "./fatigue.ts";
import { run, type Fares, type Run, type Stood } from "./results.ts";
import { add, cross, length, sub } from "./measure.ts";
import type { Point } from "../language/shapes.ts";

/** What the params are set to, by name. */
export type Values = Record<string, End>;
/** The worst that a check found: which part, in which case, and how far it is from failing. */
export type Worst = { factor: number; part?: string; case?: string; stress?: number; why?: Fares["why"]; tips?: boolean };
/** A check with its answer. */
export type Checked = Check & {
  value: number;
  ok: boolean;
  /** How far past its limits, for one that has two. */ ill?: number;
  where?: Partial<Worst> | null;
};
/** One end of the guesses, solved. */
type Tried = { values: Values; label: string; result: Result };
export type Verdict = Checked & {
  verdict: "holds" | "fails" | "depends";
  worst: Checked & { label: string; values: Values };
  best: Checked & { label: string; values: Values };
  /** The guesses that it depends on. */ on: string[];
};

/** The names of a folder's structural models. */
export const models = (folder: string) => named(folder, ".fem");

export async function stress(
  folder: string,
  name: string | undefined = models(folder)[0],
  { pose, only }: { pose?: string | Record<string, number>; only?: number } = {},
): Promise<Model> {
  if (!name) throw Error(`${folder} has no structural model yet. Write one as NAME.fem: see gusset guide fem.`);
  return within(`${name}.fem`, async () => {
    const file = opened(text(folder, `${name}.fem`)),
      design = openDesign(folder),
      said = pose ?? standing(file)[0];
    const found = await besides(file, () => survey(design, typeof said === "string" ? readPose(design, said) : said));
    return new Model(
      found,
      {
        file,
        name,
        pose: typeof said === "string" && standing(file).includes(said) ? said : undefined,
        only,
        sheets: await sheetsOf(folder, name),
      },
      {},
    );
  });
}
/** What an assembly or a weldment uses, by name. A sheet of the same name comes second. */
const uses = (text: string) => Array.from(text.matchAll(/^\s*use\s+(\w+)/gm), ([, n]) => n);
/** The sheets that a structural model reads, and their guesses that matter to it. */
export async function sheetsOf(folder: string, name: string) {
  const { sheets } = await import("../calc/calc.ts"), // which reads structural models too
    design = openDesign(folder);
  return sheets(folder, opened(text(folder, `${name}.fem`)), undefined, [], true, [...uses(design.files[design.entry])]);
}
/** The poses that a structural model says it's to be judged in. */
export const poses = (folder: string, name: string) => standing(opened(text(folder, `${name}.fem`)));
const ALONG = 8; // steps through a joint's travel
/** One pose to solve a model in. `only` is the line of the one check that asks for it, and `at` how far along its travel. */
export type Scene = { pose?: string; only?: number; at?: string };
/** Everywhere that a model is to be solved: in each of its poses, and at steps along the travel that a check asks about. `only` is the line of that check. */
export async function scenes(folder: string, name: string): Promise<Scene[]> {
  const file = opened(text(folder, `${name}.fem`)),
    design = openDesign(folder),
    out: Scene[] = standing(file).map((pose) => ({ pose }));
  for (const s of file.statements) {
    if (s.is !== "check" || !s.through) continue;
    try {
      for (const { joint, value, at } of await travel(design, s.through, readPose(design, s.when) ?? {}, ALONG))
        out.push({
          pose: [s.when, `${joint.name}=${value[joint.name]}${joint.does === "slides" ? "mm" : ""}`].filter(Boolean).join(","),
          only: s.line,
          at,
        });
    } catch (e) {
      throw e instanceof Fault ? e : new Fault(s.line, (e as Error).message);
    }
  }
  return out;
}

const HOLDS: Record<string, string> = {
  bolts: 'No joint has a bolt. Put it in the assembly and say bolted, or add one here, as in: pinned, bolt "0.25 in" along x.',
  clamped: "No joint has a bolt with a thread and a grade. Put it in the assembly, and say bolted.",
  welds: 'No joint has a weld. Put it in the weldment and say welded, or add one here, as in: rigid, weld 3 mm "E70".',
  components: 'No joint has a component. Add one, as in: pinned, component "SKF 6004" along x.',
};
/** Checks where more is better: they give a factor. */
export const MORE: Record<string, unknown> = { strength: 1, breaking: 1, fatigue: 1, ...HOLDS };
const UPWARD = { ...MORE, support: 1 }; // more is better in these too, though they give no factor

/** A model from its text alone, on a design that's been measured. It reads no sheets. */
export const modelOf = (found: Found, text: string) =>
  new Model(found, { file: opened(text), sheets: { guesses: [], at: () => new Map() } }, {});

export class Model {
  readonly found: Found;
  readonly source: Source;
  readonly values: Values;
  readonly params: Map<string, Param>;
  /** The cases that are solved so far. */ private runs: Run[] = [];
  private made?: Ready;
  private solved?: Result;
  constructor(found: Found, source: Source, values: Values) {
    this.found = found;
    this.source = source;
    this.values = values;
    const own = params(source.file, () => this.start()),
      clash = (g: Param) => own.has(g.name);
    this.params = new Map([...own, ...source.sheets.guesses.filter((g) => !clash(g)).map((g): [string, Param] => [g.name, g])]);
  }
  /** What the model's sums can use: the design's own sizes, the sheets' answers, and the handbook. */
  start() {
    const { found, source, values } = this,
      { design } = found,
      sums = new Sums(
        handbook(design.folder),
        source.sheets.at((g) => values[g]),
      );
    sums.bare = unit(source.file.says ? source.file.units : design.units, 0).n;
    sums.more = (t) => {
      if (t.is === "call") return table(t, design.folder);
      const own = t.is === "part" && path(t.of, (n) => sums.amount(n).n),
        part = own && (found.sized.find((b) => b.name === own) ?? found.sized.find((b) => b.name.replace(/\[\d+\]$/, "") === own))?.part,
        // The design's own, by its name or as a part's are: main.reach
        bare = t.is === "name" ? t.value : own === "main" && t.is === "part" ? t.name : undefined,
        s = part
          ? [...part.sizes, ...part.lets].find((s) => t.is === "part" && s.name === t.name)
          : (found.sizes.find((s) => s.name === bare && s.file === design.entry) ?? found.lets.find((s) => s.name === bare));
      return s
        ? s.kind === "length"
          ? { is: "amount", n: s.value / 1000, dim: [1, 0, 0, 0] }
          : s.kind === "mass"
            ? { is: "amount", n: s.value / 1000, dim: [0, 1, 0, 0] }
            : s.kind === "force"
              ? { is: "amount", n: s.value, dim: [1, 1, -2, 0] }
              : plain(s.kind === "angle" ? (s.value * Math.PI) / 180 : s.value)
        : undefined;
    };
    return sums;
  }
  /** The same, with the model's own values where they've been put. */
  get sums() {
    const sums = this.start();
    for (const p of this.params.values()) if (!p.file) sums.names.set(p.name, valueOf(p, this.values[p.name]));
    return sums;
  }

  /** The same model with other values for some params: "low", "high", a number, or the text itself. */
  with(values: Values) {
    for (const n of Object.keys(values))
      if (!this.params.has(n))
        throw Error(
          `There's no value called ${n}. Values: ${[...this.params.keys()].join(", ") || "none. Add one, as in: let give = guess 3..30 kN m/rad"}.`,
        );
    return new Model(this.found, this.source, { ...this.values, ...values });
  }
  /** What the design weighs, in N: all of it, ignored parts included, or the parts that match. */
  weight(part = "*") {
    let g = 0;
    for (const [n, b] of this.found.bodies) if (matches(part, n) && (part !== "*" || b.part.about.stands === undefined)) g += b.grams ?? 0;
    return (g / 1000) * 9.80665;
  }
  /** Points, beams, plates and joints, ready to solve. */
  get ready() {
    return (this.made ??= prepare(
      this.found,
      this.source,
      this.sums,
      [...this.params.values()].map((p) => ({ ...p, value: this.say(p.name, this.values[p.name]) })),
    ));
  }
  get inch() {
    return this.found.settings.units === "imperial";
  }
  /** The params that are ranges and haven't been set. */
  get open() {
    return [...this.params.values()].filter((p) => p.varies && this.values[p.name] === undefined).map((p) => p.name);
  }

  solve() {
    return (this.solved ??= new Result(
      this,
      this.ready.cases.map((_, k) => this.case(k)),
    ));
  }
  case(k: number) {
    return (this.runs[k] ??= run(this.ready, k));
  }

  /** Solves with every open range at each end. With more than three, all low, all high, and each one alone against the rest. */
  study() {
    const o = this.open,
      sets = new Map<string, Values>(),
      put = (v: Values) => sets.set(o.map((n) => v[n]).join(), v),
      all = (e: End): Values => Object.fromEntries(o.map((n) => [n, e]));
    if (o.length <= 3) for (let i = 0; i < 2 ** o.length; i++) put(Object.fromEntries(o.map((n, k) => [n, (i >> k) & 1 ? "high" : "low"])));
    else {
      put(all("low"));
      put(all("high"));
      for (const n of o) {
        put({ ...all("low"), [n]: "high" });
        put({ ...all("high"), [n]: "low" });
      }
    }
    const ends = [...sets.values()].map((values) => ({ values, label: this.label(values), model: this.with(values) }));
    // Case by case, since the ends of a load's guess are the same structure, which then has to be worked out only once
    for (let k = 0; k < ends[0].model.ready.cases.length; k++) for (const { model } of ends) model.case(k);
    return new Study(
      this,
      o,
      ends.map(({ values, label, model }) => ({ values, label, result: model.solve() })),
    );
  }
  /** What a param is at one of its ends, in its own unit. */
  say(n: string, v?: End) {
    const p = this.params.get(n)!;
    return said(p, valueOf(p, v));
  }
  /** A choice of params in words. */
  label(values: Values) {
    const e = Object.entries(values),
      short = (n: string, v: End) => `${n} ${this.say(n, v)}`;
    if (e.length > 2 && new Set(e.map(([, v]) => v)).size === 1 && (e[0][1] === "low" || e[0][1] === "high")) return `all ${e[0][1]}`;
    return e.map(([n, v]) => short(n, v)).join(", ");
  }
}

export class Result {
  readonly model: Model;
  readonly cases: Run[];
  private lasts?: Lasts[];
  constructor(model: Model, cases: Run[]) {
    this.model = model;
    this.cases = cases;
  }
  /** A solved case, by its name or number (from 1). */
  case(name?: string | number) {
    const c =
      typeof name === "number"
        ? this.cases[name - 1]
        : name === undefined
          ? this.cases[0]
          : this.cases.find((r) => r.case.toLowerCase().includes(String(name).toLowerCase()));
    if (!c) throw Error(`There's no case "${name}". Cases: ${this.cases.map((r) => r.case).join(", ")}.`);
    return c;
  }
  /** The same, for one that has to stand: nothing is known of a case that falls. */
  stood(name?: string | number): Stood {
    const r = this.case(name);
    if (r.tips) throw Error(`In "${r.case}" it tips over: ${r.tips}.`);
    return r;
  }
  /** The most that the parts matching `part` move, in mm, over every case or one. */
  moves(part = "*", name?: string | number) {
    return Math.max(
      ...(name === undefined ? this.cases : [this.case(name)]).flatMap((r) =>
        r.tips
          ? [Infinity]
          : Object.entries(r.parts)
              .filter(([n]) => matches(part, n))
              .map(([, p]) => p.moves),
      ),
    );
  }
  /** The most that two points move nearer or farther, or past each other, or that one point moves: in all, or only along one way. In mm. */
  apart(ends: { part: string; at: Point }[], way?: Point) {
    const { m } = this.cases[0],
      at = ends.map(({ part, at: p }) => {
        const near = m.nodes.reduce(
          (b, n, i) => (m.tag[i].part === part && (b < 0 || length(sub(n, p)) < length(sub(m.nodes[b], p))) ? i : b),
          -1,
        );
        return { near, arm: sub(p, m.nodes[near]) };
      });
    return Math.max(
      ...this.cases.map((r) => {
        if (r.tips) return Infinity;
        const [a, b = [0, 0, 0]] = at.map(({ near, arm }) => add(r.moved[near].slice(0, 3), cross(r.moved[near].slice(3), arm))),
          by = sub(a, b);
        return way ? Math.abs(by[0] * way[0] + by[1] * way[1] + by[2] * way[2]) : length(by);
      }),
    );
  }
  /** How many times bigger the loads could be before a metal part breaks, rather than yields. Bowing out counts too. */
  breaking(part = "*", line = 0): Worst {
    let w: Worst = { factor: Infinity };
    for (const r of this.cases) {
      if (r.tips) return { factor: 0, part: "all of it", case: r.case };
      for (const [n, p] of Object.entries(r.parts)) {
        if (!matches(part, n) || !Number.isFinite(p.factor)) continue;
        const { ultimate, strength, name } = r.m.parts.get(n)!.material;
        if (!ultimate) throw new Fault(line, `I need the breaking strength of "${name}", as in: material "${name}" (ultimate: 572 MPa)`);
        const factor = Math.min(p.breaks ?? Infinity, (p.yields * ultimate) / strength);
        if (factor < w.factor) w = { factor, part: n, case: r.case };
      }
    }
    return w;
  }
  /** The lowest factor of the parts matching `part`. */
  factor(part = "*"): Worst {
    let w: Worst = { factor: Infinity };
    for (const r of this.cases) {
      if (r.tips) return { factor: 0, part: "all of it", case: r.case, tips: true };
      for (const [n, p] of Object.entries(r.parts))
        if (matches(part, n) && p.factor < w.factor) w = { factor: p.factor, part: n, case: r.case, stress: p.stress, why: p.why };
    }
    return w;
  }
  /** How each beam and weld lasts under the model's `repeats` lines, worst first. */
  fatigue() {
    return (this.lasts ??= fatigue(this));
  }
  /** Every check, judged. */
  checks(): Checked[] {
    return this.model.ready.spec.checks.map((c): Checked => {
      if (c.kind === "weight") {
        const value = this.model.weight(c.part);
        if (!value) throw new Fault(c.line, `No part is called ${c.part}.`);
        return { ...c, text: c.text, value, ok: value < c.limit };
      }
      const text = c.text;
      if (HOLDS[c.kind]) {
        const all = this.cases.flatMap((r) =>
          (r.joints ?? []).flatMap((j) =>
            j.holds.filter((h) => h.kind === c.kind).map((h) => ({ factor: h.factor, part: `${j.a} to ${j.b}`, case: r.case })),
          ),
        );
        const pins = c.kind === "bolts" ? this.model.ready.unjudged : [];
        if (!all.length && !this.cases.some((r) => r.tips))
          throw new Fault(c.line, pins.length ? `No bolt or pin here can be judged. ${pins.join(". ")}` : HOLDS[c.kind]);
        const w = all.reduce<Worst>((a, b) => (b.factor < a.factor ? b : a), { factor: all.length ? Infinity : 0 });
        return { ...c, text, value: w.factor, where: w, ok: w.factor >= c.limit };
      }
      if (c.kind === "hold") {
        // The most that a joint would need to be held by
        const all = this.cases.flatMap((r) => (r.held ?? []).filter((h) => h.name === c.joint).map((h) => ({ ...h, case: r.case })));
        if (!all.length)
          throw new Fault(
            c.line,
            `No connect line has a joint called ${c.joint} that something has to move. Say: connect A to B: joint ${c.joint}`,
          );
        const w = all.reduce((a, b) => (b.by > a.by ? b : a));
        if (w.by && w.slides === c.turns)
          throw new Fault(
            c.line,
            `${c.joint} ${w.slides ? "slides, so it's held by a force: check hold(...) < 500 lb" : "turns, so it's held by a moment: check hold(...) < 20 ft lb"}`,
          );
        const { from } = c;
        if (from !== undefined) {
          // Between two ends, its way counts: what would push the joint toward more is above nothing
          const deep = (h: (typeof all)[number]) => Math.max(from - h.signed, h.signed - c.limit),
            o = all.reduce((a, b) => (deep(b) > deep(a) ? b : a));
          return { ...c, text, value: o.signed, ill: deep(o), where: { part: c.joint, case: o.case }, ok: deep(o) <= 1e-6 };
        }
        return { ...c, text, value: w.by, where: { part: c.joint, case: w.case }, ok: w.by <= c.limit };
      }
      if (c.kind === "support") {
        // The least that a foot is pressed onto the ground with
        const all = this.cases.flatMap((r) =>
          r.tips // then it has left the ground
            ? [{ up: 0, part: "all of it", case: r.case }]
            : r.feet
                .filter((f) => (!c.part || matches(c.part, f.part)) && (!c.spots || c.spots.some((x) => length(sub(x, f.at)) < 1)))
                .map((f) => ({ up: f.open ? 0 : f.up, part: f.part, case: r.case })),
        );
        if (!all.length) throw new Fault(c.line, `Nothing supports ${c.part}, so there's no push to check.`);
        const w = all.reduce((a, b) => (b.up < a.up ? b : a));
        return { ...c, text, value: w.up, where: w, ok: w.up > c.limit };
      }
      if (c.kind === "frequency") {
        // The lowest one there is, or the one that's deepest inside the band to keep clear of
        const all = this.cases.flatMap((r) => (r.swings ?? [{ hz: 0 }]).map((s) => ({ ...s, case: r.case }))),
          { from } = c,
          bad = from === undefined ? [] : all.filter((s) => s.hz > from && s.hz < c.limit),
          middle = ((from ?? 0) + c.limit) / 2,
          near = (a: (typeof all)[number], b: (typeof all)[number]) => (Math.abs(b.hz - middle) < Math.abs(a.hz - middle) ? b : a),
          w = c.from === undefined ? all.reduce((a, b) => (b.hz < a.hz ? b : a)) : (bad.length ? bad : all).reduce(near);
        return { ...c, text, value: w.hz, where: w, ok: c.from === undefined ? w.hz > c.limit : !bad.length };
      }
      if (c.kind === "fatigue") {
        const [w] = this.fatigue(),
          value = w?.factor ?? (this.cases.some((r) => r.tips) ? 0 : Infinity);
        return { ...c, text, value, where: w && { factor: w.factor, part: w.name, stress: w.stress }, ok: value >= c.limit };
      }
      const part = c.part ?? "*";
      if (c.kind === "breaking") {
        const w = this.breaking(part, c.line);
        return { ...c, text, value: w.factor, where: w, ok: w.factor >= c.limit };
      }
      if (c.part && ![...this.model.ready.parts.keys()].some((n) => matches(part, n)))
        throw new Fault(c.line, `There's no idealized part called ${c.part}.`);
      const f = c.kind === "strength" ? this.factor(part) : null,
        value = f ? f.factor : c.ends ? this.apart(c.ends, c.way) : this.moves(part);
      return {
        ...c,
        text: c.text,
        value,
        where: f,
        ok: f ? value >= c.limit : value < c.limit,
      };
    });
  }
  /** Everything that acts on one part in one case, in the design's axes. It adds up to zero, apart from rounding. */
  part(name: string, which?: string | number) {
    const r = this.stood(which),
      { m } = r;
    const p = m.parts.get(name);
    if (!p) throw Error(`There's no idealized part called ${name}. Parts: ${[...m.parts.keys()].join(", ")}.`);
    const sum = new Map<string, { from: string; F: Point; M: Point; at: Point; n: number }>(),
      put = (from: string, F: Point, M: Point, at: Point) => {
        const o = sum.get(from) ?? { from, F: [0, 0, 0], M: [0, 0, 0], at: [0, 0, 0], n: 0 };
        o.F = add(o.F, F);
        o.M = add(o.M, add(M, cross(sub(at, p.real.center), F)));
        o.at = add(o.at, at);
        o.n++;
        sum.set(from, o);
      };
    for (const j of r.joints)
      if (!j.open)
        for (const { a, b, s } of [
          { a: j.a, b: j.b, s: 1 },
          { a: j.b, b: j.a, s: -1 },
        ])
          if (a === name)
            put(
              `${b}${j.bears ? ", bearing" : ""}`,
              j.F.map((v) => v * s),
              j.M.map((v) => v * s),
              j.at,
            );
    for (const f of r.feet) if (f.part === name && !f.open) put(f.rests ? "the floor" : "a support", f.F, f.M, f.at);
    const mine = new Set(p.ids);
    for (const [n, f, own] of m.cases[r.k].loads)
      if (mine.has(n)) put(own === true ? "its own weight" : (own ?? "the load on it"), f.slice(0, 3), f.slice(3), m.nodes[n]);
    const forces = [...sum.values()].map((o) => ({ ...o, at: o.at.map((v) => v / o.n) })),
      left = forces.reduce((s, o) => add(s, o.F), [0, 0, 0]),
      turn = forces.reduce((s, o) => add(s, o.M), [0, 0, 0]);
    const inside = m.beams.flatMap((b, i) => (b.part === p ? [r.beams[i]] : [])),
      most = (k: "bend" | "shear" | "twist") => Math.max(0, ...inside.map((s) => Math.abs(s[k])));
    return {
      name,
      case: r.case,
      forces,
      left,
      turn,
      ...r.parts[name],
      inside:
        p.kind === "beam"
          ? {
              bend: most("bend"),
              shear: most("shear"),
              twist: most("twist"),
              pull: inside.reduce((b, s) => (Math.abs(s.pull) > Math.abs(b) ? s.pull : b), 0),
            }
          : null,
    };
  }
}

export class Study {
  readonly model: Model;
  readonly open: string[];
  readonly runs: Tried[];
  constructor(model: Model, open: string[], runs: Tried[]) {
    this.model = model;
    this.open = open;
    this.runs = runs;
  }
  /** Every check over every end of every guess: "holds", "fails" or "depends", and on what. */
  verdicts(): Verdict[] {
    const all = this.runs.map((r) => r.result.checks());
    return all[0].map((c, i) => {
      const more = c.kind in UPWARD || (c.kind === "frequency" && c.from === undefined),
        // Inside a band to keep clear of, the worst is what's nearest its middle
        ill = (g: Checked) =>
          g.ill !== undefined ? g.ill : c.from === undefined ? (more ? -g.value : g.value) : -Math.abs(g.value - (c.from + c.limit) / 2),
        got = this.runs.map((r, k) => ({ ...all[k][i], label: r.label, values: r.values })),
        ok = got.filter((g) => g.ok),
        bad = got.filter((g) => !g.ok),
        worst = got.reduce((b, g) => (ill(g) > ill(b) ? g : b)),
        best = got.reduce((b, g) => (ill(g) < ill(b) ? g : b));
      // It depends on a param if changing that one alone, from any run, changes the answer.
      const on = this.open.filter((n) =>
        got.some((g) => got.some((h) => g.ok !== h.ok && this.open.every((o) => (o === n) !== (g.values[o] === h.values[o])))),
      );
      return { ...c, verdict: !bad.length ? "holds" : !ok.length ? "fails" : "depends", worst, best, on };
    });
  }
}
