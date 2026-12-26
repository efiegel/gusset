// The assembly's own joints in a structural model: what a pin feels, and what it takes to hold something that can move. Against hand sums.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stress } from "../src/fem/stress.js";

const near = (got: number, want: number, by: number, what: string) =>
  assert.ok(Math.abs(got - want) <= by * Math.abs(want), `${what}: ${got}, expected ${want}`);
const solve = async (files: Record<string, string>, pose?: Record<string, number>) => {
  const folder = mkdtempSync(join(tmpdir(), "gusset-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return (await stress(folder, undefined, { pose })).solve();
};
const ARM = {
  "main.asm": `assembly "Arm on a fork"\nuse fork\nuse arm\nuse pin\njoint swing = revolute(fork.eye, arm.eye, -60..60 deg, at: 0 deg)\nput pin.middle on arm.eye`,
  "fork.weld": `weldment "Fork"\nmaterial "mild steel"\nbase = extrude(rect(60, 60) on xy(-60), 10)\ncheek_l = extrude(rect(40, 6, center: [0, 9]) on xy(-50), 80)\nbore_l = hole(cheek_l.back, at: [0, 0], d: 12.2)\ncheek_r = extrude(rect(40, 6, center: [0, -9]) on xy(-50), 80)\nbore_r = hole(cheek_r.front, at: [0, 0], d: 12.2)\nframe eye = [0, 0, 0] along y`,
  "arm.part": `part "Arm"\nmaterial "mild steel"\nb = extrude(rect(540, 40, center: [230, 0]) on xz(-5), 10)\nbore = hole(b.front, at: [0, 0], d: 12.2)\nframe eye = [0, 0, 0] along y\nframe tip = [480, 0, 0]`,
  "pin.part": `part "Pin"\nmaterial "1045 cold drawn"\nrod = extrude(circle(d: 12) on xz(-14), 28)\nframe middle = [0, 0, 0] along y`,
};
const model = (how: string, load: string, more = "") => `fem "Arm"
idealize arm, fork.cheek_* as beam
idealize fork.base as block
ignore pin
gravity off
connect arm to fork.cheek_*: ${how}
connect fork.cheek_* to fork.base: rigid
support fork.base at bottom: fixed
case "It"
  load arm at arm.tip: ${load}
check bolts() > 2${more}`;

test("A drawn pin through a fork is found, and judged in shear and bending", async () => {
  const r = await solve({ ...ARM, "a.fem": model("joint swing", "10 kN right") }),
    [bolts] = r.checks(),
    { joints, held } = r.cases[0];
  // The handbook's own example for its pin rule: 191.6 MPa, and the pin breaks at 625
  near(bolts.value, 625 / 191.6, 0.01, "bending, as the handbook has it");
  assert.equal(joints.filter((j: { spot: string }) => j.spot === "joint swing").length, 2, "both cheeks carry it");
  assert.deepEqual([held[0].name, held[0].says], ["swing", "FREE"]);
});

test("What has to hold a joint that's loaded, in each pose", async () => {
  const files = { ...ARM, "a.fem": model("joint swing", "100 N down", "\ncheck hold(swing) < 40 N m") },
    level = (await solve(files)).checks()[1],
    down = (await solve(files, { swing: 60 })).checks()[1];
  near(level.value / 1000, 48, 0.005, "level, N m");
  assert.equal(level.ok, false);
  near(down.value / 1000, 24, 0.005, "60 degrees down, N m");
  assert.equal(down.ok, true);
  await assert.rejects(
    solve({ ...files, "a.fem": files["a.fem"].replace("40 N m", "40 N") }).then((r) => r.checks()),
    /held by a moment/,
  );
  await assert.rejects(
    solve({ ...files, "a.fem": files["a.fem"].replace("joint swing", "joint swings") }),
    /no joint called swings\. It has: swing/,
  );
});

test("A slide is held by a force, unless something else holds it", async () => {
  const files = {
    "main.asm": `assembly "Lift"\nuse post\nuse sleeve\nuse prop\njoint lift = prismatic(post.foot, sleeve.foot, 0..500 mm, at: 300 mm)\nput prop.foot on [0, -40, 0]`,
    "post.part": `part "Post"\nmaterial "mild steel"\nb = bar([[0, 0, 0], [0, 0, 1000]], rect(30, 30), up: x)\nframe foot = [0, 0, 0]`,
    "sleeve.part": `part "Sleeve"\nmaterial "mild steel"\ns = tube([[0, 0, 0], [0, 0, 200]], d: 60, wall: 5)\nframe foot = [0, 0, 0]\nframe high = [0, 0, 180]\nframe low = [0, 0, 20]\nframe hook = [0, -40, 0]`,
    "prop.part": `part "Prop"\nmaterial "mild steel"\nb = bar([[0, 0, 0], [0, 0, 300]], rect(12, 12), up: x)\nframe foot = [0, 0, 0]`,
  };
  const fem = (prop: string) =>
      `fem "Lift"\nidealize post, sleeve as beam\n${prop}\ngravity off\nconnect sleeve to post at sleeve.high, sleeve.low: joint lift\nsupport post at bottom: fixed\ncase "Hung"\n  load sleeve at sleeve.hook: 1 kN down`,
    alone = (await solve({ ...files, "a.fem": fem("ignore prop") })).cases[0],
    propped = (
      await solve({
        ...files,
        "a.fem": fem("idealize prop as beam\nsupport prop at bottom: fixed\nconnect prop to sleeve at sleeve.hook: pinned"),
      })
    ).cases[0];
  assert.equal(alone.held[0].says, "HOLD");
  near(alone.held[0].by, 1000, 0.001, "what a screw would have to give, N");
  // The load hangs 40 mm out, and the two pads are 160 mm apart
  for (const j of alone.joints) near(Math.abs(j.F[1]), (1000 * 40) / 160, 0.01, "each pad's side load, N");
  assert.equal(propped.held[0].says, "HELD");
});

test("A bolt that the assembly has, or one that's only named here, is the pin", async () => {
  const noPin = { ...ARM, "main.asm": ARM["main.asm"].replace("\nuse pin", "").replace("\nput pin.middle on arm.eye", "") },
    gone = { "pin.part": "" },
    files = Object.fromEntries(Object.entries(noPin).filter(([k]) => !(k in gone))) as typeof ARM,
    fem = (how: string) => model(how, "10 kN right").replace("ignore pin\n", ""),
    named = (await solve({ ...files, "a.fem": fem('joint swing, bolt "12 mm 8.8"') })).checks()[0],
    bolted = (
      await solve({
        ...files,
        "main.asm": `${files["main.asm"]}\nbolt pivot = "12 mm 8.8" at arm.eye`,
        "a.fem": fem("joint swing"),
      })
    ).checks()[0];
  near(named.value, 800 / 191.6, 0.01, "named in the model");
  near(bolted.value, 800 / 191.6, 0.01, "a bolt line of the assembly");
  const none = await solve({ ...files, "a.fem": fem("joint swing").replace("check bolts > 2", "check strength > 1") });
  assert.match(none.model.ready.unjudged.join(), /nothing says what its pin is/);
});
