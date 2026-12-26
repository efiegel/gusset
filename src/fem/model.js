// Turns a structural model's text and the real design into numbers for a solver, a step at a time: what each part stands for, where they're joined, held and
// loaded (places.js, joints.js, loads.js), the nodes and pieces between those places (pieces.js), and then how stiff the joints are and what each node carries.
import { matches, only } from "../language/names.ts";
import { build, lets, moved, sizes } from "../design.ts";
import { boxed, middle, stock } from "../geometry/stock.ts";
import { section } from "../language/sections.ts";
import { boltsOf, plies } from "../assembly/bolts.ts";
import { seam } from "./seam.js";
import { Fault } from "../language/words.ts";
import { read } from "./read.ts";
import { shelf } from "../handbook/shelf.js";
import { stations } from "./seam.js";
import { joined, sprung } from "./joints.js";
import { holding, landed, loaded } from "./loads.js";
import { beam, copied, plate, solid, touch } from "./measure.js";
import { extent, pieces, sized } from "./pieces.js";
import { places } from "./places.js";

export const WOOD = /oak|\bash\b|walnut|maple|birch|beech|cherry|pine|\bfir\b|cedar|mahogany|teak|poplar|spruce|ply|wood|bamboo/i;

/** Builds the design once, and measures its parts as they're asked for. It's the slow half, so keep the result. */
export async function survey(design, pose) {
  const up = [0, 0, 1],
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
    meshes = new Map(built.bodies.map((b) => [b.name, b.mesh]));
  const once = (make) => {
    const kept = new Map();
    return (key, ...a) => {
      if (!kept.has(key)) kept.set(key, make(key, ...a));
      return kept.get(key);
    };
  };
  const real = once((n) => solid(meshes.get(n), bodies.get(n).matrix)),
    // Copies are measured once, so that they're the same to the last digit
    measure = once((_, b) => ({ b, beam: beam(real(b.name), bent(b)) })),
    line = once((n) => {
      const own = bodies.get(n),
        { b, beam: first } = measure(`${own.key} ${own.mirrored}`, own);
      return b === own ? first : copied(first, own.matrix, b.matrix, real(n));
    });
  const share = (n) => {
    const p = line(n);
    let v = 0;
    for (let i = 0; i < 40; i++) v += ((p.section(((i + 0.5) * p.long) / 40)?.A ?? 0) * p.long) / 40;
    return v / real(n).volume;
  };
  const met = once((pair) =>
    touch(...pair.split(" ").map((n) => ({ name: n, triangles: real(n).T, low: real(n).low, high: real(n).high }))),
  );
  const seams = once((pair) => {
    const own = pair.split(" ").map((n) => bodies.get(n));
    return seam(...own, Math.max(...own.map((b) => b.part.about.weld?.leg ?? 0)));
  });
  /** The holes that a bolt at a place goes through in two parts, if they're drawn. */
  const holed = (a, b, at, { way, d }) => {
    const own = plies([bodies.get(a), bodies.get(b)], at, way, d),
      on = [a, b].map((n) => own.filter((p) => p.body.name === n).sort((p, q) => reach(p) - reach(q))[0]);
    return on.some(Boolean) ? { on, at } : {};
  };
  const reach = (p) => Math.max(0, p.low, -p.high);
  const sheets = new Map(),
    sheet = (n, size, through) => {
      const key = JSON.stringify([n, size, through]);
      if (!sheets.has(key)) sheets.set(key, plate(real(n), bodies.get(n).matrix, meshes.get(n), size, through));
      return sheets.get(key);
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
  };
}
/** The middle line of a part that's one bent tube, in the design's axes. */
function bent({ part, matrix }) {
  const m = middle(part);
  return m && m.points.length > 2 ? { points: m.points.map((p) => moved(matrix, p)), r: m.r } : undefined;
}
/**
 * How much of a square or rectangular tube's wall still counts when it's squeezed: all round, and on its narrow sides, which is where it's
 * squeezed when it bends. A wide thin wall wrinkles before it yields (EN 1993-1-5, 4.4).
 */
