// Turns a stress model's text and the real design into numbers for a solver.
import { build, matches, moved, sizes } from "../design.ts";
import { flanges } from "../language/sections.ts";
import { middle, stock } from "../geometry/stock.ts";
import { boltsOf, plies } from "../assembly/bolts.ts";
import { seam } from "./seam.js";
import { Fault } from "../language/words.ts";
import { direction, read } from "./read.js";
import { bare as counted, spread } from "../catalog/amounts.js";
import { shelf } from "../catalog/shelf.js";
import { add, beam, cross, dot, figures, length, plate, solid, sub, touch, unit } from "./measure.js";

export const WOOD = /oak|\bash\b|walnut|maple|birch|beech|cherry|pine|\bfir\b|cedar|mahogany|teak|poplar|spruce|ply|wood|bamboo/i;
const RIGID = 100; // how many times stiffer a rigid joint is than a piece of its beam as long as the beam is deep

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
    line = once((n) => beam(real(n), bent(bodies.get(n))));
  const share = (n) => {
    const p = line(n);
    let v = 0;
    for (let i = 0; i < 40; i++) v += ((p.section(((i + 0.5) * p.long) / 40)?.A ?? 0) * p.long) / 40;
    return v / real(n).volume;
  };
  const met = once((pair) =>
    touch(...pair.split(" ").map((n) => ({ name: n, triangles: real(n).T, low: real(n).low, high: real(n).high }))),
  );
  const seams = once((pair) => seam(...pair.split(" ").map((n) => bodies.get(n))));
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
    settings,
    shelf: shelf(design.folder),
    up,
    frames,
    bodies,
    meshes,
    real,
    line,
    share: once(share),
    touch: met,
    seam: seams,
    holed,
    bolts: boltsOf(built),
    sheet,
  };
}
/** The middle line of a part that's one bent tube, in the design's axes. */
function bent({ part, matrix }) {
  const m = middle(part);
  return m && m.points.length > 2 ? { points: m.points.map((p) => moved(matrix, p)), r: m.r } : undefined;
}
// Figures for each cut, kept so that solving again with other values is quick.
const measured = new WeakMap(),
  sized = (cut) => {
    if (!measured.has(cut)) measured.set(cut, figures(cut));
    return measured.get(cut);
  };

