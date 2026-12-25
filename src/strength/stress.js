// The stress model as an object. Every `fem` command is a thin layer over this, and scripts can use it the same way:
//
//   import { stress } from "./src/strength/stress.js";
//   const bridge = await stress("designs/bridge");              // builds and measures the design, once
//   const base = bridge.solve();                                // quick, so solve as often as you like
//   const stiff = bridge.with({ post_joint: "rigid" }).solve(); // a new model: no file changes
//   base.moves("front_top"); stiff.moves("front_top");          // mm. Forces are in N, and moments in N mm.
//   base.part("floor_0", "Guard load");                         // everything that acts on one part, which adds up to zero
//   bridge.vary(["post_joint"]); await bridge.need(["post_joint"]);  // which guess matters, and how good must it be?
//   const thick = await bridge.resize({ rail_wall: 4 });        // the same, with one of the design's own sizes changed (in mm)
//   await bridge.need(["rail_wall"]);                           // how thick must it be?
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { amount, fromFiles, matches, openDesign, setSize } from "../design.ts";
import { prepare, survey } from "./model.js";
import { params, valueOf } from "./read.js";
import { fatigue } from "./fatigue.js";
import { run } from "./results.js";
import { looked } from "../catalog/shelf.js";
import { add, cross, length, sub } from "./measure.js";
import { testFile, touches } from "./isolate.ts";

/** The names of a folder's stress models. */
export const models = (folder) =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((f) => f.endsWith(".fem"))
        .map((f) => f.slice(0, -4))
    : [];

