// Where the parts are joined, from the connect lines, and how each joint holds: as numbers for the solver.
import { matches } from "../language/names.ts";
import { Fault } from "../language/words.ts";
import { moved } from "../design.ts";
import { stock } from "../geometry/stock.ts";
import { filler } from "../handbook/fillers.ts";
import { lengthOf, plies } from "../assembly/bolts.ts";
import { add, cross, dot, length, sub, unit } from "./measure.ts";
import { clamp, flat, type Pieces } from "./pieces.ts";
import type { Fastener, Ply } from "../assembly/bolts.ts";
import type { Pivot } from "../assembly/place.ts";
import type { Body } from "../design.ts";
import type { Row } from "../handbook/shelf.ts";
import type { Point } from "../language/shapes.ts";
import type { Ring } from "./hold.ts";
import type { Found, Log, Part, Parts, PlatePart } from "./model.ts";
import type { Places } from "./places.ts";
import type { Connect, Place } from "./read.ts";
import type { Stretch } from "./seam.ts";

/** A bolt or a pin where it goes through a joint. */
export type Through = Omit<Fastener, "inch"> & {
  text: string;
  way: Point;
  /** Where its holes are measured from. */ at?: Point;
  /** What it goes through in each of the two parts, if that's drawn. */ on?: [Ply | undefined, Ply | undefined];
  /** Everything on it, for a pin that something turns on. */ stack?: Ply[];
  turns?: boolean;
  /** How much of its thread is in a tapped hole. */ engaged?: number;
};
/** What a part is made of where it's welded: how thick, and what that takes to break. */
type Wall = { name: string; t: number; strength: number };
export type Weld = {
  leg: number;
  strength: number;
  text: string;
  category?: number;
  /** Where it really runs, if the two touch. */ line: () => Stretch[] | undefined;
  thin: Wall[];
};
export type Bought = Row & { radial: number; way: Point };
/** Where two parts are joined, and how. `s` and `t` are the places on each: how far along a beam, or which of a plate's points. */
export type Joint = Pick<Connect, "turns" | "pinned" | "bolted" | "bears" | "push" | "hinge" | "slides" | "note" | "line" | "on"> & {
  a: Part;
  b: Part;
  x: Point;
  s: number;
  t: number;
  spot?: string;
  pivot?: Pivot & { /** One of several places that carry it. */ many: boolean; first: boolean };
  bolt?: Through;
  component?: Bought;
  weld?: Weld;
  /** One stretch of a weld that's held at each of a plate's points. */ stretch?: { way: Point; straight: boolean };
  /** The whole of that weld, if it goes round a beam's end and is judged as one. */ whole?: { line: Stretch[]; at: Point };
  /** The outline that a weld goes round, once it's been worked out. */ ring?: Ring;
};
/** A joint as six springs along and about `axes`, between two nodes. */
export type Sprung = { ends: [number, number]; at: Point; axes: Point[]; k: number[]; oneway?: boolean };
export type Made = Sprung & {
  joint: Joint;
  /** What holds it where the pose puts it, if something has to: which of the six, and how stiff. */ lock?: { d: number; k: number };
};
type Join = (
  x: Point,
  s: number,
  t: number,
  spot?: string,
  bolt?: Connect["bolt"] | Through,
  stretch?: Stretch[],
  pivot?: Joint["pivot"],
) => void;
/** Two parts that a pivot goes through, where they meet, and what is on its pin there. */
type Meeting = { x: Point; a: string; b: string; on?: [Ply, Ply]; from?: Point; way?: Point; stack?: Ply[] };
/** One way to join a pair, which says whether they meet. */
type Way = (c: Connect, p: Part, q: Part, join: Join) => boolean;

const RIGID = 100; // how many times stiffer a rigid joint is than a piece of its beam as long as the beam is deep

