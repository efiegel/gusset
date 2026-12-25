// The real parts in tests/parts, each solved from two different starting meshes: node validation/parts.ts [out.csv] [a pattern that their names fit] [second start]
// The second start's tets are 1.5 times as large, unless you say otherwise: 0.5 is a slower, stricter check.
// Two answers that agree say that the mesh was fine enough. With CCX=/path/to/ccx, CalculiX solves each final mesh too, and is compared at every node.
// The loads mean nothing: a slanted push on one flat face, and the same back on another far from it, just to stress the part.
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { build, exact, fromFiles } from "../src/design.ts";
import { engine } from "../src/geometry/engine.ts";
import type { Mesh as Shape } from "../src/geometry/solid.ts";
import { balance, pins, push, type Load } from "../src/solid/loads.ts";
import { look, type Found } from "../src/solid/look.ts";
import type { Mesh } from "../src/solid/shape.ts";
import { mises, type Answer } from "../src/solid/solve.ts";
import { calculix } from "./calculix.ts";

const [out = "parts.csv", words = "", second = "1.5"] = process.argv.slice(2),
  folder = new URL("../tests/parts/", import.meta.url),
  E = 200000,
  nu = 0.3,
  k = await engine();

/** The middle of a face, from its triangles. */
const middle = (m: Shape, face: number) => {
  const { first, count } = m.faces[face],
    c = [0, 0, 0];
  for (let i = first * 3; i < (first + count) * 3; i++) for (const d of [0, 1, 2]) c[d] += m.positions[m.indices[i] * 3 + d] / count / 3;
  return c;
};
const show = (f?: Found) => (f ? [f.peak.toFixed(3), f.settled ? "yes" : `up to ${f.upTo.toFixed(3)}`, f.rounds.length] : ["", "", ""]);

writeFileSync(
  out,
  "part,peak A MPa,settled A,rounds A,peak B MPa,settled B,rounds B,apart %,sharp corner,tets A,seconds A,most at one node MPa,CalculiX there MPa,worst node off %,CalculiX seconds,note\n",
);
for (const file of readdirSync(folder).filter((f) => new RegExp(words).test(f))) {
  const name = file.replace(/\.part$/, "");
  let note = "";
  try {
    const [body] = (await build(fromFiles({ "main.part": readFileSync(new URL(file, folder), "utf8") }))).bodies;
    if (!body) throw Error("only frames, no solid");
    const {
        solid: { volume, low, high },
        mesh,
      } = body,
      faces = mesh.faces,
      part = { name, faces, volume, low, high, brep: k.toBREP(k.fromBREPBinary(exact(body.key))) };
    // The two of its 12 largest flat faces that are farthest apart
    const flat = faces
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f.normal)
      .sort((a, b) => b.f.area - a.f.area)
      .slice(0, 12)
      .map(({ i }) => i);
    let [far, a, b] = [0, 0, faces.length - 1];
    for (const p of flat)
      for (const q of flat) {
        const d = Math.hypot(...middle(mesh, p).map((v, i) => v - middle(mesh, q)[i]));
        if (d > far) [far, a, b] = [d, p, q];
      }
    const loads: Load[] = [
      [a, 1],
      [b, -1],
    ].map(([face, s]) => ({ faces: [face], force: [600 * s, 300 * s, -740 * s], moment: [0, 0, 0] }));
    let last: { m: Mesh; a: Answer } | undefined;
    const run = (start: number) =>
      look(part, { E, nu }, [{ name, loads }], [], { start, time: 150, watch: (m, [a]) => start === 1 && (last = { m, a }) }).catch(
        (e: Error) => void (note += `${e.message} `),
      );
    const A = await run(1),
      B = await run(+second),
      [fa, fb] = [A?.found[0], B?.found[0]];
    let theirs: (string | number)[] = ["", "", "", ""];
    if (process.env.CCX && last) {
      const { m, a } = last,
        forces = new Float64Array(m.xyz.length),
        held = new Uint8Array(m.xyz.length);
      for (const l of loads) push(m, faces, l, forces);
      pins(m, held);
      balance(m, forces);
      const c = calculix(m, forces, held, E, nu),
        all = Array.from({ length: m.xyz.length / 3 }, (_, n) => [mises(a.stress, n * 6), mises(c.stress, n * 6)]),
        top = all.reduce((p, q) => (q[0] > p[0] ? q : p));
      theirs = [
        top[0].toFixed(3),
        top[1].toFixed(3),
        ((Math.max(...all.map(([p, q]) => Math.abs(p - q))) / top[0]) * 100).toFixed(4),
        c.seconds.toFixed(1),
      ];
    }
    appendFileSync(
      out,
      [
        name,
        ...show(fa),
        ...show(fb),
        fa && fb ? ((Math.abs(fa.peak - fb.peak) / Math.max(fa.peak, fb.peak)) * 100).toFixed(1) : "",
        fa?.corner ? "yes" : "",
        A?.tets ?? "",
        A?.seconds.toFixed(1) ?? "",
        ...theirs,
        note.replaceAll(",", ";").trim(),
      ].join(",") + "\n",
    );
  } catch (e) {
    appendFileSync(out, `${name}${",".repeat(15)}${(e as Error).message.split("\n")[0].replaceAll(",", ";")}\n`);
  }
}
process.exit(0);
