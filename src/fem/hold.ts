// What holds a joint together, judged by what goes through it: a bolt, a weld or a bought component.
// Each gives { kind, text, factor, across, along }: how many times bigger the joint's force could be.
import { clear } from "../assembly/bolts.ts";
import { preload } from "../handbook/bolts.ts";
import type { Ply } from "../assembly/bolts.ts";
import type { Point } from "../language/shapes.ts";
import type { Bought, Joint, Through, Weld } from "./joints.ts";
import { add, cross, dot, inside, length, outlines, sub, unit } from "./measure.ts";
import type { BeamPart, Part } from "./model.ts";
import { carried } from "./seam.ts";

/** What a joint's hardware can take: how many times bigger its force could be. */
export type Holds = {
  kind: "bolts" | "clamped" | "components" | "welds";
  text: string;
  along: number;
  across: number;
  factor: number;
  stress?: number;
};
/** All that a bolt pushes one part with, and whether others on it do that too. */
export type On = { F: Point; shared: boolean };
/** An outline's size and second moments, as a line to weld along or as the area inside it. */
type Outline = { size: number; uu: number; vv: number; uv: number; points: Point[] };
/** The end of a beam that a weld goes round. */
export type Ring = { name: string; n: Point; c: Point; turn: (p: Point) => Point; u: Point; v: Point; line: Outline; area: Outline };
type Pair = Pick<Joint, "a" | "b" | "s" | "t">;

/** How a joint's force splits along a direction and across it. */
const parted = (F: Point, way: Point) => {
  const along = dot(F, way);
  return {
    along: Math.abs(along),
    across: length(
      sub(
        F,
        way.map((v) => v * along),
      ),
    ),
  };
};

/** How hard the parts are pulled apart along a bolt, and how hard they're pushed across it. */
function pulled(o: Through, { a, b }: Pair, F: Point) {
  const [one, two] = o.on ?? [],
    apart = one && two ? o.way.map((v) => v * (two.low - one.low)) : sub(b.real.center, a.real.center),
    side = dot(apart, o.way),
    aimed = Math.abs(side) > 0.05 * length(apart);
  // Being squeezed doesn't load a bolt: the parts press on each other.
  return { along: aimed ? Math.max(0, dot(F, o.way) * Math.sign(side)) : Math.abs(dot(F, o.way)), across: parted(F, o.way).across };
}

/**
 * What a bolt through wood carries across it before the wood crushes, or the bolt bends in it: NDS 12.3-1, for one shear plane, and 12.5.1 for how near
 * the end it is. This is where it starts to give for good. For what may be asked of it for years, the NDS divides this by 3.2 to 4.
 */
function timber(o: Through, on: [Ply, Ply], joint: Pair, push: Point, shared: (p: Part) => boolean) {
  const D = o.d / 25.4,
    way = unit(push);
  const [m, s] = on.map((ply, i) => {
    const part = i ? joint.b : joint.a,
      thick = (ply.high - ply.low) / (shared(part) ? 2 : 1), // one in the middle is pushed on by both sides
      { wood, ultimate, strength } = part.material;
    if (!wood) return { part, thick, holds: 1.5 * (ultimate ?? strength), room: 1 };
    const G = part.body.grams / 1000 / (part.real.volume * 1e-6),
      grain =
        part.kind === "beam"
          ? part.beam.way(i ? joint.t : joint.s)
          : part.kind === "plate" && part.grain
            ? part.plate.axes["xyz".indexOf(part.grain)]
            : undefined,
      cos2 = grain ? dot(way, grain) ** 2 : 0,
      [along, over] = [11200 * G, (6100 * G ** 1.45) / Math.sqrt(D)].map((v) => v * 0.00689476),
      holds = (along * over) / (along * (1 - cos2) + over * cos2), // Hankinson, for any angle to the grain
      end = clear(ply, { at: o.at!, way: o.way }, i ? push.map((v) => -v) : push) + ply.hole / 2;
    return { part, thick, holds, room: Math.min(1, end / ((cos2 > 0.5 ? 7 : 4) * o.d)) };
  });
  const R = m.holds / s.holds,
    t = m.thick / s.thick,
    bends = (0.8 * o.strength * o.d ** 2) / m.holds,
    k1 = (Math.sqrt(R + 2 * R * R * (1 + t + t * t) + t * t * R ** 3) - R * (1 + t)) / (1 + R),
    k2 = Math.sqrt(2 * (1 + R) + (2 * bends * (1 + 2 * R)) / (3 * m.thick ** 2)) - 1,
    k3 = Math.sqrt((2 * (1 + R)) / R + (2 * bends * (2 + R)) / (3 * s.thick ** 2)) - 1,
    least = Math.min(
      o.d * m.thick * m.holds,
      o.d * s.thick * s.holds,
      k1 * o.d * s.thick * s.holds,
      (k2 * o.d * m.thick * m.holds) / (1 + 2 * R),
      (k3 * o.d * s.thick * m.holds) / (2 + R),
      o.d * m.holds * Math.sqrt((2 * bends) / (3 * (1 + R))),
    ),
    soft = [m, s].filter((p) => p.part.material.wood).sort((a, b) => a.room - b.room)[0];
  return {
    carries: least * soft.room,
    what: `, the wood in ${soft.part.name} giving way${soft.room < 0.99 ? ", so near its end" : ""}. Ask for 4 here, as the NDS does`,
  };
}

