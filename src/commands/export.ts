// Writes a design's exact shapes as STEP, or its triangles as STL.
import { writeFileSync } from "node:fs";
import { build, exact, matches, openDesign, readPose } from "../design.ts";
import { engine, vec } from "../geometry/engine.ts";
import { quit } from "./done.ts";
import { split } from "./words.ts";

const USE = "Use: gusset export FOLDER out.step (or .stl) [--only PART] [--pose JOINT=90]";

export default async function run(args: string[]) {
  const {
      words: [folder, out = ""],
      opt,
    } = split(args, ["only", "pose"], USE),
    end = out.split(".").at(-1)?.toLowerCase();
  if (!end || !["step", "stp", "stl"].includes(end)) return quit(USE);
  const design = openDesign(folder),
    { bodies } = await build(design, { pose: readPose(design, opt.pose) }),
    some = bodies.filter((b) => (opt.only ? matches(opt.only, b.name) : b.part.about.stands === undefined)),
    k = await engine();
  if (!some.length) return quit(`There's no part called ${opt.only}. Parts: ${bodies.map((b) => b.name).join(", ")}.`);
  const shapes = some.map((b) => {
    const s = k.fromBREPBinary(exact(b.key)),
      m = b.matrix,
      x = b.mirrored ? -1 : 1,
      alone = some.length === 1 && !!opt.only; // one part comes out in its own axes, ready to make
    const own = b.mirrored ? k.mirror(s, vec([0, 0, 0]), vec([1, 0, 0])) : s;
    return {
      name: b.name,
      shape: alone
        ? s
        : k.transform(
            own,
            [0, 1, 2].flatMap((r) => [x * m[r], m[4 + r], m[8 + r], m[12 + r]]),
          ),
    };
  });
  if (end === "stl") writeFileSync(out, k.exportStl(k.makeCompound(shapes.map((s) => s.shape)), 0.05));
  else {
    const doc = k.createXCAFDocument();
    for (const s of shapes) doc.addShape(s.shape, { name: s.name });
    writeFileSync(out, doc.exportSTEP());
  }
  console.log(`Saved ${out}: ${some.length} part${some.length === 1 ? "" : "s"}, in mm.`);
  return 0;
}
