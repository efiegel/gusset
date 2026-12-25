// The pictures in validation/README.md: CCX=/path/to/ccx node validation/pictures.ts
// The left one of each pair is colored by gusset's stress, and the right one by CalculiX's, on the same mesh.
import { mkdirSync, writeFileSync } from "node:fs";
import { build, exact, fromFiles } from "../src/design.ts";
import { engine } from "../src/geometry/engine.ts";
import { pick } from "../src/geometry/pick.ts";
import { balance, pins, push, type Load } from "../src/solid/loads.ts";
import { look, skinOf } from "../src/solid/look.ts";
import type { Mesh } from "../src/solid/shape.ts";
import type { Answer } from "../src/solid/solve.ts";
import { picture } from "../src/view/stress.ts";
import { calculix } from "./calculix.ts";

const k = await engine(),
  folder = new URL("./pictures/", import.meta.url),
  say = (v: number) => `${v.toPrecision(3)} MPa`;
mkdirSync(folder, { recursive: true });
for (const [name, text, N] of [
  ["hole", "b = extrude(rect(200, 100) on xy, 10)\nc = hole(b.top, at: [0, 0], d: 20)", 10000],
  [
    "fillet",
    "b = extrude(polygon([[-80, -30], [0, -30], [0, -20], [80, -20], [80, 20], [0, 20], [0, 30], [-80, 30]], corner: [0, 0, 5, 0, 0, 5, 0, 0]) on xy, 10)",
    4000,
  ],
  ["corner", "b = extrude(polygon([[-80, -30], [0, -30], [0, -20], [80, -20], [80, 20], [0, 20], [0, 30], [-80, 30]]) on xy, 10)", 4000],
] as [string, string, number][]) {
  const [
    {
      key,
      solid: { volume, low, high },
      mesh,
    },
  ] = (await build(fromFiles({ "main.part": `part "P"\nmaterial "mild steel"\n${text}\n` }))).bodies;
  const loads: Load[] = [
    ["b.right", N],
    ["b.left", -N],
  ].map(([f, n]) => ({ faces: pick(mesh, f as string), force: [n as number, 0, 0], moment: [0, 0, 0] }));
  let last: { m: Mesh; a: Answer } | undefined;
  const ours = await look(
    { name, faces: mesh.faces, volume, low, high, brep: k.toBREP(k.fromBREPBinary(exact(key))) },
    { E: 200000, nu: 0.3 },
    [{ name, loads }],
    [],
    { watch: (m, [a]) => (last = { m, a }) },
  );
  writeFileSync(new URL(`${name}.png`, folder), picture(ours, 0, say, { mesh: true, side: 480 }));
  if (!process.env.CCX) continue;
  const { m } = last!,
    forces = new Float64Array(m.xyz.length),
    held = new Uint8Array(m.xyz.length);
  for (const l of loads) push(m, mesh.faces, l, forces);
  pins(m, held);
  balance(m, forces);
  const c = calculix(m, forces, held, 200000, 0.3);
  writeFileSync(
    new URL(`${name}-calculix.png`, folder),
    picture({ ...ours, skin: skinOf(m, [c as unknown as Answer]) }, 0, say, { mesh: true, side: 480 }),
  );
}
process.exit(0);
