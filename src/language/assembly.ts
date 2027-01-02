// An assembly file to a list of parts, and what holds each one. Nothing is placed here: see src/assembly.
import { drawn } from "./units.ts";
import { only } from "./names.ts";
import { Fault } from "./words.ts";
import { Mistakes } from "./mistakes.ts";
import { like, parse, type File, type Statement, type Tree } from "./parse.ts";
import { Scope, frame, is, kindOf, out, type Frame } from "./evaluate.ts";
import { named, type Size } from "./part.ts";
import { add, times, type Point } from "./shapes.ts";

/** A frame of a part, such as arms[0].foot, and how far it's moved from there, in its own axes. No part means the world. */
export type Ref = {
  /** May name several: sides, or beams[0..3]. */ part: string;
  frame: string;
  /** Only this one of the frame's places. */ which?: number;
  moved: Frame;
};
export type Use = {
  name: string;
  file: string;
  copies: number;
  mirror?: Point;
  given: Record<string, number>;
  /** The reason for a size that's set straight from one of this file's own. */ whys: Record<string, string>;
  line: number;
};
/** `put` holds a part still. A joint lets it turn or slide by `at`, which a pose can change. */
export type Link = {
  name?: string;
  line: number;
  does: "holds" | "turns" | "slides" | "any";
  /** Several, if it's a row of points. */ base: Ref[];
  moving: Ref;
  facing: boolean;
  at: number;
  limit?: [number, number];
  free: boolean;
  closes: boolean;
};
/** A fastener at a named point, or at each hole of a row. What it goes through is measured from the parts. */
export type BoltAt = {
  name: string;
  size: string;
  at: Ref[];
  /** Its torque in N mm, if it isn't the usual one. */ tight?: number;
  why: string;
  line: number;
};
/** Parts that share room on purpose, such as a rod that's screwed or glued into another. */
export type Overlap = { a: string; b: string; why: string; line: number; moving?: boolean };
/** What pushes two places apart: N/mm, mm and N s/mm. `push` is a gas strut's, in N, when it's fully out. */
export type Spring = { rate: number; free: number; shortest: number; damper: number; push: number };
export type SpringAt = Spring & { name: string; a: Ref; b: Ref; why: string; line: number };
export type Buy = { count: number; what: string; why: string };
export type Assembly = {
  kind: "assembly";
  title: string;
  sizes: Size[];
  /** What its lets come to, as in a part. */ lets: Size[];
  uses: Use[];
  links: Link[];
  /** A name may stand for several places. */ frames: Record<string, Ref[]>;
  poses: Record<string, Record<string, number>>;
  /** What has to be bought and has no shape here, such as bolts. */ buys: Buy[];
  bolts: BoltAt[];
  overlaps: Overlap[];
  springs: SpringAt[];
};

/** Whether a value is a length or an angle, by the units and the sizes in it. */
const kindIn = (t: Tree, sizes: Size[]): string | undefined =>
  t.is === "number"
    ? t.unit && drawn(t.unit)[0]
    : t.is === "name"
      ? sizes.find((s) => s.name === t.value)?.kind
      : t.is === "minus"
        ? kindIn(t.a, sizes)
        : t.is === "sum"
          ? (kindIn(t.a, sizes) ?? kindIn(t.b, sizes))
          : undefined;

const JOINTS: Record<string, "turns" | "slides" | "any"> = { revolute: "turns", prismatic: "slides", ball: "any" };
const LIKE = "joint swing = revolute(post.seat, arm.bore, 0..90 deg, at: 30 deg)";

