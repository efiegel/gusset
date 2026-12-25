// Hands one part's loads from a stress model over to a solid test: everything that touches it, on the face where it touches, in the part's own axes.
import type { Body } from "../design.ts";
import { closest, nameOf, reach } from "../geometry/pick.ts";
import type { Mesh } from "../geometry/solid.ts";
import { add, cross, dot, size, times, type Point } from "../language/shapes.ts";
import { touch } from "./measure.js";

/** One thing's force on the part, and its moment about `at`: N and N mm, in the design's axes. */
export type Touch = { from: string; at: Point; /** the way of its pin, if it has one */ way?: Point; F: Point; M: Point };

/** Everything that touches a part in a solved case. */
export function touches(r: any, name: string): Touch[] {
  const out: Touch[] = [];
  for (const j of r.joints)
    if (!j.open)
      for (const [a, b, s] of [
        [j.a, j.b, 1],
        [j.b, j.a, -1],
      ])
        if (a === name) out.push({ from: b, at: j.at, way: j.way, F: times(j.F, s), M: times(j.M, s) });
  for (const f of r.feet) if (f.part === name && !f.open) out.push({ from: "support", at: f.at, way: f.way, F: f.F, M: f.M });
  const p = r.m.parts.get(name),
    mine = new Set(p.ids),
    on = r.m.cases[r.k].loads.filter(([n, , own]: any) => mine.has(n) && !own);
  if (on.length) {
    const at = p.real.center;
    let F: Point = [0, 0, 0],
      M: Point = [0, 0, 0];
    for (const [n, f] of on) {
      F = add(F, f.slice(0, 3));
      M = add(add(M, f.slice(3)), cross(add(r.m.nodes[n], at, -1), f));
    }
    out.push({ from: "load", at, F, M });
  }
  return out;
}

const corners = (m: Mesh, face: number): Point[] =>
  Array.from(m.indices.subarray(m.faces[face].first * 3, (m.faces[face].first + m.faces[face].count) * 3), (i) =>
    Array.from(m.positions.subarray(i * 3, i * 3 + 3)),
  );
type Spot = { faces: number[]; at: Point; on: Point; within?: number; /** It only took the nearest spot. */ guess?: boolean };

