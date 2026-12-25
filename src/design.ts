// A design in a folder: open it, change its sizes, and build it. Everything else starts here.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";
import { ENTRIES, place, type Files, type Joint, type Placed } from "./assembly/place.ts";
import { hash, load, save } from "./cache.ts";
import { shelf } from "./catalog/shelf.js";
import { engine } from "./geometry/engine.ts";
import { facts, type Mesh, type SolidFacts } from "./geometry/solid.ts";
import type { Frame } from "./language/evaluate.ts";
import type { Part, Size } from "./language/part.ts";
import { readPart } from "./language/part.ts";
import { readAssembly, type BoltAt, type Buy } from "./language/assembly.ts";
import { parse } from "./language/parse.ts";
import { Fault } from "./language/words.ts";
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
  matrix: number[];
  mirrored: boolean;
  solid: SolidFacts;
  mesh: Mesh;
  /** A frame on a row of holes stands at each. */ frames: Record<string, Frame[]>;
};
export type Built = {
  bodies: Body[];
  skeletons: Body[];
  joints: Joint[];
  buys: Buy[];
  bolts: BoltAt[];
  /** The main file's own sizes. */ sizes: Size[];
  problems: string[];
  /** Whether its reports are in inches. */ inches: boolean;
};

export function openDesign(folder: string): Design {
  if (!existsSync(folder)) throw Error(`There's no folder called ${folder}.`);
  return fromFiles(
    Object.fromEntries(
      readdirSync(folder)
        .filter((f) => /^[^.]+\.(part|weld|asm)$/.test(f))
        .map((f) => [f, readFileSync(join(folder, f), "utf8")]),
    ),
    folder,
  );
}
export function fromFiles(files: Files, folder = "."): Design {
  const entry = ENTRIES.find((f) => f in files);
  if (!entry) throw Error(`${folder} needs a main.asm, or a main.part or main.weld.`);
  const { title, units, show } = parse(files[entry]);
  return { folder, files, entry, title, units, inches: show === "in" };
}

/** Whether a part's name fits a pattern: "leg" means every copy of it, and there's "lower.*", or a list such as "rail, leg[0]". */
export const matches = (pattern: string, name: string) =>
  pattern.split(",").some((one) =>
    new RegExp(
      `^${one
        .trim()
        .replace(/[.[\]]/g, "\\$&")
        .replaceAll("*", ".*")}(\\[\\d+\\])?$`,
    ).test(name),
  );

/** Where joints stand, from words such as swing=10,slide=-5: in degrees or mm. */
/** Where joints are put: "16in", "-400 mm" or "90". A bare number is in degrees, or for a slide in the units of the design's reports. */
export function readPose(design: Design, words?: string): Record<string, number> | undefined {
  if (!words) return undefined;
  return Object.fromEntries(
    words.split(",").map((w) => {
      const [, joint, value, unit] = /^([\w.[\]]+)=(-?[\d.]+)\s*(mm|cm|m|in|ft|deg)?$/.exec(w.trim()) ?? [];
      if (!joint) throw Error("Write --pose JOINT=NUMBER,JOINT=NUMBER, as in lid=90 or slide=16in.");
      return [joint, Number(value) * (slides(design, joint) ? LONG[unit ?? (design.inches ? "in" : "mm")] : 1)];
    }),
  );
}

const LONG: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, deg: 1 };
/** Whether a joint slides rather than turns. One in an assembly inside this one has that one's name before its own: lift.slide. */
const slides = (design: Design, joint: string) => {
  const own = joint.split(".").at(-1);
  return Object.entries(design.files).some(
    ([f, text]) => f.endsWith(".asm") && readAssembly(text).links.some((l) => l.name === own && l.does === "slides"),
  );
};

/** Every size in every file, and the file it's in. In mm, degrees or a plain count. */
export const sizes = (design: Design): (Size & { file: string })[] =>
  Object.entries(design.files).flatMap(([file, text]) => {
    const f = parse(text);
    return (f.kind === "assembly" ? readAssembly(f) : readPart(f)).sizes.map((s) => ({ ...s, file }));
  });

