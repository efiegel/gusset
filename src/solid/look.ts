// Finds the most stress in a solid part, under each of its loads. It starts with a rough mesh from Gmsh, looks for every place where the stress is high or might be,
// cuts the mesh finer just there, and goes on until the answer stops moving. If it can't get there, it says so, and how high it might be.
import { cross } from "../language/shapes.ts";
import { Growing } from "./grow.ts";
import { LEAN, lean } from "./lean.ts";
import { Levels, room, type Room } from "./levels.ts";
import { balance, pins, push, type Load } from "./loads.ts";
import { mesher } from "./mesh.ts";
import { corners, judge } from "./peak.ts";
import { FOUR, type Mesh, type Part } from "./shape.ts";
import { fresh, Goals, nodeSizes, type Risk } from "./sizes.ts";
import { mises, type Answer } from "./solve.ts";

export type Case = { name: string; loads: Load[] };
export type Found = {
  name: string;
  /** The most stress, away from sharp inner corners, and where. MPa and mm */ peak: number;
  at: number[];
  /** How the peak moved from round to round. */ rounds: number[];
  /** Whether it stopped moving, and if not, how high it might really be. */ settled: boolean;
  upTo: number;
  /** The most in a sharp inner corner or right beside it, if that's higher than the peak. It isn't counted: right in the corner, a finer mesh always gives more. */ corner?: {
    at: number[];
    reads: number;
    /** How near to a corner nothing is counted, mm. */ within: number;
  };
  /** The most under a bolt's washer, which isn't counted. */ clamped: number;
  /** How far the loads move, mm, along the way that they push: against the supports, or against each other. */ moves: number;
  /** The share of its loads that didn't balance, if nothing holds it. */ adrift: number;
};
export type Limits = {
  /** About how many seconds, on an ordinary machine that does nothing else. */ time?: number;
  tets?: number;
  rounds?: number;
  /** For checking: starts from a mesh with tets this many times as large. */ start?: number;
  /** For checking: sees each round's mesh and answers. */ watch?: (mesh: Mesh, answers: (Answer | undefined)[], seconds: number) => void;
};
/** The part's surface, to draw: points, triangles in fours (one at each corner, and the middle), and the stress at each point for each case that was followed to the end. */
export type Skin = { points: Float32Array; triangles: Uint32Array; stress: (Float32Array | undefined)[] };
export type Look = { found: Found[]; tets: number; seconds: number; /** Why it stopped, if it wasn't done. */ why?: string; skin: Skin };

const BRISK = 250000; // tets gone through in a second, on an ordinary machine
const AGAIN = 5; // the most times that it starts over on a fresh mesh

/**
 * The most stress in a part, for each case. `held` says which faces can't move, and which ways: 0, 1 and 2 are x, y and z. With nothing held, the loads
 * should balance by themselves. What's left over is spread through the part, as if it were speeding up.
 */
