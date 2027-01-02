// The strength of one solid part: reads NAME.stress, takes its loads from the structural model or from its own lines, solves it, and judges its checks. gusset
// guide stress explains the words.
import { Mistakes } from "../language/mistakes.ts";
import { matches } from "../language/names.ts";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { deserialize, serialize } from "node:v8";
import { hash, load as kept, save } from "../cache.ts";
import { path } from "../assembly/measures.ts";
import type { End, Param } from "../calc/guess.ts";
import { show, unit } from "../language/units.ts";
import { handbook } from "../calc/rules.ts";
import { LENGTH, Sums, no } from "../calc/sums.ts";
import { table } from "../calc/table.ts";
import { shelf, type Row } from "../handbook/shelf.ts";
import { exact, weldedOf, type Body, type Built, type Design } from "../design.ts";
import { fileOf, named as own, text } from "../files.ts";
import { engine } from "../geometry/engine.ts";
import { known, pick, reach } from "../geometry/pick.ts";
import type { Mesh } from "../geometry/solid.ts";
import { Fault } from "../language/words.ts";
import { like, parse, type File, type Tree, type Statement } from "../language/parse.ts";
import { add, size, times, type Point } from "../language/shapes.ts";
import { look, type Look } from "../solid/look.ts";
import { handed, type Handed } from "./handed.ts";
import { WOOD } from "./model.ts";
import { pushed } from "./read.ts";

export type Limit = { kind: "strength" | "breaking" | "moves"; limit: number; line: number; text: string };

/** Changes with the solver's code, so that no answer of an older one is used. */
const OWN = new URL("../solid/", import.meta.url),
  SOLVER = hash([
    ...readdirSync(OWN).map((f) => readFileSync(new URL(f, OWN), "utf8")),
    readFileSync(new URL("../../solver/solid.wasm", import.meta.url)).toString("base64"),
  ]);

const opened = (text: string): File => {
  const file = parse(text, true);
  if (file.kind !== "stress") no(1, 'Start with: stress "Name"');
  return file;
};
/** The names of a design's solids. */
export const solids = (folder: string) => own(folder, ".stress");
/** The parts that each solid is about, as they're written. */
export const about = (folder: string, name: string): string[] =>
  opened(text(folder, `${name}.stress`)).statements.flatMap((s) => (s.is === "tests" ? s.group.map(called) : []));
const called = (t: Tree) => path(t, (n) => (n.is === "number" ? n.value : NaN));

export type Verdict = {
  kind: string;
  limit: number;
  case: string;
  factor: number;
  most: number;
  ok: "holds" | "fails" | "unsure";
  line: number;
};
export type Result = Ready & {
  yields: number;
  breaks?: number;
  look: Look;
  verdicts: Verdict[];
  new: boolean;
};

/** A solid, ready to be solved: its body, and every load on the face where it goes. */
export type Ready = {
  /** Its loads are from a structural model. */ modeled: boolean;
  /** A load in it is a bare number, and not read from another file. */ typed: boolean;
  title: string;
  body: Body;
  /** The parts that it judges: more than one if they're welded into one body, or are copies of one shape. */ judges: string[];
  cases: Handed[];
  held: { face: number; ways: number[] }[];
  checks: Limit[];
  keep: number;
  notes: string[];
};

