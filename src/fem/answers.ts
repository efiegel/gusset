// What a structural model found, for a calc sheet to use: solved(beam).bend. Kept until something in the model changes, so that a sheet can be worked out again at once.
import { readFileSync, readdirSync } from "node:fs";
import { extname } from "node:path";
import { hash, load, save } from "../cache.ts";
import { openDesign } from "../design.ts";
import { fileOf, folderOf, text } from "../files.ts";
import type { Point } from "../language/shapes.ts";
import { within } from "../language/words.ts";
import { aside } from "./aside.ts";
import { handing, type Handing } from "./handed.ts";
import { digest, type Digest } from "./report.ts";
import type { Stood } from "./results.ts";
import { scenes, sheetsOf, stress, type Scene } from "./stress.ts";

type Inside = Record<"pull" | "bend" | "twist" | "shear", number>;
/** One case, at one end of the guesses. In N, mm and MPa. */
export type Answer = {
  case: string;
  parts: Record<string, { factor: number; stress: number; moves: number }>;
  /** The most inside each beam. */ inside: Record<string, Inside>;
  joints: { a: string; b: string; at: Point; F: Point; M: Point }[];
  /** What the ground gives each part, and how much of it is up. */ feet: { part: string; F: Point; up: number }[];
};

const OWN = new URL("./", import.meta.url);
let code: string | undefined;
/** Changes with anything that an answer comes out of, a formula or a material too, so that no older one is used. */
const solver = () =>
  (code ??= hash([
    ...["./", "../assembly/", "../calc/", "../geometry/", "../language/", "../../handbook/"].flatMap((d) =>
      readdirSync(new URL(d, OWN)).map((f) => readFileSync(new URL(d + f, OWN), "utf8")),
    ),
    readFileSync(new URL(`../solid/direct${extname(import.meta.url)}`, OWN), "utf8"),
    ...["solver", "solid"].map((n) => readFileSync(new URL(`../../solver/${n}.wasm`, OWN), "base64")),
  ]));

/** One pose of a model, solved: all that any command asks of it. */
export type Kept = { digest: Digest; answers: Answer[]; handing: Handing };

/** What the answers hang on, as the name of a file to keep them in. */
async function key(folder: string, name: string, scene: Scene) {
  const design = openDesign(folder),
    sheets = await sheetsOf(folder, name),
    books = readdirSync(folderOf(folder)).filter((f) => f.endsWith(".handbook"));
  return `${hash([
    solver(),
    design.files,
    design.entry,
    text(folder, `${name}.fem`),
    books.map((f) => readFileSync(fileOf(folder, f), "utf8")),
    sheets.guesses,
    (["low", "high"] as const).map((e) => [...sheets.at(() => e)]),
    scene,
  ])}.answers`;
}
/** Solves a model in one pose, unless that's been done since anything in it last changed. */
export async function solved(folder: string, name: string, { pose, only, at }: Scene): Promise<Kept> {
  const file = await key(folder, name, { pose, only, at }),
    had = load(file);
  if (had) return JSON.parse(had.toString(), (_, v) => (v === "∞" ? Infinity : v));
  const study = await within(`${name}.fem`, async () => (await stress(folder, name, { pose, only })).study()),
    got: Kept = {
      digest: digest(study, at ?? pose ?? "drawn", only),
      answers: only ? [] : study.runs.flatMap(({ result }) => result.cases.flatMap((c) => (c.tips ? [] : [answer(c)]))),
      handing: only ? { parts: {}, cases: [], limits: [] } : handing(study),
    };
  save(
    file,
    JSON.stringify(got, (_, v) => (v === Infinity ? "∞" : v)),
  );
  return got;
}
/** A model in every pose that it asks for, each on a core of its own. */
export async function everywhere(folder: string, name: string): Promise<Kept[]> {
  const [first, ...more]: Scene[] = await scenes(folder, name),
    later = more.map((s) => aside({ folder, model: name, ...s })),
    all = [await solved(folder, name, first)];
  for (const [i, one] of later.entries()) {
    const { error } = await one;
    if (error) throw error;
    all.push(await solved(folder, name, more[i])); // it's kept, so this only looks it up
  }
  return all;
}
/** Every case of a model, in each of its poses. */
export const answers = async (folder: string, name: string): Promise<Answer[]> =>
  (await everywhere(folder, name)).flatMap((k) => k.answers);

function answer(c: Stood): Answer {
  const inside: Answer["inside"] = {};
  c.beams.forEach((s, i) => {
    const most = (inside[c.m.beams[i].part.name] ??= { pull: 0, bend: 0, twist: 0, shear: 0 });
    for (const k of ["pull", "bend", "twist", "shear"] as const) if (Math.abs(s[k]) > Math.abs(most[k])) most[k] = s[k];
  });
  return {
    case: c.case,
    parts: Object.fromEntries(Object.entries(c.parts).map(([n, p]) => [n, { factor: p.factor, stress: p.stress, moves: p.moves }])),
    inside,
    joints: c.joints.filter((j) => !j.open).map(({ a, b, at, F, M }) => ({ a, b, at, F, M })),
    feet: c.feet.filter((f) => !f.open).map(({ part, F, up }) => ({ part, F, up })),
  };
}
