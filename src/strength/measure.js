// Measures a beam's line and sections, or a plate's middle and thickness, from the real part. This is what keeps the
// stress model and the design from drifting apart: nobody types a section in.

import { notes } from "../cache.ts";
import { closest, run, spotAt } from "../geometry/stock.ts";

export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const square = (t) => unit(cross(t, Math.abs(t[2]) < 0.8 ? [0, 0, 1] : [0, 1, 0]));

/** A part's triangles where it sits, each with its corners in outward order. */
export function solid(mesh, M) {
  const at = (i) => {
    const [x, y, z] = [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
    return [0, 1, 2].map((r) => M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r]);
  };
  const points = Array.from({ length: mesh.positions.length / 3 }, (_, i) => at(i)),
    T = [];
  const flip = dot(cross([M[0], M[1], M[2]], [M[4], M[5], M[6]]), [M[8], M[9], M[10]]) < 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => points[mesh.indices[i + k]]);
    T.push(flip ? [a, c, b] : [a, b, c]);
  }
  let volume = 0,
    m = [0, 0, 0];
  const S = [0, 0, 0, 0, 0, 0],
    o = points[0];
  for (const [A, B, C] of T) {
    const [a, b, c] = [sub(A, o), sub(B, o), sub(C, o)],
      v = dot(a, cross(b, c)) / 6,
      s = add(add(a, b), c);
    volume += v;
    m = add(m, s, v / 4);
    [
      [0, 0],
      [1, 1],
      [2, 2],
      [0, 1],
      [0, 2],
      [1, 2],
    ].forEach(([i, j], k) => {
      S[k] += (v / 20) * (s[i] * s[j] + a[i] * a[j] + b[i] * b[j] + c[i] * c[j]);
    });
  }
  if (volume < 0)
    return finish(
      T.map(([a, b, c]) => [a, c, b]),
      points,
      -volume,
      m.map((v) => v / volume),
      S.map((v) => -v),
      o,
    );
  return finish(
    T,
    points,
    volume,
    m.map((v) => v / volume),
    S,
    o,
  );
}
function finish(T, points, volume, c, S, o) {
  const K = [
    [S[0], S[3], S[4]],
    [S[3], S[1], S[5]],
    [S[4], S[5], S[2]],
  ].map((r, i) => r.map((v, j) => v - volume * c[i] * c[j]));
  return {
    T,
    points,
    volume,
    center: add(o, c),
    spread: K,
    low: [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k]))),
    high: [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k]))),
  };
}
/** The direction in which a part is longest: its spread's largest axis. */
export function longest(K) {
  let v = unit([0.61, 0.53, 0.59]);
  for (let i = 0; i < 400; i++) v = unit(K.map((r) => dot(r, v)));
  return v;
}

/** Cuts a part with a plane. Gives the cut's area, middle, second moments and outline, in two directions u and v. */
export function cut(part, p, n, within = Infinity) {
  const u = square(n),
    v = cross(n, u),
    edges = [];
  const q = add(p, n, 1.3e-5 * Math.cbrt(part.volume)); // just off any flat face that lies on the plane
  // Most triangles are nowhere near the plane, so they're passed over without making anything.
  const F = (part.flat ??= Float64Array.from(part.T.flat(2))),
    far = dot(q, n);
  for (let k = 0; k < part.T.length; k++) {
    const o = k * 9,
      d0 = F[o] * n[0] + F[o + 1] * n[1] + F[o + 2] * n[2] - far,
      d1 = F[o + 3] * n[0] + F[o + 4] * n[1] + F[o + 5] * n[2] - far,
      d2 = F[o + 6] * n[0] + F[o + 7] * n[1] + F[o + 8] * n[2] - far;
    if (d0 > 0 === d1 > 0 && d1 > 0 === d2 > 0) continue;
    const t = part.T[k],
      d = [d0, d1, d2],
      at = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      if (d[i] > 0 !== d[j] > 0) {
        const c = add(t[i], sub(t[j], t[i]), d[i] / (d[i] - d[j]));
        at.push([dot(sub(c, p), u), dot(sub(c, p), v)]);
      }
    }
    if (Math.hypot(...at[0]) > within) continue;
    const along = cross(n, cross(sub(t[1], t[0]), sub(t[2], t[0]))),
      e = [at[1][0] - at[0][0], at[1][1] - at[0][1]];
    edges.push(e[0] * dot(along, u) + e[1] * dot(along, v) < 0 ? [at[1], at[0]] : at);
  }
  const c = filled(edges);
  return c && { ...c, middle: add(add(p, u, c.middle[0]), v, c.middle[1]), u, v };
}