/** Where a neighbor's push lands on a part: in a hole, on a flat face that they share, or else on the nearest spot. All in the part's own axes. */
export function land(m: Mesh, at: Point, way?: Point, neighbor?: { mesh: Mesh; own: (p: Point) => Point }): Spot {
  const all = m.faces.map((_, i) => i),
    span = size(add(m.box.slice(3), m.box.slice(0, 3), -1));
  // A hole, or a round shank, whose middle line passes through the joint
  const round = all
    .flatMap((i) => {
      const f = m.faces[i];
      if (f.kind !== "cylinder") return [];
      const along = f.axis!,
        d = add(at, f.origin, -1),
        h = dot(d, along),
        off = size(add(d, along, -h)),
        P = corners(m, i),
        hs = P.map((p) => dot(add(p, f.origin, -1), along)),
        low = Math.min(...hs),
        high = Math.max(...hs),
        out = cross(add(P[1], P[0], -1), add(P[2], P[0], -1)),
        r = add(P[0], f.origin, -1),
        hollow = dot(out, add(r, along, -dot(r, along))) < 0;
      const away = Math.max(0, low - h, h - high);
      return off < 0.35 * f.radius! && away < (way ? 0.5 * span : 8 * f.radius!) && !(way && Math.abs(dot(way, along)) < 0.9)
        ? [{ i, hollow, away, r: f.radius!, along, low, high }]
        : [];
    })
    .sort((a, b) => +b.hollow - +a.hollow || a.away - b.away || a.r - b.r);
  if (round.length) {
    const [a] = round,
      mates = round.filter((b) => b.hollow === a.hollow && Math.abs(b.r / a.r - 1) < 0.01 && (a.away > 0.5 || b.away < 0.5)),
      long = Math.max(...mates.map((b) => b.high)) - Math.min(...mates.map((b) => b.low)) > 6 * a.r && a.away < 0.5;
    return { faces: mates.map((b) => b.i), at, on: reach(m, a.i, at).at, ...(long && { within: 2 * a.r }) };
  }
  // Whole faces that lie against the neighbor, such as a coped end on its tube
  if (neighbor) {
    const other = neighbor.mesh.faces.map((_, i) => corners(neighbor.mesh, i).map(neighbor.own));
    const touching = (p: Point) =>
      other.some((T) => {
        for (let i = 0; i < T.length; i += 3) if (size(add(p, closest(p, T[i], T[i + 1], T[i + 2]), -1)) < 0.4) return true;
        return false;
      });
    const against = all.filter((i) => {
      const P = corners(m, i),
        step = Math.max(1, Math.floor(P.length / 3 / 24)) * 3;
      let hit = 0,
        tried = 0;
      for (let t = 0; t < P.length; t += step, tried++) if (touching(times(add(add(P[t], P[t + 1]), P[t + 2]), 1 / 3))) hit++;
      return hit > 0.7 * tried && reach(m, i, at).far < 0.25 * span;
    });
    if (against.length) return { faces: against, at, on: reach(m, against[0], at).at };
  }
  // A flat face that lies against one of the neighbor's
  if (neighbor) {
    let best: (Spot & { far: number }) | undefined;
    const theirs = neighbor.mesh.faces
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f.normal)
      .map(({ i }) => corners(neighbor.mesh, i).map(neighbor.own));
    for (const i of all) {
      const n = m.faces[i].normal;
      if (!n) continue;
      const mine = corners(m, i),
        u = Math.abs(n[2]) < 0.9 ? cross(n, [0, 0, 1]) : cross(n, [1, 0, 0]),
        x = times(u, 1 / size(u)),
        y = cross(n, x),
        h = dot(mine[0], n),
        box = (P: Point[]) =>
          [x, y].map((d) => {
            const v = P.map((p) => dot(p, d));
            return [Math.min(...v), Math.max(...v)];
          }),
        A = box(mine);
      for (const P of theirs) {
        if (P.some((p) => Math.abs(dot(p, n) - h) > 0.3)) continue;
        const B = box(P),
          both = [0, 1].map((k) => [Math.max(A[k][0], B[k][0]), Math.min(A[k][1], B[k][1])]),
          wide = both.map(([a, b]) => b - a);
        if (wide[0] <= 0 || wide[1] <= 0) continue;
        const middle = both.map(([a, b]) => (a + b) / 2),
          on = reach(m, i, add(add(times(n, h), x, middle[0]), y, middle[1])).at,
          far = size(add(on, at, -1)),
          whole = [0, 1].every((k) => wide[k] > 0.95 * (A[k][1] - A[k][0]));
        if (!best || far < best.far)
          best = {
            faces: [i],
            at: whole ? at : on,
            on,
            far,
            ...(!whole && { within: Math.max(0.02 * span, 0.65 * Math.sqrt(wide[0] * wide[1])) }),
          };
      }
    }
    if (best && best.far < 0.5 * span) return best;
    // Part of a face, such as where a coped tube is welded to the side of a boss
    const boxed = (triangles: Point[][]) => ({
        triangles,
        low: [0, 1, 2].map((k) => Math.min(...triangles.flat().map((p) => p[k]))),
        high: [0, 1, 2].map((k) => Math.max(...triangles.flat().map((p) => p[k]))),
      }),
      cut = (mesh: Mesh, by: (p: Point) => Point) =>
        mesh.faces.flatMap((_, i) => {
          const P = corners(mesh, i).map(by);
          return Array.from({ length: P.length / 3 }, (_, t) => P.slice(3 * t, 3 * t + 3));
        }),
      met = touch(boxed(cut(m, (p) => p)), boxed(cut(neighbor.mesh, neighbor.own)));
    if (met) {
      const face = all.map((i) => ({ i, ...reach(m, i, met.at) })).reduce((a, b) => (b.far < a.far ? b : a));
      return { faces: [face.i], at: face.at, on: face.at, within: met.far * 1.05 };
    }
  }
  const near = all.map((i) => ({ i, ...reach(m, i, at) })).reduce((a, b) => (b.far < a.far ? b : a));
  return { faces: [near.i], at: near.at, on: near.at, within: 0.06 * span, guess: true };
}

const tidy = (v: Point, digits = 1) => `[${v.map((x) => +x.toFixed(digits) + 0).join(", ")}]`;