export async function look(
  part: Part,
  material: { E: number; nu: number },
  cases: Case[],
  held: { face: number; ways: number[] }[],
  { time = 90, tets: most = 25000, rounds = 20, start = 1, watch }: Limits = {},
): Promise<Look> {
  const began = performance.now(),
    spent = () => (performance.now() - began) / 1000,
    /** Its time goes by the work that's done, and not by the clock, so that a busy machine gives the same answer. */
    used = () => (before + levels.work) / BRISK,
    { faces, volume } = part,
    area = faces.reduce((s, f) => s + f.area, 0),
    long = Math.hypot(...part.high.map((v, k) => v - part.low[k]));
  // Stress this near to a sharp inner corner isn't counted: 0.4 of the thickness (twice the volume over the area), where weld codes take their first reading too
  const keep = Math.min((0.8 * volume) / area, 0.03 * long),
    /** Tets that show a part's bending fairly well. It starts from larger ones. */
    usual = Math.max(1.25 * Math.cbrt(volume / 700), 0.8 * Math.sqrt(area / 1200)),
    ways = new Map(held.map((h) => [h.face, h.ways])),
    loaded = new Set(cases.flatMap((c) => c.loads.flatMap((l) => l.faces))),
    washers = [
      ...new Map(
        cases.flatMap((c) => c.loads.flatMap(({ washer: w }) => (w ? [[w.at.map((v) => v.toFixed(1)).join(), w] as const] : []))),
      ).values(),
    ];
  const found: Found[] = cases.map((c) => ({
      name: c.name,
      peak: 0,
      at: [0, 0, 0],
      rounds: [],
      settled: false,
      upTo: 0,
      moves: 0,
      adrift: 0,
      clamped: 0,
    })),
    fine: number[][] = cases.map(() => []); // the mesh's size around each peak, round by round
  const make = await mesher(part);
  let m: Mesh,
    q: Room,
    g: Growing,
    levels: Levels,
    before = 0,
    goals: Goals,
    why: string | undefined,
    again = 0;
  let moves: (Float64Array | undefined)[] = [],
    answers: (Answer | undefined)[] = [];

  /** Cuts whatever is larger than its goal. Says whether anything was. */
  const grow = async () => {
    let any = false;
    for (let k = 0; k < 6 && !g.full; k++) {
      let step = g.grow(goals.wants, most, goals.inherit);
      if (!step.changed.length) break;
      any = true;
      const lost = g.lost(step);
      if (lost.length) {
        const places = await make.onto(lost);
        step = g.tell(
          step,
          lost.map(({ node }, i) => ({ node, at: places[i] })),
        );
      }
      for (let n = step.from; ways.size && n < step.to; n++)
        for (const f of g.on(n)) for (const w of ways.get(f) ?? []) q.held[n * 3 + w] = 1;
      if (!levels.add(step)) g.full = true;
    }
    return any;
  };
  /** Starts over on a mesh from Gmsh. */
  const begin = async () => {
    const count = m.tets.length / 10;
    most = Math.max(most, 2 * count);
    if (!q || count > q.tets.length / 40) q = room(Math.max(100000, count * 10), Math.max(80000, count * 5));
    g = new Growing(m, faces, q);
    goals = new Goals(g);
    q.held.fill(0);
    for (const h of held) for (const n of m.skins[h.face]) for (const w of h.ways) q.held[n * 3 + w] = 1;
    if (!held.length) pins(m, q.held);
    before += levels?.work ?? 0;
    levels = new Levels(q, g, material.E, material.nu);
    if (levels.loose >= 0)
      throw Error("Nothing stops this part from moving. Hold it in more ways, or leave out every support and let its loads balance.");
    moves = [];
    // A shaft or a tube has to be round, or its whole section comes out too weak. This many tets go around one: about seven
    faces.forEach((f, i) => {
      if (f.radius && f.radius > 2 * keep && f.kind !== "torus" && closed(m, i)) for (const n of m.skins[i]) goals.ask(n, 0.7 * f.radius);
    });
    if (await grow()) m = g.mesh();
    // Small loads need small tets under them. A rough mesh can't even say where, so this may take a few turns
    const small = cases.flatMap((c) => c.loads.filter((l) => l.within));
    for (let k = 0, more = small.length > 0; more && k < 6; k++) {
      for (const { at, within } of small)
        for (let n = 0; n < g.nodes; n++) if (Math.hypot(...at!.map((v, i) => q.xyz[n * 3 + i] - v)) < within!) goals.ask(n, within! / 2.5);
      more = await grow();
    }
  };
  /** Whether any point near a node couldn't be put on the true surface. That leaves a small dent, which reads too high. */
  const dented = (n: number, reach: number) => {
    const [x, y, z] = q.xyz.subarray(n * 3, n * 3 + 3);
    for (const o of g.off)
      if ((q.xyz[o * 3] - x) ** 2 + (q.xyz[o * 3 + 1] - y) ** 2 + (q.xyz[o * 3 + 2] - z) ** 2 < reach ** 2) return true;
    return false;
  };
  const unsure = (f: Found) => {
    if (f.settled) f.upTo = f.peak * 1.1;
    f.settled = false;
  };

  try {
    const first = 2 * start * usual;
    m = await make.mesh(first, 0, undefined, Math.max(60, time)).catch(() => make.mesh(first / 2, 0, undefined, Math.max(60, time)));
    await begin();
    for (let round = 1; ; round++) {
      m = g!.mesh();
      const current = nodeSizes(m),
        near = corners(
          m,
          held.map((h) => h.face),
          keep,
          g!.onto,
          loaded,
          washers,
        ),
        risks: Risk[] = [],
        slack: Risk[] = [];
      let lost = false;
      const best = Math.max(...found.map((f) => f.peak));
      answers = cases.map((c, i) => {
        // One that can't come near the hardest has no more to say
        if (round > 1 && found[i].upTo < (round > 2 ? 0.85 : 0.7) * best) {
          found[i].settled = true;
          return undefined;
        }
        const forces = new Float64Array(m.xyz.length);
        for (const l of c.loads) push(m, faces, l, forces);
        if (!held.length) found[i].adrift = balance(m, forces);
        const answer = levels.answer((moves[i] = levels.solve(forces, moves[i]))),
          { risks: mine, node } = judge(found[i], fine[i], m, answer, near, { keep, current, coarse: 1.5 * usual });
        risks.push(...mine);
        // The work that they do, over how hard they push. Unlike any one point's movement, it's the same however the part drifts as a whole
        const hard = c.loads.reduce((s, l) => s + Math.hypot(...l.force), 0) / (held.length ? 1 : 2);
        found[i].moves = hard ? forces.reduce((s, f, j) => s + f * answer.moves[j], 0) / hard : 0;
        if (dented(node, 1.5 * current[node])) {
          lost = true;
          unsure(found[i]);
        }
        if (found[i].settled) {
          // Before it's believed: does the peak lean on places where the mesh is still too rough?
          const { share, worst } = lean(levels, q, g, node, answer, current[node]);
          if (share > LEAN) unsure(found[i]);
          for (const t of worst) for (let k = 0; k < 4; k++) slack.push({ node: q.tets[t * 10 + k], risk: Infinity, size: g.size(t) / 2 });
        }
        return answer;
      });
      watch?.(m, answers, spent());
      if (found.every((f) => f.settled)) break;
      if (round >= rounds) {
        why = `still moving after ${rounds} rounds`;
        break;
      }
      const endless = found.find(({ rounds: r }) => r.length > 5 && r.slice(-5).every((v, i) => v > 1.15 * r[r.length - 6 + i]));
      if (endless) {
        why = `the stress at [${endless.at.map((v) => +v.toFixed(1)).join(", ")}] grows without end as the mesh gets finer, as it does where two surfaces only just touch`;
        break;
      }
      if (used() > time || spent() > 5 * time) {
        why = `out of time, after ${Math.round(spent())} s`;
        break;
      }
      // Dents where the stress matters: only a fresh mesh can follow the surface better
      const dents = risks.filter((r) => dented(r.node, 1.5 * current[r.node]));
      if (dents.length && again < AGAIN && g!.live.length < 20000) {
        again++;
        const spots = risks
          .filter((r) => near.bend[r.node] > 0.6 || dents.includes(r))
          .map(({ node }) => ({
            at: Array.from(m.xyz.subarray(node * 3, node * 3 + 3)),
            size: current[node] * Math.max(0.15, Math.min(0.6, 0.35 / (near.bend[node] || 1e-9))),
          }));
        const next = await make.mesh(first, 0, fresh(m, current, spots), Math.max(60, time)).catch(() => undefined);
        if (next) {
          m = next;
          await begin();
          continue;
        }
      }
      if (lost) {
        why = "the mesh can't follow the surface where the peak is";
        break;
      }
      if (g!.full) {
        why = `it needs more than ${most.toLocaleString("en")} tets`;
        break;
      }
      const live = g!.live.length;
      goals!.plan([...slack, ...risks], Math.min(most, Math.max(live + 4000, live * 2)));
      if (!(await grow())) {
        why = "it can't be made finer where it matters";
        break;
      }
    }
  } finally {
    make.close();
  }
  return { found, tets: g!.live.length, seconds: spent(), why, skin: skinOf(m!, answers) };
}

