// Keeps what was slow to work out, so that it's worked out once. It lives outside the design, and it's always safe to delete.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const END = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
/** Changes whenever the code that makes solids or measures them does, so that nothing out of date is read. */
const VERSION = createHash("sha1")
  .update(
    ["geometry/build.ts", "geometry/solid.ts", "geometry/engine.ts", "assembly/clash.ts", "strength/measure.js"]
      .map((f) => readFileSync(new URL(f.replace(/\.ts$/, END), import.meta.url)))
      .join(),
  )
  .digest("hex")
  .slice(0, 10);
const FOLDER = join(process.env.GUSSET_CACHE ?? join(homedir(), ".cache", "gusset"), VERSION);

export const hash = (what: unknown) => createHash("sha1").update(JSON.stringify(what)).digest("hex");
export const load = (name: string): Buffer | undefined => {
  try {
    return readFileSync(join(FOLDER, name));
  } catch {
    return undefined;
  }
};
/** Written beside its place and then moved there, so that two commands at once can't spoil it. */
export function save(name: string, bytes: Uint8Array | string) {
  const to = join(FOLDER, name),
    beside = `${to}.${process.pid}`;
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(beside, bytes);
  renameSync(beside, to);
}

/** Many small answers in one file, by name. They're saved when the command ends. */
export function notes<T>(name: string) {
  let known: Record<string, T> | undefined,
    grew = false;
  const all = () => (known ??= JSON.parse(load(`${name}.json`)?.toString() ?? "{}") as Record<string, T>);
  process.on("exit", () => {
    if (grew) save(`${name}.json`, JSON.stringify(known));
  });
  return {
    get(key: string, make: () => T): T {
      const have = all()[key];
      if (have !== undefined) return have;
      grew = true;
      return (all()[key] = make());
    },
    has: (key: string) => key in all(),
  };
}