export async function stress(folder, name = models(folder)[0], { pose } = {}) {
  if (!name) throw Error(`${folder} has no stress model yet. Write one as NAME.fem: see gusset guide stress.`);
  const text = await worked(folder, readFileSync(join(folder, `${name}.fem`), "utf8"));
  return new Model(await survey(openDesign(folder), pose), text, {});
}
/** A model's text with every result that it takes from a calc sheet written out: with sizing.calc, sizing.mesh.along is 617.4 N. */
async function worked(folder, text) {
  const sheets = readdirSync(folder).flatMap((f) => (f.endsWith(".calc") ? [f.slice(0, -5)] : []));
  for (const sheet of sheets) {
    const use = new RegExp(String.raw`(?<![\w."])${sheet}((?:\.[A-Za-z_]\w*)+)(?=[^"]*(?:"[^"]*"[^"]*)*$)`, "gm");
    if (!use.test(text)) continue;
    if (/\bsolved\s*\(/.test(readFileSync(join(folder, `${sheet}.calc`), "utf8")))
      throw Error(
        `${sheet}.calc looks at a stress model with solved(), so a stress model can't take its loads from it. Compare in a sheet of its own.`,
      );
    const { calc } = await import("../hand/calc.ts"), // which reads stress models too
      { result } = await calc(folder, sheet);
    text = text.replace(use, (all, path) => {
      const got = result(path.slice(1));
      if (!got) throw Error(`${sheet}.calc has no amount called ${path.slice(1)}.`);
      return got;
    });
  }
  return text;
}

const HOLDS = {
  bolts: "No joint has a bolt. Put it in the assembly and say bolted, or add one here, as in: pinned, bolt 0.25 inch [1, 0, 0].",
  clamped: "No joint has a bolt with a thread and a grade. Put it in the assembly, and say bolted.",
  welds: "No joint has a weld. Put it in the weldment and say welded, or add one here, as in: rigid, weld 3 mm E70.",
  components: 'No joint has a component. Add one, as in: pinned, component "SKF 6004" [1, 0, 0].',
};
/** Checks where more is better: they give a factor. */
export const MORE = { strength: 1, breaking: 1, fatigue: 1, ...HOLDS };

export class Model {
  constructor(found, text, values) {
    this.found = found;
    this.text = looked(text, found.shelf ?? { joints: new Map() });
    this.values = values;
    this.params = params(this.text);
  }

  /** The same model with other values for some params: "low", "high", a number, or the text itself. */
  with(values) {
    for (const n of Object.keys(values))
      if (!this.params.has(n))
        throw Error(
          `There's no param called ${n}. Params: ${[...this.params.keys()].join(", ") || "none. Add one, as in: param post_joint = guess turns 3..30 kN m/rad"}.`,
        );
    return new Model(this.found, this.text, { ...this.values, ...values });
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
    const files = fromFiles({ ...this.found.design.files }, this.found.design.folder);
    for (const [n, v] of Object.entries(values)) {
      const s = this.size(n);
      if (!s)
        throw Error(
          `The design has no size called ${n}. Sizes: ${[...new Set(this.found.sizes.map((x) => (x.file === this.found.design.entry ? x.name : `${x.file.split(".")[0]}.${x.name}`)))].join(", ")}.`,
        );
      setSize(files, s.file, s.name, amount(files, s, v));
    }
    return new Model(await survey(files, this.found.pose), this.text, this.values);
  }
  /** What the design weighs, in N: all of it, ignored parts included, or the parts that match. */
  weight(part = "*") {
    let g = 0;
    for (const [n, b] of this.found.bodies) if (matches(part, n) && (part !== "*" || b.part.about.stands === undefined)) g += b.grams ?? 0;
    return (g / 1000) * 9.80665;
  }
  /** Points, beams, plates and joints, ready to solve. */
  get ready() {
    return (this.made ??= prepare(this.found, this.text, this.values));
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
      this.ready.cases.map((_, k) => run(this.ready, k)),
    ));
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
    return new Study(
      this,
      o,
      [...sets.values()].map((values) => ({ values, label: this.label(values), result: this.with(values).solve() })),
    );
  }
  /** A choice of params in words. */
  label(values) {
    const e = Object.entries(values),
      text = (n, v) => valueOf(this.params.get(n), v),
      short = (n, v) => (this.params.get(n).inline ? text(n, v) : `${n} ${text(n, v).replace(/^turns /, "")}`);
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
      value: valueOf(this.params.get(name), v),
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
    if (mine.length && mine.length < names.length) throw Error("Ask about params or sizes, not both at once.");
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
      const [low, high] = (ranges[n] ?? [p.low, p.high]).map((v) => valueOf(p, v));
      if (low === high) throw Error(`${n} is ${p.low}, with no range. Give one, as in: "${n}=LOW..HIGH"`);
      return { ...p, low, high };
    });
    const others = Object.fromEntries(this.open.filter((n) => !names.includes(n)).map((n) => [n, rest])),
      value = (share) =>
        names.map((n, i) => ({
          name: n,
          value: mine.length ? ends[i][0] + (ends[i][1] - ends[i][0]) * share : valueOf(spans[i], { share }),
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
  /** The most that two points move nearer or farther, or past each other: together, or only along one way. In mm. */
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
        const [a, b] = at.map(({ near, arm }) => add(r.moved[near].slice(0, 3), cross(r.moved[near].slice(3), arm))),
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
        return { ...c, text: c.text.replace(/^check\s+/, ""), value, ok: value < c.limit };
      }
      const text = c.text.replace(/^check\s+/, "");
      if (HOLDS[c.kind]) {
        const all = this.cases.flatMap((r) =>
          (r.joints ?? []).flatMap((j) =>
            j.holds.filter((h) => h.kind === c.kind).map((h) => ({ factor: h.factor, part: `${j.a} to ${j.b}`, case: r.case })),
          ),
        );
        if (!all.length && !this.cases.some((r) => r.tips)) throw Object.assign(Error(HOLDS[c.kind]), { line: c.line });
        const w = all.reduce((a, b) => (b.factor < a.factor ? b : a), { factor: all.length ? Infinity : 0 });
        return { ...c, text, value: w.factor, where: w, ok: w.factor >= c.limit };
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
        text: c.text.replace(/^check\s+/, ""),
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
      if (mine.has(n)) put(own ? "its own weight" : "the load on it", f.slice(0, 3), f.slice(3), m.nodes[n]);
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
  /** NAME.test, as text: one part's loads in every case, each from the end of the guesses that loads it hardest. With `was`, an earlier file, only its loads change. */
  isolate(name, was) {
    const p = this.model.ready.parts.get(name);
    if (!p)
      throw Error(
        `There's no idealized part called ${name}. Parts: ${[...this.model.ready.parts.keys()].join(", ")}. A part that's ignored has no loads: idealize it, as block if it's chunky.`,
      );
    const size = Math.cbrt(p.real.volume),
      hard = (r) =>
        r.parts[name].factor < Infinity
          ? 1 / r.parts[name].factor
          : touches(r, name).reduce((s, t) => s + length(t.F) + length(t.M) / size, 0),
      best = new Map();
    for (const { label, result } of this.runs)
      for (const r of result.cases) if (!r.tips && !(best.get(r.case)?.h >= hard(r))) best.set(r.case, { h: hard(r), r, label });
    if (!best.size) throw Error("It tips over in every case, so there's no load to hand over.");
    const limits = this.model.ready.spec.checks.filter((c) => c.kind === "strength"),
      mine = limits.filter((c) => matches(c.part ?? "*", name)),
      target = Math.max(0, ...(mine.length ? mine : limits).map((c) => c.limit)) || 2;
    return testFile(name, [...best.values()], { from: this.model.ready.spec.title, target, was });
  }
  constructor(model, open, runs) {
    this.model = model;
    this.open = open;
    this.runs = runs;
  }
  /** Every check over every end of every guess: "holds", "fails" or "depends", and on what. */
  verdicts() {
    const all = this.runs.map((r) => r.result.checks());
    return all[0].map((c, i) => {
      const more = c.kind in MORE,
        got = this.runs.map((r, k) => ({ ...all[k][i], label: r.label, values: r.values })),
        ok = got.filter((g) => g.ok),
        bad = got.filter((g) => !g.ok),
        worst = got.reduce((b, g) => ((more ? g.value < b.value : g.value > b.value) ? g : b)),
        best = got.reduce((b, g) => ((more ? g.value > b.value : g.value < b.value) ? g : b));
      // It depends on a param if changing that one alone, from any run, changes the answer.
      const on = this.open.filter((n) =>
        got.some((g) => got.some((h) => g.ok !== h.ok && this.open.every((o) => (o === n) !== (g.values[o] === h.values[o])))),
      );
      return { ...c, verdict: !bad.length ? "holds" : !ok.length ? "fails" : "depends", worst, best, on };
    });
  }
}
