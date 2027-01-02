// What a structural model's lines mean: parsed statements to the parts, places, forces and limits that model.ts works with. In N, mm and MPa.
import { Mistakes } from "../language/mistakes.ts";
import { filler } from "../handbook/fillers.ts";
import { fastener } from "../handbook/bolts.ts";
import type { Fastener } from "../assembly/bolts.ts";
import { path } from "../assembly/measures.ts";
import { numeric } from "../calc/guess.ts";
import { alike, combined, plain, show, type Dim, type Quantity } from "../language/units.ts";
import { ENERGY, LENGTH, STRESS, is, no, type Sums, type Value } from "../calc/sums.ts";
import type { Tree } from "../language/reader.ts";
import { parse, trees, type File, type How, type Push, type Statement } from "../language/parse.ts";
import type { Point } from "../language/shapes.ts";

/** Where something is: a side of a part, a named point that may be moved in its own directions, or a spot. */
export type Place = {
  text: string;
  side?: string;
  name?: string;
  by?: Point;
  at?: Point;
  /** The parts that a bare name may be a point of. */ own?: string[];
};
export const SIDES = ["top", "bottom", "left", "right", "front", "back", "middle"];
const PER_TURN: Dim = ENERGY; // a turn has no unit of its own
const mm = (q: Quantity) => q.n * 1000;

export const opened = (text: string): File => {
  const file = parse(text, true);
  if (file.kind !== "fem") no(1, 'Start with: fem "Name"');
  return file;
};
/** The poses that a model is solved in, from its line "poses lowest, raised" and its cases. The first is the one that's shown in full. */
export const standing = (file: File): string[] => {
  const own = file.statements.flatMap((s) => (s.is === "poses" ? s.names : [])),
    more = file.statements.flatMap((s) => ((s.is === "case" || (s.is === "check" && !s.through)) && s.when ? [s.when] : []));
  const bare = file.statements.some((s) => s.is === "case" && !s.when);
  return [...new Set([...(own.length ? own : bare || !more.length ? ["drawn"] : []), ...more])];
};

export type Support = {
  parts: string[];
  places?: Place[];
  holds: number[];
  slides: Point[];
  hinge?: Point;
  rests: boolean;
  grips: boolean;
  note: string;
  line: number;
};
const ACCELERATION: Dim = [1, 0, -2, 0];
export type Load = {
  parts: string[];
  place?: Place;
  within: number;
  note: string;
  line: number;
  force?: Point;
  moment?: Point;
  /** So many times its own weight, each way. */ weights?: Point;
};

/** What a part is to stand for. */
export type Idea = { parts: string[]; kind: string; pieces: number; size?: number; grain?: string; line: number };
export type Connect = {
  a: string[];
  b: string[];
  along: boolean;
  places: Place[] | null;
  note: string;
  line: number;
  /** How stiff it is against turning, in N mm/rad. */ turns: number;
  slides: Point[];
  /** Join only the pairs that really meet. */ meet: boolean;
  bears: boolean;
  push?: Point;
  pinned: boolean;
  hinge?: Point;
  joint?: string;
  pin?: string;
  bolted: boolean;
  welded: boolean;
  bolt?: Fastener & { way?: Point; text: string };
  component?: { name: string; way: Point };
  weld?: { text: string; leg: number; strength: number; category?: number };
  /** The one case that it's in. */ on?: number;
};
/** One end of a distance that a check asks about. */
type Between = { part: string; place: Place };
export type Check = {
  kind: string;
  text: string;
  line: number;
  why: string;
  when?: string;
  through?: string;
  /** What the measure is multiplied by. */ scale?: { n: number; dim: Dim };
  part?: string;
  limit: number;
  /** The low end of a band. */ from?: number;
  between?: Between[];
  /** Where those ends are on the parts. */ ends?: { part: string; at: Point }[];
  way?: Point;
  joint?: string;
  turns?: boolean;
  place?: Place;
  spots?: Point[];
};