/** The figures of a flat shape from its edges, which run counterclockwise round it and the other way round its holes. */
export function filled(edges) {
  let A = 0,
    cu = 0,
    cv = 0,
    uu = 0,
    vv = 0,
    uv = 0,
    rim = 0;
  for (const [[a, b], [c, d]] of edges) {
    const w = a * d - c * b;
    A += w / 2;
    cu += ((a + c) * w) / 6;
    cv += ((b + d) * w) / 6;
    rim += Math.hypot(c - a, d - b);
    uu += ((a * a + a * c + c * c) * w) / 12;
    vv += ((b * b + b * d + d * d) * w) / 12;
    uv += ((a * d + 2 * a * b + 2 * c * d + c * b) * w) / 24;
  }
  if (!(A > 1e-6)) return null;
  cu /= A;
  cv /= A;
  uu -= A * cu * cu;
  vv -= A * cv * cv;
  uv -= A * cu * cv;
  return {
    A,
    middle: [cu, cv],
    u: [1, 0, 0],
    v: [0, 1, 0],
    uu,
    vv,
    uv,
    rim,
    edges: edges.map((e) => e.map(([a, b]) => [a - cu, b - cv])),
  };
}

/** Sections of one shape have one twisting stiffness, and a beam has many alike. */
const twists = notes("twisting");
export function twist(c) {
  const key = [c.A, c.uu + c.vv, Math.hypot(c.uu - c.vv, 2 * c.uv), c.rim].map((v) => v.toPrecision(5)).join();
  return twists.get(key, () => warp(c));
}
/** Twisting stiffness of a section, by solving how it warps on a grid of small squares. Works for hollow shapes too. */
function warp(c) {
  const all = c.edges.flat(),
    lo = [0, 1].map((k) => Math.min(...all.map((p) => p[k]))),
    hi = [0, 1].map((k) => Math.max(...all.map((p) => p[k])));
  // A thin wall needs its own squares across it, or a tube comes out a quarter wrong
  const wall = (2 * c.A) / c.rim,
    h = Math.max(Math.min(Math.sqrt(c.A / 700), wall / 8), Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 500),
    nx = Math.ceil((hi[0] - lo[0]) / h),
    ny = Math.ceil((hi[1] - lo[1]) / h),
    cells = [];
  const x0 = (lo[0] + hi[0] - nx * h) / 2,
    y0 = (lo[1] + hi[1] - ny * h) / 2;
  for (let j = 0; j < ny; j++) {
    const y = y0 + (j + 0.5) * h + h * 1e-4,
      xs = [];
    for (const [[a, b], [d, e]] of c.edges) if (b > y !== e > y) xs.push(a + ((d - a) * (y - b)) / (e - b));
    xs.sort((a, b) => a - b);
    for (let i = 0; i < nx; i++) {
      const x = x0 + (i + 0.5) * h;
      let n = 0;
      for (const v of xs) if (v < x) n++;
      if (n % 2) cells.push([i, j]);
    }
  }
  if (cells.length < 4) return c.A ** 4 / (40 * (c.uu + c.vv));
  const id = new Map(),
    num = (i, j) => {
      const k = j * (nx + 1) + i;
      if (!id.has(k)) id.set(k, id.size);
      return id.get(k);
    };
  const E = cells.map(([i, j]) => ({
    n: [num(i, j), num(i + 1, j), num(i + 1, j + 1), num(i, j + 1)],
    x: x0 + (i + 0.5) * h,
    y: y0 + (j + 0.5) * h,
  }));
  const N = id.size,
    f = new Float64Array(N),
    gx = [-0.5, 0.5, 0.5, -0.5],
    gy = [-0.5, -0.5, 0.5, 0.5];
  for (const e of E) for (let a = 0; a < 4; a++) f[e.n[a]] += h * (gx[a] * e.y - gy[a] * e.x);
  const corners = Int32Array.from(E.flatMap((e) => e.n)),
    q = new Float64Array(N);
  const mul = (w) => {
    q.fill(0);
    for (let c = 0; c < corners.length; c += 4) {
      const [i, j, k, l] = [corners[c], corners[c + 1], corners[c + 2], corners[c + 3]],
        [wi, wj, wk, wl] = [w[i], w[j], w[k], w[l]],
        near = (wi + wj + wk + wl) / 6; // each corner: 4 of its own, less 1 of each neighbor and 2 of the far one, over 6
      q[i] += (5 * wi - wk) / 6 - near;
      q[j] += (5 * wj - wl) / 6 - near;
      q[k] += (5 * wk - wi) / 6 - near;
      q[l] += (5 * wl - wj) / 6 - near;
    }
  };
  const w = new Float64Array(N),
    r = Float64Array.from(f),
    p = Float64Array.from(f);
  let rr = r.reduce((s, v) => s + v * v, 0);
  const stop = rr * 1e-10;
  for (let it = 0; it < 2500 && rr > stop; it++) {
    mul(p);
    let pq = 0;
    for (let i = 0; i < N; i++) pq += p[i] * q[i];
    const a = rr / pq;
    let n = 0;
    for (let i = 0; i < N; i++) {
      w[i] += a * p[i];
      r[i] -= a * q[i];
      n += r[i] * r[i];
    }
    const b = n / rr;
    rr = n;
    for (let i = 0; i < N; i++) p[i] = r[i] + b * p[i];
  }
  let polar = 0,
    saved = 0;
  for (const e of E) polar += h * h * (e.x * e.x + e.y * e.y + (h * h) / 6);
  for (let i = 0; i < N; i++) saved += w[i] * f[i];
  return (polar - saved) * (c.A / (cells.length * h * h)) ** 2;
}

