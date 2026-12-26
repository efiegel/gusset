// Builds a design, and says what's in it: every part's size and weight.
import { build, openDesign, readPose } from "../design.ts";
import { alike, long, split, weight } from "./words.ts";

export default async function run(args: string[]) {
  const {
      words: [folder],
      opt,
    } = split(
      args,
      ["pose"],
      "Use: gusset build FOLDER [--pose JOINT=90] [--full]\nEach part or assembly has one line. --full gives every piece its own, with its size.",
      ["full"],
    ),
    design = openDesign(folder),
    built = await build(design, { pose: readPose(design, opt.pose) });
  const size = (b: (typeof built.bodies)[0]) => b.solid.high.map((v, k) => v - b.solid.low[k]);
  const real = built.bodies.filter((b) => b.part.about.stands === undefined);
  console.log(
    `${design.title}: ${real.length} part${real.length === 1 ? "" : "s"}, ${weight(
      design,
      real.reduce((s, b) => s + b.grams, 0),
    )}`,
  );
  if (!opt.full && built.bodies.length > 12) {
    // One line for each thing that the main file uses
    const groups = new Map<string, typeof built.bodies>();
    for (const b of built.bodies) {
      const own = b.name.split(".")[0].replace(/\[\d+\]$/, "");
      groups.set(own, [...(groups.get(own) ?? []), b]);
    }
    const wide = Math.max(...[...groups.keys()].map((n) => n.length));
    for (const [name, list] of groups) {
      const copies = new Set(list.map((b) => b.name.split(".")[0])).size,
        [{ part, material, file }] = list;
      console.log(
        `  ${name.padEnd(wide)}  ${weight(
          design,
          list.reduce((s, b) => s + b.grams, 0),
        ).padStart(9)}${copies > 1 ? " in all" : ""}  ${
          part.about.stands !== undefined
            ? `stands for ${part.about.stands}, and isn't counted`
            : [
                copies > 1 && `${copies} of them`,
                list.length > copies ? `${list.length} pieces` : (material ?? (part.about.bought !== undefined ? "bought" : "no material")),
                file.endsWith(".weld") && "welded",
              ]
                .filter(Boolean)
                .join(", ")
        }`,
      );
    }
  } else
    for (const { name, count, item: b } of alike(
      built.bodies,
      (b) => b.name,
      (b) => b.key + b.material,
    ))
      console.log(
        `  ${name}: ${size(b)
          .map((v) => long(design, v))
          .join(
            " x ",
          )}, ${weight(design, b.grams)}${count > 1 ? " each" : ""}, ${b.part.about.stands !== undefined ? `stands for ${b.part.about.stands}, and isn't counted` : (b.material ?? (b.part.about.bought !== undefined ? "bought" : "no material"))}${b.solid.pieces > 1 ? `, in ${b.solid.pieces} separate pieces` : ""}`,
      );
  if (built.joints.length)
    console.log(
      `Joints: ${built.joints.map((j) => `${j.name} at ${+(j.does === "slides" && design.inches ? j.at / 25.4 : j.at).toFixed(2)}${j.does === "slides" ? (design.inches ? " in" : " mm") : " deg"}`).join(", ")}`,
    );
  for (const p of built.problems) console.log(`FAILS ${p}`);
  if (!opt.full && built.bodies.length > 12) console.log("Every piece, with its size: --full. One of them: gusset measure");
  return built.problems.length ? 2 : 0;
}
