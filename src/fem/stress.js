// The stress model as an object. Every `fem` command is a thin layer over this, and scripts can use it the same way:
//
//   import { stress } from "./src/fem/stress.js";
//   const bridge = await stress("designs/bridge");              // builds and measures the design, once
//   const base = bridge.solve();                                // quick, so solve as often as you like
//   const stiff = bridge.with({ post_joint: "rigid" }).solve(); // a new model: no file changes
//   base.moves("front_top"); stiff.moves("front_top");          // mm. Forces are in N, and moments in N mm.
//   base.part("floor_0", "Guard load");                         // everything that acts on one part, which adds up to zero
//   bridge.vary(["post_joint"]); await bridge.need(["post_joint"]);  // which guess matters, and how good must it be?
//   const thick = await bridge.resize({ rail_wall: 4 });        // the same, with one of the design's own sizes changed (in mm)
//   await bridge.need(["rail_wall"]);                           // how thick must it be?
import { matches } from "../language/names.ts";
import { named, text } from "../files.ts";
import { amount, fromFiles, openDesign, readPose, setSize, travel } from "../design.ts";
import { prepare, survey } from "./model.js";
import { opened, standing } from "./read.ts";
import { params, said, valueOf } from "../calc/guess.ts";
import { Sums } from "../calc/sums.ts";
import { table } from "../calc/table.ts";
import { handbook } from "../calc/rules.ts";
import { plain, unit } from "../language/units.ts";
import { Fault, within } from "../language/words.ts";
import { fatigue } from "./fatigue.js";
import { run } from "./results.js";
import { add, cross, length, sub } from "./measure.js";

/** The names of a folder's stress models. */
export const models = (folder) => named(folder, ".fem");

export async function stress(folder, name = models(folder)[0], { pose, only } = {}) {
  if (!name) throw Error(`${folder} has no stress model yet. Write one as NAME.fem: see gusset guide stress.`);
  return within(`${name}.fem`, async () => {
    const file = opened(text(folder, `${name}.fem`)),
      design = openDesign(folder),
      said = pose ?? standing(file)[0];
    return new Model(
      await survey(design, typeof said === "string" ? readPose(design, said) : said),
      {
        file,
        name,
        pose: standing(file).includes(said) ? said : undefined,
        only,
        sheets: await sheetsOf(folder, name),
      },
      {},
    );
  });
}
/** What an assembly or a weldment uses, by name. A sheet of the same name comes second. */
const uses = (text) => Array.from(text.matchAll(/^\s*use\s+(\w+)/gm), ([, n]) => n);
/** The sheets that a stress model reads, and their guesses that matter to it. */
export async function sheetsOf(folder, name) {
  const { sheets } = await import("../calc/calc.ts"), // which reads stress models too
    design = openDesign(folder);
  return sheets(folder, opened(text(folder, `${name}.fem`)), undefined, [], true, [...uses(design.files[design.entry])]);
}
/** The poses that a stress model says it's to be judged in. */
export const poses = (folder, name) => standing(opened(text(folder, `${name}.fem`)));
const ALONG = 8; // steps through a joint's travel
/** Everywhere that a model is to be solved: in each of its poses, and at steps along the travel that a check asks about. `only` is the line of that check. */
export async function scenes(folder, name) {
  const file = opened(text(folder, `${name}.fem`)),
    design = openDesign(folder),
    out = standing(file).map((pose) => ({ pose }));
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
      throw e instanceof Fault ? e : new Fault(s.line, e.message);
    }
  }
  return out;
}

const HOLDS = {
  bolts: 'No joint has a bolt. Put it in the assembly and say bolted, or add one here, as in: pinned, bolt "0.25 in" along x.',
  clamped: "No joint has a bolt with a thread and a grade. Put it in the assembly, and say bolted.",
  welds: 'No joint has a weld. Put it in the weldment and say welded, or add one here, as in: rigid, weld 3 mm "E70".',
  components: 'No joint has a component. Add one, as in: pinned, component "SKF 6004" along x.',
};
/** Checks where more is better: they give a factor. */
export const MORE = { strength: 1, breaking: 1, fatigue: 1, ...HOLDS };
const UPWARD = { ...MORE, support: 1 }; // more is better in these too, though they give no factor

/** A model from its text alone, on a design that's been measured. It reads no sheets. */
export const modelOf = (found, text) => new Model(found, { file: opened(text), sheets: { guesses: [], at: () => new Map() } }, {});