/** The line through the middle of a part's sections, and how much of it, from end to end, has whole sections. */
function traced(part) {
  const n = longest(part.spread),
    s = part.points.map((p) => dot(sub(p, part.center), n)),
    lo = Math.min(...s),
    hi = Math.max(...s),
    N = 40,
    mids = [],
    areas = [];
  for (let i = 0; i < N; i++) {
    const c = cut(part, add(part.center, n, lo + ((hi - lo) * (i + 0.5)) / N), n);
    if (c) {
      mids.push(c.middle);
      areas.push(c.A);
    }
  }
  // A mitered end cuts only part of the section, which would hook the line sideways. Run it straight out instead.
  const usual = [...areas].sort((p, q) => p - q)[areas.length >> 1],
    short = [0, 0];
  for (const e of [0, 1]) {
    const last = () => (e ? areas.length - 1 : 0);
    while (short[e] < 5 && areas[last()] < usual * 0.97 && areas[e ? areas.length - 2 : 1] > areas[last()]) {
      areas.splice(last(), 1);
      mids.splice(last(), 1);
      short[e]++;
    }
  }
  const clean = [(short[0] + 0.5) / N, 1 - (short[1] + 0.5) / N].map((v, e) => (short[e] ? v : e ? 0.996 : 0.004));
  // Average neighbors, so that a mortise or hole doesn't put a kink in the line. Then run it out to both ends.
  const line = mids.map((p, i) => {
    const near = mids.slice(
      Math.max(0, Math.min(i, mids.length - 1 - i) === 0 ? i : i - 1),
      Math.min(i, mids.length - 1 - i) === 0 ? i + 1 : i + 2,
    );
    return near.reduce((a, b) => add(a, b, 1 / near.length), [0, 0, 0]);
  });
  const reach = (a, b, to) => {
    const d = unit(sub(a, b));
    return add(a, d, (to - dot(sub(a, part.center), n)) / dot(d, n));
  };
  const k = 3;
  line.unshift(reach(line[0], line[k], lo));
  line.push(reach(line.at(-1), line.at(-1 - k), hi));
  return { line, clean, along: n };
}
/** The line of a bent tube, from its own recipe, for as far as the part goes along it. */
function drawn(part, { points, r }) {
  const at = run(points);
  let [from, to] = [Infinity, 0];
  for (const p of part.points) {
    const { t } = closest(points, at, p);
    from = Math.min(from, t);
    to = Math.max(to, t);
  }
  const spot = (t) => spotAt(points, at, t);
  const line = [spot(from), ...points.filter((_, i) => at[i] > from + 0.01 && at[i] < to - 0.01), spot(to)],
    lip = Math.min(0.2, (1.2 * r) / (to - from)); // a coped end is only lips
  return { line, clean: [lip, 1 - lip], within: 1.3 * r };
}
/** A part as a beam: a line through the middle of its sections. Places on it run from 0 to `long`, in mm. `tube` is a bent tube's own line. */
export function beam(part, tube) {
  const { line, clean, along, within } = tube ? drawn(part, tube) : traced(part);
  const far = run(line),
    long = far.at(-1),
    step = (t) => {
      let i = 1;
      while (i < far.length - 1 && far[i] < t) i++;
      return i;
    };
  const at = (t) => {
    const i = step(t);
    return add(line[i - 1], sub(line[i], line[i - 1]), (t - far[i - 1]) / (far[i] - far[i - 1]));
  };
  const way = (t) => unit(sub(at(Math.min(long, t + long / 60)), at(Math.max(0, t - long / 60))));
  const near = (p) => closest(line, far, p);
  const cuts = new Map();
  const section = (t) => {
    const key = t.toFixed(3);
    if (!cuts.has(key)) {
      const g = Math.max(long * clean[0], Math.min(long * clean[1], t));
      cuts.set(key, cut(part, at(g), way(g), within) ?? (along && cut(part, at(g), along)));
    }
    return cuts.get(key);
  };
  /** How far the part reaches from its line at t, in the direction d. */
  const reaches = (t, d) => {
    const c = section(t);
    return c ? Math.max(0, ...c.edges.flat().map(([a, b]) => a * dot(c.u, d) + b * dot(c.v, d))) : 0;
  };
  return { long, at, way, near, section, reaches, line, part };
}

