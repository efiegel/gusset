// Runs everything there is on a design, and gathers what it says for a review.
import { writeFileSync } from "node:fs";
import { openDesign } from "../design.ts";
import { review, type Item } from "../review/review.ts";
import { split, weight } from "./words.ts";

export default async function run(args: string[]) {
  const {
      words: [folder, out],
    } = split(args, [], "Use: gusset review FOLDER [out.md]"),
    design = openDesign(folder),
    r = await review(design),
    real = r.built.bodies.filter((b) => b.part.about.stands === undefined);
  const word: Record<Item["says"], string> = { holds: "HOLDS ", fails: "FAILS ", unsure: "UNSURE", asks: "OPEN  " },
    line = (i: Item) => `${i.text}${i.got ? `: ${i.got}` : ""}${i.why ? ` "${i.why}"` : ""}`,
    plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`,
    head = [
      `${plural(real.length, "part")}, ${weight(
        design,
        real.reduce((s, b) => s + b.grams, 0),
      )}, ${new Date().toISOString().slice(0, 10)}`,
      `${r.fails ? `${r.fails} FAIL` : `Nothing ${r.unseen.length ? "that was checked " : ""}fails`}${r.unsure ? `, ${r.unsure} UNSURE` : ""}. ${r.unseen.length ? `NOT CHECKED: ${r.unseen.join(" and ")}. ` : ""}${r.asks ? `${plural(r.asks, "question")} still open` : "Nothing is left open"}.`,
    ];
  console.log(`${r.title}: ${head.join("\n")}`);
  for (const s of r.sections) {
    if (!s.items.length) continue;
    console.log(`\n${s.title}`);
    for (const i of s.items) console.log(`  ${word[i.says]} ${line(i)}`);
  }
  console.log("\nESTIMATES, not proof. It can only check what's written down.");
  if (out) {
    const mark: Record<Item["says"], string> = { holds: "holds", fails: "**FAILS**", unsure: "**unsure**", asks: "[ ]" };
    writeFileSync(
      out,
      [
        `# ${r.title}: review`,
        ...head,
        ...r.sections.flatMap((s) =>
          s.items.length ? [`## ${s.title}`, s.items.map((i) => `- ${mark[i.says]} ${line(i)}`).join("\n")] : [],
        ),
        "These are estimates, not proof. A review can only check what's written down.",
      ].join("\n\n") + "\n",
    );
    console.log(`Saved ${out}.`);
  }
  return r.fails || r.unsure ? 2 : 0;
}
