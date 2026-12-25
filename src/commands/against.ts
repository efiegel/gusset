// A design beside an earlier copy of it: the whole of it first, and then each part's strength if both have a stress model.
import { openDesign, type Design } from "../design.ts";
import { against } from "../review/against.ts";
import { models } from "../strength/stress.js";
import { quit } from "./done.ts";
import fem from "./fem.js";
import { long, weight } from "./words.ts";

const USE = `Use: gusset against FOLDER [NAME] OLDER    what grew, which limits moved, which questions went away, and each part's strength in both
NAME is a stress model, if there's more than one.`;

export default async function run(args: string[]) {
  const words = args.slice(0, args.findIndex((a) => a.startsWith("--")) + 1 || undefined).filter((a) => !a.startsWith("--"));
  if (words.length < 2) quit(USE);
  const design = openDesign(words[0]),
    older = openDesign(words.at(-1)!),
    r = await against(design, older),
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
  if (r.gone.length) console.log("\nQuestions that are gone. Who answered them, and what did they say?");
  for (const q of r.gone) console.log(`  GONE   ${q}`);
  if (r.asked.length) console.log("\nNew questions");
  for (const q of r.asked) console.log(`  OPEN   ${q}`);

  if (
    JSON.stringify([r.was.parts, r.was.grams, r.was.across]) === JSON.stringify([r.now.parts, r.now.grams, r.now.across]) &&
    !r.checks.length
  )
    console.log("  The same size and weight, with the same things to do.");

  if (!models(design.folder).length || !models(older.folder).length) return 0;
  console.log("");
  return fem(["against", ...args]);
}
