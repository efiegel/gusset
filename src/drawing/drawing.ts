// Makes engineering drawings from the model, as one PDF: the assembly with its parts list, then a sheet for each part.
// Use: gusset drawing FOLDER out.pdf [--only file_name,file_name | --together rail,shoes,stiffeners [--title "Main beam"]]
import { matches } from "../language/names.ts";
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { Done, quit } from "../commands/done.ts";
import { partsOf } from "../assembly/parts.ts";
import { build, openDesign, stamp, today, whole, type Body } from "../design.ts";
import { pick } from "../geometry/pick.ts";
import type { EdgeFacts, FaceFacts, Mesh, SolidFacts } from "../geometry/solid.ts";
import { sawn, stock, type Stock } from "../geometry/stock.ts";
import { arc, type Flat } from "../geometry/flat.ts";
import { parse } from "../language/parse.ts";
import type { Part } from "../language/part.ts";
import type { Point } from "../language/shapes.ts";
import { within } from "../language/words.ts";

/** A place on a sheet, from its lower left corner, in points of 1/72 inch. */
type Spot = [x: number, y: number];
/** A box on a sheet, from its own lower left corner. */
type Room = [x: number, y: number, wide: number, high: number];
/** The three views with sizes on them. */
type Name = "front" | "right" | "top";
type Side = "below" | "left" | "above" | "beside";
/** Which ways are right, up and toward the reader. */
type Axes = [Point, Point, Point];
/** How far a view reaches: [right, up]. */
type Reach = { lo: Point; hi: Point };
/** A line of a view. `k` is the solid that it's on. An `outline` is where a round face turns away, and it isn't dashed if it's `quiet`. */
type Line = { k: number; points: Point[]; outline?: boolean; quiet?: boolean; edge?: EdgeFacts; smooth?: boolean };
type View = Reach & {
  lines: Line[];
  /** What's nearest to the reader at a place: how near, and which solid, or -1. */
  nearest: (x: number, y: number) => { z: number; k: number; seam: boolean };
  rimmed: (a: Point, b: Point, at: Point) => boolean;
  hidden: (at: Point, more?: number) => boolean;
};
/** Where a place in a view lands on the sheet. */
type Put = (p: Point) => Spot;
/** A distance to give along the edge of a view. Those of the highest rank get the room there is. */
type Mark = { v: number; rank: number };
/** A flat face with a note. Without a face, it's only in the list. */
type Flag = { flag: string; face?: number; says: string };

/** `outer` is whether a round face is the outside of something, and `halfAngle` how wide a cone opens, in degrees. */
type Face = FaceFacts & { outer?: boolean; halfAngle?: number };
type Round = Face & { axis: Point; radius: number; outer: boolean; halfAngle: number };
type Circle = EdgeFacts & { radius: number };
type Drawn = Mesh & { faces: Face[] };
/** Several parts' meshes as one. */
type Joined = Omit<Drawn, "box" | "normals">;
// What geometry/solid.ts gives every face and edge of these kinds
const isRound = (f: Face, kind: "cylinder" | "cone"): f is Round => f.kind === kind;
const isCircle = (e: EdgeFacts): e is Circle => e.kind === "circle";

/** Copies of one part, which share a sheet. `body` is the one that's drawn, and `item` its number in the parts list, unless it's bought. */
type Group = { bodies: Body[]; file: string; body: Body; mesh: Drawn; title: string; label?: string; item?: number };
/** One that's made here. `plain` is how many aren't mirrored. */
type Made = Group & { item: number; plain: number; rows?: undefined; extra?: undefined };
/** Parts that are welded or glued into one piece. `rows` are what its sheet says of it. */
type Together = { bodies: Body[]; body: Body; mesh: Joined; title: string; plain: number; rows: string[]; extra: string[] };
/** A body where it stands. What's bought has no item. */
type Standing = { body: Body; matrix: number[]; mesh: Drawn; item?: number };
type Seen = { mesh: Joined; matrix?: number[]; solid?: SolidFacts };
type Bent = Extract<Stock, { bends: unknown[] }>;