/** Whether a face goes all the way round: then its ways out cancel. */
function closed({ xyz, skins }: Mesh, face: number): boolean {
  const s = skins[face],
    sum = [0, 0, 0];
  let area = 0;
  for (let i = 0; i < s.length; i += 6) {
    const [a, b, c] = [s[i] * 3, s[i + 1] * 3, s[i + 2] * 3],
      out = cross(
        [xyz[b] - xyz[a], xyz[b + 1] - xyz[a + 1], xyz[b + 2] - xyz[a + 2]],
        [xyz[c] - xyz[a], xyz[c + 1] - xyz[a + 1], xyz[c + 2] - xyz[a + 2]],
      );
    for (let k = 0; k < 3; k++) sum[k] += out[k];
    area += Math.hypot(...out);
  }
  return Math.hypot(...sum) < 0.2 * area;
}

/** Just the surface, with each curved triangle as four flat ones. */
export function skinOf({ xyz, skins }: Mesh, answers: (Answer | undefined)[]): Skin {
  const name = new Map<number, number>(),
    triangles: number[] = [];
  const to = (n: number) => {
    if (!name.has(n)) name.set(n, name.size);
    return name.get(n)!;
  };
  for (const s of skins)
    for (let i = 0; i < s.length; i += 6) for (const [a, b, c] of FOUR) triangles.push(to(s[i + a]), to(s[i + b]), to(s[i + c]));
  const nodes = [...name.keys()];
  return {
    points: Float32Array.from(nodes.flatMap((n) => [xyz[n * 3], xyz[n * 3 + 1], xyz[n * 3 + 2]])),
    triangles: Uint32Array.from(triangles),
    stress: answers.map((a) => a && Float32Array.from(nodes, (n) => mises(a.stress, n * 6))),
  };
}