export function readAssembly(
  file: File | string,
  given: Record<string, number> = {},
  whys: Record<string, string> = {},
  wrongs?: Mistakes,
): Assembly {
  if (typeof file === "string") file = parse(file, true);
  const found = wrongs ?? new Mistakes();
  found.read(file);
  const scope = new Scope(file.units),
    a: Assembly = {
      kind: "assembly",
      title: file.title,
      sizes: [],
      lets: [],
      uses: [],
      links: [],
      frames: {},
      poses: {},
      buys: [],
      bolts: [],
      overlaps: [],
      springs: [],
    },
    { mm } = scope;
  const wrong = (t: Tree, why: string): never => {
    throw new Fault(t.line, why);
  };
  const ref = (t: Tree): Ref => {
    if (t.is === "sum" && t.sign === "+") {
      const r = ref(t.a);
      return { ...r, moved: { ...r.moved, at: add(r.moved.at, out(r.moved, times(scope.point(t.b), mm))) } };
    }
    if (t.is === "turned") {
      const r = ref(t.a),
        f = frame([0, 0, 0], t.along && scope.point(t.along), t.by && scope.number(t.by));
      return { ...r, moved: { is: "frame", at: r.moved.at, z: out(r.moved, f.z), x: out(r.moved, f.x) } };
    }
    if (t.is === "list") return { part: "", frame: "", moved: frame(times(scope.point(t), mm)) };
    if (t.is === "name" && t.value in a.frames) {
      const all = a.frames[t.value];
      return all.length === 1 ? all[0] : wrong(t, `${t.value} has ${all.length} places. Say which: ${t.value}[0].`);
    }
    if (t.is === "pick" && t.of.is === "name" && t.of.value in a.frames)
      return (
        a.frames[t.of.value][scope.number(t.which)] ??
        wrong(t, `${t.of.value} has ${a.frames[t.of.value].length} places. The first is [0].`)
      );
    if (t.is === "pick" && t.of.is === "part") return { ...ref(t.of), which: scope.number(t.which) };
    if (t.is !== "part") throw new Fault(t.line, `Expected a part's frame here, such as post.seat, or a point.`);
    const path = (p: Tree): string =>
        p.is === "name"
          ? p.value
          : p.is === "part"
            ? `${path(p.of)}.${p.name}`
            : p.is === "pick"
              ? `${path(p.of)}[${p.which.is === "range" ? `${scope.number(p.which.from)}..${scope.number(p.which.to)}` : scope.number(p.which)}]`
              : "?",
      part = path(t.of),
      own = /^[\w*]+/.exec(part)?.[0] ?? "";
    if (!a.uses.some((u) => only(own, u.name)))
      throw new Fault(
        t.line,
        `No part here is called ${own}.${like(
          own,
          a.uses.map((u) => u.name),
        )}`,
      );
    return { part, frame: t.name, moved: frame([0, 0, 0]) };
  };
  /** What something is put on: a frame, a point, or a row of points. */
  const refs = (t: Tree): Ref[] => {
    if (t.is === "name" && t.value in a.frames) return a.frames[t.value];
    const many =
      (t.is === "list" && t.items[0]?.is === "list") || (t.is === "call" && t.of.is === "name" && ["row", "grid"].includes(t.of.value));
    return many ? scope.points(t).map((p) => ({ part: "", frame: "", moved: frame([...p, 0].slice(0, 3)) })) : [ref(t)];
  };
  const spring = (s: Extract<Statement, { is: "spring" }>): SpringAt => {
    const t = s.value,
      like = `spring ${s.name} = spring(box.stay, lid.stay, rate: 1.1 N/mm, free: 330 mm, shortest: 190 mm)`,
      no = (why: string): never => {
        throw new Fault(s.line, why);
      };
    if (t.is !== "call" || t.of.is !== "name" || t.of.value !== "spring" || t.given.length !== 2) return no(`A spring is written: ${like}`);
    const own = (k: string, kind: string, eg: string) => {
      const v = t.named[k];
      if (!v) return 0;
      const got = scope.kind(v, true),
        n = scope.number(v);
      if (kind === "length") return n * mm;
      if (kind === "force" && got === "mass") return (n * 9.80665) / 1000; // 40 lb, or 18 kg
      return got === kind ? n : no(`A spring's ${k} is written ${k}: ${eg}`);
    };
    for (const k of Object.keys(t.named))
      if (!["rate", "free", "shortest", "damper", "push", "rise"].includes(k))
        no(
          `A spring has no "${k}:". It's written: ${like}. A gas strut has push: 150 N in place of its rate, and rise: 1.3 if it pushes that much harder fully in.`,
        );
    const made = {
      rate: own("rate", "rate", "20 lb/in"),
      free: own("free", "length", ""),
      shortest: own("shortest", "length", ""),
      damper: own("damper", "damping", "2 lb s/in"),
      push: own("push", "force", "150 N"),
    };
    const rise = t.named.rise && scope.number(t.named.rise);
    if (made.push && made.rate) no("A spring has a rate, or a push for a gas strut, and not both.");
    if (rise) {
      if (!made.push || !(made.free > made.shortest && made.shortest))
        no(
          "rise is a gas strut's: how much harder it pushes fully in. It needs both ends of its stroke: push: 60 N, rise: 1.3, free: 350 mm, shortest: 230 mm",
        );
      made.rate = (made.push * (rise - 1)) / (made.free - made.shortest);
    }
    if (!made.push && !(made.rate && made.free)) no(`A spring needs its rate and how long it is when it's free: ${like}`);
    return { name: s.name, a: ref(t.given[0]), b: ref(t.given[1]), ...made, why: s.why, line: s.line };
  };
  const poses: Extract<Statement, { is: "pose" }>[] = [];
  const read = (s: Statement) => {
    if (named(s, scope, a.sizes, given, a.lets)) return;
    if (s.is === "use") {
      const { copies, mirror, ...rest } = s.named;
      a.uses.push({
        name: s.name,
        file: s.file,
        copies: copies ? scope.number(copies) : 0,
        ...(mirror && { mirror: scope.point(mirror) }),
        whys: Object.fromEntries(
          Object.entries(rest).flatMap(([k, v]) => {
            const s = v.is === "name" && a.sizes.find((x) => x.name === v.value),
              own = s && (whys[s.name] || s.why);
            return own ? [[k, own]] : [];
          }),
        ),
        given: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, scope.number(v)])),
        line: s.line,
      });
    } else if (s.is === "frame") a.frames[s.name] = s.values.flatMap(refs);
    else if (s.is === "put")
      for (const m of s.moving)
        a.links.push({
          line: s.line,
          does: "holds",
          base: s.onto.flatMap(refs),
          moving: ref(m),
          facing: s.facing,
          at: 0,
          free: false,
          closes: false,
        });
    else if (s.is === "joint") {
      const t = s.value,
        does = t.is === "call" && t.of.is === "name" ? JOINTS[t.of.value] : undefined;
      if (t.is !== "call" || !does || t.given.length < 2)
        throw new Fault(s.line, `A joint is written: ${LIKE}. It's revolute, prismatic or ball. To hold a part still, use put.`);
      for (const k of Object.keys(t.named))
        if (!["at", "free", "facing"].includes(k)) throw new Fault(s.line, `A joint has no "${k}:". It has at, free and facing.`);
      if (does === "any" && (t.given.length > 2 || t.named.at))
        throw new Fault(s.line, "A ball joint turns any way and just follows, so it has no range and no at.");
      const k = does === "slides" ? mm : 1,
        limit = t.given[2] && scope.value(t.given[2]);
      if (limit !== undefined && !is(limit, "range"))
        throw new Fault(s.line, `A joint's third value is how far it goes, such as 0..90 deg, not ${kindOf(limit)}.`);
      a.links.push({
        name: s.name,
        line: s.line,
        does,
        base: [ref(t.given[0])],
        moving: ref(t.given[1]),
        facing: !!scope.number(t.named.facing, 0),
        at: scope.number(t.named.at, 0) * k,
        ...(limit && { limit: [limit.from * k, limit.to * k] as [number, number] }),
        free: does === "any" || !!scope.number(t.named.free, 0),
        closes: s.closes,
      });
    } else if (s.is === "overlap")
      s.parts.forEach((p, i) => {
        for (const b of s.parts.slice(i + 1)) a.overlaps.push({ a: p, b, why: s.why, line: s.line, moving: s.moving });
      });
    else if (s.is === "bolt") {
      if (s.tight && scope.kind(s.tight, true) !== "torque")
        wrong(s.tight, `How tight goes with a unit of torque: bolt ${s.name} = "${s.size}" at ... tight 15 ft lb`);
      a.bolts.push({
        name: s.name,
        size: s.size,
        at: s.at.flatMap(refs),
        ...(s.tight && { tight: scope.number(s.tight) }),
        why: s.why,
        line: s.line,
      });
    } else if (s.is === "spring") a.springs.push(spring(s));
    else if (s.is === "buy") a.buys.push({ count: scope.number(s.count), what: s.what, why: s.why });
    else if (s.is === "pose") poses.push(s);
    else
      throw new Fault(
        s.line,
        `"${s.is === "about" ? s.word : s.is === "make" ? s.name + " =" : s.is}" belongs in a part, and this is an assembly.`,
      );
  };
  for (const s of file.statements) found.line(s, () => read(s));
  // A pose may be written above the joints that it sets
  const posed = (s: (typeof poses)[number]) => {
    a.poses[s.name] = Object.fromEntries(
      Object.entries(s.named).map(([k, v]) => {
        if (k.includes(".")) {
          // Only the other file knows whether it slides or turns, so its unit has to say
          const kind = kindIn(v, a.sizes);
          if (!kind) throw new Fault(s.line, `Say what ${k} is in, as in ${k}: 28 in, or ${k}: 30 deg.`);
          return [k, scope.number(v) * (kind === "length" ? mm : 1)];
        }
        const j = a.links.find((l) => l.name === k.replace(/\[\d+\]$/, ""));
        if (!j)
          throw new Fault(
            s.line,
            `There's no joint called ${k}.${like(
              k,
              a.links.flatMap((l) => l.name ?? []),
            )}`,
          );
        return [k, scope.number(v) * (j.does === "slides" ? mm : 1)];
      }),
    );
  };
  for (const s of poses) found.line(s, () => posed(s));
  if (!wrongs) found.end();
  return a;
}
export type { Point };