/** The figures that the solver needs from a cut. */
export function figures(c) {
  const spread = Math.hypot((c.uu - c.vv) / 2, c.uv),
    mean = (c.uu + c.vv) / 2;
  // y is the direction in which it's deepest, or along its longest side if it's as deep every way, as a square is
  let turn = 0.5 * Math.atan2(2 * c.uv, c.uu - c.vv);
  if (spread < 1e-3 * mean) {
    const side = (e) => Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]),
      [a, b] = c.edges.reduce((p, q) => (side(q) > side(p) + 1e-6 ? q : p));
    turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
  }
  const [co, si] = [Math.cos(turn), Math.sin(turn)];
  const pts = c.edges.map(([[a, b]]) => [a * co + b * si, -a * si + b * co]),
    rim = [];
  for (let i = 0; i < 24; i++) {
    const g = (i * Math.PI) / 12,
      d = [Math.cos(g), Math.sin(g)];
    let best = pts[0];
    for (const p of pts) if (p[0] * d[0] + p[1] * d[1] > best[0] * d[0] + best[1] * d[1]) best = p;
    if (!rim.includes(best)) rim.push(best);
  }
  const J = twist(c),
    box = [0, 1].map((k) => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k])));
  const far = Math.max(...pts.map((p) => Math.hypot(...p))),
    round = (2 * c.A) / c.rim; // for the shear stress of a twist
  const hollow = c.edges.length > 0 && J > 1.35 * (c.A ** 4 / (40 * (c.uu + c.vv)));
  return {
    A: c.A,
    Iz: mean + spread,
    Iy: mean - spread,
    J,
    Ay: (5 / 6) * c.A,
    Az: (5 / 6) * c.A,
    y: add(
      c.u.map((v) => v * co),
      c.v,
      si,
    ),
    rim,
    deep: box[0],
    wide: box[1],
    twistArm: hollow ? far : Math.min(far, 1.35 * round),
  };
}

/**
 * A part as a plate: a grid of four-sided pieces through its middle, each with the thickness found there. `through` lists
 * places where something joins it, or lines [from, to] along which it does. Grid lines run through them, so that no joint
 * pulls beside its point.
 */
