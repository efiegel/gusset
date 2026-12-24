// Starts a design: a tube on a plate, to change into what's wanted.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { quit } from "./done.ts";

const FILES = (title: string) => ({
  "main.asm": `assembly "${title}"
size reach = 200 mm within 100..300 mm "How far the arm sticks out"

use plate
use arm(length: reach)

put arm.root on plate.front
`,
  "plate.part": `part "Wall plate"
material "mild steel"
size thick = 8 mm within 5..12 mm "Stiff enough not to bow between its screws"

plate = extrude(rect(80, 80, corner: 8) on yz, thick)
screws = hole(plate.end, at: grid(count: [2, 2], step: [55, 55]), d: 6.5)

frame front = [thick, 0, 0]
`,
  "arm.part": `part "Arm"
material "mild steel"
size length = 200 mm "Set by the assembly"
size across = 30 mm within 20..40 mm "Square tube, in stock sizes"
size wall = 2 mm within 1.5..3 mm

tube = extrude(rect(across, across) - rect(across - 2 * wall, across - 2 * wall) on yz, length)

frame root = [0, 0, 0]
frame tip = [length, 0, across / 2]
`,
  "load.fem": `fem "${title}"
idealize arm as beam
idealize plate as block

connect arm to plate at arm.root: rigid, weld 2 mm E70
support plate at plate.front: fixed

case "Something hung on the end"
  load arm at arm.tip: 200 N down

check strength >= 2
check moves < 2 mm
`,
});

export default async function run([folder]: string[]) {
  if (!folder) return quit("Use: gusset new FOLDER");
  if (existsSync(folder) && readdirSync(folder).length) return quit(`${folder} isn't empty.`);
  mkdirSync(folder, { recursive: true });
  const title = basename(resolve(folder))
    .replace(/[-_]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
  for (const [name, text] of Object.entries(FILES(title))) writeFileSync(join(folder, name), text);
  console.log(
    `Made ${folder}, a small bracket to change into what you want. Next: gusset build ${folder}\nHow to write a design: gusset guide language`,
  );
  return 0;
}
