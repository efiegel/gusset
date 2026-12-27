// Turns a solver's answers into stresses, joint loads and margins.
import { add, cross, dot, length, sub, unit } from "./measure.ts";
import { holding } from "./loads.ts";
import { numbers } from "./model.ts";
import { bolt, clamped, component, weld, type Holds, type On } from "./hold.ts";
import { buckling, type Buckling } from "./buckling.ts";
import { swings } from "./modes.ts";
import { settle } from "./contact.ts";
import { matches } from "../language/names.ts";
import { off, type Stands, type Structure } from "./solve.ts";
import type { Point } from "../language/shapes.ts";
import type { Joint, Made, Through } from "./joints.ts";
import type { Case } from "./loads.ts";
import type { BeamPart, Material, Part, Ready } from "./model.ts";
import type { BeamPiece } from "./pieces.ts";

/** How a stress is made up: pulled, bent, twisted and so on, in MPa. `times` is how many times more wood takes along its grain than in shear. */
export type Mix = { pull: number; bending: number; warping: number; twist: number; shear: number; times: number };
/** How one part fares in a case. `factor` is how many times bigger the loads could be. */
export type Fares = {
  factor: number;
  stress: number;
  moves: number;
  at?: Point;
  /** How it fails, if it isn't by yielding. */ why?: "buckling" | "rolling";
  /** Where it's stressed most. */ peak?: { stress: number; at: Point; made?: Mix };
  /** Its factor if nothing bowed out. */ yields: number;
  /** Its factor on breaking, once bowing out counts. */ breaks?: number;
};
/** What a joint that can move is held by, or what would have to hold it. */
export type Held = { signed: number; name: string; slides: boolean; says: "HELD" | "HOLD" | "FREE"; by: number };
type Judged = ReturnType<typeof judge>;
/** A case that's solved. */
export type Stood = Judged & {
  m: Ready;
  case: string;
  k: number;
  held: Held[];
  /** How it swings by itself, if a check asks. */ swings?: { hz: number; part: string }[];
  tips?: undefined;
  skids?: undefined;
};
/** A case in which nothing holds it, and why. */
export type Fallen = { m: Ready; case: string; k: number; skids: boolean; tips: `${string} nothing holds it ${string}` } & {
  [K in Exclude<keyof Stood, "m" | "case" | "k" | "skids" | "tips">]?: undefined;
};
/** What one joint carries in a case. */
export type JointFares = Judged["joints"][number];
/** What the ground gives a part at one support. `up` is how much of it is up, and `side` the rest. */
export type Foot = {
  note: string;
  part: string;
  /** The hinge that it turns about, if it has one. */ way?: Point;
  node: number;
  at: Point;
  rests: boolean;
  open: boolean;
  grips?: boolean;
  up: number;
  side: number;
  F: Point;
  M: Point;
};
export type Run = Stood | Fallen;
/** The stresses on one cut across a beam, at each point of it that matters. */
export type Face = { rim: number[]; slide: number[]; twist: number; warp: number[]; hard: number[] };
/** A joint that something has to move. */
type Driven = Made & { pivot: NonNullable<Joint["pivot"]> };

const WAYS = ["slide along x", "slide along y", "slide along z", "turn about x", "turn about y", "turn about z"];

