// Works out a design's calc sheets.
import { build, openDesign, readPose } from "../design.ts";
import { calc, calcs } from "../calc/calc.ts";
import { quit } from "./done.ts";
import { split } from "./words.ts";

export default async function run(args: string[]) {
  const {
      words: [folder, only],
      opt,
    } = split(args, ["pose"], "Use: gusset calc FOLDER [NAME] [--pose JOINT=30]"),
    names = calcs(folder).filter((n) => !only || n === only.replace(/\.calc$/, ""));
  if (!names.length) quit(`${folder} has no ${only ? `${only}.calc` : ".calc file"}. See: gusset guide calc`);
  const design = opt.pose ? openDesign(folder) : undefined,
    built = design && (await build(design, { pose: readPose(design, opt.pose) }));
  let bad = 0;
  for (const name of names) {
    const s = await calc(folder, name, built),
      wide = Math.min(24, Math.max(0, ...s.rows.map((r) => (r.is === "sum" ? r.name.length : 0)))),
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
  }
  return bad ? 2 : 0;
}
