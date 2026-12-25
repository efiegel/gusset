// An assembly file to a list of parts, and what holds each one. Nothing is placed here: see src/assembly.
import { Fault } from "./words.ts";
import { like, parse, type File, type Tree } from "./parse.ts";
import { Scope, frame, is, kindOf, out, type Frame } from "./evaluate.ts";
import { named, type Size } from "./part.ts";
import { add, times, type Point } from "./shapes.ts";

/** A frame of a part, such as arms[0].foot, and how far it's moved from there, in its own axes. No part means the world. */
export type Ref = { part: string; frame: string; moved: Frame };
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
  base: Ref;
  moving: Ref;
  facing: boolean;
  at: number;
  limit?: [number, number];
  free: boolean;
  closes: boolean;
};
/** A fastener at a named point, or at each hole of a row. What it goes through is measured from the parts. */
export type BoltAt = { name: string; size: string; at: Ref; why: string; line: number };
export type Buy = { count: number; what: string; why: string };
export type Assembly = {
  kind: "assembly";
  title: string;
  sizes: Size[];
  uses: Use[];
  links: Link[];
  frames: Record<string, Ref>;
  poses: Record<string, Record<string, number>>;
  /** What has to be bought and has no shape here, such as bolts. */ buys: Buy[];
  bolts: BoltAt[];
};

const JOINTS: Record<string, "turns" | "slides" | "any"> = { revolute: "turns", prismatic: "slides", ball: "any" };
const LIKE = "joint swing = revolute(post.seat, arm.bore, 0..90 deg, at: 30 deg)";

export function readAssembly(file: File | string, given: Record<string, number> = {}, whys: Record<string, string> = {}): Assembly {
  if (typeof file === "string") file = parse(file);
  const scope = new Scope(file.units),
    a: Assembly = {
      kind: "assembly",
      title: file.title,
      sizes: [],
      uses: [],
      links: [],
      frames: {},
      poses: {},
      buys: [],
      bolts: [],
    },
    { mm } = scope;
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
    if (t.is === "name" && t.value in a.frames) return a.frames[t.value];
    if (t.is !== "part") throw new Fault(t.line, `Expected a part's frame here, such as post.seat, or a point.`);
    const path = (p: Tree): string =>
        p.is === "name"
          ? p.value
          : p.is === "part"
            ? `${path(p.of)}.${p.name}`
            : p.is === "pick"
              ? `${path(p.of)}[${scope.number(p.which)}]`
              : "?",
      part = path(t.of),
      own = /^\w+/.exec(part)?.[0] ?? "";
    if (!a.uses.some((u) => u.name === own))
      throw new Fault(
        t.line,
        `No part here is called ${own}.${like(
          own,
          a.uses.map((u) => u.name),
        )}`,
      );
    return { part, frame: t.name, moved: frame([0, 0, 0]) };
  };
  for (const s of file.statements) {
    if (named(s, scope, a.sizes, given)) continue;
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
    } else if (s.is === "frame") a.frames[s.name] = ref(s.value);
    else if (s.is === "put")
      a.links.push({
        line: s.line,
        does: "holds",
        base: ref(s.onto),
        moving: ref(s.moving),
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
        base: ref(t.given[0]),
        moving: ref(t.given[1]),
        facing: !!scope.number(t.named.facing, 0),
        at: scope.number(t.named.at, 0) * k,
        ...(limit && { limit: [limit.from * k, limit.to * k] as [number, number] }),
        free: does === "any" || !!scope.number(t.named.free, 0),
        closes: s.closes,
      });
    } else if (s.is === "bolt") a.bolts.push({ name: s.name, size: s.size, at: ref(s.at), why: s.why, line: s.line });
    else if (s.is === "buy") a.buys.push({ count: scope.number(s.count), what: s.what, why: s.why });
    else if (s.is === "pose") {
      a.poses[s.name] = Object.fromEntries(
        Object.entries(s.named).map(([k, v]) => {
          const j = a.links.find((l) => l.name === k);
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
    } else
      throw new Fault(
        s.line,
        `"${s.is === "about" ? s.word : s.is === "make" ? s.name + " =" : s.is}" belongs in a part, and this is an assembly.`,
      );
  }
  return a;
}
export type { Point };
