// Materials, bought components, and measured joints and screws, by name: gusset's own lists in catalog/, and any NAME.catalog in a design's folder.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { UNITS } from "../language/words.ts";
import { amount } from "./amounts.js";

const OWN = fileURLToPath(new URL("../../catalog/", import.meta.url));
const ROW = /^\s*(material|component|joint|screw)\s+"([^"]+)"\s*\((.*)\)\s*(?:"([^"]*)")?\s*$/;
const STRESS = ["modulus", "yield", "ultimate", "endurance"],
  FORCE = ["radial", "axial"];

/** { materials, components, joints, screws }, each a Map from the name in small letters to a row. A design's own rows win over gusset's. */
export function shelf(folder) {
  const out = { materials: new Map(), components: new Map(), joints: new Map(), screws: new Map() };
  const lists = (from, end) =>
    from && existsSync(from)
      ? readdirSync(from)
          .filter((f) => f.endsWith(end))
          .map((f) => join(from, f))
      : [];
  for (const file of [...lists(OWN, ".catalog"), ...lists(folder, ".catalog")])
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((text, i) => {
        if (!text.replace(/\/\/.*$/, "").trim()) return;
        const m = ROW.exec(text);
        if (!m) throw Error(`${file}:${i + 1} I can't read this row. It should look like: component "NAME" (radial: 10 kN) "source"`);
        const row = { kind: m[1], name: m[2], text: m[3], source: m[4] ?? "" };
        for (const part of m[3].split(/,\s*/)) {
          const [key, value] = part.split(/:\s*/);
          row[key] = STRESS.includes(key)
            ? amount(value, "stress", i + 1)
            : FORCE.includes(key)
              ? amount(value, "force", i + 1)
              : key === "density"
                ? parseFloat(value) * UNITS[value.replace(/^[\d.]+\s*/, "")][1]
                : value;
        }
        out[`${m[1]}s`].set(m[2].toLowerCase(), row);
      });
  return out;
}

/** A model's text with every `joint "NAME"` from the table written out, as in: turns 1..7 kN m/rad */
export function looked(text, { joints }) {
  return text.replace(/\bjoint\s+"([^"]+)"/g, (all, name) => {
    const row = joints.get(name.toLowerCase());
    if (!row)
      throw Error(
        `I don't know a joint "${name}". Known: ${[...joints.values()].map((j) => `"${j.name}"`).join(", ")}. Add yours in NAME.catalog.`,
      );
    return `turns ${row.turns}`;
  });
}
