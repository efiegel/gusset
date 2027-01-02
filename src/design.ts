// A design in a folder: open it, change its sizes, and build it. Everything else starts here.
import { existsSync, readdirSync } from "node:fs";
import { deserialize, serialize } from "node:v8";
import { ENTRIES, place, type Files, type Joint, type Pivot, type Placed, type Sprung } from "./assembly/place.ts";
import { hash, load, save } from "./cache.ts";
import { entryOf, folderOf, text } from "./files.ts";
import { shelf } from "./handbook/shelf.ts";
import { engine } from "./geometry/engine.ts";
import { facts, welded, type Mesh, type SolidFacts } from "./geometry/solid.ts";
import type { Frame } from "./language/evaluate.ts";
import type { Part, Size } from "./language/part.ts";
import { readPart } from "./language/part.ts";
import { readAssembly, type BoltAt, type Buy, type Overlap } from "./language/assembly.ts";
import { Mistakes } from "./language/mistakes.ts";
import { matches } from "./language/names.ts";
import { like, parse } from "./language/parse.ts";
import { within } from "./language/words.ts";
import { add, cross, dot, type Point } from "./language/shapes.ts";

/** `units` is what its main file counts in, and `inches` whether its reports are in inches. */
export type Design = { folder: string; files: Files; entry: string; title: string; units: string; inches: boolean };
/** A part where it sits. `matrix` is 16 numbers, column by column, from the part's own axes to the design's. */
export type Body = {
  name: string;
  file: string;
  title: string;
  material: string | undefined;
  color: string | undefined;
  part: Part;
  key: string;
  grams: number;
  /** What its material breaks at, or yields at if that's all that's known, in MPa. */ breaks?: number;
  matrix: number[];
  mirrored: boolean;
  /** Its name in the weldment that it's a piece of, and how far a repeated one was moved there. */ piece?: { name: string; by?: Point };
  solid: SolidFacts;
  mesh: Mesh;
  /** A frame on a row of holes stands at each. */ frames: Record<string, Frame[]>;
};
export type Built = {
  bodies: Body[];
  skeletons: Body[];
  joints: Joint[];
  pivots: Pivot[];
  buys: Buy[];
  bolts: BoltAt[];
  /** Parts that share room on purpose. */ overlaps: Overlap[];
  springs: Sprung[];
  /** The main file's own sizes. */ sizes: Size[];
  /** What its lets come to. */ lets: Size[];
  problems: string[];
  /** Whether its reports are in inches. */ inches: boolean;
  /** What a bare number in its files is. */ units: string;
};

/** Which text a drawing or a review was made from, in seven letters: any change to a part, a weldment or an assembly gives another. Windows' line endings don't count. */
export const stamp = ({ entry, files }: Design) =>
  hash([
    entry,
    ...Object.keys(files)
      .sort()
      .map((f) => [f, files[f].replaceAll("\r\n", "\n")]),
  ]).slice(0, 7);
export const today = () => new Date().toLocaleDateString("en-CA");

export function openDesign(folder: string): Design {
  if (!existsSync(folder)) throw Error(`There's no ${folderOf(folder) === folder ? "folder" : "file"} called ${folder}.`);
  return fromFiles(
    Object.fromEntries(
      readdirSync(folderOf(folder))
        .filter((f) => /^[^.]+\.(part|weld|asm)$/.test(f))
        .map((f) => [f, text(folder, f)]),
    ),
    folder,
    entryOf(folder),
  );
}
export function fromFiles(files: Files, folder = ".", start?: string): Design {
  const entry = start ?? ENTRIES.find((f) => f in files);
  if (!entry) throw Error(`${folder} needs a main.asm, or a main.part or main.weld.`);
  const { title, units, show } = within(entry, () => parse(files[entry], true));
  return { folder, files, entry, title, units, inches: show === "in" };
}

/** With `wrongs`, a mistake elsewhere in the file is left for the build to tell, together with the other files'. */
const posesOf = ({ entry, files }: Design, wrongs?: Mistakes) =>
  entry.endsWith(".asm") ? within(entry, () => readAssembly(files[entry], {}, {}, wrongs).poses) : {};
