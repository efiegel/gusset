// Turns a solver's answers into stresses, joint loads and margins.
import { cross, dot, length, sub, unit } from "./measure.js";
import { numbers } from "./model.js";
import { bolt, clamped, component, weld } from "./hold.js";
import { buckling } from "./buckling.js";
import { settle } from "./contact.js";

const WAYS = ["slide along x", "slide along y", "slide along z", "turn about x", "turn about y", "turn about z"];

/** Solves one case of a prepared model. Gives what every part, joint and support carries, or `tips` if nothing holds it. */
export function run(m, k) {
  const c = m.cases[k],
    model = numbers(m, k),
    r = settle(model);
  if (r.unsettled)
    throw Error(`Case "${c.name}": I couldn't settle which parts touch. Make its plates finer, or replace some bears or rests lines.`);
  if (r.tips) {
    const t = m.tag[r.tips.node],
      up = m.grounds.filter((_, i) => r.open.has(m.joints.length + i)).map((g) => g.part);
    return {
      m,
      case: c.name,
      k,
      tips: `${up.length ? `${up.join(", ")} lift${up.length === 1 ? "s" : ""} off, and then` : "Parts lift off, and then"} nothing holds it (${t.part} is free to ${WAYS[r.tips.way]})`,
    };
  }
  if (r.loose) {
    const t = m.tag[r.loose.node];
    throw Error(
      `Case "${c.name}" isn't held firmly enough: ${t.part} is free to ${WAYS[r.loose.way]}. Add a support, or let a joint hold more than pinned or bears does. A foot that only rests can slide: use rests, grips if it wouldn't.`,
    );
  }
  // Rounding can leave a mechanism with a trace of stiffness. Then something "moves" farther than the design is big.
  const size = length([0, 1, 2].map((d) => Math.max(...m.nodes.map((p) => p[d])) - Math.min(...m.nodes.map((p) => p[d])))),
    far = Math.max(...r.moved.map((u) => length(u.slice(0, 3))));
  if (far > size) throw Error(`Case "${c.name}" isn't held: it can fold or spin freely. ${loosest(m, r.moved)}`);
  return { m, case: c.name, k, ...judge(m, c, { ...r, bow: bowing(model, r) }) };
}

/** An I-beam's flanges bend as it twists, which holds it upright longer. That only shows in how it rolls over, so it's added just for that. */
function bowing(model, r) {
  const bow = buckling(model, r);
  if (!(bow.factor < 50) || !bow.rolled.some((v) => v > 0) || !model.beams.some((b) => b.flanges)) return bow;
  const stiff = { ...model, beams: model.beams.map((b) => ({ ...b, J: b.J + (b.flanges ?? 0) })) };
  return buckling(stiff, settle(stiff));
}

/** The joint that turns the most, for a model that folds up. */
function loosest(m, moved) {
  const turns = m.joints
    .map((j) => ({ j, by: sub(moved[j.ends[1]].slice(3), moved[j.ends[0]].slice(3)) }))
    .sort((a, b) => length(b.by) - length(a.by));
  if (!turns.length || !length(turns[0].by)) return "Add a support.";
  const top = turns.filter((t) => length(t.by) > 0.5 * length(turns[0].by)).slice(0, 3),
    say = ({ j, by }) =>
      `${j.joint.a.name} to ${j.joint.b.name}, about [${unit(by)
        .map((v) => v.toFixed(1))
        .join(", ")}]`;
  return `The joints that turn most: ${top.map(say).join("; ")}. Something in the real design stops that. Put it in: a stop, a hinge or universal joint in place of a ball, or a support.`;
}

/** The stresses on a beam piece's two cut faces: along the beam at each point of the rim, and the most from twist and shear. */
export function faces(m, b, f) {
  // Strength comes from the real cut, mortise and all, in its own directions.
  const s = b.net,
    x = unit(sub(m.nodes[b.ends[1]], m.nodes[b.ends[0]])),
    z = cross(x, unit(b.y)),
    ny = unit(s.y),
    nz = cross(x, ny);
  // forces on the cut face that looks along the beam
  return [f.slice(0, 6).map((v) => -v), f.slice(6)].map(([N, Vy, Vz, T, My, Mz]) => {
    const M = [0, 1, 2].map((d) => My * b.y[d] + Mz * z[d]),
      [a, q] = [dot(M, ny), dot(M, nz)],
      twist = (T * s.twistArm) / s.J;
    return {
      rim: s.rim.map(([py, pz]) => N / s.A + (a * pz) / s.Iy - (q * py) / s.Iz),
      twist,
      slip: Math.abs(twist) + (1.5 * Math.hypot(Vy, Vz)) / s.A,
    };
  });
}

/** How far real struts start from straight, for the usual welded and rolled sections: curve b of the European steel code. */
const CROOKED = 0.34;

/**
 * How many times bigger the loads could be before a beam piece fails, with its bending growing as the structure nears its bow.
 * `faces` is its stress on its two cut faces, `bow` the same for each shape in which the structure bows, and `top` its strength.
 * `crooked` is the stress that the first shape's own crookedness adds, per unit of that shape's.
 */