/** A direction, of length 1. */
export const toward = (sums: Sums, t: Tree): Point => {
  const v = sums.point(t, plain(1).dim, "A direction"),
    l = Math.hypot(...v);
  return l ? v.map((x) => x / l + 0) : no(t.line, "A direction can't be nothing.");
};
/** One push of a load line, in N or in N mm: 200 lb down, 20 N m about z, or all three at once. */
export function pushed(sums: Sums, p: Push): { force?: Point; moment?: Point } {
  const v = sums.value(p.amount);
  if (p.toward) return { force: toward(sums, p.toward).map((d) => d * sums.force(v, p.line)) };
  if (p.about) {
    const q = is(v, "amount") ? v : no(p.line, "Give how much, as in: 20 N m about z");
    return alike(q.dim, ENERGY)
      ? { moment: toward(sums, p.about).map((d) => d * q.n * 1000) }
      : no(p.line, "A twist is a moment, as in: 20 N m about z, or 100 ft lb about x");
  }
  if (!Array.isArray(v) || v.length !== 3)
    return no(p.line, "Say which way, as in: 200 lb down, 50 N toward x, 20 N m about z, or all three at once: [0, 0, -500] N");
  return v.some((q) => is(q, "amount") && alike(q.dim, ENERGY))
    ? { moment: v.map((q) => (q as Quantity).n * 1000) }
    : { force: v.map((q) => ((q as Quantity).n === 0 ? 0 : sums.force(q, p.line))) };
}

/** A push that's written as a share of the part's own weight, such as 1.5 * weight left. It's worked out as an acceleration, which nothing else on a load line is. */
function ofWeight(sums: Sums, p: Push): { weights: Point } | undefined {
  if (sums.names.has("weight") || !p.toward) return;
  sums.names.set("weight", { ...plain(1), dim: ACCELERATION });
  try {
    const v = sums.value(p.amount);
    if (is(v, "amount") && alike(v.dim, ACCELERATION)) return { weights: toward(sums, p.toward).map((d) => d * v.n) };
  } finally {
    sums.names.delete("weight");
  }
}

