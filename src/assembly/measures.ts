// What a brief and a calc sheet can measure on the real parts. Lengths are in mm, and weights in grams.
import { matches } from "../language/names.ts";
import { moved, type Body, type Built } from "../design.ts";
import type { Tree } from "../language/parse.ts";
import type { Point } from "../language/shapes.ts";
import { Fault } from "../language/words.ts";
import { gapper } from "./clash.ts";

/** Each looks along x, y or z, for the least, the most, or how far it is between them. */
const REACH: Record<string, [along: number, end?: 0 | 1]> = {
  left: [0, 0],
  right: [0, 1],
  front: [1, 0],
  back: [1, 1],
  low: [2, 0],
  high: [2, 1],
  wide: [0],
  deep: [1],
  tall: [2],
};
export const MEASURES = ["weight", "center", "gap", "distance", "slope", "heading", ...Object.keys(REACH)];

export async function measures(built: Built) {
  const all = [...built.bodies, ...built.skeletons];
  /** How far they reach along x, y or z. */
  const reach = (list: Body[], k: number): [number, number] => {
    let [low, high] = [Infinity, -Infinity];
    for (const b of list)
      for (let i = 0, p = b.mesh.positions; i < p.length; i += 3) {
        const v = moved(b.matrix, [p[i], p[i + 1], p[i + 2]])[k];
        low = Math.min(low, v);
        high = Math.max(high, v);
      }
    return [low, high];
  };
  return {
    gap: await gapper(),
    /** What isn't only standing in for something. */
    real: built.bodies.filter((b) => b.part.about.stands === undefined),
    /** Every part that a name fits, such as rods[0] or frame.* */
    parts(name: string, line: number): Body[] {
      const hits = built.bodies.filter((b) => matches(name, b.name));
      if (!hits.length) throw new Fault(line, `There's no part called ${name}. Parts: ${built.bodies.map((b) => b.name).join(", ")}.`);
      // A group means what's really built, unless all that's in it stands in for something
      const real = hits.filter((b) => b.part.about.stands === undefined);
      return real.length && !hits.every((b) => b.name === name || b.name.replace(/\[\d+\]$/, "") === name) ? real : hits;
    },
    body: (name: string) => all.find((b) => b.name === name) ?? all.find((b) => b.name.replace(/\[\d+\]$/, "") === name),
    /** One of a part's own sizes, or what one of its lets comes to, unless a point has that name. */
    size: (body: Body, name: string) =>
      body.frames[name] ? undefined : [...body.part.sizes, ...body.part.lets].find((s) => s.name === name),
    /** A part's named point as its file has it: hinge, or feet[2] if it has several places. */
    frame(body: Body, name: string, line: number) {
      const [, own, which] = /^(.*?)(?:\[(\d+)\])?$/.exec(name)!,
        all = body.frames[own];
      if (!all)
        throw new Fault(
          line,
          `${body.name} has no point or size called ${own}. It has: ${[...Object.keys(body.frames), ...body.part.sizes.map((s) => s.name)].join(", ") || "none"}.`,
        );
      if (all.length > 1 && which === undefined)
        throw new Fault(line, `${body.name}.${own} has ${all.length} places. Say which: ${body.name}.${own}[0].`);
      const f = all[Number(which ?? 0)];
      if (!f) throw new Fault(line, `${body.name}.${own} has ${all.length} places, and the first is [0].`);
      return f;
    },
    /** Where that is, in the design's axes. */
    spot(body: Body, name: string, line: number): Point {
      return moved(body.matrix, this.frame(body, name, line).at);
    },
    /** Which way a part's named point faces: its z, in the design's axes. */
    way(body: Body, name: string, line: number): Point {
      const o = this.spot(body, name, line),
        f = this.frame(body, name, line);
      return moved(
        body.matrix,
        f.at.map((v, k) => v + f.z[k]),
      ).map((v, k) => v - o[k]);
    },
    weight: (list: Body[]) => list.reduce((s, b) => s + b.grams, 0),
    center(list: Body[], line: number): Point {
      const whole = list.reduce((s, b) => s + b.grams, 0);
      if (!whole) throw new Fault(line, "These parts weigh nothing yet, so they have no center. Give them a material or a mass.");
      return [0, 1, 2].map((k) => list.reduce((s, b) => s + moved(b.matrix, b.solid.center)[k] * b.grams, 0) / whole);
    },
    reach,
    /** One of the figures in REACH, such as high or wide. */
    far(list: Body[], word: string): number {
      const [k, end] = REACH[word],
        ends = reach(list, k);
      return end === undefined ? ends[1] - ends[0] : ends[end];
    },
  };
}
export type Measures = Awaited<ReturnType<typeof measures>>;

/** A name as it's written: frame.rail, rods[0] or frame.* */
export const path = (t: Tree, number: (t: Tree) => number): string =>
  t.is === "except"
    ? [t.a, t.b].map((l) => l.map((o) => path(o, number)).join(", ")).join(" except ")
    : t.is === "name" || t.is === "text"
      ? t.value
      : t.is === "part"
        ? `${path(t.of, number)}.${t.name}`
        : t.is === "pick"
          ? `${path(t.of, number)}[${t.which.is === "range" ? `${number(t.which.from)}..${number(t.which.to)}` : number(t.which)}]`
          : t.is === "call" && t.given[0]?.is === "number"
            ? `${path(t.of, number)}(${number(t.given[0])})` // one of a feature's own sides: yoke.side(3)
            : "?";
