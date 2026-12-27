// The handbook's rows: materials, bought components, and measured joints and screws, by name. gusset's own are in handbook/, and a design's folder can have more.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderOf } from "../files.ts";
import { unit } from "../language/units.ts";

type Kind = "material" | "component" | "joint" | "screw";
type Figure = "modulus" | "yield" | "ultimate" | "endurance" | "radial" | "axial" | "density";
/** One row: its figures in MPa, N or g/mm3, and the rest as it's written. What nothing here asks for by name is only in `text`. */
export type Row = { kind: Kind; name: string; text: string; source: string } & Partial<Record<Figure, number>> & {
    /** How stiff a joint is, and what it takes to break. */ turns?: string;
    breaks?: string;
    /** What a rating counts on. */ basis?: string;
    /** How many times `endurance` is for. */ cycles?: string;
  };
export type Shelf = Record<`${Kind}s`, Map<string, Row>>;

const OWN = fileURLToPath(new URL("../../handbook/", import.meta.url));
const ROW = /^\s*(material|component|joint|screw)\s+"([^"]+)"\s*\((.*)\)\s*(?:"([^"]*)")?\s*$/;
/** What each figure is multiplied by, from SI, to be in MPa, N or g/mm3. */
const SCALE: Record<Figure, number> = { modulus: 1e-6, yield: 1e-6, ultimate: 1e-6, endurance: 1e-6, radial: 1, axial: 1, density: 1e-6 };
const isFigure = (key: string): key is Figure => key in SCALE;

/** { materials, components, joints, screws }, each a Map from the name in small letters to a row. A design's own rows win over gusset's. */
export function shelf(folder?: string): Shelf {
  const out: Shelf = { materials: new Map(), components: new Map(), joints: new Map(), screws: new Map() };
  const lists = (from: string | undefined, end: string) =>
    from && existsSync(from)
      ? readdirSync(from)
          .filter((f) => f.endsWith(end))
          .map((f) => join(from, f))
      : [];
  for (const file of [...lists(OWN, ".handbook"), ...lists(folder && folderOf(folder), ".handbook")])
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((text, i) => {
        if (!/^\s*(material|component|joint|screw)\b/.test(text)) return;
        const m = ROW.exec(text);
        if (!m) throw Error(`${file}:${i + 1} I can't read this row. It should look like: component "NAME" (radial: 10 kN) "source"`);
        const kind = m[1] as Kind, // as ROW says
          row: Row & Record<string, string | number | undefined> = { kind, name: m[2], text: m[3], source: m[4] ?? "" };
        for (const part of m[3].split(/,\s*/)) {
          const [key, value] = part.split(/:\s*/);
          const [, n, u] = /^([\d.]+)\s*(.*)$/.exec(value) ?? [];
          if (!isFigure(key)) row[key] = value;
          else if (n) row[key] = +n * unit(u, i + 1).n * SCALE[key];
          else throw Error(`${file}:${i + 1} I can't read ${key} in this row. Write a number and its unit, as in: density: 7850 kg/m3`);
        }
        out[`${kind}s` as const].set(m[2].toLowerCase(), row);
      });
  return out;
}