function wrinkles(b, { E, strength, wood }) {
  const cut = stock(b.part, b.solid),
    s = cut.form === "section" ? boxed(section(cut.name)) : cut.form === "box" ? cut : undefined;
  if (!s || wood) return [1, 1];
  return [s.high, s.wide].map((side) => {
    const slim = (side - 3 * s.wall) / s.wall / (28.4 * 2 * Math.sqrt((235 / strength) * (E / 210000)));
    return slim > 0.673 ? (slim - 0.22) / slim ** 2 : 1;
  });
}

/**
 * What each part stands for, as the model's text says: fills `parts` with a beam, a plate or a block for each, and gives the names that are `ignored` and the springs
 * that are left out.
 */
function idealize(found, spec, find, parts, { notes, warnings }) {
  const { up, bodies } = found,
    names = [...bodies.keys()];
  const known = {};
  function material(b, kind) {
    const { material: name = "", properties } = b.part.about,
      key = `${b.file}|${name}|${kind === "block"}`;
    if (known[key]) return known[key];
    const said = spec.materials[name] ?? {},
      own = (k) => properties[k];
    const usual = found.shelf.materials.get(name.toLowerCase()) ?? {},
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
    if (ultimate < strength)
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

  const ignored = new Set();
  /** The line that says what each part is. The name that spells out more of it wins. */
  const said = new Map();
  const slack = new Set(); // springs that it leaves out
  for (const idea of spec.ignore)
    idea.parts = idea.parts.filter((p) => {
      const some = found.springs.filter((s) => only(p, s.name));
      if (!some.length || names.some((n) => matches(p, n))) return true;
      for (const s of some) slack.add(s.name);
      return false;
    });
  for (const idea of [...spec.ignore, ...spec.ideas])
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
  for (const idea of spec.ideas)
    for (const n of [...said.keys()].filter((n) => said.get(n).idea === idea)) {
      const b = bodies.get(n);
      if (!b.mesh) throw new Fault(idea.line, `${n} has no solid shape.`);
      const real = found.real(n),
        p = {
          name: n,
          kind: idea.kind,
          body: b,
          real,
          material: material(b, idea.kind),
          grams: b.grams ?? 0,
          line: idea.line,
          links: 0,
        };
      if (idea.kind === "beam") {
        Object.assign(p, { beam: found.line(n), pieces: idea.pieces, from: 0, filled: [] });
        p.to = p.beam.long;
        p.match = found.share(n);
        // Its usual section: the middle one, unless a hole is just there, as in a scissor's arm
        const f = [0.35, 0.42, 0.5, 0.58, 0.65].map((v) => sized(p.beam.section(p.beam.long * v))).sort((a, b) => a.A - b.A)[2];
        p.size = extent(p.beam.section(p.beam.long / 2)) || [f.deep, f.wide];
        p.area = f.A;
        p.slender = p.beam.long / f.deep;
        p.walls = wrinkles(b, p.material);
        if (p.walls[0] < 0.99)
          notes.push(
            `${n}'s walls are thin enough to wrinkle before they yield, so only ${Math.round(100 * p.walls[0])}% of the wall counts where it's squeezed evenly.`,
          );
        if (p.slender < 4)
          warnings.push(`${n} is only ${p.slender.toFixed(1)} times as long as it's deep, so a beam is a rough stand-in for it.`);
      } else if (idea.kind === "block") {
        // one rigid lump: a single point, with every joint on an arm from it
        p.match = 1;
        p.plate = {
          nodes: [real.center],
          quads: [],
          size: Math.cbrt(real.volume),
          typical: Math.cbrt(real.volume),
          W: up,
        };
      } else {
        Object.assign(p, { grain: idea.grain, idea, plate: found.sheet(n, idea.size) });
        p.match = p.plate.volume / real.volume;
        const long = ["x", "y", "z"][p.plate.b],
          short = ["x", "y", "z"][p.plate.a];
        if (idea.grain && ![long, short].includes(idea.grain))
          throw new Fault(idea.line, `${n} is thinnest along ${idea.grain}, so its grain runs along ${short} or ${long}.`);
        if (p.material.wood && !p.material.sheet && !idea.grain)
          throw new Fault(
            idea.line,
            `Say which way ${n}'s grain runs, as in: idealize ${n} as plate (grain: ${short}). Wood is much softer and weaker across it.`,
          );
      }
      if (Math.abs(p.match - 1) > 0.1)
        warnings.push(
          `${n}'s ${p.kind} has ${Math.round(p.match * 100)}% of the real part's volume, so it may not be a fair stand-in. Look at its shape.`,
        );
      // What's left of its strength: every allowance for the whole design, for its material in quotes, or for the part by name
      const cuts = spec.allowance.list.filter(
        ({ of }) => !of || of.some((w) => (w.startsWith('"') ? w === `"${p.material.name}"` : find(w, 0).includes(n))),
      );
      for (const c of cuts) c.used = true;
      p.keep = cuts.reduce((v, c) => v * c.share, 1);
      p.cuts = cuts.map((c) => c.note);
      parts.set(n, p);
    }
  for (const n of names) if (!parts.has(n) && bodies.get(n).part.about.stands !== undefined) ignored.add(n);
  const forgotten = names.filter((n) => !parts.has(n) && !ignored.has(n));
  if (forgotten.length)
    throw Error(
      `The structural model doesn't mention ${forgotten.join(", ")}. Idealize each one, or ignore it and say why, as in: ignore ${forgotten[0].replace(/\[\d+\]$/, "")} "Carries no load".`,
    );
  return { ignored, slack };
}

/** Turns a structural model's file into numbers, with `sums` for its values. Returns { spec, parts, joints, nodes, beams, plates, cases, ... }. */
export function prepare(found, source, sums, params) {
  const { design, settings, up, bodies } = found,
    spec = { ...read(source.file, sums, source, design.inches), params },
    names = [...bodies.keys()],
    parts = new Map(),
    /** What every step has to say: `landed` is where each place came down, and `unjudged` the pins that can't be judged. */ log = {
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

  const { ignored, slack } = idealize(found, spec, find, parts, log);
  const connects = [...spec.connects, ...spec.cases.flatMap((c, k) => c.connects.map((o) => Object.assign(o, { on: k })))];
  const lost = [...ignored].reduce((s, n) => s + (bodies.get(n).part.about.stands === undefined ? bodies.get(n).grams : 0), 0);
  // Lay each plate's grid out again, now that it's known where things join, hold and load it.
  for (const p of parts.values())
    if (p.kind === "plate") {
      const through = [],
        has = (list, line) => list.some((n) => find(n, line).includes(p.name));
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
          for (const w of l.places ?? [l.place]) if (w && !w.side) through.push(...point(w, l.line).map((o) => o.x));
      if (through.length) p.plate = found.sheet(p.name, p.idea.size, through);
    }
  for (const c of spec.checks) if (c.place && !c.place.side) c.spots = point(c.place, c.line).map((o) => o.x);
  for (const c of spec.checks)
    c.ends = c.between?.map(({ part: name, place }) => {
      const [part, ...more] = find(name, c.line).filter((n) => parts.has(n));
      if (!part || more.length)
        throw new Fault(c.line, `Name one idealized part for each end, as in: check moves(rotor.axis, table at top, along: z) < 0.05 mm`);
      const p = parts.get(part);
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
    root = (i) => {
      while (group[i] !== i) i = group[i] = group[group[i]];
      return i;
    },
    tie = (l) =>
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
    opened: (found.opened ??= new Map()),
  };
}

/** The model as plain numbers, for one case: what solve.js takes. `locked` are the joints that are held where the pose puts them. */
export const numbers = (m, k, locked = new Set()) => ({
  nodes: m.nodes,
  beams: m.beams,
  plates: m.plates,
  joints: [
    ...m.joints.map((j) => ({
      ends: j.ends,
      at: j.at,
      axes: j.axes,
      k: (j.joint.on ?? k) !== k ? j.k.map(() => 0) : locked.has(j) ? j.k.map((v, d) => (d === j.lock.d ? j.lock.k : v)) : j.k,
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
  held: [...m.cases[k].held, ...m.grounds.filter((g) => !holding(g.on, k)).flatMap((g) => [0, 1, 2, 3, 4, 5].map((d) => [g.ends[1], d]))],
  loads: m.cases[k].loads,
});