function grown(faces, bow, crooked, top, wood) {
  const limit = bow[0].factor * 0.99999,
    most = (f) => {
      const grow = bow.map((b) => f / b.factor / (1 - f / b.factor));
      let worst = 0;
      faces.forEach(({ rim, twist }, e) =>
        rim.forEach((v, k) => {
          let all = f * v;
          bow.forEach((b, n) => (all += f * b.by * grow[n] * b.faces[e].rim[k]));
          all = Math.abs(all) + crooked * grow[0] * Math.abs(bow[0].faces[e].rim[k]);
          worst = Math.max(worst, wood ? all : Math.hypot(all, Math.sqrt(3) * f * twist));
        }),
      );
      return worst;
    };
  let low = 0,
    high = limit;
  for (let i = 0; i < 50; i++) {
    const f = (low + high) / 2;
    if (most(f) > top) high = f;
    else low = f;
  }
  return low;
}

function judge(m, c, r) {
  const parts = Object.fromEntries([...m.parts.keys()].map((n) => [n, { factor: Infinity, stress: 0, moves: 0 }]));
  const note = (n, factor, stress, at, why) => {
    const p = parts[n];
    if (factor < p.factor) Object.assign(p, { factor, stress, at, why });
  };
  const beams = m.beams.map((b, i) => {
    const f = r.beams[i],
      mat = b.part.material,
      ends = [f.slice(0, 6), f.slice(6)];
    let worst = { stress: 0 };
    faces(m, b, f).forEach(({ rim, twist, slip }, e) => {
      for (const v of rim) {
        const all = mat.wood ? Math.abs(v) : Math.hypot(v, Math.sqrt(3) * twist);
        if (all > worst.stress) worst = { stress: all, pull: v, e, slip };
      }
      worst.shear = Math.max(worst.shear ?? 0, slip);
    });
    note(b.part.name, (mat.strength * b.part.keep) / worst.stress, worst.stress, m.nodes[b.ends[worst.e ?? 0]]);
    const big = (k1, k2) => Math.max(...ends.map((e) => Math.hypot(e[k1], k2 ? e[k2] : 0)));
    return {
      stress: worst.stress,
      pull: -ends[0][0],
      shear: big(1, 2),
      twist: big(3),
      bend: big(4, 5),
      slip: worst.shear,
    };
  });
  const plates = m.plates.map((p, i) => {
    const [N1, N2, N12, M1, M2, M12] = r.plates[i],
      mat = p.part.material;
    let stress = 0,
      share = 0;
    for (const s of [1, -1]) {
      const a = N1 / p.t + (s * 6 * M1) / p.t ** 2,
        b = N2 / p.t + (s * 6 * M2) / p.t ** 2,
        t = N12 / p.t + (s * 6 * M12) / p.t ** 2;
      const v =
        mat.across < mat.E / 2
          ? [Math.abs(a), Math.max(Math.abs(a) / mat.strength, Math.abs(b) / mat.strengthAcross)]
          : [Math.sqrt(a * a - a * b + b * b + 3 * t * t), Math.sqrt(a * a - a * b + b * b + 3 * t * t) / mat.strength];
      if (v[1] > share) {
        share = v[1];
        stress = mat.across < mat.E / 2 && Math.abs(b) / mat.strengthAcross > Math.abs(a) / mat.strength ? Math.abs(b) : v[0];
      }
    }
    note(p.part.name, p.part.keep / share, stress, m.nodes[p.corners[0]]);
    return { stress, use: share };
  });
  const joints = m.joints.map((j, i) => {
    const f = r.joints[i],
      F = [0, 1, 2].map((d) => j.axes.reduce((s, a, n) => s + a[d] * f[n], 0)),
      M = [0, 1, 2].map((d) => j.axes.reduce((s, a, n) => s + a[d] * f[3 + n], 0)),
      { a, b } = j.joint;
    let x =
      a.kind === "beam"
        ? a.beam.way(j.joint.s).map((v) => v * (j.joint.s > (a.from + a.to) / 2 ? 1 : -1))
        : unit(sub(m.nodes[j.ends[0]], j.at));
    if (a.kind === "plate") x = a.plate.W;
    const pull = dot(F, x),
      twist = dot(M, x);
    const { bolt: b1, component: c1, weld: w1 } = j.joint,
      holds = [
        b1 && bolt(b1, j.joint, F),
        c1 && component(c1, F),
        w1 && weld(w1, j.joint, j.at, F, M),
        b1?.proof && clamped(b1, j.joint, F),
      ].filter(Boolean);
    return {
      holds,
      way: j.joint.bolt?.way ?? j.joint.component?.way ?? j.joint.hinge,
      a: a.name,
      b: b.name,
      note: j.joint.note,
      spot: j.joint.spot,
      bears: !!j.oneway,
      open: r.open.has(i),
      link: j.joint.slides.length > 1,
      along: j.joint.spot === "along",
      at: j.at,
      F,
      M,
      pull,
      shear: length(
        sub(
          F,
          x.map((v) => v * pull),
        ),
      ),
      twist: Math.abs(twist),
      bend: length(
        sub(
          M,
          x.map((v) => v * twist),
        ),
      ),
    };
  });
  let most = 0;
  r.moved.forEach((u, i) => {
    const d = Math.hypot(u[0], u[1], u[2]),
      p = parts[m.tag[i].part];
    p.moves = Math.max(p.moves, d);
    if (d > Math.hypot(...r.moved[most].slice(0, 3))) most = i;
  });
  // The supports must carry exactly what was put on.
  const on = [0, 0, 0],
    back = [0, 0, 0];
  for (const [, f] of c.loads) for (const d of [0, 1, 2]) on[d] += f[d];
  for (const [n, d] of c.held) if (d < 3) back[d] += r.react[n][d];
  // Pushes that cancel out, as in a twist, still count
  const applied = c.loads.reduce((s, [, f]) => s + length(f), 0),
    gap = length(on.map((v, d) => v + back[d])) / Math.max(applied, 1);
  // A strut that's neither short nor slender fails before it would yield, and before a perfectly straight one would bow out. So bend
  // it on, in the shapes in which the structure bows, and start it a little crooked, as EN 1993-1-1, 5.3.2 (11), does.
  for (const p of Object.values(parts)) p.yields = p.factor;
  const bows = { factor: r.bow.factor, moves: r.bow.modes?.[0].shape };
  if (bows.factor < 50) {
    const cuts = m.beams.map((b, i) => faces(m, b, r.beams[i])),
      shapes = r.bow.modes.map((mode) => ({ ...mode, faces: m.beams.map((b, i) => faces(m, b, mode.beams[i])) })),
      bend = shapes[0].faces.map((f) => Math.max(...f.flatMap(({ rim }) => rim.map(Math.abs)))),
      by = new Map();
    r.bow.share.forEach((v, i) => by.set(m.beams[i].part, (by.get(m.beams[i].part) ?? 0) + v));
    // How crooked: from the squeeze where the part that causes it bends most.
    const [cause] = [...by].sort((u, v) => v[1] - u[1])[0],
      at = m.beams.reduce((w, b, i) => (b.part === cause && !(bend[i] <= bend[w]) ? i : w), -1),
      strength = cause.material.strength * cause.keep,
      own = m.beams.reduce((s, b, i) => (b.part === cause ? s + r.bow.rolled[i] : s), 0),
      rolls = own > 0.5 * by.get(cause),
      perfect = bows.factor * (rolls ? beams[at].stress : Math.max(0, -beams[at].pull) / m.beams[at].net.A),
      crooked = perfect > 0 ? (Math.max(0, CROOKED * (Math.sqrt(strength / perfect) - 0.2)) * perfect) / bend[at] : 0;
    bows.part = cause.name;
    bows.rolls = rolls;
    m.beams.forEach((b, i) => {
      const { strength, ultimate, wood } = b.part.material,
        bow = shapes.map((s) => ({ factor: s.factor, by: s.by, faces: s.faces[i] })),
        p = parts[b.part.name],
        f = grown(cuts[i], bow, crooked, strength * b.part.keep, wood);
      note(b.part.name, f, beams[i].stress, m.nodes[b.ends[0]], f < 0.93 * p.yields ? (rolls ? "rolling" : "buckling") : undefined);
      if (ultimate) p.breaks = Math.min(p.breaks ?? Infinity, grown(cuts[i], bow, crooked, ultimate * b.part.keep, wood));
    });
  }
  const feet = m.grounds
    .map((g, i) => ({ g, i: m.joints.length + i }))
    .filter(({ g }) => g.on === -1 || g.on === m.cases.indexOf(c))
    .map(({ g, i }) => {
      const f = r.joints[i],
        F = [0, 1, 2].map((d) => g.axes.reduce((s, a, n) => s + a[d] * f[n], 0)),
        M = [0, 1, 2].map((d) => g.axes.reduce((s, a, n) => s + a[d] * f[3 + n], 0)),
        up = dot(F, m.up);
      return {
        note: g.note,
        part: g.part,
        way: g.way,
        node: g.ends[0],
        at: g.at,
        rests: g.oneway,
        open: r.open.has(i),
        grips: g.grips,
        up,
        side: length(
          sub(
            F,
            m.up.map((v) => v * up),
          ),
        ),
        F,
        M,
      };
    });
  for (const t of c.touched) {
    const f = r.react[t.node].map((v, d) => (t.only.includes(d) ? v : 0)),
      F = f.slice(0, 3),
      up = dot(F, m.up);
    feet.push({
      note: t.note,
      part: t.part,
      node: t.node,
      at: m.nodes[t.node],
      rests: false,
      open: false,
      up,
      side: length(
        sub(
          F,
          m.up.map((v) => v * up),
        ),
      ),
      F,
      M: f.slice(3),
    });
  }
  return {
    forces: r.beams,
    feet,
    open: r.open,
    parts,
    beams,
    plates,
    joints,
    moved: r.moved,
    most,
    gap,
    applied,
    bows,
    unknowns: r.unknowns,
  };
}
