// Shapes with known answers: node validation/known.ts
// With CalculiX installed (CCX=/path/to/ccx), it solves the last mesh of each as well.
import { build, exact, fromFiles } from "../src/design.ts";
import { engine } from "../src/geometry/engine.ts";
import type { FaceFacts } from "../src/geometry/solid.ts";
import { pick } from "../src/geometry/pick.ts";
import { balance, pins, push, type Load } from "../src/solid/loads.ts";
import { look } from "../src/solid/look.ts";
import { MID, type Mesh, type Part } from "../src/solid/shape.ts";
import { mises, prepare, type Answer } from "../src/solid/solve.ts";
import { calculix } from "./calculix.ts";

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

// NAFEMS LE10: a quarter of a thick plate between two ellipses, pressed on top with 1 MPa, on a regular mesh of `across` x `round` x `up` boxes
console.log("");
say("NAFEMS LE10, thick plate", "target, MPa", "gusset, σy at D", "off by", "CalculiX, same mesh", "tets", "time");
say(..."-------".split(""));
for (const [across, round, up] of [
  [4, 6, 2],
  [6, 10, 4],
  [10, 16, 6],
  [14, 22, 8],
]) {
  const xyz: number[] = [],
    names = new Map<string, number>(),
    tets: number[] = [],
    top: number[] = [];
  /** A node, by its place in the grid in half steps. */
  const node = (i: number, j: number, h: number) => {
    const key = `${i},${j},${h}`;
    if (!names.has(key)) {
      const r = i / 2 / across,
        a = ((j / 2 / round) * Math.PI) / 2;
      names.set(key, xyz.length / 3);
      xyz.push(Math.cos(a) * (2000 + 1250 * r), Math.sin(a) * (1000 + 1750 * r), (h / 2 / up) * 600);
    }
    return names.get(key)!;
  };
  const between = (p: number[], q: number[]) => node((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
  for (let i = 0; i < across; i++)
    for (let j = 0; j < round; j++)
      for (let h = 0; h < up; h++) {
        const c = (n: number) => [2 * (i + (n & 1)), 2 * (j + ((n >> 1) & 1)), 2 * (h + (n >> 2))];
        for (const four of [
          [0, 1, 3, 7],
          [0, 3, 2, 7],
          [0, 2, 6, 7],
          [0, 6, 4, 7],
          [0, 4, 5, 7],
          [0, 5, 1, 7],
        ]) {
          const P = four.map(c);
          tets.push(...P.map(([a, b, d]) => node(a, b, d)), ...MID.map(([a, b]) => between(P[a], P[b])));
        }
        if (h === up - 1)
          for (const three of [
            [4, 5, 7],
            [4, 7, 6],
          ]) {
            const P = three.map(c);
            top.push(...P.map(([a, b, d]) => node(a, b, d)), between(P[0], P[1]), between(P[1], P[2]), between(P[2], P[0]));
          }
      }
  const m: Mesh = { xyz: Float64Array.from(xyz), tets: Uint32Array.from(tets), skins: [Uint32Array.from(top)] },
    held = new Uint8Array(xyz.length),
    forces = new Float64Array(xyz.length);
  for (const [key, n] of names) {
    const [i, j, h] = key.split(",").map(Number);
    if (j === 0 || i === 2 * across) held[n * 3 + 1] = 1;
    if (j === 2 * round || i === 2 * across) held[n * 3] = 1;
    if (i === 2 * across && h === up) held[n * 3 + 2] = 1; // the line halfway up the outside
  }
  push(
    m,
    [{ kind: "plane" } as FaceFacts],
    { faces: [0], force: [0, 0, (-Math.PI / 4) * (3250 * 2750 - 2000 * 1000)], moment: [0, 0, 0] },
    forces,
  );
  const began = performance.now(),
    { stress } = prepare(m, 210000, 0.3, held).solve(forces),
    took = (performance.now() - began) / 1000,
    D = node(0, 0, 2 * up) * 6 + 1;
  say(
    "",
    -5.38,
    stress[D].toFixed(2),
    off(stress[D], -5.38),
    process.env.CCX ? calculix(m, forces, held, 210000, 0.3).stress[D].toFixed(2) : "",
    (tets.length / 10).toLocaleString("en"),
    `${took.toFixed(1)} s`,
  );
}
process.exit(0);
