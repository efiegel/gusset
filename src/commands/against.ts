// A design beside an earlier copy of it: its size and sums first, and then every check that the change moved.
import type { Design } from "../design.ts";
import { against, eased, turned, type Moved } from "../review/against.ts";
import { review } from "../review/review.ts";
import { long, weight } from "./words.ts";

export async function beside(design: Design, older: Design) {
  const r = await against(design, older),
    row = (name: string, was: string, now: string) => was !== now && console.log(`  ${name.padEnd(18)} ${was.padEnd(26)} ${now}`),
    across = (d: Design, v: number[]) => v.map((n) => long(d, n, 1).split(" ")[0]).join(" x ") + (d.inches ? " in" : " mm");
  console.log(`${older.title}, then ${design.title}:`);
  row("parts", `${r.was.parts}`, `${r.now.parts}`);
  row("weight", weight(design, r.was.grams), weight(design, r.now.grams));
  row("overall", across(design, r.was.across), across(design, r.now.across));
  for (const s of r.sizes) row(s.name, s.length ? long(design, s.was) : `${s.was}`, s.length ? long(design, s.now) : `${s.now}`);

  const { checks, turns, moved, still } = turned(await review(older), await review(design)),
    limits = [...r.checks, ...checks],
    why = (c: { why: string }) => (c.why ? ` "${c.why}"` : "");
  if (limits.length) console.log("\nWhat it has to do");
  for (const { was, now } of limits)
    if (was && now)
      console.log(`  ${(eased({ was, now }) ?? "moved").toUpperCase().padEnd(7)} ${was.text}, then ${now.text}: ${now.got}${why(now)}`);
    else if (was) console.log(`  GONE    ${was.text}${why(was)}`);
    else console.log(`  NEW     ${now!.text}: ${now!.got}${why(now!)}`);
  if (r.decided.length) console.log("\nDecided since");
  for (const d of r.decided) console.log(`  ${d.by ? `BY ${d.by.toUpperCase()}` : "NOT CONFIRMED"}  ${d.what}${why(d)}`);
  if (r.gone.length) console.log("\nQuestions that are gone. Is each one answered above?");
  for (const q of r.gone) console.log(`  GONE   ${q}`);
  if (r.asked.length) console.log("\nNew questions");
  for (const q of r.asked) console.log(`  OPEN   ${q}`);

  // Everything that's judged, before and after
  const word = { holds: "HOLDS", fails: "FAILS", unsure: "UNSURE", asks: "" },
    line = ({ file, was, now }: Moved) => `${now.text}: ${was.got}, then ${now.got}${why({ why: now.why ?? "" })}   (${file})`;
  if (turns.length) console.log("\nWhat it turned");
  for (const m of turns) console.log(`  NOW ${word[m.now.says].padEnd(6)} ${line(m)}`);
  if (moved.length) console.log("\nMoved, and says the same as before. The nearest to its limit is first");
  for (const m of moved) console.log(`  ${word[m.now.says].padEnd(6)} ${line(m)}`);
  if ((turns.length || moved.length) && still.length) {
    console.log("\nHand checks that didn't move. Should they have? A number typed in from an earlier answer is out of date now");
    for (const m of still) console.log(`  SAME   ${m.now.text}: ${m.now.got}${why({ why: m.now.why ?? "" })}   (${m.file})`);
  }
  if (!turns.length && !moved.length && !limits.length) console.log("\nNo check gives a different answer.");
}
