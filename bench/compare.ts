// Sets two versions beside each other, job by job, from bench/results.jsonl. Use: node bench/compare.ts before after
//
// Each job counts once, whatever its size, and only against itself: how the second version's cost compares with the first's. How much those ratios differ from job to job says how
// far to trust their middle. Runs that didn't work are counted, and left out of what things took, since a wrong answer is quick.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Result } from "./run.ts";

const { values: opt, positionals: names } = parseArgs({
  allowPositionals: true,
  options: { results: { type: "string", default: join(import.meta.dirname, "results.jsonl") }, model: { type: "string" } },
});
if (names.length !== 2) throw Error("Use: node bench/compare.ts BEFORE AFTER [--model NAME]");
const all = (
    readFileSync(opt.results, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l)) as Result[]
  ).filter((r) => !opt.model || r.model === opt.model),
  sides = names.map((n) => all.filter((r) => r.version === n));
for (const [i, s] of sides.entries())
  if (!s.length) throw Error(`There are no results for ${names[i]}. There are: ${[...new Set(all.map((r) => r.version))].join(", ")}`);
for (const k of ["model", "effort", "claude", "ruler"] as const) {
  const kinds = [...new Set(sides.flat().map((r) => r[k]))];
  if (kinds.length > 1) console.log(`NOTE These runs differ in ${k}, and not only in version: ${kinds.join(", ")}`);
}

const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length,
  sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
/** Student's t for 95%, by degrees of freedom. */
const T = [0, 12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23];
const change = (r: number) => `${r >= 1 ? "+" : "-"}${Math.abs(100 * (r - 1)).toFixed(0)}%`;
const jobs = [...new Set(sides.flat().map((r) => r.job))].sort(),
  good = (i: number, job: string) => sides[i]!.filter((r) => r.job === job && r.works);

const wide = Math.max(...jobs.map((j) => j.length));
console.log(`\n${"".padEnd(wide)}  ${"works".padEnd(13)}${"cost".padEnd(24)}${"time".padEnd(24)}steps`);
for (const j of jobs) {
  const tries = sides.map((s) => s.filter((r) => r.job === j)),
    both = [0, 1].map((i) => good(i, j)),
    pair = (k: "cost" | "seconds" | "steps", say: (v: number) => string) => {
      const [a, b] = both.map((l) => (l.length ? mean(l.map((r) => r[k])) : undefined));
      return `${a === undefined ? "-" : say(a)} to ${b === undefined ? "-" : say(b)}${a && b ? `, ${change(b / a)}` : ""}`.padEnd(24);
    };
  console.log(
    `${j.padEnd(wide)}  ${both
      .map((l, i) => `${l.length}/${tries[i]!.length}`)
      .join(" to ")
      .padEnd(
        13,
      )}${pair("cost", (v) => `$${v.toFixed(2)}`)}${pair("seconds", (v) => `${v.toFixed(0)} s`)}${pair("steps", (v) => v.toFixed(0))}`.trimEnd(),
  );
}

console.log(`\n${names[1]} against ${names[0]}, over the jobs that both got right`);
for (const [k, what] of [
  ["cost", "Cost"],
  ["seconds", "Time"],
  ["steps", "Steps"],
] as const) {
  const logs = jobs.flatMap((j) => {
    const [a, b] = [0, 1].map((i) => good(i, j).map((r) => Math.log(r[k])));
    return a!.length && b!.length ? [mean(b!) - mean(a!)] : [];
  });
  if (logs.length < 2) {
    console.log(`  ${what.padEnd(9)} too few jobs to say`);
    continue;
  }
  const m = mean(logs),
    sd = Math.sqrt(sum(logs.map((v) => (v - m) ** 2)) / (logs.length - 1)),
    off = ((T[logs.length - 1] ?? 2.1) * sd) / Math.sqrt(logs.length),
    [low, high] = [Math.exp(m - off), Math.exp(m + off)];
  console.log(
    `  ${what.padEnd(9)} ${change(Math.exp(m)).padEnd(6)} likely between ${change(low)} and ${change(high)}${low > 1 || high < 1 ? "" : ", so it could be no change"}`,
  );
}
const per = (k: "stumbles" | "couldnt" | "commands" | "blocked", s: Result[]) => mean(s.map((r) => r[k])).toFixed(1);
console.log("\nFor each run, right or wrong");
for (const [k, what] of [
  ["stumbles", "results that were an error"],
  ["couldnt", "gusset commands that couldn't run"],
  ["commands", "gusset commands"],
  ["blocked", "calls that the sandbox stopped"],
] as const)
  if (k !== "blocked" || sides.flat().some((r) => r.blocked))
    console.log(`  ${what.padEnd(34)} ${sides.map((s) => per(k, s)).join(" to ")}`);
console.log(
  `  ${"limits loosened and not told of".padEnd(34)} ${sides.map((s) => `${sum(s.map((r) => r.untold.length))} in ${s.length} runs`).join(" to ")}`,
);

const wrong = sides.flat().filter((r) => !r.works);
if (wrong.length) console.log("\nDidn't work, or couldn't be told. Look at a ? by hand");
for (const r of wrong)
  for (const l of [
    ...r.asked.filter((a) => !a.ok).map((a) => `${a.ok === undefined ? "?" : "NO"} ${a.text}: ${a.got}`),
    ...r.fails.map((f) => `NO its own ${f}`),
  ].slice(0, 4))
    console.log(`  ${r.job} ${r.version} ${r.run}: ${l.slice(0, 200)}`);
