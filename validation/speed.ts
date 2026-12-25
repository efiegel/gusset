// How long one solve takes on a given mesh, next to CalculiX: CCX=/path/to/ccx node validation/speed.ts
// CalculiX's time has its reading and writing of files in it, which is how it's used. Both get one processor core.
import { readFileSync } from "node:fs";
import { build, exact, fromFiles } from "../src/design.ts";
import { engine } from "../src/geometry/engine.ts";
import { balance, pins, push } from "../src/solid/loads.ts";
import { mesher } from "../src/solid/mesh.ts";
import { prepare } from "../src/solid/solve.ts";
import { calculix } from "./calculix.ts";

const k = await engine(),
  timed = <T>(f: () => T): [T, number] => {
    const t = performance.now(),
      v = f();
    return [v, (performance.now() - t) / 1000];
  };
console.log("| Part | tets | first load | each load after | CalculiX |\n|---|---|---|---|---|");
for (const [name, share] of [
  ["bracket_solid--tip", 0.13],
  ["suspension-corner--upright", 0.1],
  ["nose-gear--crown", 0.1],
  ["nose-gear--crown", 0.06],
  ["fold-down-bench--brace", 0.17],
] as [string, number][]) {
  const [
    {
      key,
      mesh: { faces },
      solid: { volume, low, high },
    },
  ] = (await build(fromFiles({ "main.part": readFileSync(new URL(`../tests/parts/${name}.part`, import.meta.url), "utf8") }))).bodies;
  const make = await mesher({ name, faces, volume, low, high, brep: k.toBREP(k.fromBREPBinary(exact(key))) }),
    m = await make.mesh(share * Math.cbrt(volume), 6),
    forces = new Float64Array(m.xyz.length),
    held = new Uint8Array(m.xyz.length);
  make.close();
  push(m, faces, { faces: [0], force: [600, 300, -740], moment: [0, 0, 0] }, forces);
  pins(m, held);
  balance(m, forces);
  prepare(m, 200000, 0.3, held); // once to warm up
  const [ready, a] = timed(() => prepare(m, 200000, 0.3, held)),
    [, b] = timed(() => ready.solve(forces)),
    [, c] = timed(() => ready.solve(forces));
  console.log(
    `| ${name} | ${(m.tets.length / 10).toLocaleString("en")} | ${(a + b).toFixed(1)} s | ${c.toFixed(1)} s | ${process.env.CCX ? `${calculix(m, forces, held, 200000, 0.3).seconds.toFixed(1)} s` : ""} |`,
  );
}
process.exit(0);