export default async function run(input: string[]): Promise<number> {
  const args = [...input],
    pull = (k: string) => {
      const i = args.indexOf(k);
      return i >= 0 ? args.splice(i, 2)[1] : null;
    },
    only = pull("--only")?.split(","),
    together = pull("--together")?.split(","),
    titled = pull("--title");
  const [folder, out = "drawing.pdf"] = args;
  if (!folder) quit('Use: gusset drawing FOLDER out.pdf [--only file_name,file_name | --together part,part [--title "Main beam"]]');
  const design = openDesign(folder),
    built = await build(design),
    bodies = built.bodies.filter((b) => b.part.about.stands === undefined),
    inches = design.inches,
    name = design.title;
  for (const p of built.problems) console.log(`WARNING ${p}`);

  // Copies of one part share a sheet, and so does its mirror image.
  const groups = new Map<string, Group>();
  for (const b of bodies) {
    const key = b.file + b.key,
      g = groups.get(key) ?? { bodies: [], file: b.file, body: b, mesh: drawn(b), title: b.title };
    g.bodies.push(b);
    groups.set(key, g);
  }
  // Hardware and other bought parts are ordered, not made: they're in the parts list, with no number or sheet.
  const every = [...groups.values()],
    isBought = (g: Group) => g.bodies[0].part.about.bought !== undefined,
    parts = every
      .filter((g) => !isBought(g))
      .map((g, i): Made => Object.assign(g, { item: i + 1, plain: g.bodies.filter((b) => !b.mirrored).length })),
    bought = every.filter(isBought);
  if (!parts.length) {
    console.log("ERROR There's nothing to draw.");
    throw new Done(2);
  }
  for (const g of parts) {
    g.body = g.bodies.find((b) => !b.mirrored) ?? g.bodies[0];
    g.title = g.body.title;
    g.mesh = drawn(g.body);
  }
  // Sizes can make two different parts from one file.
  for (const g of parts) {
    const same = parts.filter((o) => o.title === g.title);
    if (same.length > 1) g.label = `${g.title}: ${g.body.name.replace(/\[\d+\]$/, "").replaceAll("_", " ")}`;
  }
  for (const g of parts) g.title = g.label ?? g.title;
  /** A weldment's piece that's only sawn off square is all in the weldment's own list, unless someone asks for its sheet. */
  const listed = (g: Made) => g.file.endsWith(".weld") && !g.body.part.notes.length && sawn(g.body.part, g.body.solid);

  // ---- Lengths as text ----
  function size(mm: number) {
    if (!inches) return String(+mm.toFixed(2));
    const v = mm / 25.4,
      n = Math.round(Math.abs(v) * 64),
      s = v < -1e-6 ? "-" : "";
    // A fraction only if it's the very size: 2.502 is a running fit, and 2-1/2 isn't
    if (Math.abs(Math.abs(v) - n / 64) > 0.0004) return String(+v.toFixed(3));
    let whole = Math.floor(n / 64),
      top = n % 64,
      low = 64;
    while (top && top % 2 === 0) {
      top /= 2;
      low /= 2;
    }
    return s + (top ? `${whole ? whole + "-" : ""}${top}/${low}` : whole);
  }

  // ---- Pages ----
  const DATE = today(),
    /** The revisions that a file lists, the latest last. */ revisions = (file: string) =>
      within(file, () => parse(design.files[file])).revisions;
  const PW = 1224,
    PH = 792,
    /** What's drawn on each, and how to number it once they're all there. */ pages: { ink: string[]; number: (ink: string[]) => void }[] =
      [];
  let ink: string[];
  const num = (v: number) => +v.toFixed(2);
  const wide = (s: string, z: number) =>
    [...s].reduce((w, c) => w + (/[ ./,:;'il|!()-]/.test(c) ? 0.3 : /[A-Zmw×Ø]/.test(c) ? 0.7 : 0.55), 0) * z;
  const pen = (w: number, gray = 0, dash = "") => ink.push(`${w} w ${gray} G [${dash}] 0 d`);
  const path = (p: Point[], close?: boolean) =>
    ink.push(p.map(([x, y], i) => `${num(x)} ${num(y)} ${i ? "l" : "m"}`).join(" ") + (close ? " s" : " S"));
  const box = (x: number, y: number, w: number, h: number, gray?: number) =>
    ink.push(
      gray === undefined ? `${num(x)} ${num(y)} ${num(w)} ${num(h)} re S` : `${gray} g ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f 0 g`,
    );
  function text(s: string, x: number, y: number, z = 8, { align = 0, turn = false, bold = false } = {}) {
    const w = wide(s, z) * align,
      safe = String(s)
        .replace(/[–—]/g, "-")
        .replace(/[“”″]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/[^\x20-\xff]/g, "?")
        .replace(/[\\()]/g, "\\$&");
    ink.push(
      `BT /F${bold ? 2 : 1} ${z} Tf ${turn ? `0 1 -1 0 ${num(x)} ${num(y - w)}` : `1 0 0 1 ${num(x - w)} ${num(y)}`} Tm (${safe}) Tj ET`,
    );
  }
  function circle(x: number, y: number, r: number, fill?: boolean) {
    const k = r * 0.5523,
      c = `${num(x + r)} ${num(y)} m ${num(x + r)} ${num(y + k)} ${num(x + k)} ${num(y + r)} ${num(x)} ${num(y + r)} c ${num(x - k)} ${num(y + r)} ${num(x - r)} ${num(y + k)} ${num(x - r)} ${num(y)} c ${num(x - r)} ${num(y - k)} ${num(x - k)} ${num(y - r)} ${num(x)} ${num(y - r)} c ${num(x + k)} ${num(y - r)} ${num(x + r)} ${num(y - k)} ${num(x + r)} ${num(y)} c`;
    ink.push(fill ? `1 g ${c} b 0 g` : `${c} S`);
  }
  function wrap(s: string, z: number, max: number) {
    const lines = [""];
    for (const w of s.split(" ")) {
      if (wide(`${lines.at(-1)} ${w}`, z) > max && lines.at(-1)) lines.push(w);
      else lines[lines.length - 1] = `${lines.at(-1)} ${w}`.trim();
    }
    return lines;
  }
  function page({ title, rows, scale, file }: { title: string; rows: string[]; scale: string; file: string }) {
    ink = [];
    pen(1.2);
    box(24, 24, PW - 48, PH - 48);
    const x = 904,
      y = 24,
      w = 296;
    pen(0.8);
    path([
      [x, PH - 24],
      [x, 24],
    ]);
    path([
      [x, y + 118],
      [x + w, y + 118],
    ]);
    path([
      [x, y + 74],
      [x + w, y + 74],
    ]);
    path([
      [x, y + 18],
      [x + w, y + 18],
    ]);
    text(name, x + 8, y + 104, 8);
    const rev = revisions(file).at(-1);
    if (rev) text(`Rev ${rev.name}`, x + w - 8, y + 103, 10, { align: 1, bold: true });
    let z = 15;
    while (wide(title, z) > w - 20) z -= 0.5;
    text(title, x + 8, y + 83, z, { bold: true });
    [...rows, `File: ${file}   ${DATE}   Design ${stamp(design)}`].forEach((r, i) => text(r, x + 8, y + 62 - i * 12, 8));
    text(`Scale ${scale}`, x + 8, y + 6, 8, { bold: true });
    text(inches ? "Inches" : "Millimeters", x + 90, y + 6);
    text("Third angle", x + 150, y + 6);
    pages.push({
      ink,
      number: (n) => text(`Sheet ${pages.findIndex((p) => p.ink === n) + 1} of ${pages.length}`, x + w - 8, y + 6, 8, { align: 1 }),
    });
  }
  const SCALES = inches
    ? [8, 4, 2, 1, 3 / 4, 1 / 2, 3 / 8, 1 / 4, 3 / 16, 1 / 8, 3 / 32, 1 / 16, 1 / 32, 1 / 64]
    : [10, 5, 2, 1, 1 / 2, 1 / 4, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100];
  const scaleText = (s: number) => {
    if (s >= 1) return `${s}:1`;
    for (const n of [1, 3]) if (Number.isInteger(+(n / s).toFixed(6))) return `${n}:${+(n / s).toFixed(6)}`;
    return `1:${+(1 / s).toFixed(1)}`;
  };
  const PT = 72 / 25.4,
    fit = (w: number, h: number, W: number, H: number) =>
      SCALES.filter((s) => w * s * PT <= W && h * s * PT <= H)[0] ?? Math.min(W / w, H / h) / PT;

  // ---- Views: u is right, v is up and w is toward the reader ----
  const r2 = Math.SQRT1_2,
    up = Math.asin(1 / Math.sqrt(3)),
    c = Math.cos(up),
    s = Math.sin(up);
  const VIEWS: Record<Name | "iso", Axes> = {
    front: [
      [1, 0, 0],
      [0, 0, 1],
      [0, -1, 0],
    ],
    right: [
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ],
    top: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    iso: [
      [r2, r2, 0],
      [-r2 * s, r2 * s, c],
      [r2 * c, -r2 * c, s],
    ],
  };
  const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross = (a: Point, b: Point) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const move = <P extends Point | Float32Array>(M: number[] | undefined, p: P): Point | P =>
    M ? [0, 1, 2].map((r) => M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r]) : p;

  // Projects meshes to one view: [{ mesh, matrix, item }]. Says which points are hidden, and lists the lines to draw.
  function project(solids: Seen[], [U, V, W]: Axes): View {
    const T: [a: Point, b: Point, c: Point, area: number, k: number][] = [],
      lines: Line[] = [],
      lo = [1e9, 1e9],
      hi = [-1e9, -1e9];
    solids.forEach(({ mesh: m, matrix }, k) => {
      const P: Point[] = [],
        toward = matrix && dot(matrix.slice(0, 3), cross(matrix.slice(4, 7), matrix.slice(8, 11))) < 0 ? -1 : 1; // turned over, its triangles run backward
      for (let i = 0; i < m.positions.length; i += 3) {
        const p = move(matrix, m.positions.subarray(i, i + 3)),
          q = [dot(p, U), dot(p, V), dot(p, W)];
        P.push(q);
        for (const a of [0, 1]) {
          lo[a] = Math.min(lo[a], q[a]);
          hi[a] = Math.max(hi[a], q[a]);
        }
      }
      for (const f of m.faces) {
        const seen = new Map<string, number>(),
          curved = f.kind !== "plane";
        for (let i = f.first * 3; i < (f.first + f.count) * 3; i += 3) {
          // counted in triangles
          const n = [m.indices[i], m.indices[i + 1], m.indices[i + 2]],
            [a, b, d] = n.map((j) => P[j]);
          const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
          if (area * toward > 1e-7) T.push([a, b, d, area, k]); // what faces away is always behind something
          if (curved)
            for (const [p, q] of [
              [n[0], n[1]],
              [n[1], n[2]],
              [n[2], n[0]],
            ]) {
              const key = p < q ? `${p},${q}` : `${q},${p}`,
                before = seen.get(key);
              if (before === undefined) seen.set(key, area);
              else if (before > 1e-7 !== area > 1e-7)
                lines.push({ k, points: [P[p], P[q]], outline: true, quiet: !["cylinder", "cone"].includes(f.kind) });
            }
        }
      }
      for (const e of m.edges) {
        const points: Point[] = [];
        for (let i = 0; i < e.points.length; i += 3) {
          const p = move(matrix, e.points.subarray(i, i + 3));
          points.push([dot(p, U), dot(p, V), dot(p, W)]);
        }
        lines.push({ k, points, edge: e, smooth: e.bend === "smooth" });
      }
    });
    const G = Math.max(160, Math.min(500, Math.sqrt(T.length))),
      step = (Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-3) / G) * 1.0001,
      cells = new Map<number, number[]>(),
      cell = (v: number, a: number) => Math.floor((v - lo[a]) / step);
    T.forEach(([a, b, d], i) => {
      for (let x = cell(Math.min(a[0], b[0], d[0]), 0); x <= cell(Math.max(a[0], b[0], d[0]), 0); x++)
        for (let y = cell(Math.min(a[1], b[1], d[1]), 1); y <= cell(Math.max(a[1], b[1], d[1]), 1); y++) {
          const n = x * 1000 + y;
          cells.has(n) ? cells.get(n)!.push(i) : cells.set(n, [i]);
        }
    });
    const nearest = (x: number, y: number) => {
      let best = -1e9,
        k = -1,
        seam = false;
      for (const i of cells.get(cell(x, 0) * 1000 + cell(y, 1)) ?? []) {
        const [a, b, d, area, o] = T[i];
        if (a[2] <= best && b[2] <= best && d[2] <= best) continue;
        const v = ((x - a[0]) * (d[1] - a[1]) - (y - a[1]) * (d[0] - a[0])) / area,
          w = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
        if (v < 1e-6 || w < 1e-6 || v + w > 1 - 1e-6) {
          seam ||= v > -1e-6 && w > -1e-6 && v + w < 1 + 1e-6;
          continue;
        }
        const z = a[2] + v * (b[2] - a[2]) + w * (d[2] - a[2]);
        if (z > best) {
          best = z;
          k = o;
        }
      }
      return { z: best, k, seam };
    };
    const slack = Math.max(hi[0] - lo[0], hi[1] - lo[1]) * 4e-4 + 0.02;
    const rimmed = (a: Point, b: Point, [x, y, z]: Point) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 1e-6) return false;
      const u = (-(b[1] - a[1]) / l) * slack,
        v = ((b[0] - a[0]) / l) * slack;
      return [1, -1].some((q) => nearest(x + u * q, y + v * q).z < z - slack * 12);
    };
    // Right on the seam between two triangles, neither counts. Then it's hidden if it is on both sides of there
    const [dx, dy] = [slack * 0.031, slack * 0.047],
      over = (x: number, y: number) => {
        const { z, seam } = nearest(x, y);
        return seam ? Math.max(z, Math.min(nearest(x + dx, y + dy).z, nearest(x - dx, y - dy).z)) : z;
      };
    return { lines, lo, hi, nearest, rimmed, hidden: ([x, y, z]: Point, more = 1) => over(x, y) > z + slack * more };
  }

  // Draws a view with its lower left corner at x, y. Returns where a model point lands.
  function draw(view: View, x: number, y: number, scale: number, { dashed = true } = {}) {
    const k = scale * PT,
      put: Put = ([u, v]) => [x + (u - view.lo[0]) * k, y + (v - view.lo[1]) * k],
      shown: Spot[][] = [],
      behind: Spot[][] = [],
      soft: Spot[][] = [];
    for (const l of view.lines) {
      let run: Spot[] = [],
        was: boolean | "rim" | null = null;
      const end = () => {
        if (run.length > 1 && !(was === true && (l.smooth || l.quiet)))
          (was === true ? behind : l.smooth && was !== "rim" ? soft : shown).push(run);
      };
      for (let i = 0; i + 1 < l.points.length; i++) {
        const a = l.points[i],
          b = l.points[i + 1],
          n = Math.max(1, Math.min(400, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) * k) / 1.5)));
        for (let j = 0; j < n; j++) {
          const mix = (t: number) => [0, 1, 2].map((q) => a[q] + (b[q] - a[q]) * t),
            here = mix((j + 0.5) / n);
          let h: boolean | "rim" = view.hidden(here, l.outline ? 8 : l.smooth ? 3 : 1);
          if (!h && l.smooth && view.rimmed(a, b, here)) h = "rim";
          if (h !== was) {
            end();
            run = [put(mix(j / n))];
            was = h;
          }
          if (j === n - 1 || run.length < 2) run.push(put(mix((j + 1) / n)));
          else run[run.length - 1] = put(mix((j + 1) / n));
          if (j === 0 && n > 1) run.push(run.at(-1)!);
        }
      }
      end();
    }
    if (dashed) {
      pen(0.45, 0.35, "3 2");
      behind.forEach((p) => path(p));
    }
    pen(0.3, 0.55);
    soft.forEach((p) => path(p));
    ink.push("1 J 1 j");
    pen(0.95);
    shown.forEach((p) => path(p));
    ink.push("0 J");
    return put;
  }

  // Moves labels apart, as little as it can.
  function spread(at: number[], gap: number) {
    const p = [...at];
    for (let n = 0; n < 300; n++) {
      let moved = false;
      for (let i = 1; i < p.length; i++) {
        const d = gap - (p[i] - p[i - 1]);
        if (d > 0.01) {
          p[i] += d / 2;
          p[i - 1] -= d / 2;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return p;
  }

  // Distances from the view's lower left corner. side: "below", "left", "above" or "beside".
  function ordinates(values: Mark[], side: Side, view: Reach, put: Put) {
    const flat = side === "below" || side === "above",
      a = flat ? 0 : 1;
    if (!values.length) return;
    const [x0, y0] = put(view.lo),
      [x1, y1] = put(view.hi),
      room = (flat ? x1 - x0 : y1 - y0) + 40,
      most = Math.max(2, Math.floor(room / 10));
    const kept: Mark[] = [];
    for (const v of [...values].sort((p, q) => q.rank - p.rank)) {
      if (kept.length >= most) break;
      if (!kept.some((o) => Math.abs(o.v - v.v) < 0.25 || size(o.v - view.lo[a]) === size(v.v - view.lo[a]))) kept.push(v);
    }
    kept.sort((p, q) => p.v - q.v);
    const real = kept.map(({ v }) => put(flat ? [v, 0] : [0, v])[a]),
      label = spread(real, 9.5),
      out = side === "below" || side === "left" ? -1 : 1,
      base = { below: y0, above: y1, left: x0, beside: x1 }[side];
    pen(0.35, 0.3);
    kept.forEach(({ v }, i) => {
      const line = [
        [real[i], base + out * 4],
        [real[i], base + out * 12],
        [label[i], base + out * 22],
        [label[i], base + out * 27],
      ];
      path(flat ? line : line.map(([p, q]) => [q, p]));
      const t = size(v - view.lo[a]);
      if (flat) text(t, label[i] + 2.8, base + out * 30, 8, { turn: true, align: out < 0 ? 1 : 0 });
      else text(t, base + out * 30, label[i] - 2.8, 8, { align: out < 0 ? 1 : 0 });
    });
  }

  const weight = (g: number) =>
    inches
      ? g > 453
        ? `${(g / 453.592).toFixed(1)} lb`
        : `${(g / 28.35).toFixed(2)} oz`
      : g > 1000
        ? `${(g / 1000).toFixed(2)} kg`
        : `${g.toFixed(1)} g`;
  const solids = every.flatMap((g) => g.bodies.map((b): Standing => ({ body: b, matrix: b.matrix, item: g.item, mesh: drawn(b) })));
  const wanted = (g: { file: string }) => !only || only.includes(g.file.replace(/\.\w+$/, ""));
  if (only) {
    const no = only.filter((n) => !parts.some((g) => g.file.replace(/\.\w+$/, "") === n));
    if (no.length) {
      console.log(
        `ERROR There's no part file called ${no.join(" or ")}. Files: ${[...new Set(parts.map((g) => g.file.replace(/\.\w+$/, "")))].join(", ")}`,
      );
      throw new Done(2);
    }
  }

  // The three views, set out so that top is over front and right is beside it.
  function sheet(list: Seen[], title: string, rows: string[], part: boolean, file: string) {
    const V = {
        front: project(list, VIEWS.front),
        right: project(list, VIEWS.right),
        top: project(list, VIEWS.top),
        iso: project(list, VIEWS.iso),
      },
      span = (v: Reach, a: number) => v.hi[a] - v.lo[a];
    // A mesh stops a hair short of a curve's edge, so the ends come from the exact solid, if there's just one
    const { solid } = list[0];
    if (solid)
      for (const [n, axes] of [
        ["front", [0, 2]],
        ["right", [1, 2]],
        ["top", [0, 1]],
      ] as const) {
        V[n].lo = axes.map((k) => solid.low[k]);
        V[n].hi = axes.map((k) => solid.high[k]);
      }
    const w = span(V.front, 0),
      h = span(V.front, 1),
      d = span(V.right, 0),
      scale = fit(w + d, h + d, 690, 540),
      k = scale * PT;
    page({ title, rows, scale: scaleText(scale), file });
    const gapX = (w + d) * k > 640 ? 80 : 104,
      gapY = 92,
      wide3 = (w + d) * k + gapX,
      tall = (h + d) * k + gapY,
      x = 24 + 64 + Math.max(0, (880 - 100 - wide3) / 2),
      y = 24 + 58 + Math.max(0, (744 - 100 - tall) / 2);
    const where: Record<Name, Spot> = { front: [x, y], right: [x + w * k + gapX, y], top: [x, y + h * k + gapY] },
      view = (n: Name) => draw(V[n], ...where[n], scale, { dashed: part }),
      put = { front: view("front"), right: view("right"), top: view("top") };
    const isoScale = fit(span(V.iso, 0), span(V.iso, 1), 250, 215);
    draw(V.iso, 904 + (296 - span(V.iso, 0) * isoScale * PT) / 2, 540 + (215 - span(V.iso, 1) * isoScale * PT) / 2, isoScale, {
      dashed: false,
    });
    return { V, put };
  }

  /** A bent sheet's flat piece: what to cut, and where to bend it. */
  function flatSheet(g: Made, flat: Flat) {
    const scale = fit(flat.wide, flat.high, 700, 560),
      k = scale * PT,
      x = 24 + (880 - flat.wide * k) / 2 + 20,
      y = 24 + (744 - flat.high * k) / 2 + 20,
      put: Put = ([a, b]) => [x + a * k, y + b * k],
      view: Reach = { lo: [0, 0], hi: [flat.wide, flat.high] };
    page({
      title: `${g.title}: flat pattern`,
      rows: [
        `Item ${g.item}. ${size(flat.wide)} x ${size(flat.high)}, ${size(flat.thick)} thick`,
        `Material: ${g.body.material ?? "not given"}`,
      ],
      scale: scaleText(scale),
      file: g.file,
    });
    pen(0.9);
    for (const e of flat.edges)
      if (e.is === "circle") circle(...put(e.center), e.r * k);
      else if (e.is === "line") path([put(e.from), put(e.to)]);
      else if (e.is === "curve") path(e.points.map(put));
      else {
        const a = arc(e.from, e.via, e.to);
        path(
          Array.from({ length: 25 }, (_, i) => a.start + ((a.end - a.start) * i) / 24).map((t) =>
            put([a.center[0] + a.r * Math.cos(t), a.center[1] + a.r * Math.sin(t)]),
          ),
        );
      }
    pen(0.5, 0, "6 3");
    flat.bends.forEach((b, i) => {
      path([put(b.from), put(b.to)]);
      const [p, q] = put(b.from);
      text(`${i + 1}`, p + 4, q + 4, 8, { bold: true });
    });
    pen(0.4);
    const upright = (b: Flat["bends"][number]) => Math.abs(b.from[0] - b.to[0]) < 0.01,
      level = (b: Flat["bends"][number]) => Math.abs(b.from[1] - b.to[1]) < 0.01,
      holes = flat.edges.filter((e) => e.is === "circle"),
      once = (list: number[]) => list.filter((v, i) => list.findIndex((o) => Math.abs(o - v) < 0.05) === i),
      marks = (a: number, bends: Flat["bends"]): Mark[] =>
        once([
          0,
          view.hi[a],
          ...bends.map((b) => b.from[a]),
          ...holes.map((h) => h.center[a]),
          ...flat.edges.flatMap((e) => (e.is === "line" ? [e.from[a], e.to[a]] : [])),
        ]).map((v, i) => ({ v, rank: i < 2 ? 9 : 5 }));
    ordinates(marks(0, flat.bends.filter(upright)), "below", view, put);
    ordinates(marks(1, flat.bends.filter(level)), "left", view, put);
    const sizes = new Map<string, number>();
    for (const h of holes) sizes.set(size(h.r * 2), (sizes.get(size(h.r * 2)) ?? 0) + 1);
    notes([
      ...flat.bends.map((b, i) => `${i + 1}) ${b.up ? "Up" : "Down"} ${+b.turn.toFixed(1)}°, inside radius ${size(b.r)}.`),
      ...(sizes.size ? [`Holes: ${[...sizes].map(([d, n]) => `${n > 1 ? `${n} x ` : ""}Ø${d}`).join(", ")}.`] : []),
      "Bend lines are dashed, at the middle of each bend. Up is toward you.",
      "The flat size allows for bends by DIN 6935. If your brake has its own table, use that.",
    ]);
  }

  function partSheet(g: Made | Together) {
    // A piece of a weldment is made where it goes. If that's at a slant, it's drawn square to itself
    const slant = !g.rows && g.file.endsWith(".weld") ? square(g.body.part) : undefined,
      m = !g.rows && slant ? rolled(g.mesh, slant) : g.mesh,
      mirrored = g.bodies.length - g.plain,
      b = g.body;
    const qty = `Quantity ${g.bodies.length}${mirrored && g.plain ? `: ${g.plain} as drawn, ${mirrored} mirrored` : mirrored ? " (mirrored from this)" : ""}`;
    // A tube says how to cut and bend it. Its own walls then need no notes
    const cut = g.rows ? undefined : stock(b.part, b.solid),
      tube = cut && "d" in cut && (cut.bends.length || cut.ends.some((e) => e)) ? cut : undefined,
      own = b.part.steps.find((s) => s.do === "add")?.name,
      itself = (f: Face) => !!tube && f.from.every((t) => t.of === own);
    const { V, put } = sheet(
      [{ mesh: m, solid: g.rows || slant ? undefined : b.solid }],
      g.title,
      g.rows ?? [
        `Item ${g.item}. ${qty}`,
        `Material: ${b.material ?? "not given"}${tube || cut?.form === "section" ? `, ${saidStock(cut!)}` : ""}`,
        `Weight: about ${weight(b.grams ?? 0)} each`,
      ],
      true,
      g.rows ? design.entry : g.file,
    );
    const full = m.edges.filter((e): e is Circle => isCircle(e) && e.length > 6.2 * e.radius),
      told = new Set<number>(),
      given = noted(g.rows ? [] : b.part.notes, m);
    // A bore whose ends aren't true circles, as through a sloping face, is still round if its wall goes all the way around.
    const goesRound = (f: Round) => {
      const u = Math.abs(f.axis[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1],
        v = [1, 2, 0].map((a, k) => f.axis[a] * u[(k + 2) % 3] - f.axis[(k + 2) % 3] * u[a]),
        w = [1, 2, 0].map((a, k) => f.axis[a] * v[(k + 2) % 3] - f.axis[(k + 2) % 3] * v[a]),
        turns: number[] = [];
      for (const o of m.faces) {
        if (!isRound(o, "cylinder") || Math.abs(o.radius - f.radius) > 1e-3 || Math.abs(dot(o.axis, f.axis)) < 0.9999) continue;
        const off = [0, 1, 2].map((k) => o.origin[k] - f.origin[k]),
          along = dot(off, f.axis);
        if (Math.hypot(...off.map((x, k) => x - along * f.axis[k])) > 1e-2) continue;
        for (let i = o.first * 3; i < (o.first + o.count) * 3; i++) {
          const j = m.indices[i] * 3,
            p = [0, 1, 2].map((k) => m.positions[j + k] - f.origin[k]);
          turns.push(Math.atan2(dot(p, w), dot(p, v)));
        }
      }
      turns.sort((p, q) => p - q);
      return turns.every((t, i) => (i ? t - turns[i - 1] : t + 2 * Math.PI - turns.at(-1)!) < 0.6);
    };
    const bores = m.faces.filter((f): f is Round => isRound(f, "cylinder") && !itself(f) && goesRound(f));
    const center = (e: EdgeFacts): Point => {
      let p = [0, 0, 0],
        n = e.points.length / 3 - 1;
      for (let i = 0; i < n * 3; i++) p[i % 3] += e.points[i] / n;
      return p;
    };
    /** Whether a circle runs round the outside of something turned, and not round a hole. */
    const outside = (e: Circle, p: Point) =>
      m.faces.some((f) => isRound(f, "cylinder") && f.outer && Math.abs(f.radius - e.radius) < 1e-3 && bores.includes(f) && onAxis(f, p));
    const onAxis = (f: Round, p: Point) => {
      const off = p.map((v, k) => v - f.origin[k]),
        along = dot(off, f.axis);
      return Math.hypot(...off.map((v, k) => v - along * f.axis[k])) < 1e-2;
    };
    const cuts = new Set(b.part.steps.flatMap((s) => (s.do === "cut" ? [s.name] : [])));
    const done: Record<"x" | "y" | "z", number[]> = { x: [], y: [], z: [] },
      near = (l: number[], v: number) => l.some((o) => Math.abs(o - v) < 0.25),
      want: Partial<Record<`${Name}${0 | 1}`, Mark[]>> = {};
    const { ends, soft } = roundings(m, full);
    // Corners that show come first, then hidden ones. Each distance is given once.
    for (const showing of [true, false])
      for (const [n, axes] of [
        ["front", ["x", "z"]],
        ["right", ["y", "z"]],
        ["top", ["x", "y"]],
      ] as const) {
        const view = V[n],
          [U, V2, W] = VIEWS[n],
          add = (a: 0 | 1, v: number, rank: number) => {
            const ax = axes[a];
            if (near(done[ax], v)) return;
            (want[`${n}${a}` as const] ??= []).push({ v, rank });
            done[ax].push(v);
          };
        if (showing) for (const a of [0, 1] as const) for (const v of [view.lo[a], view.hi[a]]) add(a, v, 9);
        const found: [at: Point, rank: number][] = [];
        for (const e of full) {
          const p = center(e),
            q = [dot(p, U), dot(p, V2), dot(p, W)],
            i = e.points;
          const flat =
            Math.abs(dot([i[0] - i[6], i[1] - i[7], i[2] - i[8]], W)) + Math.abs(dot([i[0] - p[0], i[1] - p[1], i[2] - p[2]], W)) <
            1e-3 * e.radius + 1e-3;
          if (flat) {
            const rim = [dot(i, U), dot(i, V2), dot(i, W)];
            if (!view.hidden(rim) === showing) found.push([q, 7]);
          }
        }
        // The floor of a pocket or a keyway, which nobody can cut without its depth. A hole's is in its own note.
        for (const f of m.faces) {
          if (!f.normal || !f.from.some((t) => (t.name === "start" || t.name === "end") && cuts.has(t.of))) continue;
          for (const a of [0, 1])
            if (Math.abs(dot(f.normal, [U, V2][a])) > 0.9995)
              found.push([a ? [NaN, dot(f.origin, V2)] : [dot(f.origin, U), NaN], showing ? 6.5 : 0]);
        }
        // A turned part's shoulders, along its axis: a circle that's seen edge on
        if (showing)
          for (const e of full) {
            if (e.bend !== "sharp") continue;
            const p = center(e),
              i = e.points,
              q = Math.floor(i.length / 12) * 3,
              n = [1, 2, 0].map(
                (s, k) => (i[s] - p[s]) * (i[q + ((k + 2) % 3)] - p[(k + 2) % 3]) - (i[(k + 2) % 3] - p[(k + 2) % 3]) * (i[q + s] - p[s]),
              ),
              l = Math.hypot(...n);
            for (const a of [0, 1])
              if (Math.abs(dot(n, [U, V2][a])) > 0.9995 * l && outside(e, p)) found.push([a ? [NaN, dot(p, V2)] : [dot(p, U), NaN], 6]);
          }
        for (const f of bores) if (Math.abs(dot(f.axis, W)) > 0.9995) found.push([[dot(f.origin, U), dot(f.origin, V2)], showing ? 7 : 6]);
        for (const l of view.lines)
          if (l.edge && !l.smooth && l.edge.kind === "line")
            for (const [q, end] of [
              [l.points[0], 0],
              [l.points.at(-1)!, -3],
            ] as const)
              if (!view.hidden(q) === showing) {
                const round = ends.get(spotKey(l.edge.points.slice(end || 0, end ? undefined : 3)));
                const rank = showing ? 5 + Math.min(1, l.edge.length / 1000) : 2;
                if (!round) found.push([q, rank]);
                else if (Math.abs(dot(round.axis, W)) > 0.9995) found.push([[dot(round.at, U), dot(round.at, V2)], rank - 0.5]);
              }
        found.sort((p, q) => q[1] - p[1]);
        for (const [q, rank] of found) for (const a of [0, 1] as const) if (!Number.isNaN(q[a])) add(a, q[a], rank);
      }
    ordinates(want.front0 ?? [], "below", V.front, put.front);
    ordinates(want.front1 ?? [], "left", V.front, put.front);
    ordinates(want.right0 ?? [], "below", V.right, put.right);
    ordinates(want.right1 ?? [], "beside", V.right, put.right);
    ordinates(want.top1 ?? [], "left", V.top, put.top);
    ordinates(want.top0 ?? [], "above", V.top, put.top);

    // Round holes and pins: one note for each size, in the view that looks along it.
    const taken = flags(given.faces, m, V, put),
      hits = ([x, y, w, h]: Room) => taken.some(([a, b2, c2, d]) => x < a + c2 && a < x + w && y < b2 + d && b2 < y + h);
    for (const n of ["front", "right", "top"] as const) {
      const [U, V2, W] = VIEWS[n],
        sets = new Map<string, { r: number; at: Point[] }>();
      m.faces.forEach((f, number) => {
        if (!isRound(f, "cylinder") || Math.abs(dot(f.axis, W)) < 0.9995) return;
        const p = [dot(f.origin, U), dot(f.origin, V2)];
        if (!bores.includes(f)) return;
        let lo = 1e9,
          hi = -1e9;
        for (let i = f.first * 3; i < (f.first + f.count) * 3; i++) {
          const j = m.indices[i] * 3,
            z = dot(m.positions.subarray(j, j + 3), W);
          lo = Math.min(lo, z);
          hi = Math.max(hi, z);
        }
        const sink = m.faces.find(
          (o): o is Round =>
            isRound(o, "cone") &&
            !o.outer &&
            !f.outer &&
            Math.abs(dot(o.axis, W)) > 0.9995 &&
            Math.hypot(dot(o.origin, U) - p[0], dot(o.origin, V2) - p[1]) < 1e-2,
        );
        // A counterbore or a washer seat has a narrower hole in its floor, so look beside that one.
        const within = f.outer
            ? []
            : m.faces
                .filter(
                  (o): o is Round =>
                    isRound(o, "cylinder") &&
                    !o.outer &&
                    o.radius < f.radius - 1e-3 &&
                    Math.abs(dot(o.axis, W)) > 0.9995 &&
                    Math.hypot(dot(o.origin, U) - p[0], dot(o.origin, V2) - p[1]) < 1e-2,
                )
                .map((o) => o.radius),
          off = within.length ? (Math.max(...within) + f.radius) / 2 : 0;
        const probe = V[n].nearest(p[0] + off + 1e-3, p[1] + 1.3e-3).z,
          through = !f.outer && probe < -1e8;
        const deep = (o: Face) => {
          let t = 0;
          for (let i = o.first * 3; i < (o.first + o.count) * 3; i++) {
            const j = m.indices[i] * 3;
            t += dot(m.positions.subarray(j, j + 3), W);
          }
          return t / (o.count * 3);
        };
        const far = !f.outer && !through && probe > hi - 1e-3;
        const its = given.holes.get(number);
        told.add(number);
        const thread = f.outer
            ? undefined
            : b.part.steps.flatMap((s) =>
                s.do === "hole" && s.tap && Math.abs(s.d / 2 - f.radius) < 1e-3 && f.from.some((t) => t.of === s.name) ? [s.tap] : [],
              )[0],
          note = `${thread ? `${thread} thread, drill ` : ""}Ø${size(f.radius * 2)}${f.outer ? ` x ${size(hi - lo)} long` : through ? " through" : ` x ${size(hi - lo)} deep${far ? ", from far side" : ""}`}${sink ? `, ${Math.round(sink.halfAngle * 2)}° countersink${!far && deep(sink) < (lo + hi) / 2 ? " on far side" : ""}` : ""}${its ? `. ${its.join(". ")}` : ""}`;
        const s0 = sets.get(note) ?? { r: f.radius, at: [] };
        if (!s0.at.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < 0.01)) s0.at.push(p);
        sets.set(note, s0);
      });
      const k = put[n]([1, 0])[0] - put[n]([0, 0])[0];
      for (const [note, { r, at: spots }] of sets) {
        pen(0.3, 0.4);
        for (const p of spots) {
          const [x, y] = put[n](p),
            t = r * k + 3;
          path([
            [x - t, y],
            [x + t, y],
          ]);
          path([
            [x, y - t],
            [x, y + t],
          ]);
        }
        const t = `${spots.length > 1 ? `${spots.length} x ` : ""}${note}`,
          w = wide(t, 8) + 4;
        let best;
        // Not over another view, unless there's nowhere else
        const others = (["front", "right", "top"] as const)
          .filter((o) => o !== n)
          .map((o): Room => {
            const [[x0, y0], [x1, y1]] = [V[o].lo, V[o].hi].map((q) => put[o](q));
            return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
          });
        const over = ([x, y, w, h]: Room) => others.some(([a, b2, c2, d]) => x < a + c2 && a < x + w && y < b2 + d && b2 < y + h);
        search: for (const [reach, free] of [
          ...[14, 24, 36, 50].map((v) => [v, true] as const),
          ...[14, 24, 36, 50].map((v) => [v, false] as const),
        ])
          for (const p of spots)
            for (const [dx, dy] of [
              [1, 1],
              [-1, 1],
              [1, -1],
              [-1, -1],
            ]) {
              const [x, y] = put[n](p),
                q = r * k * 0.7071,
                bx = x + dx * (q + reach),
                by = y + dy * (q + reach),
                spot: Room = [dx > 0 ? bx : bx - w, by - 5, w, 11];
              if (!hits(spot) && !(free && over(spot)) && spot[0] > 28 && spot[0] + w < 900) {
                best = { x, y, dx, dy, q, bx, by, spot };
                break search;
              }
            }
        if (!best) continue;
        taken.push(best.spot);
        const { x, y, dx, dy, q, bx, by, spot } = best;
        pen(0.45, 0);
        path([
          [x + dx * q, y + dy * q],
          [bx, by],
        ]);
        box(...spot, 1);
        text(t, spot[0] + 2, by - 2.5, 8);
      }
    }
    const rounds = [
      ...new Set(
        [
          ...m.faces.filter((f) => f.kind === "torus" && !itself(f)).map((f) => f.minorRadius!),
          ...m.faces.filter((f): f is Round => isRound(f, "cylinder") && !bores.includes(f) && !itself(f)).map((f) => f.radius),
        ].map(size),
      ),
    ].slice(0, 8);
    // Round, but square to none of the views, so they have no note of their own.
    const leaning = [
      ...new Set(
        bores
          .filter((f) => (["front", "right", "top"] as const).every((n) => Math.abs(dot(f.axis, VIEWS[n][2])) < 0.9995))
          .map((f) => {
            const its = given.holes.get(m.faces.indexOf(f));
            told.add(m.faces.indexOf(f));
            return `${f.outer ? "outside" : "inside"} Ø${size(f.radius * 2)}${its ? ` (${its.join(". ")})` : ""}`;
          }),
      ),
    ];
    // A note on a round face that has no size of its own here, such as a bent bar's, mustn't get lost
    const untold = [...given.holes]
      .filter(([f]) => !told.has(f))
      .flatMap(([, its]) => its.filter((t) => !given.faces.some((o) => o.says === t)));
    const curvy = m.faces.some((f) => !["plane", "cylinder", "cone", "torus"].includes(f.kind));
    if (tube) ends2(b.part, put, slant);
    notes([
      ...(g.extra ?? revisions(g.file).map((r) => `Rev ${r.name}${r.why ? `: ${r.why}` : ""}`)),
      ...(tube ? bending(tube) : []),
      "Distances run from the lower left corner of each view.",
      ...(soft ? ["At a rounded corner, they're to where its two sides would meet."] : []),
      "Dashed lines are hidden. Pale lines are where a curve starts.",
      ...(leaning.length ? [`Round, at an angle to these views: ${leaning.join(", ")}.`] : []),
      ...(rounds.length ? [`Radii on this part: ${rounds.join(", ")}.`] : []),
      ...(curvy ? ["Some curves here aren't fully dimensioned. Use the STEP file or a full-size template for them."] : []),
      ...given.faces.filter((f) => f.says).map((f) => `${f.flag}: ${f.says}.`),
      ...new Set(untold.map((t) => `${t}.`)),
      b.part.notes.length
        ? "Fits and tolerances are given only where they're shown. Set the rest to suit the job."
        : "No tolerances are given. Add what the job needs.",
    ]);
  }
  const saidStock = (s: Stock) =>
    "d" in s
      ? `${s.form} Ø${size(s.d)}${s.wall ? ` x ${size(s.wall)}` : ""}, ${size(s.long)} long`
      : s.form === "section"
        ? `${s.name}, ${size(s.long)} long`
        : s.form === "box"
          ? `tube ${size(s.wide)} x ${size(s.high)} x ${size(s.wall)}, ${size(s.long)} long`
          : `${s.form} ${size(s.thick)} x ${size(s.wide)} x ${size(s.long)}`;
  /** How to bend and cope a tube, as notes. */
  const bending = ({ bends, ends }: Bent) => [
    ...(bends.length
      ? [
          `Bends, to where each one starts, along the tube from the tip of end A: ${bends
            .map(
              (o, i) =>
                `${i + 1}) ${size(o.at)}, ${+o.turn.toFixed(1)}°${Math.abs(o.spin) > 0.05 ? `, rolled ${+o.spin.toFixed(1)}° first` : ""}`,
            )
            .join(". ")}. Radius ${size(bends[0].radius)}, to the tube's middle. Allow for springback.`,
        ]
      : []),
    ...ends.flatMap((e, i) =>
      e ? [`End ${"AB"[i]} is coped to fit Ø${size(e.d)} at ${+e.angle.toFixed(1)}° (${e.to.replaceAll("_", " ")}).`] : [],
    ),
  ];
  /** Letters at a tube's two ends, in the view that shows most of it. */
  function ends2({ steps }: Part, put: Record<Name, Put>, axes?: Axes) {
    const [path] = steps.flatMap((s) => (s.do === "add" && s.solid.is === "tube" && Array.isArray(s.solid.path) ? [s.solid.path] : [])),
      line = axes ? path.map((p) => axes.map((a) => dot(a, p))) : path,
      [a, b] = [line[0], line.at(-1)!],
      far = (n: Name) => {
        const q = line.map((p) => [dot(p, VIEWS[n][0]), dot(p, VIEWS[n][1])]);
        return q.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - q[i][0], p[1] - q[i][1]), 0);
      },
      n = (["front", "right", "top"] as const).reduce((x, y) => (far(y) > far(x) + 1 ? y : x));
    for (const [name, p, next] of [
      ["A", a, line[1]],
      ["B", b, line.at(-2)!],
    ] as const) {
      const [x, y] = put[n]([dot(p, VIEWS[n][0]), dot(p, VIEWS[n][1])]),
        [u, v] = put[n]([dot(next, VIEWS[n][0]), dot(next, VIEWS[n][1])]),
        l = Math.hypot(x - u, y - v) || 1;
      text(name, x + (14 * (x - u)) / l, y + (14 * (y - v)) / l - 3.5, 10, { align: 0.5, bold: true });
    }
  }
  /** Marks flat faces with a letter or number in a box, on a line that carries on from the face, on a side with no sizes. Gives the boxes' places. */
  function flags(list: Flag[], m: Joined, V: Record<Name, View>, put: Record<Name, Put>) {
    const used: Record<string, number> = {},
      boxes: Room[] = [];
    for (const { flag, face } of list) {
      if (face === undefined) continue;
      const { normal, origin: point } = m.faces[face];
      if (!normal) continue;
      const n = Math.abs(normal[2]) > 0.9995 || Math.abs(normal[0]) > 0.9995 ? "front" : Math.abs(normal[1]) > 0.9995 ? "right" : null;
      if (!n) continue;
      const [U, V2] = VIEWS[n],
        level = n === "front" && Math.abs(normal[2]) > 0.9995,
        [x, y] = put[n]([dot(point, U), dot(point, V2)]),
        [right, top] = put[n](V[n].hi),
        key = `${n}${level}${Math.round(level ? y : x)}`,
        along = (used[key] ??= 0) * 15;
      used[key]++;
      const [px, py] = level ? [right + 14 + along, y - 6] : [x - 6, top + 14 + along];
      pen(0.45, 0);
      const from = along ? 3 : 11; // from the box before it, or from the part
      path(
        level
          ? [
              [px - from, y],
              [px, y],
            ]
          : [
              [x, py - from],
              [x, py],
            ],
      );
      box(px, py, 12, 12);
      text(flag, px + 6, py + 3.2, 8, { align: 0.5 });
      boxes.push([px - 3, py - 3, 18, 18]);
    }
    return boxes;
  }
  function notes(list: string[], y = 500) {
    text("Notes", 912, y, 9, { bold: true });
    y -= 14;
    for (const n of list) {
      for (const l of wrap(n, 8, 278)) {
        text(l, 912, y);
        y -= 11;
      }
      y -= 4;
    }
    return y;
  }

  /** Numbers around a view, each with a line to the middle of the largest patch of its part that shows. Gives the numbers of those that don't. */
  function point(view: View, put: Put, list: Standing[], groups: Made[], [x, w]: [x: number, wide: number]) {
    const [wide, tall] = [0, 1].map((a) => view.hi[a] - view.lo[a]);
    const seen = new Map<number, Spot[]>(),
      N = 130;
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const p: Spot = [view.lo[0] + ((i + 0.5) / N) * wide, view.lo[1] + ((j + 0.5) / N) * tall],
          n = view.nearest(...p).k;
        if (n >= 0) {
          const t = seen.get(n) ?? [];
          t.push(p);
          seen.set(n, t);
        }
      }
    const marks: { g: Made; p: Spot }[] = [],
      unseen: number[] = [];
    for (const g of groups) {
      const best = list
        .map((o, i) => [o, seen.get(i) ?? []] as const)
        .filter(([o]) => o.item === g.item)
        .sort((a, b) => b[1].length - a[1].length)[0][1];
      if (!best.length) {
        unseen.push(g.item);
        continue;
      }
      const mid = [0, 1].map((a) => best.reduce((t, p) => t + p[a], 0) / best.length);
      marks.push({
        g,
        p: put(best.reduce((a, b) => (Math.hypot(b[0] - mid[0], b[1] - mid[1]) < Math.hypot(a[0] - mid[0], a[1] - mid[1]) ? b : a))),
      });
    }
    for (const left of [true, false]) {
      const side = marks.filter(({ p }) => p[0] < 464 === left).sort((a, b) => a.p[1] - b.p[1]),
        ys = spread(
          side.map(({ p }) => p[1]),
          30,
        ),
        bx = left ? Math.max(48, x - 50) : Math.min(880, x + w + 50);
      side.forEach(({ g, p }, i) => {
        pen(0.5, 0.2);
        path([[bx, ys[i]], p]);
        circle(...p, 1.6, true);
        pen(0.8);
        circle(bx, ys[i], 10, true);
        text(String(g.item), bx, ys[i] - 3.2, 9, { align: 0.5, bold: true });
      });
    }
    return unseen;
  }

  /** The pieces of each weldment that are made here, by its name in the design. Copies and mirror images count once. */
  function welded() {
    const sets = new Map<string, Standing[]>(),
      done = new Set<string>();
    for (const o of solids.filter((o) => o.body.file.endsWith(".weld") && o.item !== undefined)) {
      const own = whole(o.body)!; // everything in a weldment is a piece of it
      sets.set(own, [...(sets.get(own) ?? []), o]);
    }
    for (const [whole, list] of sets) {
      const key = list.map((o) => o.item).join();
      if (done.has(key)) sets.delete(whole);
      done.add(key);
    }
    return sets;
  }
  /** 1 to 4, 7 */
  const spans = (all: number[]) =>
    all
      .reduce<[from: number, to: number][]>((r, v) => (r.length && r.at(-1)![1] === v - 1 ? ((r.at(-1)![1] = v), r) : [...r, [v, v]]), [])
      .map(([a, b]) => (a === b ? `${a}` : `${a} to ${b}`))
      .join(", ");
  /** Two sheets for a weldment: its pieces in the order to fit them up, and where its named points are. */
  function weldment(whole: string, placed: Standing[]) {
    // One that stands at a slant, such as a mechanism's arm, is drawn in its own axes: that's how it lies on the bench
    const list = placed.map((o) =>
      o.matrix.slice(0, 12).every((v) => Math.abs(v) < 1e-6 || Math.abs(v) > 1 - 1e-6) ? o : { ...o, matrix: upright(o.matrix) },
    );
    const common = list[0].body.title.split(":")[0],
      alike = [...welded()].filter(([, l]) => l[0].body.title.split(":")[0] === common).length > 1,
      title = alike ? `${common} (${whole})` : common, // one file at two sizes makes two weldments
      view = project(list, VIEWS.iso),
      [w, h] = [0, 1].map((a) => view.hi[a] - view.lo[a]),
      scale = fit(w, h, 660, 610),
      k = scale * PT,
      groups = [...new Set(list.map((o) => o.item))].map((i) => parts.find((g) => g.item === i)!),
      about = [`${list.length} pieces, welded`, `Weight: about ${weight(list.reduce((t, o) => t + o.body.grams, 0))}`],
      { file } = list[0].body;
    page({ title: `${title}, welded`, rows: about, scale: scaleText(scale), file });
    const x = 24 + (880 - w * k) / 2,
      put = draw(view, x, 24 + (744 - h * k) / 2, scale, { dashed: false });
    point(view, put, list, groups, [x, w * k]);
    text("Pieces, in the order to fit them up", 912, 748, 9, { bold: true });
    let y = 733;
    const row = Math.min(24, 520 / groups.length);
    for (const g of groups) {
      const n = list.filter((o) => o.item === g.item).length;
      text(`${g.item}`, 924, y, 8, { align: 1, bold: true });
      text(`${n} x ${g.title.replace(`${common}: `, "")}: ${saidStock(stock(g.body.part, g.body.solid))}`, 930, y, 7.5);
      y -= row;
    }
    // "4 mm fillets, ER70S-2: rail, arm". One size for all of them needs no names.
    const welds = new Map<string, string[]>();
    for (const { body } of groups) {
      const { weld } = body.part.about,
        said = weld ? `${size(weld.leg)} fillet${weld.filler ? `, ${weld.filler}` : ""}` : "";
      welds.set(said, [...(welds.get(said) ?? []), body.name.split(".").at(-1)!]);
    }
    const lines =
      welds.size === 1 && welds.has("")
        ? ["Weld sizes aren't given here."]
        : [...welds].map(([said, names]) =>
            welds.size === 1 ? `Weld all round each joint: ${said}.` : `${said || "Weld size not given"}: ${names.join(", ")}.`,
          );
    const bare = groups.filter(listed).map((g) => g.item);
    if (bare.length) lines.push(`Sawn off square, so with no sheet: ${spans(bare)}.`);
    for (const [i, line] of ["Each is cut to fit the ones above it.", ...lines].entries()) text(line, 912, y - 4 - i * 11, 7.5);
    const own = built.skeletons.find((b) => b.name === whole),
      // Straight pieces that run along the views' own directions: where each starts and ends says where it goes
      set = list.flatMap((o) => {
        const low = [Infinity, Infinity, Infinity],
          high = [-Infinity, -Infinity, -Infinity],
          p = o.mesh.positions;
        for (let i = 0; i < p.length; i += 3)
          move(o.matrix, [p[i], p[i + 1], p[i + 2]]).forEach((v, k) => {
            low[k] = Math.min(low[k], v);
            high[k] = Math.max(high[k], v);
          });
        const s = stock(o.body.part, o.body.solid),
          sides = (
            "d" in s
              ? [s.d, s.d, s.long]
              : s.form === "box"
                ? [s.wide, s.high, s.long]
                : s.form === "section"
                  ? []
                  : [s.thick, s.wide, s.long]
          ).sort((a, b) => a - b),
          spans = low.map((v, k) => high[k] - v).sort((a, b) => a - b);
        return s.form === "section" || sides.every((v, k) => Math.abs(v - spans[k]) < 0.5) ? [{ o, low, high }] : [];
      });
    if (!own && !set.length) return;
    const spots = Object.entries(own?.frames ?? {}).map(([name, [f]]) => ({
        name,
        at: move(list[0].matrix === placed[0].matrix ? own!.matrix : list[0].matrix, f.at),
      })),
      { V, put: q } = sheet(list, `${title}: where things go`, about, false, file),
      low = [V.front.lo[0], V.right.lo[0], V.front.lo[1]];
    for (const [n, a, b, sides] of [
      ["front", 0, 2, ["below", "left"]],
      ["right", 1, 2, ["below"]],
      ["top", 0, 1, []],
    ] satisfies [Name, number, number, Side[]][]) {
      pen(0.8, 0.2);
      for (const { at } of spots) circle(...q[n]([at[a], at[b]]), 2.2, true);
      [a, b].forEach((axis, i) => {
        if (!sides[i]) return;
        const all = [V[n].lo[i], V[n].hi[i], ...spots.map((p) => p.at[axis])].filter(
          (v, j, l) => l.findIndex((o) => Math.abs(o - v) < 0.25) === j,
        );
        ordinates(
          all.map((v, j) => ({ v, rank: j < 2 ? 9 : 5 })),
          sides[i],
          V[n],
          q[n],
        );
      });
    }
    if (spots.length) {
      text("Points, from the lower left of the views", 912, 500, 9, { bold: true });
      ["across", "back", "up"].forEach((t, i) => text(t, 1070 + i * 50, 486, 7.5, { align: 1 }));
    }
    spots.forEach(({ name, at }, i) => {
      text(name.replaceAll("_", " "), 912, 473 - i * 12, 8);
      at.forEach((v, a) => text(size(v - low[a]), 1070 + a * 50, 473 - i * 12, 8, { align: 1 }));
    });
    let down = spots.length
      ? notes(
          ["These are the points that other parts meet. Set them in the jig before welding, and check them after."],
          473 - spots.length * 12 - 14,
        ) - 6
      : 500;
    if (!set.length) return;
    text("Straight pieces: from where to where", 912, down, 9, { bold: true });
    ["across", "back", "up"].forEach((t, i) => text(t, 1052 + i * 69, down - 13, 7.5, { align: 1 }));
    down -= 25;
    const step = Math.max(8, Math.min(12, (down - 160) / set.length));
    for (const { o, low: a, high: b } of set) {
      if (down < 160) {
        page({ title: `${title}: where the rest goes`, rows: about, scale: "", file });
        down = 748;
      }
      text(`${o.item}`, 924, down, 7, { align: 1, bold: true });
      text(o.body.name.split(".").at(-1)!.replaceAll("_", " "), 929, down, 7);
      for (const k of [0, 1, 2]) text(`${size(a[k] - low[k])} to ${size(b[k] - low[k])}`, 1052 + k * 69, down, 7, { align: 1 });
      down -= step;
    }
  }

  // Parts that are welded or glued into one piece, on one sheet: joined into one mesh, in the axes of the first.
  if (together) {
    const called = (b: Body) => b.name,
      list = solids.filter((o) => together.some((t) => matches(t, called(o.body)))),
      lost = together.filter((t) => !solids.some((o) => matches(t, called(o.body))));
    if (lost.length) {
      console.log(
        `ERROR There's no part called ${lost.join(" or ")}. Parts: ${[...new Set(solids.map((o) => called(o.body).replace(/\[\d+\]$/, "")))].join(", ")}`,
      );
      throw new Done(2);
    }
    const B = list[0].matrix,
      axes = B && [0, 1, 2].map((k) => [B[k * 4], B[k * 4 + 1], B[k * 4 + 2]]),
      way = (M: number[], v: Point): Point => {
        const w = M ? [0, 1, 2].map((r) => M[r] * v[0] + M[4 + r] * v[1] + M[8 + r] * v[2]) : v;
        return axes ? axes.map((a) => dot(a, w)) : w;
      },
      home = <P extends Point | Float32Array>(M: number[], p: P) => {
        const w = move(M, p);
        return axes ? axes.map((a) => dot(a, [w[0] - B[12], w[1] - B[13], w[2] - B[14]])) : w;
      };
    const P: number[] = [],
      I: number[] = [],
      faces: Face[] = [],
      edges: EdgeFacts[] = [];
    for (const { mesh: m, matrix: M } of list) {
      const v0 = P.length / 3,
        t0 = I.length / 3;
      for (let i = 0; i < m.positions.length; i += 3) P.push(...home(M, m.positions.subarray(i, i + 3)));
      for (const i of m.indices) I.push(i + v0);
      for (const f of m.faces)
        faces.push({
          ...f,
          first: f.first + t0,
          ...(f.axis ? { axis: way(M, f.axis) } : {}),
          ...(f.origin ? { origin: home(M, f.origin) } : {}),
        });
      for (const e of m.edges) {
        const points = new Float32Array(e.points.length);
        for (let i = 0; i < points.length; i += 3) points.set(home(M, e.points.subarray(i, i + 3)), i);
        edges.push({ ...e, points });
      }
    }
    const kinds = new Map<string, { g: Group; n: number }>();
    for (const o of list) {
      const k = o.body.file + o.body.key,
        g = every.find((x) => x.bodies.includes(o.body))!;
      kinds.set(k, { g, n: (kinds.get(k)?.n ?? 0) + 1 });
    }
    const lines = [...kinds.values()].map(
      ({ g, n }) =>
        `${n} x ${g.title}: ${g.body.material ?? "no material"}, ${[0, 1, 2]
          .map((a) => g.mesh.box[a + 3] - g.mesh.box[a])
          .sort((a, b) => b - a)
          .map(size)
          .join(" x ")}`,
    );
    partSheet({
      mesh: { positions: Float32Array.from(P), indices: Uint32Array.from(I), faces, edges },
      title: titled ?? "Weldment",
      bodies: [list[0].body],
      body: list[0].body,
      plain: 1,
      rows: [`${list.length} pieces, joined`, `Weight: about ${weight(list.reduce((t, o) => t + (o.body.grams ?? 0), 0))}`],
      extra: ["Made of:", ...lines, "How they're joined isn't shown. Add the welds or glue."],
    });
  }
  const weldments = () => {
    for (const [whole, list] of welded()) if (list.some((o) => wanted(o.body))) weldment(whole, list);
  };
  if (parts.length > 1 && !only && !together) {
    // The whole thing, with numbers that match the parts list.
    const view = project(solids, VIEWS.iso),
      w = view.hi[0] - view.lo[0],
      h = view.hi[1] - view.lo[1],
      scale = fit(w, h, 660, 610),
      k = scale * PT;
    page({
      title: "Assembly",
      rows: [
        `${solids.length} pieces, ${parts.length} different parts to make`,
        `Weight: about ${weight(solids.reduce((t, o) => t + (o.body.grams ?? 0), 0))}`,
      ],
      scale: scaleText(scale),
      file: design.entry,
    });
    const x = 24 + (880 - w * k) / 2,
      y = 24 + (744 - h * k) / 2,
      put = draw(view, x, y, scale, { dashed: false });
    const unseen = point(view, put, solids, parts, [x, w * k]);
    text("Parts list", 912, 748, 9, { bold: true });
    let yy = 733;
    const row = Math.min(24, (560 - Math.min(200, bought.length * 12)) / parts.length),
      z = row < 18 ? 6.5 : 8;
    for (const g of parts) {
      const s3 = [0, 1, 2]
        .map((a) => g.mesh.box[a + 3] - g.mesh.box[a])
        .sort((a, b) => b - a)
        .map(size)
        .join(" x ");
      text(`${g.item}`, 924, yy, z, { align: 1, bold: true });
      text(`${g.bodies.length} x ${g.title}`, 930, yy, z);
      if (row >= 18) text(`${g.body.material ?? ""}, ${s3}`.slice(0, 66), 930, yy - 9, 6.5);
      yy -= row;
    }
    const { bolts } = partsOf(built);
    if (bolts.length) {
      yy -= 8;
      text("Bolts", 912, yy, 9, { bold: true });
      yy -= 14;
      for (const b of bolts) {
        text(`${b.count} x ${b.size.replace(/^(\S+)/, (s) => `${s} x ${size(b.long)}`)}`, 930, yy, 8);
        if (b.pivot) text(`${b.names.join(", ")}: a pivot, just snug, with a locknut`.slice(0, 66), 930, yy - 9, 6.5);
        if (b.crushes) text(`${b.names.join(", ")}: just snug, with a locknut. ${b.crushes} is hollow`.slice(0, 66), 930, yy - 9, 6.5);
        if (b.torque)
          text(
            `${b.names.join(", ")}, ${design.inches ? `${+(b.torque / 1355.818).toPrecision(2)} ft lb` : `${+(b.torque / 1000).toPrecision(2)} N m`}`.slice(
              0,
              66,
            ),
            930,
            yy - 9,
            6.5,
          );
        yy -= b.torque || b.pivot || b.crushes ? 24 : 12;
      }
    }
    const lines = [
      ...bought.map((g) => {
        const { designation, bought } = g.bodies[0].part.about;
        return `${g.bodies.length} x ${g.bodies[0].title}${designation || bought ? `, ${designation || bought}` : ""}`;
      }),
      ...built.buys.map((b) => `${b.count} x ${b.what}`),
    ];
    if (lines.length) {
      yy -= 8;
      text("Bought, not drawn", 912, yy, 9, { bold: true });
      yy -= 14;
      const rows = lines.map((l) => wrap(l, 7, 260)),
        step = Math.min(9, (yy - 170) / rows.flat().length);
      for (const [first, ...rest] of rows) {
        text(first, 930, yy, 7);
        yy -= step;
        for (const l of rest) (text(l, 938, yy, 7), (yy -= step));
        yy -= 2;
      }
    }
    if (unseen.length) wrap(`Not visible from here: ${spans(unseen)}`, 7, 278).forEach((l, i) => text(l, 912, yy - 4 - i * 9, 7));
    weldments();
    const { V, put: q } = sheet(solids, "Overall sizes", [`${solids.length} pieces`], false, design.entry),
      ends = (v: Reach, a: number) => [v.lo[a], v.hi[a]].map((e) => ({ v: e, rank: 1 }));
    ordinates(ends(V.front, 0), "below", V.front, q.front);
    ordinates(ends(V.front, 1), "left", V.front, q.front);
    ordinates(ends(V.right, 0), "below", V.right, q.right);
    notes(["Hidden lines are left out here. Each part's sheet has them."]);
  }
  if (only) weldments();
  if (!together)
    for (const g of parts)
      if (wanted(g) && !listed(g)) {
        partSheet(g);
        const { flat } = g.body.solid;
        if (flat) flatSheet(g, flat);
      }
  for (const p of pages) {
    ink = p.ink;
    p.number(p.ink);
  }

  // ---- The PDF file ----
  const things: Buffer[] = [],
    put = (s: string | Buffer) => things.push(Buffer.isBuffer(s) ? s : Buffer.from(s, "latin1"));
  put("<</Type/Catalog/Pages 2 0 R>>");
  put(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}]>>`);
  for (const f of ["Helvetica", "Helvetica-Bold"]) put(`<</Type/Font/Subtype/Type1/BaseFont/${f}/Encoding/WinAnsiEncoding>>`);
  pages.forEach((p, i) => {
    const z = deflateSync(Buffer.from(p.ink.join("\n"), "latin1"));
    put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PW} ${PH}]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${6 + i * 2} 0 R>>`);
    put(Buffer.concat([Buffer.from(`<</Length ${z.length}/Filter/FlateDecode>>stream\n`), z, Buffer.from("\nendstream")]));
  });
  const all: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")],
    starts: number[] = [];
  let place = all[0].length;
  const push = (b: Buffer) => {
    all.push(b);
    place += b.length;
  };
  things.forEach((t, i) => {
    starts.push(place);
    push(Buffer.from(`${i + 1} 0 obj\n`));
    push(t);
    push(Buffer.from("\nendobj\n"));
  });
  const table = place;
  push(
    Buffer.from(
      `xref\n0 ${things.length + 1}\n0000000000 65535 f \n${starts.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${things.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`,
    ),
  );
  writeFileSync(out, Buffer.concat(all));
  console.log(
    `Saved ${out}: ${pages.length} sheet${pages.length > 1 ? "s" : ""}, 11 x 17 inches. Look at every sheet before you hand it over.`,
  );
  return 0;
}

