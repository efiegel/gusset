// Moves a mechanism through its travel, and works out what its springs do on the way.
//
//   const lid = await motion("designs/box");                  // reads NAME.motion, and builds the design at each step
//   lid.rows;                                              // [{ at, opening, lean, ... }], in mm and degrees
//   lid.rest(60);  lid.land(60, 80);                    // where 60 kg settles, and what dropping it 80 mm does
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build, moved, openDesign } from "../design.ts";
import { Fault } from "../language/words.ts";
import { read } from "./read.js";

const G = 9806.65; // mm/s2
const DEG = 180 / Math.PI;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The motion studies in a folder, by name. */
export const studies = (folder) =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".motion"))
    .map((f) => f.slice(0, -".motion".length));

export async function motion(folder, name = studies(folder)[0], { pose = {}, steps = 24 } = {}) {
  if (!name) throw Error(`${folder} has no motion study yet. Write one as NAME.motion: see gusset guide motion.`);
  const study = read(readFileSync(join(folder, `${name}.motion`), "utf8"));
  const design = openDesign(folder),
    up = [0, 0, 1];
  const at = async (value) => {
    try {
      return await build(design, { pose: value === undefined ? pose : { ...pose, [study.move.joint]: value } });
    } catch (e) {
      throw value === undefined ? e : Error(`At ${study.move.joint} = ${+value.toFixed(2)}: ${e.message}`);
    }
  };
  const joints = (await at()).joints,
    joint = joints.find((j) => j.name === study.move.joint);
  if (!joint)
    throw new Fault(study.move.line, `There's no joint called ${study.move.joint}. Joints: ${joints.map((j) => j.name).join(", ")}.`);
  const [from, to] = [study.move.from ?? joint.limit?.[0], study.move.to ?? joint.limit?.[1]];
  if (from === undefined || to === undefined)
    throw new Fault(study.move.line, `${joint.name} has no limits, so say how far it moves, as in: move ${joint.name} -10..12 deg`);

  const rows = [];
  for (let i = 0; i <= steps; i++) {
    const q = from + ((to - from) * i) / steps,
      place = places(await at(q)),
      row = { at: q };
    for (const w of study.watches) row[w.name] = w.sign * look(w, place, up);
    for (const s of study.springs) row[s.name] = gap(place(s.a, s.line).o, place(s.b, s.line).o);
    if (study.load) row.ground = dot(place(study.load.place, study.load.line).o, up);
    rows.push(row);
  }
  return new Motion(study, joint, rows, design.inches);
}

/** Finds a named point such as lid.edge, where it stands in this pose. */
export const places = ({ bodies, skeletons }) => {
  const all = [...bodies, ...skeletons];
  return (name, line) => {
    const cut = name.lastIndexOf("."),
      body = all.find((b) => b.name === name.slice(0, cut)),
      f = body?.frames[name.slice(cut + 1)]?.[0];
    if (!f)
      throw new Fault(
        line,
        body
          ? `${body.name} has no frame called ${name.slice(cut + 1)}. It has: ${Object.keys(body.frames).join(", ")}.`
          : `There's no part called ${name.slice(0, cut)}. Parts: ${all.map((b) => b.name).join(", ")}.`,
      );
    const o = moved(body.matrix, f.at);
    return {
      o,
      z: moved(
        body.matrix,
        f.at.map((v, k) => v + f.z[k]),
      ).map((v, k) => v - o[k]),
    };
  };
};
const gap = (a, b) => Math.hypot(...a.map((v, d) => v - b[d]));
function look({ kind, a, b, line }, place, up) {
  const p = place(a, line);
  if (kind === "distance") return gap(p.o, place(b, line).o);
  if (kind === "height") return dot(p.o, up);
  if (kind === "slope") return Math.asin(Math.max(-1, Math.min(1, dot(p.z, up)))) * DEG;
  if (kind === "heading") return (up[2] ? Math.atan2(p.z[1], p.z[0]) : Math.atan2(-p.z[2], p.z[0])) * DEG;
  return p.o["xyz".indexOf(kind)];
}