/** The parts that a solid is about: one body, and which pieces or copies it stands for. */
async function bodyOf(design: Design, built: Built, file: File) {
  const names = file.statements.flatMap((s) => (s.is === "tests" ? s.group.map((t) => ({ name: called(t), line: s.line })) : []));
  if (!names.length && built.bodies.length > 1)
    no(
      0,
      `Say which part it's about, with a line such as: part ${built.bodies[0].name}. Parts: ${built.bodies.map((b) => b.name).join(", ")}.`,
    );
  const base = (b: Body) => b.name.replace(/\[\d+\]/g, "[]"),
    hits = names.length
      ? names.flatMap(({ name, line }) => {
          const all = built.bodies.filter((b) => matches(name, b.name));
          return all.length
            ? all
            : no(
                line,
                `There's no part called ${name}.${like(
                  name,
                  built.bodies.map((b) => b.name),
                )}`,
              );
        })
      : built.bodies,
    all = [...new Set(hits)],
    // Copies of one shape are one solid, and what's on each of them is another case. Different pieces are welded into one
    sets = new Map<string, Body[]>();
  for (const b of all) sets.set(base(b), [...(sets.get(base(b)) ?? []), b]);
  const copies = Math.max(...[...sets.values()].map((l) => l.length)),
    groups = Array.from({ length: copies }, (_, i) => [...sets.values()].flatMap((l) => (l[i] ? [l[i]] : [])));
  const alike = groups.filter((g) => g.length === sets.size && g.every((b, i) => b.key === groups[0][i].key));
  return { body: await weldedOf(built, groups[0], (b) => metal(design, b).yields), groups: alike };
}

