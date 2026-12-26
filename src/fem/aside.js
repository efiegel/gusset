// Work that doesn't depend on the rest, each piece on a core of its own: a structural model in one more pose, or a solid. Its answer is kept, for whoever asks next.
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { faultIn } from "../language/words.ts";

if (!isMainThread) work(workerData).then((got) => parentPort.postMessage(got));

async function work({ folder, model, pose, only, at, solid }) {
  const { build, openDesign } = await import("../design.ts"),
    design = openDesign(folder);
  try {
    if (solid) {
      const { solve } = await import("./solid.ts");
      await solve(design, await build(design), solid); // it's kept, so whoever asks next only looks it up
      return {};
    }
    const { solved } = await import("./answers.ts");
    await solved(folder, model, { pose, only, at });
    return {};
  } catch (e) {
    return { error: faultIn(`${model ?? solid}.${solid ? "stress" : "fem"}`, e) };
  }
}

let busy = 0;
const waiting = [];
/** Starts one piece of work, as { folder, model, pose } or { folder, solid }, and gives its answer when it's done. One core is left for the caller. */
export async function aside(job) {
  if (busy >= Math.max(1, availableParallelism() - 1)) await new Promise((go) => waiting.push(go));
  busy++;
  try {
    return await new Promise((done, fail) => {
      new Worker(new URL(import.meta.url), { workerData: job }).on("message", done).on("error", fail);
    });
  } finally {
    busy--;
    waiting.shift()?.();
  }
}