/** Changes a size in the text, as in "3 1/4 in" or "80 mm". A plain number is in mm or degrees. */
export function setSize(design: Design, file: string, name: string, value: string | number) {
  if (typeof value === "number") {
    const kind = sizes(design).find((s) => s.file === file && s.name === name)?.kind;
    value = `${value}${kind === "length" ? " mm" : kind === "angle" ? " deg" : ""}`;
  }
  const line = new RegExp(`^(\\s*(?:size|count)\\s+${name}\\s*=\\s*)(.+?)(?=\\s+within\\s|\\s*"|\\s*//|\\s*$)`, "m");
  if (!line.test(design.files[file] ?? "")) throw Error(`${file} has no size called ${name}.`);
  design.files[file] = design.files[file].replace(line, (_, before) => before + value);
}

/** A size as someone typed it at a command, in mm or degrees: "3 in", "80 mm", or a bare number in the units of the design's reports. */
export function amount(design: Design, size: Size, text: string | number): number {
  if (typeof text === "number") return text;
  const [, n, unit] = /^\s*(-?[\d.]+)\s*(mm|cm|m|in|ft|deg)?\s*$/.exec(text) ?? [];
  if (!Number.isFinite(Number(n || NaN)))
    throw Error(`I can't read "${text}" as a size. Write it as in ${size.name}=${size.kind === "length" ? "3in or 80mm" : "5"}.`);
  return Number(n) * (size.kind !== "length" ? 1 : LONG[unit ?? (design.inches ? "in" : "mm")]);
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
  const made = facts(k, part);
  known.set(key, made.facts);
  if (made.brep) save(`${key}.brep`, made.brep);
  save(`${key}.solid`, serialize(made.facts));
  return made.facts;
}

/** A mistake that only shows once it's built says which file it's in. */
function named<T>(file: string, work: () => T): T {
  try {
    return work();
  } catch (e) {
    throw e instanceof Fault && !e.message.startsWith("In ") ? new Fault(e.line, `In ${file}, line ${e.line}: ${e.message}`) : e;
  }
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
  const set =
    typeof pose === "string" ? (readAssembly(design.files[design.entry]).poses[pose] ?? wrong(`There's no pose called ${pose}.`)) : pose;
  const work = (k?: Awaited<ReturnType<typeof engine>>) => {
    const { parts, joints, buys, bolts } = place(
      design.files,
      (part, axis) => solidOf(part, k).frames[Object.keys(part.frames).find((n) => part.frames[n] === axis)!][0],
      set,
    );
    return { joints, buys, bolts, all: parts.map((p) => ({ p, solid: named(p.file, () => solidOf(p.part, k)) })) };
  };
  let done: ReturnType<typeof work>;
  try {
    done = work();
  } catch (e) {
    if (!(e instanceof Needed)) throw e;
    done = work(await engine());
  }
  const { materials } = shelf(design.folder),
    problems: string[] = [];
  const bodies = done.all.map(({ p, solid }: { p: Placed; solid: SolidFacts }): Body => {
    const { about } = p.part,
      density = about.properties.density ?? materials.get((about.material ?? "").toLowerCase())?.density;
    if (solid.mesh && !solid.valid) problems.push(`${p.file}: the engine isn't sure that ${p.name} is a sound solid.`);
    if (solid.mesh && solid.pieces > 1 && about.bought === undefined && about.stands === undefined)
      problems.push(
        `${p.file}: ${p.name} is in ${solid.pieces} pieces that don't touch, so it can't be made as one part. Join them, or make it a weldment.`,
      );
    if (solid.mesh && !density && about.mass === undefined)
      problems.push(
        `${p.file}: ${about.material ? `"${about.material}" isn't in the catalog, so give its density` : "it has no material"}. Its weight counts as nothing.`,
      );
    return {
      name: p.name,
      file: p.file,
      title: p.part.title,
      material: about.material,
      color: about.color,
      part: p.part,
      key: keyOf(p.part),
      grams: about.mass ?? solid.volume * (density ?? 0),
      matrix: matrixOf(p.at, p.mirror),
      mirrored: !!p.mirror,
      solid,
      mesh: solid.mesh!,
      frames: solid.frames,
    };
  });
  return {
    bodies: bodies.filter((b) => b.mesh),
    skeletons: bodies.filter((b) => !b.mesh),
    joints: done.joints,
    buys: done.buys,
    bolts: done.bolts,
    sizes: sizes(design).filter((s) => s.file === design.entry),
    problems: [...new Set(problems)],
    inches: design.inches,
  };
}
const wrong = (message: string): never => {
  throw Error(message);
};
/** A point of a part, in the design's axes. */
export const moved = (m: number[], p: Point) => [0, 1, 2].map((r) => dot([m[r], m[4 + r], m[8 + r]], p) + m[12 + r]);
