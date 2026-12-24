// Hands one part's loads over to a solid stress test: held where one neighbor holds it, with everything else as forces.
import { add, cross, dot, length, longest, sub, unit } from "./measure.js";

/** The neighbor that's closest to the ground, counted in joints: the natural one to hold a part by. */
export function toward(r, name) {
  const near = new Map(),
    next = [];
  for (const f of r.feet)
    if (!near.has(f.part)) {
      near.set(f.part, 0);
      next.push(f.part);
    }
  while (next.length) {
    const p = next.shift();
    for (const j of r.joints)
      for (const [a, b] of [
        [j.a, j.b],
        [j.b, j.a],
      ])
        if (a === p && !near.has(b)) {
          near.set(b, near.get(p) + 1);
          next.push(b);
        }
  }
  if (r.feet.some((f) => f.part === name)) return "support";
  const all = [...new Set(r.joints.flatMap((j) => (j.a === name ? [j.b] : j.b === name ? [j.a] : [])))];
  return all.sort((a, b) => (near.get(a) ?? 99) - (near.get(b) ?? 99))[0];
}

/** Everything that touches a part in a solved case, each with the force and moment on it, in the design's axes. */
export function touches(r, name) {
  const out = [];
  for (const j of r.joints)
    if (!j.open)
      for (const [a, b, s] of [
        [j.a, j.b, 1],
        [j.b, j.a, -1],
      ])
        if (a === name) out.push({ from: b, at: j.at, way: j.way, F: j.F.map((v) => v * s), M: j.M.map((v) => v * s) });
  for (const f of r.feet) if (f.part === name && !f.open) out.push({ from: "support", at: f.at, F: f.F, M: f.M });
  const p = r.m.parts.get(name),
    mine = new Set(p.ids),
    on = r.m.cases[r.k].loads.filter(([n, , own]) => mine.has(n) && !own);
  if (on.length) {
    const at = p.real.center,
      F = [0, 0, 0],
      M = [0, 0, 0];
    for (const [n, f] of on) {
      const c = cross(sub(r.m.nodes[n], at), f);
      for (const d of [0, 1, 2]) {
        F[d] += f[d];
        M[d] += f[d + 3] + c[d];
      }
    }
    out.push({ from: "load", at, F, M });
  }
  return out;
}

