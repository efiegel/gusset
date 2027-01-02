// Turns a structural model's text and the real design into numbers for a solver, a step at a time: what each part stands for, where they're joined, held and
// loaded (places.ts, joints.ts, loads.ts), the nodes and pieces between those places (pieces.ts), and then how stiff the joints are and what each node carries.
import { Mistakes } from "../language/mistakes.ts";
import { matches, only } from "../language/names.ts";
import { build, lets, moved, sizes, type Body, type Design } from "../design.ts";
import { boxed, middle, stock } from "../geometry/stock.ts";
import { section } from "../language/sections.ts";
import { boltsOf, plies, type Ply } from "../assembly/bolts.ts";
import { seam } from "./seam.ts";
import { Fault } from "../language/words.ts";
import { read, type Idea, type Spec } from "./read.ts";
import { shelf, type Row } from "../handbook/shelf.ts";
import { stations } from "./seam.ts";
import { joined, sprung, type Made } from "./joints.ts";
import { holding, landed, loaded } from "./loads.ts";
import { beam, copied, plate, solid, touch, type Beam, type Grid, type Plate, type Skin } from "./measure.ts";
import { extent, pieces, sized } from "./pieces.ts";
import { places, type Places } from "./places.ts";
import type { Param, End } from "../calc/guess.ts";
import type { Sums, Value } from "../calc/sums.ts";
import type { File } from "../language/parse.ts";
import type { Point } from "../language/shapes.ts";

export const WOOD = /oak|\bash\b|walnut|maple|birch|beech|cherry|pine|\bfir\b|cedar|mahogany|teak|poplar|spruce|ply|wood|bamboo/i;

export type Material = {
  name: string;
  /** Along its grain, for wood, as all the rest here. */ E: number;
  across: number;
  G: number;
  nu: number;
  strength: number;
  strengthAcross: number;
  ultimate?: number;
  endurance?: number;
  /** How many cycles that's for. */ cycles?: number;
  shear: number;
  wood: boolean;
  /** Plywood and such. */ sheet: boolean;
  /** Which figures were taken as usual, since nothing gives them. */ assumed: { across: boolean; strengthAcross: boolean };
};
type Common = {
  name: string;
  body: Body;
  real: Skin;
  material: Material;
  grams: number;
  line: number;
  /** How many joints it has. */ links: number;
  /** How much of the real volume its stand-in has. */ match: number;
  /** The share of its strength that's left after the allowances, and why. */ keep: number;
  cuts: string[];
  /** Its nodes in the model, and the one that's nearest to a place on it. */ ids: number[];
  node: (t: number) => number;
};
export type BeamPart = Common & {
  kind: "beam";
  beam: Beam;
  /** How many pieces it's cut in at least. */ pieces: number;
  /** Where it starts and ends, once it's trimmed to what it meets. */ from: number;
  to: number;
  /** Stretches where another part ends in it: the middle of each, and how far it reaches. */ filled: [number, number][];
  size: number[];
  area: number;
  slender: number;
  /** How much of its wall counts: squeezed all round, and bent. */ walls: [number, number];
  slots: [number, number][];
  stops: number[];
};
export type PlatePart = Common & { kind: "plate"; plate: Plate; grain?: string; idea: Idea };
/** One rigid lump. Its plate is a single point. */
export type BlockPart = Common & { kind: "block"; plate: Grid };
export type Part = BeamPart | PlatePart | BlockPart;
export type Parts = Map<string, Part>;
/** A design that's been built, to be measured as a model asks. */
export type Found = Awaited<ReturnType<typeof survey>>;
/** What every step has to say. */
export type Log = {
  notes: string[];
  warnings: string[];
  /** Where each place came down. */ landed: { line: number; part: string; place: string; asked: Point; away: number }[];
  /** The pins that can't be judged. */ unjudged: string[];
};
/** What a structural model's file and its sheets come to. `pose` and `only` say which of its cases and checks are asked for. */
export type Source = {
  file: File;
  name?: string;
  pose?: string;
  only?: number;
  sheets: { guesses: Param[]; at: (end: (guess: string) => End | undefined) => Map<string, Value> };
};
export type Ready = ReturnType<typeof prepare>;

