// What to buy, and what to cut each part from.
import { writeFileSync } from "node:fs";
import { build, openDesign } from "../design.ts";
import { partsOf, type BoltLine, type Make } from "../assembly/parts.ts";
import type { Stock } from "../geometry/stock.ts";
import { long, split, weight } from "./words.ts";

export default async function run(args: string[]) {
  const {
      words: [folder, out],
    } = split(args, [], "Use: gusset parts FOLDER [out.csv]"),
    design = openDesign(folder),
    { cuts, bought, stands, buys, bolts } = partsOf(await build(design)),
    mm = (v: number) => long(design, v),
    bare = (v: number) => mm(v).replace(/ (mm|in)$/, "");
  const screw = (b: BoltLine) =>
      `${b.size.replace(/^(\S+)/, (s) => `${s} x ${bare(b.long)}`)}, ${b.nut ? "with a nut and two washers" : "with a washer"}`,
    turned = (t: number) => (design.inches ? `${+(t / 1355.818).toPrecision(2)} ft lb` : `${+(t / 1000).toPrecision(2)} N m`);
  const kind = (s: Stock) =>
    "d" in s
      ? `${s.form} Ø${bare(s.d)}${s.wall ? ` x ${mm(s.wall)}` : ` ${design.inches ? "in" : "mm"}`}`
      : s.form === "section"
        ? s.name
        : s.form === "box"
          ? `tube ${bare(s.wide)} x ${bare(s.high)} x ${long(design, s.wall, 4)}`
          : s.form === "plate"
            ? `plate ${mm(s.thick)}`
            : "block";
  const size = (s: Stock) =>
    "d" in s || s.form === "section" || s.form === "box"
      ? mm(s.long)
      : `${s.form === "block" ? `${bare(s.thick)} x ` : ""}${bare(s.wide)} x ${mm(s.long)}`;
  /** frame.leg_lf, leg_lb, leg_rf: a weldment's name only once. */
  const called = ({ names }: Make) =>
    names.map((n, i) => (i && n.replace(/\w+$/, "") === names[i - 1].replace(/\w+$/, "") ? n.split(".").at(-1) : n)).join(", ");
  const more = ({ stock: s, mirrored, count }: Make) =>
    [
      "d" in s && s.bends.length ? `${s.bends.length} bend${s.bends.length > 1 ? "s" : ""}` : "",
      "d" in s && s.ends.some((e) => e) ? `coped to ${[...new Set(s.ends.flatMap((e) => (e ? [e.to] : [])))].join(" and ")}` : "",
      mirrored && mirrored < count ? `${mirrored} of them turned over` : "",
    ].filter(Boolean);
  const sum = (list: { count: number; body: { grams: number } }[]) => list.reduce((s, l) => s + l.count * l.body.grams, 0);
  console.log(
    `${design.title}: ${weight(design, sum([...cuts.flatMap((c) => c.pieces), ...bought]))}. Lengths are to the longest lip, with nothing added for the saw.`,
  );
  for (const c of cuts) {
    const total =
      "d" in c.stock || c.stock.form === "section" || c.stock.form === "box"
        ? `, ${mm(c.pieces.reduce((s, p) => s + p.count * p.stock.long, 0))} in all`
        : "";
    console.log(`\n${c.material}, ${kind(c.stock)}${total}`);
    for (const p of c.pieces) console.log(`  ${p.count} x ${called(p)}: ${[size(p.stock), ...more(p)].join(", ")}`);
  }
  if (bought.length + buys.length + bolts.length) console.log("\nTo buy");
  for (const l of bought)
    console.log(`  ${l.count} x ${l.body.part.about.bought || l.title}${l.body.part.about.bought ? ` (${l.name})` : ""}`);
  for (const b of bolts)
    console.log(`  ${b.count} x ${screw(b)}: ${b.names.join(", ")}${b.torque ? `, tightened to ${turned(b.torque)}` : ""}`);
  if (bolts.some((b) => b.torque))
    console.log("  Torques are for plain steel with a trace of oil. Follow the maker of a bearing or an engine where they differ.");
  for (const b of buys) console.log(`  ${b.count} x ${b.what}${b.why ? `: ${b.why}` : ""}`);
  for (const l of stands) console.log(`\nNot built: ${l.name} stands for ${l.body.part.about.stands}, ${weight(design, l.body.grams)}`);
  if (out) {
    const rows = [
      ["Quantity", "Part", "Title", "Material", "Stock", "Size", "Notes"],
      ...cuts.flatMap((c) =>
        c.pieces.map((p) => [p.count, called(p), p.title, c.material, kind(c.stock), size(p.stock), more(p).join("; ")]),
      ),
      ...bought.map((l) => [l.count, l.name, l.title, "", "bought", "", l.body.part.about.bought ?? ""]),
      ...bolts.map((b) => [
        b.count,
        b.names.join(" "),
        screw(b),
        "",
        "bought",
        mm(b.long),
        b.torque ? `tighten to ${turned(b.torque)}` : "",
      ]),
      ...buys.map((b) => [b.count, "", b.what, "", "bought", "", b.why]),
    ];
    writeFileSync(
      out,
      rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v)).join(",")).join("\n") + "\n",
    );
    console.log(`\nSaved ${out}.`);
  }
  return 0;
}
