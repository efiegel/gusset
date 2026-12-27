// Looks things up: materials, sections, bolts, bought parts, joints, and the formulas and tables that a calc sheet can use, each with its source.
import { existsSync } from "node:fs";
import { proven } from "../calc/calc.ts";
import { handbook, usage } from "../calc/rules.ts";
import { shelf } from "../handbook/shelf.ts";
import { filled } from "../fem/measure.ts";
import { SECTIONS, section } from "../language/sections.ts";
import { edgesOf } from "../language/shapes.ts";
import { quit } from "./done.ts";

const USE = `Use: gusset find [DESIGN] WORDS      as in: gusset find rod end M8, gusset find "HSS 4x4x1/4", gusset find bearing
     gusset find material             every one of a kind: material, section, component, joint, screw or formula
With a DESIGN, its own .handbook files too, and its formulas are tried on their examples.`;

export default async function run(args: string[]): Promise<number> {
  const folder = args[0] && existsSync(args[0]) ? args.shift() : undefined;
  if (!args.length && !folder) return quit(USE);
  const words = args.map((w) => w.toLowerCase().replace(/^formulas$/, "formula")),
    fits = (text: string) => words.every((w) => text.toLowerCase().includes(w)),
    found = Object.values(shelf(folder))
      .flatMap((l) => [...l.values()])
      .filter((r) => fits(`${r.kind} ${r.name} ${r.text} ${r.source}`)),
    all = handbook(folder),
    exact = all.get(words.join("_")),
    titled = [...all.values()].filter((r) => fits(`formula table ${r.name} ${r.title} ${r.topic} ${r.source}`)),
    rules = exact ? [exact] : titled.length || found.length ? titled : [...all.values()].filter((r) => fits(r.text)); // Acme is only in the notes
  const about = (list: string[]) => words.some((w) => w.length > 3 && list.some((l) => l.startsWith(w))),
    known: string[] = [];
  if (
    about(["sections", "tubes", "tubing", "beams"]) ||
    SECTIONS.some((s) => words.length && words.every((w) => s.toLowerCase().includes(w)))
  )
    known.push(
      `Sections, as in section("W8x13"): ${SECTIONS.join(", ")}\nAny size of these works too: "HSS 4x4x1/4" (inches), "SHS 40x40x3" (mm), "L 2x2x1/4", "L 50x50x5".`,
    );
  if (about(["bolts", "screws", "nuts", "threads"]))
    known.push(
      'Bolts go by their names, and need no row: "M8 8.8", "1/2-13 grade 5", "#10-24 grade 2". Their areas and strengths are built in, and gusset parts gives nuts and torques.',
    );
  const name = args.join(" "),
    one = section(name);
  if (one) {
    const c = filled(edgesOf(one))!,
      metric = /^(SHS|IPE|HEA|UPN|L \d{2})/i.test(name),
      n = (v: number, k: number) => `${+(v / (metric ? 1 : 25.4) ** k).toPrecision(3)} ${metric ? "mm" : "in"}${k > 1 ? k : ""}`,
      points = c.edges.flat(),
      [w, h] = [0, 1].map((k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k]))),
      heavy = c.A * 0.00785; // kg for each meter of steel
    known.unshift(
      `section("${name}"): ${n(w, 1)} wide and ${n(h, 1)} high. A ${n(c.A, 2)}, I ${n(c.vv, 4)} standing up and ${n(c.uu, 4)} lying flat, ${metric ? `${+heavy.toPrecision(3)} kg/m` : `${+(heavy * 0.672).toPrecision(3)} lb/ft`} in steel`,
    );
  }
  for (const k of known) console.log(k);
  for (const r of found) console.log(`${r.kind} "${r.name}" (${r.text})${r.source ? `\n    from: ${r.source}` : ""}`);
  if (rules.length && rules.length <= 3) for (const r of rules) console.log(`${r.text}\n`);
  else
    for (const topic of new Set(rules.map((r) => r.topic))) {
      console.log(topic);
      for (const r of rules.filter((o) => o.topic === topic)) console.log(`  ${usage(r)}\n      ${r.title}`);
    }
  // A design's own formulas are only as good as their examples, so try them
  let bad = 0;
  if (folder)
    for (const r of rules)
      for (const p of proven(r, all))
        if (!p.ok) {
          bad++;
          console.log(`WRONG ${p.text}`);
        }
  const some = found.length + known.length + rules.length;
  if (!some)
    console.log(
      `Nothing here fits "${words.join(" ")}". Fewer words find more: gusset find material, or section, component, joint, screw, formula.\nAdd your own in NAME.handbook in the design's folder, with where the figures come from: gusset guide calc`,
    );
  return bad ? 2 : some ? 0 : 1;
}