/** Builds the design once, and measures its parts as they're asked for. It's the slow half, so keep the result. */
export async function survey(design: Design, pose?: Record<string, number>) {
  const up: Point = [0, 0, 1],
    settings = { units: design.inches ? "imperial" : "metric" };
  const built = await build(design, { pose });
  // Named points by part, where a skeleton is a part with nothing else
  const frames = Object.fromEntries(
    [...built.bodies, ...built.skeletons].map((b) => [
      b.name,
      {
        name: b.name,
        shapeless: !b.mesh,
        matrix: b.matrix,
        com: b.solid.center,
        frames: Object.fromEntries(Object.entries(b.frames).map(([k, f]) => [k, f.map(({ at: o, x, z }) => ({ o, x, z }))])),
      },
    ]),
  );
  const bodies = new Map(built.bodies.map((b) => [b.name, b])),
    body = (n: string) => bodies.get(n)!,
    meshes = new Map(built.bodies.map((b) => [b.name, b.mesh]));
  const once = <T, A extends unknown[]>(make: (key: string, ...a: A) => T) => {
    const kept = new Map<string, T>();
    return (key: string, ...a: A): T => {
      if (!kept.has(key)) kept.set(key, make(key, ...a));
      return kept.get(key)!;
    };
  };
  const real = once((n) => solid(body(n).mesh, body(n).matrix)),
    // Copies are measured once, so that they're the same to the last digit
    measure = once((_, b: Body) => {
      try {
        return { b, beam: beam(real(b.name), bent(b)) };
      } catch (e) {
        if (e instanceof TypeError) throw e;
        throw Error(`${b.name} can't be a beam here: ${(e as Error).message}.`);
      }
    }),
    line = once((n) => {
      const own = body(n),
        { b, beam: first } = measure(`${own.key} ${own.mirrored}`, own);
      return b === own ? first : copied(first, own.matrix, b.matrix, real(n));
    });
  const share = (n: string) => {
    const p = line(n);
    let v = 0;
    for (let i = 0; i < 40; i++) v += ((p.section(((i + 0.5) * p.long) / 40)?.A ?? 0) * p.long) / 40;
    return v / real(n).volume;
  };
  const met = once((pair) => {
    const [a, b] = pair.split(" ").map((n) => ({ name: n, triangles: real(n).T, low: real(n).low, high: real(n).high }));
    return touch(a, b);
  });
  const seams = once((pair) => {
    const [a, b] = pair.split(" ").map(body);
    return seam(a, b, Math.max(...[a, b].map((o) => o.part.about.weld?.leg ?? 0)));
  });
  /** The holes that a bolt at a place goes through in two parts, if they're drawn. */
  const holed = (
    a: string,
    b: string,
    at: Point,
    { way, d }: { way: Point; d: number },
  ): { on?: [Ply | undefined, Ply | undefined]; at?: Point } => {
    const own = plies([body(a), body(b)], at, way, d),
      [one, two] = [a, b].map((n): Ply | undefined => own.filter((p) => p.body.name === n).sort((p, q) => reach(p) - reach(q))[0]);
    return one || two ? { on: [one, two], at } : {};
  };
  const reach = (p: Ply) => Math.max(0, p.low, -p.high);
  const sheets = new Map<string, Plate>(),
    sheet = (n: string, size?: number, through?: (Point | Point[])[]) => {
      const key = JSON.stringify([n, size, through]);
      if (!sheets.has(key)) sheets.set(key, plate(real(n), body(n).matrix, body(n).mesh, size, through));
      return sheets.get(key)!;
    };
  return {
    design,
    pose,
    sizes: sizes(design),
    lets: lets(design),
    settings,
    shelf: shelf(design.folder),
    up,
    frames,
    bodies,
    /** Everything with sizes to read, skeletons too. */ sized: [...built.bodies, ...built.skeletons],
    meshes,
    real,
    line,
    share: once(share),
    touch: met,
    seam: seams,
    holed,
    bolts: boltsOf(built),
    pivots: built.pivots,
    springs: built.springs,
    sheet,
    /** Which joints opened in each case, when a model of it was last solved. */ opened: new Map<string, Set<number>>(),
  };
}
/** The middle line of a part that's one bent tube, in the design's axes. */
function bent({ part, matrix }: Body) {
  const m = middle(part);
  return m && m.points.length > 2 ? { points: m.points.map((p) => moved(matrix, p)), r: m.r } : undefined;
}
/**
 * How much of a square or rectangular tube's wall still counts when it's squeezed: all round, and on its narrow sides, which is where it's
 * squeezed when it bends. A wide thin wall wrinkles before it yields (EN 1993-1-5, 4.4).
 */
