// Keeps what was slow to work out, so that it's worked out once. It lives outside the design, and it's always safe to delete.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const END = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
/** Changes whenever the code that makes solids or measures them does, so that nothing out of date is read. */
const VERSION = createHash("sha1")
  .update(
    ["geometry/build.ts", "geometry/solid.ts", "geometry/flat.ts", "geometry/engine.ts", "assembly/clash.ts", "fem/measure.js"]
      .map((f) => readFileSync(new URL(f.replace(/\.ts$/, END), import.meta.url)))
      .join(),
  )
  .digest("hex")
  .slice(0, 10);
const places = [process.env.GUSSET_CACHE || join(homedir(), ".cache", "gusset"), join(tmpdir(), "gusset")].map((p) => join(p, VERSION));
/** What this run has saved, in case no folder can be written to. */
const here = new Map<string, Buffer>();

export const hash = (what: unknown) => createHash("sha1").update(JSON.stringify(what)).digest("hex");
export function load(name: string): Buffer | undefined {
  for (const p of places)
    try {
      return readFileSync(join(p, name));
    } catch {}
  return here.get(name);
}
/** Written beside its place and then moved there, so that two commands at once can't spoil it. If the first folder can't be written to, a temporary one will do. */
export function save(name: string, bytes: Uint8Array | string) {
  while (places.length)
    try {
      const to = join(places[0], name),
        beside = `${to}.${process.pid}`;
      mkdirSync(places[0], { recursive: true });
      writeFileSync(beside, bytes);
      return renameSync(beside, to);
    } catch {
      places.shift();
    }
  here.set(name, Buffer.from(bytes));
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
