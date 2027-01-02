// What `fit --against` says about a design and an earlier copy of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { shifted } from "../src/assembly/shifted.ts";
import { build, fromFiles } from "../src/design.ts";

const at = (high: number, aside: number, more = "") =>
  build(
    fromFiles({
      "main.asm": `assembly "A"
units mm
use base = slab
use left = slab
use right = slab
use wall = slab
put base.low on [0, 0, 0]
put left.low on [0, 0, ${high}]
put right.low on [100, 0, ${high}]
put wall.low on [${40 + aside}, 0, 0]
${more}`,
      "slab.part": `part "S"
units mm
material "6061-T6"
slab = extrude(rect(40, 40) on xy, 5)
frame low = [0, 0, 0]`,
    }),
  );
const near = (v: number, want: number) => assert.ok(Math.abs(v - want) < 1e-6, `${v}, not ${want}`);

test("A joint that opens is told, and one that closes", async () => {
  const s = await shifted(await at(5, 3), await at(7, 0));
  assert.deepEqual(
    s.opened.map((o) => o.pair),
    [["base", "left"]],
  );
  near(s.opened[0].was, 0);
  near(s.opened[0].now, 2);
  assert.deepEqual(
    s.closed.map((o) => o.pair),
    [["base", "wall"]],
  );
  near(s.closed[0].was, 3);
});
test("Nothing is said about what stayed, or moved together", async () => {
  const s = await shifted(await at(5, 3), await at(5, 3));
  assert.deepEqual(s, { opened: [], closed: [], gaps: [], gone: [], added: [] });
});
test("A gap that grew past where it's looked for is still told, and so is a new part", async () => {
  const s = await shifted(await at(5, 3), await at(5, 30, "use extra = slab\nput extra.low on [0, 0, 50]"));
  near(s.gaps.find((g) => g.pair.join() === "base,wall")!.now, 30);
  assert.deepEqual([s.added, s.gone], [["extra"], []]);
});
