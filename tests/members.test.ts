// A member of every usual shape, as a beam and as a solid. The two solvers share nothing but the part, so where they agree neither is far wrong.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, openDesign } from "../src/design.ts";
import { solve } from "../src/fem/solid.ts";
import { stress } from "../src/fem/stress.ts";

const folderOf = (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
};
/** 600 mm long, held at its left end and pushed down by 300 N at the other. Gives [stress, movement down] from each solver, the stress being the highest between `from` and `to`. */
async function both(shape: string, at: string, [left, right]: string[], from = 14, to = 26) {
  const folder = folderOf({
      "main.part": `part "M"\nmaterial "A36"\n${shape}\nframe root = [0, 0, 0]\nframe tip = [600, ${at}]`,
      "a.fem": `fem "M"\ngravity off\nidealize main as beam\nsupport main at left: fixed\ncase "Tip"\n  load main at main.tip: 300 N down\ncheck strength() > 1\ncheck moves(main.tip, main.root, along: z) < 1 m`,
      "s.stress": `stress "M"\npart main\ncase "Tip"\n  load b.${right} at [600, ${at}]: 300 N down\n  support b.${left}: fixed\ncheck strength() > 1`,
    }),
    beam = (await stress(folder)).solve(),
    { look } = await solve(openDesign(folder), await build(openDesign(folder)), "s"),
    { points, stress: all } = look!.skin;
  let most = 0;
  for (let n = 0; n < points.length / 3; n++) if (points[n * 3] > from && points[n * 3] < to) most = Math.max(most, all[0]![n]);
  return { beam: [beam.stood().parts.main.stress, beam.checks()[1].value], solid: [most, look!.found[0].moves] };
}

test("Tubes, bars and open shapes bend and twist as the solid solver says", async () => {
  for (const [name, shape, at, by] of [
    ["square tube", "rect(50, 50) - rect(44, 44)", "0, 0", 0.05],
    ["flat bar", "rect(10, 50)", "0, 0", 0.05],
    ["tee", "polygon([[-30, 50], [-30, 44], [-3, 44], [-3, 0], [3, 0], [3, 44], [30, 44], [30, 50]])", "0, 0", 0.05],
    ["angle", "polygon([[0, 0], [50, 0], [50, 6], [6, 6], [6, 50], [0, 50]])", "3, 3", 0.05],
    ["zee", "polygon([[-3, -50], [40, -50], [40, -44], [3, -44], [3, 50], [-40, 50], [-40, 44], [-3, 44]])", "0, 0", 0.06],
    [
      "hat",
      "polygon([[-40, 0], [-17, 0], [-17, 37], [17, 37], [17, 0], [40, 0], [40, 3], [20, 3], [20, 40], [-20, 40], [-20, 3], [-40, 3]])",
      "0, 20",
      0.05,
    ],
  ] as [string, string, string, number][]) {
    const { beam, solid } = await both(`b = extrude(${shape} on yz, 600)`, at, ["start", "end"]);
    // The solid is read 20 mm from the wall, clear of what the wall itself does to it
    assert.ok(Math.abs((beam[0] * (580 / 600)) / solid[0] - 1) < by, `${name}: ${beam[0] * (580 / 600)} MPa, and ${solid[0]} as a solid`);
    assert.ok(Math.abs(beam[1] / solid[1] - 1) < 0.05, `${name}: ${beam[1]} mm, and ${solid[1]} as a solid`);
  }
});

test("Beside a long slot, what's left bends by itself", async () => {
  const { beam, solid } = await both(
    "b = extrude(rect(600, 60, center: [300, 0]) - rect(200, 36, center: [400, 0], corner: 4) on xz, -6..6)",
    "0, 0",
    ["left", "right"],
    285,
    515,
  );
  // Each strip carries half the push over 100 mm, on its own 12 x 12: 52 MPa, and 16 more from the whole bar's bending. In the slot's corners it peaks higher
  assert.ok(Math.abs(beam[0] / (52.1 + 15.9) - 1) < 0.05, `${beam[0]} MPa`);
  assert.ok(solid[0] > 0.9 * beam[0] && solid[0] < 1.4 * beam[0], `${solid[0]} MPa as a solid`);
  assert.ok(Math.abs(beam[1] / solid[1] - 1) < 0.06, `${beam[1]} mm, and ${solid[1]} as a solid`);
});

test("Flatwise, the two sides of a slot bend together, as one bar with less in it", async () => {
  const folder = folderOf({
      "main.part": `part "S"\nmaterial "A36"\nb = extrude(rect(300, 40) on xy, 10)\ns = cut(extrude(rect(120, 20) on xy, 0..10))\nframe tip = [150, 0, 5]`,
      "a.fem": `fem "S"\ngravity off\nidealize main as beam\nsupport main at left: fixed\ncase "Down"\n  load main at main.tip: 100 N down\ncheck strength() > 1`,
    }),
    I = (40 * 10 ** 3) / 12,
    // Half of its I is gone from 90 to 210 mm behind the load
    want = (100 / (200000 * I)) * (300 ** 3 / 3 + (210 ** 3 - 90 ** 3) / 3),
    { moves } = (await stress(folder)).solve().stood().parts.main;
  assert.ok(Math.abs(moves / want - 1) < 0.005, `${moves} mm, and ${want} by hand`);
});

test("A beam that's welded up from three plates, however it's modeled", async () => {
  // V Q / I along each flange, on two fillets, but for the last bit at either end
  const I = (60 * 116 ** 3 - 54 * 100 ** 3) / 12,
    want = (0.6 * 482.6) / ((5000 * 60 * 8 * 54) / I / 2 / (4 * Math.SQRT1_2));
  for (const how of ["idealize * as beam", "idealize * as plate"]) {
    const folder = folderOf({
        "main.weld": `weldment "I"\nmaterial "A36"\nweld 4 mm "E70"\nweb = extrude(rect(6, 100) on yz, 800)\ntop = extrude(rect(60, 8, center: [0, 54]) on yz, 800)\nlow = extrude(rect(60, 8, center: [0, -54]) on yz, 800)`,
        "a.fem": `fem "I"\ngravity off\n${how}\nconnect top, low to web: welded\nsupport web, top, low at left: fixed\ncase "Tip"\n  load web at right: 5000 N down\ncheck strength() > 1`,
      }),
      r = (await stress(folder)).solve().stood(),
      along = r.joints.filter((j) => j.at[0] > 200 && j.at[0] < 600).flatMap((j) => j.holds.map((h) => h.factor));
    const least = Math.min(...along) / want;
    assert.ok(least > 0.7 && least < 1.1, `${how}: ${Math.min(...along)}, by hand ${want}`); // a plate's stretches aren't all as long, so it's a little careful
    assert.ok(Math.abs(r.parts.web.moves / 1.37 - 1) < 0.05, `${how}: ${r.parts.web.moves} mm, and 1.37 as a solid`);
  }
});
