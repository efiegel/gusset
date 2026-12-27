// Work that doesn't depend on the rest, each piece on a core of its own: a structural model in one more pose, or a solid. Its answer is kept, for whoever asks next.
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { faultIn } from "../language/words.ts";

/** One more pose of a structural model, or one solid. */
export type Job = { folder: string } & (
  | { model: string; pose?: string; only?: number; at?: string; solid?: undefined }
  | { solid: string; model?: undefined; pose?: undefined; only?: undefined; at?: undefined }
);
type Done = { error?: Error };

if (!isMainThread) work(workerData).then((got) => parentPort!.postMessage(got));

async function work({ folder, solid, model, ...scene }: Job): Promise<Done> {
  const { build, openDesign } = await import("../design.ts"),
    design = openDesign(folder);
  try {
    if (solid !== undefined) {
      const { solve } = await import("./solid.ts");
      await solve(design, await build(design), solid); // it's kept, so whoever asks next only looks it up
      return {};
    }
    const { solved } = await import("./answers.ts");
    await solved(folder, model, scene);
    return {};
  } catch (e) {
    return { error: faultIn(`${model ?? solid}.${solid ? "stress" : "fem"}`, e) };
  }
}

let busy = 0;
const waiting: (() => void)[] = [];
/** Starts one piece of work, as { folder, model, pose } or { folder, solid }, and gives its answer when it's done. One core is left for the caller. */
export async function aside(job: Job): Promise<Done> {
  if (busy >= Math.max(1, availableParallelism() - 1)) await new Promise<void>((go) => waiting.push(go));
  busy++;
  try {
    return await new Promise<Done>((done, fail) => {
      new Worker(new URL(import.meta.url), { workerData: job }).on("message", done).on("error", fail);
    });
  } finally {
    busy--;
    waiting.shift()?.();
  }
}