/**
 * A bolt is judged on breaking, and so is the metal around it. The bolt: across it at 60% of its strength in pull, and along it through the thread. Each part:
 * bearing in its hole, tearing out to the nearest edge that way (AISC 360, J3.11), and its thread, if it has one. `on` gives all that the bolt pushes a part
 * with, which for one between two others is more than what passes here.
 */
export function bolt(
  o: Through,
  joint: Pair,
  F: Point,
  on: (part: Part) => On = (part) => ({ F: part === joint.a ? F : F.map((v) => -v), shared: false }),
): Holds {
  const { along, across } = pulled(o, joint, F),
    [one, two] = o.on ?? [],
    both: [Ply, Ply] | undefined = one && two && [one, two],
    ways = [{ use: Math.hypot(across / (0.6 * o.strength * o.shear), along / (o.strength * o.pull)), what: "" }];
  if (o.turns && both && o.stack && o.stack.length > 1 && across > 1e-6 * length(F)) {
    // Loosely held, it bends between the middles of what pushes on it. A lug between two others is pushed from both sides, so half of it counts for each
    const [p, q] = both,
      { stack } = o,
      half = (ply: Ply) => {
        const i = stack.indexOf(ply),
          middle = i > 0 && i < stack.length - 1;
        return (ply.high - ply.low) / (middle ? 4 : 2);
      },
      arm = half(p) + half(q) + Math.max(0, Math.max(p.low, q.low) - Math.min(p.high, q.high)),
      fork = stack.length > 2;
    ways.push({ use: (32 * across * arm * (fork ? 1 : 0.5)) / (Math.PI * o.d ** 3) / o.strength, what: ", bending" });
  }
  const wood = [joint.a, joint.b].some((p) => p.material.wood);
  if (both && wood && across > 1e-6 * length(F)) {
    const w = timber(
      o,
      both,
      joint,
      sub(
        F,
        o.way.map((v) => v * dot(F, o.way)),
      ),
      (p) => on(p).shared,
    );
    ways.push({ use: across / w.carries, what: w.what });
  }
  for (const [i, ply] of (o.on ?? []).entries()) {
    const part = i ? joint.b : joint.a;
    if (!ply || part.material.wood || (part.kind === "block" && !part.material.name)) continue; // a bought part answers for itself
    const { ultimate, strength: yields } = part.material,
      strong = ultimate ?? yields,
      thick = ply.high - ply.low,
      all = on(part).F,
      push = sub(
        all,
        o.way.map((v) => v * dot(all, o.way)),
      ),
      hard = length(push);
    if (hard > 1e-6 * length(F)) {
      const room = clear(ply, { at: o.at!, way: o.way }, push),
        bears = 2.4 * o.d * thick * strong,
        tears = 1.2 * room * thick * strong;
      ways.push(
        { use: hard / bears, what: `, the hole in ${part.name} crushing` },
        { use: hard / Math.max(1e-9, tears), what: `, tearing out of ${part.name}` },
      );
    }
    // Threads cut in the part shear at a little under the bolt's outside, and the bolt's own at their middle
    if (ply.tap) {
      const deep = Math.min(thick, o.engaged ?? 1.5 * o.d);
      ways.push(
        { use: along / (0.6 * strong * 0.875 * Math.PI * o.d * deep), what: `, stripping the thread in ${part.name}` },
        { use: along / (0.6 * o.strength * 0.75 * Math.PI * (o.d - 0.65 * (o.pitch ?? 0)) * deep), what: ", stripping its own thread" },
      );
    }
  }
  const worst = ways.reduce((a, b) => (b.use > a.use ? b : a));
  return { kind: "bolts", text: o.text + worst.what, along, across, factor: 1 / Math.max(1e-9, worst.use) };
}

const RUBS = 0.15, // clean steel on steel, with a trace of oil
  LEAST = 0.7; // a torque wrench can leave a third less than was meant
/** Whether a tightened bolt still clamps: how many times bigger the force could be before the parts slip or open. */
export function clamped(o: Through, joint: Pair, F: Point): Holds {
  const { along, across } = pulled(o, joint, F),
    grip = LEAST * preload(o);
  return {
    kind: "clamped",
    text: o.text,
    along,
    across,
    factor: (RUBS * grip) / Math.max(1e-9, across + RUBS * along),
  };
}

/** A bought component is judged on its maker's rating. Without an axial rating, all of the force counts as radial. */
export function component(o: Bought, F: Point): Holds {
  const { along, across } = parted(F, o.way),
    { radial } = o,
    share = o.axial ? across / radial + along / o.axial : length(F) / radial;
  return {
    kind: "components",
    text: `${o.name}, on its ${o.basis ?? "rating"}`,
    along,
    across,
    factor: 1 / Math.max(1e-9, share),
  };
}

