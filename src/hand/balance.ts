// A free body: everything that pushes on it, and the unknowns that must balance them.
import { Fault } from "../language/words.ts";
import { add, cross, dot, size, times, type Point } from "../language/shapes.ts";

/** One push or twist, in N, N m and m. A moment has no F, and may not say where it acts. */
export type Act = { name: string; at?: Point; F: Point; M: Point };
export type Unknown = { name: string; at?: Point; way: Point; kind: "force" | "moment"; line: number };

const about = (a: Pick<Act, "at" | "F" | "M">, p: Point): Point => (a.at ? add(a.M, cross(add(a.at, p, -1), a.F)) : a.M);
/** What a set of pushes comes to, about a point. */
export const total = (acts: Act[], p: Point) =>
  acts.reduce(({ F, M }, a) => ({ F: add(F, a.F), M: add(M, about(a, p)) }), { F: [0, 0, 0], M: [0, 0, 0] });

/** Finds the unknowns from the six equations of a body at rest: how much each one pushes or twists along its way. */
export function balance(acts: Act[], unknowns: Unknown[], line: number): number[] {
  const spots = [...acts, ...unknowns].flatMap((a) => (a.at ? [a.at] : [])),
    p = spots.length
      ? times(
          spots.reduce((s, v) => add(s, v)),
          1 / spots.length,
        )
      : [0, 0, 0],
    far = Math.max(...spots.map((s) => size(add(s, p, -1))), 0) || 1;
  const column = (F: Point, M: Point) => [...F, ...times(M, 1 / far)],
    known = total(acts, p),
    b = column(known.F, known.M).map((v) => -v),
    most = Math.max(...acts.flatMap((a) => [size(a.F), size(a.M) / far]), 1e-30);
  const A = unknowns.map((u) => {
    const push = u.kind === "force" ? { at: u.at, F: u.way, M: [0, 0, 0] } : { at: u.at, F: [0, 0, 0], M: times(u.way, far) };
    return column(push.F, about(push, p));
  });
  // Row reduction. A column with nothing left in it is an unknown that the others could stand in for.
  const rows = b.map((v, r) => [...A.map((c) => c[r]), v]),
    pivots: number[] = [];
  let top = 0;
  for (let c = 0; c < A.length; c++) {
    let best = top;
    for (let r = top; r < 6; r++) if (Math.abs(rows[r][c]) > Math.abs(rows[best][c])) best = r;
    if (top === 6 || Math.abs(rows[best][c]) < 1e-9)
      throw new Fault(
        line,
        `Balance alone can't find ${unknowns[c].name}: ${pivots.length ? `with ${[...new Set(pivots.map((k) => unknowns[k].name))].join(", ")} there are` : "there are"} more ways to hold this body than it needs, so who carries what depends on stiffness. Leave one out as a guess, or solve it with a .fem.`,
      );
    [rows[top], rows[best]] = [rows[best], rows[top]];
    for (let r = 0; r < 6; r++)
      if (r !== top) {
        const k = rows[r][c] / rows[top][c];
        for (let j = c; j <= A.length; j++) rows[r][j] -= k * rows[top][j];
      }
    pivots.push(c);
    top++;
  }
  const left = rows.slice(top).map((r) => Math.abs(r[A.length]));
  if (Math.max(0, ...left) > 1e-6 * most) {
    const values = pivots.map((c, r) => rows[r][A.length] / rows[r][c]),
      rest = b.map((v, r) => v - A.reduce((s, c, k) => s + c[r] * values[k], 0)),
      k = rest.reduce((w, v, r) => (Math.abs(v) > Math.abs(rest[w]) ? r : w), 0);
    throw new Fault(
      line,
      `Nothing here holds this body against ${k < 3 ? `sliding along ${"xyz"[k]}` : `turning about ${"xyz"[k - 3]}`}: ${Math.abs(rest[k] * (k < 3 ? 1 : far)).toPrecision(3)} ${k < 3 ? "N" : "N m"} is left over. Add the push or the unknown that does.`,
    );
  }
  return pivots.map((c, r) => (rows[r][A.length] / rows[r][c]) * (unknowns[c].kind === "force" ? 1 : far));
}

/** What a body carries inside at a cut, from everything on one side of it. Both faces of the cut count, as a push there makes a step. */
export function cut(acts: Act[], at: Point, along: Point, line: number) {
  const here = dot(at, along),
    near = 1e-9 + 1e-7 * Math.max(...acts.map((a) => (a.at ? Math.abs(dot(a.at, along) - here) : 0)));
  const lost = acts.find((a) => !a.at);
  if (lost)
    throw new Fault(line, `Say where ${lost.name} acts, so that I know which side of the cut it's on: moment ${lost.name} = ... at ...`);
  const sides = [-near, near].map((by) => {
    const { F, M } = total(
      acts.filter((a) => dot(a.at!, along) < here + by),
      at,
    );
    const pull = -dot(F, along),
      twist = dot(M, along);
    return { pull, shear: size(add(F, along, pull)), twist: Math.abs(twist), bend: size(add(M, along, -twist)) };
  });
  const most = (k: "pull" | "shear" | "twist" | "bend") => sides.map((s) => s[k]).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  return { pull: most("pull"), shear: most("shear"), twist: most("twist"), bend: most("bend") };
}
