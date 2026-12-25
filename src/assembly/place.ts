// Where every part of a design sits. Linkages that close on themselves are worked out by nudging their free joints.
import { cross, dot, add, size, times, type Point } from "../language/shapes.ts";
import { parse, type File } from "../language/parse.ts";
import { Fault, UNITS } from "../language/words.ts";
import { readAssembly, type BoltAt, type Buy, type Link } from "../language/assembly.ts";
import { readPart, type Part, type Size } from "../language/part.ts";
import { readWeldment } from "../language/weldment.ts";
import { out, type Axis, type Frame } from "../language/evaluate.ts";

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
};
export type Joint = { name: string; does: "turns" | "slides"; at: number; limit?: [number, number]; free: boolean };
/** Finds the frame of a hole's axis on a face, which only the engine can. */
export type FindAxis = (part: Part, axis: Axis) => Frame;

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
  const to = (p: Point) => [dot(p, f.x), dot(p, y(f)), dot(p, f.z)];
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

/** A size set by the file above takes that file's reason. */
const because = <T extends { sizes: Size[] }>(a: T, whys: Record<string, string>): T => {
  for (const s of a.sizes) s.why = whys[s.name] || s.why;
  return a;
};

type Built = { parts: Placed[]; joints: Joint[]; frames: Map<string, Frame>; buys: Buy[]; bolts: BoltAt[] };

