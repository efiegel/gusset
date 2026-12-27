// What a design is made of: parts to make and the stock that they're cut from, parts to buy, and stand-ins that are neither.
import type { Body, Built } from "../design.ts";
import type { Buy } from "../language/assembly.ts";
import { torque } from "../handbook/bolts.ts";
import { boltsOf, lengthOf, squeezed } from "./bolts.ts";
import { sawn, stock, type Stock } from "../geometry/stock.ts";

/** Copies count as one line, and so does a part that's the same one turned over. */
export type Line = {
  name: string;
  /** Every part that it stands for, without copies' numbers. */ names: string[];
  title: string;
  count: number;
  mirrored: number;
  body: Body;
};
export type Make = Line & { stock: Stock };
/** One size of tube, bar or plate, in one material, and all that's cut from it. */
export type Cut = { material: string; stock: Stock; pieces: Make[] };
export type Parts = { cuts: Cut[]; bought: Line[]; stands: Line[]; buys: Buy[]; bolts: BoltLine[] };
/** Bolts that are bought alike: the same size and length. */
export type BoltLine = {
  count: number;
  size: string;
  long: number;
  nut: boolean;
  torque?: number;
  /** The hollow part that it goes through, which its usual torque could crush. */ crushes?: string;
  pivot: boolean;
  names: string[];
  why: string;
};

const plain = (name: string) => name.replace(/\[\d+\]$/, "");
/** The size that stock is sold by. */
const sold = (s: Stock) =>
  ("d" in s
    ? [s.form, s.d, s.wall]
    : s.form === "section"
      ? [s.name]
      : s.form === "box"
        ? [s.form, s.high, s.wide, s.wall]
        : s.form === "plate"
          ? [s.form, s.thick]
          : [s.form]
  )
    .map((v) => (typeof v === "number" ? v.toFixed(1) : v))
    .join();

export function partsOf(built: Built): Parts {
  const { bodies, buys } = built,
    lines = new Map<string, Line>();
  for (const b of bodies) {
    const about = b.part.about,
      key = about.bought !== undefined ? `${b.file}|${about.bought}|${b.key}` : `${b.file}|${b.key}|${b.material}`,
      has = lines.get(key);
    if (has) {
      has.count++;
      if (!has.names.includes(plain(b.name))) has.names.push(plain(b.name));
      if (b.mirrored) has.mirrored++;
    } else lines.set(key, { name: plain(b.name), names: [plain(b.name)], title: b.title, count: 1, mirrored: b.mirrored ? 1 : 0, body: b });
  }
  const all = [...lines.values()],
    cuts = new Map<string, Cut>();
  for (const l of all) {
    const { about } = l.body.part;
    if (about.bought !== undefined || about.stands !== undefined) continue;
    const s = stock(l.body.part, l.body.solid),
      material = l.body.material ?? "no material",
      key = `${material}|${sold(s)}`;
    if (!cuts.has(key)) cuts.set(key, { material, stock: s, pieces: [] });
    const { pieces } = cuts.get(key)!,
      // Two pieces of plain stock that are sawn alike are one line, whatever they're called
      twin = sawn(l.body.part, l.body.solid) && pieces.find((p) => sawn(p.body.part, p.body.solid) && same(p.stock, s));
    if (twin) {
      twin.count += l.count;
      twin.names.push(...l.names);
    } else pieces.push({ ...l, names: [...l.names], stock: s });
  }
  const order = ["section", "tube", "box", "bar", "plate", "block"];
  return {
    cuts: [...cuts.values()].sort(
      (a, b) =>
        a.material.localeCompare(b.material) ||
        order.indexOf(a.stock.form) - order.indexOf(b.stock.form) ||
        width(b.stock) - width(a.stock),
    ),
    bought: all.filter((l) => l.body.part.about.bought !== undefined),
    stands: all.filter((l) => l.body.part.about.stands !== undefined),
    buys,
    bolts: together(built),
  };
}
const width = (s: Stock) => ("d" in s ? s.d : s.form === "section" ? s.long : s.form === "box" ? s.high : s.thick);
const same = (a: Stock, b: Stock) =>
  a.form === b.form && Object.entries(a).every(([k, v]) => typeof v !== "number" || Math.abs(v - (b as Record<string, any>)[k]) < 0.02);
function together(built: Built): BoltLine[] {
  const lines = new Map<string, BoltLine>();
  for (const b of boltsOf(built)) {
    const { long, tapped } = lengthOf(b),
      crushes = b.f.tight || b.pivot || !b.f.proof ? undefined : squeezed(b, built)?.name.replace(/\[\d+\]$/, ""),
      key = `${b.size}|${long}|${!tapped}|${b.pivot}|${b.f.tight ?? ""}|${!!crushes}`,
      has = lines.get(key);
    if (has) {
      has.count++;
      if (!has.names.includes(b.name)) has.names.push(b.name);
    } else
      lines.set(key, {
        count: 1,
        size: b.size,
        long,
        nut: !tapped,
        ...(b.f.proof && !b.pivot && !crushes && { torque: torque(b.f) }),
        ...(crushes && { crushes }),
        pivot: b.pivot,
        names: [b.name],
        why: b.why,
      });
  }
  return [...lines.values()];
}
