// Works out a design's calc sheets.
import { basename, resolve } from "node:path";
import { build, openDesign, readPose } from "../design.ts";
import { calc, calcs } from "../calc/calc.ts";
import { quit } from "./done.ts";
import { saveJson, split } from "./words.ts";
import { Mistakes } from "../language/mistakes.ts";
import type { Value } from "../calc/sums.ts";

/** An amount in m, kg, s, N and Pa, or both ends of one that hangs on a guess. */
const plain = (v?: Value) =>
  typeof v === "object" && "is" in v ? (v.is === "amount" ? v.n : v.is === "range" ? [v.from.n, v.to.n] : undefined) : undefined;

export default async function run(args: string[]) {
  const {
      words: [folder, only],
      opt,
    } = split(args, ["pose", "json"], "Use: gusset calc FOLDER [NAME] [--pose JOINT=30] [--json out.json]"),
    names = calcs(folder).filter((n) => !only || n === only.replace(/\.calc$/, ""));
  if (!names.length) quit(`${folder} has no ${only ? `${only}.calc` : ".calc file"}. See: gusset guide calc`);
  const design = opt.pose ? openDesign(folder) : undefined,
    built = design && (await build(design, { pose: readPose(design, opt.pose) }));
  let bad = 0;
  const found: object[] = [];
  const wrongs = new Mistakes();
  for (const name of names) {
    const s = await calc(folder, name, built).catch((e) => wrongs.add(e));
    if (!s) continue;
    const wide = Math.min(24, Math.max(0, ...s.rows.map((r) => (r.is === "sum" ? r.name.length : 0)))),
      why = (text: string) => (text ? `   "${text}"` : "");
    console.log(`${s.title} (${name}.calc)`);
    for (const r of s.rows)
      if (r.is === "sum") console.log(`  ${r.name.padEnd(wide)} = ${r.got}${why(r.why)}`);
      else if (r.is === "check") {
        if (!r.ok) bad++;
        console.log(`  CHECK ${r.text}: ${r.on ? `DEPENDS ON ${r.on.join(", ")}` : r.ok ? "HOLDS" : "FAILS"} (${r.got})${why(r.why)}`);
      } else {
        console.log(`  BODY ${r.name}, in balance${why(r.why)}`);
        for (const a of r.acts) console.log(`    ${a.found ? "found" : "given"} ${a.name}: ${a.got}${a.at ? ` at ${a.at}` : ""}`);
      }
    for (const g of s.guesses) console.log(`  GUESS ${g.name} is ${g.text}. Both ends were tried`);
    for (const o of s.outside) console.log(`  OUTSIDE ${o}`);
    for (const q of s.open) console.log(`  OPEN ${q}`);
    if (s.used.length) console.log(`  From the handbook: ${s.used.map((r) => r.name).join(", ")}`);
    bad += s.outside.length;
    found.push({
      name,
      title: s.title,
      sums: s.rows.flatMap((r) => (r.is === "sum" ? [{ name: r.name, got: r.got, si: plain(s.values.get(r.name)), why: r.why }] : [])),
      checks: s.rows.flatMap((r) =>
        r.is === "check"
          ? [{ check: r.text, says: r.on ? "depends" : r.ok ? "holds" : "fails", got: r.got, on: r.on ?? [], why: r.why }]
          : [],
      ),
      guesses: s.guesses,
      outside: s.outside,
      open: s.open,
    });
  }
  wrongs.end();
  if (opt.json) saveJson(opt.json, basename(resolve(folder)), !bad, { sheets: found });
  return bad ? 2 : 0;
}