export function plate(part, M, mesh, size, through = []) {
  const axes = [0, 1, 2].map((k) => unit([M[k * 4], M[k * 4 + 1], M[k * 4 + 2]])),
    box = [0, 1, 2].map((k) => mesh.box[k + 3] - mesh.box[k]),
    thin = box.indexOf(Math.min(...box)),
    [a, b] = [0, 1, 2].filter((k) => k !== thin);
  const o = [0, 1, 2].map((r) => M[r] * mesh.box[0] + M[4 + r] * mesh.box[1] + M[8 + r] * mesh.box[2] + M[12 + r]),
    [U, V] = [axes[a], axes[b]],
    W = axes[thin];
  size ??= Math.sqrt(box[a] * box[b]) / 24;
  const wants = [[], []];
  for (const w of through) {
    const [p, q] = (Array.isArray(w[0]) ? w : [w, w]).map((c) => [dot(sub(c, o), U), dot(sub(c, o), V)]);
    for (const k of [0, 1]) if (Math.abs(p[k] - q[k]) < size * 0.5) wants[k].push((p[k] + q[k]) / 2);
  }
  const lines = (long, want) => {
    const fixed = [0, long];
    for (const w of want) if (fixed.every((f) => Math.abs(f - w) > size * 0.3)) fixed.push(w);
    fixed.sort((p, q) => p - q);
    const out = [0];
    for (let i = 1; i < fixed.length; i++) {
      const n = Math.max(fixed.length === 2 ? 2 : 1, Math.round((fixed[i] - fixed[i - 1]) / size));
      for (let k = 1; k <= n; k++) out.push(fixed[i - 1] + ((fixed[i] - fixed[i - 1]) * k) / n);
    }
    return out;
  };
  const xs = lines(box[a], wants[0]),
    ys = lines(box[b], wants[1]),
    nx = xs.length - 1,
    ny = ys.length - 1,
    F = 3; // F x F looks in each piece
  const looks = (l) => l.slice(1).flatMap((e, i) => [0, 1, 2].map((k) => l[i] + ((e - l[i]) * (k + 0.501)) / F)),
    lx = looks(xs),
    ly = looks(ys),
    first = (l, v) => {
      let p = 0,
        q = l.length;
      while (p < q) {
        const h = (p + q) >> 1;
        if (l[h] < v) p = h + 1;
        else q = h;
      }
      return p;
    };
  const t = new Float64Array(nx * ny * F * F),
    z = new Float64Array(nx * ny * F * F),
    X = nx * F;
  for (const T of part.T) {
    const [p, q, r] = T.map((c) => {
        const d = sub(c, o);
        return [dot(d, U), dot(d, V), dot(d, W)];
      }),
      area = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    if (Math.abs(area) < 1e-9) continue;
    const sign = Math.sign(dot(cross(sub(T[1], T[0]), sub(T[2], T[0])), W)); // +1 where the face looks along W
    for (let j = first(ly, Math.min(p[1], q[1], r[1])); j < ly.length && ly[j] <= Math.max(p[1], q[1], r[1]); j++)
      for (let i = first(lx, Math.min(p[0], q[0], r[0])); i < lx.length && lx[i] <= Math.max(p[0], q[0], r[0]); i++) {
        const x = lx[i],
          y = ly[j],
          f = ((x - p[0]) * (r[1] - p[1]) - (y - p[1]) * (r[0] - p[0])) / area,
          g = ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) / area;
        if (f < 0 || g < 0 || f + g > 1) continue;
        const h = p[2] + f * (q[2] - p[2]) + g * (r[2] - p[2]);
        t[j * X + i] += sign * h;
        z[j * X + i] += (sign * h * h) / 2;
      }
  }
  const usual = [...t].filter((v) => v > 1e-6).sort((p, q) => p - q),
    typical = usual[usual.length >> 1],
    cells = new Map();
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      let n = 0,
        sum = 0,
        mid = 0;
      for (let k = 0; k < F * F; k++) {
        const c = (j * F + Math.floor(k / F)) * X + i * F + (k % F);
        if (t[c] > typical * 0.15) {
          n++;
          sum += t[c];
          mid += z[c];
        }
      }
      if (n * 2 > F * F) cells.set(j * nx + i, { i, j, t: sum / n, z: mid / sum });
    }
  // A flat part gets a flat middle. A curved one follows its own.
  const zs = [...cells.values()].map((c) => c.z),
    flat = Math.max(...zs) - Math.min(...zs) < typical * 0.6,
    mean = zs.reduce((p, q) => p + q, 0) / zs.length,
    ids = new Map(),
    nodes = [],
    quads = [];
  const point = (i, j) => {
    const k = j * (nx + 1) + i;
    if (!ids.has(k)) {
      const near = [
        [i - 1, j - 1],
        [i, j - 1],
        [i, j],
        [i - 1, j],
      ]
        .filter(([c, d]) => c >= 0 && c < nx && d >= 0)
        .map(([c, d]) => cells.get(d * nx + c))
        .filter(Boolean);
      const h = flat ? mean : near.reduce((s, c) => s + c.z, 0) / near.length;
      ids.set(k, nodes.length);
      nodes.push(add(add(add(o, U, xs[i]), V, ys[j]), W, h));
    }
    return ids.get(k);
  };
  for (const { i, j, t: thick } of cells.values())
    quads.push({
      corners: [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)],
      t: thick,
      area: (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]),
    });
  return {
    nodes,
    quads,
    size,
    typical,
    U,
    V,
    W,
    a,
    b,
    axes,
    flat,
    volume: quads.reduce((s, q) => s + q.t * q.area, 0),
  };
}