export function place(
  files: Files,
  findAxis: FindAxis,
  pose: Record<string, number> = {},
): { parts: Placed[]; joints: Joint[]; buys: Buy[]; bolts: BoltAt[] } {
  const main = ENTRIES.find((f) => f in files);
  if (!main) throw Error("A design needs a main.asm, or a main.part or main.weld.");
  /** Reads a file. A mistake in it says which file it's in. */
  const read = <T>(name: string, work: () => T): T => {
    try {
      return work();
    } catch (e) {
      throw e instanceof Fault && !e.message.startsWith("In ") ? new Fault(e.line, `In ${name}, line ${e.line}: ${e.message}`) : e;
    }
  };
  const parsed = new Map<string, File>(),
    text = (name: string) => parsed.get(name) ?? parsed.set(name, parse(files[name])).get(name)!;
  /** Copies with the same sizes are read once. */
  const alike = new Map<string, Built>();
  const one = (name: string, given: Record<string, number>, whys: Record<string, string>, at: Record<string, number>): Built =>
    read(name, () => {
      const file = text(name);
      if (file.kind === "assembly") return whole(name, given, whys, at);
      const key = JSON.stringify([name, given, whys]),
        have = alike.get(key);
      if (have) return have;
      if (file.kind === "weldment") {
        const w = because(readWeldment(file, given), whys),
          made: Built = { parts: [], joints: [], frames: new Map(Object.entries(w.frames)), buys: [], bolts: [] };
        // Its own points stand on a skeleton with the weldment's name
        if (made.frames.size)
          made.parts.push({
            name: "",
            file: name,
            part: { ...readPart(`part "${w.title}"`), sizes: w.sizes, frames: w.frames },
            at: START,
          });
        for (const { name: n, part, mirror } of w.pieces) {
          made.parts.push({ name: n, file: name, part: because(part, whys), at: START, ...(mirror && { mirror }) });
          for (const [k, f] of Object.entries(part.frames)) if (!mirror) made.frames.set(k, f.is === "axis" ? findAxis(part, f) : f);
        }
        alike.set(key, made);
        return made;
      }
      const part = because(readPart(file, given), whys),
        frames = new Map(Object.entries(part.frames).map(([k, f]) => [k, f.is === "axis" ? findAxis(part, f) : f]));
      const made: Built = { parts: [{ name: "", file: name, part, at: START }], joints: [], frames, buys: [], bolts: [] };
      alike.set(key, made);
      return made;
    });
  const whole = (name: string, given: Record<string, number>, whys: Record<string, string>, pose: Record<string, number>): Built => {
    const source = text(name),
      a = because(readAssembly(source, given, whys), whys),
      mm = UNITS[source.units][1],
      built = new Map<string, Built>();
    for (const u of a.uses) {
      const file = ["part", "weld", "asm"].map((k) => `${u.file}.${k}`).find((f) => f in files);
      if (!file) throw new Fault(u.line, `There's no file called ${u.file}.part, ${u.file}.weld or ${u.file}.asm.`);
      // What a size is given is a plain number here. Only the other file knows whether it's a length, to turn into mm.
      const kinds = read(file, () => {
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
                frames: new Map([...b.frames].map(([k, f]) => [k, { is: "frame", at: over(f.at), z: over(f.z), x: over(f.x) }])),
              }
            : b,
        );
      }
    }
    const frameOf = (r: Link["base"], line: number): Frame => {
      if (!r.part) return r.moved;
      const [, top, rest] = /^(\w+(?:\[\d+\])?)\.?(.*)$/.exec(r.part)!,
        b = built.get(top) ?? built.get(`${top}[0]`);
      if (!b) throw new Fault(line, `There's no ${top}. Parts: ${[...built.keys()].join(", ")}.`);
      const f = b.frames.get(rest ? `${rest}.${r.frame}` : r.frame);
      if (!f)
        throw new Fault(
          line,
          `${r.part} has no frame called ${r.frame}. It has ${[...b.frames.keys()].filter((k) => !k.includes(".")).join(", ") || "none"}.`,
        );
      return inside(f, r.moved);
    };
    const top = (r: Link["base"]) => /^\w+(?:\[\d+\])?/.exec(r.part)?.[0] ?? "",
      ends = a.links.map((l) => ({ l, base: frameOf(l.base, l.line), moving: frameOf(l.moving, l.line) }));
    /** How each ball joint stands. It has no angle that anyone sets: it follows. */
    const balls = new Map(a.links.filter((l) => l.does === "any" && !l.closes).map((l) => [l, [0, 0, 0]]));
    const lay = (q: Map<Link, number>) => {
      const at = new Map<string, Frame>([["", START]]),
        held = new Set(ends.filter((e) => !e.l.closes).map((e) => top(e.l.moving))),
        first = [...built.keys()][0];
      if (!held.has(first)) at.set(first, START);
      for (let more = true; more;) {
        more = false;
        for (const { l, base, moving } of ends) {
          if (l.closes || at.has(top(l.moving)) || !at.has(top(l.base))) continue;
          const joint = inside(inside(at.get(top(l.base))!, base), move(l, q.get(l) ?? l.at, balls.get(l) ?? [0, 0, 0]));
          at.set(top(l.moving), inside(l.facing ? inside(joint, FACING) : joint, back(moving)));
          more = true;
        }
      }
      return at;
    };
    const asked = a.links.filter((l) => l.name !== undefined && l.name in pose),
      q = new Map(a.links.map((l) => [l, l.at]));
    for (const k of Object.keys(pose))
      if (!k.includes(".") && !a.links.some((l) => l.name === k))
        throw Error(`There's no joint called ${k}. Joints: ${a.links.flatMap((l) => l.name ?? []).join(", ") || "none"}.`);
    const closing = ends.filter((e) => e.l.closes),
      free = a.links.filter((l) => l.free && !l.closes);
    /** Everything that closing the linkages may change. */
    const loose: { get: () => number; set: (v: number) => void }[] = [
      ...free.filter((l) => l.does !== "any").map((l) => ({ get: () => q.get(l)!, set: (v: number) => void q.set(l, v) })),
      ...[...balls.values()].flatMap((b) => [0, 1, 2].map((i) => ({ get: () => b[i], set: (v: number) => void (b[i] = v) }))),
    ];
    if (closing.length) {
      const gaps = () => {
        // each closing joint's ends must meet, with their axes in line
        const at = lay(q);
        return closing.flatMap(({ l, base, moving }) => {
          const p = inside(at.get(top(l.base))!, base),
            o = inside(at.get(top(l.moving))!, moving),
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
      const steps = Math.max(0, ...asked.map((l) => Math.abs(pose[l.name!] - l.at) / (l.does === "slides" ? 20 : 3)));
      if (steps) close();
      for (let k = 1; k <= Math.max(1, Math.ceil(steps)); k++) {
        for (const l of asked) q.set(l, l.at + ((pose[l.name!] - l.at) * k) / Math.max(1, Math.ceil(steps)));
        close();
      }
      if (size(now) > 1e-3)
        throw new Fault(closing[0].l.line, `This linkage can't close here: its ends stay ${size(now).toFixed(2)} mm apart.`);
    }
    for (const l of asked) q.set(l, pose[l.name!]);
    const at = lay(q),
      adrift = [...built.keys()].filter((n) => !at.has(n));
    if (adrift.length)
      throw new Fault(
        a.uses.find((u) => adrift[0].startsWith(u.name))!.line,
        `Nothing holds ${adrift.join(", ")}. Put it on something, or give it a joint.`,
      );
    const all: Built = { parts: [], joints: [], frames: new Map(), buys: [...a.buys], bolts: [...a.bolts] };
    for (const [n, b] of built) {
      const here = at.get(n)!;
      all.buys.push(...b.buys);
      all.bolts.push(...b.bolts.map((o) => ({ ...o, name: `${n}.${o.name}`, at: { ...o.at, part: o.at.part ? `${n}.${o.at.part}` : n } })));
      all.parts.push(...b.parts.map((p) => ({ ...p, name: p.name ? `${n}.${p.name}` : n, at: inside(here, p.at) })));
      for (const [k, f] of b.frames) all.frames.set(`${n}.${k}`, inside(here, f));
      all.joints.push(...b.joints.map((j) => ({ ...j, name: `${n}.${j.name}` })));
    }
    for (const [k, r] of Object.entries(a.frames)) all.frames.set(k, inside(at.get(top(r))!, frameOf(r, 1)));
    for (const l of a.links)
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
  const { parts, joints, buys, bolts } = one(main, {}, {}, pose);
  return { parts: parts.map((p) => ({ ...p, name: p.name || p.part.title })), joints, buys, bolts };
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
