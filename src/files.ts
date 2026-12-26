// The files beside a design. A design is a folder, or one assembly in it, such as mill/head.asm, which can be worked on by itself.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const ALONE = /\.(asm|weld|part)$/;
/** The folder that a design is in. */
export const folderOf = (design: string) => (ALONE.test(design) ? dirname(design) : design);
/** The file that it starts at, if it isn't main. */
export const entryOf = (design: string) => (ALONE.test(design) && !basename(design).startsWith("main.") ? basename(design) : undefined);
export const fileOf = (design: string, name: string) => join(folderOf(design), name);

/**
 * The design's own files with an ending, such as ".fem", without it. What's named after an assembly is that one's: head.fem, and head-raised.fem,
 * go with head.asm, and not with main.
 */
export function named(design: string, ending: string): string[] {
  const folder = folderOf(design);
  if (!existsSync(folder)) return [];
  const all = readdirSync(folder),
    mine = entryOf(design)?.replace(ALONE, ""),
    others = all.filter((f) => f.endsWith(".asm") && f !== "main.asm").map((f) => f.slice(0, -4)),
    goes = (name: string, to: string) => name === to || name.startsWith(`${to}-`);
  return all
    .filter((f) => f.endsWith(ending))
    .map((f) => f.slice(0, -ending.length))
    .filter((n) => (mine ? goes(n, mine) : !others.some((o) => goes(n, o))))
    .sort();
}
/** The design that a file belongs to by its name: head.calc and head-raised.calc to head.asm if there is one, and any other to main. */
export function ownerOf(design: string, name: string): string {
  const folder = folderOf(design),
    asm = readdirSync(folder).find(
      (f) => f.endsWith(".asm") && f !== "main.asm" && (name === f.slice(0, -4) || name.startsWith(`${f.slice(0, -4)}-`)),
    );
  return asm ? join(folder, asm) : folder;
}
export const text = (design: string, name: string) => readFileSync(fileOf(design, name), "utf8");
/** The assemblies in a folder that have checks of their own, each a design by itself. */
export const inner = (design: string): string[] =>
  entryOf(design)
    ? []
    : readdirSync(folderOf(design))
        .filter((f) => f.endsWith(".asm") && f !== "main.asm")
        .map((f) => fileOf(design, f))
        .filter((d) => [".brief", ".fem", ".calc", ".stress"].some((e) => named(d, e).length));