export class Model {
  /** `source` is the model's file, parsed, and the sheets that it reads. */
  constructor(found, source, values) {
    this.found = found;
    this.source = source;
    this.values = values;
    this.runs = []; // the cases that are solved so far
    const own = params(source.file, () => this.start()),
      clash = (g) => own.has(g.name);
    this.params = new Map([...own, ...source.sheets.guesses.filter((g) => !clash(g)).map((g) => [g.name, g])]);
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
      const s =
        t.is === "name" &&
        (found.sizes.find((s) => s.name === t.value && s.file === design.entry) ?? found.lets.find((s) => s.name === t.value));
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
  with(values) {
    for (const n of Object.keys(values))
      if (!this.params.has(n))
        throw Error(
          `There's no value called ${n}. Values: ${[...this.params.keys()].join(", ") || "none. Add one, as in: let give = guess 3..30 kN m/rad"}.`,
        );
    return new Model(this.found, this.source, { ...this.values, ...values });
  }
  /** One of the design's own sizes, by name, or as FILE.NAME if several files have it. The main file's come first. */
  size(name) {
    const [own, file] = name.split(".").reverse(),
      all = this.found.sizes.filter((s) => s.name === own && (!file || s.file.split(".")[0] === file)),
      main = all.filter((s) => s.file === this.found.design.entry),
      pick = file || !main.length ? all : main;
    if (pick.length > 1)
      throw Error(`Several files have a size called ${own}: ${pick.map((s) => `${s.file.split(".")[0]}.${own}`).join(", ")}. Say which.`);
    return pick[0];
  }
  /** The same model of the design with some of its own sizes changed, as numbers in mm or degrees, or as typed: "3 in". It's built again, which takes a moment. Changes no files. */
  async resize(values) {
    const files = fromFiles({ ...this.found.design.files }, this.found.design.folder, this.found.design.entry);
    for (const [n, v] of Object.entries(values)) {
      const s = this.size(n);
      if (!s)
        throw Error(
          `The design has no size called ${n}. Sizes: ${[...new Set(this.found.sizes.map((x) => (x.file === this.found.design.entry ? x.name : `${x.file.split(".")[0]}.${x.name}`)))].join(", ")}.`,
        );
      setSize(files, s.file, s.name, amount(files, s, v));
    }
    return new Model(await survey(files, this.found.pose), this.source, this.values);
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
  case(k) {
    return (this.runs[k] ??= run(this.ready, k));
  }

  /** Solves with every open range at each end. With more than three, all low, all high, and each one alone against the rest. */
  study() {
    const o = this.open,
      sets = new Map(),
      put = (v) => sets.set(o.map((n) => v[n]).join(), v),
      all = (e) => Object.fromEntries(o.map((n) => [n, e]));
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
  say(n, v) {
    const p = this.params.get(n);
    return said(p, valueOf(p, v));
  }
  /** A choice of params in words. */
  label(values) {
    const e = Object.entries(values),
      short = (n, v) => `${n} ${this.say(n, v)}`;
    if (e.length > 2 && new Set(e.map(([, v]) => v)).size === 1 && ["low", "high"].includes(e[0][1])) return `all ${e[0][1]}`;
    return e.map(([n, v]) => short(n, v)).join(", ");
  }

  /** What each check comes to when one param goes to its other end, alone. Shows which guesses matter. */
  vary(names = this.open) {
    const base = (e) => this.with(Object.fromEntries(this.open.map((n) => [n, e]))),
      low = base("low"),
      high = base("high"),
      checks = this.ready.spec.checks;
    return {
      checks,
      low: low.solve().checks(),
      high: high.solve().checks(),
      rows: names.map((n) => ({
        name: n,
        up: low
          .with({ [n]: "high" })
          .solve()
          .checks(),
        down: high
          .with({ [n]: "low" })
          .solve()
          .checks(),
      })),
    };
  }
  /** Each value of one param in turn, with every other range at `rest`. */
  sweep(name, values, rest = "high") {
    const m = this.with(Object.fromEntries(this.open.filter((n) => n !== name).map((n) => [n, rest])));
    return values.map((v) => ({
      value: this.say(name, v),
      checks: m
        .with({ [name]: v })
        .solve()
        .checks(),
    }));
  }

  /**
   * How far these params, or these sizes of the design, must go together before each check holds. Other guesses stay at
   * `rest`, or for sizes, at whichever end is worst. `ranges` gives other ends than their own, as { wall: [2, 6] } for a size in mm (or ["2 in", "6 in"]),
   * or { load: ["300 lb", "900 lb"] } for a param.
   */
  async need(names = this.open, rest = "low", ranges = {}) {
    const mine = names.filter((n) => !this.params.has(n)),
      kept = new Map();
    if (mine.length && mine.length < names.length) throw Error("Ask about the model's values or the design's sizes, not both at once.");
    const ends = mine.map((n) => {
      const s = this.size(n),
        r = ranges[n]?.map((v) => amount(this.found.design, s, v)) ?? s?.within ?? [],
        per = s?.kind === "length" && this.inch ? 25.4 : 1;
      if (s && (r[0] ?? null) === null)
        throw Error(
          `${n} has no range. Give one, as in: ${n}=${+(s.value / 2 / per).toPrecision(2)}..${+((s.value * 2) / per).toPrecision(2)}`,
        );
      return r;
    });
    // A param with no range of its own has nothing to try, so it needs one here.
    const spans = names.map((n) => {
      const p = this.params.get(n);
      if (!p) return;
      const [from, to] = (ranges[n] ?? ["low", "high"]).map((v) => valueOf(p, v));
      if (from.n === to.n) throw Error(`${n} is ${p.text}, with no range. Give one, as in: "${n}=LOW..HIGH"`);
      return { ...p, from, to };
    });
    const others = Object.fromEntries(this.open.filter((n) => !names.includes(n)).map((n) => [n, rest])),
      value = (share) =>
        names.map((n, i) => ({
          name: n,
          value: mine.length ? ends[i][0] + (ends[i][1] - ends[i][0]) * share : said(spans[i], valueOf(spans[i], { share })),
        }));
    const at = async (share) => {
      if (!kept.has(share))
        kept.set(
          share,
          mine.length
            ? (await this.resize(Object.fromEntries(value(share).map((v) => [v.name, v.value]))))
                .study()
                .verdicts()
                .map((v) => ({ ...v.worst, ok: v.verdict === "holds" }))
            : this.with({ ...others, ...Object.fromEntries(value(share).map((v) => [v.name, v.value])) })
                .solve()
                .checks(),
        );
      return kept.get(share);
    };
    const a = await at(0),
      b = await at(1),
      out = [];
    for (let i = 0; i < a.length; i++) {
      const c = { check: a[i], low: a[i], high: b[i] };
      if (a[i].ok === b[i].ok) {
        out.push({ ...c, always: a[i].ok });
        continue;
      }
      let lo = 0,
        hi = 1;
      for (let n = 0; n < 9; n++) {
        const mid = (lo + hi) / 2;
        if ((await at(mid))[i].ok === a[i].ok) lo = mid;
        else hi = mid;
      }
      const share = b[i].ok ? hi : lo;
      out.push({ ...c, up: b[i].ok, value: value(share), got: (await at(share))[i] });
    }
    return out;
  }
}

export class Result {
  constructor(model, cases) {
    this.model = model;
    this.cases = cases;
  }
  /** A solved case, by its name or number (from 1). */
  case(name) {
    const c =
      typeof name === "number"
        ? this.cases[name - 1]
        : name === undefined
          ? this.cases[0]
          : this.cases.find((r) => r.case.toLowerCase().includes(String(name).toLowerCase()));
    if (!c) throw Error(`There's no case "${name}". Cases: ${this.cases.map((r) => r.case).join(", ")}.`);
    return c;
  }
  /** The most that the parts matching `part` move, in mm, over every case or one. */
  moves(part = "*", name) {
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
  apart(ends, way) {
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
  breaking(part = "*", line) {
    let w = { factor: Infinity };
    for (const r of this.cases) {
      if (r.tips) return { factor: 0, part: "all of it", case: r.case };
      for (const [n, p] of Object.entries(r.parts)) {
        if (!matches(part, n) || !Number.isFinite(p.factor)) continue;
        const { ultimate, strength, name } = r.m.parts.get(n).material;
        if (!ultimate)
          throw Object.assign(Error(`I need the breaking strength of "${name}", as in: material "${name}" (ultimate: 572 MPa)`), { line });
        const factor = Math.min(p.breaks ?? Infinity, (p.yields * ultimate) / strength);
        if (factor < w.factor) w = { factor, part: n, case: r.case };
      }
    }
    return w;
  }
  /** The lowest factor of the parts matching `part`: { factor, part, case, stress }. */
  factor(part = "*") {
    let w = { factor: Infinity };
    for (const r of this.cases) {
      if (r.tips) return { factor: 0, part: "all of it", case: r.case, tips: true };
      for (const [n, p] of Object.entries(r.parts))
        if (matches(part, n) && p.factor < w.factor) w = { factor: p.factor, part: n, case: r.case, stress: p.stress, why: p.why };
    }
    return w;
  }
  /** How each beam and weld lasts under the model's `repeats` lines, worst first. See fatigue.mjs. */
  fatigue() {
    return (this.lasts ??= fatigue(this));
  }
  /** Every check, judged: { text, ok, value, limit, kind }. */
  checks() {
    return this.model.ready.spec.checks.map((c) => {
      if (c.kind === "weight") {
        const value = this.model.weight(c.part);
        if (!value) throw Object.assign(Error(`No part is called ${c.part}.`), { line: c.line });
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
          throw Object.assign(Error(pins.length ? `No bolt or pin here can be judged. ${pins.join(". ")}` : HOLDS[c.kind]), {
            line: c.line,
          });
        const w = all.reduce((a, b) => (b.factor < a.factor ? b : a), { factor: all.length ? Infinity : 0 });
        return { ...c, text, value: w.factor, where: w, ok: w.factor >= c.limit };
      }
      if (c.kind === "hold") {
        // The most that a joint would need to be held by
        const all = this.cases.flatMap((r) => (r.held ?? []).filter((h) => h.name === c.joint).map((h) => ({ ...h, case: r.case })));
        if (!all.length)
          throw Object.assign(
            Error(`No connect line has a joint called ${c.joint} that something has to move. Say: connect A to B: joint ${c.joint}`),
            { line: c.line },
          );
        const w = all.reduce((a, b) => (b.by > a.by ? b : a));
        if (w.by && w.slides === c.turns)
          throw Object.assign(
            Error(
              `${c.joint} ${w.slides ? "slides, so it's held by a force: check hold(...) < 500 lb" : "turns, so it's held by a moment: check hold(...) < 20 ft lb"}`,
            ),
            { line: c.line },
          );
        if (c.from !== undefined) {
          // Between two ends, its way counts: what would push the joint toward more is above nothing
          const deep = (h) => Math.max(c.from - h.signed, h.signed - c.limit),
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
        if (!all.length) throw Object.assign(Error(`Nothing supports ${c.part}, so there's no push to check.`), { line: c.line });
        const w = all.reduce((a, b) => (b.up < a.up ? b : a));
        return { ...c, text, value: w.up, where: w, ok: w.up > c.limit };
      }
      if (c.kind === "frequency") {
        // The lowest one there is, or the one that's deepest inside the band to keep clear of
        const all = this.cases.flatMap((r) => (r.swings ?? [{ hz: 0 }]).map((s) => ({ ...s, case: r.case }))),
          bad = c.from === undefined ? [] : all.filter((s) => s.hz > c.from && s.hz < c.limit),
          middle = (c.from + c.limit) / 2,
          near = (a, b) => (Math.abs(b.hz - middle) < Math.abs(a.hz - middle) ? b : a),
          w = c.from === undefined ? all.reduce((a, b) => (b.hz < a.hz ? b : a)) : (bad.length ? bad : all).reduce(near);
        return { ...c, text, value: w.hz, where: w, ok: c.from === undefined ? w.hz > c.limit : !bad.length };
      }
      if (c.kind === "fatigue") {
        const w = this.fatigue()[0] ?? { factor: this.cases.some((r) => r.tips) ? 0 : Infinity };
        return { ...c, text, value: w.factor, where: { ...w, part: w.name }, ok: w.factor >= c.limit };
      }
      const part = c.part ?? "*";
      if (c.kind === "breaking") {
        const w = this.breaking(part, c.line);
        return { ...c, text, value: w.factor, where: w, ok: w.factor >= c.limit };
      }
      if (c.part && ![...this.model.ready.parts.keys()].some((n) => matches(c.part, n)))
        throw Object.assign(Error(`There's no idealized part called ${c.part}.`), { line: c.line });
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
  part(name, which) {
    const r = this.case(which),
      { m } = r;
    if (r.tips) throw Error(`In "${r.case}" it tips over: ${r.tips}.`);
    const p = m.parts.get(name);
    if (!p) throw Error(`There's no idealized part called ${name}. Parts: ${[...m.parts.keys()].join(", ")}.`);
    const sum = new Map(),
      put = (from, F, M, at) => {
        const o = sum.get(from) ?? { from, F: [0, 0, 0], M: [0, 0, 0], at: [0, 0, 0], n: 0 };
        o.F = add(o.F, F);
        o.M = add(o.M, add(M, cross(sub(at, p.real.center), F)));
        o.at = add(o.at, at);
        o.n++;
        sum.set(from, o);
      };
    for (const j of r.joints)
      if (!j.open)
        for (const [a, b, s] of [
          [j.a, j.b, 1],
          [j.b, j.a, -1],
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
    const inside = m.beams
        .map((b, i) => [b, r.beams[i]])
        .filter(([b]) => b.part === p)
        .map(([, s]) => s),
      most = (k) => Math.max(0, ...inside.map((s) => Math.abs(s[k])));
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
  /** Checks side by side with another result's. */
  compare(other) {
    const b = other.checks();
    return this.checks().map((c, i) => ({ text: c.text, before: c.value, after: b[i].value, ok: [c.ok, b[i].ok] }));
  }
}

export class Study {
  constructor(model, open, runs) {
    this.model = model;
    this.open = open;
    this.runs = runs;
  }
  /** Every check over every end of every guess: "holds", "fails" or "depends", and on what. */
  verdicts() {
    const all = this.runs.map((r) => r.result.checks());
    return all[0].map((c, i) => {
      const more = c.kind in UPWARD || (c.kind === "frequency" && c.from === undefined),
        // Inside a band to keep clear of, the worst is what's nearest its middle
        ill = (g) =>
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
