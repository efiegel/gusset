// Scores a design against a benchmark's checks, which whoever designed it never saw. Use: node bench/score.ts scissor-lift FOLDER [commands.log]
import { matches } from "../src/language/names.ts";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clashes, loose } from "../src/assembly/clash.ts";
import { troubles } from "../src/assembly/bolts.ts";
import { build, openDesign, type Built } from "../src/design.ts";
import { judge } from "../src/review/brief.ts";
import { review } from "../src/review/review.ts";

const [task, given, log] = process.argv.slice(2),
  home = new URL(`./${task}/`, import.meta.url).pathname,
  folder = join(mkdtempSync(join(tmpdir(), "gusset-bench-")), "design");
if (!task || !given || !existsSync(home)) throw Error("Use: node bench/score.ts TASK FOLDER [commands.log]");
cpSync(given, folder, { recursive: true });
const design = openDesign(folder),
  rows: [ok: boolean, text: string][] = [],
  row = (ok: boolean, text: string) => rows.push([ok, text]);

const drawn = await build(design),
  lift = drawn.joints.find((j) => /(^|\.)lift$/.test(j.name)),
  [low, high] = lift?.limit ?? [0, 0];
row(!drawn.problems.length, `builds${drawn.problems.length ? `, with ${drawn.problems.length} problems: ${drawn.problems[0]}` : ""}`);
row(!!lift?.limit, "has a joint called lift, with limits");

/** The design with its lift so far up its travel, whichever way that goes. */
const at = (share: number) => (lift?.limit ? build(design, { pose: { [lift.name]: low + (high - low) * share } }) : Promise.resolve(drawn));
const tops = drawn.bodies.filter((b) => matches("table", b.name) || /^table\./.test(b.name)).map((b) => b.name),
  top = async (b: Built) => {
    const all = b.bodies
      .filter((o) => tops.includes(o.name))
      .flatMap((o) =>
        [...o.mesh.positions].flatMap((_, i, p) =>
          i % 3 ? [] : [o.matrix[2] * p[i] + o.matrix[6] * p[i + 1] + o.matrix[10] * p[i + 2] + o.matrix[14]],
        ),
      );
    return all.reduce((m, v) => Math.max(m, v), -Infinity);
  };
row(!!tops.length, "has a part called table");
const ends = [await at(0), await at(1)],
  [down, up] = (await top(ends[0])) <= (await top(ends[1])) ? ends : ends.toReversed();
for (const f of readdirSync(home).filter((f) => f.endsWith(".brief"))) {
  const name = f.slice(0, -6);
  writeFileSync(join(folder, `bench-${f}`), readFileSync(join(home, f), "utf8").replaceAll("TABLE", tops.join(", ")));
  try {
    const b = await judge(design, { any: drawn, lowest: down, highest: up }[name]!, `bench-${name}`);
    for (const c of b.checks) row(c.ok, `${name}: ${c.text}, ${c.got}`);
  } catch (e) {
    row(false, `${name}: ${(e as Error).message}`);
  }
}
const hits = new Set<string>();
for (let i = 0; i <= 8; i++) {
  const b = await at(i / 8);
  for (const c of await clashes(b)) hits.add(c.pair.join(" and "));
  for (const p of b.problems) hits.add(p);
}
row(!hits.size, `nothing in the way over its travel${hits.size ? `: ${[...hits].slice(0, 4).join("; ")}, ${hits.size} in all` : ""}`);
const adrift = [...(await loose(drawn)).map((l) => l.name), ...troubles(drawn, (v) => v.toFixed(1)).map((t) => t.text)];
row(!adrift.length, `every weld and bolt meets something${adrift.length ? `: ${adrift.slice(0, 3).join("; ")}` : ""}`);

// Its own checks, without ours
for (const f of readdirSync(home).filter((f) => f.endsWith(".brief"))) writeFileSync(join(folder, `bench-${f}`), 'brief "-"');
const r = await review(design);
row(!r.fails && !r.unsure, `its own review: ${r.fails} fail, ${r.unsure} unsure, ${r.asks} open`);
row(!r.unseen.includes("its strength"), "its strength was looked at");
const unjudged = r.unseen.find((u) => u.startsWith("the strength of"));
const files = readdirSync(given, { recursive: true }).map(String);
row(
  files.some((f) => f.endsWith(".pdf")),
  "has drawings",
);

console.log(rows.map(([ok, text]) => `${ok ? "yes" : "NO "}  ${text}`).join("\n"));
console.log(
  `${rows.filter(([ok]) => ok).length} of ${rows.length}. ${drawn.bodies.length} parts, ${(r.built.bodies.reduce((s, b) => s + b.grams, 0) / 453.592).toFixed(0)} lb with stand-ins${unjudged ? `. Not judged: ${unjudged}` : ""}`,
);
if (log) {
  const runs = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { args: string[]; seconds: number; code: number }),
    verbs = [...new Set(runs.map((o) => o.args[0] ?? "help"))].map((v) => [v, runs.filter((o) => (o.args[0] ?? "help") === v)] as const);
  console.log(
    `\n${runs.length} commands, ${runs.reduce((s, o) => s + o.seconds, 0).toFixed(0)} s in gusset, ${runs.filter((o) => o.code === 1).length} that couldn't run`,
  );
  for (const [v, l] of verbs.sort((a, b) => b[1].length - a[1].length))
    console.log(`  ${v.padEnd(10)} ${String(l.length).padStart(3)}  ${l.reduce((s, o) => s + o.seconds, 0).toFixed(0)} s`);
}
