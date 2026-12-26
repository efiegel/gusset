// The handbook: formulas and tables, each with its source and an example that the tests run. gusset's own are in handbook/, and a
// design's folder can have more.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderOf } from "../files.ts";
import { parse, type Statement } from "../language/parse.ts";
import { Fault, faultIn } from "../language/words.ts";

type Of<K extends Statement["is"]> = Extract<Statement, { is: K }>;
export type Rule = {
  name: string;
  title: string;
  topic: string;
  source: string;
  takes: Of<"takes">[];
  /** Its lets and what it only holds for, in order. */ steps: (Of<"let"> | Of<"check">)[];
  gives: Of<"gives">[];
  columns: string[];
  rows: Of<"row">[];
  examples: Of<"example">[];
  line: number;
  file: string;
  text: string;
};

const OWN = fileURLToPath(new URL("../../handbook/", import.meta.url));

export function readRules(text: string, file: string): Rule[] {
  // Its rows, such as materials, are read in handbook/shelf.js
  const f = parse(text.replace(/^[ \t]*(?:material|component|joint|screw)\b.*$/gm, "")),
    lines = text.split("\n"),
    out: Rule[] = [];
  if (f.kind !== "handbook") throw new Fault(1, `Start with: handbook "What it's about"`);
  for (const s of f.statements) {
    if (s.is === "rule") {
      out.push({
        ...{ name: s.name, title: s.title, topic: f.title, source: "", line: s.line, file, text: "" },
        ...{ takes: [], steps: [], gives: [], columns: [], rows: [], examples: [] },
      });
      continue;
    }
    const r = out.at(-1);
    if (!r) throw new Fault(s.line, `A handbook's lines come after a rule, as in: rule bearing_life "How long a bearing lasts"`);
    if (s.is === "source") r.source = s.text;
    else if (s.is === "takes") r.takes.push(s);
    else if (s.is === "gives") r.gives.push(s);
    else if (s.is === "columns") r.columns = s.names;
    else if (s.is === "row") r.rows.push(s);
    else if (s.is === "example") r.examples.push(s);
    else if (s.is === "let" || s.is === "check") r.steps.push(s);
    else throw new Fault(s.line, "A rule has source, takes, columns, row, let, check, gives and example lines.");
  }
  out.forEach((r, i) => {
    r.text = lines
      .slice(r.line - 1, (out[i + 1]?.line ?? lines.length + 1) - 1)
      .filter((l) => !/^\s*\/\//.test(l))
      .join("\n")
      .trimEnd();
    if (!r.source) throw new Fault(r.line, `${r.name} has no source. Say where it comes from: source "Shigley, chapter 11"`);
    if (!r.gives.length) throw new Fault(r.line, `${r.name} gives nothing. Add a line such as: gives life = ...`);
  });
  return out;
}

/** Every rule by name. A design's own win over gusset's. */
export function handbook(folder?: string): Map<string, Rule> {
  const out = new Map<string, Rule>();
  for (const from of [OWN, folder && folderOf(folder)])
    for (const f of from && existsSync(from) ? readdirSync(from).filter((n) => n.endsWith(".handbook")) : [])
      try {
        for (const r of readRules(readFileSync(join(from!, f), "utf8"), basename(f))) out.set(r.name, r);
      } catch (e) {
        throw faultIn(f, e);
      }
  return out;
}

/** How a rule is used, as in: bearing_life(load: .., rating: .., speed: ..) */
export const usage = (r: Rule) => `${r.name}(${r.takes.map((t) => `${t.name}: ${t.unit}${t.or ? "?" : ""}`).join(", ")})`;