/** Reads NAME.stress and puts its loads where they go. Nothing is solved here but the structural model that it takes them from. */
export async function ready(design: Design, built: Built, name: string): Promise<Ready> {
  const { folder } = design;
  if (!existsSync(fileOf(folder, `${name}.stress`)))
    throw Error(`There's no ${name}.stress in ${folder}.${solids(folder).length ? ` It has: ${solids(folder).join(", ")}.` : ""}`);
  const file = opened(text(folder, `${name}.stress`)),
    { sheets } = await import("../calc/calc.ts"),
    others = await sheets(folder, file, built, [], true),
    { body, groups } = await bodyOf(design, built, file),
    notes: string[] = [],
    bare = unit(file.says ? file.units : design.units, 0).n;
  const faces = (group: Tree[], line: number, sums: Sums) =>
    group.flatMap((t) => {
      const near = t.is === "call" && t.of.is === "part" && t.of.name === "near" ? t.of.of : undefined,
        n = near
          ? `${called(near)}.near([${times(sums.point((t as Extract<Tree, { is: "call" }>).given[0], LENGTH, "A place"), 1000).join(", ")}])`
          : called(t);
      // A piece can be called by all of its name, or only by the end of it: platform.sleeves[0].top, or sleeves[0].top
      const hits = n
        .split(/\.(?![^[(]*[\])])/)
        .reduce<number[]>((got, _, i, words) => (got.length ? got : pick(body.mesh, words.slice(i).join("."))), []);
      if (!hits.length) {
        const all = known(body.mesh);
        no(
          line,
          `${body.name} has no face called ${n}.${like(n, all)} It has: ${all.slice(0, 40).join(", ")}${all.length > 40 ? " and more. See them all with gusset measure" : ""}.`,
        );
      }
      return hits;
    });
  /** One reading of the file, with the guesses that it takes from sheets at some ends. */
  const reading = (end: (guess: string) => End) => {
    const sums = new Sums(handbook(folder), others.at(end)),
      place = (t: Tree): Point => {
        if (t.is === "sum" && (t.sign === "+" || t.sign === "-"))
          return add(place(t.a), sums.point(t.b, LENGTH, "A shift"), t.sign === "+" ? 1000 : -1000);
        const frame = t.is === "pick" ? t.of : t,
          at = frame.is === "name" ? body.frames[frame.value]?.[t.is === "pick" ? sums.amount(t.which).n : 0]?.at : undefined;
        if (!at && frame.is === "name" && !sums.names.has(frame.value))
          no(
            t.line,
            `"${called(t)}" isn't a place on ${body.name}. Use a point in its own axes, such as [10, 0, 30], or one of its frames${Object.keys(body.frames).length ? `: ${Object.keys(body.frames).join(", ")}` : ""}.`,
          );
        return at ?? times(sums.point(t, LENGTH, "A place"), 1000);
      };
    sums.bare = bare;
    sums.more = (t) => (t.is === "call" ? table(t, folder) : undefined);
    const cases: (Handed & { line: number })[] = [],
      held: Ready["held"] = [],
      checks: Limit[] = [],
      lands: { from: string; faces: number[]; at?: Point; within?: number }[] = [];
    let keep: number | undefined;
    const line = (s: Statement) => {
      if (s.is === "let") sums.names.set(s.name, sums.value(s.value));
      else if (s.is === "case") cases.push({ name: s.name, loads: [], line: s.line });
      else if (s.is === "support") {
        const ways = s.how.flatMap((h) =>
          h.word === "fixed"
            ? [0, 1, 2]
            : h.word === "hold"
              ? h.ways!.map((w) => "xyz".indexOf(w))
              : no(s.line, "A face is held fixed, or hold x, z."),
        );
        for (const face of faces(s.group, s.line, sums)) held.push({ face, ways });
      } else if (s.is === "load") {
        const now = cases.at(-1) ?? no(s.line, 'A load belongs to a case. Put it under a line such as: case "Hard stop", and indent it.'),
          on = faces(s.group, s.line, sums),
          at = s.at && place(s.at[0]),
          near = s.within && sums.length(s.within).n * 1000,
          both = s.pushes.map((p) => pushed(sums, p));
        if (near && !at) no(s.line, "Say within of what, as in: load block.top at [10, 0, 30] within 8 mm: 200 N down.");
        if (at) notes.push(...checked(design, body, s.group.map(called).join(", "), on, at, near, s.line));
        now.loads.push({
          from: s.why,
          faces: on,
          at,
          within: near,
          force: both.reduce((v, p) => add(v, p.force ?? [0, 0, 0]), [0, 0, 0]),
          moment: both.reduce((v, p) => add(v, p.moment ?? [0, 0, 0]), [0, 0, 0]),
        });
      } else if (s.is === "lands")
        for (const t of s.from)
          lands.push({
            from: called(t),
            faces: faces(s.faces, s.line, sums),
            at: s.at && place(s.at),
            within: s.within && sums.length(s.within).n * 1000,
          });
      else if (s.is === "allowance") {
        const v = sums.amount(s.share).n;
        if (!(v > 0 && v <= 1)) no(s.line, "An allowance is the share of strength that's left, from 0 to 1.");
        keep = (keep ?? 1) * v;
      } else if (s.is === "check") {
        const t = s.value,
          kind = t.is === "call" && t.of.is === "name" ? t.of.value : "";
        if ((kind !== "strength" && kind !== "breaking" && kind !== "moves") || (t.is === "call" && t.given.length))
          return no(s.line, "A solid's checks are strength() > 2, breaking() > 3 and moves() < 0.5 mm.");
        if (s.sign !== (kind === "moves" ? "<" : ">")) no(s.line, `Write it as: check ${kind}() ${kind === "moves" ? "< 0.5 mm" : "> 2"}`);
        checks.push({ kind, limit: kind === "moves" ? sums.length(s.limit).n * 1000 : sums.amount(s.limit).n, line: s.line, text: s.text });
      }
    };
    const wrongs = new Mistakes(file);
    for (const s of file.statements) wrongs.line(s, () => line(s));
    wrongs.end();
    return { cases, held, checks, lands, keep };
  };
  const ends = others.guesses.length,
    readings = Array.from({ length: 2 ** ends }, (_, k) => {
      const end = (g: string) => ((k >> others.guesses.findIndex((o) => o.name === g)) & 1 ? "high" : "low"),
        label = others.guesses.map((g) => `${g.name} ${said(g, end(g.name) === "low" ? g.from : g.to)}`).join(", ");
      return { ...reading(end), label };
    }),
    [first] = readings;
  const cases: Handed[] = readings.flatMap((r) =>
    r.cases.map((c) => ({ name: r.label ? `${c.name}, ${r.label}` : c.name, loads: c.loads })),
  );
  let { keep } = first,
    { checks } = first;
  for (const s of file.statements)
    if (s.is === "loads") {
      const got = await fromModel(
        folder,
        s.from,
        s.only,
        groups,
        body,
        built.bodies,
        (from) => first.lands.find((l) => matches(l.from, from)),
        s.line,
      );
      cases.push(...got.cases);
      if (keep === undefined && got.keep < 1) {
        ({ keep } = got);
        notes.push(`Counts ${Math.round(got.keep * 100)}% of its strength, as ${s.from}.fem does: ${got.why}.`);
      }
      if (!checks.length) checks = [{ kind: "strength", limit: got.limit, line: s.line, text: `strength() > ${got.limit}` }];
      const lost = [...new Set(got.cases.flatMap((c) => c.loads.flatMap((l) => (l.guess ? [l.from] : []))))];
      if (lost.length)
        no(
          s.line,
          `${lost.map((l) => (l === "load" ? `A load in ${s.from}.fem` : l)).join(" and ")} ${lost.length > 1 ? "push" : "pushes"} on ${body.name}, and I found no hole or face there. ${lost[0] === "load" ? `Give it here by itself, under a case, as in: load ${known(body.mesh)[0]}: 200 lb down` : `Say which one, as in: load from ${lost[0]} on ${known(body.mesh)[0]}`}`,
        );
    }
  if (!cases.some((c) => c.loads.length))
    no(
      0,
      `It has no loads. Take them from a structural model with: loads from NAME. Or add: case "Name", and under it, load FACE: 200 lb down.`,
    );
  return {
    title: file.title,
    body,
    judges: groups.flat().map((b) => b.name),
    cases,
    held: first.held,
    checks: checks.length ? checks : [{ kind: "strength", limit: 1, line: 0, text: "strength() > 1" }],
    keep: keep ?? 1,
    modeled: file.statements.some((s) => s.is === "loads"),
    typed: file.statements.some((s) => s.is === "load" && s.pushes.some((p) => p.amount.is === "number")),
    notes: [...new Set(notes)],
  };
}
const said = (g: Param, q: Param["from"]) => show(q, g.unit);

