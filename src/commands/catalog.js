// Looks things up in the tables that stress models use: materials, bought components, joints and screws.
import { shelf } from "../catalog/shelf.js";
import { Done, quit } from "./done.ts";

export default async function run(args) {
  const words = args.map((w) => w.toLowerCase()),
    lists = shelf();
  const found = Object.values(lists)
    .flatMap((l) => [...l.values()])
    .filter((r) => words.every((w) => `${r.kind} ${r.name} ${r.text}`.toLowerCase().includes(w)));
  for (const r of found) console.log(`${r.kind} "${r.name}" (${r.text})${r.source ? `\n    from: ${r.source}` : ""}`);
  if (!found.length) console.log(`Nothing here matches ${words.join(" ")}.`);
  console.log("\nAdd your own as rows like these in NAME.catalog in the design's folder, with the maker's ratings.");
  throw new Done(found.length ? 0 : 1);
}
