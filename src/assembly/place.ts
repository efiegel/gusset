// Where every part of a design sits. Linkages that close on themselves are worked out by nudging their free joints.
import { cross, dot, add, size, times, type Point } from "../language/shapes.ts";
import { parse, type File } from "../language/parse.ts";
import { only } from "../language/names.ts";
import { drawn } from "../language/units.ts";
import { Mistakes } from "../language/mistakes.ts";
import { Fault, within } from "../language/words.ts";
import { readAssembly, type BoltAt, type Buy, type Link, type Overlap, type Ref, type Spring } from "../language/assembly.ts";
import { readPart, type Part, type Size } from "../language/part.ts";
import { readWeldment } from "../language/weldment.ts";
import { out, type Frame } from "../language/evaluate.ts";

/** Where a design starts. */
export const ENTRIES = ["main.asm", "main.part", "main.weld"];
/** Files by name, such as "arm.part", with their text. */
export type Files = Record<string, string>;
export type Placed = {
  name: string;
  file: string;
  part: Part;
  at: Frame;
  /** Turned over across this direction, before it's placed. */ mirror?: Point;
  /** Its name in the weldment that it's a piece of, and how far a repeated one was moved there. */ piece?: { name: string; by?: Point };
};
export type Joint = { name: string; does: "turns" | "slides"; at: number; limit?: [number, number]; free: boolean };
/** Where a joint is, in the pose that's asked for, and the way that it turns about or slides along. `driven` if something has to move it: the rest follow. */
export type Pivot = {
  name: string;
  does: "turns" | "slides" | "any";
  frame: Frame;
  driven: boolean;
  /** The part that it moves, and the one that it moves it on. */ moves: string;
  on: string;
};
/** Every place of one of a part's frames. Only the engine can find a hole's axis on a face. */
export type Find = (part: Part, frame: string) => Frame[];
/** A spring between two places, each on a part. */
export type Sprung = Spring & { name: string; a: End; b: End; why: string; line: number };
export type End = { part: string; at: Frame };

const START: Frame = { is: "frame", at: [0, 0, 0], z: [0, 0, 1], x: [1, 0, 0] },
  rad = Math.PI / 180;
const y = (f: Frame) => cross(f.z, f.x);
/** `b`, given in the axes of `a`, in the axes that `a` is in. */
export const inside = (a: Frame, b: Frame): Frame => ({
  is: "frame",
  at: add(a.at, out(a, b.at)),
  z: out(a, b.z),
  x: out(a, b.x),
});
const back = (f: Frame): Frame => {
  const v = y(f),
    to = (p: Point) => [dot(p, f.x), dot(p, v), dot(p, f.z)];
  return { is: "frame", at: times(to(f.at), -1), z: to([0, 0, 1]), x: to([1, 0, 0]) };
};
const move = (l: Link, q: number, turn: Point): Frame =>
  l.does === "any"
    ? spun(turn)
    : l.does === "slides"
      ? { ...START, at: [0, 0, q] }
      : l.does === "turns"
        ? { ...START, x: [Math.cos(q * rad), Math.sin(q * rad), 0] }
        : START;
/** Turned about a direction, by its length in radians. */
function spun(turn: Point): Frame {
  const a = size(turn);
  if (a < 1e-12) return START;
  const n = times(turn, 1 / a),
    by = (v: Point) => add(add(times(v, Math.cos(a)), cross(n, v), Math.sin(a)), n, dot(n, v) * (1 - Math.cos(a)));
  return { ...START, z: by([0, 0, 1]), x: by([1, 0, 0]) };
}
const FACING: Frame = { is: "frame", at: [0, 0, 0], z: [0, 0, -1], x: [1, 0, 0] };