/** What's odd about where a load is said to act. */
function checked(design: Design, body: Body, face: string, on: number[], at: Point, near: number | undefined, line: number): string[] {
  const long = (v: number) => (design.inches ? `${+(v / 25.4).toFixed(2)} in` : `${+v.toFixed(1)} mm`);
  if (near) {
    const best = on.map((f) => reach(body.mesh, f, at)).reduce((a, b) => (b.far < a.far ? b : a));
    if (best.far > 0.9 * near)
      no(
        line,
        `${face} is ${long(best.far)} from there, so nothing is within ${long(near)}. Its nearest point is [${best.at.map((v) => +(design.inches ? v / 25.4 : v).toFixed(design.inches ? 3 : 1)).join(", ")}].`,
      );
    return [];
  }
  const [low, high] = span(body.mesh, on),
    off = Math.hypot(...at.map((v, k) => Math.max(low[k] - v, v - high[k], 0)));
  return off > 0.25 * Math.hypot(...high.map((v, k) => v - low[k]))
    ? [
        `Line ${line}: this load acts ${long(off)} away from ${face}, so it bends the part as if it came through an arm. If that isn't meant, leave out its place.`,
      ]
    : [];
}

/** Every case of a structural model, in each of its poses, as loads on one body: at the end of the guesses that loads it hardest. */
async function fromModel(
  folder: string,
  model: string,
  only: string | undefined,
  groups: Body[][],
  body: Body,
  bodies: Body[],
  chosen: (from: string) => { faces: number[]; at?: Point; within?: number } | undefined,
  line: number,
) {
  const { models } = await import("./stress.ts"),
    { everywhere } = await import("./answers.ts");
  if (!models(folder).includes(model))
    no(line, `There's no ${model}.fem.${like(model, models(folder))} It has: ${models(folder).join(", ") || "none yet"}.`);
  const cases: Handed[] = [],
    all = (await everywhere(folder, model)).filter((k) => !k.digest.only);
  let keep = 1,
    why = "",
    limit = 0;
  for (const {
    digest: { pose },
    handing: { parts, cases: found, limits },
  } of all) {
    for (const [i, group] of groups.entries()) {
      const names = group.map((b) => b.name).filter((n) => parts[n]);
      if (!names.length) {
        if (i) continue;
        no(
          line,
          `${model}.fem has no ${group.map((b) => b.name).join(", ")}. A part that it ignores has no loads: idealize it, as block if it's chunky.`,
        );
      }
      for (const n of names) {
        const p = parts[n];
        if (p.keep < keep) [keep, why] = [p.keep, p.cuts.join(", ")];
      }
      const mine = limits.filter((c) => names.some((n) => matches(c.part ?? "*", n)));
      limit = Math.max(limit, ...(mine.length ? mine : limits).map((c) => c.limit));
      type Case = (typeof found)[number];
      const across = Math.cbrt(names.reduce((s, n) => s + parts[n].volume, 0)),
        hard = (r: Case) =>
          names.length === 1 && r.factors[names[0]] < Infinity
            ? 1 / r.factors[names[0]]
            : names.flatMap((n) => r.touches[n]).reduce((s, t) => s + size(t.F) + size(t.M) / across, 0);
      const best = new Map<string, { h: number; r: Case; name: string }>();
      for (const r of found) {
        if (only && !r.case.toLowerCase().includes(only.toLowerCase())) continue;
        const h = hard(r);
        if (best.get(r.case)?.h! >= h) continue;
        const name = [r.case, all.length > 1 && (pose === "drawn" ? "as drawn" : pose), groups.length > 1 && names[0], r.label]
          .filter(Boolean)
          .join(", ");
        best.set(r.case, { h, r, name });
      }
      cases.push(
        ...handed(names, body, [...best.values()], parts, bodies, groups[0][group.findIndex((b) => b.name === names[0])].matrix, chosen),
      );
    }
  }
  if (!cases.length)
    no(
      line,
      only
        ? `No case of ${model}.fem that stands is called "${only}".`
        : `${model}.fem tips over in every case, so there's no load to hand over.`,
    );
  return { cases, keep, why, limit: limit || 2 };
}

