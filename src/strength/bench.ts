// A strength test of one solid part: reads NAME.test, solves it, and judges its checks. gusset guide solid explains the words.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";
import { hash, load as kept, save } from "../cache.ts";
import { amount, bare, NUMBER, spread, UNITS } from "../catalog/amounts.js";
import { shelf } from "../catalog/shelf.js";
import { exact, matches, type Body, type Built, type Design } from "../design.ts";
import { engine } from "../geometry/engine.ts";
import { known, pick, reach } from "../geometry/pick.ts";
import type { Mesh } from "../geometry/solid.ts";
import { Fault } from "../language/words.ts";
import { like } from "../language/parse.ts";
import { times, type Point } from "../language/shapes.ts";
import { look, type Case, type Look } from "../solid/look.ts";
import { WOOD } from "./model.js";
import { direction, moment, split } from "./read.js";

type Line = { line: number; note: string };
export type Test = {
  title: string;
  part?: string;
  supports: (Line & { faces: string[]; ways: number[] })[];
  cases: (Line & { name: string; loads: (Line & { faces: string[]; at?: string; within?: number; force: Point; moment: Point })[] })[];
  allowances: (Line & { share: number })[];
  checks: (Line & { kind: "strength" | "breaking" | "moves"; limit: number })[];
};

const UP = [0, 0, 1];
/** Changes with the solver's code, so that no answer of an older one is used. */
const OWN = new URL("../solid/", import.meta.url),
  SOLVER = hash([
    ...readdirSync(OWN).map((f) => readFileSync(new URL(f, OWN), "utf8")),
    readFileSync(new URL("../../solver/solid.wasm", import.meta.url)).toString("base64"),
  ]);

/** "200 lb down", "50 N toward [0, 1, 0]", "20 N m about [0, 0, 1]", "[0, 0, -890] N" or "[0, 200, 0] N m", or several with commas. */
function pushes(text: string, line: number) {
  let force: Point = [0, 0, 0],
    turn: Point = [0, 0, 0];
  for (const one of split(text) as string[]) {
    let m;
    if ((m = /^\[([^\]]+)\]\s*(.+)$/.exec(one))) {
      const v = m[1].split(",").map(Number),
        unit = m[2].trim();
      if (v.length !== 3 || !v.every(Number.isFinite)) throw new Fault(line, `[${m[1]}] needs three numbers, as in [0, 0, -500] N.`);
      if (unit in UNITS.force) force = force.map((a, k) => a + v[k] * UNITS.force[unit as keyof typeof UNITS.force]);
      else {
        const each = moment(`1 ${unit}`, line);
        turn = turn.map((a, k) => a + v[k] * each);
      }
    } else if ((m = /^(.+?)\s+about\s+(.+)$/.exec(one))) {
      const each = moment(m[1], line),
        way = direction(m[2], line, UP);
      turn = turn.map((a, k) => a + each * way[k]);
    } else if ((m = new RegExp(`^(${NUMBER}\\s*[A-Za-z]+)\\s+(?:toward\\s+)?(\\S.*)$`).exec(one))) {
      const each = amount(m[1], "force", line),
        way = direction(m[2], line, UP);
      force = force.map((a, k) => a + each * way[k]);
    } else
      throw new Fault(
        line,
        `I can't read "${one}" as a load. Write 200 lb down, 50 N toward [0, 1, 0], [0, 0, -500] N, or 20 N m about [0, 0, 1].`,
      );
  }
  return { force, moment: turn };
}

