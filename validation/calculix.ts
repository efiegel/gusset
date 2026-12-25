// Solves the same mesh, loads and supports with CalculiX, to compare. It's a separate program: set CCX to where its ccx is.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Mesh } from "../src/solid/shape.ts";

/** Movement (x, y, z) and stress (xx yy zz xy yz zx) at every node, in the same order as ours, and the seconds that it took. */
export function calculix({ xyz, tets }: Mesh, forces: Float64Array, held: Uint8Array, E: number, nu: number) {
  const n = xyz.length / 3,
    used = new Set(tets),
    out = ["*NODE,NSET=ALL"],
    folder = mkdtempSync(join(tmpdir(), "ccx-"));
  for (const i of used) out.push(`${i + 1},${[0, 1, 2].map((k) => xyz[i * 3 + k].toExponential(12)).join(",")}`);
  out.push("*ELEMENT,TYPE=C3D10,ELSET=E");
  for (let t = 0; t < tets.length; t += 10) {
    const q = Array.from(tets.subarray(t, t + 10), (v) => v + 1);
    [q[8], q[9]] = [q[9], q[8]];
    out.push([t / 10 + 1, ...q].join(","));
  } // its last two nodes are the other way round
  out.push("*MATERIAL,NAME=M", "*ELASTIC", `${E.toFixed(1)},${nu}`, "*SOLID SECTION,ELSET=E,MATERIAL=M", "*BOUNDARY");
  for (const i of used) for (let k = 0; k < 3; k++) if (held[i * 3 + k]) out.push(`${i + 1},${k + 1},${k + 1}`);
  out.push("*STEP", "*STATIC", "*CLOAD");
  for (const i of used)
    for (let k = 0; k < 3; k++)
      if (forces[i * 3 + k] && !held[i * 3 + k]) out.push(`${i + 1},${k + 1},${forces[i * 3 + k].toExponential(11)}`);
  out.push("*NODE FILE", "U", "*EL FILE", "S", "*END STEP", "");
  writeFileSync(join(folder, "run.inp"), out.join("\n"));
  const began = performance.now(),
    log = execFileSync(process.env.CCX ?? "ccx", ["run"], {
      cwd: folder,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 1e9,
    }),
    seconds = (performance.now() - began) / 1000;
  if (!/Job finished/.test(log)) throw Error(`CalculiX: ${log.slice(-400)}`);
  const moves = new Float64Array(n * 3),
    stress = new Float64Array(n * 6);
  let now: Float64Array | undefined,
    wide = 0;
  for (const l of readFileSync(join(folder, "run.frd"), "latin1").split("\n")) {
    if (l.startsWith(" -4")) {
      now = l.includes("DISP") ? moves : l.includes("STRESS") ? stress : undefined;
      wide = now === moves ? 3 : 6;
    } else if (now && l.startsWith(" -1")) {
      const i = Number(l.slice(3, 13)) - 1;
      for (let k = 0; k < wide; k++) now[i * wide + k] = Number(l.slice(13 + k * 12, 25 + k * 12));
    } else if (l.startsWith(" -3")) now = undefined;
  }
  return { moves, stress, seconds };
}
