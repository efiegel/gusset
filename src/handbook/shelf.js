// The handbook's rows: materials, bought components, and measured joints and screws, by name. gusset's own are in handbook/, and a design's folder can have more.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderOf } from "../files.ts";
import { unit } from "../language/units.ts";

const OWN = fileURLToPath(new URL("../../handbook/", import.meta.url));
const ROW = /^\s*(material|component|joint|screw)\s+"([^"]+)"\s*\((.*)\)\s*(?:"([^"]*)")?\s*$/;
/** What each figure is multiplied by, from SI, to be in MPa, N or g/mm3. */
const SCALE = { modulus: 1e-6, yield: 1e-6, ultimate: 1e-6, endurance: 1e-6, radial: 1, axial: 1, density: 1e-6 };

/** { materials, components, joints, screws }, each a Map from the name in small letters to a row. A design's own rows win over gusset's. */
export function shelf(folder) {
  const out = { materials: new Map(), components: new Map(), joints: new Map(), screws: new Map() };
  const lists = (from, end) =>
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
        const row = { kind: m[1], name: m[2], text: m[3], source: m[4] ?? "" };
        for (const part of m[3].split(/,\s*/)) {
          const [key, value] = part.split(/:\s*/);
          const [, n, u] = /^([\d.]+)\s*(.*)$/.exec(value) ?? [];
          row[key] = key in SCALE ? n * unit(u, i + 1).n * SCALE[key] : value;
        }
        out[`${m[1]}s`].set(m[2].toLowerCase(), row);
      });
  return out;
}
