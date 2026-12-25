// Looks up the handbook: formulas and tables that a calc sheet can use by name.
import { existsSync } from "node:fs";
import { handbook, usage } from "../hand/rules.ts";
import { proven } from "../hand/calc.ts";

export default async function run(args: string[]) {
  const folder = args[0] && existsSync(args[0]) ? args[0] : undefined,
    words = args.slice(folder ? 1 : 0).map((w) => w.toLowerCase()),
    all = handbook(folder),
    rules = [...all.values()],
    found = all.has(words.join("_"))
      ? [all.get(words.join("_"))!]
      : rules.filter((r) => words.every((w) => `${r.name} ${r.title} ${r.topic} ${r.source}`.toLowerCase().includes(w)));
  if (words.length && found.length <= 4) for (const r of found) console.log(`${r.text}\n`);
  else
    for (const topic of new Set(found.map((r) => r.topic))) {
      console.log(topic);
      for (const r of found.filter((o) => o.topic === topic)) console.log(`  ${usage(r)}\n      ${r.title}`);
    }
  if (!found.length)
    console.log(`Nothing here matches ${words.join(" ")}. Put the formula in the calc sheet, or in NAME.handbook if it'll be used again.`);
  // A design's own rules are only as good as their examples, so try them
  let bad = 0;
  if (folder)
    for (const r of rules.filter((r) => found.includes(r)))
      for (const p of proven(r, all))
        if (!p.ok) {
          bad++;
          console.log(`WRONG ${p.text}`);
        }
  return bad ? 2 : found.length ? 0 : 1;
}