/** The middle of where two parts' surfaces touch, and how far out from there they do. Nothing if they don't touch. */
export function touch(a, b) {
  const SLACK = 0.5,
    meets = (p, q) => [0, 1, 2].every((k) => p.low[k] <= q.high[k] + SLACK && p.high[k] >= q.low[k] - SLACK);
  if (!meets(a, b)) return undefined;
  const near = (own, other) =>
    own.triangles.flatMap((t) => {
      const [p, q, r] = t,
        low = [0, 1, 2].map((k) => Math.min(p[k], q[k], r[k])),
        high = [0, 1, 2].map((k) => Math.max(p[k], q[k], r[k]));
      return meets({ low, high }, other) ? [{ t, low, high, n: unit(cross(sub(q, p), sub(r, p))) }] : [];
    });
  const [A, B] = [near(a, b), near(b, a)];
  /** The piece of a triangle that lies on the other part, by points spread over it, each with its share of the area. */
  const spots = [];
  let whole = 0,
    middle = [0, 0, 0];
  // Touching faces lie against each other. If none do, an edge may still rest on a face
  for (const flat of [0.9, -1]) {
    if (whole > 0) break;
    for (const [own, other] of [
      [A, B],
      [B, A],
    ])
      for (const one of own) {
        const { t, n: way } = one,
          // Touching faces lie against each other
          close = other.filter((o) => meets(one, o) && Math.abs(dot(way, o.n)) > flat);
        if (!close.length) continue;
        const area = length(cross(sub(t[1], t[0]), sub(t[2], t[0]))) / 2,
          n = Math.min(12, Math.max(1, Math.ceil(Math.sqrt(area) / 4)));
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n - i; j++) {
            const [u, v] = [(i + 1 / 3) / n, (j + 1 / 3) / n],
              q = add(add(t[0], sub(t[1], t[0]), u), sub(t[2], t[0]), v);
            if (!close.some((o) => Math.abs(dot(sub(q, o.t[0]), o.n)) < SLACK && off(q, o) < SLACK)) continue;
            spots.push(q);
            whole += area / n / n;
            middle = add(middle, q, area / n / n);
          }
      }
  }
  if (!whole) return undefined;
  const at = middle.map((v) => v / whole);
  return { at, far: Math.max(...spots.map((q) => length(sub(q, at)))) };
}
/** How far a point is from a triangle. */
function off(p, { t: [a, b, c], n }) {
  const h = dot(sub(p, a), n),
    q = add(p, n, -h);
  const sides = [
    [a, b],
    [b, c],
    [c, a],
  ];
  if (sides.every(([u, v]) => dot(cross(sub(v, u), sub(q, u)), n) >= 0)) return Math.abs(h);
  return Math.min(
    ...sides.map(([u, v]) => {
      const w = sub(v, u),
        s = Math.max(0, Math.min(1, dot(sub(p, u), w) / (dot(w, w) || 1)));
      return length(sub(p, add(u, w, s)));
    }),
  );
}
