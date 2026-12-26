// Every command, by name. Each is a file that's only read when it's asked for.
import { appendFileSync, existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { like } from "../language/parse.ts";
import { Fault } from "../language/words.ts";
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
  measure DESIGN PART [PART]  one part's faces and frames, or the gap between two
  fit DESIGN                  what shares room, and whether the bolts fit: as it stands, --through JOINT, --ranges

Work out
  calc DESIGN [NAME]          hand sums: units, free bodies, checks (NAME.calc)
  fem DESIGN [NAME]           the whole of it as beams, plates and joints, under every load (NAME.fem). --look first, --on PART after
  solid DESIGN [NAME]         one part's own shape: how high its stress peaks, and where (NAME.solid). --look first
  need DESIGN [NAME]          which guess matters, and how good it, or how big a size, must be before each check holds

Decide
  review DESIGN [out.md]      run everything: what fails, what's nearest its limit, what's still open. --against OLDER
  view DESIGN out.html        a page to review it on, with notes to send back

Hand over
  parts DESIGN [out.csv]      what to buy, and what to cut
  drawing DESIGN out.pdf      engineering drawings
  export DESIGN out.step      or .stl, or .dxf of a plate or a bent sheet laid flat (--only PART)

--pose NAME, or JOINT=30, or SLIDE=2in, works with most of these. build, fem and review are short, and --full gives all of it.
Exit codes: 0 fine, 2 something fails, 1 the command couldn't run.`;

const FEM = ["fem", "need"];
export const FILES: Record<string, string> = {
  ...Object.fromEntries(FEM.map((v) => [v, "./fem.js"])),
  new: "./new.ts",
  guide: "./guide.ts",
  build: "./build.ts",
  fit: "./fit.ts",
  measure: "./measure.ts",
  export: "./export.ts",
  calc: "./calc.ts",
  parts: "./parts.ts",
  review: "./review.ts",
  solid: "./solid.ts",
  find: "./find.js",
  view: "../view/view.js",
  render: "../view/render.js",
  drawing: "../drawing/drawing.js",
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
      [, name] = /^(.+)\.(?:calc|fem|solid|brief)$/.exec(basename(file)) ?? [];
    if (name && existsSync(file)) rest = [dirname(file), ...(name && !file.endsWith(".brief") ? [name] : []), ...rest.slice(1)];
    const { default: command } = await import(FILES[verb]);
    if (rest.some((w) => w === "--help" || w === "-h")) rest = []; // which every command answers with how to use it
    return [(await command(FEM.includes(verb) ? [verb === "fem" ? "solve" : verb, ...rest] : rest)) ?? 0];
  } catch (e) {
    if (e instanceof Done) return [e.code];
    console.log(`ERROR ${(e as Error).message}`);
    if (!(e instanceof Fault) && process.env.GUSSET_TRACE) console.log((e as Error).stack);
    return [1, (e as Error).message];
  }
}