/** NAME.test, as text. `cases` are solved cases, one for each of the model's. With `was`, an earlier file, only its loads are brought up to date. */
export function testFile(
  name: string,
  cases: { r: any; label?: string }[],
  { from, target, was }: { from: string; target: number; was?: string },
): { text: string; missing: string[]; guessed: string[] } {
  const { m } = cases[0].r,
    p = m.parts.get(name),
    body: Body = p.body,
    M = body.matrix,
    axes = [0, 1, 2].map((k) => M.slice(k * 4, k * 4 + 3)),
    flip = Math.sign(dot(cross(axes[0], axes[1]), axes[2]));
  // A place says what it's in, if the design doesn't count in mm
  const unit = m.units === "mm" ? "" : " mm",
    turn = (v: Point) => axes.map((a) => dot(a, v)),
    own = (x: Point) => turn(add(x, M.slice(12, 15), -1)),
    missing: string[] = [],
    guessed = new Set<string>(),
    lines: string[] = [];
  const written = cases.map(({ r }) => {
    const count = new Map<string, number>(),
      every = touches(r, name),
      most = Math.max(...every.map((t) => size(t.F))),
      all = every.filter((t) => size(t.F) > 1e-3 * most || size(t.M) > most); // N mm against N: a turn of more than 1 mm times the largest push
    return all.map((t) => {
      const n = (count.get(t.from) ?? 0) + 1,
        other: Body | undefined = m.parts.get(t.from)?.body,
        note = `from ${t.from}${all.filter((o) => o.from === t.from).length > 1 ? `, ${n}` : ""}`;
      count.set(t.from, n);
      const back = (x: Point) =>
        own(
          [0, 1, 2].map((k) => other!.matrix[k] * x[0] + other!.matrix[4 + k] * x[1] + other!.matrix[8 + k] * x[2] + other!.matrix[12 + k]),
        );
      const at = own(t.at),
        s = land(body.mesh, at, t.way && turn(t.way), other && { mesh: other.mesh, own: back }),
        F = turn(t.F);
      if (s.guess) guessed.add(t.from);
      const about = (x: Point) => {
        const T = add(times(turn(t.M), flip), cross(add(at, x, -1), F));
        return `${tidy(F)} N${size(T) > 1 ? `, ${tidy(times(T, 1e-3), 3)} N m` : ""}`;
      };
      return {
        note,
        about,
        at: s.at,
        place: `${[...new Set(s.faces.map((f) => nameOf(body.mesh, f, reach(body.mesh, f, s.on).at)))].join(", ")} at ${tidy(s.at)}${unit}${s.within ? ` within ${+s.within.toFixed(1)} mm` : ""}`,
      };
    });
  });
  if (was) {
    let now = -1;
    const used = new Set<string>(),
      text = was.split("\n").map((line) => {
        const c = /^case\s+"([^"]*)"/.exec(line)?.[1];
        if (c !== undefined) now = cases.findIndex(({ r }) => r.case === c);
        const [, head, note] = /^(\s+load\s.*?:).*"(from [^"]+)"\s*$/.exec(line) ?? [];
        if (!head || now < 0) return line;
        const t = written[now].find((w) => w.note === note),
          [, spot, its] = /\sat\s+\[([^\]]+)\]\s*(in|mm)?/.exec(head) ?? [],
          at = spot?.split(",").map((v) => Number(v) * (its === "in" ? 25.4 : 1));
        if (!t || (/\sat\s/.test(head) && !at)) {
          missing.push(`${note} in "${cases[now].r.case}"`);
          return line;
        }
        used.add(`${now} ${note}`);
        return `${head} ${t.about(at ?? t.at)} "${note}"`;
      });
    written.forEach((w, i) =>
      w.forEach((t) => {
        if (!used.has(`${i} ${t.note}`)) missing.push(`${t.note} in "${cases[i].r.case}"`);
      }),
    );
    return { text: text.join("\n"), missing, guessed: [] };
  }
  lines.push(
    `// From ${from}: every push on ${name}, in the part's own axes. They balance, so nothing holds it. Check that each is on the right face.`,
    `test "${body.title || name}"`,
    `part ${name}`,
    "",
  );
  if (p.keep < 1) lines.push(`allowance ${+p.keep.toFixed(4)} "${p.cuts.join(", ").replaceAll('"', "'")}"`, "");
  cases.forEach(({ r, label }, i) =>
    lines.push(
      `case "${r.case}"${label ? ` // with ${label}` : ""}`,
      ...written[i].map((t) => `  load ${t.place}: ${t.about(t.at)} "${t.note}"`),
      "",
    ),
  );
  lines.push(`check strength >= ${target}`, "");
  return { text: lines.join("\n"), missing, guessed: [...guessed] };
}
