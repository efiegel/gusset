// A design beside an earlier copy of it: the whole of it first, and then each part's strength if both have a structural model.
import type { Design } from "../design.ts";
import { against } from "../review/against.ts";
import { models } from "../fem/stress.js";
import { Done } from "./done.ts";
import fem from "./fem.js";
import { long, weight } from "./words.ts";

export async function beside(design: Design, older: Design, folders: [string, string]) {
  const r = await against(design, older),
    row = (name: string, was: string, now: string) => was !== now && console.log(`  ${name.padEnd(18)} ${was.padEnd(26)} ${now}`),
    across = (d: Design, v: number[]) => v.map((n) => long(d, n, 1).split(" ")[0]).join(" x ") + (d.inches ? " in" : " mm");
  console.log(`${older.title}, then ${design.title}:`);
  row("parts", `${r.was.parts}`, `${r.now.parts}`);
  row("weight", weight(design, r.was.grams), weight(design, r.now.grams));
  row("overall", across(design, r.was.across), across(design, r.now.across));
  for (const s of r.sizes) row(s.name, s.length ? long(design, s.was) : `${s.was}`, s.length ? long(design, s.now) : `${s.now}`);

  const why = (c: { why: string }) => (c.why ? ` "${c.why}"` : "");
  if (r.checks.length) console.log("\nWhat it has to do");
  for (const { was, now } of r.checks)
    if (was && now) console.log(`  MOVED  ${was.text}, then ${now.text}: ${now.got}${why(now)}`);
    else if (was) console.log(`  GONE   ${was.text}${why(was)}`);
    else console.log(`  NEW    ${now!.text}: ${now!.got}${why(now!)}`);
  if (r.decided.length) console.log("\nDecided since");
  for (const d of r.decided) console.log(`  ${d.by ? `BY ${d.by.toUpperCase()}` : "NOT CONFIRMED"}  ${d.what}${why(d)}`);
  if (r.gone.length) console.log("\nQuestions that are gone. Is each one answered above?");
  for (const q of r.gone) console.log(`  GONE   ${q}`);
  if (r.asked.length) console.log("\nNew questions");
  for (const q of r.asked) console.log(`  OPEN   ${q}`);

  if (
    JSON.stringify([r.was.parts, r.was.grams, r.was.across]) === JSON.stringify([r.now.parts, r.now.grams, r.now.across]) &&
    !r.checks.length
  )
    console.log("  The same size and weight, with the same things to do.");

  // Each part's strength beside what it was, in the models that both have
  for (const name of models(design.folder).filter((n: string) => models(older.folder).includes(n))) {
    console.log("");
    try {
      await fem(["against", folders[0], name, folders[1]]);
    } catch (e) {
      if (!(e instanceof Done)) throw e;
    }
  }
}
