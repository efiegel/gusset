// Shapes with known answers: node validation/known.ts
// With CalculiX installed (CCX=/path/to/ccx), it solves the last mesh of each as well.
import { build, exact, fromFiles } from "../src/design.ts";
import { engine } from "../src/geometry/engine.ts";
import { pick } from "../src/geometry/pick.ts";
import { balance, pins, push, type Load } from "../src/solid/loads.ts";
import { look } from "../src/solid/look.ts";
import type { Mesh, Part } from "../src/solid/shape.ts";
import { mises, prepare, type Answer } from "../src/solid/solve.ts";
import { calculix } from "./calculix.ts";
import { TARGET, thickPlate } from "./thick-plate.ts";

const E = 200000,
  nu = 0.3,
  k = await engine();
const made = async (name: string, text: string) => {
  const body = (await build(fromFiles({ "main.part": `part "${name}"\nmaterial "mild steel"\n${text}\n` }))).bodies[0],
    {
      solid: { volume, low, high },
      mesh: { faces },
    } = body;
  return { body, part: { name, brep: k.toBREP(k.fromBREPBinary(exact(body.key))), faces, volume, low, high } as Part };
};
const say = (...cells: (string | number)[]) => console.log(`| ${cells.join(" | ")} |`),
  off = (got: number, want: number) => `${((got / want - 1) * 100).toFixed(1)}%`;

/** Pushes and turns the two ends of a part, x being the way from one to the other. */
async function ends(name: string, text: string, [left, right]: string[], F: number[], M: number[], want: number, from: string) {
  const { body, part } = await made(name, text),
    minus = (v: number[]) => v.map((x) => -x);
  const loads: Load[] = [
    { faces: pick(body.mesh, right), force: F, moment: M },
    { faces: pick(body.mesh, left), force: minus(F), moment: minus(M) },
  ];
  let last: { m: Mesh; a: Answer } | undefined;
  const {
      found: [f],
      tets,
      seconds,
    } = await look(part, { E, nu }, [{ name, loads }], [], { watch: (m, [a]) => (last = { m, a }) }),
    { m, a } = last!;
  let theirs = "";
  if (process.env.CCX) {
    const forces = new Float64Array(m.xyz.length),
      held = new Uint8Array(m.xyz.length);
    for (const l of loads) push(m, part.faces, l, forces);
    pins(m, held);
    balance(m, forces);
    const c = calculix(m, forces, held, E, nu),
      at = Array.from({ length: m.xyz.length / 3 }, (_, n) => n).reduce(
        (b, n) => (mises(a.stress, n * 6) > mises(a.stress, b * 6) ? n : b),
        0,
      );
    theirs = mises(c.stress, at * 6).toFixed(2);
  }
  say(
    name,
    want.toFixed(2),
    f.peak.toFixed(2),
    off(f.peak, want),
    theirs,
    tets.toLocaleString("en"),
    `${seconds.toFixed(1)} s`,
    f.settled ? "yes" : `no, up to ${f.upTo.toFixed(1)}`,
    from,
  );
}

say("Case", "Known, MPa", "gusset", "off by", "CalculiX, same mesh", "tets", "time", "settled", "Known from");
say(..."---------".split(""));
await ends(
  "Bar, bent evenly",
  "b = extrude(rect(20, 30) on yz, -100..100)",
  ["b.left", "b.right"],
  [0, 0, 0],
  [0, 100000, 0],
  (6 * 100000) / (20 * 30 ** 2),
  "6 M / (b h²)",
);
await ends(
  "Round shaft, twisted",
  "b = extrude(circle(d: 20) on yz, -60..60)",
  ["b.left", "b.right"],
  [0, 0, 0],
  [100000, 0, 0],
  (Math.sqrt(3) * 16 * 100000) / (Math.PI * 20 ** 3),
  "√3 × 16 T / (π d³)",
);
await ends(
  "Plate with a hole, pulled",
  "b = extrude(rect(200, 100) on xy, 10)\nc = hole(b.top, at: [0, 0], d: 20)",
  ["b.left", "b.right"],
  [10000, 0, 0],
  [0, 0, 0],
  12.5 * 2.507,
  "Peterson: 2.507 × 12.5",
);
/** Peterson's formula for a step with a fillet. C has his numbers for this range of h/r. */
const step = (h: number, r: number, D: number, C: number[][]) =>
  C.reduce((s, [a, b, c], i) => s + (a + b * Math.sqrt(h / r) + c * (h / r)) * ((2 * h) / D) ** i, 0);
const bar = (r: number) =>
  `b = extrude(polygon([[-80, -30], [0, -30], [0, -20], [80, -20], [80, 20], [0, 20], [0, 30], [-80, 30]], corner: [0, 0, ${r}, 0, 0, ${r}, 0, 0]) on xy, 10)`;
const five = step(10, 5, 60, [
    [1.006, 1.008, -0.044],
    [-0.115, -0.584, 0.315],
    [0.245, -1.006, -0.257],
    [-0.135, 0.582, -0.017],
  ]),
  one = step(10, 1, 60, [
    [1.02, 1.009, -0.048],
    [-0.065, -0.165, -0.007],
    [-3.459, 1.266, -0.016],
    [3.505, -2.109, 0.069],
  ]);
await ends(
  "Stepped bar, 5 mm fillet, pulled",
  bar(5),
  ["b.left", "b.right"],
  [4000, 0, 0],
  [0, 0, 0],
  10 * five,
  `Peterson: ${five.toFixed(3)} × 10`,
);
await ends(
  "Stepped bar, 1 mm fillet, pulled",
  bar(1),
  ["b.left", "b.right"],
  [4000, 0, 0],
  [0, 0, 0],
  10 * one,
  `Peterson: ${one.toFixed(3)} × 10`,
);
const shaft = step(10, 5, 60, [
  [0.926, 1.157, -0.099],
  [0.012, -3.036, 0.961],
  [-0.302, 3.977, -1.744],
  [0.365, -2.098, 0.878],
]);
await ends(
  "Stepped shaft, 5 mm fillet, pulled",
  `b = revolve(polygon([[-80, 0], [80, 0], [80, 20], [0, 20], [0, 30], [-80, 30]], corner: [0, 0, 0, 5, 0, 0]) on xz, about: x)`,
  ["b.left", "b.right"],
  [4000 * Math.PI, 0, 0],
  [0, 0, 0],
  10 * shaft,
  `Peterson: ${shaft.toFixed(3)} × 10`,
);

console.log("");
say("NAFEMS LE10, thick plate", "target, MPa", "gusset, σy at D", "off by", "CalculiX, same mesh", "tets", "time");
say(..."-------".split(""));
for (const [across, round, up] of [
  [4, 6, 2],
  [6, 10, 4],
  [10, 16, 6],
  [14, 22, 8],
]) {
  const { m, held, forces, D } = thickPlate(across, round, up);
  const began = performance.now(),
    { stress } = prepare(m, 210000, 0.3, held).solve(forces),
    took = (performance.now() - began) / 1000,
    y = D * 6 + 1;
  say(
    "",
    TARGET,
    stress[y].toFixed(2),
    off(stress[y], TARGET),
    process.env.CCX ? calculix(m, forces, held, 210000, 0.3).stress[y].toFixed(2) : "",
    (m.tets.length / 10).toLocaleString("en"),
    `${took.toFixed(1)} s`,
  );
}
process.exit(0);