/** Reads a model. `sums` has its values in it already: see Model. In a `pose`, it leaves out the cases and checks of others. `only` is the line of one check, along a travel. */
export function read(
  file: File,
  sums: Sums,
  { pose, only }: { pose?: string; only?: number } = {},
  inches = false,
  wrongs = new Mistakes(),
) {
  const spec = {
    title: file.title,
    materials: {} as Record<string, Record<string, number>>,
    ideas: [] as Idea[],
    ignore: [] as { parts: string[]; note: string; line: number }[],
    connects: [] as Connect[],
    supports: [] as Support[],
    cases: [] as { name: string; line: number; loads: Load[]; supports: Support[]; connects: Connect[] }[],
    checks: [] as Check[],
    allowance: { list: [] as { of: string[] | null; share: number; note: string; line: number; used?: boolean }[] } as {
      list: { of: string[] | null; share: number; note: string; line: number; used?: boolean }[];
      fatigue?: number;
      why?: string;
    },
    repeats: [] as { cases: string[]; cycles: number; line: number }[],
    gravity: true,
    lets: [] as { name: string; formula: string; value: string; note: string; line: number }[],
  };

  // ---------- Amounts ----------
  const number = (t: Tree) => sums.amount(t).n,
    named = (t: Tree) => path(t, number),
    size = (t: Tree) => mm(sums.length(t)),
    way = (t: Tree) => toward(sums, t),
    stress = (t: Tree) => {
      const q = sums.amount(t);
      return alike(q.dim, STRESS) ? q.n / 1e6 : no(t.line, "This should be a stress, as in 250 MPa or 36 ksi.");
    },
    parts = (group: Tree[]) => group.map((t) => (t.is === "text" ? `"${t.value}"` : named(t)));
  const place = (t: Tree, of?: string[]): Place => {
    const text = written(t);
    if (t.is === "name" && SIDES.includes(t.value)) return { text, side: t.value };
    if (t.is === "list") return { text, at: sums.point(t, LENGTH, "A place").map((v) => v * 1000) };
    if (t.is === "sum" && (t.sign === "+" || t.sign === "-")) {
      const from = place(t.a, of),
        by = sums.point(t.b, LENGTH, "How far it's moved").map((v) => (t.sign === "+" ? v : -v) * 1000);
      return from.at
        ? { text, at: from.at.map((v, k) => v + by[k]) }
        : { ...from, text, by: from.by ? from.by.map((v, k) => v + by[k]) : by };
    }
    if (t.is !== "name" && t.is !== "part" && t.is !== "pick") {
      const v = sums.point(t, LENGTH, "A place");
      return { text, at: v.map((x) => x * 1000) };
    }
    const own = sums.names.get(t.is === "name" ? t.value : "");
    if (own) return { text, at: sums.point(t, LENGTH, "A place").map((x) => x * 1000) };
    const name = named(t);
    return { text, name, ...(of && !name.includes(".") && { own: of }) };
  };

  // ---------- How things are joined and held ----------
  function connect({ a, b, along, at, how, why, line }: Extract<Statement, { is: "connect" }>): Connect {
    const c: Connect = {
      a: parts(a),
      b: parts(b),
      along,
      places: at?.map((t) => place(t, [...parts(a), ...parts(b)])) ?? null,
      note: why,
      line,
      turns: Infinity,
      slides: [],
      meet: false,
      bears: false,
      pinned: false,
      bolted: false,
      welded: false,
    };
    c.meet = [...c.a, ...c.b].some((n) => n.includes("*")) || (!b.length && !at); // join only the pairs that really meet
    if (!b.length) c.b = c.a; // a part's own pieces, to each other
    let ways = 0;
    for (const h of how) {
      const { word } = h;
      if (["rigid", "pinned", "hinge", "turns", "joint", "bolted", "welded", "bears"].includes(word)) ways++;
      if (word === "bears") {
        c.bears = true;
        c.push = h.along && way(h.along);
      } else if (word === "pinned" || word === "bolted") {
        c.turns = 0;
        c.pinned = true;
        c.bolted = word === "bolted";
      } else if (word === "hinge") {
        c.turns = 0;
        c.hinge = way(h.along!);
      } else if (word === "turns") {
        const q = sums.amount(h.value!);
        if (q.n !== Infinity && !alike(q.dim, PER_TURN))
          no(line, "How far it turns is a stiffness, as in: turns 5 kN m/rad, or 500 in lb/deg.");
        c.turns = q.n === Infinity ? q.n : q.n * 1000;
        if (!(c.turns > 0)) no(line, "A stiffness is more than zero. For none, use pinned.");
      } else if (word === "joint") c.joint = h.text;
      else if (word === "pin") c.pin = h.text;
      else if (word === "welded") c.welded = true;
      else if (word === "bolt") {
        const name = h.text!,
          f =
            fastener(name) ??
            no(
              line,
              `I don't know the bolt "${name}". Write "M8 8.8", "3/8-16 grade 5", "#10-24 grade 2", or a plain "0.5 in" for a smooth pin.`,
            );
        c.bolt = { ...f, way: h.along && way(h.along), ...(h.named?.strength && { strength: stress(h.named.strength) }), text: name };
      } else if (word === "component")
        c.component = { name: h.text!, way: way(h.along ?? no(line, `Say which way its middle runs: component "${h.text}" along x`)) };
      else if (word === "weld") c.weld = { text: written(h.value!), leg: size(h.value!), strength: filler(h.text ?? "E70", line) };
      else if (word === "category") {
        if (!c.weld) no(line, "A category goes with a weld, as in: rigid, weld 3 mm, category 71");
        c.weld!.category = number(h.value!);
      } else if (word === "slides") c.slides.push(way(h.along!));
      else if (word !== "rigid")
        no(
          line,
          `A connection can't be "${word}". It's joint NAME, bolted, welded, rigid, pinned, hinge about x, bears, or turns 5 kN m/rad.`,
        );
    }
    if (ways !== 1)
      no(
        line,
        "Say how it holds, once: joint and its name in the assembly, bolted, welded, rigid, pinned, hinge about its axis, bears (pushes but can't pull), or turns with a stiffness. If you aren't sure, make the stiffness a guess: let give = guess 2..20 kN m/rad",
      );
    if (c.bolt && !c.bolt.way && !c.joint) no(line, 'Say which way the bolt points, as in: pinned, bolt "M8 8.8" along x');
    if (c.pin && !c.joint) no(line, "pin goes with a joint of the assembly, as in: joint swing, pin axle");
    if (c.bears && c.slides.length) no(line, "bears already lets it slide and lift, so leave out slides.");
    return c;
  }
  function support({ group, at, how, why, line }: Extract<Statement, { is: "support" }>): Support {
    const own = parts(group),
      s: Support = {
        parts: own,
        places: at?.map((t) => place(t, own)),
        holds: [],
        slides: [],
        rests: false,
        grips: false,
        note: why,
        line,
      };
    let ways = 0;
    const words = how.map((h: How) => h.word);
    for (const h of how) {
      if (["fixed", "pinned", "hinge", "rests", "hold"].includes(h.word)) ways++;
      if (h.word === "fixed") s.holds = [0, 1, 2, 3, 4, 5];
      else if (h.word === "pinned") s.holds = [0, 1, 2];
      else if (h.word === "hinge") {
        s.holds = [0, 1, 2];
        s.hinge = way(h.along!);
      } else if (h.word === "rests") s.rests = true;
      else if (h.word === "grips") s.grips = true;
      else if (h.word === "slides") s.slides.push(way(h.along!));
      else if (h.word === "hold")
        s.holds = h.ways!.map((w) => {
          const k = "xyz".indexOf(w.at(-1)!);
          return k < 0 || w.replace("turn ", "").length > 1
            ? no(line, `hold takes x, y, z, turn x, turn y and turn z, not ${w}.`)
            : k + (w.startsWith("turn") ? 3 : 0);
        });
      else ways = -9;
    }
    if (ways !== 1 || (s.grips && !s.rests))
      no(
        line,
        "A support is fixed, pinned, hinge about x (turns only about that axis), rests (can lift), rests, grips (can lift but not slide), or hold with the ways that it can't move, as in hold x, z or hold turn x. Those that hold can also slide, as in pinned, slides along z.",
      );
    if (s.slides.length && words.includes("rests")) no(line, "rests already slides, unless it grips.");
    if (!s.places && s.holds.length !== 6) no(line, `Say where: support ${group.map(written).join(", ")} at ...: ${words.join(", ")}`);
    return s;
  }

  // ---------- Checks ----------
  /** The unit that a limit is in, in what the check is worked out in. */
  const limits = (s: Extract<Statement, { is: "check" }>, kind: string, scale?: Quantity) => {
    // In check hold(lid) / lever < 15 N the measure is judged against 15 N times the lever
    const back = (q: Quantity): Quantity => (scale ? { ...q, n: q.n / scale.n, dim: combined(q.dim, scale.dim, -1) } : q),
      said = sums.value(s.limit),
      v: Value = is(said, "amount") ? back(said) : is(said, "range") ? { ...said, from: back(said.from), to: back(said.to) } : said,
      q = is(v, "amount") ? (kind === "moves" ? (sums.long(v, s.line) ?? v) : v) : undefined;
    const want = (dim: Dim, per: number, like: string) =>
      q && (alike(q.dim, dim) || q.n === 0) ? q.n / per : no(s.line, `${kind}() is compared with ${like}.`);
    const factor = (like = "2") => want(plain(1).dim, 1, `a plain number, as in: check ${kind}() > ${like}`);
    return { v, q, want, factor };
  };
  const FACTORS = ["strength", "breaking", "bolts", "clamped", "welds", "components", "fatigue"],
    MEASURES = [...FACTORS, "moves", "hold", "support", "frequency", "weight"];
  function check(s: Extract<Statement, { is: "check" }>): Check {
    const { line, text } = s;
    let t = s.value,
      scale: Quantity | undefined;
    // A measure times or over something: that goes with the limit
    const measured = (o: Tree): boolean =>
      (o.is === "call" && o.of.is === "name" && MEASURES.includes(o.of.value)) || (o.is === "sum" && (measured(o.a) || measured(o.b)));
    while (t.is === "sum" && (t.sign === "*" || t.sign === "/") && measured(t)) {
      const first = measured(t.a);
      if (!first && t.sign === "/") break;
      const by = sums.amount(first ? t.b : t.a);
      if (!(by.n > 0)) no(line, "A measure can only be multiplied by, or divided by, something above nothing.");
      const one: Quantity = scale ?? plain(1);
      scale =
        t.sign === "*"
          ? { ...one, n: one.n * by.n, dim: combined(one.dim, by.dim, 1) }
          : { ...one, n: one.n / by.n, dim: combined(one.dim, by.dim, -1) };
      t = first ? t.a : t.b;
    }
    const kind = t.is === "call" && t.of.is === "name" ? t.of.value : t.is === "name" ? t.value : "";
    if (!MEASURES.includes(kind))
      no(
        line,
        `A structural model's check is on one of these, on the left: ${MEASURES.map((m) => `${m}()`).join(", ")}. It can be multiplied or divided by something, as in hold(lid) / lever. Any other sum goes in a calc sheet, with solved().`,
      );
    if (t.is !== "call") return no(line, `Give ${kind} its brackets: check ${text.replace(kind, `${kind}()`)}`);
    const { given, named: opt } = t,
      base = { kind, text, line, why: s.why, when: s.when, through: s.through, ...(scale && { scale: { n: scale.n, dim: scale.dim } }) },
      part = given.length ? given.map((g) => written(g)).join(", ") : undefined,
      { want, factor, v } = limits(s, kind, scale),
      need = (sign: string) => {
        if (s.sign !== sign)
          no(line, `${kind}() has to be ${sign === ">" ? "more" : "less"} than something: check ${kind}(${part ?? ""}) ${sign} ...`);
      };
    if (FACTORS.includes(kind)) {
      need(">");
      if (kind === "fatigue" && !file.statements.some((o) => o.is === "repeats"))
        no(line, 'First say how often the loads come back, as in: repeats "Full bump", "Droop": 200000 times');
      if (part && kind !== "strength" && kind !== "breaking") no(line, `${kind}() takes them all, so its brackets stay empty.`);
      return { ...base, part: given.length ? parts(given).join(", ") : undefined, limit: factor() };
    }
    if (kind === "moves") {
      need("<");
      const limit = want(LENGTH, 1e-3, "a length, as in: check moves(top) < 3 mm");
      const ends = given.map((g) =>
        g.is === "at"
          ? { part: named(g.a), place: place(g.place, [named(g.a)]) }
          : given.length === 2 && g.is === "part"
            ? { part: named(g.of), place: place(g) }
            : given.length === 2
              ? { part: named(g), place: { text: "middle", side: "middle" } }
              : undefined,
      );
      if (given.length > 2 && ends.some(Boolean))
        no(line, "moves() takes parts, or one place, or two places: moves(rail at P, bunk at top, along: z)");
      const both = ends.flatMap((e) => e ?? []);
      if (both.length && both.length === ends.length) return { ...base, between: both, way: opt.along && way(opt.along), limit };
      return { ...base, part: given.length ? parts(given).join(", ") : undefined, way: opt.along && way(opt.along), limit };
    }
    if (kind === "hold") {
      if (given.length !== 1) no(line, "Name the joint: check hold(lift) < 500 lb");
      const ends = is(v, "range") ? [v.from, v.to] : is(v, "amount") ? [v] : no(line, "hold() is compared with a force or a moment."),
        turns = ends.some((q) => alike(q.dim, ENERGY)),
        [a, b = a] = ends.map((q) => (turns ? q.n * 1000 : q.n && sums.force(q, line)));
      if (!is(v, "range")) need("<");
      return { ...base, joint: named(given[0]), turns, limit: b, ...(is(v, "range") && { from: a }) };
    }
    if (kind === "support") {
      need(">");
      const g = given[0] ?? no(line, "Say which: check support(sides at feet) > 0 N"),
        q = is(v, "amount") ? v : no(line, "support() is compared with a force.");
      return {
        ...base,
        part: g.is === "at" ? named(g.a) : named(g),
        place: g.is === "at" ? place(g.place, [named(g.a)]) : undefined,
        limit: q.n && sums.force(q, line),
      };
    }
    if (kind === "frequency") {
      const hz = (q: Quantity) =>
        alike(q.dim, [0, 0, -1, 0])
          ? q.n / (2 * Math.PI)
          : no(line, "frequency() is compared with Hz or rpm, as in: check frequency() > 5 Hz");
      if (s.sign === "outside" && is(v, "range")) return { ...base, from: hz(v.from), limit: hz(v.to) };
      need(">");
      return { ...base, limit: hz(v as Quantity) };
    }
    need("<");
    return { ...base, part: given.length ? parts(given).join(", ") : undefined, limit: sums.force(v, line) };
  }

  // ---------- Line by line ----------
  let now: (typeof spec.cases)[number] | undefined, // the case that indented lines belong to
    skip = false; // it's of another pose
  const cased = (inside: boolean) => (inside && now ? now : undefined);
  const line = (s: Statement) => {
    if (s.is === "let") {
      const v = sums.names.get(s.name) ?? sums.value(s.value);
      if (is(v, "range")) no(s.line, `Is ${s.name} a guess? Then say so, and both ends are tried: let ${s.name} = guess ... "Why"`);
      sums.names.set(s.name, v);
      if (!s.guess && !numeric(s.value))
        spec.lets.push({ name: s.name, formula: written(s.value), value: worth(v, s.as, inches), note: s.why, line: s.line });
    } else if (s.is === "about") {
      const own: Record<string, number> = {},
        known = ["modulus", "modulus_across", "shear_modulus", "nu", "yield", "yield_across", "shear", "ultimate", "endurance", "cycles"];
      for (const [k, t] of Object.entries(s.named)) {
        if (!known.includes(k)) no(s.line, `I don't know "${k}". These can go here: ${known.join(", ")}.`);
        own[k] = k === "nu" || k === "cycles" ? number(t) : stress(t);
      }
      spec.materials[s.text] = own;
    } else if (s.is === "idealize") {
      const can = { beam: ["pieces"], plate: ["size", "grain"], block: [] }[s.as] as string[];
      for (const k of Object.keys(s.named))
        if (!can.includes(k)) no(s.line, `A ${s.as} has no "${k}:".${can.length ? ` It can have ${can.join(" and ")}.` : ""}`);
      const { grain } = s.named;
      if (grain && !(grain.is === "name" && /^[xyz]$/.test(grain.value)))
        no(s.line, "Give the grain as x, y or z, in the part's own axes.");
      spec.ideas.push({
        parts: parts(s.group),
        kind: s.as,
        pieces: s.named.pieces ? number(s.named.pieces) : 12,
        size: s.named.size && size(s.named.size),
        grain: grain?.is === "name" ? grain.value : undefined,
        line: s.line,
      });
    } else if (s.is === "ignore") spec.ignore.push({ parts: parts(s.group), note: s.why, line: s.line });
    else if (s.is === "case") {
      now = { name: s.name, line: s.line, loads: [], supports: [], connects: [] };
      // Somewhere along a travel, or where someone put it by hand, only what holds in any pose is there
      skip = s.when ? s.when !== pose : pose !== undefined && !general(file).includes(pose);
      if (!skip) spec.cases.push(now);
    } else if (s.is === "connect") (cased(s.inside) ?? spec).connects.push(connect(s));
    else if (s.is === "support") (cased(s.inside) ?? spec).supports.push(support(s));
    else if (s.is === "load") {
      if (!now) return no(s.line, 'Put loads under a case, indented, as in: case "Sitting"');
      const own = parts(s.group),
        l = { parts: own, within: s.within ? size(s.within) : 0, note: s.why, line: s.line };
      for (const at of s.at ?? [undefined])
        for (const p of s.pushes) {
          const f = ofWeight(sums, p) ?? pushed(sums, p);
          if ("weights" in f && at) no(s.line, "A part's own weight acts all through it, so leave out where: load frame: 2 * weight down");
          if ("moment" in f && f.moment && !at) no(s.line, "Say where the moment acts, with at.");
          now.loads.push({ ...l, place: at && place(at, own), ...f });
        }
    } else if (s.is === "allowance") {
      const v = number(s.share);
      if (!(v > 0 && v <= 1)) no(s.line, "An allowance is the share of strength that's left, from 0 to 1.");
      if (s.fatigue) {
        if (!s.why) no(s.line, 'Say why, as in: allowance fatigue 0.5 "sawn tube, one 6 mm hole"');
        spec.allowance.fatigue = v;
        spec.allowance.why = s.why;
      } else spec.allowance.list.push({ of: s.group ? parts(s.group) : null, share: v, note: s.why || `${v}`, line: s.line });
    } else if (s.is === "repeats") {
      const v = number(s.times);
      if (!(v >= 1000)) no(s.line, "Fatigue is for loads that come back a thousand times or more. For fewer, check strength().");
      spec.repeats.push({ cases: s.cases, cycles: v, line: s.line });
    } else if (s.is === "gravity") spec.gravity = false;
    else if (s.is === "check" && (only ? s.line === only : !s.through && (!s.when || !pose || s.when === pose))) spec.checks.push(check(s));
  };
  wrongs.read(file);
  for (const s of file.statements) wrongs.line(s, () => line(s));
  if (wrongs.count) return spec; // whoever asked says them all, with any that it finds itself
  if (!spec.title) no(1, 'Start with: fem "Name"');
  if (!file.statements.some((s) => s.is === "case"))
    no(1, 'Add at least one case, as in: case "Sitting", and under it, indented: load seat: 225 lb down');
  if (!spec.cases.length) spec.cases.push({ name: "by its own weight", line: 1, loads: [], supports: [], connects: [] });
  const used = new Set([...trees(file.statements)].flatMap((t) => (t.is === "name" ? [t.value] : [])));
  for (const s of file.statements) if (s.is === "let" && !used.has(s.name)) no(s.line, `Nothing uses ${s.name}.`);
  return spec;
}
export type Spec = ReturnType<typeof read>;
/** The poses that cases without one of their own are solved in. */
export const general = (file: File) => {
  const own = file.statements.flatMap((s) => (s.is === "poses" ? s.names : []));
  return own.length ? own : ["drawn"];
};