const spotKey = (p: Point | Float32Array) => [...p].map((v) => Math.round(v * 50)).join();

/**
 * Where a rounded corner begins and ends is no use in a shop. What's marked out is the corner that it's cut from: where the two sides that it joins would meet.
 * For half a circle, that's its center. By each end of each rounding that runs smoothly into straight sides, which way it faces and that point.
 */
function roundings(m: Joined, full: Circle[]) {
  const minus = (a: Point, b: Point) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    cross = (a: Point, b: Point) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    unit = (a: Point) => a.map((v) => v / (Math.hypot(...a) || 1)),
    ways = new Map<string, Point[]>(),
    ends = new Map<string, { at: Point; axis: Point }>();
  for (const e of m.edges)
    if (e.kind === "line") {
      const p = Array.from(e.points),
        way = unit(minus(p.slice(-3), p.slice(0, 3)));
      for (const q of [p.slice(0, 3), p.slice(-3)]) ways.set(spotKey(q), [...(ways.get(spotKey(q)) ?? []), way]);
    }
  let soft = false;
  for (const e of m.edges) {
    if (!isCircle(e) || full.includes(e) || e.points.length < 9) continue;
    const p = Array.from(e.points),
      a = p.slice(0, 3),
      z = p.slice(-3),
      half = Math.floor(p.length / 6) * 3,
      n = unit(cross(minus(p.slice(half, half + 3), a), minus(z, a))),
      mid = a.map((v, k) => (v + z[k]) / 2),
      chord = minus(z, a),
      out = cross(unit(chord), n), // from the chord toward the arc, or away from it
      deep = dot(minus(p.slice(half, half + 3), mid), out),
      side = Math.sign(deep) * (e.length > Math.PI * e.radius ? -1 : 1),
      off = Math.sqrt(Math.max(0, e.radius ** 2 - dot(chord, chord) / 4)),
      center = mid.map((v, k) => v - side * off * out[k]),
      smooth = [a, z].every((q) => {
        const t = unit(cross(n, minus(q, center)));
        return (ways.get(spotKey(q)) ?? []).some((w) => Math.abs(dot(w, t)) > 0.9999);
      });
    if (!smooth) continue;
    const isHalf = off < 1e-3 * e.radius,
      away = minus(mid, center),
      at = isHalf ? center : center.map((v, k) => v + (away[k] * e.radius ** 2) / dot(away, away));
    if (!isHalf && side < 0) continue;
    soft ||= !isHalf;
    for (const q of [a, z]) ends.set(spotKey(q), { at, axis: n });
  }
  return { ends, soft };
}