export class Motion {
  constructor(study, joint, rows, inch) {
    Object.assign(this, { study, joint, rows, inch });
    if (!study.load || !study.springs.length) return;
    // From the wheel hanging free to fully up, by how far the ground has pushed it: `s`, in mm.
    const up = [...rows].sort((a, b) => a.ground - b.ground);
    if (up.some((r, i) => i && r.ground - up[i - 1].ground < 1e-6) || !monotone(rows.map((r) => r.ground)))
      throw new Fault(
        study.load.line,
        `${study.load.place} doesn't go steadily up over this travel, so I can't balance it. Move the joint less far.`,
      );
    this.push = up.map((r, i) => {
      const a = up[Math.max(0, i - 1)],
        b = up[Math.min(up.length - 1, i + 1)];
      let force = 0,
        damp = 0;
      for (const s of study.springs) {
        // Virtual work: the ground's force times its movement is the spring's force times its own.
        const ratio = -(b[s.name] - a[s.name]) / (b.ground - a.ground);
        force += Math.max(0, s.rate * (s.free - r[s.name])) * ratio;
        damp += s.damper * ratio ** 2;
      }
      return { at: r.at, s: r.ground - up[0].ground, force, damp };
    });
  }
  /** What the ground's push is, in N, and where the joint stands, with the wheel pushed up `s` mm. */
  pushed(s) {
    const p = this.push,
      i = Math.max(1, p.findIndex((r) => r.s >= s) === -1 ? p.length - 1 : p.findIndex((r) => r.s >= s)),
      t = (s - p[i - 1].s) / (p[i].s - p[i - 1].s),
      mix = (k) => p[i - 1][k] + (p[i][k] - p[i - 1][k]) * t;
    return { s, at: mix("at"), force: mix("force"), damp: mix("damp") };
  }
  /** Where `kg` on this one wheel settles. `hangs` if the spring holds it at full droop, `bottoms` if it can't hold it. */
  rest(kg) {
    const W = (kg * G) / 1000,
      far = this.push.at(-1).s;
    if (this.pushed(0).force >= W) return { ...this.pushed(0), hangs: true };
    if (this.pushed(far).force < W) return { ...this.pushed(far), bottoms: true };
    let [lo, hi] = [0, far];
    for (let i = 0; i < 50; i++) this.pushed((lo + hi) / 2).force < W ? (lo = (lo + hi) / 2) : (hi = (lo + hi) / 2);
    return this.pushed(hi);
  }
  /** Drops `kg` from `drop` mm onto this wheel. The wheel's own mass and the tire's give are left out. */
  land(kg, drop) {
    const m = kg / 1000, // N s2/mm
      far = this.push.at(-1).s,
      dt = 1e-5;
    let v = Math.sqrt(2 * G * drop),
      s = 0,
      most = { force: 0 };
    const pull = (s, v) => {
      const p = this.pushed(s);
      return { ...p, force: p.force + p.damp * v };
    };
    while (v > 0 && s < far) {
      const p = pull(s, v);
      if (p.force > most.force) most = p;
      const half = v + (G - p.force / m) * (dt / 2); // midpoint rule
      v += (G - pull(s + (v * dt) / 2, half).force / m) * dt;
      s += half * dt;
    }
    return {
      ...most,
      deepest: this.pushed(Math.min(s, far)),
      bottoms: s >= far ? Math.max(0, v) : 0,
      start: Math.sqrt(2 * G * drop),
    };
  }
  /** Each check, with the least and most that it saw. */
  checks() {
    return this.study.checks.map((c) => {
      const all = this.rows.map((r) => r[c.name]),
        [low, high] = [Math.min(...all), Math.max(...all)];
      return { ...c, seen: [low, high], ok: low >= c.low - 1e-9 && high <= c.high + 1e-9 };
    });
  }
}
const monotone = (v) => v.every((x, i) => !i || x > v[i - 1]) || v.every((x, i) => !i || x < v[i - 1]);
