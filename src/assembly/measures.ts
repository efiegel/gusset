// What a brief and a calc sheet can measure on the real parts. Lengths are in mm, and weights in grams.
import { matches, moved, type Body, type Built } from "../design.ts";
import type { Tree } from "../language/parse.ts";
import type { Point } from "../language/shapes.ts";
import { Fault } from "../language/words.ts";
import { gapper } from "./clash.ts";

export const MEASURES = ["weight", "center", "gap", "low", "high", "wide", "deep", "tall", "distance"];

export async function measures(built: Built) {
  const all = [...built.bodies, ...built.skeletons];
  return {
    gap: await gapper(),
    /** What isn't only standing in for something. */
    real: built.bodies.filter((b) => b.part.about.stands === undefined),
    /** Every part that a name fits, such as rods[0] or frame.* */
    parts(name: string, line: number): Body[] {
      const hits = built.bodies.filter((b) => matches(name, b.name));
      if (!hits.length) throw new Fault(line, `There's no part called ${name}. Parts: ${built.bodies.map((b) => b.name).join(", ")}.`);
      return hits;
    },
    body: (name: string) => all.find((b) => matches(name, b.name)),
    /** A part's named point, in the design's axes. */
    spot(body: Body, name: string, line: number): Point {
      const f = body.frames[name]?.[0];
      if (!f) throw new Fault(line, `${body.name} has no point called ${name}. It has: ${Object.keys(body.frames).join(", ") || "none"}.`);
      return moved(body.matrix, f.at);
    },
    weight: (list: Body[]) => list.reduce((s, b) => s + b.grams, 0),
    center(list: Body[], line: number): Point {
      const whole = list.reduce((s, b) => s + b.grams, 0);
      if (!whole) throw new Fault(line, "These parts weigh nothing yet, so they have no center. Give them a material or a mass.");
      return [0, 1, 2].map((k) => list.reduce((s, b) => s + moved(b.matrix, b.solid.center)[k] * b.grams, 0) / whole);
    },
    /** How far they reach along x, y or z. */
    reach(list: Body[], k: number): [number, number] {
      let [low, high] = [Infinity, -Infinity];
      for (const b of list)
        for (let i = 0, p = b.mesh.positions; i < p.length; i += 3) {
          const v = moved(b.matrix, [p[i], p[i + 1], p[i + 2]])[k];
          low = Math.min(low, v);
          high = Math.max(high, v);
        }
      return [low, high];
    },
  };
}
export type Measures = Awaited<ReturnType<typeof measures>>;

/** A name as it's written: frame.rail, rods[0] or frame.* */
export const path = (t: Tree, number: (t: Tree) => number): string =>
  t.is === "name" || t.is === "text"
    ? t.value
    : t.is === "part"
      ? `${path(t.of, number)}.${t.name}`
      : t.is === "pick"
        ? `${path(t.of, number)}[${number(t.which)}]`
        : "?";