/** Every joint that the connect lines ask for: which two parts, and where on each. It trims the parts' ends to where they meet, so it comes before the pieces. */
export function joined(
  found: Found,
  connects: Connect[],
  parts: Parts,
  ignored: Set<string>,
  { find, things, point, nearest, nearOn, gapTo, said }: Places,
  { warnings, unjudged }: Log,
): Joint[] {
  const { settings } = found,
    joints: Joint[] = [];
  /** A bought component's rating, by its name. */
  function rated(name: string, line: number) {
    const row = found.shelf.components.get(name.toLowerCase());
    if (!row?.radial)
      throw new Fault(
        line,
        `I don't know a component "${name}". See the ones I do with: gusset find component. To add one, put its maker's rating in NAME.handbook in the design's folder.`,
      );
    return { ...row, radial: row.radial };
  }

  /** The weld that the design puts between two pieces: that of the one that's cut to fit the other. */
  function asBuilt(c: Connect, p: Part, q: Part): Weld {
    const fits = (o: Part, to: Part) => o.body.part.steps.some((s) => s.do === "fit" && s.to.some((t) => to.name.endsWith(t.name))),
      { weld } = (fits(p, q) ? p : q).body.part.about;
    if (!weld)
      throw new Fault(
        c.line,
        `The design gives no weld for ${p.name} to ${q.name}. Put it above the pieces in their weldment, as in: weld 3 mm "ER70"`,
      );
    return {
      leg: weld.leg,
      strength: filler(weld.filler, c.line),
      text: `${settings.units === "imperial" ? `${+(weld.leg / 25.4).toFixed(4)} in` : `${+weld.leg.toFixed(2)} mm`}`,
      line: () => found.seam(`${p.name} ${q.name}`),
      thin: [p, q].map(thickness),
    };
  }
  /** A section's usual wall: twice its area over the length of its outline. */
  const wall = ({ solid, mesh }: Body) => (2 * solid.volume) / mesh.faces.reduce((s, f) => s + f.area, 0);
  /** What a part is made of where it's welded: how thick, and what that takes to break. */
  function thickness({ body, material: m }: Part): Wall {
    const s = stock(body.part, body.solid);
    return {
      name: body.name,
      t: s.form === "tube" || s.form === "box" ? s.wall : s.form === "plate" ? s.thick : s.form === "section" ? wall(body) : Infinity,
      strength: m.ultimate ?? m.strength,
    };
  }

  /** A bolt as a connect line names it, with the holes that it goes through in the two parts. */
  const through = (bolt: Connect["bolt"] | Through, p: Part, q: Part, x: Point): Through | undefined => {
    if (!bolt?.way) return undefined;
    const aimed = { ...bolt, way: bolt.way };
    return "on" in bolt ? aimed : { ...aimed, ...found.holed(p.name, q.name, x, aimed) };
  };
  /** Adds joints between two parts, as a connect line says. */
  const joiner =
    (c: Connect, p: Part, q: Part): Join =>
    (x, s, t, spot, bolt = c.bolt, stretch, pivot) =>
      void joints.push({
        a: p,
        b: q,
        x,
        s,
        t,
        spot,
        turns: c.turns,
        pinned: c.pinned,
        bolted: c.bolted,
        bears: c.bears,
        push: c.push,
        hinge: c.hinge,
        slides: c.slides,
        // Its holes are measured where it goes through each of the two
        pivot,
        bolt: through(bolt, p, q, x),
        component: c.component && { ...rated(c.component.name, c.line), way: c.component.way },
        weld: c.welded
          ? { ...asBuilt(c, p, q), ...(stretch && { line: () => stretch }) }
          : c.weld && { ...c.weld, line: () => found.seam(`${p.name} ${q.name}`), thin: [p, q].map(thickness) },
        note: c.note,
        line: c.line,
        on: c.on,
      });
  const turned = (b: Body, v: Point) => sub(moved(b.matrix, v), b.matrix.slice(12, 15));
  /** The assembly's joints that a connect line names. */
  const pivots = (c: Connect, joint: string) => {
    const some = found.pivots.filter((o) => matches(joint, o.name));
    if (!some.length)
      throw new Fault(
        c.line,
        `The assembly has no joint called ${joint}. It has: ${found.pivots.map((o) => o.name).join(", ") || "none"}. For how much a glued or bolted joint gives, use turns 2..20 kN m/rad.`,
      );
    return some;
  };
  /**
   * One joint of the assembly, between those of A and those of B that it goes through: an arm and both lugs of a fork. Its pin is a bolt of the design, a drawn part, or
   * one that's named here, and is judged with the holes that it's in. With several places to carry it, such as two lugs or the pads of a slide, each takes only force,
   * and all but the first let it slide.
   */
  const swivel = (c: Connect, o: Pivot, A: string[], B: string[]) => {
    const { at, z } = o.frame,
      far = (x: Point) => {
        const d = sub(x, at);
        return length(add(d, z, -dot(d, z)));
      },
      body = (n: string) => found.bodies.get(n)!,
      ends = [...new Set([...A, ...B])].map(body),
      apart = (one: Ply, two: Ply) =>
        [
          [one, two],
          [two, one],
        ].some(([x, y]) => A.includes(x.body.name) && B.includes(y.body.name)) && one.body !== two.body,
      onto = (stack: Ply[]) => stack.slice(1).flatMap((two, i) => (apart(stack[i], two) ? [{ one: stack[i], two }] : [])),
      // Two joints may share a line, as a pair of hinges does. Then each bolt is the nearest one's
      mine = (l: (typeof found.bolts)[number]) =>
        found.pivots
          .filter((p) => p.does === "turns" && Math.abs(dot(p.frame.z, z)) > 0.999 && far(p.frame.at) < 0.2 * l.f.d)
          .every((p) => length(sub(l.at, at)) <= length(sub(l.at, p.frame.at)) + 1e-6),
      all =
        o.does === "turns"
          ? found.bolts.filter((l) => Math.abs(dot(l.way, z)) > 0.999 && far(l.at) < 0.2 * l.f.d && onto(l.plies).length && mine(l))
          : [],
      [drawn] = all;
    /** A shaft or a pin that's drawn as a part: the widest round of it that lies on the joint's line. */
    const round = (b: Body) =>
      Math.max(
        0,
        ...b.mesh.faces.flatMap((f) => {
          if (
            f.kind !== "cylinder" ||
            !f.axis ||
            !f.radius ||
            Math.abs(dot(turned(b, f.axis), z)) < 0.999 ||
            far(moved(b.matrix, f.origin)) > 0.1 * f.radius
          )
            return [];
          const k = b.mesh.indices[f.first * 3] * 3,
            n = turned(b, Array.from(b.mesh.normals.subarray(k, k + 3))),
            r = sub(moved(b.matrix, Array.from(b.mesh.positions.subarray(k, k + 3))), at);
          return dot(n, add(r, z, -dot(r, z))) > 0 ? [2 * f.radius] : [];
        }),
      );
    let pin: (Omit<Through, "way"> & { way?: Point }) | undefined = drawn
      ? { ...drawn.f, text: `${drawn.name}, ${drawn.size}` }
      : c.bolt && { ...c.bolt };
    if (!pin && o.does === "turns") {
      if (c.pin && !body(c.pin)) throw new Fault(c.line, `There's no part called ${c.pin}.`);
      const shaft = c.pin
          ? body(c.pin)
          : [...found.bodies.values()].find((b) => {
              const d = ends.includes(b) || b.part.about.stands !== undefined ? 0 : round(b);
              return d > 0 && onto(plies(ends, at, z, d)).length;
            }),
        d = shaft ? round(shaft) : 0;
      if (c.pin && !d) throw new Fault(c.line, `${c.pin} has no round part on the line of ${o.name}.`);
      const text = settings.units === "imperial" ? `${+(d / 25.4).toFixed(3)} in` : `${+d.toFixed(1)} mm`,
        area = (Math.PI / 4) * d * d;
      if (shaft && d) pin = { d, pull: area, shear: area, strength: shaft.breaks ?? 400, text: `${shaft.name}, ${text}` };
    }
    // Each side of a wide joint may have a bolt of its own, such as the two arms of a frame
    const stacks =
        !pin || o.does !== "turns"
          ? []
          : drawn
            ? all.map((l) => ({ from: l.at, way: l.way, stack: l.plies.filter((p) => ends.includes(p.body)) }))
            : [{ from: at, way: z, stack: plies(ends, at, z, pin.d) }],
      planes = stacks.flatMap(({ from, way, stack }) =>
        onto(stack).map((s): Meeting => {
          const [x, y] = A.includes(s.one.body.name) && B.includes(s.two.body.name) ? [s.one, s.two] : [s.two, s.one];
          return { x: add(from, way, (s.one.high + s.two.low) / 2), a: x.body.name, b: y.body.name, on: [x, y], from, way, stack };
        }),
      ),
      off = (n: string, x: Point) => length([0, 1, 2].map((d) => Math.max(0, found.real(n).low[d] - x[d], x[d] - found.real(n).high[d]))),
      nearby = (list: string[], x: Point, not?: string) =>
        list.filter((n) => n !== not).reduce((b, n) => (off(n, x) < off(b, x) - 1e-6 ? n : b)),
      pair = (x: Point): Meeting => {
        const a = nearby(A, x);
        return { x, a, b: nearby(B, x, B.length > 1 ? a : undefined) };
      },
      /** Where two parts that the line runs through come nearest to each other along it, if that's not where the joint is. */
      met = () => {
        const reach = (n: string) => {
            const v = found.real(n).points.map((x) => dot(sub(x, at), z));
            return [Math.min(...v), Math.max(...v)];
          },
          through = (list: string[]) => list.filter((n) => off(n, add(at, z, (reach(n)[0] + reach(n)[1]) / 2)) < 1),
          near = (a: string) =>
            through(B)
              .filter((b) => b !== a)
              .map((b) => {
                const [p, q] = [reach(a), reach(b)],
                  low = Math.max(p[0], q[0]),
                  high = Math.min(p[1], q[1]);
                return { a, b, gap: low - high, x: add(at, z, (low + high) / 2) };
              })
              .sort((p, q) => p.gap - q.gap)[0];
        const list = through(A).flatMap((a) => near(a) ?? []),
          least = Math.min(...list.map((o) => Math.max(0, o.gap)));
        return list.filter((o) => Math.max(0, o.gap) <= least + 1);
      },
      here = pair(at),
      places: Meeting[] = c.places
        ? c.places.flatMap((w) => point(w, c.line)).map((o) => pair(o.x))
        : planes.length
          ? planes
          : o.does === "turns" && Math.max(off(here.a, at), off(here.b, at)) > 1 && met().length
            ? met()
            : [here],
      // Lugs on either side of one part carry it between them, each with no more than a force. Places that share no part are hinges of their own
      sets = places.reduce<Meeting[][]>((all, o) => {
        const [mine, rest] = [true, false].map((t) => all.filter((s) => s.some((p) => p.a === o.a || p.b === o.b) === t));
        return [...rest, [...mine.flat(), o]];
      }, []);
    places.forEach((place) => {
      const { x, a, b, on, from, way, stack } = place,
        own = sets.find((s) => s.includes(place))!;
      const [p, q] = [a, b].map((n) => parts.get(n)!);
      joiner(c, p, q)(
        x,
        nearOn(p, x),
        nearOn(q, x),
        `joint ${o.name}`,
        on && pin && way ? { ...pin, way, on, at: from, turns: true, stack } : undefined,
        undefined,
        { ...o, many: own.length > 1, first: own[0] === place },
      );
    });
    if (o.does === "turns" && !planes.length && !c.note)
      unjudged.push(
        pin
          ? `${o.name}: ${places[0].a} and ${places[0].b} have no holes drawn on its line, so neither they nor its pin are judged`
          : `${o.name}: nothing says what its pin is. Draw it, give it a bolt line in the assembly, or name one here, as in: joint ${o.name.replace(/\[\d+\]$/, "")}, bolt "M12 8.8". A reason at the end of its line settles it too`,
      );
  };
  /** Whether there's more than `slack` between two parts' boxes. */
  const beyond = (p: Part, q: Part, slack: number) =>
    [0, 1, 2].some((d) => p.real.low[d] > q.real.high[d] + slack || q.real.low[d] > p.real.high[d] + slack);
  const far: Fault[] = []; // places that don't reach their parts, told all at once

  // Each of these joins one pair in its own way, and says whether the two meet
  /** By the design's own bolts, wherever one goes through both. */
  const byBolts: Way = (c, p, q, join) => {
    const [a, b] = [p.name, q.name];
    const own = found.bolts.flatMap((o) => {
      const stack = o.plies.filter((l) => !ignored.has(l.body.name));
      // Everywhere that one of the two lies against the other. A fork has two such places
      return stack.slice(1).flatMap((two, i) => {
        const one = stack[i],
          names = [one.body.name, two.body.name];
        return names.includes(a) && names.includes(b) && one.body !== two.body ? [{ o, one, two }] : [];
      });
    });
    if (!own.length && c.meet) return false;
    if (!own.length)
      throw new Fault(
        c.line,
        `No bolt in the design goes through both ${a} and ${b}. Add it to the assembly, as in: bolt mount = "M10 10.9" at ${a}.holes`,
      );
    for (const { o, one, two } of own) {
      const x = add(o.at, o.way, (one.high + two.low) / 2),
        on: [Ply, Ply] = one.body.name === a ? [one, two] : [two, one];
      join(x, nearOn(p, x), nearOn(q, x), `bolt ${o.name}`, {
        ...o.f,
        way: o.way,
        text: `${o.name}, ${o.size}`,
        on,
        at: o.at,
        engaged: lengthOf(o).engaged,
      });
    }
    return true;
  };
  /** Two beams side by side, all along the weld between them. Gives nothing if they only meet at one place. */
  const sideBySide = (c: Connect, p: Part, q: Part, join: Join): boolean | undefined => {
    const [a, b] = [p.name, q.name];
    const line = found.seam(`${a} ${b}`) ?? [],
      all = line.reduce((v, l) => v + l.long, 0);
    // Two corners that only just touch aren't welded there
    if (c.meet && line.length && all < 3 * asBuilt(c, p, q).leg) return false;
    if (p.kind === "beam" && q.kind === "beam" && line.length) {
      const along = line.map((l) => p.beam.near(l.at).t),
        [from, to] = [Math.min(...along), Math.max(...along)];
      // Side by side, such as a rail with a bar on top, they're joined all along their seam, and each place carries its own stretch of it
      if (to - from > 2 * Math.max(p.size[0], q.size[0])) {
        // Close enough that the thinner one doesn't bend between them
        const n = Math.min(60, Math.max(3, Math.ceil((to - from) / (1.5 * Math.min(p.size[0], q.size[0])))));
        for (let i = 0; i < n; i++) {
          const own = line.filter((_, k) => Math.min(n - 1, Math.floor(((along[k] - from) / (to - from)) * n)) === i),
            long = own.reduce((v, l) => v + l.long, 0),
            x = own.reduce<Point>((v, l) => add(v, l.at, l.long / long), [0, 0, 0]);
          if (own.length) join(x, p.beam.near(x).t, q.beam.near(x).t, "along their weld", undefined, own);
        }
        return true;
      }
    }
  };
  /** At the places that are named. */
  const atPlaces = (c: Connect, places: Place[], p: Part, q: Part, join: Join, A: string[], B: string[]) => {
    const [a, b] = [p.name, q.name];
    // With several places and several pairs, each place goes to the pair whose part it's nearest to. At a single one, all meet.
    const single = places.flatMap((place) => point(place, c.line)).length === 1;
    for (const place of places)
      for (const { x, of } of point(place, c.line)) {
        // A place on one of the parts named here is that one's, whatever else is near
        const owned = of && (A.includes(of) ? of !== a && of !== b : B.includes(of) && of !== b && of !== a);
        if (owned) continue;
        if (
          !single &&
          [
            { side: A, o: p },
            { side: B, o: q },
          ].some(({ side, o }) => side.length > 1 && o.name !== of && side.some((n) => gapTo(parts.get(n)!, x) < gapTo(o, x) - 1e-6))
        )
          continue;
        for (const o of [p, q]) {
          // a joint should be on or near both parts. A bought component may reach out, as a rod end does.
          const out = Math.hypot(...[0, 1, 2].map((d) => Math.max(0, o.real.low[d] - x[d], x[d] - o.real.high[d]))),
            allow = Math.max(c.component ? 60 : 10, 0.5 * (o.kind === "beam" ? Math.max(...o.size) : o.plate.typical));
          if (out > allow && !c.note)
            far.push(
              new Fault(
                c.line,
                `${place.text} is ${said(out)} away from ${o.name}, so it can't join it. If something that isn't drawn reaches there, say what, in quotes at the end of the line.`,
              ),
            );
        }
        join(x, nearOn(p, x), nearOn(q, x), `at ${place.text}`);
      }
    return true;
  };
  /** All the way along each other. */
  const allAlong: Way = (c, p, q, join) => {
    const [a, b] = [p.name, q.name];
    const slack = Math.max(5, 0.25 * Math.max(...[p, q].flatMap((o) => (o.kind === "beam" ? o.size : [o.plate.typical]))));
    if (c.meet && beyond(p, q, slack)) return false;
    const pairs = new Map<number, { t: number; n: number; d: number; x: Point }>();
    if (p.kind === "beam" && q.kind === "beam") {
      const n = Math.max(6, p.pieces);
      for (let i = 0; i <= n; i++) {
        const s = p.from + ((p.to - p.from) * i) / n,
          e = q.beam.near(p.beam.at(s));
        if (e.t > 1e-6 && e.t < q.beam.long - 1e-6) join(add(p.beam.at(s), sub(q.beam.at(e.t), p.beam.at(s)), 0.5), s, e.t);
      }
    } else {
      const [f, g] = p.kind === "plate" ? [p, q] : [q, p];
      if (f.kind !== "plate" || g.kind === "block")
        throw new Fault(
          c.line,
          `along joins beams and plates, and ${[p, q].find((o) => o.kind === "block")!.name} is a block. Leave out along, or say at which places.`,
        );
      if (g.kind === "beam") {
        // the plate's points under the beam's line, one for each step along it
        f.plate.nodes.forEach((x, n) => {
          const o = g.beam.near(x),
            t = Math.max(g.from, Math.min(g.to, o.t)),
            y = g.beam.at(t),
            d = length(sub(x, y)),
            k = Math.round(o.t / f.plate.size),
            was = pairs.get(k);
          if (Math.abs(dot(sub(x, y), g.beam.way(t))) < f.plate.size * 0.6 && !(was && was.d <= d + 1e-6)) pairs.set(k, { t, n, d, x: y });
        });
        const least = Math.min(...[...pairs.values()].map((o) => o.d));
        for (const [k, o] of pairs) if (o.d > least + f.plate.size) pairs.delete(k);
      } else {
        const list = g.plate.nodes.map((x, t) => {
            const n = nearest(f, x);
            return { t, n, x, d: length(sub(f.plate.nodes[n], x)) };
          }),
          least = Math.min(...list.map((o) => o.d));
        for (const o of list.sort((u, v) => u.d - v.d)) if (o.d < least + g.plate.size * 0.75 && !pairs.has(o.n)) pairs.set(o.n, o);
      }
      for (const o of pairs.values()) join(o.x, f === p ? o.n : o.t, f === p ? o.t : o.n, c.bears ? "bearing" : "along");
    }
    if (!joints.some((j) => j.line === c.line && j.a === p && j.b === q)) throw new Fault(c.line, `${a} doesn't run along ${b}.`);
    return true;
  };
  /** A plate, at each of its points that the weld runs past. */
  const alongWeld: Way = (c, p, q, join) => {
    const [a, b] = [p.name, q.name];
    // Held all along its weld, at each of the plate's points there
    const plate = p.kind === "plate" ? p : (q as PlatePart),
      spots = new Map<number, Stretch[]>();
    for (const l of found.seam(`${a} ${b}`) ?? []) spots.set(nearest(plate, l.at), [...(spots.get(nearest(plate, l.at)) ?? []), l]);
    if (!spots.size && c.meet) return false;
    if (!spots.size) throw new Fault(c.line, `${a} and ${b} don't touch, so there's no weld between them.`);
    const all = [...spots.values()].map((own) => {
        const long = own.reduce((v, l) => v + l.long, 0);
        return { own, x: own.reduce<Point>((v, l) => add(v, l.at, l.long / long), [0, 0, 0]) };
      }),
      reach = (o: { x: Point }) => length(sub(o.x, all[0].x)),
      far = all.reduce((o, e) => (reach(e) > reach(o) ? e : o)),
      way = all.length > 1 ? unit(sub(far.x, all[0].x)) : undefined,
      straight = !!way && all.every((o) => length(cross(sub(o.x, all[0].x), way)) < 1);
    // Round the end of a tube or a bar, the end is stiff and shares its load out along the whole weld. The plate's grid only says where it's felt, so there it's judged as one
    const beam = p.kind === "beam" ? p : q.kind === "beam" ? q : undefined,
      line = all.flatMap((o) => o.own),
      total = line.reduce((v, l) => v + l.long, 0),
      middle = line.reduce<Point>((v, l) => add(v, l.at, l.long / total), [0, 0, 0]),
      whole = beam && line.every((l) => length(sub(l.at, middle)) < 0.8 * Math.max(...beam.size)) ? { line, at: middle } : undefined;
    for (const { own, x } of all) {
      join(x, nearOn(p, x), nearOn(q, x), "along their weld", undefined, whole ? line : own);
      if (way) Object.assign(joints.at(-1)!, { stretch: { way, straight }, whole });
    }
    return true;
  };
  /** A lump, where its surface touches its neighbor's. */
  const whereTouching: Way = (c, p, q, join) => {
    const [a, b] = [p.name, q.name];
    // A lump and its neighbor join where their surfaces touch
    const x = found.touch(`${a} ${b}`)?.at;
    if (!x && c.meet) return false;
    if (!x)
      throw new Fault(
        c.line,
        `${a} and ${b} don't touch. If something joins them, name its place, as in: connect ${a} to ${b} at SCREW: pinned.`,
      );
    join(x, nearOn(p, x), nearOn(q, x));
    return true;
  };
  /** Two beams, where their lines come closest. One that ends in the other is trimmed to where it comes out. */
  const whereClosest: Way = (c, p, q, join) => {
    const [a, b] = [p.name, q.name];
    if (p.kind !== "beam" || q.kind !== "beam")
      throw new Fault(
        c.line,
        `Say where the ${p.kind !== "beam" ? p.kind : q.kind} is held, as in: connect ${a} to ${b} at SCREW: pinned, or connect ${a} to ${b} along: rigid.`,
      );
    const slack = 0.25 * Math.max(...p.size, ...q.size);
    if (c.meet && beyond(p, q, slack)) return false;
    // Where the two lines come closest.
    const tried = Array.from({ length: 201 }, (_, i) => {
        const s = (p.beam.long * i) / 200;
        return { s, ...q.beam.near(p.beam.at(s)) };
      }),
      least = Math.min(...tried.map((o) => o.d)),
      // One sleeved in the other, or side by side, is as near all along: then it's the middle of that stretch, and not wherever rounding puts it
      even = tried.filter((o) => o.d < least + 0.01);
    let best = even[even.length >> 1];
    for (let w = even.length > 2 ? 0 : p.beam.long / 200; w > 0.01; w /= 2)
      for (const s of [best.s - w, best.s + w])
        if (s >= 0 && s <= p.beam.long) {
          const o = q.beam.near(p.beam.at(s));
          if (o.d < best.d) best = { s, ...o };
        }
    if (c.meet) {
      const r = sub(p.beam.at(best.s), q.beam.at(best.t)),
        l = length(r),
        d = l > 1e-6 ? unit(r) : [0, 0, 1];
      if (
        l -
          q.beam.reaches(best.t, d) -
          p.beam.reaches(
            best.s,
            d.map((v) => -v),
          ) >
        0.25 * Math.max(...p.size, ...q.size)
      )
        return false;
    }
    const start = best.s < p.beam.long / 2,
      inside = (s: number) => {
        const x = p.beam.at(s),
          o = q.beam.near(x),
          r = sub(x, q.beam.at(o.t));
        return length(r) < q.beam.reaches(o.t, unit(r)) + 1e-6;
      };
    let s = best.s;
    const edge = Math.min(best.s, p.beam.long - best.s),
      most = q.beam.reaches(best.t, p.beam.way(best.s)) * 2 + 1;
    if (edge < Math.max(most, p.beam.long * 0.12)) {
      // it ends in the other part, so its beam starts where it comes out
      const step = p.beam.long / 1000,
        go = start ? 1 : -1;
      let moved = 0;
      s = start ? 0 : p.beam.long;
      while (inside(s) && moved < p.beam.long * 0.4) {
        s += go * step;
        moved += step;
      }
      if (moved > 0) {
        if (start) p.from = Math.max(p.from, s);
        else p.to = Math.min(p.to, s);
        const v = q.beam.way(best.t);
        q.filled.push([
          best.t,
          Math.max(
            p.beam.reaches(s, v),
            p.beam.reaches(
              s,
              v.map((e) => -e),
            ),
          ) + 2,
        ]);
      } else s = best.s;
    }
    const t = q.beam.near(p.beam.at(s)).t,
      r = sub(p.beam.at(s), q.beam.at(t)),
      l = length(r),
      far = q.beam.reaches(t, unit(r));
    const gap =
      l -
      far -
      p.beam.reaches(
        s,
        unit(r).map((v) => -v),
      );
    if (gap > Math.max(...p.size, ...q.size))
      throw new Fault(
        c.line,
        `${a} and ${b} don't meet: there's a ${gap.toFixed(0)} mm gap between them. If something joins them across it, name its place with at.`,
      );
    if (gap > 0.25 * Math.max(...p.size, ...q.size))
      warnings.push(`${a} and ${b} are joined across a ${gap.toFixed(0)} mm gap. Check that they really meet.`);
    join(add(q.beam.at(t), unit(r), Math.min(l, far)), s, t);
    return true;
  };
  for (const c of connects) {
    // Nothing that's ignored is in a group. By its own name, it's a mistake
    const own = (w: string) => ((all) => all.filter((n) => (all.length < 2 && !w.includes("*")) || !ignored.has(n)))(find(w, c.line)),
      A = c.a.flatMap(own),
      B = c.b.flatMap(own);
    // Where a name stands for several, only those that meet are joined
    c.meet ||= [...c.a, ...c.b].some((w) => find(w, c.line).length > 1) || (A.length > 1 && B.length > 1);
    if (c.joint) {
      const lost = [...A, ...B].find((n) => !parts.has(n));
      if (lost) throw new Fault(c.line, `${lost} is ignored, so nothing can connect to it.`);
      for (const o of pivots(c, c.joint)) swivel(c, o, A, B);
      continue;
    }
    const hit = new Set<string>(),
      both = new Set<string>(); // with the same parts on both sides, each pair counts once
    for (const a of A)
      for (const b of B) {
        if (a === b || both.has(`${b} ${a}`)) continue;
        both.add(`${a} ${b}`);
        const [p, q] = [a, b].map(
          (n) =>
            parts.get(n) ??
            (() => {
              throw new Fault(
                c.line,
                `${n} is ignored, so nothing can connect to it. To join two parts at a fastener, use at: connect ${a} to ${b} at ${n}: pinned.`,
              );
            })(),
        );
        const join = joiner(c, p, q);
        const has = (kind: Part["kind"]) => p.kind === kind || q.kind === kind;
        const meets = c.bolted
          ? byBolts(c, p, q, join)
          : c.places
            ? atPlaces(c, c.places, p, q, join, A, B)
            : c.along
              ? allAlong(c, p, q, join)
              : ((c.welded ? sideBySide(c, p, q, join) : undefined) ??
                (c.welded && has("plate") ? alongWeld : !has("plate") && has("block") ? whereTouching : whereClosest)(c, p, q, join));
        if (!meets) continue;
        hit.add(a);
        if (A.includes(b)) hit.add(b);
      }
    // Each copy, or each part that's named, has to meet something. A weldment's own pieces don't all have to
    if (c.meet && !c.places)
      for (const [one, own] of things(c.a, c.line))
        if (own.some((n) => !ignored.has(n)) && !own.some((n) => hit.has(n)))
          throw new Fault(c.line, `${one} doesn't meet any of ${c.b.join(", ")}.`);
  }
  if (far.length) throw new Fault(far[0].line, far.map((f, i) => (i ? `line ${f.line}: ${f.message}` : f.message)).join("\n  "));
  for (const j of joints) {
    j.a.links++;
    j.b.links++;
  }

  return joints;
}