/** Turns the text into a model, with `values` for its params. Returns { spec, parts, joints, nodes, beams, plates, cases, ... }. */
export function prepare(found, text, values = {}) {
  const { design, settings, up, frames, bodies } = found,
    spec = read(text, up, values);
  const notes = [],
    warnings = [],
    names = [...bodies.keys()],
    landed = [];
  for (const p of spec.params)
    if (names.some((n) => n.replace(/\[\d+\]$/, "") === p.name))
      throw new Fault(p.line, `${p.name} is already a part. Give the param another name.`);

  const find = (name, line, where) => {
    if (bodies.has(name)) return [name];
    if (name.includes("*")) {
      const some = names.filter((n) => matches(name, n));
      if (some.length) return some;
    }
    const copies = names.filter((n) => n.startsWith(`${name}[`));
    if (!copies.length)
      throw new Fault(
        line,
        `There's no part${where ? " or side" : ""} called ${name}.${where ? " Sides: top, bottom, left, right, front, back, middle." : ""} Parts: ${[...new Set(names.map((n) => n.replace(/\[\d+\]$/, "")))].join(", ")}.`,
      );
    return copies;
  };

  for (const { name: n, line } of [...spec.params, ...spec.lets])
    if (names.some((w) => w.replace(/\[\d+\]$/, "") === n))
      throw new Fault(line, `${n} is a part here, so it can't be the name of a value too. Call it something else, such as ${n}_load.`);

  // ---------- Materials ----------
  const known = {};
  function material(b, kind) {
    const { material: name = "", properties } = b.part.about,
      key = `${b.file}|${name}`;
    if (known[key]) return known[key];
    const said = spec.materials[name] ?? {},
      own = (k) => properties[k];
    const usual = found.shelf.materials.get(name.toLowerCase()) ?? {},
      wood = WOOD.test(name),
      sheet = /ply|mdf|particle/i.test(name);
    // A lump only passes loads on, so a bought part needs no figures
    const lump = kind === "block" && !name,
      E = said.E ?? own("modulus") ?? usual.modulus ?? (lump ? 200000 : undefined),
      strength = said.strength ?? own("yield") ?? usual.yield ?? (lump ? Infinity : undefined);
    if (!E || !strength)
      throw Error(
        `I need the stiffness and strength of "${name}" (${b.file}). Put them on its material line, as in (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa), or in the stress model: material "${name}" (E: 200 GPa, strength: 250 MPa).`,
      );
    const nu = said.nu ?? 0.3,
      G = said.G ?? (wood ? E / 16 : E / (2 * (1 + nu))),
      across = said.across ?? (wood && !sheet ? E / 12 : E);
    const strengthAcross = said.strength_across ?? (wood && !sheet ? strength / 8 : strength);
    const ultimate = said.ultimate ?? own("ultimate") ?? usual.ultimate;
    if (ultimate < strength)
      warnings.push(
        `${b.file}: "${name}" would break at ${Math.round(ultimate)} MPa, before it yields at ${Math.round(strength)}. One of the two is wrong.`,
      );
    if (wood && !said.G) notes.push(`${name}: took its shear stiffness as E/16 = ${Math.round(G)} MPa, typical of wood.`);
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
      wood,
      sheet,
      assumed: { across: said.across === undefined, strengthAcross: said.strength_across === undefined },
    });
  }

  /** A bought component's rating, by its name. */
  function rated({ component: { name }, line }) {
    const row = found.shelf.components.get(name.toLowerCase());
    if (!row?.radial)
      throw new Fault(
        line,
        `I don't know a component "${name}". See the ones I do with: catalog. To add one, put its maker's rating in NAME.catalog in the design's folder.`,
      );
    return row;
  }

  /** The weld that the design puts between two pieces: that of the one that's cut to fit the other. */
  function asBuilt(c, p, q) {
    const fits = (o, to) => o.body.part.steps.some((s) => s.do === "fit" && s.to.some((t) => to.name.endsWith(t.name))),
      { weld } = (fits(p, q) ? p : q).body.part.about;
    if (!weld)
      throw new Fault(
        c.line,
        `The design gives no weld for ${p.name} to ${q.name}. Put it above the pieces in their weldment, as in: weld 3 mm "ER70"`,
      );
    const k = /(\d{2,3})/.exec(weld.filler);
    return {
      leg: weld.leg,
      strength: (k ? Number(k[1]) : 70) * 6.89476,
      text: `${settings.units === "imperial" ? `${+(weld.leg / 25.4).toFixed(4)} in` : `${+weld.leg.toFixed(2)} mm`}`,
      line: () => found.seam(`${p.name} ${q.name}`),
      thin: [p, q].map(thickness),
    };
  }
  /** A section's usual wall: twice its area over the length of its outline. */
  const wall = ({ solid, mesh }) => (2 * solid.volume) / mesh.faces.reduce((s, f) => s + f.area, 0);
  /** What a part is made of where it's welded: how thick, and what that takes to break. */
  function thickness({ body, material: m }) {
    const s = stock(body.part, body.solid);
    return {
      name: body.name,
      t: s.form === "tube" || s.form === "box" ? s.wall : s.form === "plate" ? s.thick : s.form === "section" ? wall(body) : Infinity,
      strength: m.ultimate ?? m.strength,
    };
  }

  // ---------- What stands for what ----------
  const parts = new Map(),
    ignored = new Set();
  /** The line that says what each part is. frame.bumper* beats frame.*, since more of it is spelled out. */
  const said = new Map();
  for (const idea of [...spec.ignore, ...spec.ideas])
    for (const p of idea.parts)
      for (const n of find(p, idea.line)) {
        const close = p.includes("*") ? p.replaceAll("*", "").length : Infinity,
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
        Object.assign(p, { beam: found.line(n), pieces: idea.pieces, from: 0, breaks: new Map(), filled: [] });
        p.to = p.beam.long;
        p.match = found.share(n);
        const f = sized(p.beam.section(p.beam.long / 2));
        p.size = [f.deep, f.wide];
        p.slender = p.beam.long / f.deep;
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
      `The stress model doesn't mention ${forgotten.join(", ")}. Idealize each one, or ignore it and say why, as in: ignore ${forgotten[0].replace(/\[\d+\]$/, "")} "Carries no load".`,
    );
  const lost = [...ignored].reduce((s, n) => s + (bodies.get(n).part.about.stands === undefined ? bodies.get(n).grams : 0), 0);

  // ---------- Places ----------
  const units = { mm: 1, cm: 10, in: 25.4, inch: 25.4, ft: 304.8 },
    apart = (v) => (design.inches ? `${+(v / 25.4).toFixed(2)} in` : `${Math.round(v)} mm`);
  function point(place, line) {
    counted(place, design, line);
    // a named point or [x, y, z], where it really sits. Several copies give several points.
    if (place.startsWith("["))
      return [
        spread(place)
          .replace(/^\[|\]$/g, "")
          .split(",")
          .map((t) => {
            const m = /^\s*(-?[\d.]+)\s*([a-z]*)\s*$/.exec(t);
            if (!m || !(m[2] === "" || m[2] in units)) throw new Fault(line, `I can't read the place ${place}.`);
            return m[1] * (units[m[2]] ?? 1);
          }),
      ].map((v) => {
        if (v.length !== 3) throw new Fault(line, `${place} needs three numbers.`);
        return v;
      });
    // A named point, moved in its own directions: post.foot + [0, 0, 20]
    const [, from, by] = /^(.+?)\s*\+\s*(\[.+\])$/.exec(place) ?? [undefined, place],
      shift = by && point(by, line)[0];
    place = from;
    // A part in an assembly in this one has dots in its own name: lower.sleeves[0], and then its point: lower.sleeves[0].middle
    const m = names.includes(place) ? [0, place] : /^([\w*.[\]]+?)(?:\.(\w+)(?:\[(\d+)\])?)?$/.exec(place);
    if (!m) throw new Fault(line, `I can't read the place ${place}.`);
    // A skeleton: a part that holds only points
    const bare = frames[m[1]];
    if (bare?.shapeless) return framed(m[1], bare.matrix, m, line, shift);
    return find(m[1], line, true).flatMap((n) => {
      const b = bodies.get(n),
        M = b.matrix,
        world = (o) => [0, 1, 2].map((r) => M[r] * o[0] + M[4 + r] * o[1] + M[8 + r] * o[2] + M[12 + r]);
      if (!m[2]) {
        if (shift)
          throw new Fault(line, `${place} is a whole part. Only one of its named points can be moved, as in ${place}.foot + ${by}.`);
        const k = frames[n]?.com;
        return [centers.get(n) ?? (k ? world(k) : world([0, 0, 0]))];
      }
      return framed(n, M, m, line, shift);
    });
  }
  /** The points that `m`, a part's name with a point's, means on part `n`, which sits at `M`. */
  function framed(n, M, [, , name, one], line, [i, j, k] = [0, 0, 0]) {
    const f = frames[n]?.frames?.[name];
    if (!f)
      throw new Fault(line, `${n} has no point called ${name}. It has: ${Object.keys(frames[n]?.frames ?? {}).join(", ") || "none"}.`);
    const out = ({ o, x, z }) => add(add(add(o, x, i), cross(z, x), j), z, k);
    return (one ? [f[Number(one)]] : f)
      .map(out)
      .map((o) => [0, 1, 2].map((r) => M[r] * o[0] + M[4 + r] * o[1] + M[8 + r] * o[2] + M[12 + r]));
  }
  const centers = new Map();
  for (const n of names)
    if (parts.has(n)) centers.set(n, parts.get(n).real.center);
    else if (found.meshes.has(n)) centers.set(n, found.real(n).center);

  const SIDES = {
    top: up,
    bottom: up.map((v) => -v),
    left: [-1, 0, 0],
    right: [1, 0, 0],
    ...(up[2] ? { front: [0, -1, 0], back: [0, 1, 0] } : { front: [0, 0, 1], back: [0, 0, -1] }),
  };
  /** The spots of one part that a place means: `t`, a distance along a beam or the number of a plate's point, and `x`, the place itself. */
  function spots(p, place, line, meant) {
    const own = (list) => list.map((t) => ({ t, x: where(p, t) }));
    if (place === "middle") return own(p.kind === "beam" ? [(p.from + p.to) / 2] : [nearest(p, p.real.center)]);
    if (SIDES[place]) {
      const d = SIDES[place];
      if (p.kind === "beam") return own([dot(p.beam.at(p.from), d) > dot(p.beam.at(p.to), d) ? p.from : p.to]);
      if (p.kind === "block")
        return [{ t: 0, x: add(p.real.center, d, Math.max(...p.real.points.map((q) => dot(q, d))) - dot(p.real.center, d)) }];
      const h = p.plate.nodes.map((q) => dot(q, d)),
        top = Math.max(...h);
      return own(h.flatMap((v, i) => (v > top - p.plate.size * 0.5 ? [i] : [])));
    }
    return point(place, line).map((q) => {
      const s = p.kind === "beam" ? p.beam.near(q) : { t: nearest(p, q) },
        away = length(sub(q, p.kind === "beam" ? p.beam.at(s.t) : p.plate.nodes[s.t]));
      if (away > Math.max(...p.real.high.map((v, k) => v - p.real.low[k])) * 0.5 && !meant)
        warnings.push(
          `Line ${line}: ${place} is ${apart(away)} away from ${p.name}. If you mean that, say why in a note at the end of the line.`,
        );
      landed.push({ line, part: p.name, place, asked: q, away });
      return { t: s.t, x: q };
    });
  }
  // Lay each plate's grid out again, now that it's known where things join, hold and load it.
  for (const p of parts.values())
    if (p.kind === "plate") {
      const through = [],
        has = (list, line) => list.some((n) => find(n, line).includes(p.name));
      for (const c of spec.connects)
        if (has(c.a, c.line) || has(c.b, c.line)) {
          if (c.places) for (const w of c.places) through.push(...point(w, c.line));
          if (c.along && [...c.a, ...c.b].flatMap((v) => find(v, c.line)).some((n) => parts.get(n)?.kind === "block"))
            throw new Fault(c.line, "A block is one lump, so name its places with at, not along.");
          if (c.along)
            for (const n of [...c.a, ...c.b].flatMap((v) => find(v, c.line))) {
              const o = parts.get(n);
              if (o?.kind === "beam") through.push([o.beam.at(0), o.beam.at(o.beam.long)], o.beam.at(0), o.beam.at(o.beam.long));
            }
        }
      for (const l of [...spec.supports, ...spec.cases.flatMap((c) => [...c.supports, ...c.loads])])
        if (has(l.parts, l.line))
          for (const w of l.places ?? [l.place]) if (w && w !== "middle" && !SIDES[w]) through.push(...point(w, l.line));
      if (through.length) p.plate = found.sheet(p.name, p.idea.size, through);
    }
  for (const c of spec.checks)
    c.ends = c.between?.map(([name, place]) => {
      const [part, ...more] = find(name, c.line).filter((n) => parts.has(n));
      if (!part || more.length)
        throw new Fault(
          c.line,
          `Name one idealized part for each end, as in: check moves(rotor.axis to table at [0, 0, 100] along z) < 0.05 mm`,
        );
      return { part, at: point(place, c.line)[0] };
    });
  const nearest = (p, q) =>
    p.plate.nodes.reduce(
      (b, n, i) => {
        const d = length(sub(n, q));
        return d < b.d ? { d, i } : b;
      },
      { d: Infinity },
    ).i;
  const where = (p, t) => (p.kind === "beam" ? p.beam.at(t) : p.plate.nodes[t]);

  // ---------- Joints ----------
  const joints = [];
  const far = []; // places that don't reach their parts, told all at once
  for (const c of spec.connects) {
    // What a * takes in and the model ignores has no say in it
    const own = (w) => find(w, c.line).filter((n) => !w.includes("*") || !ignored.has(n)),
      A = c.a.flatMap(own),
      B = c.b.flatMap(own);
    const hit = new Set(),
      both = new Set(); // with the same parts on both sides, each pair counts once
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
        const join = (x, s, t, spot, bolt = c.bolt) =>
          joints.push({
            a: p,
            b: q,
            x,
            s,
            t,
            spot,
            turns: c.turns,
            pinned: c.pinned,
            bears: c.bears,
            push: c.push,
            hinge: c.hinge,
            slides: c.slides,
            // Its holes are measured where it goes through each of the two
            bolt: bolt && (bolt.on ? bolt : { ...bolt, ...found.holed(a, b, x, bolt) }),
            component: c.component && { ...rated(c), way: c.component.way },
            weld: c.welded ? asBuilt(c, p, q) : c.weld && { ...c.weld, line: () => found.seam(`${a} ${b}`), thin: [p, q].map(thickness) },
            note: c.note,
            line: c.line,
          });
        if (c.bolted) {
          const own = found.bolts.flatMap((o) => {
            const stack = o.plies.filter((l) => !ignored.has(l.body.name)),
              i = stack.findIndex((l) => l.body.name === a || l.body.name === b),
              next = stack[i + 1];
            return next && [a, b].includes(next.body.name) && next.body !== stack[i].body ? [{ o, one: stack[i], two: next }] : [];
          });
          if (!own.length && c.meet) continue;
          if (!own.length)
            throw new Fault(
              c.line,
              `No bolt in the design goes through both ${a} and ${b}. Add it to the assembly, as in: bolt mount = "M10 10.9" at ${a}.holes`,
            );
          hit.add(a);
          if (A.includes(b)) hit.add(b);
          for (const { o, one, two } of own) {
            const x = add(o.at, o.way, (one.high + two.low) / 2),
              on = one.body.name === a ? [one, two] : [two, one];
            join(x, ...[p, q].map((p) => (p.kind === "beam" ? p.beam.near(x).t : nearest(p, x))), `bolt ${o.name}`, {
              ...o.f,
              way: o.way,
              text: `${o.name}, ${o.size}`,
              on,
              at: o.at,
            });
          }
          continue;
        }
        if (c.places) {
          // With several places and several pairs, each place goes to the pair whose part it's nearest to. At a single one, all meet.
          const single = c.places.flatMap((place) => point(place, c.line)).length === 1;
          for (const place of c.places)
            for (const x of point(place, c.line)) {
              const gap = (o) => length(sub(x, o.kind === "beam" ? o.beam.at(o.beam.near(x).t) : o.plate.nodes[nearest(o, x)]));
              if (
                !single &&
                (A.length > 1 ? A.some((n) => gap(parts.get(n)) < gap(p) - 1e-6) : B.some((n) => gap(parts.get(n)) < gap(q) - 1e-6))
              )
                continue;
              for (const o of [p, q]) {
                // a joint should be on or near both parts. A bought component may reach out, as a rod end does.
                const out = Math.hypot(...[0, 1, 2].map((d) => Math.max(0, o.real.low[d] - x[d], x[d] - o.real.high[d]))),
                  allow = Math.max(c.component ? 60 : 10, 0.5 * (o.kind === "beam" ? Math.max(...o.size) : o.plate.typical));
                if (out > allow) far.push(new Fault(c.line, `${place} is ${apart(out)} away from ${o.name}, so it can't join it.`));
              }
              join(
                x,
                p.kind === "beam" ? p.beam.near(x).t : nearest(p, x),
                q.kind === "beam" ? q.beam.near(x).t : nearest(q, x),
                `at ${place}`,
              );
            }
        } else if (c.along) {
          const pairs = new Map();
          if (p.kind === "beam" && q.kind === "beam") {
            const n = Math.max(6, p.pieces);
            for (let i = 0; i <= n; i++) {
              const s = p.from + ((p.to - p.from) * i) / n,
                e = q.beam.near(p.beam.at(s));
              if (e.t > 1e-6 && e.t < q.beam.long - 1e-6) join(add(p.beam.at(s), sub(q.beam.at(e.t), p.beam.at(s)), 0.5), s, e.t);
            }
          } else {
            const [f, g] = p.kind === "plate" ? [p, q] : [q, p];
            if (g.kind === "beam") {
              // the plate's points under the beam's line, one for each step along it
              f.plate.nodes.forEach((x, n) => {
                const o = g.beam.near(x),
                  t = Math.max(g.from, Math.min(g.to, o.t)),
                  y = g.beam.at(t),
                  d = length(sub(x, y)),
                  k = Math.round(o.t / f.plate.size),
                  was = pairs.get(k);
                if (Math.abs(dot(sub(x, y), g.beam.way(t))) < f.plate.size * 0.6 && !(was?.d <= d + 1e-6)) pairs.set(k, { t, n, d, x: y });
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
        } else if (![p, q].some((o) => o.kind === "plate") && [p, q].some((o) => o.kind === "block")) {
          // A lump and its neighbor join where their surfaces touch
          const x = found.touch(`${a} ${b}`)?.at;
          if (!x && c.meet) continue;
          if (!x)
            throw new Fault(
              c.line,
              `${a} and ${b} don't touch. If something joins them, name its place, as in: connect ${a} to ${b} at SCREW: pinned.`,
            );
          hit.add(a);
          if (A.includes(b)) hit.add(b);
          join(x, ...[p, q].map((o) => (o.kind === "beam" ? o.beam.near(x).t : 0)));
        } else {
          if (p.kind !== "beam" || q.kind !== "beam")
            throw new Fault(
              c.line,
              `Say where the ${p.kind !== "beam" ? p.kind : q.kind} is held, as in: connect ${a} to ${b} at SCREW: pinned, or connect ${a} to ${b} along: rigid.`,
            );
          const slack = 0.25 * Math.max(...p.size, ...q.size);
          if (c.meet && [0, 1, 2].some((d) => p.real.low[d] > q.real.high[d] + slack || q.real.low[d] > p.real.high[d] + slack)) continue;
          // Where the two lines come closest.
          let best = { d: Infinity };
          for (let i = 0; i <= 200; i++) {
            const s = (p.beam.long * i) / 200,
              o = q.beam.near(p.beam.at(s));
            if (o.d < best.d) best = { s, ...o };
          }
          for (let w = p.beam.long / 200; w > 0.01; w /= 2)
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
              continue;
          }
          hit.add(a);
          if (A.includes(b)) hit.add(b);
          const start = best.s < p.beam.long / 2,
            inside = (s) => {
              const x = p.beam.at(s),
                o = q.beam.near(x),
                r = sub(x, q.beam.at(o.t));
              return length(r) < q.beam.reaches(o.t, unit(r)) + 1e-6 && length(r) < q.beam.reaches(o.t, unit(r)) + 1;
            };
          let s = best.s;
          const edge = Math.min(best.s, p.beam.long - best.s),
            most = q.beam.reaches(best.t, p.beam.way(best.s)) * 2 + 1;
          if (edge < Math.max(most, p.beam.long * 0.12)) {
            // it ends in the other part, so its beam starts where it comes out
            const step = p.beam.long / 1000,
              go = start ? 1 : -1;
            let k = start ? 0 : p.beam.long,
              moved = 0;
            s = k;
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
        }
      }
    if (c.meet && !c.places && !c.along)
      for (const a of A) if (!hit.has(a)) throw new Fault(c.line, `${a} doesn't meet any of ${B.join(", ")}.`);
  }
  if (far.length) throw new Fault(far[0].line, far.map((f, i) => (i ? `line ${f.line}: ${f.message}` : f.message)).join("\n  "));
  for (const j of joints) {
    j.a.links++;
    j.b.links++;
  }

  // ---------- Points and pieces ----------
  const nodes = [],
    tag = [],
    add1 = (p, name, t) => {
      nodes.push(p);
      tag.push({ part: name, t });
      return nodes.length - 1;
    };
  const clamp = (p, t) => Math.max(p.from, Math.min(p.to, t));
  const holds = [],
    pushes = [];
  const place = (list, into, k) => {
    for (const s of list) {
      const own = s.parts.flatMap((v) => find(v, s.line)),
        lost = own.find((n) => !parts.has(n)),
        /** With several parts and several points, each point goes to the part that it's nearest to. */
        shared = own.length > 1 && s.places.length > 1 && s.places.every((w) => w !== "middle" && !SIDES[w]);
      if (lost) throw new Fault(s.line, `${lost} is ignored, so it can't be held.`);
      const off = (n, x) => length([0, 1, 2].map((d) => Math.max(0, parts.get(n).real.low[d] - x[d], x[d] - parts.get(n).real.high[d])));
      for (const w of s.places) {
        const x = shared && point(w, s.line)[0],
          least = shared && Math.min(...own.map((n) => off(n, x)));
        for (const n of own)
          if (!shared || off(n, x) <= least + 1e-6)
            for (const { t, x } of spots(parts.get(n), w, s.line, s.note)) into.push({ p: parts.get(n), t, x, s, k });
      }
    }
  };
  place(spec.supports, holds, -1);
  spec.cases.forEach((c, k) => {
    place(c.supports, holds, k);
    for (const l of c.loads) {
      const ps = l.parts
        .flatMap((v) => find(v, l.line))
        .map(
          (n) =>
            parts.get(n) ??
            (() => {
              throw new Fault(l.line, `${n} is ignored, so it can't be loaded. Put the load on what it's fixed to.`);
            })(),
        );
      pushes.push({ l, k, ps, at: l.place && ps.map((p) => spots(p, l.place, l.line, l.note)) });
    }
  });
  for (const p of parts.values())
    if (p.kind === "beam") {
      const stops = [p.from, p.to];
      for (const j of joints) {
        if (j.a === p) stops.push(clamp(p, j.s));
        if (j.b === p) stops.push(clamp(p, j.t));
      }
      for (const h of holds) if (h.p === p) stops.push(clamp(p, h.t));
      for (const o of pushes)
        o.at?.forEach((ts, i) => {
          if (o.ps[i] === p) stops.push(...ts.map(({ t }) => clamp(p, t)));
        });
      stops.sort((a, b) => a - b);
      const tight = Math.max(1, p.beam.long * 0.004),
        at = [];
      for (const t of stops)
        if (!at.length || t - at.at(-1) > tight) at.push(t);
        else if (t === p.to) at[at.length - 1] = at.length > 1 ? t : at[0];
      const all = [at[0]],
        step = (p.to - p.from) / p.pieces;
      for (let i = 1; i < at.length; i++) {
        const n = Math.max(1, Math.ceil((at[i] - at[i - 1]) / step - 1e-6));
        for (let k = 1; k <= n; k++) all.push(at[i - 1] + ((at[i] - at[i - 1]) * k) / n);
      }
      p.stops = all;
      p.ids = all.map((t) => add1(p.beam.at(t), p.name, t));
      p.node = (t) => p.ids[all.reduce((b, v, i) => (Math.abs(v - t) < Math.abs(all[b] - t) ? i : b), 0)];
    } else {
      p.ids = p.plate.nodes.map((q, i) => add1(q, p.name, i));
      p.node = (t) => p.ids[t];
    }

  /** What an I-beam's flanges add to its stiffness in twist when it rolls over: like so much more J, over the longest stretch that nothing holds. */
  const warping = (p, s) => {
    const name = p.body.part.steps.find((o) => o.do === "add")?.solid.sketch?.area.name,
      high = name && flanges(name);
    if (!high) return undefined;
    const held = [
        ...joints.flatMap((j) => [...(j.a === p ? [j.s] : []), ...(j.b === p ? [j.t] : [])]),
        ...holds.filter((h) => h.p === p).map((h) => h.t),
      ].sort((a, b) => a - b),
      // past its last hold, an end swings freely, as half of a stretch twice as long
      long = held.length
        ? Math.max(2 * (held[0] - p.from), 2 * (p.to - held.at(-1)), ...held.slice(1).map((v, i) => v - held[i]))
        : p.to - p.from;
    return ((p.material.E / p.material.G) * Math.min(s.Iy, s.Iz) * (high / 2) ** 2 * Math.PI ** 2) / long ** 2;
  };
  const beams = [],
    plates = [],
    share = new Float64Array(nodes.length);
  // A coped end is only a pair of lips. Where it's welded, the weld and the other part make up the rest, so take the whole section.
  const whole = (p, mid) => {
    const end = mid < p.beam.long / 2 ? 0 : p.beam.long,
      deep = Math.min(p.size[0], p.beam.long / 4),
      here = (t) => Math.abs(t - end) < deep,
      welded = here(mid) && joints.some((j) => j.weld && ((j.a === p && here(j.s)) || (j.b === p && here(j.t))));
    return p.beam.section(welded ? Math.abs(end - deep) : mid);
  };
  for (const p of parts.values())
    if (p.kind === "beam")
      for (let i = 1; i < p.ids.length; i++) {
        const [s, e] = [p.stops[i - 1], p.stops[i]],
          mid = (s + e) / 2,
          net = sized(whole(p, mid)),
          zone = p.filled.find(([t, r]) => Math.abs(mid - t) < r);
        let full = net;
        if (zone) {
          const outs = [zone[0] - zone[1] - 3, zone[0] + zone[1] + 3]
            .filter((t) => t > 2 && t < p.beam.long - 2 && !p.filled.some(([u, r]) => Math.abs(u - t) < r))
            .map((t) => p.beam.section(t))
            .filter(Boolean);
          if (outs.length) {
            const f = sized(outs.sort((a, b) => b.A - a.A)[0]);
            if (f.A > net.A) full = f;
          }
        }
        beams.push({
          ends: [p.ids[i - 1], p.ids[i]],
          E: p.material.E,
          G: p.material.G,
          ...full,
          net,
          part: p,
          mid,
          flanges: warping(p, full),
        });
        const L = length(sub(nodes[p.ids[i]], nodes[p.ids[i - 1]])) * full.A;
        share[p.ids[i - 1]] += L / 2;
        share[p.ids[i]] += L / 2;
      }
    else
      for (const q of p.plate.quads) {
        const m = p.material,
          g = p.grain ? p.plate.axes["xyz".indexOf(p.grain)] : p.plate.U;
        plates.push({
          corners: q.corners.map((c) => p.ids[c]),
          t: q.t,
          E1: m.E,
          E2: m.across,
          nu: m.across < m.E / 2 ? 0.35 : m.nu,
          G12: m.G,
          G13: m.G,
          G23: m.across < m.E / 2 ? m.G / 4 : m.G,
          along: g,
          part: p,
        });
        for (const c of q.corners) share[p.ids[c]] += (q.t * q.area) / 4;
      }
  for (const p of parts.values()) if (p.kind === "block") share[p.ids[0]] = 1;
  const total = (p) => p.ids.reduce((s, i) => s + share[i], 0);

  // How the joints hold. Rigid ones are just very stiff.
  const stiff = (p, t) => {
    if (p.kind === "block") {
      const L = p.plate.size;
      return { pull: p.material.E * L * 10, bend: p.material.E * L ** 3 };
    }
    if (p.kind === "plate") {
      const h = p.plate.typical,
        a = p.plate.size;
      return { pull: p.material.E * h * RIGID, bend: p.material.E * h ** 3 * RIGID * (a / h) };
    }
    const f = p.beam.section(clamp(p, t)),
      I = Math.max(f.uu, f.vv),
      d = Math.sqrt(f.A);
    return { pull: (p.material.E * f.A * RIGID) / d, bend: (p.material.E * I * RIGID) / d };
  };
  const made = joints.map((j) => {
    if (j.bears) {
      // pushes one way only, along the plate's thickness or the line between the two
      const [p, q] = [nodes[j.a.node(j.s)], nodes[j.b.node(j.t)]],
        gap = sub(p, q),
        sheet = [j.a, j.b].find((o) => o.kind === "plate");
      let n = j.push ?? (sheet ? sheet.plate.W : unit(gap));
      if (!j.push) {
        if (Math.abs(dot(gap, n)) < 0.1)
          throw new Fault(j.line, `I can't tell which way ${j.b.name} pushes ${j.a.name}. Say so, as in: bears [0, 0, 1].`);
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
    const loose = j.slides.map((d) => d);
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
      slide = (a) => (loose.some((d) => Math.abs(dot(d, a)) > 0.999) ? 0 : pull);
    const k = j.hinge
      ? [...axes.map(slide), 0, bend, bend]
      : [loose[0] ? 0 : pull, loose[1] ? 0 : pull, pull, j.pinned && line ? bend : turn, turn, turn];
    return { ends: [j.a.node(j.s), j.b.node(j.t)], at: j.x, axes, k, joint: j };
  });

  // ---------- Holding and loading ----------
  // A foot that rests is a one-way joint to a point of the floor, which never moves. So is a support that's away from the
  // part's middle line, though that one holds both ways.
  const grounds = holds
    .filter(
      (h) =>
        h.s.rests || h.s.hinge || h.s.slides.length || length(sub(h.x, nodes[h.p.node(h.p.kind === "beam" ? clamp(h.p, h.t) : h.t)])) > 0.5,
    )
    .map((h) => {
      h.off = true;
      const t = h.p.kind === "beam" ? clamp(h.p, h.t) : h.t,
        foot = h.p.node(t),
        at = h.x,
        x = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0],
        { pull, bend } = stiff(h.p, h.t),
        oneway = h.s.rests;
      // Its own axes: a hinge's first, or the ways that it slides.
      const [f, g] = h.s.hinge ? [h.s.hinge] : h.s.slides,
        side = (a) => unit(cross(a, Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
        v =
          f &&
          (g
            ? unit(
                sub(
                  g,
                  f.map((c) => c * dot(f, g)),
                ),
              )
            : side(f)),
        turned = f && [f, v, cross(f, v)],
        free = (a) => h.s.slides.some((d) => Math.abs(dot(d, a)) > 0.999);
      const k = oneway
        ? [pull, h.s.grips ? pull : 0, h.s.grips ? pull : 0, 0, 0, 0]
        : turned
          ? [
              ...turned.map((a) => (free(a) ? 0 : pull)),
              ...(h.s.hinge ? [0, bend, bend] : h.s.holds.includes(3) ? [bend, bend, bend] : [0, 0, 0]),
            ]
          : [0, 1, 2, 3, 4, 5].map((d) => (h.s.holds.includes(d) ? (d < 3 ? pull : bend) : 0));
      return {
        ends: [foot, add1(at, h.p.name, t)],
        at,
        axes: oneway
          ? [up, x, cross(up, x)]
          : (turned ?? [
              [1, 0, 0],
              [0, 1, 0],
              [0, 0, 1],
            ]),
        k,
        oneway,
        on: h.k,
        part: h.p.name,
        way: h.s.hinge,
        grips: h.s.grips,
        note: h.s.note,
      };
    });
  const gravity = up.map((v) => -v),
    cases = spec.cases.map((c, k) => {
      const held = new Map(),
        loads = [];
      for (const h of holds)
        if (!h.off && (h.k === -1 || h.k === k)) {
          const n = h.p.node(h.p.kind === "beam" ? clamp(h.p, h.t) : h.t);
          for (const d of h.s.holds) held.set(n * 6 + d, [n, d]);
        }
      const floor = grounds.filter((g) => g.on === -1 || g.on === k);
      for (const g of floor) for (let d = 0; d < 6; d++) held.set(g.ends[1] * 6 + d, [g.ends[1], d]);
      if (!held.size) throw new Fault(c.line, `Nothing holds the design in "${c.name}". Add a support.`);
      if (spec.gravity)
        for (const p of parts.values()) {
          const w = (p.grams / 1000) * 9.80665,
            all = total(p);
          for (const i of p.ids) loads.push([i, [...gravity.map((g) => (g * w * share[i]) / all), 0, 0, 0], true]);
        }
      for (const o of pushes)
        if (o.k === k) {
          if (!o.at) {
            const all = o.ps.reduce((s, p) => s + total(p), 0);
            for (const p of o.ps) for (const i of p.ids) loads.push([i, [...o.l.force.map((f) => (f * share[i]) / all), 0, 0, 0]]);
            continue;
          }
          const spots1 = o.ps.flatMap((p, n) => o.at[n].map(({ t, x }) => [p, t, x])),
            part = 1 / spots1.length;
          for (const [p, t, x] of spots1) {
            const c0 = where(p, p.kind === "beam" ? clamp(p, t) : t);
            let near = o.l.within ? p.ids.filter((i) => length(sub(nodes[i], c0)) <= o.l.within) : [];
            if (!near.length) near = [p.node(p.kind === "beam" ? clamp(p, t) : t)];
            const all = near.reduce((s, i) => s + share[i], 0);
            for (const i of near) {
              const f = (part * share[i]) / all,
                F = o.l.force?.map((v) => v * f);
              const arm = F && sub(x, o.l.within ? c0 : nodes[i]);
              loads.push([i, F ? [...F, ...cross(arm, F)] : [0, 0, 0, ...o.l.moment.map((v) => v * f)], undefined, arm]);
            } // away from the middle line, a force also turns it
          }
        }
      if (!c.loads.length && !spec.gravity) throw new Fault(c.line, `"${c.name}" has no load.`);
      return {
        name: c.name,
        held: [...held.values()],
        loads,
        touched: holds
          .filter((h) => !h.off && (h.k === -1 || h.k === k))
          .map((h) => ({
            part: h.p.name,
            node: h.p.node(h.p.kind === "beam" ? clamp(h.p, h.t) : h.t),
            only: h.s.holds,
            note: h.s.note,
          })),
      };
    });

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
  const adrift = [...parts.values()].filter((p) => p.links === 0 && parts.size > 1 && !holds.some((h) => h.p === p)).map((p) => p.name);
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
    units: design.units,
    up,
    matrices: new Map([...parts].map(([n, p]) => [n, p.body.matrix])),
    parts,
    nodes,
    tag,
    beams,
    plates,
    joints: made,
    grounds,
    cases,
    landed,
    notes: [...new Set(notes)],
    warnings: [...new Set(warnings)],
    settings,
  };
}

/** The model as plain numbers, for one case: what solve.mjs takes. */
export const numbers = (m, k) => ({
  nodes: m.nodes,
  beams: m.beams,
  plates: m.plates,
  joints: [
    ...m.joints.map((j) => ({ ends: j.ends, at: j.at, axes: j.axes, k: j.k, oneway: j.oneway })),
    ...m.grounds.map((g) => ({
      ends: g.ends,
      at: g.at,
      axes: g.axes,
      k: g.on === -1 || g.on === k ? g.k : g.k.map(() => 0),
      oneway: g.oneway,
    })),
  ],
  held: [
    ...m.cases[k].held,
    ...m.grounds.filter((g) => g.on !== -1 && g.on !== k).flatMap((g) => [0, 1, 2, 3, 4, 5].map((d) => [g.ends[1], d])),
  ],
  loads: m.cases[k].loads,
});