/** A length in the unit that the weld is written in. */
const said = (long: number, text: string) => (/ in\b/.test(text) ? `${(long / 25.4).toFixed(1)} in` : `${Math.round(long)} mm`);
/** A fillet weld, treated as a line where it really runs. It's judged on breaking: its throat at 60% of the filler's strength, and the thinner part beside it. */
export function weld(o: Weld, joint: Joint, at: Point, F: Point, M: Point): Holds {
  const line = o.line(),
    round = () => (joint.ring ??= ring(joint)),
    most = line ? carried(line, at, F, M) : Math.max(...flow(round().line, round(), at, F, M).map(length)),
    stress = most / (o.leg * Math.SQRT1_2),
    beside = o.thin
      .map((p) => ({ name: p.name, factor: (0.6 * p.strength * p.t) / Math.max(1e-9, most) }))
      .sort((a, b) => a.factor - b.factor)[0],
    own = (0.6 * o.strength) / Math.max(1e-9, stress),
    by = beside && beside.factor < own;
  return {
    kind: "welds",
    text: by
      ? `${beside.name}, beside its ${o.text} weld`
      : line
        ? `${o.text}, ${said(
            line.reduce((s, l) => s + l.long, 0),
            o.text,
          )} of it`
        : `${o.text} around ${round().name}`,
    across: length(F),
    along: 0,
    stress,
    factor: by ? beside.factor : own,
  };
}
/** The biggest stress, in MPa, that a change of force does to a weld's throat, or to the beam's wall beside it. */
export function welded(o: Weld, joint: Joint, at: Point, F: Point, M: Point) {
  const g = (joint.ring ??= ring(joint)),
    throat = Math.max(...flow(g.line, g, at, F, M).map(length)) / (o.leg * Math.SQRT1_2),
    wall = Math.max(...flow(g.area, g, at, F, M).map((s) => Math.abs(dot(s, g.n))));
  return throat > wall ? { stress: throat, where: "the weld's throat" } : { stress: wall, where: "the wall beside the weld" };
}

/** The outline of the beam that ends at a joint, both as a line to weld along and as the section behind it. */
function ring({ a, b, s, t }: Pair): Ring {
  const ends = [
    { p: a, t: s },
    { p: b, t },
  ]
    .filter((o): o is { p: BeamPart; t: number } => o.p.kind === "beam")
    .map(({ p, t }) => ({ p, end: t > p.beam.long / 2 ? p.beam.long : 0, off: Math.min(t, p.beam.long - t) / p.size[0] }))
    .sort((x, y) => x.off - y.off);
  const e = ends[0];
  if (!e || e.off > 1.5)
    throw Error(
      `A weld goes around the end of a beam, and neither ${a.name} nor ${b.name} is a beam that ends here. Judge this weld by hand, or with a solid test.`,
    );
  const { beam, name } = e.p,
    inset = Math.min(e.p.size[0], beam.long / 4),
    c = beam.section(e.end ? beam.long - inset : inset)!,
    turn = ([y, z]: Point) =>
      add(
        c.u.map((v) => v * y),
        c.v,
        z,
      ),
    loops = outlines(c.edges),
    around = loops.reduce((best, l) => (Math.abs(inside(l)) > Math.abs(inside(best)) ? l : best)),
    line = { size: 0, uu: 0, vv: 0, uv: 0, points: around };
  around.forEach((p, i) => {
    const q = around[(i + 1) % around.length],
      L = Math.hypot(q[0] - p[0], q[1] - p[1]),
      sum = (j: number, k: number) => (L / 3) * (p[j] * p[k] + q[j] * q[k] + (p[j] * q[k] + q[j] * p[k]) / 2);
    line.size += L;
    line.uu += sum(0, 0);
    line.vv += sum(1, 1);
    line.uv += sum(0, 1);
  });
  const area = { size: c.A, uu: c.uu, vv: c.vv, uv: c.uv, points: around };
  return { name, n: unit(cross(c.u, c.v)), c: beam.at(e.end), turn, u: c.u, v: c.v, line, area };
}

/** What force F and moment M put on a line or an area, at each point of its outline: N/mm along a line, MPa on an area. */
function flow(g: Outline, { n, c, turn, u, v }: Ring, at: Point, F: Point, M: Point): Point[] {
  const m = add(M, cross(sub(at, c), F)), // the moment about the outline's middle
    w = cross(n, m),
    [p, q] = [dot(w, u), dot(w, v)],
    D = g.uu * g.vv - g.uv ** 2,
    k = [(g.vv * p - g.uv * q) / D, (g.uu * q - g.uv * p) / D],
    twist = dot(m, n) / (g.uu + g.vv);
  return g.points.map((o) =>
    add(
      add(
        F.map((f) => f / g.size),
        n,
        k[0] * o[0] + k[1] * o[1],
      ),
      cross(n, turn(o)),
      twist,
    ),
  );
}
