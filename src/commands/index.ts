// Every command, by name. Each is a file that's only read when it's asked for.
import { appendFileSync, existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { like } from "../language/parse.ts";
import { altered, knob, typed } from "../altered.ts";
import { openDesign } from "../design.ts";
import { Fault, allOf } from "../language/words.ts";
import { Done } from "./done.ts";

const HELP = `gusset VERB DESIGN ...    A design is a folder of text files, or one assembly in it, by itself: mill/head.asm
                          "gusset guide" says how to write one.

Write
  new DESIGN                  start one
  guide [NAME]                how to write each kind of file
  find WORDS                  materials, sections, bolts, bought parts and formulas, each with its source

Build and look
  build DESIGN                build it: what's wrong, then size and weight
  render DESIGN out.png       a picture (--turn, --up, --only, --size, --samples 2 for a quick one)
  measure DESIGN PART [PART]  one part's faces and frames, what's around it each way, or the gap between two
  fit DESIGN                  what shares room, and whether the bolts fit: as it stands, or --through JOINT. --against OLDER

Work out
  calc DESIGN [NAME]          hand sums: units, free bodies, checks (NAME.calc)
  fem DESIGN [NAME]           the whole of it as beams, plates and joints, under every load (NAME.fem). --look first, --on PART after
  stress DESIGN [NAME]        one part's own shape: how high its stress peaks, and where (NAME.stress). --look first
  need DESIGN [FILE] NAME     how big that size, or how good that guess, must be before each check holds. Without NAME, which of them matter

Decide
  review DESIGN [out.md]      run everything: what fails, what's nearest its limit, what's still open. --against OLDER
  view DESIGN out.html        a page to review it on, with notes to send back

Hand over
  report DESIGN out.md        its report.md, with every figure in {curly brackets} worked out afresh
  parts DESIGN [out.csv]      what to buy, and what to cut
  drawing DESIGN out.pdf      engineering drawings
  export DESIGN out.step      or .stl, or .dxf of a plate or a bent sheet laid flat (--only PART)

--set NAME=VALUE tries another size or guess with any of these, and changes no file.
--pose NAME, or JOINT=30, or SLIDE=2in, works with most of these. build, fem and review are short, and --full gives all of it.
Exit codes: 0 fine, 2 something fails, 1 the command couldn't run.`;

export const FILES: Record<string, string> = {
  fem: "./fem.ts",
  need: "./need.ts",
  new: "./new.ts",
  guide: "./guide.ts",
  build: "./build.ts",
  fit: "./fit.ts",
  measure: "./measure.ts",
  export: "./export.ts",
  calc: "./calc.ts",
  parts: "./parts.ts",
  review: "./review.ts",
  report: "./report.ts",
  stress: "./stress.ts",
  find: "./find.ts",
  view: "../view/view.ts",
  render: "../view/render.ts",
  drawing: "../drawing/drawing.ts",
};

/** With GUSSET_LOG=file, notes each command there, how long it took and why it couldn't run: to see where an agent's time goes. */
export async function run(args: string[]): Promise<number> {
  const from = performance.now(),
    { GUSSET_LOG: log } = process.env;
  const [code, error] = await one(args);
  if (log)
    appendFileSync(
      log,
      `${JSON.stringify({ args, seconds: +((performance.now() - from) / 1000).toFixed(2), code, ...(error && { error }) })}\n`,
    );
  return code;
}
/** Takes --set NAME=VALUE out of any command, and gives it a copy of the design with those in it. */
function changed(args: string[]): string[] {
  const values: Record<string, string> = {},
    rest = [...args];
  for (let i; (i = rest.indexOf("--set")) >= 0;) {
    const [, name, value] = /^([\w.]+)\s*=\s*(.+)$/.exec(rest[i + 1] ?? "") ?? [];
    if (!name) throw new Fault(0, "Write --set NAME=VALUE, for one of the design's sizes or guesses.");
    values[name] = value;
    rest.splice(i, 2);
  }
  if (!Object.keys(values).length) return rest;
  const design = openDesign(rest[0]),
    said = Object.entries(values).map(([k, v]) => `${k} = ${typed(design, knob(design, k), v)}`);
  console.log(`With ${said.join(", ")}, in a copy. The design itself is unchanged.`);
  return [altered(rest[0], values), ...rest.slice(1)];
}
async function one([verb = "help", ...rest]: string[]): Promise<[code: number, error?: string]> {
  try {
    if (["help", "--help", "-h"].includes(verb)) {
      if (!FILES[rest[0]]) return (console.log(HELP), [0]);
      [verb, rest] = [rest[0], ["--help"]];
    }
    if (!FILES[verb])
      throw new Fault(0, `There's no command called ${verb}.${like(verb, Object.keys(FILES))} See them all with: gusset help`);
    // A file of a design is as good as the design and the file's name: calc lift/sizing.calc
    const file = rest[0] ?? "",
      [, name] = /^(.+)\.(?:calc|fem|stress|brief)$/.exec(basename(file)) ?? [];
    if (name && existsSync(file)) rest = [dirname(file), ...(name && !file.endsWith(".brief") ? [name] : []), ...rest.slice(1)];
    rest = changed(rest);
    const { default: command } = await import(FILES[verb]);
    if (rest.some((w) => w === "--help" || w === "-h")) rest = []; // which every command answers with how to use it
    return [(await command(rest)) ?? 0];
  } catch (e) {
    if (e instanceof Done) return [e.code];
    for (const l of allOf(e)) console.log(`ERROR ${l}`);
    if (!(e instanceof Fault) && process.env.GUSSET_TRACE) console.log((e as Error).stack);
    return [1, (e as Error).message];
  }
}
