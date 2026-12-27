// A report in Markdown, with its figures worked out from the design: {sums.load} in the text becomes 540 lb.
import { open, together } from "../calc/calc.ts";
import { build, type Design } from "../design.ts";
import { Fault } from "../language/words.ts";
import { review, type Item } from "./review.ts";

const FIGURE = /\{([^{}\n]+)\}/g,
  WORD: Record<Item["says"], string> = { holds: "holds", fails: "**fails**", unsure: "**unsure**", asks: "open" };

/** `{review}` on a line of its own becomes the whole list of checks. Anything else in brackets is a sum, as on a calc sheet. */
export async function filled(design: Design, text: string): Promise<string> {
  const built = await build(design),
    lines = text.split("\n"),
    wants = lines.flatMap((l, i) => [...l.matchAll(FIGURE)].flatMap(([, sum]) => (sum === "review" ? [] : [{ sum, line: i + 1 }]))),
    got = new Map<string, string>();
  if (wants.length) {
    // Each on the same line of a sheet as of the report, so that a fault says where it is
    const sheet = ['calc "Report"', ...wants.map(({ sum }, k) => `let figure_${k} = ${sum}`)].join("\n");
    try {
      const { guesses, at } = await open(design.folder, "report", built, [], false, "calc", sheet),
        names = guesses.map((g) => g.name),
        { rows } = together(
          Array.from({ length: 2 ** names.length }, (_, k) => at((g) => ((k >> names.indexOf(g)) & 1 ? "high" : "low"))),
          names,
          "report",
        );
      for (const r of rows) if (r.is === "sum") got.set(r.name, r.got);
    } catch (e) {
      const at = e instanceof Fault ? wants[e.line - 2] : undefined;
      if (at) throw new Fault(at.line, `{${at.sum}}: ${(e as Fault).message.replace(/^In .*?line \d+: /, "")}`);
      throw e;
    }
  }
  let k = 0;
  const done = lines.map((l) => l.replace(FIGURE, (all, sum) => (sum === "review" ? all : got.get(`figure_${k++}`)!)));
  if (!lines.some((l) => l.includes("{review}"))) return done.join("\n");
  const { sections } = await review(design),
    rows = sections.flatMap((s) => s.items).filter((i) => i.says !== "asks"),
    table = [
      "| | Check | Result |",
      "|---|---|---|",
      ...rows.map((i) => `| ${WORD[i.says]} | ${i.why ? `${i.why} (${i.text})` : i.text} | ${i.got ?? ""} |`),
    ];
  return done.map((l) => l.replace("{review}", table.join("\n"))).join("\n");
}
