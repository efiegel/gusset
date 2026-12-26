// The gap between two parts, or one part's faces and frames.
import { matches } from "../language/names.ts";
import { near } from "../assembly/clash.ts";
import { facing } from "../geometry/engine.ts";
import type { Mesh } from "../geometry/solid.ts";
import { add, dot } from "../language/shapes.ts";
import { build, moved, openDesign, readPose } from "../design.ts";
import { quit } from "./done.ts";
import { long, split, spot, weight } from "./words.ts";

const USE = `Use: gusset measure FOLDER PART          its size, weight, faces and frames, where it sits
     gusset measure FOLDER PART PART     the gap between them (--pose JOINT=90)`;

export default async function run(args: string[]) {
  const {
      words: [folder, one, two],
      opt,
    } = split(args, ["pose"], USE),
    design = openDesign(folder),
    built = await build(design, { pose: readPose(design, opt.pose) });
  const find = (n?: string) => {
    const hits = built.bodies.filter((b) => n && matches(n, b.name));
    return hits.length
      ? hits
      : quit(`${n ? `There's no part called ${n}` : "Name a part"}. Parts: ${built.bodies.map((b) => b.name).join(", ")}.`);
  };
  if (two) {
    const [a, b] = [find(one), find(two)],
      names = new Set(a.map((x) => x.name)),
      gaps = (await near({ ...built, bodies: [...new Set([...a, ...b])] }, 1e5, true))
        .filter(({ pair: [p, q] }) => names.has(p) !== names.has(q) || one === two)
        .sort((p, q) => p.gap - q.gap);
    for (const g of gaps.slice(0, 12))
      console.log(`${g.pair.join(" and ")}: ${g.gap < 1e-3 ? "touching" : `${long(design, g.gap, 4)} apart`}`);
    if (gaps.length > 12) console.log(`and ${gaps.length - 12} more pairs, all farther apart`);
    return 0;
  }
  /** How far a flat face reaches in its own x and y, which is what a hole's places are in. */
  const across = (m: Mesh, f: Mesh["faces"][number]) => {
    if (!f.normal) return "";
    const b = facing(f.origin, f.normal),
      P = Array.from(m.indices.subarray(f.first * 3, (f.first + f.count) * 3), (i) =>
        add(Array.from(m.positions.subarray(i * 3, i * 3 + 3)), b.at, -1),
      ),
      own = (d: number[]) => {
        const all = P.map((p) => dot(p, d));
        return [Math.min(...all), Math.max(...all)].map((v) => long(design, v).replace(/ (in|mm)$/, "")).join(" to ");
      };
    return `, x ${own(b.x)} and y ${own(b.y)}`;
  };
  for (const b of find(one).slice(0, 1)) {
    console.log(
      `${b.name} (${b.file}): ${weight(design, b.grams)}, ${b.material ?? "no material"}, center of mass ${spot(design, moved(b.matrix, b.solid.center))}`,
    );
    for (const f of b.mesh!.faces) {
      const o = moved(b.matrix, f.origin),
        way = f.normal ?? f.axis,
        turned =
          way &&
          moved(
            b.matrix,
            f.origin.map((v, k) => v + way[k]),
          ).map((v, k) => +(v - o[k]).toFixed(3));
      console.log(
        `  ${[...new Set(f.from.map((t) => `${t.of}.${t.side !== undefined ? `side(${t.side})` : t.name}`))].join(" + ") || "?"}: ${f.kind}${f.radius ? `, ${long(design, f.radius * 2)} across at ${spot(design, o)}` : ""}${turned ? `, ${f.normal ? "faces" : "along"} [${turned.join(", ")}]` : ""}, ${+(design.inches ? f.area / 645.16 : f.area).toFixed(2)} ${design.inches ? "sq in" : "sq mm"}${across(b.mesh!, f)}`,
      );
    }
    for (const [n, all] of Object.entries(b.frames))
      console.log(`  frame ${n}: ${all.map((f) => spot(design, moved(b.matrix, f.at))).join(", ")}`);
  }
  return 0;
}