/** The mesh, with which round faces are the outside of something, and how wide each cone opens. */
function drawn({ mesh: m }: Body): Drawn {
  const faces = m.faces.map((f): Face => {
    const { axis } = f;
    if (!axis) return f;
    let out = 0,
      lean = 0;
    for (let t = f.first * 3; t < (f.first + f.count) * 3; t++) {
      const i = m.indices[t] * 3,
        n = m.normals.subarray(i, i + 3),
        p = [0, 1, 2].map((k) => m.positions[i + k] - f.origin[k]),
        up = p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2],
        tilt = n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2];
      out += [0, 1, 2].reduce((s, k) => s + n[k] * (p[k] - up * axis[k]), 0);
      lean += Math.abs(tilt) / (f.count * 3);
    }
    return { ...f, outer: out > 0, halfAngle: (Math.asin(Math.min(1, lean)) * 180) / Math.PI };
  });
  return { ...m, faces };
}

/** The axes to draw a slanted piece in: those of what it's extruded from, or along a straight tube. Nothing if it's square already. */
function square({ steps }: Part): Axes | undefined {
  const [solid] = steps.flatMap((s) => (s.do === "add" ? [s.solid] : [])),
    cross = (a: Point, b: Point) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    unit = (a: Point) => a.map((v) => v / Math.hypot(...a)),
    straight = (v: Point) => v.every((c) => Math.abs(c) < 1e-6 || Math.abs(c) > 1 - 1e-6);
  if (solid.is === "extrude" && solid.sketch.on.is === "frame") {
    // Its outline shows in the front view
    const { x, z } = solid.sketch.on;
    return straight(x) && straight(z) ? undefined : [x, z.map((v) => -v), cross(z, x)];
  }
  if (solid.is !== "tube" || !Array.isArray(solid.path) || solid.path.length !== 2) return undefined;
  const [from, to] = solid.path,
    x = unit(to.map((v, k) => v - from[k]));
  if (straight(x)) return undefined;
  const y = unit(cross(Math.abs(x[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], x));
  return [x, y, cross(x, y)];
}
/** Where a slanted weldment is put for its own drawing: in its own axes, and still turned over if it was. */
function upright(m: number[]): number[] {
  const [a, b, c] = [0, 4, 8].map((k) => m.slice(k, k + 3)),
    over = a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]) < 0 ? -1 : 1;
  return [over, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
/** A mesh, seen from other axes. */
function rolled(m: Drawn, axes: Axes): Drawn {
  const at = (p: Point | Float32Array) => axes.map((a) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2]),
    all = (list: Float32Array) => {
      const out = new Float32Array(list.length);
      for (let i = 0; i < list.length; i += 3) out.set(at(list.subarray(i, i + 3)), i);
      return out;
    },
    positions = all(m.positions),
    box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    box[i % 3] = Math.min(box[i % 3], positions[i]);
    box[(i % 3) + 3] = Math.max(box[(i % 3) + 3], positions[i]);
  }
  return {
    ...m,
    box,
    positions,
    normals: all(m.normals),
    edges: m.edges.map((e) => ({ ...e, points: all(e.points) })),
    faces: m.faces.map((f) => ({
      ...f,
      origin: at(f.origin),
      ...(f.normal && { normal: at(f.normal) }),
      ...(f.axis && { axis: at(f.axis) }),
    })),
  };
}

/** Where each of the part's notes goes: beside a round face's size, or on a flat face with a numbered flag. */
function noted(notes: Part["notes"], mesh: Drawn | Joined) {
  const { faces } = mesh,
    flat: Flag[] = [],
    holes = new Map<number, string[]>();
  for (const [i, { face: name, text }] of notes.entries()) {
    const hits = "box" in mesh ? pick(mesh, name) : []; // parts that are joined come with no notes
    for (const [n, face] of hits.entries()) {
      if (faces[face].kind === "cylinder") holes.set(face, [...(holes.get(face) ?? []), text]);
      else if (faces[face].normal) flat.push({ flag: String(i + 1), face, says: n ? "" : text });
    }
    if (hits.every((k) => !faces[k].normal && faces[k].kind !== "cylinder")) flat.push({ flag: String(i + 1), says: text });
  }
  return { faces: flat, holes };
}