function wrinkles(b: Body, { E, strength, wood }: Material): [number, number] {
  const cut = stock(b.part, b.solid),
    s = cut.form === "section" ? boxed(section(cut.name)!) : cut.form === "box" ? cut : undefined;
  if (!s || wood) return [1, 1];
  const left = (side: number) => {
    const slim = (side - 3 * s.wall) / s.wall / (28.4 * 2 * Math.sqrt((235 / strength) * (E / 210000)));
    return slim > 0.673 ? (slim - 0.22) / slim ** 2 : 1;
  };
  return [left(s.high), left(s.wide)];
}

/**
 * What each part stands for, as the model's text says: fills `parts` with a beam, a plate or a block for each, and gives the names that are `ignored` and the springs
 * that are left out.
 */
function idealize(found: Found, spec: Spec, find: Places["find"], parts: Parts, { notes, warnings }: Log, wrongs: Mistakes) {
  const { up, bodies } = found,
    names = [...bodies.keys()];
  const known: Record<string, Material> = {};
  function material(b: Body, kind: string): Material {
    const { material: name = "", properties } = b.part.about,
      key = `${b.file}|${name}|${kind === "block"}`;
    if (known[key]) return known[key];
    const said = spec.materials[name] ?? {},
      own = (k: string) => properties[k];
    const usual = (found.shelf.materials.get(name.toLowerCase()) ?? {}) as Partial<Row>,
      wood = WOOD.test(name),
      sheet = /ply|mdf|particle/i.test(name);
    // A lump only passes loads on, so a bought part needs no figures
    const lump = kind === "block" && !name,
      E = said.modulus ?? own("modulus") ?? usual.modulus ?? (lump ? 200000 : undefined),
      strength = said.yield ?? own("yield") ?? usual.yield ?? (lump ? Infinity : undefined);
    if (!E || !strength)
      throw Error(
        `I need the stiffness and strength of "${name}" (${b.file}). Put them on its material line, as in (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa), or in the structural model: material "${name}" (modulus: 200 GPa, yield: 250 MPa).`,
      );
    const nu = said.nu ?? 0.3,
      G = said.shear_modulus ?? (wood ? E / 16 : E / (2 * (1 + nu))),
      across = said.modulus_across ?? (wood && !sheet ? E / 12 : E);
    const strengthAcross = said.yield_across ?? (wood && !sheet ? strength / 8 : strength);
    const ultimate = said.ultimate ?? own("ultimate") ?? usual.ultimate;
    if (ultimate !== undefined && ultimate < strength)
      warnings.push(
        `${b.file}: "${name}" would break at ${Math.round(ultimate)} MPa, before it yields at ${Math.round(strength)}. One of the two is wrong.`,
      );
    if (wood && !said.shear_modulus) notes.push(`${name}: took its shear stiffness as E/16 = ${Math.round(G)} MPa, typical of wood.`);
    return (known[key] = {
      name,
      E,
      across,
      G,
      nu,
      strength,
      strengthAcross,
      ultimate,
      endurance: said.endurance ?? own("endurance") ?? usual.endurance,
      cycles: said.cycles ?? (said.endurance || own("endurance") ? undefined : usual.cycles && Number(usual.cycles)),
      /** Along its grain, for wood. */ shear: said.shear ?? own("shear") ?? strength / 10,
      wood,
      sheet,
      assumed: { across: said.modulus_across === undefined, strengthAcross: said.yield_across === undefined },
    });
  }

  const ignored = new Set<string>();
  /** The line that says what each part is. The name that spells out more of it wins. */
  const said = new Map<string, { idea: Idea | { line: number; kind?: undefined }; close: number }>();
  const slack = new Set<string>(); // springs that it leaves out
  for (const idea of spec.ignore)
    idea.parts = idea.parts.filter((p) => {
      const some = found.springs.filter((s) => only(p, s.name));
      if (!some.length || names.some((n) => matches(p, n))) return true;
      for (const s of some) slack.add(s.name);
      return false;
    });
  const every: (Idea | ((typeof spec.ignore)[number] & { kind?: undefined }))[] = [...spec.ignore, ...spec.ideas];
  for (const idea of every)
    for (const p of idea.parts)
      for (const n of find(p, idea.line)) {
        // By how much of the name is spelled out: frame.pin beats frame, and frame.rail_* beats both frame.* and frame
        const close = Math.max(
            ...p
              .split(/\s+except\s+/)[0]
              .split(",")
              .map((w) => (matches(w, n) ? (!w.includes("*") && only(w, n) ? 1000 : 0) + w.trim().replaceAll("*", "").length : -1)),
          ),
          was = said.get(n);
        if (was?.close === close && was.idea !== idea)
          throw new Fault(idea.line, `${n} is ${idea.kind && was.idea.kind ? "idealized twice" : "both idealized and ignored"}.`);
        if (!was || close > was.close) said.set(n, { idea, close });
      }
  for (const [n, { idea }] of said) if (!idea.kind) ignored.add(n);
  const stand = (idea: Idea, n: string) => {
    const b = bodies.get(n)!;
    if (!b.mesh) throw new Fault(idea.line, `${n} has no solid shape.`);
    const real = found.real(n),
      // What's left of its strength: every allowance for the whole design, for its material in quotes, or for the part by name
      made = material(b, idea.kind),
      cuts = spec.allowance.list.filter(
        ({ of }) => !of || of.some((w) => (w.startsWith('"') ? w === `"${made.name}"` : find(w, 0).includes(n))),
      ),
      its = {
        name: n,
        body: b,
        real,
        material: made,
        grams: b.grams ?? 0,
        line: idea.line,
        links: 0,
        keep: cuts.reduce((v, c) => v * c.share, 1),
        cuts: cuts.map((c) => c.note),
        ids: [],
        node: () => 0,
      };
    for (const c of cuts) c.used = true;
    let p: Part;
    if (idea.kind === "beam") {
      const line = found.line(n),
        // Its usual section: the middle one, unless a hole is just there, as in a scissor's arm
        f = [0.35, 0.42, 0.5, 0.58, 0.65].map((v) => sized(line.section(line.long * v)!)).sort((a, b) => a.A - b.A)[2],
        walls = wrinkles(b, made),
        slender = line.long / f.deep;
      p = {
        ...its,
        kind: "beam",
        beam: line,
        pieces: idea.pieces,
        from: 0,
        to: line.long,
        filled: [],
        match: found.share(n),
        size: extent(line.section(line.long / 2)) || [f.deep, f.wide],
        area: f.A,
        slender,
        walls,
        slots: [],
        stops: [],
      };
      if (walls[0] < 0.99)
        notes.push(
          `${n}'s walls are thin enough to wrinkle before they yield, so only ${Math.round(100 * walls[0])}% of the wall counts where it's squeezed evenly.`,
        );
      if (slender < 4)
        warnings.push(`${n} is only ${slender.toFixed(1)} times as long as it's deep, so a beam is a rough stand-in for it.`);
    } else if (idea.kind === "block") {
      // one rigid lump: a single point, with every joint on an arm from it
      const size = Math.cbrt(real.volume);
      p = { ...its, kind: "block", match: 1, plate: { nodes: [real.center], quads: [], size, typical: size, W: up } };
    } else {
      const sheet = found.sheet(n, idea.size),
        long = "xyz"[sheet.b],
        short = "xyz"[sheet.a];
      p = { ...its, kind: "plate", grain: idea.grain, idea, plate: sheet, match: sheet.volume / real.volume };
      if (idea.grain && ![long, short].includes(idea.grain))
        throw new Fault(idea.line, `${n} is thinnest along ${idea.grain}, so its grain runs along ${short} or ${long}.`);
      if (made.wood && !made.sheet && !idea.grain)
        throw new Fault(
          idea.line,
          `Say which way ${n}'s grain runs, as in: idealize ${n} as plate (grain: ${short}). Wood is much softer and weaker across it.`,
        );
    }
    if (Math.abs(p.match - 1) > 0.1)
      warnings.push(
        `${n}'s ${p.kind} has ${Math.round(p.match * 100)}% of the real part's volume, so it may not be a fair stand-in. Look at its shape.`,
      );
    parts.set(n, p);
  };
  const { count } = wrongs;
  for (const idea of spec.ideas) for (const [n, { idea: its }] of said) if (its === idea) wrongs.try(() => stand(idea, n));
  if (wrongs.count > count) return { ignored, slack };
  for (const n of names) if (!parts.has(n) && bodies.get(n)!.part.about.stands !== undefined) ignored.add(n);
  const forgotten = names.filter((n) => !parts.has(n) && !ignored.has(n));
  if (forgotten.length)
    throw Error(
      `The structural model doesn't mention ${forgotten.join(", ")}. Idealize each one, or ignore it and say why, as in: ignore ${forgotten[0].replace(/\[\d+\]$/, "")} "Carries no load".`,
    );
  return { ignored, slack };
}