export function readTest(text: string): Test {
  const test: Test = { title: "", supports: [], cases: [], allowances: [], checks: [] };
  let now: Test["cases"][number] | undefined;
  text.split("\n").forEach((raw, i) => {
    const line = i + 1;
    let s = raw.replace(/\/\/.*$/, "").trim(),
      m;
    if (!s) return;
    if ((m = /^test\s+"([^"]*)"$/.exec(s))) {
      test.title = m[1];
      return;
    }
    if (!test.title)
      throw new Fault(
        line,
        `Start with: test "Name"${s.startsWith("{") ? ". This one is from an older gusset: write it again with gusset isolate" : ""}`,
      );
    if (!/^\s/.test(raw)) now = undefined;
    if ((m = /^case\s+"([^"]*)"$/.exec(s))) {
      test.cases.push((now = { name: m[1], loads: [], line, note: "" }));
      return;
    }
    let note = "";
    if ((m = /\s*"([^"]*)"$/.exec(s))) {
      note = m[1];
      s = s.slice(0, m.index);
    }
    if ((m = /^part\s+(\S+)$/.exec(s))) test.part = m[1];
    else if ((m = /^support\s+(.+?)\s*:\s*(fixed|hold\s+[xyz](?:\s*,\s*[xyz])*)$/.exec(s)))
      test.supports.push({
        faces: split(m[1]),
        ways: m[2] === "fixed" ? [0, 1, 2] : [0, 1, 2].filter((k) => m![2].slice(4).includes("xyz"[k])),
        line,
        note,
      });
    else if ((m = /^load\s+(.+?)(?:\s+at\s+(.+?))?(?:\s+within\s+([^:]+?))?\s*:\s*(.+)$/.exec(s))) {
      if (!now) throw new Fault(line, `A load belongs to a case. Put it under a line such as: case "Hard stop", and indent it.`);
      if (m[3] && !m[2]) throw new Fault(line, "Say within of what, as in: load block.top at [10, 0, 30] within 8 mm: 200 N down.");
      now.loads.push({
        faces: split(m[1]),
        at: m[2],
        within: m[3] ? amount(m[3], "length", line) : undefined,
        ...pushes(m[4], line),
        line,
        note,
      });
    } else if ((m = /^allowance\s+([\d.]+)$/.exec(s)) && +m[1] > 0 && +m[1] <= 1) test.allowances.push({ share: +m[1], line, note });
    else if ((m = /^check\s+(strength|breaking)\s*>=\s*([\d.]+)$/.exec(s)))
      test.checks.push({ kind: m[1] as "strength", limit: +m[2], line, note });
    else if ((m = /^check\s+moves\s*<\s*(.+)$/.exec(s)))
      test.checks.push({ kind: "moves", limit: amount(m[1], "length", line, "mm"), line, note });
    else
      throw new Fault(
        line,
        `I can't read "${s}".${like(s.split(/\s/)[0], ["part", "support", "case", "load", "allowance", "check"])} Lines are: part, support FACE: fixed, case "Name", load FACE: 200 lb down, allowance 0.7, check strength >= 2, check moves < 0.5 mm.`,
      );
  });
  if (!test.cases.some((c) => c.loads.length))
    throw new Fault(0, `It has no loads. Add: case "Name", and under it, load FACE: 200 lb down.`);
  return test;
}

/** The names of a design's tests. */
export const tests = (folder: string) =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".test"))
    .map((f) => f.slice(0, -5))
    .sort();

export type Verdict = {
  kind: string;
  limit: number;
  case: string;
  factor: number;
  most: number;
  ok: "holds" | "fails" | "unsure";
  line: number;
};
export type Result = {
  test: Test;
  body: Body;
  yields: number;
  breaks?: number;
  keep: number;
  look: Look;
  verdicts: Verdict[];
  notes: string[];
  new: boolean;
};

