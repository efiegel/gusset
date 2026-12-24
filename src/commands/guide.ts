// Prints a guide. They're plain Markdown files in the guide folder.
import { readFileSync, readdirSync } from "node:fs";
import { quit } from "./done.ts";

const folder = new URL("../../guide/", import.meta.url);

export default async function run([name = "start"]: string[]) {
  const names = readdirSync(folder)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.slice(0, -3));
  if (!names.includes(name)) return quit(`There's no guide called ${name}. Guides: ${names.join(", ")}.`);
  console.log(readFileSync(new URL(`${name}.md`, folder), "utf8"));
  return 0;
}
