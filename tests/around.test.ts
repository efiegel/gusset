// What a part would meet if it were slid along each axis, for shapes where anyone can see the answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { around } from "../src/assembly/around.ts";
import { build, fromFiles } from "../src/design.ts";

const box = (w: number, d: number, h: number) =>
  `part "Box"\nunits mm\nmaterial "6061-T6"\nb = extrude(rect(${w}, ${d}) on xy, ${h})\nframe under = [0, 0, 0]\n`;
/** A block on a floor, with a wall 30 to its right, and a shelf 50 above that reaches over only part of it. */
const ROOM = {
  "main.asm": `assembly "Room"\nunits mm\nuse floor\nuse block\nuse wall\nuse shelf\nput floor.under on [0, 0, -10]\nput block.under on [0, 0, 0]\nput wall.under on [55, 0, 0]\nput shelf.under on [-15, 0, 70]`,
  "floor.part": box(300, 300, 10),
  "block.part": box(40, 40, 20),
  "wall.part": box(10, 300, 200),
  "shelf.part": box(30, 30, 5),
};
const ways = async (part: string) => {
  const { bodies } = await build(fromFiles(ROOM));
  return Object.fromEntries(
    around(
      bodies,
      bodies.filter((b) => b.name === part),
    ).ways.map((w) => [`${w.sign > 0 ? "+" : "-"}${"xyz"[w.axis]}`, w.meets.map((m) => [m.name, +m.gap.toFixed(2)])]),
  );
};

test("what a block is against, what stops it next, and where it's free", async () => {
  assert.deepEqual(await ways("block"), {
    "+x": [["wall", 30]],
    "-x": [],
    "+y": [],
    "-y": [],
    "+z": [["shelf", 50]],
    "-z": [["floor", 0]],
  });
});
test("everything on the way out is told, nearest first", async () => {
  assert.deepEqual((await ways("shelf"))["-z"], [
    ["block", 50],
    ["floor", 70],
  ]);
});