/** One place of a part. `top` is the thing in this assembly that it's in. */
type Spot = { top: string; part: string; f: Frame };
const wrong = (line: number, message: string): never => {
  throw new Fault(line, message);
};
/** A size set by the file above takes that file's reason. */
const because = <T extends { sizes: Size[] }>(a: T, whys: Record<string, string>): T => {
  for (const s of a.sizes) s.why = whys[s.name] || s.why;
  return a;
};

const empty = (): Built => ({ parts: [], joints: [], pivots: [], frames: new Map(), buys: [], bolts: [], springs: [], overlaps: [] });
type Built = {
  parts: Placed[];
  joints: Joint[];
  pivots: Pivot[];
  frames: Map<string, Frame[]>;
  buys: Buy[];
  bolts: BoltAt[];
  overlaps: Overlap[];
  springs: Sprung[];
};

export function place(
  files: Files,
  main: string,
  find: Find,
  pose: Record<string, number> = {},
  // Makes a part's solid, so that a shape the engine can't make is found with the other mistakes
  make: (part: Part) => void = () => {},
): { parts: Placed[]; joints: Joint[]; pivots: Pivot[]; buys: Buy[]; bolts: BoltAt[]; springs: Sprung[]; overlaps: Overlap[] } {
  const parsed = new Map<string, File>(),
    text = (name: string) => parsed.get(name) ?? parsed.set(name, parse(files[name], true)).get(name)!;
  /** Copies with the same sizes are read once. */
  const alike = new Map<string, Built>();
  const one = (name: string, given: Record<string, number>, whys: Record<string, string>, at: Record<string, number>): Built =>
    within(name, () => {
      const file = text(name);
      if (file.kind === "assembly") return whole(name, given, whys, at);
      const key = JSON.stringify([name, given, whys]),
        have = alike.get(key);
      if (have) return have;
      if (file.kind === "weldment") {
        const w = because(readWeldment(file, given), whys),
          places = (list: (typeof w.frames)[string], k: string) =>
            list.flatMap((f) => {
              if (!("piece" in f)) return [f];
              const { part, by = [0, 0, 0] } = w.pieces.find((o) => o.name === f.piece)!;
              return find(part, k).map((o) => ({ ...o, at: add(o.at, by) }));
            }),
          made: Built = { ...empty(), frames: new Map(Object.entries(w.frames).map(([k, f]) => [k, places(f, k)])) },
          // Its points stand on a skeleton with the weldment's name, so that hook.bolts is a place, whichever piece they're in
          own = Object.fromEntries(made.frames);
        if (Object.keys(own).length)
          made.parts.push({
            name: "",
            file: name,
            part: { ...readPart(`part "${w.title}"`), sizes: w.sizes, lets: w.lets, frames: own },
            at: START,
          });
        for (const { name: n, part, mirror, by } of w.pieces)
          made.parts.push({
            name: n,
            file: name,
            part: because(part, whys),
            at: by ? { ...START, at: by } : START,
            ...(mirror && { mirror }),
            piece: { name: n, by },
          });
        for (const { part } of w.pieces) make(part);
        alike.set(key, made);
        return made;
      }
      const part = because(readPart(file, given), whys);
      make(part);
      const frames = new Map(Object.keys(part.frames).map((k) => [k, find(part, k)]));
      const made: Built = { ...empty(), parts: [{ name: "", file: name, part, at: START }], frames };
      alike.set(key, made);
      return made;
    });
  const whole = (name: string, given: Record<string, number>, whys: Record<string, string>, pose: Record<string, number>): Built => {
    const source = text(name),
      wrongs = new Mistakes(),
      a = because(readAssembly(source, given, whys, wrongs), whys),
      mm = drawn(source.units)[1],
      built = new Map<string, Built>();
    const use = (u: (typeof a.uses)[number]) => {
      const file = ["part", "weld", "asm"].map((k) => `${u.file}.${k}`).find((f) => f in files);
      if (!file) throw new Fault(u.line, `There's no file called ${u.file}.part, ${u.file}.weld or ${u.file}.asm.`);
      // What a size is given is a plain number here. Only the other file knows whether it's a length, to turn into mm.
      const kinds = within(file, () => {
        const inner = text(file);
        return new Map((inner.kind === "assembly" ? readAssembly(inner) : readPart(inner)).sizes.map((s) => [s.name, s.kind]));
      });
      const sizes = Object.fromEntries(Object.entries(u.given).map(([k, v]) => [k, kinds.get(k) === "length" ? v * mm : v]));
      const names = u.copies ? Array.from({ length: u.copies }, (_, k) => `${u.name}[${k}]`) : [u.name];
      for (const n of names) {
        const below = Object.fromEntries(
          Object.entries(pose)
            .filter(([k]) => k.startsWith(n + "."))
            .map(([k, v]) => [k.slice(n.length + 1), v]),
        );
        const b = one(file, sizes, u.whys, below),
          m = u.mirror;
        if (m && !file.endsWith(".part") && !file.endsWith(".weld"))
          throw new Fault(u.line, "A part or a weldment can be mirrored, but not an assembly.");
        const over = (p: Point) => add(p, m!, -2 * dot(p, m!));
        built.set(
          n,
          m
            ? {
                ...b,
                parts: b.parts.map((p) => {
                  const n = p.mirror; // turned over twice is only turned round
                  if (!n) return { ...p, mirror: m };
                  const round = (v: Point) => over(add(v, n, -2 * dot(v, n)));
                  return { ...p, mirror: undefined, at: { ...START, z: round(START.z), x: round(START.x) } };
                }),
                frames: new Map(
                  [...b.frames].map(([k, list]) => [
                    k,
                    list.map((f): Frame => {
                      // A frame can't be turned over, only a part can. So one of its sides stays as it was: the one that the part is turned over along
                      const z = over(f.z),
                        x = over(f.x),
                        along = Math.abs(dot(f.x, m)) > Math.max(Math.abs(dot(y(f), m)), Math.abs(dot(f.z, m)));
                      return { is: "frame", at: over(f.at), z, x: along ? times(x, -1) : x };
                    }),
                  ]),
                ),
              }
            : b,
        );
      }
    };
    for (const u of a.uses) wrongs.try(() => use(u), [u.name]);
    /** Every place that a name means, in order: each part's own, part by part. */
    const placesOf = (r: Ref, line: number): Spot[] => {
      if (!r.part) return [{ top: "", part: "", f: r.moved }];
      const [, top, rest] = /^([\w*]+(?:\[[^\]]*\])?)\.?(.*)$/.exec(r.part)!,
        all = [...built].filter(([n]) => only(top, n));
      if (!all.length) throw new Fault(line, `There's no ${top}. Parts: ${[...built.keys()].join(", ")}.`);
      return all.flatMap(([n, b]) => {
        const keys = [...b.frames.keys()].filter((k) => only(rest ? `${rest}.${r.frame}` : r.frame, k));
        if (!keys.length)
          throw new Fault(
            line,
            `${rest ? `${n}.${rest}` : n} has no frame called ${r.frame}. It has ${[...b.frames.keys()].filter((k) => !k.includes(".")).join(", ") || "none"}.`,
          );
        const spots = keys.flatMap((k) =>
          b.frames.get(k)!.map((f) => ({ top: n, part: [n, ...k.split(".").slice(0, -1)].join("."), f: inside(f, r.moved) })),
        );
        if (r.which === undefined) return spots;
        return [spots[r.which] ?? wrong(line, `${n}.${r.frame} has ${spots.length} places, and the first is [0].`)];
      });
    };
    const said = (r: Ref[]) => (r[0].part ? `${r[0].part}.${r[0].frame}` : "the row"),
      several = (l: Spot[]) => new Set(l.map((s) => s.part)).size,
      count = (l: Spot[]) => `${l.length} place${l.length === 1 ? "" : "s"}${several(l) > 1 ? ` on ${several(l)} parts` : ""}`;
    /**
     * Two sides of a line, paired up. One part on one part goes by the first place of each. Where a side has several parts, equal counts pair in order,
     * and a single place goes with each of the others.
     */
    const paired = (one: Ref[], two: Ref[], line: number, sits = false): [Spot, Spot][] => {
      const A = one.flatMap((r) => placesOf(r, line)),
        B = two.flatMap((r) => placesOf(r, line)),
        firsts = (l: Spot[]) => l.filter((s, i) => l.findIndex((o) => o.part === s.part) === i);
      if (several(A) === 1 && several(B) === 1 && !(sits && !A[0].part && A.length > 1)) return [[A[0], B[0]]];
      const own = sits ? firsts(B) : B; // a part sits on one place
      if (sits && own.length > 1 && A.length === 1)
        throw new Fault(
          line,
          `${said(two)} is ${own.length} parts, and ${said(one)} is one place, so they'd all sit in the same spot. Give each a place of its own.`,
        );
      if (sits && own.length === 1 && A.length > 1)
        throw new Fault(line, `${said(one)} is ${count(A)}. Say which one ${said(two)} sits on, as in ${said(one)}[0].`);
      const [a, b] = [A, own].map((l, k) =>
        l.length !== [A, own][1 - k].length && firsts(l).length === firsts([A, own][1 - k]).length ? firsts(l) : l,
      );
      if (a.length === b.length) return a.map((s, i) => [s, b[i]]);
      if (a.length === 1) return b.map((s) => [a[0], s]);
      if (b.length === 1) return a.map((s) => [s, b[0]]);
      throw new Fault(line, `These don't pair up: ${said(one)} is ${count(a)}, and ${said(two)} is ${count(b)}.`);
    };
    const pairs = new Map<Link, [Spot, Spot][]>();
    for (const l of a.links)
      wrongs.try(
        () => pairs.set(l, paired(l.base, [l.moving], l.line, l.does === "holds")),
        [],
        [...l.base, l.moving].map((r) => r.part),
      );
    wrongs.end();
    for (const k of Object.keys(pose))
      if (k.includes(".") && ![...built].some(([n, b]) => b.joints.some((j) => `${n}.${j.name}` === k)))
        throw Error(
          `There's no joint called ${k}. Joints: ${[...a.links.flatMap((l) => l.name ?? []), ...[...built].flatMap(([n, b]) => b.joints.map((j) => `${n}.${j.name}`))].join(", ") || "none"}.`,
        );
    const ends = a.links.flatMap((l) =>
        pairs.get(l)!.map(([base, moving], i, all) => ({
          l: all.length > 1 && l.name ? { ...l, name: `${l.name}[${i}]` } : { ...l },
          base: base.f,
          moving: moving.f,
          on: base.top,
          its: moving.top,
          undo: back(moving.f),
          called: [base, moving].map((s, k) => `${s.part || "the design"}.${(k ? l.moving : l.base[0]).frame}`),
        })),
      ),
      links = ends.map((e) => e.l),
      /** A pose may set every copy of a joint at once. */ asks = (k: string, l: Link) => l.name !== undefined && only(k, l.name),
      wanted = (l: Link) => {
        const k = Object.keys(pose).find((k) => asks(k, l));
        return k === undefined ? undefined : pose[k];
      };
    /** How each ball joint stands. It has no angle that anyone sets: it follows. */
    const balls = new Map(links.filter((l) => l.does === "any" && !l.closes).map((l) => [l, [0, 0, 0]]));
    /** Where a joint puts the part that it moves, from where the part that it's on stands. */
    const put = ({ l, base, undo }: (typeof ends)[0], on: Frame, q: Map<Link, number>) => {
      const joint = inside(inside(on, base), move(l, q.get(l) ?? l.at, balls.get(l) ?? [0, 0, 0]));
      return inside(l.facing ? inside(joint, FACING) : joint, undo);
    };
    const lay = (q: Map<Link, number>) => {
      const at = new Map<string, Frame>([["", START]]),
        held = new Set(ends.filter((e) => !e.l.closes).map((e) => e.its)),
        first = [...built.keys()][0];
      if (!held.has(first)) at.set(first, START);
      for (let more = true; more;) {
        more = false;
        for (const e of ends) {
          const { l, on, its } = e;
          if (l.closes || at.has(its) || !at.has(on)) continue;
          at.set(its, put(e, at.get(on)!, q));
          more = true;
        }
      }
      return at;
    };
    const first = lay(new Map()),
      adrift = [...built.keys()].filter((n) => !first.has(n));
    if (adrift.length) {
      const on = new Map(ends.filter((e) => !e.l.closes).map((e) => [e.its, e.on])),
        chain = [adrift[0]];
      while (on.has(chain.at(-1)!) && !chain.slice(0, -1).includes(chain.at(-1)!)) chain.push(on.get(chain.at(-1)!)!);
      const end = chain.at(-1)!,
        // the likeliest slip: written the wrong way round, so that it places the part that was held already
        back = ends.find((e) => !e.l.closes && e.on === end && first.has(e.its));
      throw new Fault(
        a.uses.find((u) => /^\w+/.exec(adrift[0])![0] === u.name)!.line,
        `Nothing holds ${adrift.join(", ")}. ${
          back
            ? `${back.l.name ? `The joint ${back.l.name}` : `Line ${back.l.line}`} places ${back.its} from ${end}, but ${back.its} is held already. Turn it round: the second one named is the one that it places.`
            : chain.length < 2
              ? "Put it on something, or give it a joint."
              : chain.indexOf(end) < chain.length - 1
                ? `They're placed in a ring: ${chain.slice(chain.indexOf(end)).join(" on ")}. Write one of those joints with close in place of joint.`
                : `${chain.join(" is on ")}, which nothing holds. The second part in a joint or a put is the one that it places.`
        }`,
      );
    }
    // A part that two joints place, such as a table on two pairs of arms, stands where the first one puts it, and the second has to agree
    const again = ends.filter((e, k) => !e.l.closes && ends.slice(0, k).some((o) => !o.l.closes && o.its === e.its));
    const asked = links.filter((l) => wanted(l) !== undefined),
      q = new Map(links.map((l) => [l, l.at]));
    for (const k of Object.keys(pose))
      if (!k.includes(".") && !links.some((l) => asks(k, l)))
        throw Error(`There's no joint called ${k}. Joints: ${links.flatMap((l) => l.name ?? []).join(", ") || "none"}.`);
    const closing = ends.filter((e) => e.l.closes || again.includes(e)),
      free = links.filter((l) => l.free && !l.closes);
    /** Everything that closing the linkages may change. */
    const loose: { get: () => number; set: (v: number) => void }[] = [
      ...free.filter((l) => l.does !== "any").map((l) => ({ get: () => q.get(l)!, set: (v: number) => void q.set(l, v) })),
      ...[...balls.values()].flatMap((b) => [0, 1, 2].map((i) => ({ get: () => b[i], set: (v: number) => void (b[i] = v) }))),
    ];
    if (closing.length) {
      // Only what stirs, and leads to a joint that has to close, is laid again each time it's tried
      const from = new Map(ends.filter((e) => !e.l.closes && !again.includes(e)).map((e) => [e.its, e])),
        chain = (n: string): (typeof ends)[0][] => (from.has(n) ? [...chain(from.get(n)!.on), from.get(n)!] : []),
        stirs = (e: (typeof ends)[0]) => chain(e.its).some(({ l }) => l.free || l.does === "any" || asked.includes(l)),
        loop = [...new Set(closing.flatMap((e) => [...chain(e.on), ...chain(e.its)]))].filter(stirs),
        at = new Map(first);
      const gaps = () => {
        // each closing joint's ends must meet, with their axes in line
        for (const e of loop) at.set(e.its, put(e, at.get(e.on)!, q));
        return closing.flatMap(({ l, base, moving, on, its }) => {
          const p = inside(at.get(on)!, base),
            o = inside(at.get(its)!, moving),
            tilt = cross(p.z, times(o.z, l.facing ? -1 : 1)),
            off = add(o.at, p.at, -1);
          if (l.does === "any") return off;
          return [...(l.does === "slides" ? add(off, p.z, -dot(off, p.z)) : off), ...times(tilt, 100)];
        });
      };
      let now = gaps();
      const close = () => {
        now = gaps();
        for (let k = 0; k < 60 && size(now) > 1e-9; k++) {
          const slope = loose.map((l) => {
            const was = l.get();
            l.set(was + 1e-5);
            const g = gaps();
            l.set(was);
            return g.map((v, i) => (v - now[i]) / 1e-5);
          });
          const by = least(slope, times(now, -1)),
            was = loose.map((l) => l.get());
          let better = false;
          for (let step = 1; step > 1e-4 && !better; step /= 2) {
            loose.forEach((l, i) => l.set(was[i] + step * by[i]));
            const g = gaps();
            if ((better = size(g) < size(now))) now = g;
          }
          if (!better) {
            loose.forEach((l, i) => l.set(was[i]));
            break;
          }
        }
      };
      // Walk from the drawn pose to the one asked for: a jump could land on the linkage's mirror image, which it can't really reach
      const steps = Math.max(0, ...asked.map((l) => Math.abs(wanted(l)! - l.at) / (l.does === "slides" ? 20 : 3)));
      if (steps) close();
      for (let k = 1; k <= Math.max(1, Math.ceil(steps)); k++) {
        for (const l of asked) q.set(l, l.at + ((wanted(l)! - l.at) * k) / Math.max(1, Math.ceil(steps)));
        close();
      }
      if (size(now) > 1e-3) {
        // Say which end is furthest off, and what was allowed to move
        let from = 0;
        const off = closing.map(({ l, base, called, on, its }) => {
            const own = now.slice(from, (from += l.does === "any" ? 3 : 6)),
              side = l.does === "turns" ? dot(own.slice(0, 3) as Point, inside(at.get(on)!, base).z) : 0;
            return {
              name: called.join(" to "),
              line: l.line,
              placed: again.some((e) => e.l === l) ? ` Another joint places ${its} already.` : "",
              far: size(own.slice(0, 3) as Point),
              /** How much of that is along the pin. */ side,
              move: `Move ${called[0]} by [0, 0, ${+(side / mm).toPrecision(4)}] in its own axes`,
              lean: (Math.asin(Math.min(1, size(own.slice(3) as Point) / 100)) * 180) / Math.PI,
            };
          }),
          worst = off.reduce((a, b) => (b.far + b.lean > a.far + a.lean ? b : a)),
          follow = free.map((l) => l.name ?? "a joint with no name"),
          // Parts stacked on a pin with a washer or a plate forgotten: no joint could ever close that
          beside = worst.lean <= 0.1 && Math.abs(worst.side) > 0.99 * worst.far,
          lean = `${worst.lean.toFixed(1)} deg out of line`,
          misfit =
            worst.far < 1e-3
              ? `meet, but their axes stay ${lean}`
              : `stays ${+(worst.far / mm).toPrecision(3)} ${source.units} apart${worst.lean > 0.1 ? `, and its axes ${lean}` : ""}${beside ? `, all of it along the pin, where turning can't help. ${worst.move}, and they meet` : ""}`;
        throw new Fault(
          worst.line,
          `This linkage can't close here: ${worst.name} ${misfit}. ${
            follow.length ? `Only ${follow.join(", ")} can follow` : "No joint can follow"
          }: the rest stay as they're written. Mark each one that has to give with free: true.${worst.placed}`,
        );
      }
    }
    for (const l of asked) q.set(l, wanted(l)!);
    // An angle that was followed all the way round is the same one
    for (const l of free) if (l.does === "turns" && Math.abs(q.get(l)!) > 360) q.set(l, q.get(l)! % 360);
    const at = lay(q);
    const all: Built = { ...empty(), buys: [...a.buys], bolts: [...a.bolts], overlaps: [...a.overlaps] };
    for (const [n, b] of built) {
      const here = at.get(n)!;
      all.buys.push(...b.buys);
      all.overlaps.push(...b.overlaps.map((o) => ({ ...o, a: `${n}.${o.a}`, b: `${n}.${o.b}` })));
      all.bolts.push(
        ...b.bolts.map((o) => ({ ...o, name: `${n}.${o.name}`, at: o.at.map((r) => ({ ...r, part: r.part ? `${n}.${r.part}` : n })) })),
      );
      all.springs.push(
        ...b.springs.map((o) => ({
          ...o,
          name: `${n}.${o.name}`,
          a: { part: `${n}.${o.a.part}`, at: inside(here, o.a.at) },
          b: { part: `${n}.${o.b.part}`, at: inside(here, o.b.at) },
        })),
      );
      all.parts.push(...b.parts.map((p) => ({ ...p, name: p.name ? `${n}.${p.name}` : n, at: inside(here, p.at) })));
      for (const [k, l] of b.frames)
        all.frames.set(
          `${n}.${k}`,
          l.map((f) => inside(here, f)),
        );
      all.joints.push(...b.joints.map((j) => ({ ...j, name: `${n}.${j.name}` })));
      all.pivots.push(
        ...b.pivots.map((j) => ({
          ...j,
          name: `${n}.${j.name}`,
          frame: inside(here, j.frame),
          moves: `${n}.${j.moves}`,
          on: `${n}.${j.on}`,
        })),
      );
    }
    for (const [k, list] of Object.entries(a.frames))
      all.frames.set(
        k,
        list.flatMap((r) => placesOf(r, 1)).map((s) => inside(at.get(s.top)!, s.f)),
      );
    for (const s of a.springs) {
      const list = paired([s.a], [s.b], s.line),
        end = (o: Spot): End => ({ part: o.part, at: inside(at.get(o.top)!, o.f) });
      list.forEach(([x, z], i) => all.springs.push({ ...s, name: list.length > 1 ? `${s.name}[${i}]` : s.name, a: end(x), b: end(z) }));
    }
    for (const { l, base, on, its: moves } of ends)
      if (l.name && l.does !== "holds")
        all.pivots.push({
          name: l.name,
          does: l.does,
          frame: inside(at.get(on)!, base),
          driven: !!l.limit && !l.free && !l.closes,
          moves,
          on,
        });
    for (const l of links)
      if (l.name && (l.does === "turns" || l.does === "slides") && !l.closes)
        all.joints.push({
          name: l.name,
          does: l.does,
          at: q.get(l)!,
          ...(l.limit && { limit: l.limit }),
          free: l.free,
        });
    return all;
  };
  const { parts, ...rest } = one(main, {}, {}, pose);
  return { parts: parts.map((p) => ({ ...p, name: p.name || "main" })), ...rest };
}

/** The smallest change that comes closest to `want`, for columns `a`. */
function least(a: number[][], want: number[]): number[] {
  const n = a.length,
    m = a.map((c, i) => [...a.map((d, j) => dot(c, d) + (i === j ? 1e-9 : 0)), dot(c, want)]);
  for (let i = 0; i < n; i++) {
    const p = m.slice(i).reduce((b, r, k) => (Math.abs(r[i]) > Math.abs(m[b][i]) ? k + i : b), i);
    [m[i], m[p]] = [m[p], m[i]];
    for (let r = 0; r < n; r++)
      if (r !== i) {
        const f = m[r][i] / m[i][i];
        for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c];
      }
  }
  return m.map((r, i) => r[n] / r[i]);
}
