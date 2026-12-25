// Every command, by name. Each is a file that's only read when it's asked for.
import { like } from "../language/parse.ts";
import { Fault } from "../language/words.ts";
import { Done } from "./done.ts";

const HELP = `gusset VERB FOLDER ...     A folder of text files is a design. "gusset guide" says how to write one.

Make
  new FOLDER                      start a design
  build FOLDER                    build it: every part's size and weight, and what's wrong
  catalog [WORDS]                 materials, measured joints and bought parts, with where their figures come from

See
  render FOLDER out.png           a picture (--turn, --up, --only, --size, --samples 2 for a quick one)
  view FOLDER out.html            a page to review it on: strength, reasons, joints, loads, and notes to send back

Fit
  check FOLDER                    which parts share room, as it stands
  check FOLDER --through JOINT    the same along a joint's travel
  check FOLDER --ranges           at the ends of each size's range, and --through JOINT there too
  measure FOLDER PART [PART]      one part's faces and frames, or the gap between two
  tip FOLDER                      how easily it tips over

Hand sums (NAME.calc), before there's a design or beside one
  calc FOLDER [NAME]              work them out: units, free bodies, checks
  handbook [WORDS]                formulas and tables to use in them, each with its source

Strength (NAME.fem)
  look FOLDER                     before solving: where every joint, load and support landed
  fem FOLDER                      solve every load, at both ends of every guess, and judge the checks
  ask FOLDER PART                 everything that acts on one part
  vary FOLDER [GUESS or SIZE]     which one matters
  need FOLDER [GUESS or SIZE]     how good, or how big, it must be
  isolate FOLDER PART             write PART.test: every push on one part, from the stress model
  test FOLDER [NAME]              solve a solid part: how high its stress peaks, and where (NAME.test)

Only when it's asked for
  motion FOLDER                   how a mechanism moves: curves, springs, landings (NAME.motion)

Review (NAME.brief says what it has to do)
  review FOLDER [out.md]          run everything there is, and gather what holds, what fails and what is still open
  against FOLDER OLDER            beside an earlier copy: what grew, which limits moved, which questions went away

Hand over
  parts FOLDER [out.csv]          what to buy, and what to cut each part from
  drawing FOLDER out.pdf          engineering drawings
  export FOLDER out.step          or .stl (--only PART)

--pose JOINT=30, or SLIDE=2in, works with most of these. Exit codes: 0 fine, 2 something fails, 1 the command couldn't run.`;

const FEM = ["fem", "look", "ask", "vary", "need", "isolate"];
const FILES: Record<string, string> = {
  ...Object.fromEntries(FEM.map((v) => [v, "./fem.js"])),
  new: "./new.ts",
  guide: "./guide.ts",
  build: "./build.ts",
  check: "./check.ts",
  measure: "./measure.ts",
  export: "./export.ts",
  calc: "./calc.ts",
  handbook: "./handbook.ts",
  parts: "./parts.ts",
  review: "./review.ts",
  tip: "./tip.js",
  against: "./against.ts",
  test: "./test.ts",
  catalog: "./catalog.js",
  motion: "./motion.js",
  view: "../view/view.js",
  render: "../view/render.js",
  drawing: "../drawing/drawing.js",
};

export async function run([verb = "help", ...rest]: string[]): Promise<number> {
  try {
    if (["help", "--help", "-h"].includes(verb)) return (console.log(HELP), 0);
    if (!FILES[verb])
      throw new Fault(0, `There's no command called ${verb}.${like(verb, Object.keys(FILES))} See them all with: gusset help`);
    const { default: command } = await import(FILES[verb]);
    if (rest.some((w) => w === "--help" || w === "-h")) rest = []; // which every command answers with how to use it
    return (await command(FEM.includes(verb) ? [verb === "fem" ? "solve" : verb, ...rest] : rest)) ?? 0;
  } catch (e) {
    if (e instanceof Done) return e.code;
    console.log(`ERROR ${(e as Error).message}`);
    if (!(e instanceof Fault) && process.env.GUSSET_TRACE) console.log((e as Error).stack);
    return 1;
  }
}
