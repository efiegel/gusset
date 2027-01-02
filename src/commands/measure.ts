// The gap between two parts, or one part's faces and frames.
import { matches } from "../language/names.ts";
import { around } from "../assembly/around.ts";
import { near } from "../assembly/clash.ts";
import { facing } from "../geometry/engine.ts";
import type { Mesh } from "../geometry/solid.ts";
import { add, dot } from "../language/shapes.ts";
import { build, moved, openDesign, readPose, whole, type Body } from "../design.ts";
import { quit } from "./done.ts";
import { long, saveJson, split, spot, weight } from "./words.ts";

const USE = `Use: gusset measure FOLDER PART          its size, weight, faces and frames, where it sits, and what's around it
     gusset measure FOLDER PART PART     the gap between them (--pose JOINT=90)
     --json out.json writes either for a script, about every part that the name stands for`;

export default async function run(args: string[]) {
  const {
      words: [folder, one, two],
      opt,
    } = split(args, ["pose", "json"], USE),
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
    if (opt.json)
      saveJson(opt.json, design.title, true, { gaps: gaps.map(({ pair, gap }) => ({ parts: pair, gap: gap < 1e-3 ? 0 : gap })) });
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
  /** A face's names, a place on it, and the way that it faces or runs, where the part sits. */
  const placed = (b: Body, f: Mesh["faces"][number]) => {
    const at = moved(b.matrix, f.origin),
      way = f.normal ?? f.axis;
    return {
      names: [...new Set(f.from.map((t) => `${t.of}.${t.side !== undefined ? `side(${t.side})` : t.name}`))],
      at,
      way:
        way &&
        moved(
          b.matrix,
          f.origin.map((v, k) => v + way[k]),
        ).map((v, k) => +(v - at[k]).toFixed(3)),
    };
  };
  for (const b of find(one).slice(0, 1)) {
    console.log(
      `${b.name} (${b.file}): ${weight(design, b.grams)}, ${b.material ?? "no material"}, center of mass ${spot(design, moved(b.matrix, b.solid.center))}`,
    );
    // A welded part moves as one, so what it's welded to isn't in its way
    const called = whole(b) || b.name,
      { low, high, ways, grid } = around(
        built.bodies,
        built.bodies.filter((x) => (whole(x) || x.name) === called),
      );
    if (built.bodies.length > 1) {
      console.log(
        `  ${called} fills ${low.map((v, k) => `${"xyz"[k]} ${long(design, v).replace(/ (in|mm)$/, "")} to ${long(design, high[k])}`).join(", ")}. Slid straight, with all else as it is:`,
      );
      for (const { axis, sign, meets } of ways) {
        const by = meets.filter((m) => !m.gap).map((m) => m.name),
          then = meets.filter((m) => m.gap),
          few = (l: string[], most: number) =>
            l.length > most ? `${l.slice(0, most).join(", ")} and ${l.length - most} more` : l.join(", ");
        console.log(
          `    ${sign > 0 ? "+" : "-"}${"xyz"[axis]}  ${
            [
              ...(by.length ? [`against ${few(by, 4)}`] : []),
              ...(then.length
                ? [
                    `meets ${few(
                      then.map((m) => `${m.name} after ${long(design, m.gap)}`),
                      3,
                    )}`,
                  ]
                : []),
            ].join(". Then ") || "free, all the way out"
          }`.replace("Then meets", "Then it meets"),
        );
      }
      console.log(
        `    Seen along lines ${long(design, grid)} apart, so it can miss a graze finer than that. Bolts and screws that only the assembly names aren't counted.`,
      );
    }
    for (const f of b.mesh!.faces) {
      const { names, at, way } = placed(b, f);
      console.log(
        `  ${names.join(" + ") || "?"}: ${f.kind}${f.radius ? `, ${long(design, f.radius * 2)} across at ${spot(design, at)}` : ""}${way ? `, ${f.normal ? "faces" : "along"} [${way.join(", ")}]` : ""}, ${+(design.inches ? f.area / 645.16 : f.area).toFixed(2)} ${design.inches ? "sq in" : "sq mm"}${across(b.mesh!, f)}`,
      );
    }
    for (const [n, all] of Object.entries(b.frames))
      console.log(`  frame ${n}: ${all.map((f) => spot(design, moved(b.matrix, f.at))).join(", ")}`);
  }
  if (opt.json)
    saveJson(opt.json, design.title, true, {
      parts: find(one).map((b) => ({
        name: b.name,
        file: b.file,
        material: b.material ?? null,
        weight: b.grams,
        center: moved(b.matrix, b.solid.center),
        faces: b.mesh!.faces.map((f) => {
          const { names, at, way } = placed(b, f);
          return {
            names,
            kind: f.kind,
            at,
            ...(f.normal ? { normal: way } : { axis: way }),
            ...(f.radius && { diameter: 2 * f.radius }),
            area: f.area,
          };
        }),
        frames: Object.fromEntries(Object.entries(b.frames).map(([n, all]) => [n, all.map((f) => moved(b.matrix, f.at))])),
      })),
    });
  return 0;
}
