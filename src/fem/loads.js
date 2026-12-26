// What holds the design and what pushes on it, case by case: first on which part and where, and then on which nodes.
import { matches } from "../language/names.ts";
import { Fault } from "../language/words.ts";
import { pushOf, wrongOf } from "../assembly/springs.ts";
import { cross, dot, length, sub, unit } from "./measure.js";
import { stiff } from "./joints.js";
import { clamp, nodeAt } from "./pieces.js";

/** Whether a support, from one case or from the whole model (-1), is there in a case. A case's own come on top of the model's. */
export const holding = (on, k) => on === k || on === -1;

/** Where each support and each load lands: the part, the place on it, and the case that it's in. */
export function landed(spec, parts, { find, things, landings }) {
  const holds = [],
    pushes = [];
  const place = (list, into, k) => {
    for (const s of list) {
      if (s.places) {
        for (const { p, spots: own } of landings(s)) into.push(...own.map(({ t, x }) => ({ p, t, x, s, k })));
        continue;
      }
      // All of it
      for (const n of s.parts.flatMap((v) => ((all) => (all.length > 1 ? all.filter((n) => parts.has(n)) : all))(find(v, s.line)))) {
        const p = parts.get(n);
        if (!p) throw new Fault(s.line, `${n} is ignored, so it can't be held.`);
        const step = (i) => p.from + ((p.to - p.from) * i) / p.pieces;
        into.push(
          ...(p.kind === "beam"
            ? Array.from({ length: p.pieces + 1 }, (_, i) => ({ t: step(i), x: p.beam.at(step(i)) }))
            : p.plate.nodes.map((x, t) => ({ t, x }))
          ).map((o) => ({ p, ...o, s, k })),
        );
      }
    }
  };
  place(spec.supports, holds, -1);
  spec.cases.forEach((c, k) => {
    place(c.supports, holds, k);
    for (const l of c.loads) {
      if (l.place) {
        const on = landings({ ...l, places: [l.place] });
        pushes.push({ l, k, ps: on.map((o) => o.p), at: on.map((o) => o.spots), share: on.map((o) => o.share) });
        continue;
      }
      // Copies of one thing each get it. Different things share it
      const all = [...things(l.parts, l.line)].map(([one, list]) => {
          const own = list.filter((n) => parts.has(n));
          if (!own.length) throw new Fault(l.line, `${one} is ignored, so it can't be loaded. Put the load on what it's fixed to.`);
          return { one, ps: own.map((n) => parts.get(n)) };
        }),
        copies = all.every(({ one }) => one.replace(/\[\d+\]$/, "") === all[0].one.replace(/\[\d+\]$/, ""));
      for (const ps of copies ? all.map((o) => o.ps) : [all.flatMap((o) => o.ps)]) pushes.push({ l, k, ps });
    }
  });
  return { holds, pushes };
}