/** Solves one solid and judges it. What was solved before, with the same shape and loads, is only looked up. */
export async function solve(design: Design, built: Built, name: string, { time = 90 }: { time?: number } = {}): Promise<Result> {
  const solid = await ready(design, built, name),
    { body, held, keep, checks, notes } = solid,
    cases = solid.cases.map((c) => ({ name: c.name, loads: c.loads.map(({ from: _, guess: __, ...l }) => l) })),
    m = metal(design, body);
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
  // From a model, all that's left over is the part's own weight
  if (adrift > 0.03 && !solid.modeled)
    notes.push(
      `The loads on ${body.name} don't balance: ${Math.round(adrift * 100)}% is left over. It was spread through the part, as if it were speeding up. If something holds the part, add its push as a load, or a support.`,
    );
  if (Math.max(...found.found.map((f) => f.peak)) > m.yields)
    notes.push("Past its yield, the part bends for good and the stress stops rising like this. Read it only as too much.");
  return {
    ...solid,
    yields: m.yields,
    breaks: m.breaks,
    look: found,
    verdicts,
    new: !had,
  };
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
  const usual: Partial<Row> = shelf(design.folder).materials.get(name.toLowerCase()) ?? {},
    own = about.properties as Record<string, number | undefined>,
    E = own.modulus ?? usual.modulus,
    yields = own.yield ?? usual.yield;
  if (!E || !yields)
    throw Error(
      `I need the stiffness and strength of "${name}" (${file}). Put them on its material line, as in (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa).`,
    );
  return { E, nu: 0.3, yields, breaks: own.ultimate ?? usual.ultimate };
}