/** A value in words. */
const worth = (v: Value, as?: string, inches = false): string =>
  Array.isArray(v)
    ? `[${v.map((q) => worth(q, as, inches)).join(", ")}]`
    : typeof v === "string"
      ? v
      : is(v, "amount")
        ? v.n === Infinity
          ? "rigid"
          : show(v, as, inches)
        : "";
/** A tree as it's written. */
export function written(t: Tree): string {
  switch (t.is) {
    case "number":
      return `${+t.value.toPrecision(8)}${t.unit ? ` ${t.unit}` : ""}`;
    case "text":
      return `"${t.value}"`;
    case "name":
      return t.value;
    case "list":
      return `[${t.items.map(written).join(", ")}]`;
    case "range":
      return `${written(t.from)}..${written(t.to)}`;
    case "sum": {
      // Brackets, where leaving them out would change it
      const rank = (s: string) => ("+-&".includes(s) ? 1 : "*/".includes(s) ? 2 : 3),
        side = (o: Tree, right: boolean) =>
          o.is === "sum" && (rank(o.sign) < rank(t.sign) || (right && "-/".includes(t.sign) && rank(o.sign) === rank(t.sign)))
            ? `(${written(o)})`
            : written(o);
      return `${side(t.a, false)}${t.sign === "^" ? "^" : ` ${t.sign} `}${side(t.b, true)}`;
    }
    case "minus":
      return `-${written(t.a)}`;
    case "call":
      return `${written(t.of)}(${[...t.given.map(written), ...Object.entries(t.named).map(([k, v]) => `${k}: ${written(v)}`)].join(", ")})`;
    case "pick":
      return `${written(t.of)}[${written(t.which)}]`;
    case "part":
      return `${written(t.of)}.${t.name}`;
    case "at":
      return `${written(t.a)} at ${written(t.place)}`;
    case "except":
      return [t.a, t.b].map((l) => l.map(written).join(", ")).join(" except ");
    case "on":
      return `${written(t.a)} on ${written(t.place)}`;
    case "turned":
      return written(t.a);
  }
}
