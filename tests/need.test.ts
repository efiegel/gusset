// Other numbers in a design, and where its checks start to hold.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { altered } from "../src/altered.ts";
import { calc } from "../src/calc/calc.ts";
import { run } from "../src/commands/index.ts";

const folder = mkdtempSync(join(tmpdir(), "need-"));
const FILES = {
  "main.part": `part "Arm"
material "Test steel" (density: 7850 kg/m3, modulus: 200 GPa, yield: 250 MPa)
size wall = 3 mm within 1..8 mm "What the shop has"
size long = 500 mm
t = extrude(circle(d: 40) - circle(d: 40 - 2 * wall) on yz, long)
frame root = [0, 0, 0]
`,
  "arm.calc": `calc "Arm"
let push = guess 500..1000 N "Nobody has weighed it"
let I = pi * ((20 mm)^4 - (20 mm - wall)^4) / 4
let stress = push * long * 20 mm / I
check stress < 125 MPa "Half of what it yields at"
check wall within 2..5 mm "What can be bent"
`,
  "arm.fem": `fem "Arm"
gravity off
idealize main as beam (pieces: 6)
support main at root: fixed
case "Pushed down"
  load main at [500, 0, 0]: 1000 N down
check strength() > 2
`,
};
for (const [f, text] of Object.entries(FILES)) writeFileSync(join(folder, f), text);

/** What a command prints, and how it ends. */
async function said(...args: string[]) {
  const was = console.log,
    out: string[] = [];
  console.log = (t = "") => void out.push(t);
  try {
    return { code: await run(args), text: out.join("\n") };
  } finally {
    console.log = was;
  }
}
/** The thinnest wall that keeps the stress under half the yield, by halving the hand formula. */
const thinnest = (push: number) => {
  let [lo, hi] = [0.5, 19];
  for (let i = 0; i < 40; i++) {
    const t = (lo + hi) / 2;
    if ((push * 500 * 20) / ((Math.PI * (20 ** 4 - (20 - t) ** 4)) / 4) > 125) lo = t;
    else hi = t;
  }
  return hi;
};

test("Another number in a copy, and the design stays as it was", async () => {
  const at = altered(folder, { wall: "4", push: "700" }),
    s = await calc(at, "arm");
  assert.match(readFileSync(join(at, "main.part"), "utf8"), /size wall = 4 mm within 1\.\.8 mm "What the shop has"/);
  assert.match(readFileSync(join(at, "arm.calc"), "utf8"), /let push = 700 N "Nobody has weighed it"/);
  assert.equal(s.guesses.length, 0);
  assert.match(readFileSync(join(altered(folder, { push: "12000000" }), "arm.calc"), "utf8"), /push = 12000000 N/);
  for (const [f, text] of Object.entries(FILES)) assert.equal(readFileSync(join(folder, f), "utf8"), text);
  assert.throws(() => altered(folder, { wal: "4" }), /no size, guess or plain amount called wal.*wall/s);
});

test("Any command takes --set", async () => {
  assert.equal((await said("calc", folder, "--set", "wall=2")).code, 2);
  assert.equal((await said("calc", folder, "--set", "wall=4.5", "--set", "push=600 N")).code, 0);
});

test("Where each check holds, in a sheet and in a structural model", async () => {
  const { text } = await said("need", folder, "wall"),
    from = (file: string, check: string) => Number(new RegExp(`${file}  ${check}[^\n]*\n    holds from ([\\d.]+) mm`).exec(text)?.[1]);
  const right = thinnest(1000);
  assert.ok(Math.abs(from("arm.calc", "stress") - right) < 0.05, `${text}\nhand: ${right}`);
  assert.ok(Math.abs(from("arm.fem", "strength") - right) < 0.1, `${text}\nhand: ${right}`);
  // One that holds only in the middle, and fails at both ends
  assert.match(text, /wall within 2\.\.5 mm\n    holds from 2\.?\d* mm to (5|4\.9\d*) mm/);
});

test("How good a guess must be, and which of them matter", async () => {
  assert.match((await said("need", folder, "arm.calc", "push=100..1000", "--set", "wall=3")).text, /holds from 100 N to 7\d\d/);
  assert.match((await said("need", folder, "arm.calc", "wall=2,3,5")).text, /holds at 5 mm/);
  // Where it is now is tried too, though no step lands on it
  assert.match((await said("need", folder, "arm.calc", "wall=1..7.7")).text, /now 3 mm/);
  assert.match((await said("need", folder, "nosuch.fem", "wall")).text, /There's no nosuch.fem/);
  // A part's stress is slow, so its file is only run by name
  assert.match(
    (await said("need", "examples/bracket", "shape.stress", "thick=0.3125,0.4375")).text,
    /strength\(\) > 3\n    holds at 0.4375 in/,
  );
  assert.match((await said("need", folder)).text, /wall, 1 mm to 8 mm\n[^]*arm\.push, 500 N to 1000 N/);
});
