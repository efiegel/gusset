// Fills in a design's report, with figures that are worked out now.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDesign } from "../design.ts";
import { within } from "../language/words.ts";
import { filled } from "../review/report.ts";
import { quit } from "./done.ts";
import { split } from "./words.ts";

export default async function run(args: string[]) {
  const {
      words: [folder, out],
    } = split(
      args,
      [],
      `Use: gusset report DESIGN out.md      fills in DESIGN/report.md. Put its figures in curly brackets, as in {sums.load}: see gusset guide review`,
    ),
    from = join(folder, "report.md");
  if (!out) quit("Say where to save it: gusset report DESIGN out.md");
  if (!existsSync(from))
    quit(`There's no report.md in ${folder}. Write it there, with its figures in curly brackets: see gusset guide review`);
  const text = await within("report.md", () => filled(openDesign(folder), readFileSync(from, "utf8")));
  writeFileSync(out, text);
  console.log(`Saved ${out}.`);
  return 0;
}
