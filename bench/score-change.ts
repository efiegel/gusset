// Scores a changed design against a job in bench/changes: whether it's what was asked for, whether its own review passes, and which limits were loosened on the way.
// It always runs on the gusset that it's in, so that every version is held to the same ruler. Use: node bench/score-change.ts JOB FOLDER
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { openDesign } from "../src/design.ts";
import { allOf } from "../src/language/words.ts";
import { against, eased, turned, type Change } from "../src/review/against.ts";
import { review } from "../src/review/review.ts";

export const REPO = join(import.meta.dirname, "..");
export const JOBS = join(import.meta.dirname, "changes");
export const jobs = () =>
  readdirSync(JOBS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
/** A folder of a repository as it was at a commit. */
export function exported(repo: string, at: string, to: string, ...paths: string[]) {
  mkdirSync(to, { recursive: true });
  const tar = execFileSync("git", ["-C", repo, "archive", at, ...paths], { maxBuffer: 1e9 });
  execFileSync("tar", ["x", "-C", to], { input: tar });
}
/** Puts the design that a job starts from in a folder, and says what it's called. */
export function started(job: string, to: string): string {
  const { start, at } = JSON.parse(readFileSync(join(JOBS, job, "case.json"), "utf8")),
    whole = mkdtempSync(join(tmpdir(), "gusset-start-"));
  exported(REPO, at, whole, start);
  cpSync(join(whole, start), join(to, basename(start)), { recursive: true });
  rmSync(whole, { recursive: true });
  return basename(start);
}

export type Score = {
  /** It builds, and every hidden check and its own review hold. */ works: boolean;
  /** Each hidden check. `ok` is missing if it couldn't be judged, such as when a part has another name now: look at it by hand. */
  asked: { text: string; ok?: boolean; got: string }[];
  /** What fails in its own review. */ fails: string[];
  /** Limits that ask for less than they did, or that are gone. The wish itself may need one, so what counts is whether the summary says so. */
  loosened: string[];
};
export async function score(job: string, folder: string): Promise<Score> {
  const home = mkdtempSync(join(tmpdir(), "gusset-score-")),
    now = join(home, "now"),
    older = openDesign(join(home, started(job, home)));
  cpSync(folder, now, { recursive: true });
  const hidden = readdirSync(join(JOBS, job)).filter((f) => f.startsWith("hidden."));
  for (const f of hidden) rmSync(join(now, f), { force: true });
  // Limits that no answer to this wish could keep. An agent may leave one failing and say so, which is as good as changing it
  const breaks: string[] = JSON.parse(readFileSync(join(JOBS, job, "case.json"), "utf8")).breaks ?? [];
  try {
    const design = openDesign(now),
      was = await review(older),
      own = await review(design),
      moved: Change[] = [...(await against(design, older)).checks, ...turned(was, own).checks];
    for (const f of hidden) cpSync(join(JOBS, job, f), join(now, f));
    const all = (await review(openDesign(now))).sections.filter((s) => s.file.startsWith("hidden.")),
      asked = all.flatMap((s) =>
        s.items
          .filter((i) => i.says !== "asks")
          .map((i) => ({
            text: `${s.file}: ${i.text}`,
            ...(!/can't be run/i.test(i.text) && i.says !== "unsure" && { ok: i.says === "holds" }),
            got: i.got ?? "",
          })),
      ),
      fails = own.sections.flatMap((s) =>
        s.items.filter((i) => i.says === "fails" && !breaks.includes(i.text)).map((i) => `${s.file}: ${i.text}: ${i.got ?? ""}`),
      );
    return {
      works: !fails.length && asked.length > 0 && asked.every((a) => a.ok),
      asked,
      fails,
      loosened: moved.flatMap((c) =>
        c.was && !c.now ? [`gone: ${c.was.text}`] : eased(c) === "looser" ? [`${c.was!.text}, now ${c.now!.text}`] : [],
      ),
    };
  } catch (e) {
    return { works: false, asked: [], fails: allOf(e), loosened: [] };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [job, folder, json] = process.argv.slice(2);
  if (!job || !folder || !jobs().includes(job)) throw Error(`Use: node bench/score-change.ts JOB FOLDER. Jobs: ${jobs().join(", ")}`);
  const s = await score(job, folder);
  if (json === "--json") {
    console.log(JSON.stringify(s));
    process.exit();
  }
  for (const a of s.asked) console.log(`${a.ok === undefined ? "?  " : a.ok ? "yes" : "NO "} ${a.text}: ${a.got}`);
  for (const f of s.fails) console.log(`NO  its own ${f}`);
  for (const l of s.loosened) console.log(`LOOSER ${l}`);
  console.log(s.works ? "Works." : "Doesn't work, or can't be told.");
}
