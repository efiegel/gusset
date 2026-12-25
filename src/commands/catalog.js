// Looks things up in the tables that stress models use: materials, bought components, joints and screws.
import { shelf } from "../catalog/shelf.js";
import { SECTIONS } from "../language/sections.ts";
import { Done, quit } from "./done.ts";

export default async function run(args) {
  const words = args.map((w) => w.toLowerCase()),
    lists = shelf();
  const found = Object.values(lists)
    .flatMap((l) => [...l.values()])
    .filter((r) => words.every((w) => `${r.kind} ${r.name} ${r.text}`.toLowerCase().includes(w)));
  if (
    words.some((w) => "sections".startsWith(w) && w.length > 3) ||
    SECTIONS.some((s) => words.length && words.every((w) => s.toLowerCase().includes(w)))
  )
    console.log(
      `Sections, as in section("W8x13"): ${SECTIONS.join(", ")}\nAny size of these works too: "HSS 4x4x1/4" (inches), "SHS 40x40x3" (mm), "L 2x2x1/4", "L 50x50x5".`,
    );
  for (const r of found) console.log(`${r.kind} "${r.name}" (${r.text})${r.source ? `\n    from: ${r.source}` : ""}`);
  if (!found.length) console.log(`Nothing here matches ${words.join(" ")}.`);
  console.log("\nAdd your own as rows like these in NAME.catalog in the design's folder, with the maker's ratings.");
  throw new Done(found.length ? 0 : 1);
}
