// Runs everything there is on a design, and gathers what it says for a review.
import { writeFileSync } from "node:fs";
import { openDesign, stamp, today } from "../design.ts";
import { review, type Item } from "../review/review.ts";
import { beside } from "./against.ts";
import { quit } from "./done.ts";
import { saveJson, split, weight } from "./words.ts";

export default async function run(args: string[]) {
  const {
      words: [folder, out],
      opt,
    } = split(
      args,
      ["against", "json"],
      `Use: gusset review DESIGN [out.md] [--full]      the file has everything in it. --full prints that here too
     gusset review DESIGN --json out.json        the same, for a script
     gusset review DESIGN --against OLDER        beside an earlier copy: what now fails, what moved, and which hand checks didn't`,
      ["full"],
    ),
    design = openDesign(folder);
  if (opt.against && opt.json) quit("--json goes with a review by itself, and not with --against.");
  if (opt.against) return (await beside(design, openDesign(opt.against)), 0);
  const r = await review(design),
    real = r.built.bodies.filter((b) => b.part.about.stands === undefined);
  const word: Record<Item["says"], string> = { holds: "HOLDS ", fails: "FAILS ", unsure: "UNSURE", asks: "OPEN  " },
    line = (i: Item) => `${i.text}${i.got ? `: ${i.got}` : ""}${i.why ? ` "${i.why}"` : ""}`,
    plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`,
    head = [
      `${plural(real.length, "part")}, ${weight(
        design,
        real.reduce((s, b) => s + b.grams, 0),
      )}, ${today()}, design ${stamp(design)}`,
      `${r.fails ? `${r.fails} FAIL` : `Nothing ${r.unseen.length ? "that was checked " : ""}fails`}${r.unsure ? `, ${r.unsure} UNSURE` : ""}. ${r.unseen.length ? `NOT CHECKED: ${r.unseen.join(" and ")}. ` : ""}${r.asks ? `${plural(r.asks, "question")} still open` : "Nothing is left open"}.`,
    ];
  console.log(`${r.title}: ${head.join("\n")}`);
  const all = r.sections.flatMap((s) => s.items.map((i) => ({ ...i, of: s.title, file: s.file }))),
    list = (title: string, items: Item[], show = line) => {
      if (items.length) console.log(`\n${title}\n${items.map((i) => `  ${show(i)}`).join("\n")}`);
    };
  if (opt.full) for (const s of r.sections) list(s.title, s.items, (i) => `${word[i.says]} ${line(i)}`);
  else {
    for (const s of r.sections)
      list(
        s.title,
        s.items.filter((i) => i.says === "fails" || i.says === "unsure"),
        (i) => `${word[i.says]} ${line(i)}`,
      );
    const held = all.filter((i) => i.says === "holds"),
      thin = held.filter((i) => i.room !== undefined).sort((a, b) => a.room! - b.room!);
    list(`HOLDS: ${plural(held.length, "check")}${thin.length > 5 ? ". The five nearest to their limits:" : ""}`, thin.slice(0, 5), (i) => {
      const { of } = i as Item & { of: string };
      return `${line(i)}   (${of.replace(/^[^:]+: /, "")})`;
    });
    const asks = all.filter((i) => i.says === "asks"),
      of = (about?: Item["about"]) => asks.filter((i) => i.about === about);
    list("FOR A PERSON", of());
    list(
      of("guess").length ? `GUESSES. Is each of these right?` : "",
      of("guess"),
      (i) => `${i.text.replace(/(\S+) guesses that (.*)\. Is that right\?/, "$2   ($1)")}${i.why ? ` "${i.why}"` : ""}`,
    );
    if (of("decision").length)
      console.log(`\n${plural(of("decision").length, "decision")} made without a person, with the reasons: --full, or in the brief.`);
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
  const ok = !r.fails && !r.unsure;
  if (opt.json)
    saveJson(opt.json, r.title, ok, {
      design: stamp(design),
      weight: real.reduce((s, b) => s + b.grams, 0),
      fails: r.fails,
      unsure: r.unsure,
      open: r.asks,
      not_checked: r.unseen,
      checks: all.map(({ of: _, text, file, says, ...rest }) => ({ file, says, check: text, ...rest })),
    });
  return ok ? 0 : 2;
}