/** Turns a structural model's file into numbers, with `sums` for its values. Returns { spec, parts, joints, nodes, beams, plates, cases, ... }. */
export function prepare(found: Found, source: Source, sums: Sums, params: (Param & { value: string })[]) {
  const { design, settings, up, bodies } = found,
    wrongs = new Mistakes(),
    spec = { ...read(source.file, sums, source, design.inches, wrongs), params },
    names = [...bodies.keys()],
    parts: Parts = new Map(),
    log: Log = {
      notes: [],
      warnings: [],
      landed: [],
      unjudged: [],
    },
    { notes, warnings } = log,
    at = places(found, parts, log),
    { find, point, spots } = at;
  for (const { name: n, line } of [...spec.params, ...spec.lets])
    if (names.some((w) => w.replace(/\[\d+\]$/, "") === n))
      throw new Fault(line, `${n} is a part here, so it can't be the name of a value too. Call it something else, such as ${n}_load.`);

  const { count } = wrongs;
  let sorted: ReturnType<typeof idealize> | undefined;
  wrongs.try(() => (sorted = idealize(found, spec, find, parts, log, wrongs)));
  const connects = [...spec.connects, ...spec.cases.flatMap((c, k) => c.connects.map((o) => Object.assign(o, { on: k })))];
  // Every line's names and points are looked up before anything is laid out, so that all that's wrong is said at once
  if (wrongs.count === count)
    for (const c of [...connects, ...spec.supports, ...spec.cases.flatMap((c) => [...c.supports, ...c.loads])])
      wrongs.try(() => {
        for (const n of "a" in c ? [...c.a, ...c.b] : c.parts) find(n, c.line);
        for (const w of ("places" in c ? c.places : "place" in c ? [c.place] : undefined) ?? []) if (w && !w.side) point(w, c.line);
      });
  wrongs.end();
  const { ignored, slack } = sorted!;
  const lost = [...ignored].reduce((s, n) => s + (bodies.get(n)!.part.about.stands === undefined ? bodies.get(n)!.grams : 0), 0);
  // Lay each plate's grid out again, now that it's known where things join, hold and load it.
  for (const p of parts.values())
    if (p.kind === "plate") {
      const through: (Point | Point[])[] = [],
        has = (list: string[], line: number) => list.some((n) => find(n, line).includes(p.name));
      for (const c of connects)
        if (has(c.a, c.line) || has(c.b, c.line)) {
          if (c.places) for (const w of c.places) if (!w.side) through.push(...point(w, c.line).map((o) => o.x));
          if (c.along && [...c.a, ...c.b].flatMap((v) => find(v, c.line)).some((n) => parts.get(n)?.kind === "block"))
            throw new Fault(c.line, "A block is one lump, so name its places with at, not along.");
          if (c.along)
            for (const n of [...c.a, ...c.b].flatMap((v) => find(v, c.line))) {
              const o = parts.get(n);
              if (o?.kind === "beam") through.push([o.beam.at(0), o.beam.at(o.beam.long)], o.beam.at(0), o.beam.at(o.beam.long));
            }
          if (c.welded && !c.places && !c.along)
            for (const [a, b] of c.a
              .flatMap((v) => find(v, c.line))
              .flatMap((a) => c.b.flatMap((v) => find(v, c.line)).map((b) => [a, b]))) {
              // Two plates need points at the same places along their weld, or they pull each other to and fro between them
              const both = [parts.get(a), parts.get(b)];
              if (a !== b && both.includes(p) && both.every((o) => o?.kind === "plate"))
                through.push(...stations(found.seam(`${a} ${b}`) ?? [], Math.max(...both.map((o) => o.plate.size))));
            }
        }
      for (const l of [...spec.supports, ...spec.cases.flatMap((c) => [...c.supports, ...c.loads])])
        if (has(l.parts, l.line))
          for (const w of ("places" in l ? l.places : "place" in l ? [l.place] : undefined) ?? [])
            if (w && !w.side) through.push(...point(w, l.line).map((o) => o.x));
      if (through.length) p.plate = found.sheet(p.name, p.idea.size, through);
    }
  for (const c of spec.checks) if (c.place && !c.place.side) c.spots = point(c.place, c.line).map((o) => o.x);
  for (const c of spec.checks)
    c.ends = c.between?.map(({ part: name, place }) => {
      const [part, ...more] = find(name, c.line).filter((n) => parts.has(n));
      if (!part || more.length)
        throw new Fault(c.line, `Name one idealized part for each end, as in: check moves(rotor.axis, table at top, along: z) < 0.05 mm`);
      const p = parts.get(part)!;
      return { part, at: place.side ? spots(p, place, c.line)[0].x : point(place, c.line)[0].x };
    });

  const joints = joined(found, connects, parts, ignored, at, log),
    lands = landed(spec, parts, at),
    mesh = pieces(parts, joints, lands.holds, lands.pushes),
    { nodes, beams, plates, mass, lumps, tag } = mesh,
    made = sprung(joints, mesh, up),
    { grounds, springs, cases } = loaded(found, spec, parts, slack, lands, mesh, at, log);

  // Every part must hang together with the rest.
  const group = nodes.map((_, i) => i),
    root = (i: number) => {
      while (group[i] !== i) i = group[i] = group[group[i]];
      return i;
    },
    tie = (l: number[]) =>
      l.forEach((n) => {
        group[root(n)] = root(l[0]);
      });
  beams.forEach((b) => tie(b.ends));
  plates.forEach((p) => tie(p.corners));
  [...made, ...grounds].forEach((j) => tie(j.ends));
  const adrift = [...parts.values()]
    .filter((p) => p.links === 0 && parts.size > 1 && !lands.holds.some((h) => h.p === p))
    .map((p) => p.name);
  if (adrift.length) throw Error(`Nothing connects ${adrift.join(", ")} to the rest. Add a connect line for each.`);
  const g = root(cases[0].held[0][0]),
    off = [...parts.values()].filter((p) => root(p.ids[0]) !== g && !cases[0].held.some(([n]) => root(n) === root(p.ids[0])));
  if (off.length) throw Error(`These parts aren't connected to anything that's held: ${off.map((p) => p.name).join(", ")}.`);

  const used = [...new Set([...parts.values()].map((p) => p.material))];
  for (const m of used)
    if (m.wood && !m.sheet && plates.some((p) => p.part.material === m) && (m.assumed.across || m.assumed.strengthAcross))
      notes.push(`${m.name}: took it as 12 times softer and 8 times weaker across the grain.`);
  if (lost > 0)
    notes.push(
      `Ignored parts weigh ${settings.units === "imperial" ? `${(lost / 453.592).toFixed(2)} lb` : `${(lost / 1000).toFixed(2)} kg`}, which isn't counted.`,
    );
  return {
    spec,
    up,
    parts,
    nodes,
    // points of the floor were added since, and weigh nothing
    mass: Float64Array.from(nodes, (_, i) => mass[i] ?? 0),
    lumps,
    tag,
    beams,
    plates,
    joints: made,
    grounds,
    cases,
    landed: log.landed,
    springs,
    unjudged: log.unjudged,
    notes: [...new Set(notes)],
    warnings: [...new Set(warnings)],
    /** Which joints opened in each case, when this was last solved with other loads. */
    opened: found.opened,
  };
}

/** The model as plain numbers, for one case: what solve.ts takes. `locked` are the joints that are held where the pose puts them. */
export const numbers = (m: Ready, k: number, locked = new Set<Made>()) => ({
  nodes: m.nodes,
  beams: m.beams,
  plates: m.plates,
  joints: [
    ...m.joints.map((j) => ({
      ends: j.ends,
      at: j.at,
      axes: j.axes,
      k: (j.joint.on ?? k) !== k ? j.k.map(() => 0) : locked.has(j) ? j.k.map((v, d) => (d === j.lock?.d ? j.lock.k : v)) : j.k,
      oneway: j.oneway,
    })),
    ...m.grounds.map((g) => ({
      ends: g.ends,
      at: g.at,
      axes: g.axes,
      k: holding(g.on, k) ? g.k : g.k.map(() => 0),
      oneway: g.oneway,
    })),
  ],
  held: [
    ...m.cases[k].held,
    ...m.grounds.filter((g) => !holding(g.on, k)).flatMap((g) => [0, 1, 2, 3, 4, 5].map((d): [number, number] => [g.ends[1], d])),
  ],
  loads: m.cases[k].loads,
});
