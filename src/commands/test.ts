// Tests a solid part's strength: gusset guide solid.
import { build, openDesign, type Design } from "../design.ts";
import { nameOf, reach } from "../geometry/pick.ts";
import { runTest, tests, type Result } from "../strength/bench.ts";
import { writeFileSync } from "node:fs";
import { quit } from "./done.ts";
import { split, spot } from "./words.ts";

const USE = `Use: gusset test FOLDER [NAME]      solve NAME.test, or every test there is, and judge the checks
     --time 200                    seconds that each may take, if 90 wasn't enough for it to settle
     --picture out.png             the part, colored by stress (--mesh draws the mesh too)`;

export default async function run(args: string[]) {
  const {
      words: [folder, only],
      opt,
    } = split(args, ["time", "picture"], USE, ["mesh"]),
    design = openDesign(folder),
    all = tests(folder),
    names = only ? [only.replace(/\.test$/, "")] : all;
  if (!names.length)
    quit(
      `${folder} has no tests yet. Write one as NAME.test (gusset guide solid), or get a part's loads from the stress model: gusset isolate ${folder} PART`,
    );
  if (opt.picture && names.length > 1) quit(`Name one test for the picture: ${all.join(", ")}.`);
  if (opt.time && !(+opt.time > 0)) quit("Write --time as a number of seconds.");
  const built = await build(design);
  let code = 0;
  for (const [i, name] of names.entries()) {
    if (i) console.log("");
    try {
      const r = await runTest(design, built, name, { time: opt.time ? +opt.time : 90 });
      print(design, name, r);
      if (r.verdicts.some((v) => v.ok !== "holds")) code = 2;
      if (opt.picture) {
        const { picture } = await import("../view/stress.ts"),
          hardest = r.look.found.reduce((b, f, i, all) => (f.upTo > all[b].upTo ? i : b), 0);
        writeFileSync(
          opt.picture,
          picture(r.look, hardest, (v) => shown(design, v), { mesh: !!opt.mesh }),
        );
        console.log(`Wrote ${opt.picture}`);
      }
    } catch (e) {
      const { line, message } = e as Error & { line?: number };
      console.log(`ERROR ${name}.test${line ? `:${line}` : ""} ${message}`);
      code = 1;
    }
  }
  return code;
}

/** A small movement, to three figures. */
const tiny = (d: Design, mm: number) => (d.inches ? `${+(mm / 25.4).toPrecision(3)} in` : `${+mm.toPrecision(3)} mm`);
const shown = (d: Design, v: number) => (d.inches ? `${+(v / 6.89476).toPrecision(3)} ksi` : `${+v.toPrecision(3)} MPa`);

function print(d: Design, name: string, { test, body, look, verdicts, yields, breaks, keep, notes, new: fresh }: Result) {
  const stress = (v: number) => shown(d, v),
    wide = Math.max(...look.found.map((f) => f.name.length)),
    where = (p: number[]) => {
      const near = body.mesh.faces.map((_, i) => ({ i, ...reach(body.mesh, i, p) })).reduce((a, b) => (b.far < a.far ? b : a));
      return `${nameOf(body.mesh, near.i, near.at).replace(/\.near.*/, "")} ${spot(d, p)}`;
    };
  console.log(
    `${test.title}: ${body.name}, ${body.material} yields at ${stress(yields)}${breaks && verdicts.some((v) => v.kind === "breaking") ? ` and breaks at ${stress(breaks)}` : ""}${keep < 1 ? `, of which ${+(keep * 100).toFixed(1)}% is counted` : ""}`,
  );
  for (const f of look.found) {
    console.log(
      `  ${f.name.padEnd(wide)}  ${stress(f.peak)} at ${where(f.at)}  ${f.settled ? "settled" : `NOT SETTLED, could be ${stress(f.upTo)}`}: ${f.rounds.map((v) => stress(v).split(" ")[0]).join(" > ")}`,
    );
    if (f.moves) console.log(`  ${"".padEnd(wide)}  its loads move ${tiny(d, f.moves)}`);
    if (f.corner)
      console.log(
        `  ${"".padEnd(wide)}  and ${stress(f.corner.reads)} right in a sharp corner at ${where(f.corner.at)}, which only grows with a finer mesh`,
      );
  }
  const asks = (v: Result["verdicts"][number]) => (v.kind === "moves" ? `moves < ${tiny(d, v.limit)}` : `${v.kind} >= ${v.limit}`);
  for (const kind of new Set(verdicts.map(asks))) {
    const mine = verdicts.filter((v) => asks(v) === kind),
      worst = mine.reduce((a, b) => (b.factor < a.factor ? b : a)),
      ok = (["fails", "unsure", "holds"] as const).find((k) => mine.some((v) => v.ok === k))!;
    console.log(
      `${ok === "holds" ? "HOLDS " : ok === "fails" ? "FAILS " : "UNSURE"} ${kind}: ${worst.ok === "unsure" ? `${worst.factor.toPrecision(2)} to ${worst.most.toPrecision(2)}` : worst.kind === "moves" ? tiny(d, worst.limit / worst.factor) : worst.factor.toPrecision(3)}${mine.length > 1 ? `, in "${worst.case}"` : ""}`,
    );
  }
  for (const n of notes) console.log(`NOTE ${n}`);
  if (look.why) console.log(`It stopped early: ${look.why}.${/time/.test(look.why) ? " Give it longer with --time." : ""}`);
  console.log(`${look.tets.toLocaleString("en")} tets, ${fresh ? `${look.seconds.toFixed(1)} s` : "solved before"}`);
}