/** How stiff a part is where it's joined: what a rigid joint has to beat. */
export const stiff = (p: Part, t: number) => {
  if (p.kind === "block") {
    const L = p.plate.size;
    return { pull: p.material.E * L * 10, bend: p.material.E * L ** 3 };
  }
  if (p.kind === "plate") {
    const h = p.plate.typical,
      a = p.plate.size;
    return { pull: p.material.E * h * RIGID, bend: p.material.E * h ** 3 * RIGID * (a / h) };
  }
  const f = p.beam.section(clamp(p, t))!,
    I = Math.max(f.uu, f.vv),
    d = Math.sqrt(f.A);
  return { pull: (p.material.E * f.A * RIGID) / d, bend: (p.material.E * I * RIGID) / d };
};
/** Each joint as six springs in a set of axes, for the solver. Those that only push are `oneway`, and `lock` is what holds one that moves, where the pose puts it. */
export function sprung(joints: Joint[], { nodes }: Pieces, up: Point): Made[] {
  /**
   * Several bolts through the same two parts hold them by their places, each with no more than a push or a pull. Two leave them free to turn about the line between
   * them, which only the faces that they clamp can stop. Gives that line, or nothing if there are three or more that aren't on one line.
   */
  const between = new Map<string, Joint[]>();
  for (const j of joints)
    if (j.bolted) {
      const k = `${j.a.name} ${j.b.name} ${j.on}`;
      between.set(k, [...(between.get(k) ?? []), j]);
    }
  const several = (j: Joint) => {
    const all = (j.bolted && between.get(`${j.a.name} ${j.b.name} ${j.on}`)) || [],
      far = all.reduce((a, b) => (length(sub(b.x, all[0].x)) > length(sub(a.x, all[0].x)) ? b : a), all[0]),
      row = all.length > 1 && length(sub(far.x, all[0].x)) > 1 && unit(sub(far.x, all[0].x));
    if (!row) return undefined;
    // One of them stands for the faces, or they'd fight each other over how the parts twist in between
    return {
      faces: j === all[0],
      row: all.every((o) => length(cross(sub(o.x, all[0].x), row)) < 0.05 * length(sub(far.x, all[0].x))) && row,
    };
  };
  /** Which way two beams push each other: square to both where they cross, or else square to the flat side that's nearest to the way between them. */
  const faced = ({ a, s, b, t }: Joint, gap: Point) => {
    if (a.kind !== "beam" || b.kind !== "beam") return unit(gap);
    const across = cross(a.beam.way(s), b.beam.way(t));
    if (length(across) > 0.3) return unit(across);
    const sides = [a.beam.section(clamp(a, s))!, b.beam.section(clamp(b, t))!].flatMap((c) => (flat(c) ? [c.u, c.v] : [])),
      near = (n: Point) => Math.abs(dot(unit(gap), n));
    return sides.length ? sides.reduce((p, n) => (near(n) > near(p) ? n : p)) : unit(gap);
  };
  return joints.map((j): Made => {
    if (j.bears) {
      // pushes one way only, along the plate's thickness or the line between the two
      const [p, q] = [nodes[j.a.node(j.s)], nodes[j.b.node(j.t)]],
        gap = sub(p, q),
        sheet = [j.a, j.b].find((o) => o.kind === "plate");
      let n = j.push ?? (sheet ? sheet.plate.W : faced(j, gap));
      if (!j.push) {
        if (Math.abs(dot(gap, n)) < 0.1)
          throw new Fault(j.line, `I can't tell which way ${j.b.name} pushes ${j.a.name}. Say so, as in: bears along z.`);
        if (dot(gap, n) < 0) n = n.map((v) => -v);
      }
      const y = unit(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0])),
        k = [Math.max(stiff(j.a, j.s).pull, stiff(j.b, j.t).pull), 0, 0, 0, 0, 0];
      return { ends: [j.a.node(j.s), j.b.node(j.t)], at: j.x, axes: [n, y, cross(n, y)], k, oneway: true, joint: j };
    }
    const x = j.a.kind === "beam" ? unit(j.a.beam.way(j.s)) : j.b.kind === "beam" ? unit(j.b.beam.way(j.t)) : j.a.plate.W;
    let y = unit(cross(j.slides[0] ?? up, x));
    if (length(cross(j.slides[0] ?? up, x)) < 0.05) y = unit(cross([0, 1, 0.01], x));
    let axes = [x, y, cross(x, y)];
    const loose = j.slides;
    if (loose.length) {
      const a = loose[0],
        b = unit(
          loose[1]
            ? sub(
                loose[1],
                a.map((v) => v * dot(a, loose[1])),
              )
            : Math.abs(a[2]) < 0.9
              ? cross(a, [0, 0, 1])
              : cross(a, [1, 0, 0]),
        );
      axes = [a, b, cross(a, b)];
    }
    const bolts = several(j);
    if (bolts?.row) {
      const v = unit(cross(bolts.row, Math.abs(bolts.row[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
      axes = [bolts.row, v, cross(bolts.row, v)];
    }
    if (j.stretch) {
      // Each stretch of a weld is only pushed and pulled, and its place makes the moments. Along one straight line, that leaves it free to fold
      const { way, straight } = j.stretch,
        v = unit(cross(way, Math.abs(way[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
        both = [stiff(j.a, j.s), stiff(j.b, j.t)],
        pull = Math.max(...both.map((o) => o.pull)),
        bend = straight ? Math.max(...both.map((o) => o.bend)) : 0;
      return { ends: [j.a.node(j.s), j.b.node(j.t)], at: j.x, axes: [way, v, cross(way, v)], k: [pull, pull, pull, bend, 0, 0], joint: j };
    }
    if (j.hinge) {
      const h = j.hinge,
        v = unit(cross(h, Math.abs(h[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
      axes = [h, v, cross(h, v)];
    }
    const [p, q] = [stiff(j.a, j.s), stiff(j.b, j.t)],
      pull = Math.max(p.pull, q.pull),
      bend = Math.max(p.bend, q.bend),
      line = j.a.kind === "beam" && !loose.length;
    const turn = Math.min(j.turns, bend),
      slide = (a: Point) => (loose.some((d) => Math.abs(dot(d, a)) > 0.999) ? 0 : pull);
    if (j.pivot) {
      const { does, frame, many, first } = j.pivot,
        z = frame.z,
        v = unit(cross(z, Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
        turn = many ? 0 : bend;
      const k =
        does === "slides"
          ? [0, pull, pull, first ? bend : 0, turn, turn]
          : [first || does === "any" ? pull : 0, pull, pull, 0, ...(does === "any" ? [0, 0] : [turn, turn])];
      return {
        ends: [j.a.node(j.s), j.b.node(j.t)],
        at: j.x,
        axes: [z, v, cross(z, v)],
        k,
        joint: j,
        lock: { d: does === "slides" ? 0 : 3, k: does === "slides" ? pull : bend },
      };
    }
    const k = j.hinge
      ? [...axes.map(slide), 0, bend, bend]
      : bolts
        ? [pull, pull, pull, bolts.row && bolts.faces ? bend : 0, 0, 0]
        : [loose[0] ? 0 : pull, loose[1] ? 0 : pull, pull, j.pinned && line ? bend : turn, turn, turn];
    return { ends: [j.a.node(j.s), j.b.node(j.t)], at: j.x, axes, k, joint: j };
  });
}