/** The first surface that a ray meets: how far, and whether the ray comes from outside the material. */
function ray(T, p, d) {
  let best = null;
  for (const [a, b, c] of T) {
    const e = sub(b, a),
      f = sub(c, a),
      h = cross(d, f),
      k = dot(e, h);
    if (Math.abs(k) < 1e-12) continue;
    const s = sub(p, a),
      u = dot(s, h) / k;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e),
      v = dot(d, q) / k;
    if (v < 0 || u + v > 1) continue;
    const t = dot(f, q) / k;
    if (t > 1e-6 && (!best || t < best.t)) best = { t, outside: dot(cross(e, f), d) < 0 };
  }
  return best;
}
/** A point that tells the test which face takes the force: a point inside a hole, or on the surface that it's pushed against. */
export function faceAt(part, at, F, ways = []) {
  const T = part.T,
    size = length(sub(part.high, part.low));
  // A push along a bore, with no pin named, lands on whatever closes its end.
  const end = !ways.length && length(F) > 1 && ray(T, at, unit(F));
  if (end?.outside && [...T].length) {
    const q = add(at, unit(F), end.t),
      d = unit(F),
      u = unit(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
      flat = [0, 1, 2, 3].every((i) => {
        const o = add(
            add(
              at,
              u.map((c) => c * 4 * Math.cos((i * Math.PI) / 2)),
            ),
            cross(d, u),
            4 * Math.sin((i * Math.PI) / 2),
          ),
          h = ray(T, o, d);
        return h && Math.abs(h.t - end.t) < 0.01;
      });
    if (flat) return { point: q };
  }
  for (const a of [...ways, [1, 0, 0], [0, 1, 0], [0, 0, 1], ...(part.axis ? [part.axis] : [])]) {
    const u = unit(cross(a, Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
      v = cross(a, u),
      round = (q) => {
        const hits = Array.from({ length: 12 }, (_, i) =>
          ray(
            T,
            q,
            add(
              u.map((c) => c * Math.cos((i * Math.PI) / 6)),
              v,
              Math.sin((i * Math.PI) / 6),
            ),
          ),
        );
        if (hits.some((h) => !h?.outside)) return 0;
        const t = hits.map((h) => h.t);
        return Math.max(...t) < Math.min(...t) * 1.2 ? Math.min(...t) : 0;
      };
    for (const s of [0, 3, -3, 6, -6, 12, -12, 20, -20, 30, -30]) {
      const q = add(at, a, s),
        r = round(q);
      if (!r || !round(add(q, a, 1.5)) || !round(add(q, a, -1.5))) continue;
      // One pin often goes through several walls, such as two ears. They're all its hole, as far as 4 diameters away.
      const points = [];
      let run = [],
        bore = [0, 0];
      const end = () => {
        if (run.length && run.at(-1) - run[0] > bore[1] - bore[0]) bore = [run[0], run.at(-1)];
        if (run.length > 1) points.push(add(at, a, (run[0] + run.at(-1)) / 2));
        run = [];
      };
      for (let w = -8 * r; w <= 8 * r; w += 1.5) {
        const n = round(add(at, a, w));
        if (n && Math.abs(n - r) < r * 0.1) run.push(w);
        else end();
      }
      end();
      return {
        point: q,
        points: points.length ? points : [q],
        hole: true,
        bore: bore[1] - bore[0] > 6 * r && { a, r, bore },
      };
    }
  }
  // Not a hole: the surface that the force pushes into, or else the nearest one.
  if (length(F) > 1) {
    const d = unit(F),
      h = ray(T, at, d);
    if (h?.outside && h.t < size * 0.5) return { point: add(at, d, h.t) };
    const b = ray(T, add(at, d, -size), d);
    if (b?.outside && b.t < size * 1.5) return { point: add(add(at, d, -size), d, b.t) };
  }
  let best = { t: Infinity };
  for (let i = 0; i < 200; i++) {
    const z = 1 - (2 * i + 1) / 200,
      g = i * 2.399963,
      d = [Math.sqrt(1 - z * z) * Math.cos(g), Math.sqrt(1 - z * z) * Math.sin(g), z],
      h = ray(T, at, d);
    if (h && h.t < best.t) best = { t: h.t, d };
  }
  return best.d ? { point: add(at, best.d, best.t) } : { point: at };
}

/**
 * Where two parts lie flat against each other at a joint: a point on this part's face, and the boxes, in its own axes, that
 * the neighbor covers. A tube only holds by its walls: clamping all of its outline can read three times too strong.
 */
export function contact(p, q, at, own) {
  const flat = (T, n) =>
    T.filter(([a, b, c]) => {
      const m = cross(sub(b, a), sub(c, a)),
        l = length(m);
      return l > 1e-9 && Math.abs(dot(sub(at, a), m) / l) < 0.6 && dot(m, n) / l > 0.999;
    });
  const area = (S) => S.reduce((s, [a, b, c]) => s + length(cross(sub(b, a), sub(c, a))) / 2, 0),
    middle = (S) => {
      const t = S.reduce((b, x) => (area([x]) > area([b]) ? x : b));
      return [0, 1, 2].map((d) => (t[0][d] + t[1][d] + t[2][d]) / 3);
    };
  for (const n of [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].flatMap((e) => {
    const w = [0, 1, 2].map((d) => own.axes[0][d] * e[0] + own.axes[1][d] * e[1] + own.axes[2][d] * e[2]);
    return [w, w.map((v) => -v)];
  })) {
    const mine = flat(p.T, n),
      theirs = flat(
        q.T,
        n.map((v) => -v),
      );
    if (!mine.length || !theirs.length) continue;
    const k = own.dir(n).findIndex((v) => Math.abs(v) > 0.9),
      [u, v] = [0, 1, 2].filter((d) => d !== k),
      range = (S, d) => {
        const x = S.flat().map((c) => own.at(c)[d]);
        return [Math.min(...x), Math.max(...x)];
      };
    const [U, V] = [u, v].map((d) => {
        const [a, b] = [range(mine, d), range(theirs, d)];
        return [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
      }),
      w = U[1] - U[0],
      h = V[1] - V[0];
    if (w <= 0 || h <= 0) continue;
    const full = [u, v].map((d) => range(mine, d));
    if (area(mine) <= area(theirs) * 1.02 && w > (full[0][1] - full[0][0]) * 0.98 && h > (full[1][1] - full[1][0]) * 0.98)
      return { point: middle(mine), boxes: [] }; // it touches all of this face
    const A = area(theirs),
      mid = [(U[0] + U[1]) / 2, (V[0] + V[1]) / 2],
      name = "xyz",
      box = (a, b) => ({ [name[u]]: a.map((x) => +x.toFixed(2)), [name[v]]: b.map((x) => +x.toFixed(2)) });
    const level = own.at(at)[k],
      put = (a, b) => {
        const x = [0, 0, 0];
        x[u] = a;
        x[v] = b;
        x[k] = level;
        return x;
      },
      four = (a, b) => [-1, 1].flatMap((i) => [-1, 1].map((j) => put(mid[0] + i * a, mid[1] + j * b)));
    const inside = theirs.some((t) => {
      const s = t.map((c, i) => {
        const [a, b] = [own.at(c), own.at(t[(i + 1) % 3])];
        return Math.sign((b[u] - a[u]) * (mid[1] - a[v]) - (b[v] - a[v]) * (mid[0] - a[u]));
      });
      return s.every((x) => x >= 0) || s.every((x) => x <= 0);
    });
    if (inside || A > 0.75 * w * h) return { point: middle(mine), boxes: [box(U, V)], spots: four(w / 4, h / 4) };
    if (theirs.flat().every((c) => Math.hypot(own.at(c)[u] - mid[0], own.at(c)[v] - mid[1]) < Math.max(w, h) * 0.53))
      return { point: middle(mine), boxes: [box(U, V)], round: true, spots: four(w * 0.34, h * 0.34) };
    const t = (w + h - Math.sqrt(Math.max(0, (w + h) ** 2 - 4 * A))) / 4,
      c = Math.min(2.2 * t, w / 4, h / 4);
    return {
      point: middle(mine),
      walls: true,
      spots: [put(U[0] + t / 2, mid[1]), put(U[1] - t / 2, mid[1]), put(mid[0], V[0] + t / 2), put(mid[0], V[1] - t / 2)],
      boxes: [
        box([U[0], U[0] + t], [V[0] + c, V[1] - c]),
        box([U[1] - t, U[1]], [V[0] + c, V[1] - c]),
        box([U[0] + c, U[1] - c], [V[0], V[0] + t]),
        box([U[0] + c, U[1] - c], [V[1] - t, V[1]]),
      ],
    };
  }
  return null;
}

/**
 * Where a neighbor meets the side of a part with no flat match, such as an arm that's welded to a post: four spots about as far
 * apart as the neighbor is thick, and the same patch as a box in the part's own axes. The whole face could be the post's entire skin.
 */
export function patch(p, q, point, own) {
  const axis = longest(q.spread),
    reach = q.T.flat().map((c) => length(cross(sub(c, q.center), axis))), // off its middle line
    half = 0.7 * Math.min(Math.max(...reach), length(sub(p.high, p.low)) / 8);
  // The way out of the material here: the triangle that the point lies on
  let near = { away: Infinity };
  for (const [a, b, c] of p.T) {
    const m = cross(sub(b, a), sub(c, a)),
      l = length(m);
    if (l < 1e-9) continue;
    const n = m.map((v) => v / l),
      away = Math.abs(dot(sub(point, a), n)),
      inside = [
        [a, b],
        [b, c],
        [c, a],
      ].every(([s, e]) => dot(cross(sub(e, s), sub(point, s)), n) > -0.02 * l);
    if (inside && away < near.away) near = { away, n };
  }
  if (!(near.away < 0.5)) return null;
  const { n } = near,
    u = unit(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
    v = cross(n, u),
    spots = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].flatMap(([a, b]) => {
      const from = add(add(add(point, u, a * half), v, b * half), n, half),
        h = ray(
          p.T,
          from,
          n.map((c) => -c),
        );
      return h?.outside && h.t < 2 * half ? [own.at(add(from, n, -h.t))] : [];
    });
  if (spots.length < 3) return null;
  const way = own.dir(n).map(Math.abs),
    k = way.indexOf(Math.max(...way)),
    at = own.at(point),
    box = {};
  for (const d of [0, 1, 2]) if (d !== k) box["xyz"[d]] = [at[d] - half, at[d] + half].map((x) => +x.toFixed(2));
  return { point, boxes: [box], spots };
}

/** Where a pin sits in a long bore, such as a rod in one end of a pipe: as `patch`, for a length of 3 radiuses of it. */
export function seat(p, { a, r, bore }, joint, F, own) {
  // A joint at the pipe's very end holds just inside it.
  const at = add(joint, a, Math.min(Math.max(0, bore[0] + 1.5 * r), bore[1] - 1.5 * r));
  const across = sub(
      F,
      a.map((v) => v * dot(F, a)),
    ),
    u = length(across) > 1 ? unit(across) : unit(cross(a, Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
    v = cross(a, u),
    spots = [-1, 1].flatMap((s) =>
      [-0.6, 0.6].flatMap((g) => {
        const from = add(at, a, s * r),
          d = u.map((c, i) => c * Math.cos(g) + v[i] * Math.sin(g)),
          h = ray(p.T, from, d);
        return h?.outside ? [own.at(add(from, d, h.t))] : [];
      }),
    );
  if (spots.length < 3) return null;
  const way = own.dir(a).map(Math.abs),
    k = way.indexOf(Math.max(...way)),
    c = own.at(at)[k];
  return { point: at, boxes: [{ ["xyz"[k]]: [c - 1.5 * r, c + 1.5 * r].map((x) => +x.toFixed(2)) }], spots };
}

/** Shares a force and a moment about `at` between points, as a stiff neighbor would. */
export function shared(points, at, F, M) {
  const n = points.length,
    c = [0, 1, 2].map((d) => points.reduce((s, p) => s + p[d], 0) / n),
    r = points.map((p) => sub(p, c)),
    T = add(M, cross(sub(at, c), F));
  const K = [0, 1, 2].map((i) => [0, 1, 2].map((j) => r.reduce((s, q) => s + (i === j ? dot(q, q) : 0) - q[i] * q[j], 0))),
    det = (m) => dot(m[0], cross(m[1], m[2])),
    D = det(K);
  const w = [0, 1, 2].map((i) => det(K.map((row, j) => row.map((v, q) => (q === i ? T[j] : v)))) / D);
  return r.map((q) =>
    add(
      F.map((v) => v / n),
      cross(w, q),
    ),
  );
}

/** A stress test's text for `name`, held by `hold`. With `was`, an earlier test of the same part, only its loads are brought up to date. */
export function pieceTest(r, name, hold, { target, title, was }) {
  const { m } = r,
    p = m.parts.get(name),
    M = m.matrices.get(name),
    axes = [0, 1, 2].map((k) => [M[k * 4], M[k * 4 + 1], M[k * 4 + 2]]);
  if (p.body.mirrored || dot(cross(axes[0], axes[1]), axes[2]) < 0)
    throw Error(`${name} is a mirror image. Test the part that it mirrors.`);
  const own = (v) => axes.map((a) => dot(a, v)),
    spot = (x) => own(sub(x, [M[12], M[13], M[14]])).map((v) => +v.toFixed(2) + 0),
    all = touches(r, name),
    held = all.filter((t) => t.from === hold),
    rest = all.filter((t) => t.from !== hold);
  if (!held.length)
    throw Error(`${hold} doesn't touch ${name} in "${r.case}". What does: ${[...new Set(all.map((t) => t.from))].join(", ")}.`);
  if (!rest.length) throw Error(`Nothing but ${hold} touches ${name}, so there's no load to test.`);
  const count = new Map(),
    called = (t) => {
      const n = (count.get(t.from) ?? 0) + 1;
      count.set(t.from, n);
      return rest.filter((o) => o.from === t.from).length > 1 ? `${t.from} ${n}` : t.from;
    };
  const mine = { axes, at: (x) => own(sub(x, [M[12], M[13], M[14]])), dir: own };
  const land = (t, F) => {
    const q = m.parts.get(t.from),
      f = faceAt(p.real, t.at, F, t.way ? [t.way] : []);
    if (f.bore) return seat(p.real, f.bore, t.at, F, mine) ?? f;
    return f.hole || !q ? f : (contact(p.real, q.real, t.at, mine) ?? patch(p.real, q.real, f.point, mine) ?? f);
  };
  const vague = []; // what still presses on a whole face
  const forces = rest.flatMap((t) => {
    const f = land(t, t.F);
    if (f.spots) {
      const at = mine.at(t.at),
        name = called(t);
      return shared(f.spots, at, own(t.F), own(t.M)).map((v, i) => ({
        name: `${name}, spot ${i + 1}`,
        spot: f.spots[i].map((x) => +x.toFixed(2) + 0),
        newtons: v.map((x) => +x.toFixed(1) + 0),
        supports: false,
      }));
    }
    const whole = called(t);
    if (!f.hole && m.parts.has(t.from)) vague.push(whole);
    return {
      name: whole,
      faces: (f.points ?? [f.point]).map(spot),
      through: spot(t.at),
      newtons: own(t.F).map((v) => +v.toFixed(1) + 0),
      torque_Nmm: own(t.M).map((v) => Math.round(v) + 0),
      supports: false,
    };
  });
  if (was) {
    if (was.forces.length !== forces.length || forces.some((f) => !was.forces.some((o) => o.name === f.name))) return { stale: true };
    return {
      test: {
        ...was,
        forces: was.forces.map((o) => {
          const f = forces.find((g) => g.name === o.name),
            { spot: s, ...keep } = o;
          const turn = s && add(f.torque_Nmm ?? [0, 0, 0], cross(sub(f.through ?? f.spot, s), f.newtons)).map((v) => Math.round(v) + 0);
          if (s) delete keep.torque_Nmm;
          return s
            ? {
                ...keep,
                spot: s,
                newtons: f.newtons,
                ...(turn.some((v) => Math.abs(v) > 100) ? { torque_Nmm: turn } : {}),
              } // a spot can't have an arm, so its moment goes in as one
            : { ...o, through: f.through, newtons: f.newtons, torque_Nmm: f.torque_Nmm };
        }),
      },
    };
  }
  const seen = new Set(),
    grips = held.map((t) =>
      land(
        t,
        t.F.map((v) => -v),
      ),
    ),
    at = grips
      .filter((f) => !f.boxes?.length)
      .flatMap((f) => (f.points ?? [f.point]).map(spot))
      .filter((x) => !seen.has(x.join()) && seen.add(x.join()));
  const called2 = hold === "support" ? "Support" : hold,
    clamps = at.length ? [{ name: called2, faces: at }] : [];
  for (const f of grips)
    for (const b of f.boxes ?? []) clamps.push({ name: `${called2}, area ${clamps.length + 1}`, faces: [spot(f.point)], between: b });
  return {
    test: {
      title,
      format: "2.0",
      target,
      body: name,
      down: own(m.up.map((v) => -v)).map((v) => +v.toFixed(4) + 0),
      ...(p.keep < 1 ? { allowances: [{ name: p.cuts.join(", ").slice(0, 60), strength: +p.keep.toFixed(4) }] } : {}),
      dependsOn: [...new Set(all.map((t) => t.from).filter((n) => m.parts.has(n)))],
      clamps,
      forces,
    },
    vague,
    walls: grips.some((f) => f.walls),
    round: grips.some((f) => f.round),
  };
}
