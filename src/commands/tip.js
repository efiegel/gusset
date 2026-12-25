// Works out how easily a free-standing design tips over, by statics. Use: gusset tip FOLDER [--pose JOINT=90]
import { build, moved, openDesign, readPose } from "../design.ts";
import { Done, quit } from "./done.ts";

export default async function run(args) {
  const [folder, flag, pose] = args;
  if (!folder) {
    console.log("Use: gusset tip FOLDER [--pose JOINT=90]");
    throw new Done(1);
  }
  const design = openDesign(folder),
    built = await build(design, { pose: flag === "--pose" ? readPose(design, pose) : undefined });
  const bodies = built.bodies.filter((b) => b.part.about.stands === undefined);

  let grams = 0;
  const moment = [0, 0, 0],
    points = [],
    unweighed = [];
  for (const b of bodies) {
    if (!b.grams) unweighed.push(b.name);
    const at = moved(b.matrix, b.solid.center),
      P = b.mesh.positions;
    grams += b.grams;
    for (let k = 0; k < 3; k++) moment[k] += at[k] * b.grams;
    for (let i = 0; i < P.length; i += 3) points.push(moved(b.matrix, [P[i], P[i + 1], P[i + 2]]));
  }
  if (!grams) {
    console.log("Give the parts a material first, so that they have a weight.");
    throw new Done(1);
  }
  const center = moment.map((m) => m / grams);
  const edge = (list, k, f) => list.reduce((best, p) => f(best, p[k]), list[0][k]);
  const floor = edge(points, 2, Math.min),
    top = edge(points, 2, Math.max),
    feet = points.filter((p) => p[2] < floor + 1);

  const inch = (mm) => (design.inches ? `${(mm / 25.4).toFixed(1)} in (${mm.toFixed(0)} mm)` : `${mm.toFixed(0)} mm`),
    force = (n) => (design.inches ? `${(n / 4.44822).toFixed(1)} lbf (${n.toFixed(0)} N)` : `${n.toFixed(0)} N`);
  const weight = (grams / 1000) * 9.81;
  console.log(`Weighs ${force(weight)}, with its center of mass ${inch(center[2] - floor)} up. Stands ${inch(top - floor)} tall.`);
  if (unweighed.length) console.log(`Left out, with no material: ${unweighed.slice(0, 6).join(", ")}`);
  let bad = false;
  for (const [name, k, side] of [
    ["front", 1, -1],
    ["back", 1, 1],
    ["left", 0, -1],
    ["right", 0, 1],
  ]) {
    const f = side < 0 ? Math.min : Math.max,
      foot = edge(feet, k, f),
      out = edge(points, k, f),
      reach = side * (foot - center[k]),
      over = side * (out - foot);
    if (reach <= 0) {
      bad = true;
      console.log(`${name}: FALLS OVER by itself, since its center of mass is ${inch(-reach)} past its feet`);
      continue;
    }
    const push = (weight * reach) / (top - floor);
    console.log(
      `${name}: a level push at the top tips it at ${force(push)}. ${over > 1 ? `It overhangs its feet by up to ${inch(over)}, and ${force((weight * reach) / over)} pressing down on that edge tips it` : "Nothing overhangs its feet"}`,
    );
  }
  console.log(
    "Empty, on a level floor, and not sliding. Feet are whatever is within 1 mm of the floor. A person's or a load's own weight isn't counted.",
  );
  throw new Done(bad ? 2 : 0);
}
