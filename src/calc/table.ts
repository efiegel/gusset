// What's looked up by its name: materials, sections, bolts, bought parts, and how much joints give.
import { fastener, preload, torque } from "../handbook/bolts.ts";
import { shelf } from "../handbook/shelf.ts";
import { figures, filled, type Shape } from "../fem/measure.ts";
import type { Tree } from "../language/parse.ts";
import { section } from "../language/sections.ts";
import { edgesOf } from "../language/shapes.ts";
import { phrase, type Quantity } from "../language/units.ts";
import { no, of, type Several, type Value } from "./sums.ts";

const MM = 1e-3;
export type Call = Extract<Tree, { is: "call" }>;
export const several = (of: Record<string, Value | undefined>): Several => ({
  is: "several",
  of: Object.fromEntries(Object.entries(of).filter(([, v]) => v)) as Record<string, Value>,
});
/** What the handbook lists: material("A36"), section("W8x18"), bolt("M10 10.9") and component("SKF 6004"). */
export function table(t: Call, folder: string, name?: string, own?: Record<string, number>): Value | undefined {
  const f = t.of.is === "name" ? t.of.value : "",
    first = t.given[0],
    word = name ?? (first?.is === "text" ? first.value : undefined);
  if (word === undefined) return undefined;
  const { materials, components, joints, screws } = shelf(folder);
  if (f === "material") {
    // A part's own figures win over the catalog's, as they do everywhere
    const m =
        (own && Object.keys(own).length ? { ...materials.get(word.toLowerCase()), ...own } : materials.get(word.toLowerCase())) ??
        no(t.line, `There's no material "${word}" in the handbook. See them with: gusset find material`),
      mpa = (v?: number) => (v === undefined ? undefined : of(v, "MPa"));
    return several({
      modulus: mpa(m.modulus),
      yield: mpa(m.yield),
      ultimate: mpa(m.ultimate),
      endurance: mpa(m.endurance),
      density: m.density ? of(m.density * 1e6, "kg/m3") : undefined,
    });
  }
  if (f === "component" || f === "screw") {
    const list = f === "screw" ? screws : components,
      c =
        list.get(word.toLowerCase()) ??
        no(t.line, `There's no ${f} "${word}" in the handbook. Add it in a .handbook file, with its ratings and where they're from.`),
      row: Record<string, Quantity | undefined> = {};
    for (const part of c.text.split(/,\s*/)) {
      const [key, text] = part.split(/:\s*/),
        [, n, u] = /^([\d.]+)\s*(.*)$/.exec(text) ?? [];
      if (n && phrase(u) === u) row[key] = of(Number(n), u);
    }
    return several(row);
  }
  if (f === "joint") {
    const row =
        joints.get(word.toLowerCase()) ?? no(t.line, `There's no joint "${word}" in the handbook. See them with: gusset find joint`),
      range = (text?: string): Value | undefined => {
        const [, a, b, u] = /^([\d.]+)\.\.([\d.]+)\s*(.*)$/.exec(text ?? "") ?? [];
        return u ? { is: "range", from: of(Number(a), u), to: of(Number(b), u) } : undefined;
      };
    return several({ turns: range(row.turns), breaks: range(row.breaks) });
  }
  if (f === "bolt") {
    const b = fastener(word) ?? no(t.line, `I don't know the bolt "${word}". Write it as in bolt("M10 10.9") or bolt("1/2-13 grade 5").`);
    return several({
      d: of(b.d, "mm"),
      area: of(b.pull, "mm2"),
      ultimate: of(b.strength, "MPa"),
      proof: b.proof ? of(b.proof, "MPa") : undefined,
      tight: b.proof ? of(preload(b), "N") : undefined,
      torque: b.proof ? of(torque(b) / 1000, "N m") : undefined,
    });
  }
  if (f === "section") {
    const area = section(word) ?? no(t.line, `I don't know the section "${word}". See them with: gusset find section`);
    return sized(filled(edgesOf(area)));
  }
  return undefined;
}
/** A cut's figures, as a table of sections gives them. */
export function sized(c: Shape | null | undefined): Several {
  if (!c) return several({});
  const s = figures(c),
    mm = (n: number, k: number): Quantity => ({ is: "amount", n: n * MM ** k, dim: [k, 0, 0, 0] });
  let [I, I_weak, high, wide] = [s.Iz, s.Iy, ...[0, 1].map((k) => Math.max(...s.rim.map((p) => Math.abs(p[k]))))];
  if (Math.abs(c.uv) > 0.01 * Math.max(c.uu, c.vv)) {
    // An angle's figures are about its legs, as every table has them, and not from corner to corner
    const own = filled(c.edges)!,
      reach = (k: number) => Math.max(...c.edges.flat().map((p) => Math.abs(p[k] - own.middle[k])));
    [I, I_weak, high, wide] = [c.vv, c.uu, reach(1), reach(0)];
  }
  return several({
    area: mm(s.A, 2),
    I: mm(I, 4),
    I_weak: mm(I_weak, 4),
    Z: mm(I / high, 3),
    Z_weak: mm(I_weak / wide, 3),
    J: mm(s.J, 4),
    deep: mm(s.deep, 1),
    wide: mm(s.wide, 1),
  });
}
