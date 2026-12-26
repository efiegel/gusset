// The beams, plates and lumps that stand for the parts, with a node wherever something joins, holds or loads one, and what each weighs.
import { add, apart, dot, figures, length, sub } from "./measure.js";

// Figures for each cut, kept so that solving again with other values is quick.
const measured = new WeakMap();
export const sized = (cut) => {
  if (measured.has(cut)) return measured.get(cut);
  // Copies share their edges, so only the directions are their own
  if (!measured.has(cut.edges)) measured.set(cut.edges, { from: cut, own: figures(cut) });
  const { from, own } = measured.get(cut.edges),
    here = (v) =>
      add(
        cut.u.map((x) => x * dot(from.u, v)),
        cut.v,
        dot(from.v, v),
      ),
    s = from === cut ? own : { ...own, y: here(own.y), e: here(own.e) };
  measured.set(cut, s);
  return s;
};

/** Whether a cut has a flat side to it, and isn't round. */
export const flat = ({ edges, A }) => edges.some(([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.3 * Math.sqrt(A));
/** How big a cut is along its flat sides, larger first. */
export const extent = (c) =>
  c && flat(c) && [0, 1].map((k) => ((v) => Math.max(...v) - Math.min(...v))(c.edges.flat().map((p) => p[k]))).sort((a, b) => b - a);

/** A place along a beam, brought within what's left of it once its ends are trimmed. */
export const clamp = (p, t) => Math.max(p.from, Math.min(p.to, t));
/** The node of a part that's nearest to a place on it: a distance along a beam, or a plate's own point. */
export const nodeAt = (p, t) => p.node(p.kind === "beam" ? clamp(p, t) : t);

/**
 * Where a beam is in two or more pieces, as beside a long slot. A push across it there also bends each piece by itself, as the posts of a ladder with no diagonals
 * bend, and that can be worse than all the rest. Gives [from, to] of each such stretch that's longer than twice its pieces' depth.
 */
function slots(p) {
  const { beam } = p,
    split = (t) => !!apart(beam.section(t).edges),
    spots = [0.01 * beam.long, ...beam.narrow().map(({ t }) => t), 0.99 * beam.long].map((t) => ({ t, lone: split(t) })),
    edge = (a, b) => {
      for (let i = 0; i < 12; i++) split((a + b) / 2) === split(a) ? (a = (a + b) / 2) : (b = (a + b) / 2);
      return (a + b) / 2;
    },
    out = [];
  // It has whole sections on both sides: the lips of a coped end aren't a slot
  for (let i = 1; i < spots.length; i++) {
    if (!spots[i].lone || spots[i - 1].lone) continue;
    const next = spots.findIndex((o, k) => k > i && !o.lone);
    if (next < 0) break;
    const [a, b] = [edge(spots[i - 1].t, spots[i].t), edge(spots[next - 1].t, spots[next].t)];
    const { thick } = sized(beam.section((a + b) / 2)),
      beside = Math.min(beam.section(Math.max(0, a - 0.5)).A, beam.section(Math.min(beam.long, b + 0.5)).A),
      gone = (t) => beside - beam.section(t).A;
    // A round hole is only as wide as it's long for a moment, and is no slot
    if (thick && b - a > 2 * Math.min(...thick) && [0.1, 0.9].every((v) => gone(a + v * (b - a)) > 0.8 * gone((a + b) / 2)))
      out.push([a, b]);
  }
  return out;
}

/** Lays out every part's nodes, and gives { nodes, tag, add1, beams, plates, share, total, mass, lumps }. `share` is how much of its part each node stands for. */
export function pieces(parts, joints, holds, pushes) {
  const nodes = [],
    tag = [],
    add1 = (p, name) => {
      nodes.push(p);
      tag.push({ part: name });
      return nodes.length - 1;
    };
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
      p.slots = slots(p);
      stops.push(...p.slots.flat());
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
      p.ids = all.map((t) => add1(p.beam.at(t), p.name));
      p.node = (t) => p.ids[all.reduce((b, v, i) => (Math.abs(v - t) < Math.abs(all[b] - t) ? i : b), 0)];
    } else {
      p.ids = p.plate.nodes.map((q) => add1(q, p.name));
      p.node = (t) => p.ids[t];
    }

  /** What a section's own warping adds to its stiffness in twist when it rolls over: like so much more J, over the longest stretch that nothing holds. */
  const warping = (p, s) => {
    const held = [
        ...joints.flatMap((j) => [...(j.a === p ? [j.s] : []), ...(j.b === p ? [j.t] : [])]),
        ...holds.filter((h) => h.p === p).map((h) => h.t),
      ].sort((a, b) => a - b),
      // past its last hold, an end swings freely, as half of a stretch twice as long
      long = held.length
        ? Math.max(2 * (held[0] - p.from), 2 * (p.to - held.at(-1)), ...held.slice(1).map((v, i) => v - held[i]))
        : p.to - p.from;
    return ((p.material.E / p.material.G) * s.Cw * Math.PI ** 2) / long ** 2;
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
  /** A tube with a hole in it is an open section just there, but its twist goes round the hole: it's still a tube, with that much less wall. */
  const closed = (p, t, s) => {
    if (s.A > 0.99 * p.area) return s;
    // Whole again within its own depth, on both sides?
    const beside = [-1, 1].map((side) =>
      [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
        .map((v) => t + side * v * p.size[0])
        .filter((v) => v > 0 && v < p.beam.long)
        .map((v) => p.beam.section(v))
        .reduce((a, b) => (a && a.A >= b.A ? a : b), undefined),
    );
    if (beside.some((c) => !c || c.A < 1.01 * s.A)) return s;
    const o = sized(beside[0].A < beside[1].A ? beside[0] : beside[1]);
    if (o.J < 5 * s.J) return s;
    return { ...s, J: (o.J * s.A) / Math.max(o.A, s.A), twistArm: o.twistArm, Cw: 0 };
  };
  /** The least cut between two places on a beam, if a hole or a notch makes it less than the one that stands for the piece. */
  const weakest = (p, s, e, net) => {
    const [t] = p.beam
      .narrow()
      .filter(
        (c) =>
          c.t > s &&
          Math.min(c.t, p.beam.long - c.t) > p.size[0] / 2 &&
          c.t < e &&
          c.A < 0.995 * net.A &&
          !joints.some(
            (j) => j.weld && ((j.a === p && Math.abs(j.s - c.t) < p.size[0] / 2) || (j.b === p && Math.abs(j.t - c.t) < p.size[0] / 2)),
          ),
      )
      .sort((a, b) => a.A - b.A);
    return t && { at: (t.t - s) / (e - s), net: closed(p, t.t, sized(p.beam.section(t.t))) };
  };
  for (const p of parts.values())
    if (p.kind === "beam")
      for (let i = 1; i < p.ids.length; i++) {
        const [s, e] = [p.stops[i - 1], p.stops[i]],
          mid = (s + e) / 2,
          net = closed(p, mid, sized(whole(p, mid))),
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
        const slot = net.lone && p.slots.find(([a, b]) => mid > a && mid < b);
        if (slot) {
          // How much of its bending each way is a pull in one piece and a push in the other. They give like the posts of a frame do
          const [a, b] = slot,
            by = [1 - net.lone[0] / net.Iz, 1 - net.lone[1] / net.Iy],
            soft = (k, usual) =>
              apart[k] < 0.05 ? usual : 1 / (1 / usual + (p.material.G * (b - a) ** 2) / (12 * p.material.E * net.lone[k]));
          full = {
            ...full,
            Ay: soft(0, full.Ay),
            Az: soft(1, full.Az),
            slot: { from: [s, e].map((t) => Math.abs(t - (a + b) / 2)), by },
          };
        }
        beams.push({
          ends: [p.ids[i - 1], p.ids[i]],
          E: p.material.E,
          G: p.material.G,
          ...full,
          net,
          part: p,
          mid,
          warping: warping(p, full),
          weak: weakest(p, s, e, net),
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
  /** What moves when it swings: each node's share of its part's weight, in tonnes, so that it goes with N and mm. A rigid lump also resists turning. */
  const mass = new Float64Array(nodes.length),
    lumps = [];
  for (const p of parts.values()) {
    const tonnes = (p.body.grams ?? 0) * 1e-6,
      all = total(p);
    for (const i of p.ids) mass[i] += (tonnes * share[i]) / all;
    if (p.kind !== "block" || !(p.real.volume > 0)) continue;
    const S = p.real.spread.map((r) => r.map((v) => (v * tonnes) / p.real.volume)),
      trace = S[0][0] + S[1][1] + S[2][2];
    lumps.push({ node: p.ids[0], turn: S.map((r, i) => r.map((v, j) => (i === j ? trace : 0) - v)) });
  }

  return { nodes, tag, add1, beams, plates, share, total, mass, lumps };
}
