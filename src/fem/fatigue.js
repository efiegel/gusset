// How a model lasts when its loads come back again and again. It only runs when the model has a `repeats` line.
//
// Beams: the stress swing at each point of each cut, with modified Goodman for the steady part, on a line in log-log from 90% of
// the breaking strength at 1000 cycles to the endurance (times the allowance) at the metal's own count, usually a million.
// Welds: the swing at the throat, or in the wall beside it, on the usual curve for a fillet weld: its category in MPa at two
// million cycles, and eight times the life for half the swing. Several repeats add up their shares of damage.
import { welded } from "./hold.js";
import { faces, pulled } from "./results.js";

const FILLET = 36; // MPa at 2 million cycles, for a fillet weld in steel (Eurocode 3 part 1-9, table 8.5)

/** Every beam and weld, worst first: { name, kind, factor, life, at, stress }. `factor` is how much bigger all loads could be, and `life` how many times over it lasts. */
export function fatigue({ cases, model }) {
  const { spec } = model.ready,
    m = cases[0].m,
    times = spec.repeats.map((r) => ({ ...r, runs: r.cases.map((n) => named(cases, n, r.line)) })),
    out = new Map(),
    note = (row) => {
      if (!out.has(row.name) || row.factor < out.get(row.name).factor) out.set(row.name, row);
    };
  if (cases.some((r) => r.tips)) return [];
  m.beams.forEach((b, i) => {
    const metal = lasting(b.part, spec, times.length > 1);
    const swings = times.map(({ runs, cycles }) => ({ cycles, runs: runs.map((r) => faces(m, b, r.forces[i])) }));
    for (const e of swings[0].runs[0].keys())
      for (let k = 0; k < swings[0].runs[0][e].rim.length; k++) {
        const each = swings.map(({ cycles, runs: [p, q] }) => {
          const [v, w] = [pulled(p[e].rim[k], p[e], k), q ? pulled(q[e].rim[k], q[e], k) : 0],
            [t, s] = [p[e].slide[k], q ? q[e].slide[k] : 0];
          return {
            cycles,
            swing: Math.hypot((v - w) / 2, (Math.sqrt(3) * (t - s)) / 2),
            steady: Math.max(0, (v + w) / 2),
          };
        });
        const worst = each.reduce((a, c) => (c.swing > a.swing ? c : a));
        if (worst.swing < 0.01 * metal.end) continue; // hardly loaded
        const damage = (by) => each.reduce((sum, s) => sum + s.cycles / metal.lasts(s.swing * by, s.steady * by), 0);
        note({
          kind: "beam",
          name: b.part.name,
          factor: grows(damage),
          life: 1 / damage(1),
          stress: worst.swing,
          steady: worst.steady,
          at: m.nodes[b.ends[e === 1 ? 1 : 0]],
        });
      }
  });
  m.joints.forEach(({ joint, at }, i) => {
    const o = joint.weld;
    if (!o) return;
    if (!o.category && Math.min(joint.a.material.E, joint.b.material.E) < 150000)
      throw Object.assign(
        Error(`I only know how fillet welds in steel last. For this one, give its fatigue category, as in: weld ${o.text}, category 12.`),
        { line: joint.line },
      );
    const each = times.map(({ runs: [p, q], cycles }) => {
      const less = (k) => p.joints[i][k].map((v, d) => v - (q ? q.joints[i][k][d] : 0));
      return { cycles, ...welded(o, joint, at, less("F"), less("M")) };
    });
    const worst = each.reduce((a, c) => (c.stress > a.stress ? c : a)),
      damage = each.reduce((s, c) => s + (c.cycles / 2e6) * (c.stress / (o.category ?? FILLET)) ** 3, 0);
    note({
      kind: "weld",
      name: `the weld from ${joint.a.name} to ${joint.b.name}`,
      factor: damage ** (-1 / 3),
      life: 1 / damage,
      stress: worst.stress / 2,
      at,
      where: worst.where,
    });
  });
  return [...out.values()].sort((a, b) => a.factor - b.factor);
}
const named = (cases, name, line) => {
  const c = cases.find((r) => r.case === name);
  if (!c) throw Object.assign(Error(`There's no case "${name}". Cases: ${cases.map((r) => r.case).join(", ")}.`), { line });
  return c;
};

/** How many cycles a part's metal lasts at a swing and a steady stress, in MPa. */
function lasting(part, spec, mixed) {
  const { name, ultimate, endurance, cycles } = part.material,
    line = spec.repeats[0].line;
  if (!ultimate || !endurance)
    throw Object.assign(
      Error(
        `To see how ${part.name} lasts I need two more figures for "${name}", as in: material "${name}" (ultimate: 670 MPa, endurance: 320 MPa). The handbook has them for some metals.`,
      ),
      { line },
    );
  if (!spec.allowance.fatigue)
    throw Object.assign(
      Error(
        `Endurance is measured on small polished samples. Say how much of it a real part keeps, with its surface, size, holes and corners, as in: allowance fatigue 0.5 "sawn tube, one 6 mm hole". The tool can't see these on a beam.`,
      ),
      { line },
    );
  const end = endurance * spec.allowance.fatigue,
    far = cycles ?? 1e6,
    start = 0.9 * ultimate,
    slope = Math.log(far / 1e3) / Math.log(start / end);
  return {
    end,
    lasts(swing, steady) {
      if (steady >= ultimate) return 1e-9;
      const s = swing / (1 - steady / ultimate); // modified Goodman
      if (s <= end && !cycles && !mixed) return Infinity; // steel has a limit, unless bigger swings have started a crack
      return s >= start ? 1e3 * (start / s) ** 20 : far * (end / s) ** slope;
    },
  };
}
/** How much every load could grow before the damage adds up to one. */
function grows(damage) {
  let [lo, hi] = [1e-4, 1e4];
  for (let i = 0; i < 60; i++) {
    const mid = Math.sqrt(lo * hi);
    damage(mid) < 1 ? (lo = mid) : (hi = mid);
  }
  return lo;
}