/** Where joints are put: one of the design's own poses, "drawn", or words such as lid=90,slide=16in. A bare number is in degrees, or for a slide in the units of the design's reports. */
export function readPose(design: Design, words?: string): Record<string, number> | undefined {
  if (!words) return undefined;
  const wrongs = new Mistakes(),
    own = posesOf(design, wrongs);
  return Object.assign(
    {},
    ...words.split(",").map((one) => {
      const w = one.trim(),
        [, joint, value, unit] = /^([\w.[\]]+)\s*[=:]\s*(-?[\d.]+)\s*(mm|cm|m|in|ft|deg)?$/.exec(w) ?? [];
      if (joint) return { [joint]: Number(value) * (slides(design, joint) ? LONG[unit ?? (design.inches ? "in" : "mm")] : 1) };
      if (w === "drawn") return {};
      if (w in own) return own[w];
      // One that an assembly further in has a name for
      const [, inner, pose] = /^(\w+)(?:\[\d+\])?\.(\w+)$/.exec(w) ?? [],
        use = inner && design.entry.endsWith(".asm") && readAssembly(design.files[design.entry]).uses.find((u) => u.name === inner),
        file = use && `${use.file}.asm`,
        its = file && file in design.files ? within(file, () => readAssembly(design.files[file]).poses)[pose] : undefined;
      if (its) return Object.fromEntries(Object.entries(its).map(([k, v]) => [`${w.slice(0, w.lastIndexOf("."))}.${k}`, v]));
      within(design.entry, () => wrongs.end());
      if (/^[\w.[\]]+$/.test(w))
        throw Error(
          `There's no pose called ${w}.${like(w, ["drawn", ...Object.keys(own)])} Name one in ${design.entry}, as in: pose raised(lift: 24 in), or set a joint: --pose lift=24in`,
        );
      throw Error("Write --pose JOINT=NUMBER,JOINT=NUMBER, as in lid=90 or slide=16in, or name a pose.");
    }),
  );
}

const LONG: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, deg: 1 };
/** Whether a joint slides rather than turns. One in an assembly inside this one has that one's name before its own: lift.slide. */
const slides = (design: Design, joint: string) => {
  const own = joint.split(".").at(-1);
  return Object.entries(design.files).some(
    ([f, text]) => f.endsWith(".asm") && within(f, () => readAssembly(text)).links.some((l) => l.name === own && l.does === "slides"),
  );
};

/** Steps along the travel of a joint, or of each that a name fits, from one end to the other. `at` says where in words. */
export async function travel(design: Design, name: string, pose: Record<string, number> = {}, steps = 24, ends?: [number, number]) {
  const { joints } = await build(design, { pose }),
    some = joints.filter((j) => matches(name, j.name));
  if (!some.length)
    throw Error(
      `There's no joint called ${name}.${like(
        name,
        joints.map((j) => j.name),
      )}`,
    );
  return some.flatMap((j) => {
    const [low, high] =
        ends ?? j.limit ?? wrong(`${j.name} has no limits. Give it its range in the assembly, as in: revolute(..., 0..90 deg)`),
      inch = j.does === "slides" && design.inches;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const v = low + ((high - low) * i) / steps;
      return {
        joint: j,
        value: { [j.name]: v },
        at: `${j.name} ${+(v / (inch ? 25.4 : 1)).toFixed(inch ? 2 : 1)} ${inch ? "in" : j.does === "slides" ? "mm" : "deg"}`,
      };
    });
  });
}

/** Every size in every file, and the file it's in. In mm, degrees or a plain count. */
export const sizes = (design: Design): (Size & { file: string })[] =>
  Object.entries(design.files).flatMap(([file, text]) => {
    const { sizes } = within(file, () => (file.endsWith(".asm") ? readAssembly(text) : readPart(text)));
    return sizes.map((s) => ({ ...s, file }));
  });

/** What the main file's lets come to. */
export const lets = (design: Design): Size[] =>
  within(design.entry, () => (design.entry.endsWith(".asm") ? readAssembly : readPart)(design.files[design.entry]).lets);

/** Changes a size in the text, as in "3 1/4 in" or "80 mm". A plain number is in mm or degrees. */
export function setSize(design: Design, file: string, name: string, value: string | number) {
  if (typeof value === "number") {
    const kind = sizes(design).find((s) => s.file === file && s.name === name)?.kind;
    value = `${value}${kind === "length" ? " mm" : kind === "angle" ? " deg" : kind === "mass" ? " g" : kind === "force" ? " N" : ""}`;
  }
  const line = new RegExp(`^(\\s*(?:size|count)\\s+${name}\\s*=\\s*)(.+?)(?=\\s+within\\s|\\s*"|\\s*//|\\s*$)`, "m");
  if (!line.test(design.files[file] ?? "")) throw Error(`${file} has no size called ${name}.`);
  design.files[file] = design.files[file].replace(line, (_, before) => before + value);
}