/** Runs one test. What was solved before, with the same shape and loads, is only looked up. */
export async function runTest(design: Design, built: Built, name: string, { time = 90 }: { time?: number } = {}): Promise<Result> {
  const file = join(design.folder, `${name}.test`);
  if (!existsSync(file))
    throw Error(
      `There's no ${name}.test in ${design.folder}.${tests(design.folder).length ? ` It has: ${tests(design.folder).join(", ")}.` : ""}`,
    );
  const test = readTest(readFileSync(file, "utf8")),
    bodies = built.bodies.filter((b) => !test.part || matches(test.part, b.name)),
    body = bodies[0];
  if (!body || (!test.part && bodies.length > 1))
    throw Error(
      `Say which part it's about, with a line such as: part ${built.bodies[0].name}. Parts: ${built.bodies.map((b) => b.name).join(", ")}.`,
    );
  const m = metal(design, body),
    notes: string[] = [];
  const find = (names: string[], line: number) =>
    names.flatMap((n) => {
      const hits = pick(body.mesh, n);
      if (!hits.length) {
        const all = known(body.mesh);
        throw new Fault(
          line,
          `${body.name} has no face called ${n}.${like(n, all)} It has: ${all.slice(0, 40).join(", ")}${all.length > 40 ? " and more. See them all with gusset measure" : ""}.`,
        );
      }
      return hits;
    });
  const place = (given: string, line: number): Point => {
    bare(given, design, line);
    const text = spread(given);
    const list = /^\[([^\]]+)\]$/
      .exec(text)?.[1]
      .split(",")
      .map((v) => (/[a-z]/i.test(v) ? amount(v, "length", line) : Number(v)));
    if (list?.length === 3 && list.every(Number.isFinite)) return list;
    const [, frame, which = "0"] = /^(\w+)(?:\[(\d+)\])?$/.exec(text) ?? [],
      at = body.frames[frame]?.[+which]?.at;
    if (!at)
      throw new Fault(
        line,
        `"${text}" isn't a place on ${body.name}. Use a point in its own axes, such as [10, 0, 30], or one of its frames${Object.keys(body.frames).length ? `: ${Object.keys(body.frames).join(", ")}` : ""}.`,
      );
    return at;
  };
  const cases: Case[] = test.cases.map((c) => ({
    name: c.name,
    loads: c.loads.map((l) => {
      const faces = find(l.faces, l.line),
        at = l.at === undefined ? undefined : place(l.at, l.line);
      if (at && l.within) {
        const near = faces.map((f) => reach(body.mesh, f, at)).reduce((a, b) => (b.far < a.far ? b : a));
        if (near.far > 0.9 * l.within)
          throw new Fault(
            l.line,
            `${l.faces.join(", ")} is ${near.far.toFixed(1)} mm from there, so nothing is within ${+l.within.toFixed(1)} mm. Its nearest point is [${near.at.map((v) => +v.toFixed(1)).join(", ")}].`,
          );
      }
      if (at && !l.within) {
        const [low, high] = span(body.mesh, faces),
          off = Math.hypot(...at.map((v, k) => Math.max(low[k] - v, v - high[k], 0)));
        if (off > 0.25 * Math.hypot(...high.map((v, k) => v - low[k])))
          notes.push(
            `Line ${l.line}: this load acts ${design.inches ? `${+(off / 25.4).toFixed(2)} in` : `${+off.toFixed(1)} mm`} away from ${l.faces.join(", ")}, so it bends the part as if it came through an arm. If that isn't meant, leave out "at ${l.at}".`,
          );
      }
      return { faces, at, within: l.within, force: l.force, moment: l.moment };
    }),
  }));
  const held = test.supports.flatMap((s) => find(s.faces, s.line).map((face) => ({ face, ways: s.ways })));
  const key = `${hash([SOLVER, body.key, m.E, m.nu, cases, held, time])}.solved`,
    had = kept(key);
  let found: Look;
  if (had) found = deserialize(had);
  else {
    const k = await engine(),
      {
        name: called,
        mesh: { faces },
        solid: { volume, low, high },
      } = body;
    found = await look({ name: called, faces, volume, low, high, brep: k.toBREP(k.fromBREPBinary(exact(body.key))) }, m, cases, held, {
      time,
    });
    save(key, serialize(found));
  }
  const keep = test.allowances.reduce((a, b) => a * b.share, 1),
    checks = test.checks.length ? test.checks : [{ kind: "strength" as const, limit: 1, line: 0, note: "" }];
  for (const c of checks)
    if (c.kind === "breaking" && !m.breaks)
      throw new Fault(
        c.line,
        `"${body.material}" has no ultimate strength. Put it on the part's material line, as in (ultimate: 400 MPa).`,
      );
  const verdicts = found.found.flatMap((f) =>
    checks.map((c): Verdict => {
      if (c.kind === "moves") {
        if (!f.moves) throw new Fault(c.line, `Every load in "${f.name}" is a turning one, so there's no distance to check.`);
        return {
          kind: c.kind,
          limit: c.limit,
          case: f.name,
          factor: c.limit / f.moves,
          most: c.limit / f.moves,
          ok: f.moves < c.limit ? "holds" : "fails",
          line: c.line,
        };
      }
      const limit = (c.kind === "strength" ? m.yields : m.breaks!) * keep,
        most = limit / f.peak,
        factor = limit / f.upTo;
      return {
        kind: c.kind,
        limit: c.limit,
        case: f.name,
        factor,
        most,
        ok: factor >= c.limit ? "holds" : most < c.limit ? "fails" : "unsure",
        line: c.line,
      };
    }),
  );
  const adrift = Math.max(...found.found.map((f) => f.adrift));
  if (adrift > 0.03)
    notes.push(
      `The loads on ${body.name} don't balance: ${Math.round(adrift * 100)}% is left over. It was spread through the part, as if it were speeding up. If something holds the part, add its push as a load, or a support.`,
    );
  if (Math.max(...found.found.map((f) => f.peak)) > m.yields)
    notes.push("Past its yield, the part bends for good and the stress stops rising like this. Read it only as too much.");
  return { test, body, yields: m.yields, breaks: m.breaks, keep, look: found, verdicts, notes, new: !had };
}

/** The box around some faces. */
function span({ positions, indices, faces }: Mesh, which: number[]): [Point, Point] {
  const low = [Infinity, Infinity, Infinity],
    high = low.map((v) => -v);
  for (const f of which)
    for (let i = faces[f].first * 3; i < (faces[f].first + faces[f].count) * 3; i++)
      for (let k = 0; k < 3; k++) {
        const v = positions[indices[i] * 3 + k];
        low[k] = Math.min(low[k], v);
        high[k] = Math.max(high[k], v);
      }
  return [low, high];
}

/** What a part is made of, for a solver that takes it as the same in every direction. */
function metal(design: Design, { material: name = "", file, part: { about } }: Body) {
  if (WOOD.test(name))
    throw Error(
      `${file} is ${name}. Wood is far weaker across its grain, and this solver takes a material as the same in every direction, so its answer would look safe where it isn't. Model it in a .fem file.`,
    );
  const usual = shelf(design.folder).materials.get(name.toLowerCase()) ?? {},
    own = about.properties as Record<string, number | undefined>,
    E = own.modulus ?? usual.modulus,
    yields = own.yield ?? usual.yield;
  if (!E || !yields)
    throw Error(
      `I need the stiffness and strength of "${name}" (${file}). Put them on its material line, as in (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa).`,
    );
  return { E: E as number, nu: 0.3, yields: yields as number, breaks: (own.ultimate ?? usual.ultimate) as number | undefined };
}
