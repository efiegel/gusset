// Solves one part as the solid that it is, for its stress: gusset guide stress.
import { build, openDesign, type Design } from "../design.ts";
import { nameOf, reach } from "../geometry/pick.ts";
import { ready, solids, solve, type Ready, type Result } from "../fem/solid.ts";
import { writeFileSync } from "node:fs";
import { quit } from "./done.ts";
import { allOf, faultIn } from "../language/words.ts";
import { long, split, spot } from "./words.ts";

const USE = `Use: gusset stress DESIGN [NAME]      solve NAME.stress, or every one there is, and judge the checks
     --look                        before solving: the face that each load is on
     --time 200                    seconds that each may take, if 90 wasn't enough for it to settle
     --picture out.png             the part, colored by stress (--mesh draws the mesh too)`;

export default async function run(args: string[]) {
  const {
      words: [folder, only],
      opt,
    } = split(args, ["time", "picture"], USE, ["mesh", "look"]),
    design = openDesign(folder),
    all = solids(folder),
    names = only ? [only.replace(/\.stress$/, "")] : all;
  if (!names.length) quit(`${folder} has no stress file yet. Write one as NAME.stress: see gusset guide stress.`);
  if (opt.picture && names.length > 1) quit(`Name one solid for the picture: ${all.join(", ")}.`);
  if (opt.time && !(+opt.time > 0)) quit("Write --time as a number of seconds.");
  const built = await build(design);
  let code = 0;
  for (const [i, name] of names.entries()) {
    if (i) console.log("");
    try {
      if (opt.look) {
        landed(design, await ready(design, built, name));
        continue;
      }
      const r = await solve(design, built, name, { time: opt.time ? +opt.time : 90 });
      print(design, name, r);
      if (r.verdicts.some((v) => v.ok !== "holds")) code = 2;
      if (opt.picture) {
        const { picture } = await import("../view/stress.ts"),
          worst = r.look.found.reduce((b, f, i, all) => (f.upTo > all[b].upTo ? i : b), 0);
        writeFileSync(
          opt.picture,
          picture(r.look, worst, (v) => shown(design, v), { mesh: !!opt.mesh }),
        );
        console.log(`Wrote ${opt.picture}`);
      }
    } catch (e) {
      for (const l of allOf(faultIn(`${name}.stress`, e))) console.log(`ERROR ${l}`);
      code = 1;
    }
  }
  return code;
}

/** Where every load is, on one line for each. The loads differ from case to case, and their places hardly do. */
function landed(d: Design, { title, body, judges, cases, held, notes }: Ready) {
  console.log(
    `${title}: ${body.name}${judges.length > 1 ? ` (${judges.join(", ")})` : ""}, ${cases.length} case${cases.length === 1 ? "" : "s"}. Nothing was solved.`,
  );
  type Row = { most: number; twist: number; case: string; at: Set<string>; first: string };
  const rows = new Map<string, Row>(),
    faces = (list: number[], at: number[]) =>
      [...new Set(list.map((f) => nameOf(body.mesh, f, reach(body.mesh, f, at).at).replace(/\.near.*/, "")))].join(", ");
  for (const c of cases)
    for (const l of c.loads) {
      const at = l.at ?? reach(body.mesh, l.faces[0], body.solid.center).at,
        turns = !l.force.some(Boolean),
        // One line for each kind of neighbor on a face, however many copies and places there are
        key = `${l.from.replace(/\[\d+\]/g, "").padEnd(20)} ${turns ? "turning it by" : "on"} ${faces(l.faces, at)}`,
        most = Math.hypot(...l.force),
        twist = Math.hypot(...l.moment),
        where = l.at ? spot(d, l.at) : "",
        was = rows.get(key),
        all = (was?.at ?? new Set<string>()).add(where),
        row = { most, twist, case: c.name, at: all, first: `${where && ` at ${where}`}${l.within ? ` within ${long(d, l.within)}` : ""}` };
      rows.set(key, was && was.most + was.twist / 1000 >= most + twist / 1000 ? was : row);
    }
  for (const [key, r] of rows)
    console.log(
      `  ${key}${r.at.size > 1 ? ` in ${r.at.size} places, most` : ""}${r.first}: up to ${d.inches ? `${Math.round(r.most / 4.4482216)} lb` : `${Math.round(r.most)} N`}${r.twist > 1 ? ` and ${d.inches ? `${+(r.twist / 1355.818).toPrecision(3)} ft lb` : `${+(r.twist / 1000).toPrecision(3)} N m`}` : ""}, ${r.case}`,
    );
  if (held.length)
    console.log(
      `  held on ${faces(
        held.map((h) => h.face),
        body.solid.center,
      )}`,
    );
  for (const n of notes) console.log(`NOTE ${n}`);
}

/** A small movement, to three figures. */
const tiny = (d: Design, mm: number) => (d.inches ? `${+(mm / 25.4).toPrecision(3)} in` : `${+mm.toPrecision(3)} mm`);
const shown = (d: Design, v: number) => (d.inches ? `${+(v / 6.89476).toPrecision(3)} ksi` : `${+v.toPrecision(3)} MPa`);

function print(d: Design, name: string, { title, body, look, verdicts, yields, breaks, keep, notes, new: fresh }: Result) {
  const stress = (v: number) => shown(d, v),
    wide = Math.max(...look.found.map((f) => f.name.length)),
    where = (p: number[]) => {
      const near = body.mesh.faces.map((_, i) => ({ i, ...reach(body.mesh, i, p) })).reduce((a, b) => (b.far < a.far ? b : a));
      return `${nameOf(body.mesh, near.i, near.at).replace(/\.near.*/, "")} ${spot(d, p)}`;
    };
  console.log(
    `${title}: ${body.name}, ${body.material} yields at ${stress(yields)}${breaks && verdicts.some((v) => v.kind === "breaking") ? ` and breaks at ${stress(breaks)}` : ""}${keep < 1 ? `, of which ${+(keep * 100).toFixed(1)}% is counted` : ""}`,
  );
  // With many cases, only the hardest are worth reading
  const hardest = [...look.found].sort((a, b) => b.upTo - a.upTo).slice(0, look.found.length > 6 ? 4 : 6),
    rest = look.found.length - hardest.length;
  for (const f of look.found) {
    if (!hardest.includes(f)) continue;
    console.log(
      `  ${f.name.padEnd(wide)}  ${stress(f.peak)} at ${where(f.at)}  ${f.settled ? "settled" : `NOT SETTLED, could be ${stress(f.upTo)}`}: ${f.rounds.map((v) => stress(v).split(" ")[0]).join(" > ")}`,
    );
    if (f.moves) console.log(`  ${"".padEnd(wide)}  its loads move ${tiny(d, f.moves)}`);
    if (f.corner)
      console.log(
        `  ${"".padEnd(wide)}  and ${stress(f.corner.reads)} by a sharp corner at ${where(f.corner.at)}. Nothing within ${tiny(d, f.corner.within)} of one is counted: in it, a finer mesh always reads more`,
      );
  }
  const under = Math.max(...look.found.map((f) => f.clamped));
  if (under > 0)
    console.log(`  under the bolts' washers, up to ${stress(under)}: not counted here, since bolts() judges what they do to the metal`);
  if (rest)
    console.log(
      `  and ${rest} more cases, none above ${stress(Math.max(...look.found.filter((f) => !hardest.includes(f)).map((f) => f.upTo)))}`,
    );
  const asks = (v: Result["verdicts"][number]) => (v.kind === "moves" ? `moves() < ${tiny(d, v.limit)}` : `${v.kind}() > ${v.limit}`);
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