/** A size as someone typed it at a command, in mm or degrees: "3 in", "80 mm", or a bare number, which is read as in the file that the size is in. */
export function amount(design: Design, size: Size & { file: string }, text: string): number {
  const [, whole, over, under, plain, unit] = /^\s*(?:(\d+)\s+)?(?:(\d+)\/(\d+)|(-?[\d.]+))\s*(mm|cm|m|in|ft|deg)?\s*$/.exec(text) ?? [],
    n = over ? Number(whole ?? 0) + Number(over) / Number(under) : whole ? NaN : Number(plain || NaN);
  if (!Number.isFinite(n))
    throw Error(`I can't read "${text}" as a size. Write it as in ${size.name}=${size.kind === "length" ? "3 1/4 in or 80mm" : "5"}.`);
  return n * (size.kind !== "length" ? 1 : LONG[unit ?? parse(design.files[size.file]).units]);
}

// ---------- Building ----------

const known = new Map<string, SolidFacts>(),
  keys = new WeakMap<Part, string>();

export function keyOf(part: Part): string {
  let key = keys.get(part);
  if (!key) keys.set(part, (key = hash([part.steps.map(({ line: _, ...s }) => s), part.frames])));
  return key;
}
/** The part's solid, if it was ever built before. */
function kept(key: string): SolidFacts | undefined {
  const have = known.get(key);
  if (have) return have;
  const bytes = load(`${key}.solid`);
  if (!bytes) return undefined;
  const f = deserialize(bytes);
  known.set(key, f);
  return f;
}
/** An exact shape for the engine to work on, such as for a clash or a STEP file. */
export const exact = (key: string): Uint8Array => load(`${key}.brep`)!;

class Needed extends Error {}
/** Builds a part, or finds it as it was built before. The engine must have started if it's new. */
function solidOf(part: Part, k?: Awaited<ReturnType<typeof engine>>): SolidFacts {
  const key = keyOf(part),
    have = kept(key);
  if (have) return have;
  if (!k) throw new Needed();
  return keep(key, facts(k, part));
}
function keep(key: string, made: ReturnType<typeof facts>): SolidFacts {
  known.set(key, made.facts);
  if (made.brep) save(`${key}.brep`, made.brep);
  save(`${key}.solid`, serialize(made.facts));
  return made.facts;
}

/** The weldment that a body is a piece of, by its name in the design: "" for the design itself, and nothing for a part. */
export const whole = ({ name, piece }: Body): string | undefined => piece && name.slice(0, -piece.name.length).replace(/\.$/, "");
/** Pieces of one weldment as a single body, in the weldment's axes, and as strong as the weakest of them. */
export async function weldedOf(built: Built, pieces: Body[], strength: (b: Body) => number): Promise<Body> {
  const [first] = pieces;
  if (pieces.length === 1) return first;
  const odd = pieces.find((b) => whole(b) === undefined || whole(b) !== whole(first));
  if (odd)
    throw Error(
      `${first.name} and ${odd.name} aren't pieces of one weldment, so they aren't one solid. Parts that are bolted or pinned push on each other: test each by itself.`,
    );
  const base = built.bodies.find((b) => !b.mirrored && !b.piece?.by && whole(b) === whole(first)) ?? first,
    inside = (m: number[]) => {
      // base's inverse times m: both only turn, move and mirror
      const R = [0, 1, 2].map((r) => [0, 4, 8].map((c) => dot(base.matrix.slice(r * 4, r * 4 + 3), m.slice(c, c + 3)))),
        t = add(m.slice(12, 15), base.matrix.slice(12, 15), -1);
      return R.flatMap((row, r) => [...row, dot(base.matrix.slice(r * 4, r * 4 + 3), t)]);
    },
    still = (by: number[]) => by.every((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) < 1e-9),
    list = pieces.map((b) => ({
      part: b.part,
      by: still(inside(b.matrix)) ? undefined : inside(b.matrix),
      called: b.name.split(".").at(-1)!,
    })),
    key = hash(["welded", pieces.map((b, i) => [b.key, list[i].by, list[i].called])]);
  let solid = kept(key);
  if (!solid) solid = keep(key, welded(await engine(), list));
  if (solid.pieces > 1) throw Error(`${pieces.map((b) => b.name).join(", ")} don't all touch, so they can't be one solid.`);
  const own = built.skeletons.find((b) => b.name === whole(first)),
    from = own && inside(own.matrix),
    turned = (v: Point) => [0, 4, 8].map((r) => dot(from!.slice(r, r + 3), v)),
    frames = Object.fromEntries(
      Object.entries(own?.frames ?? {}).map(([n, l]) => [
        n,
        l.map((f): Frame => ({ is: "frame", at: add(turned(f.at), [from![3], from![7], from![11]]), z: turned(f.z), x: turned(f.x) })),
      ]),
    );
  return {
    ...first,
    matrix: base.matrix,
    mirrored: base.mirrored,
    name: pieces.map((b, i) => (i ? list[i].called : b.name)).join(" + "),
    title: `${first.title.split(":")[0]}: ${list.map((p) => p.called.replaceAll("_", " ")).join(", ")}`,
    material: pieces.reduce((a, b) => (strength(b) < strength(a) ? b : a)).material,
    part: pieces.reduce((a, b) => (strength(b) < strength(a) ? b : a)).part,
    key,
    grams: pieces.reduce((s, b) => s + b.grams, 0),
    solid,
    mesh: solid.mesh!,
    frames,
  };
}

