// Real designs made with an earlier, separate program, against what it said about their volumes, places, stresses and motion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build, openDesign, travel, type Built } from "../src/design.ts";
import { clashes } from "../src/assembly/clash.ts";
import { engine } from "../src/geometry/engine.ts";
import { Builder } from "../src/geometry/build.ts";
import { readPart } from "../src/language/part.ts";
import { measures } from "../src/assembly/measures.ts";
import { stress } from "../src/fem/stress.js";

const here = new URL(".", import.meta.url),
  text = (f: string) => readFileSync(new URL(f, here), "utf8"),
  json = (f: string) => JSON.parse(text(f));
const places = new Map(
    ["designs/", "../examples/"].flatMap((p) => readdirSync(new URL(p, here)).map((n) => [n, fileURLToPath(new URL(p + n, here))])),
  ),
  names = [...places.keys()].filter((n) => existsSync(new URL(`expected/${n}.json`, here))), // the others came later
  folder = (n: string) => places.get(n)!;
/** Not the same on purpose. */
const CHANGED: Record<string, string> = {
  "bracket_solid--main": "joins placed parts into one solid, which a part can't do",
  "frame_solid--main": "the same",
  "wall-bench--bumper": "had a slight taper, left out",
  "nose-gear--crown": "its smallest rounding had gone around a corner that it shouldn't have",
};

test("every part has the volume that it had, and every face knows where it came from", async (t) => {
  const k = await engine();
  let n = 0;
  for (const [name, want] of Object.entries<any>(json("expected/parts.json"))) {
    if (name in CHANGED || want.framesOnly || /^mass /m.test(text(`parts/${name}.part`))) continue; // a stated mass had replaced the volume
    const b = new Builder(k, readPart(text(`parts/${name}.part`))),
      { shape, tags } = b.solid!,
      off = Math.abs(k.getVolume(shape) / want.volume - 1);
    assert.ok(off < 1e-5, `${name} is ${(off * 100).toFixed(4)}% off`);
    assert.ok(
      tags.every((t) => t.length),
      `${name} has a face with no name`,
    );
    n++;
  }
  t.diagnostic(`${n} parts`);
});

const built = new Map<string, Promise<Built>>(),
  get = (n: string) => built.get(n) ?? built.set(n, build(openDesign(folder(n)))).get(n)!;
for (const name of names) {
  test(`${name}: every part sits where it did`, async () => {
    const { bodies: got, problems } = await get(name),
      { bodies } = json(`expected/${name}.json`);
    assert.deepEqual(problems, []);
    for (const b of bodies) {
      const p = bodies.length === 1 ? got[0] : got.find((x) => x.name === b.name);
      assert.ok(p, `${b.name} is missing`);
      for (const i of p.mirrored ? [12, 13, 14] : b.matrix.keys())
        assert.ok(Math.abs(b.matrix[i] - p.matrix[i]) < (i < 12 ? 1e-5 : 1e-3), `${b.name} is off`);
    }
  });
  test(`${name}: nothing clashes, but for welded tubes`, async () => {
    for (const c of await clashes(await get(name)))
      assert.ok(name === "lander-leg" && c.pair.every((p) => p.startsWith("truss.")), c.pair.join(" and "));
  });
}

const { strength, moves } = json("expected/answers.json");
for (const [name, want] of Object.entries<any>(strength))
  test(`${name}: each load comes as close to failure as it did`, async () => {
    const { runs } = (await stress(folder(name))).study();
    for (const [title, [part, factor]] of Object.entries<any>(want)) {
      const all = runs.flatMap(({ result }: any) =>
          result.cases.filter((c: any) => c.case === title).flatMap((c: any) => Object.values<any>(c.parts).map((p) => p.factor)),
        ),
        got = Math.min(...all);
      assert.ok(Math.abs(got / factor - 1) < 0.03, `${title}: ${got.toFixed(2)}, and it was ${factor} in ${part}`);
    }
  });
for (const [name, want] of Object.entries<any>(moves))
  test(`${name}: its linkage moves as it did`, async () => {
    // What was watched then: a place's height, x, or how its face leans
    const watched: Record<string, [string, (at: number[], way: number[]) => number]> = {
        bump: ["upright.low", (p) => p[2]],
        camber: ["upright.face", (_, z) => (-Math.asin(z[2]) * 180) / Math.PI],
        track: ["tire.contact", (p) => p[0]],
        foot_out: ["piston.ball", (p) => p[0]],
        foot_up: ["piston.ball", (p) => p[2]],
      },
      design = openDesign(folder(name)),
      steps = await travel(design, name === "lander-leg" ? "swing" : "travel", {}, want.length - 1);
    for (const [i, row] of want.entries()) {
      const on = await measures(await build(design, { pose: steps[i].value }));
      for (const [k, v] of Object.entries<any>(row)) {
        if (!watched[k]) continue;
        const [place, of] = watched[k],
          [part, frame] = [place.slice(0, place.lastIndexOf(".")), place.slice(place.lastIndexOf(".") + 1)],
          body = on.body(part)!,
          got = of(on.spot(body, frame, 0), on.way(body, frame, 0));
        assert.ok(Math.abs(got - v) < 0.05, `${k} at step ${i}: ${got}, and it was ${v}`);
      }
    }
  });
