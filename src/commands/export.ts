// Writes a design's exact shapes as STEP, or its triangles as STL.
import { matches } from "../language/names.ts";
import { writeFileSync } from "node:fs";
import { build, exact, openDesign, readPose } from "../design.ts";
import { engine, vec } from "../geometry/engine.ts";
import { dxf, flatten } from "../geometry/flat.ts";
import { quit } from "./done.ts";
import { long, split } from "./words.ts";

const USE = `Use: gusset export FOLDER out.step (or .stl) [--only PART] [--pose JOINT=90]
     gusset export FOLDER out.dxf --only PART      a flat plate's outline, or a bent sheet's flat pattern, to cut`;

export default async function run(args: string[]) {
  const {
      words: [folder, out = ""],
      opt,
    } = split(args, ["only", "pose"], USE),
    end = out.split(".").at(-1)?.toLowerCase();
  if (!end || !["step", "stp", "stl", "dxf"].includes(end)) return quit(USE);
  const design = openDesign(folder),
    { bodies } = await build(design, { pose: readPose(design, opt.pose) }),
    some = bodies.filter((b) => (opt.only ? matches(opt.only, b.name) : b.part.about.stands === undefined)),
    k = await engine();
  if (!some.length) return quit(`There's no part called ${opt.only}. Parts: ${bodies.map((b) => b.name).join(", ")}.`);
  if (end === "dxf") {
    const [b] = some;
    if (!opt.only) return quit(`A DXF is for one part: add --only PART. ${USE}`);
    const flat = flatten(k, k.fromBREPBinary(exact(b.key)));
    if (!flat) return quit(`${b.name} isn't a sheet of one thickness, so there's no flat piece to cut.`);
    writeFileSync(out, dxf(flat));
    console.log(
      `Saved ${out}: ${b.name}, ${long(design, flat.wide)} x ${long(design, flat.high)} of ${long(design, flat.thick, 4)}, ${flat.bends.length ? `with ${flat.bends.length} bend lines on their own layer, ` : ""}in mm.${b.mirrored ? " It's drawn as the one that it's a mirror of: turn it over." : ""}`,
    );
    return 0;
  }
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
