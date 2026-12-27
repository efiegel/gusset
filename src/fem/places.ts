// What a name or a place in a structural model stands for on the real parts.
import { matches, only } from "../language/names.ts";
import { like } from "../language/reader.ts";
import { Fault } from "../language/words.ts";
import { moved } from "../design.ts";
import { add, cross, dot, length, sub } from "./measure.ts";
import type { Point } from "../language/shapes.ts";
import type { Found, Log, Part, Parts, PlatePart, BlockPart } from "./model.ts";
import type { Load, Place, Support } from "./read.ts";

/** Where a place is, and whose it is. */
type Spot = { x: Point; of?: string };
/** A place on a part: how far along a beam, or which of a plate's points, and the place itself. */
export type On = { t: number; x: Point };
export type Places = ReturnType<typeof places>;

const SIDES: Record<string, Point> = {
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  front: [0, -1, 0],
  back: [0, 1, 0],
};

/** `parts` may still be empty: it's looked at as each place is asked for. A place far from its part goes in the log. */
export function places({ design, frames, bodies, real, meshes }: Found, parts: Parts, { warnings, landed }: Log) {
  const names = [...bodies.keys()];
  const find = (name: string, line: number, where = false): string[] => {
    if (bodies.has(name)) return [name];
    const copies = names.filter((n) => matches(name, n)),
      [some] = name.split(/\s+except\s+/); // each name in a list has to be somebody's
    if (some.includes(",")) for (const one of some.split(",")) find(one.trim(), line, where);
    if (!copies.length)
      throw new Fault(
        line,
        `There's no part${where ? " or side" : ""} called ${name}.${where ? " Sides: top, bottom, left, right, front, back, middle." : ""} Parts: ${[...new Set(names.map((n) => n.replace(/\[\d+\]$/, "")))].join(", ")}.`,
      );
    return copies;
  };

  /**
   * What each written name stands for, as whole things: "sides" is sides[0] and sides[1], each with all its pieces, and "frame.rail_*" is each of those rails.
   * A name that's written as "a, b except c" counts as a and b.
   */
  const things = (written: string[], line: number) => {
    const out = new Map<string, string[]>();
    for (const w of written)
      for (const n of find(w, line)) {
        const own = w
            .split(/\s+except\s+/)[0]
            .split(",")
            .find((o) => matches(o.trim(), n))!,
          one = n.split(".").slice(0, own.trim().split(".").length).join(".");
        out.set(one, [...(out.get(one) ?? []), n]);
      }
    return out;
  };

  const said = (v: number) => (design.inches ? `${+(v / 25.4).toFixed(2)} in` : `${Math.round(v)} mm`);
  /** Where a place really is, and whose it is. Several copies give several points. */
  function point(place: Place, line: number): Spot[] {
    if (place.at) return [{ x: place.at }];
    const { name = "", by, own } = place;
    // On the parts that the line is about, a bare name is one of their own points
    if (own && !name.includes(".")) {
      const called = name.replace(/\[\d+\]$/, ""),
        whole = Object.keys(frames).filter((n) => !bodies.has(n) && own.some((w) => only(w, n))), // a frame of the weldment itself
        at = [...new Set([...own.flatMap((w) => find(w, line)), ...whole])].filter((n) => frames[n]?.frames?.[called]);
      if (at.length) return at.flatMap((n) => framed(n, (bodies.get(n) ?? frames[n]).matrix, bits(name), line, by));
      const all = [...own.flatMap((w) => find(w, line)), ...whole].flatMap((n) => Object.keys(frames[n]?.frames ?? {}));
      if (!names.some((n) => matches(name, n)) && !frames[name])
        throw new Fault(
          line,
          `${own.join(", ")} ${own.length > 1 ? "have" : "has"} no point called ${called}.${like(called, all)} ${all.length ? `Points: ${[...new Set(all)].join(", ")}. ` : ""}Sides: top, bottom, left, right, front, back, middle.`,
        );
    }
    // A part in an assembly in this one has dots in its own name: lower.sleeves[0], and then its point: lower.sleeves[0].middle
    const cut = names.some((n) => matches(name, n)) ? -1 : name.lastIndexOf("."),
      whose = cut < 0 ? name : name.slice(0, cut),
      its = cut < 0 ? undefined : bits(name.slice(cut + 1));
    // A skeleton: a part that holds only points
    const bare = frames[whose];
    if (its && bare?.shapeless) return framed(whose, bare.matrix, its, line, by);
    return find(whose, line, true).flatMap((n) => {
      const M = bodies.get(n)!.matrix;
      if (!its) {
        if (by)
          throw new Fault(line, `${name} is a whole part. Only one of its named points can be moved, as in ${name}.foot + [0, 0, 20].`);
        const k = frames[n]?.com;
        return [{ x: center(n) ?? moved(M, k ?? [0, 0, 0]), of: n }];
      }
      return framed(n, M, its, line, by);
    });
  }
  /** A point's name and which one of its places, or all of them. */
  function bits(written: string): { name: string; one?: string } {
    const [, name, one] = /^(\w+)(?:\[(\d+)\])?$/.exec(written) ?? ["", written];
    return { name, one };
  }
  /** The points of part `n`, which sits at `M`, that a name means. */
  function framed(n: string, M: number[], { name, one }: ReturnType<typeof bits>, line: number, [i, j, k]: Point = [0, 0, 0]): Spot[] {
    const f = frames[n]?.frames?.[name];
    if (one && f && !f[Number(one)]) throw new Fault(line, `${n}.${name} has ${f.length} places, and the first is [0].`);
    if (!f)
      throw new Fault(line, `${n} has no point called ${name}. It has: ${Object.keys(frames[n]?.frames ?? {}).join(", ") || "none"}.`);
    const out = ({ o, x, z }: (typeof f)[number]) => add(add(add(o, x, i), cross(z, x), j), z, k);
    return (one ? [f[Number(one)]] : f).map(out).map((o) => ({ x: moved(M, o), of: n }));
  }
  const center = (n: string) => (meshes.has(n) ? real(n).center : undefined);

  const nearest = (p: PlatePart | BlockPart, q: Point) =>
    p.plate.nodes.reduce(
      (b, n, i) => {
        const d = length(sub(n, q));
        return d < b.d ? { d, i } : b;
      },
      { d: Infinity, i: -1 },
    ).i;
  const gapTo = (p: Part, q: Point) => length(sub(q, where(p, nearOn(p, q))));
  const where = (p: Part, t: number) => (p.kind === "beam" ? p.beam.at(t) : p.plate.nodes[t]);

  /** Where on a part a place is nearest to: a distance along a beam, or the number of a plate's point. */
  const nearOn = (p: Part, x: Point) => (p.kind === "beam" ? p.beam.near(x).t : nearest(p, x));
  /** The spots of one part that a place means: `t`, a distance along a beam or the number of a plate's point, and `x`, the place itself. */
  function spots(p: Part, place: Place, line: number, meant = "", x?: Point): On[] {
    const own = (list: number[]) => list.map((t) => ({ t, x: where(p, t) }));
    const { side } = place;
    if (side === "middle") return own(p.kind === "beam" ? [(p.from + p.to) / 2] : [nearest(p, p.real.center)]);
    if (side) {
      const d = SIDES[side];
      if (p.kind === "beam") return own([dot(p.beam.at(p.from), d) > dot(p.beam.at(p.to), d) ? p.from : p.to]);
      if (p.kind === "block")
        return [{ t: 0, x: add(p.real.center, d, Math.max(...p.real.points.map((q) => dot(q, d))) - dot(p.real.center, d)) }];
      const h = p.plate.nodes.map((q) => dot(q, d)),
        top = Math.max(...h);
      return own(h.flatMap((v, i) => (v > top - p.plate.size * 0.5 ? [i] : [])));
    }
    const all: Spot[] = x ? [{ x }] : point(place, line),
      mine = all.filter((o) => o.of === p.name);
    // Each part's own points are its own
    return (mine.length ? mine : all).map(({ x: q }) => {
      const s = p.kind === "beam" ? p.beam.near(q) : { t: nearest(p, q) },
        away = length(sub(q, p.kind === "beam" ? p.beam.at(s.t) : p.plate.nodes[s.t]));
      if (away > Math.max(...p.real.high.map((v, k) => v - p.real.low[k])) * 0.5 && !meant)
        warnings.push(
          `Line ${line}: ${place.text} is ${said(away)} away from ${p.name}. If you mean that, say why in a note at the end of the line.`,
        );
      landed.push({ line, part: p.name, place: place.text, asked: q, away });
      return { t: s.t, x: q };
    });
  }
  /** How far a place is from a part: outside its box, and then from its middle. */
  const away = (n: string, x: Point) => {
    const p = parts.get(n)!;
    return length([0, 1, 2].map((d) => Math.max(0, p.real.low[d] - x[d], x[d] - p.real.high[d]))) * 1000 + gapTo(p, x);
  };
  /**
   * Where a support or a load goes. A part's own point is on that part, and a weldment's on the piece that's nearest to it. With several parts and several other
   * places, each place goes to the nearest part. One place for several parts is on each of them.
   */
  const landings = (s: Pick<Support | Load, "parts" | "line" | "note"> & { places: Place[] }) => {
    const all = things(s.parts, s.line),
      own = [...all.values()].flat().filter((n) => parts.has(n)),
      lost = [...all].find(([, list]) => !list.some((n) => parts.has(n)));
    if (lost) throw new Fault(s.line, `${lost[0]} is ignored, so nothing can hold it or load it. Name what it's fixed to.`);
    const least = (list: string[], x: Point) => list.reduce((a, b) => (away(b, x) < away(a, x) - 1e-6 ? b : a)),
      out: { p: Part; share: number; spots: On[] }[] = [],
      put = (n: string, w: Place, only?: Point, share = 1) =>
        out.push({ p: parts.get(n)!, share, spots: spots(parts.get(n)!, w, s.line, s.note, only) });
    const points = s.places.map((w) => (w.side ? [] : point({ ...w, own: w.own && s.parts }, s.line)));
    for (const [i, w] of s.places.entries()) {
      if (w.side)
        for (const [one, list] of all) {
          const real = list.filter((n) => parts.has(n)),
            d = SIDES[w.side];
          // The bottom of a whole frame is that of the pieces that reach it
          const end = (n: string) => Math.max(...parts.get(n)!.real.points.map((x) => dot(x, d))),
            edge = d && Math.max(...real.map(end));
          for (const n of real.length === 1 && real[0] === one ? real : real.filter((n) => !d || end(n) > edge - 1)) put(n, w);
        }
      for (const o of points[i]) {
        const inside = own.filter((n) => n === o.of || n.startsWith(`${o.of}.`)),
          onto = inside.length
            ? [least(inside, o.x)]
            : points.flat().length > 1
              ? [least(own, o.x)]
              : [...all.values()].map((list) =>
                  least(
                    list.filter((n) => parts.has(n)),
                    o.x,
                  ),
                );
        for (const n of onto) put(n, w, o.x, 1 / onto.length);
      }
    }
    return out;
  };
  return { find, things, point, spots, landings, nearest, nearOn, gapTo, where, said };
}