/** Solves one case of a prepared model. Gives what every part, joint and support carries, or `tips` if nothing holds it. */
export function run(m: Ready, k: number): Run {
  const c = m.cases[k],
    { model, r, locked, driven } = stands(m, k);
  if (r.unsettled) {
    const who = r.unsettled.map((i) =>
      i < m.joints.length
        ? `${m.joints[i].joint.a.name} on ${m.joints[i].joint.b.name}`
        : `${m.grounds[i - m.joints.length].part} on its support`,
    );
    throw Error(
      `Case "${c.name}": I couldn't settle which parts touch. ${who.length ? `These keep changing: ${[...new Set(who)].join(", ")}. ` : ""}Often nothing much presses them together: put what always stands on it in the case too. If they'd stay down anyway, hold them both ways, with pinned in place of bears or rests. Failing that, make its plates finer.`,
    );
  }
  if (r.tips) {
    const t = m.tag[r.tips.node],
      up = m.grounds.filter((_, i) => r.open.has(m.joints.length + i)).map((g) => g.part);
    return {
      m,
      case: c.name,
      k,
      /** Free only to slide or turn on a level floor, which isn't tipping. */ skids: [0, 1, 5].includes(r.tips.way),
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
  const folds = (moved: number[][]) => Error(`Case "${c.name}" isn't held: it can fold or spin freely. ${loosest(m, moved)}`);
  if (far > size) throw folds(r.moved);
  // Two links pushed exactly in line stand still, until a breath of wind
  const bow = bowing(model, r);
  if (bow.modes && bow.factor < 1e-3) throw folds(m.nodes.map((_, n) => Array.from(bow.modes[0].shape.subarray(n * 6, n * 6 + 6))));
  const got = judge(m, c, { ...r, bow });
  // What a joint that can move is held by, or what would have to hold it
  const held = driven.map((j): Held => {
    const { F, M } = got.joints[m.joints.indexOf(j)],
      { name, does, frame } = j.pivot,
      { a, b } = j.joint,
      // Upward in the joint's own numbers is what pushes the part that it moves that way
      its = (p: { name: string }) => matches(j.pivot.moves, p.name),
      signed = dot(does === "slides" ? F : M, frame.z) * (its(b) && !its(a) ? -1 : 1),
      by = Math.abs(signed);
    return {
      signed: locked.has(j) ? signed : 0,
      name,
      slides: does === "slides",
      says: !locked.has(j) ? "HELD" : by > (does === "slides" ? 0.5 : 50) ? "HOLD" : "FREE",
      by: locked.has(j) ? by : 0,
    };
  });
  // How it swings, as it stands under this load, with the feet that have lifted off the floor. Only if someone asks
  if (!m.spec.checks.some((c) => c.kind === "frequency")) return { m, case: c.name, k, ...got, held };
  const own = swings(model, r.again, m.mass, m.lumps).map(({ hz, shape }) => {
    const far = new Map<string, number>();
    m.nodes.forEach((_, n) =>
      far.set(m.tag[n].part, Math.max(far.get(m.tag[n].part) ?? 0, Math.hypot(...shape.subarray(n * 6, n * 6 + 3)))),
    );
    return { hz, part: [...far].reduce((a, b) => (b[1] > a[1] ? b : a))[0] };
  });
  return { m, case: c.name, k, ...got, held, swings: own };
}

/**
 * Solves a case as it stands. A joint that something has to move, such as a hoist or a crank, may have nothing here that holds it. If the model falls for want of
 * that, it's held where the pose puts it, and what that takes is part of the answer.
 */
function stands(m: Ready, k: number) {
  const driven = m.joints.flatMap((j): Driven[] => {
      const { pivot } = j.joint;
      return pivot?.driven && pivot.first ? [Object.assign(j, { pivot })] : [];
    }),
    size = length([0, 1, 2].map((d) => Math.max(...m.nodes.map((p) => p[d])) - Math.min(...m.nodes.map((p) => p[d])))),
    go = (locked: Set<Driven>) => {
      const model = numbers(m, k, locked),
        name = [k, ...[...locked].map((j) => j.pivot.name)].join(),
        r = settle(model, m.opened.get(name));
      if (!r.unsettled && !r.tips) m.opened.set(name, r.open);
      return { model, r, locked, driven };
    },
    falls = ({ r }: ReturnType<typeof go>) =>
      !!r.loose || (!r.tips && !r.unsettled && Math.max(...r.moved.map((u) => length(u.slice(0, 3)))) > size);
  let now = go(new Set());
  const left = new Set(driven);
  while (left.size && falls(now)) {
    // The one that belongs to the part that's loose, or else whichever helps
    const part = now.r.loose && m.tag[now.r.loose.node].part,
      order = [...left].sort((a, b) => [b, a].map((j) => +(j.joint.a.name === part || j.joint.b.name === part)).reduce((x, y) => x - y)),
      tried = (j: Driven) => ({ j, next: go(new Set([...now.locked, j])) });
    let best = tried(order[0]);
    for (const j of order.slice(1)) {
      if (!falls(best.next)) break;
      const other = tried(j);
      if (!falls(other.next)) best = other;
    }
    left.delete(best.j);
    now = best.next;
  }
  return now;
}

/** A beam that can't warp freely holds itself upright longer, as an I-beam's flanges bend when it twists. That only shows in how it rolls over, so it's added just for that. */
function bowing(model: Omit<Structure, "beams"> & { beams: BeamPiece[] }, r: Stands & { open: Set<number> }): Buckling {
  const bow = buckling(model, r);
  if (!bow.modes || !(bow.factor < 50) || !bow.rolled.some((v) => v > 0) || !model.beams.some((b) => b.warping)) return bow;
  const stiff = { ...model, joints: model.joints ?? [], beams: model.beams.map((b) => ({ ...b, J: b.J + b.warping })) };
  const again = settle(stiff, r.open);
  return "beams" in again ? buckling(stiff, again) : bow;
}

/** The joint that turns the most, for a model that folds up. */
function loosest(m: Ready, moved: number[][]) {
  const turns = m.joints
    .map((j) => ({ j, by: sub(moved[j.ends[1]].slice(3), moved[j.ends[0]].slice(3)) }))
    .sort((a, b) => length(b.by) - length(a.by));
  if (!turns.length || !length(turns[0].by)) return "Add a support.";
  const top = turns.filter((t) => length(t.by) > 0.5 * length(turns[0].by)).slice(0, 3),
    say = ({ j, by }: (typeof turns)[number]) =>
      `${j.joint.a.name} to ${j.joint.b.name}, about [${unit(by)
        .map((v) => v.toFixed(1))
        .join(", ")}]`;
  return `The joints that turn most: ${top.map(say).join("; ")}. Something in the real design stops that. Put it in: a stop, a hinge or universal joint in place of a ball, or a support.`;
}

/**
 * The stresses on a beam piece's two cut faces, and on its weakest cut if that's in between, at a hole or a notch. `rim` is along the beam at
 * each point that matters, and `slide` the shear there: round the outside from twist, and further in from the push across it as well.
 */
export function faces(m: Pick<Ready, "nodes">, b: BeamPiece, f: number[]): Face[] {
  const x = unit(sub(m.nodes[b.ends[1]], m.nodes[b.ends[0]])),
    z = cross(x, unit(b.y)),
    // forces on the cut face that looks along the beam
    ends = [f.slice(0, 6).map((v) => -v), f.slice(6)],
    { weak } = b,
    cuts = ends.map((e) => ({ s: b.net, on: e }));
  if (weak) cuts.push({ s: weak.net, on: ends[0].map((v, d) => v + (ends[1][d] - v) * weak.at) });
  return cuts.map(({ s, on: [N, Vy, Vz, T, My, Mz] }, end) => {
    // Strength comes from the real cut, mortise and all, in its own directions
    const { slot } = b,
      { lone, thick } = s,
      ny = unit(s.y),
      nz = cross(x, ny),
      along = (p: number, q: number) => {
        const v = [0, 1, 2].map((d) => p * b.y[d] + q * z[d]);
        return [dot(v, ny), dot(v, nz)];
      },
      [a, q] = along(My, Mz),
      V = along(Vy, Vz),
      // A push that misses the shear centre twists it
      [ey, ez] = off(s, x),
      turn = T - (ey * V[1] - ez * V[0]),
      twist = (turn * s.twistArm) / s.J,
      points = [...s.rim, ...s.across.flat().map((o) => o.p), [0, 0]],
      bent = points.map(([py, pz]) => (a * pz) / s.Iy - (q * py) / s.Iz),
      // Where something stops an open section from warping, its twist is carried by bending its flanges instead, and that stress dies away
      // over `far`. Where the restraints are isn't known, so it's taken as if each piece were beside one. If it dies away within the
      // section's own depth, as in a tube, an angle or a bar, it's only an end effect
      far = Math.sqrt((b.E * s.Cw) / (b.G * s.J)),
      warp = far > s.deep ? (Math.abs(turn) * far * Math.tanh((b.part.to - b.part.from) / far)) / s.Cw : 0,
      /** What the push across a slot does to the pieces beside it, most at the slot's ends. */ alone =
        slot && lone && thick && s === b.net
          ? [0, 1].reduce(
              (sum, k) => sum + (slot.by[k] < 0.05 ? 0 : (Math.abs(V[k]) * slot.from[end] * slot.by[k] * thick[k]) / 2 / lone[k]),
              0,
            )
          : 0,
      pushed = [
        ...s.across.flatMap((list, k) => list.map((o) => V[k] * o.by)),
        Math.hypot(V[0] * s.across[0][0].by, V[1] * s.across[1][0].by),
      ];
    return {
      rim: bent.map((v) => v + N / s.A),
      slide: [...s.rim.map(() => twist), ...pushed.map((t) => t + (t < 0 ? -1 : 1) * Math.abs(twist))],
      twist,
      /** Stress along the beam from warping, and beside a slot, whichever way it goes. */ warp: points.map(
        (_, k) => Math.abs(s.warps[k] ?? 0) * warp + alone,
      ),
      /** The walls of a thin tube wrinkle where they're squeezed. Then fewer of them carry it, and are stressed so much more. */
      hard: bent.map((v) => {
        const [p, q] = [Math.abs(N / s.A), Math.abs(v)];
        return p + q ? (p / b.part.walls[0] + q / b.part.walls[1]) / (p + q) : 1;
      }),
    };
  });
}
/** The stress along the beam at one point of a cut, once its warping and its thin walls are counted. */
export const pulled = (v: number, face: Pick<Face, "warp" | "hard">, k: number, by = 1) =>
  (v < 0 ? -1 : 1) * (Math.abs(v) + by * face.warp[k]) * (v < 0 ? face.hard[k] : 1);
/** One stress that stands for a pull and a slide together. Metal gives way by both at once, and wood by either: it splits along its grain. */
export const together = (pull: number, slide: number, mat: Material) =>
  mat.wood ? Math.max(Math.abs(pull), (Math.abs(slide) * mat.strength) / mat.shear) : Math.hypot(pull, Math.sqrt(3) * slide);

/** How far real struts start from straight, for the usual welded and rolled sections: curve b of the European steel code. */
const CROOKED = 0.34;

/**
 * How many times bigger the loads could be before a beam piece fails, with its bending growing as the structure nears its bow.
 * `faces` is its stress on its two cut faces, `bow` the same for each shape in which the structure bows, and `top` its strength.
 * `crooked` is the stress that the first shape's own crookedness adds, per unit of that shape's.
 * `worst` is the least factor found so far: a piece that's still sound there can't be the one that fails first, so its own isn't worked out.
 */
function grown(
  faces: Face[],
  bow: { factor: number; by: number; faces: Face[] }[],
  crooked: number,
  top: number,
  mat: Material,
  worst = Infinity,
) {
  const limit = bow[0].factor * 0.99999,
    most = (f: number) => {
      const grow = bow.map((b) => f / b.factor / (1 - f / b.factor));
      let worst = 0;
      faces.forEach((face, e) =>
        face.rim.forEach((v, k) => {
          let all = f * v;
          bow.forEach((b, n) => (all += f * b.by * grow[n] * b.faces[e].rim[k]));
          all += (all < 0 ? -1 : 1) * crooked * grow[0] * Math.abs(bow[0].faces[e].rim[k]);
          worst = Math.max(worst, together(pulled(all, face, k, f), f * face.slide[k], mat));
        }),
      );
      return worst;
    };
  if (worst < limit && most(worst) <= top) return worst;
  let low = 0,
    high = Math.min(limit, worst);
  while (high - low > 1e-9 * high) {
    const f = (low + high) / 2;
    if (most(f) > top) high = f;
    else low = f;
  }
  return low;
}

function judge(m: Ready, c: Case, r: Stands & { open: Set<number>; bow: Buckling }) {
  const parts: Record<string, Fares> = Object.fromEntries(
    [...m.parts.keys()].map((n) => [n, { factor: Infinity, stress: 0, moves: 0, yields: Infinity }]),
  );
  const note = (n: string, factor: number, stress: number, at: Point, why?: Fares["why"]) => {
    const p = parts[n];
    if (factor < p.factor) Object.assign(p, { factor, stress, at, why });
  };
  /** Where a part is stressed most, and how much of that is pull, bending and twist. */
  const peak = (n: string, stress: number, at: Point, made?: Mix) => {
    if (stress > (parts[n].peak?.stress ?? 0)) parts[n].peak = { stress, at, made };
  };
  const beams = m.beams.map((b, i) => {
    const f = r.beams[i],
      mat = b.part.material,
      ends = [f.slice(0, 6), f.slice(6)];
    let worst = { stress: 0, v: 0, warps: 0, slide: 0, twist: 0, e: 0 };
    faces(m, b, f).forEach((face, e) =>
      face.rim.forEach((_, k) => {
        const v = pulled(face.rim[k], face, k),
          all = together(v, face.slide[k], mat);
        if (all > worst.stress)
          worst = {
            stress: all,
            v: face.rim[k],
            warps: Math.abs(pulled(face.rim[k], face, k)) - Math.abs(pulled(face.rim[k], face, k, 0)),
            slide: face.slide[k],
            twist: face.twist,
            e,
          };
      }),
    );
    const [p, q] = b.ends.map((n) => m.nodes[n]),
      weak = worst.e === 2 ? b.weak : undefined,
      at = weak ? p.map((v, d) => v + (q[d] - v) * weak.at) : worst.e ? q : p;
    note(b.part.name, (mat.strength * b.part.keep) / worst.stress, worst.stress, at);
    if (worst.stress) {
      const pull = -ends[0][0] / (weak?.net ?? b.net).A,
        as = (t: number) => (mat.wood ? (t * mat.strength) / mat.shear : Math.sqrt(3) * t),
        twist = Math.min(Math.abs(worst.twist), Math.abs(worst.slide));
      peak(b.part.name, worst.stress, at, {
        pull,
        bending: Math.abs(worst.v - pull),
        warping: worst.warps,
        twist: as(twist),
        shear: as(Math.abs(worst.slide) - twist),
        /** In wood, how many times more it takes along the grain than in shear. */ times: mat.wood ? mat.strength / mat.shear : 0,
      });
    }
    const big = (k1: number, k2?: number) => Math.max(...ends.map((e) => Math.hypot(e[k1], k2 ? e[k2] : 0)));
    return {
      stress: worst.stress,
      pull: -ends[0][0],
      shear: big(1, 2),
      twist: big(3),
      bend: big(4, 5),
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
    peak(p.part.name, stress, m.nodes[p.corners[0]]);
    return { stress, use: share };
  });
  const through = (j: Made, f: number[]) => [0, 1, 2].map((d) => j.axes.reduce((s, a, n) => s + a[d] * f[n], 0)),
    bolts = new Map<string, Map<Part, On>>(),
    called = (j: Made, bolt: Through) => `${bolt.text} ${(bolt.at ?? j.at).map((v) => v.toFixed(1))}`;
  // One bolt may go through several parts, and so be several joints. What it does to one part is all of theirs together
  m.joints.forEach((j, i) => {
    if (!j.joint.bolt) return;
    const F = through(j, r.joints[i]),
      name = called(j, j.joint.bolt),
      own = bolts.get(name) ?? new Map<Part, On>();
    bolts.set(name, own);
    for (const { part, sign } of [
      { part: j.joint.a, sign: 1 },
      { part: j.joint.b, sign: -1 },
    ]) {
      const had = own.get(part);
      own.set(part, { F: F.map((v, d) => (had?.F[d] ?? 0) + sign * v), shared: !!had });
    }
  });
  const twisted = (j: Made, f: number[]) => [0, 1, 2].map((d) => j.axes.reduce((s, a, n) => s + a[d] * f[3 + n], 0));
  // A weld round the end of a tube is held at several of a plate's points, and judged on what they add up to
  const rings = new Map<NonNullable<Joint["whole"]>, { first: number; F: Point; M: Point }>();
  m.joints.forEach((j, i) => {
    const { whole } = j.joint;
    if (!whole) return;
    const F = through(j, r.joints[i]),
      had = rings.get(whole) ?? { first: i, F: [0, 0, 0], M: [0, 0, 0] };
    rings.set(whole, { ...had, F: add(had.F, F), M: add(add(had.M, twisted(j, r.joints[i])), cross(sub(j.at, whole.at), F)) });
  });
  const joints = m.joints.map((j, i) => {
    const f = r.joints[i],
      F = through(j, f),
      M = twisted(j, f),
      { a, b } = j.joint;
    let x =
      a.kind === "beam"
        ? a.beam.way(j.joint.s).map((v) => v * (j.joint.s > (a.from + a.to) / 2 ? 1 : -1))
        : unit(sub(m.nodes[j.ends[0]], j.at));
    if (a.kind === "plate") x = a.plate.W;
    const pull = dot(F, x),
      twist = dot(M, x);
    const { bolt: b1, component: c1, weld: w1 } = j.joint,
      { whole } = j.joint,
      all = whole && rings.get(whole),
      holds: Holds[] = [];
    if (b1) holds.push(bolt(b1, j.joint, F, (part) => bolts.get(called(j, b1))!.get(part)!));
    if (c1) holds.push(component(c1, F));
    if (w1 && !all) holds.push(weld(w1, j.joint, j.at, F, M));
    if (w1 && whole && all?.first === i) holds.push(weld(w1, j.joint, whole.at, all.F, all.M));
    if (b1?.proof) holds.push(clamped(b1, j.joint, F));
    return {
      holds,
      clamps: j.joint.bolted ? j.joint.bolt?.d : undefined,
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
  const { bow } = r,
    bows: { factor: number; moves?: Float64Array; part?: string; rolls?: boolean } = { factor: bow.factor, moves: bow.modes?.[0].shape };
  if (bow.modes && bows.factor < 50) {
    const cuts = m.beams.map((b, i) => faces(m, b, r.beams[i])),
      shapes = bow.modes.map((mode) => ({ ...mode, faces: m.beams.map((b, i) => faces(m, b, mode.beams[i])) })),
      bend = shapes[0].faces.map((f) => Math.max(...f.flatMap(({ rim }) => rim.map(Math.abs)))),
      by = new Map<BeamPart, number>();
    bow.share.forEach((v, i) => by.set(m.beams[i].part, (by.get(m.beams[i].part) ?? 0) + v));
    // How crooked: from the squeeze where the part that causes it bends most.
    const [cause] = [...by].sort((u, v) => v[1] - u[1])[0],
      at = m.beams.reduce((w, b, i) => (b.part === cause && !(bend[i] <= bend[w]) ? i : w), -1),
      strength = cause.material.strength * cause.keep,
      own = m.beams.reduce((s, b, i) => (b.part === cause ? s + bow.rolled[i] : s), 0),
      rolls = own > 0.5 * by.get(cause)!,
      perfect = bows.factor * (rolls ? beams[at].stress : Math.max(0, -beams[at].pull) / m.beams[at].net.A),
      crooked = perfect > 0 && bend[at] > 0 ? (Math.max(0, CROOKED * (Math.sqrt(strength / perfect) - 0.2)) * perfect) / bend[at] : 0;
    bows.part = cause.name;
    bows.rolls = rolls;
    m.beams.forEach((b, i) => {
      const { strength, ultimate } = b.part.material,
        ways = shapes.map((s) => ({ factor: s.factor, by: s.by, faces: s.faces[i] })),
        p = parts[b.part.name],
        f = grown(cuts[i], ways, crooked, strength * b.part.keep, b.part.material, p.factor);
      note(b.part.name, f, beams[i].stress, m.nodes[b.ends[0]], f < 0.93 * p.yields ? (rolls ? "rolling" : "buckling") : undefined);
      if (ultimate) p.breaks = grown(cuts[i], ways, crooked, ultimate * b.part.keep, b.part.material, p.breaks);
    });
  }
  const feet = m.grounds
    .map((g, i) => ({ g, i: m.joints.length + i }))
    .filter(({ g }) => holding(g.on, m.cases.indexOf(c)))
    .map(({ g, i }): Foot => {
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