/** The supports, the springs and every case, on the nodes. A support that isn't at a node gets a point of the floor, so this adds some. */
export function loaded(
  found,
  spec,
  parts,
  slack,
  { holds, pushes },
  { nodes, add1, share, total },
  { nearOn, gapTo, where },
  { warnings },
) {
  const { up } = found;
  // A foot that rests is a one-way joint to a point of the floor, which never moves. So is a support that's away from the
  // part's middle line, though that one holds both ways.
  const grounds = holds
    .filter((h) => h.s.rests || h.s.hinge || h.s.slides.length || length(sub(h.x, nodes[nodeAt(h.p, h.t)])) > 0.5)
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
        ends: [foot, add1(at, h.p.name)],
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
  /**
   * What each spring pushes with, at the length that it has in this pose. It's only a push at both ends: how it gives as the parts bend is left out, since a joint
   * that a spring works on moves far, and is held where the pose puts it.
   */
  const springs = found.springs
    .filter((s) => !slack.has(s.name))
    .flatMap((s) => {
      const ends = [s.a, s.b].map(({ part, at: { at } }) => {
          const own = [...parts.values()].filter((p) => matches(part, p.name)),
            p = own.length ? own.reduce((a, b) => (gapTo(b, at) < gapTo(a, at) ? b : a)) : undefined;
          return p && { p, at, node: nodeAt(p, nearOn(p, at)) };
        }),
        lost = [s.a, s.b].filter((_, i) => !ends[i]);
      if (lost.length)
        warnings.push(
          lost.length > 1
            ? `The spring ${s.name} is left out, because neither ${lost.map((o) => o.part).join(" nor ")} is in the model.`
            : `The spring ${s.name} only pushes on ${ends.find(Boolean).p.name}: ${lost[0].part}, at its other end, isn't in the model, so nothing takes that push.`,
        );
      if (lost.length > 1) return [];
      const [a, b] = ends,
        line = sub(s.b.at.at, s.a.at.at),
        long = length(line),
        force = pushOf(s, long);
      return [{ name: s.name, a, b, long, force, way: unit(line), slack: !s.push && long > s.free, bottoms: wrongOf(s, long) === "short" }];
    });
  const gravity = up.map((v) => -v),
    cases = spec.cases.map((c, k) => {
      const held = new Map(),
        loads = [];
      for (const h of holds)
        if (!h.off && holding(h.k, k)) {
          const n = nodeAt(h.p, h.t);
          for (const d of h.s.holds) held.set(n * 6 + d, [n, d]);
        }
      const floor = grounds.filter((g) => holding(g.on, k));
      for (const g of floor) for (let d = 0; d < 6; d++) held.set(g.ends[1] * 6 + d, [g.ends[1], d]);
      if (!held.size) throw new Fault(c.line, `Nothing holds the design in "${c.name}". Add a support.`);
      if (spec.gravity)
        for (const p of parts.values()) {
          const w = (p.grams / 1000) * 9.80665,
            all = total(p);
          for (const i of p.ids) loads.push([i, [...gravity.map((g) => (g * w * share[i]) / all), 0, 0, 0], true]);
        }
      for (const s of springs)
        if (s.force)
          for (const [end, by] of [
            [s.a, -1],
            [s.b, 1],
          ]) {
            if (!end) continue;
            const F = s.way.map((v) => v * by * s.force);
            loads.push([end.node, [...F, ...cross(sub(end.at, nodes[end.node]), F)], `the spring ${s.name}`]);
          }
      for (const o of pushes)
        if (o.k === k) {
          if (!o.at) {
            const all = o.ps.reduce((s, p) => s + total(p), 0);
            for (const p of o.ps) for (const i of p.ids) loads.push([i, [...o.l.force.map((f) => (f * share[i]) / all), 0, 0, 0]]);
            continue;
          }
          // Each place gets all of it
          for (const [p, t, x, part] of o.ps.flatMap((p, n) => o.at[n].map(({ t, x }) => [p, t, x, o.share[n] / o.at[n].length]))) {
            const c0 = where(p, p.kind === "beam" ? clamp(p, t) : t);
            let near = o.l.within ? p.ids.filter((i) => length(sub(nodes[i], c0)) <= o.l.within) : [];
            if (!near.length) near = [nodeAt(p, t)];
            const all = near.reduce((s, i) => s + share[i], 0);
            for (const i of near) {
              const f = (part * share[i]) / all,
                F = o.l.force?.map((v) => v * f);
              const arm = F && sub(x, o.l.within ? c0 : nodes[i]);
              loads.push([i, F ? [...F, ...cross(arm, F)] : [0, 0, 0, ...o.l.moment.map((v) => v * f)], undefined, arm]);
            } // away from the middle line, a force also turns it
          }
        }
      if (!c.loads.length && !spec.gravity && !springs.length) throw new Fault(c.line, `"${c.name}" has no load.`);
      return {
        name: c.name,
        held: [...held.values()],
        loads,
        touched: holds
          .filter((h) => !h.off && holding(h.k, k))
          .map((h) => ({
            part: h.p.name,
            node: nodeAt(h.p, h.t),
            only: h.s.holds,
            note: h.s.note,
          })),
      };
    });

  return { grounds, springs, cases };
}
