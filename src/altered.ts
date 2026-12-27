// A design with other numbers in it. It's a copy in a temporary folder, so every command works on it, and the design's own files stay as they are.
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { params, valueOf, type Param } from "./calc/guess.ts";
import { handbook } from "./calc/rules.ts";
import { Sums } from "./calc/sums.ts";
import { table } from "./calc/table.ts";
import { amount, openDesign, setSize, sizes, type Design } from "./design.ts";
import type { Size } from "./language/part.ts";
import { entryOf, folderOf } from "./files.ts";
import { like, parse } from "./language/parse.ts";
import { show } from "./language/units.ts";
import { within } from "./language/words.ts";

/** One number that can be tried otherwise: a size of a part or an assembly, or a guess or a plain amount in a sheet, a brief or a model. */
export type Knob = { name: string; file: string } & ({ is: "size"; size: Size & { file: string } } | { is: "let"; param: Param });

const SUMS = /\.(calc|brief|fem|stress)$/;
export function knobs(design: Design): Knob[] {
  const folder = folderOf(design.folder),
    start = () => {
      const sums = new Sums(handbook(folder));
      sums.more = (t) => (t.is === "call" ? table(t, folder) : undefined);
      return sums;
    };
  return [
    ...sizes(design).map((s): Knob => ({ is: "size", name: s.name, file: s.file, size: s })),
    ...readdirSync(folder)
      .filter((f) => SUMS.test(f))
      .flatMap((file) =>
        within(file, () =>
          [...params(parse(readFileSync(join(folder, file), "utf8")), start).values()].map((p): Knob => ({
            is: "let",
            name: p.name,
            file,
            param: p,
          })),
        ),
      ),
  ];
}
/** The one that a name means: NAME, or FILE.NAME if several files have it. The main file's own comes first. */
export function knob(design: Design, name: string): Knob {
  const all = knobs(design),
    [own, file] = name.split(".").reverse(),
    some = all.filter((k) => k.name === own && (!file || k.file.split(".")[0] === file)),
    main = file ? [] : some.filter((k) => k.file === design.entry),
    pick = main.length ? main : some,
    full = (k: Knob) => (k.file === design.entry ? k.name : `${k.file.split(".")[0]}.${k.name}`);
  if (!pick.length)
    throw Error(
      `There's no size, guess or plain amount called ${name}.${like(name, [...all.map((k) => k.name), ...all.map(full)])} It has ${
        all
          .filter((k) => k.file === design.entry || k.is === "let")
          .map(full)
          .join(", ") || "none"
      }, and sizes of its parts as PART.SIZE.`,
    );
  if (pick.length > 1) throw Error(`Several files have ${own}: ${pick.map(full).join(", ")}. Say which.`);
  return pick[0];
}

/** An amount as someone typed it, as it's to be written in the file: a bare number is in the unit that's there now, or for a size in its file's own. */
export function typed(design: Design, k: Knob, text: string): string {
  if (k.is === "size") {
    const n = amount(design, k.size, text);
    return written(design, k, n);
  }
  return written(design, k, valueOf(k.param, text).n);
}
/** A number of mm, degrees, or in a sheet of its base units, as it's to be written in the file. */
export function written(design: Design, k: Knob, n: number): string {
  if (k.is === "let") {
    const { from, unit: as } = k.param;
    // rigid is taken as 10,000 times stiffer. A file has no 1.2e7, so that's written out
    return show({ ...from, n: Number.isFinite(n) ? n : from.n * 1e4 }, as).replace(/^\S+e\S+/, (v) =>
      Number(v).toLocaleString("en", { useGrouping: false, maximumSignificantDigits: 4 }),
    );
  }
  const { kind } = k.size;
  if (kind === "length") return design.inches ? `${+(n / 25.4).toPrecision(4)} in` : `${+n.toPrecision(4)} mm`;
  return `${+n.toPrecision(4)}${{ angle: " deg", mass: " g", force: " N" }[kind as string] ?? ""}`;
}

let kept: string | undefined;
/** The same design with these numbers changed, as { arm: "2.2 in", "balance.play": "1.05" }: where its copy is. It's gone when the command ends. */
export function altered(design: string, values: Record<string, string>): string {
  if (!kept) {
    kept = mkdtempSync(join(tmpdir(), "gusset-"));
    process.on("exit", () => rmSync(kept!, { recursive: true, force: true }));
  }
  const from = resolve(folderOf(design)),
    folder = join(mkdtempSync(join(kept, "with-")), basename(from)),
    was = openDesign(design),
    copy = { ...was, files: { ...was.files } };
  cpSync(from, folder, { recursive: true, filter: (f) => f === from || /\.\w+$/.test(f) });
  for (const [name, text] of Object.entries(values)) {
    const k = knob(was, name),
      now = typed(was, k, text);
    if (k.is === "size") setSize(copy, k.file, k.name, now);
    else {
      const file = join(folder, k.file),
        lines = readFileSync(file, "utf8").split("\n"),
        { line, note } = k.param;
      lines[line - 1] = `let ${k.name} = ${now}${note ? ` "${note}"` : ""}`;
      writeFileSync(file, lines.join("\n"));
    }
  }
  for (const [f, text] of Object.entries(copy.files)) if (text !== was.files[f]) writeFileSync(join(folder, f), text);
  const entry = entryOf(design);
  return entry ? join(folder, entry) : folder;
}