const matrixOf = ({ at, x, z }: Frame, mirror?: Point): number[] => {
  const y = cross(z, x),
    over = mirror ? [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) - 2 * mirror[i] * mirror[j])) : undefined;
  const col = (v: Point) =>
    add(
      add(
        x.map((a) => a * v[0]),
        y,
        v[1],
      ),
      z,
      v[2],
    );
  return [
    ...(
      over ?? [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]
    ).flatMap((v) => [...col(v), 0]),
    ...at,
    1,
  ];
};

/** Builds every part and puts it where it goes. `pose` sets joints, in degrees or mm, or names one of the design's poses. */
export async function build(design: Design, { pose }: { pose?: Record<string, number> | string } = {}): Promise<Built> {
  const set = typeof pose === "string" ? (posesOf(design)[pose] ?? wrong(`There's no pose called ${pose}.`)) : pose;
  const work = (k?: Awaited<ReturnType<typeof engine>>) => {
    const { parts, joints, pivots, buys, bolts, springs, overlaps } = place(
      design.files,
      design.entry,
      (part, frame) => solidOf(part, k).frames[frame],
      set,
      (part) => void solidOf(part, k),
    );
    return {
      joints,
      pivots,
      buys,
      bolts,
      springs,
      overlaps,
      all: parts.map((p) => ({ p, solid: within(p.file, () => solidOf(p.part, k)) })),
    };
  };
  let done: ReturnType<typeof work>;
  try {
    done = work();
  } catch (e) {
    if (!(e instanceof Needed)) throw e;
    done = work(await engine());
  }
  const { materials } = shelf(design.folder),
    said = (j: Joint, v: number) =>
      j.does === "slides" ? `${+(v / (design.inches ? 25.4 : 1)).toFixed(3)} ${design.inches ? "in" : "mm"}` : `${+v.toFixed(1)} deg`,
    problems = done.joints
      .filter((j) => j.free && j.limit && (j.at < j.limit[0] - 0.01 || j.at > j.limit[1] + 0.01))
      .map(
        (j) =>
          `${j.name} has to go to ${said(j, j.at)} for this to close, and its range is ${j.limit!.map((v) => said(j, v)).join(" to ")}. It may have closed the other way round: look at a picture, and try another at: for the joints that follow.`,
      );
  const bodies = done.all.map(({ p, solid }: { p: Placed; solid: SolidFacts }): Body => {
    const { about } = p.part,
      usual = { ...materials.get((about.material ?? "").toLowerCase()), ...about.properties },
      { density } = usual;
    if (solid.mesh && !solid.valid) problems.push(`${p.file}: the engine isn't sure that ${p.name} is a sound solid.`);
    if (solid.mesh && solid.pieces > 1 && about.bought === undefined && about.stands === undefined)
      problems.push(
        `${p.file}: ${p.name} is in ${solid.pieces} pieces that don't touch, so it can't be made as one part. Join them, or make it a weldment.`,
      );
    if (solid.mesh && !density && about.mass === undefined && about.stands === undefined)
      problems.push(
        `${p.file}: ${about.material ? `"${about.material}" isn't in the handbook, so give its density` : "it has no material"}. Its weight counts as nothing.`,
      );
    return {
      name: p.name,
      file: p.file,
      title: p.part.title,
      material: about.material,
      color: about.color,
      part: p.part,
      key: keyOf(p.part),
      breaks: usual.ultimate ?? usual.yield,
      grams: about.mass ?? solid.volume * (density ?? 0),
      matrix: matrixOf(p.at, p.mirror),
      mirrored: !!p.mirror,
      piece: p.piece,
      solid,
      mesh: solid.mesh!,
      frames: solid.frames,
    };
  });
  return {
    bodies: bodies.filter((b) => b.mesh),
    skeletons: bodies.filter((b) => !b.mesh),
    joints: done.joints,
    pivots: done.pivots,
    buys: done.buys,
    bolts: done.bolts,
    overlaps: done.overlaps,
    springs: done.springs,
    sizes: sizes(design).filter((s) => s.file === design.entry),
    lets: lets(design),
    problems: [...new Set(problems)],
    inches: design.inches,
    units: design.units,
  };
}
const wrong = (message: string): never => {
  throw Error(message);
};
/** A point of a part, in the design's axes. */
export const moved = (m: number[], p: Point) => [0, 1, 2].map((r) => dot([m[r], m[4 + r], m[8 + r]], p) + m[12 + r]);
