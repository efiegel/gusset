// What to buy, and what to cut each part from.
import { writeFileSync } from "node:fs";
import { build, openDesign } from "../design.ts";
import { partsOf, type BoltLine, type Line, type Make } from "../assembly/parts.ts";
import type { Spring } from "../language/assembly.ts";
import type { Stock } from "../geometry/stock.ts";
import { alike, long, saveJson, split, weight } from "./words.ts";

const PIVOT = "A pivot: tighten it until the play is gone and no more, with a locknut";
/** Its usual torque is for solid parts. */
const snug = (part: string) =>
  `Only snug, with a locknut: ${part} is hollow there. For more, put a sleeve inside, or give it a torque with tight`;
/** What to ask a shop for. */
const wanted = ({
  title,
  body: {
    part: { about },
  },
}: Line) => [about.bought || title, about.designation].filter(Boolean).join(", ");
export default async function run(args: string[]) {
  const {
      words: [folder, out],
      opt,
    } = split(args, ["json"], "Use: gusset parts FOLDER [out.csv] [--json out.json]"),
    design = openDesign(folder),
    built = await build(design),
    { cuts, bought, stands, buys, bolts } = partsOf(built),
    springs = alike(
      built.springs,
      (s) => s.name,
      (s) => JSON.stringify([s.rate, s.free, s.shortest, s.damper, s.push]),
    ),
    mm = (v: number) => long(design, v),
    bare = (v: number) => mm(v).replace(/ (mm|in)$/, "");
  const screw = (b: BoltLine) =>
      `${b.size.replace(/^(\S+)/, (s) => `${s} x ${bare(b.long)}`)}, ${b.nut ? "with a nut and two washers" : "with a washer"}`,
    turned = (t: number) => (design.inches ? `${+(t / 1355.818).toPrecision(2)} ft lb` : `${+(t / 1000).toPrecision(2)} N m`);
  /** A rate in the design's units, and how long it is. */
  const sprung = (s: Spring) =>
    s.push
      ? `${design.inches ? `${+(s.push / 4.4482216).toPrecision(3)} lb, ` : ""}${+s.push.toPrecision(3)} N${s.free ? `, ${mm(s.free)} long when it's out` : ""}${s.shortest ? `, ${mm(s.free - s.shortest)} stroke` : ""}`
      : `${design.inches ? `${+(s.rate / 0.17512684).toPrecision(3)} lb/in` : `${+s.rate.toPrecision(3)} N/mm`}, ${mm(s.free)} long when free${s.shortest ? `, ${mm(s.shortest)} at its shortest` : ""}`;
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
      !("d" in s) && "bends" in s && s.bends ? `cut flat, then ${s.bends} bend${s.bends > 1 ? "s" : ""}` : "",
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
  if (bought.length + buys.length + bolts.length + springs.length) console.log("\nTo buy");
  for (const l of bought) console.log(`  ${l.count} x ${wanted(l)}${l.body.part.about.bought ? ` (${l.name})` : ""}`);
  for (const b of bolts)
    console.log(
      `  ${b.count} x ${screw(b)}: ${b.names.join(", ")}${b.torque ? `, tightened to ${turned(b.torque)}` : b.pivot ? `. ${PIVOT}` : b.crushes ? `. ${snug(b.crushes)}` : ""}`,
    );
  if (bolts.some((b) => b.torque))
    console.log("  Torques are for plain steel with a trace of oil. Follow the maker of a bearing or an engine where they differ.");
  for (const { name, count, item: s } of springs)
    console.log(`  ${count} x ${s.push ? "gas strut" : "spring"}, ${sprung(s)} (${name})${s.why ? `: ${s.why}` : ""}`);
  for (const b of buys) console.log(`  ${b.count} x ${b.what}${b.why ? `: ${b.why}` : ""}`);
  for (const l of stands) console.log(`\nNot built: ${l.name} stands for ${l.body.part.about.stands}, ${weight(design, l.body.grams)}`);
  if (out) {
    const rows = [
      ["Quantity", "Part", "Title", "Material", "Stock", "Size", "Notes"],
      ...cuts.flatMap((c) =>
        c.pieces.map((p) => [p.count, called(p), p.title, c.material, kind(c.stock), size(p.stock), more(p).join("; ")]),
      ),
      ...bought.map((l) => [l.count, l.name, l.title, "", "bought", "", wanted(l)]),
      ...bolts.map((b) => [
        b.count,
        b.names.join(" "),
        screw(b),
        "",
        "bought",
        mm(b.long),
        b.torque ? `tighten to ${turned(b.torque)}` : b.pivot ? PIVOT : b.crushes ? snug(b.crushes) : "",
      ]),
      ...springs.map(({ name, count, item: s }) => [
        count,
        name,
        `${s.push ? "gas strut" : "spring"}, ${sprung(s)}`,
        "",
        "bought",
        mm(s.free),
        s.why,
      ]),
      ...buys.map((b) => [b.count, "", b.what, "", "bought", "", b.why]),
    ];
    writeFileSync(
      out,
      rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v)).join(",")).join("\n") + "\n",
    );
    console.log(`\nSaved ${out}.`);
  }
  if (opt.json) {
    const each = (l: Line) => ({ names: l.names, title: l.title, count: l.count, weight: l.body.grams });
    saveJson(opt.json, design.title, true, {
      cut: cuts.flatMap((c) =>
        c.pieces.map((p) => ({
          ...each(p),
          material: c.material,
          stock: kind(c.stock),
          size: size(p.stock),
          notes: more(p),
          turned_over: p.mirrored,
        })),
      ),
      buy: [
        ...bought.map((l) => ({ ...each(l), what: wanted(l) })),
        ...bolts.map((b) => ({ names: b.names, count: b.count, what: screw(b), length: b.long, torque: b.torque ?? null })),
        ...springs.map(({ name, count, item: s }) => ({
          names: [name],
          count,
          what: `${s.push ? "gas strut" : "spring"}, ${sprung(s)}`,
          why: s.why,
        })),
        ...buys.map((b) => ({ names: [], count: b.count, what: b.what, why: b.why })),
      ],
      not_built: stands.map((l) => ({ ...each(l), stands_for: l.body.part.about.stands })),
    });
  }
  return 0;
}
