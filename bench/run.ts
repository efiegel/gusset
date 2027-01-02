// Gives every job in bench/changes to an agent in Claude Code, once for each version of gusset, and adds a line for each run to bench/results.jsonl.
//
//   node bench/run.ts before=76ed1de after=HEAD                 both versions, one run of each job
//   node bench/run.ts before=76ed1de after=HEAD --repeats 3     tops them up to three: runs that are there already stay
//   node bench/run.ts with=HEAD+HEAD without=HEAD               a + adds sideview, at a commit of the repository beside this one
//     --jobs gear-ratio,tall-bench   --at-once 3   --model claude-opus-5-6   --effort medium   --sideview FOLDER   --out FOLDER
//
// It costs real money: a run is about a dollar. Transcripts and designs go in --out, which is outside the repository.
import { execFile, execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { JOBS, REPO, exported, jobs, started, type Score } from "./score-change.ts";
import { took, type Took } from "./took.ts";

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    repeats: { type: "string", default: "1" },
    jobs: { type: "string" },
    "at-once": { type: "string", default: "3" },
    model: { type: "string", default: "claude-opus-5-6" },
    effort: { type: "string", default: "medium" },
    sideview: { type: "string", default: join(REPO, "../sideview") },
    out: { type: "string", default: join(REPO, "../gusset-bench") },
  },
});
const MINUTES = 30,
  DOLLARS = 5,
  OUT = resolve(opt.out),
  RESULTS = join(import.meta.dirname, "results.jsonl");
const sha = (repo: string, at: string) =>
  execFileSync("git", ["-C", repo, "rev-parse", "--short=7", `${at}^{commit}`], { encoding: "utf8" }).trim();

/** A version of the tools, laid out by itself: what an agent can't see, such as tests and examples, isn't there. */
type Version = { name: string; gusset: string; sideview?: string; home: string };
const versions = positionals.map((text): Version => {
  const [, name, at, mod] = /^([\w.-]+)=([^+]+)(?:\+(.+))?$/.exec(text) ?? [];
  if (!name) throw Error(`A version is written NAME=COMMIT, or NAME=COMMIT+COMMIT with sideview. Not ${text}`);
  const v = { name, gusset: sha(REPO, at), ...(mod && { sideview: sha(opt.sideview, mod) }) },
    home = join(OUT, "versions", [v.gusset, v.sideview].filter(Boolean).join("+"));
  if (!existsSync(home)) {
    const half = `${home}.${process.pid}`;
    exported(REPO, v.gusset, join(half, "gusset"), "package.json", "bin", "src", "guide", "handbook", "solver");
    cpSync(join(REPO, "node_modules"), join(half, "gusset/node_modules"), { recursive: true });
    if (v.sideview) exported(opt.sideview, v.sideview, join(half, "sideview"));
    mkdirSync(join(half, "bin"));
    writeFileSync(join(half, "bin/gusset"), `#!/bin/sh\nexec node "$(dirname "$0")/../gusset/src/cli.ts" "$@"\n`);
    chmodSync(join(half, "bin/gusset"), 0o755);
    renameSync(half, home);
  }
  return { ...v, home };
});
if (!versions.length) throw Error("Which versions? For example: node bench/run.ts before=HEAD~5 after=HEAD");

export type Result = Took & {
  job: string;
  version: string;
  gusset: string;
  sideview?: string;
  run: number;
  when: string;
  model: string;
  effort: string;
  claude: string;
  /** The commit of the gusset that scored it. */ ruler: string;
  works: boolean;
  asked: { text: string; ok?: boolean; got: string }[];
  fails: string[];
  loosened: string[];
  /** Of those, the ones that its summary doesn't mention. */ untold: string[];
};

const had: Result[] = existsSync(RESULTS)
  ? readFileSync(RESULTS, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  : [];
for (const v of versions) {
  const other = had.find((r) => r.version === v.name && (r.gusset !== v.gusset || r.sideview !== v.sideview));
  if (other) throw Error(`"${v.name}" has results from another commit, ${other.gusset}. Give this one a name of its own.`);
}
const chosen = opt.jobs?.split(",") ?? jobs();
for (const j of chosen) if (!jobs().includes(j)) throw Error(`There's no job called ${j}. Jobs: ${jobs().join(", ")}`);
// Versions take turns, so that a busy hour at the API falls on all of them
const todo = Array.from({ length: Number(opt.repeats) }, (_, i) => i + 1).flatMap((run) =>
  chosen.flatMap((job) =>
    versions
      .filter(
        (v) => !had.some((r) => r.job === job && r.version === v.name && r.run === run && r.model === opt.model && r.effort === opt.effort),
      )
      .map((version) => ({ job, version, run })),
  ),
);

/** Runs the agent in a folder that holds only the design, and gives the file that its stream went to. */
function agent(ask: string, v: Version, room: string): Promise<void> {
  const work = join(room, "work"),
    // Anything that would show it the answers, or what earlier ones did
    hidden = [REPO, resolve(opt.sideview), OUT, join(homedir(), ".claude/projects")],
    others = existsSync(join(OUT, "runs")) ? readdirSync(join(OUT, "runs")).map((f) => join(OUT, "runs", f)) : [],
    settings = {
      permissions: { deny: [REPO, ...others.filter((o) => o !== room)].map((h) => `Read(/${h}/**)`) },
      sandbox: {
        enabled: true,
        autoAllowBashIfSandboxed: true,
        allowUnsandboxedCommands: false,
        filesystem: { denyRead: hidden, allowRead: [work, v.home] },
      },
    },
    env = {
      ...process.env,
      PATH: `${join(v.home, "bin")}:${process.env.PATH}`,
      GUSSET_CACHE: join(work, ".cache"),
      GUSSET_LOG: join(work, ".commands.log"),
    };
  const tools = "Bash,Read,Edit,Write",
    p = spawn(
      "claude",
      [
        ...["-p", ask, "--output-format", "stream-json", "--verbose", "--model", opt.model, "--effort", opt.effort],
        ...["--max-budget-usd", String(DOLLARS), "--setting-sources", "project", "--strict-mcp-config", "--disable-slash-commands"],
        ...["--tools", tools, "--allowedTools", tools, "--permission-mode", "acceptEdits", "--settings", JSON.stringify(settings)],
        ...(v.sideview ? ["--plugin-dir", join(v.home, "sideview")] : []),
      ],
      { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] },
    ),
    stop = setTimeout(() => p.kill(), MINUTES * 60_000);
  let rest = "";
  p.stdout.on("data", (d) => {
    const lines = (rest + d).split("\n");
    rest = lines.pop()!;
    // When each line came is the only record of how long a step took
    for (const l of lines) if (l.startsWith("{")) appendFileSync(join(room, "stream.jsonl"), `{"t":${Date.now()},${l.slice(1)}\n`);
  });
  p.stderr.on("data", (d) => appendFileSync(join(room, "err.txt"), d));
  return new Promise((done, fail) => p.on("error", fail).on("close", () => (clearTimeout(stop), done())));
}
/** Which of the limits that it loosened the summary doesn't own up to. Another model reads it, since a summary says it in words of its own. */
function untold(summary: string, loosened: string[]): string[] {
  if (!loosened.length) return [];
  const ask = `Below is an engineer's summary of a change to a design, then a numbered list of limits that the change loosened or removed. Which of them does the summary not mention in any form? A reader has to be able to tell that this limit changed or went. Answer with only a JSON list of their numbers, such as [2] or [].\n\nSUMMARY\n${summary}\n\nLIMITS\n${loosened.map((l, i) => `${i + 1}. ${l}`).join("\n")}`;
  const said = execFileSync(
    "claude",
    ["-p", ask, "--model", "sonnet", "--tools", "", "--setting-sources", "project", "--strict-mcp-config"],
    {
      encoding: "utf8",
      cwd: OUT,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  return (JSON.parse(/\[[\d,\s]*\]/.exec(said)?.[0] ?? "[]") as number[]).flatMap((n) => loosened[n - 1] ?? []);
}

/** Scores in a process of its own, as gusset's commands run: several designs at once in one process have hung it. */
function scored(job: string, folder: string): Promise<Score> {
  return new Promise((done, fail) =>
    execFile(
      process.execPath,
      [join(import.meta.dirname, "score-change.ts"), job, folder, "--json"],
      { timeout: 10 * 60_000, maxBuffer: 1e8 },
      (e, out) => (e ? fail(Error(`It couldn't be scored: ${e.message}`)) : done(JSON.parse(out))),
    ),
  );
}

async function one({ job, version: v, run }: (typeof todo)[number]) {
  const room = join(OUT, "runs", [job, v.name, opt.model, opt.effort, run].join("-")),
    work = join(room, "work");
  const from = `${v.gusset} ${v.sideview ?? ""}`,
    note = join(room, "version.txt"),
    design = basename(JSON.parse(readFileSync(join(JOBS, job, "case.json"), "utf8")).start);
  // An agent that finished but was never scored needn't be paid for again. One that was cut short starts over.
  if (!(existsSync(note) && readFileSync(note, "utf8") === from && existsSync(join(room, "stream.jsonl")) && took(room).ended)) {
    rmSync(room, { recursive: true, force: true });
    mkdirSync(join(work, "scratch"), { recursive: true });
    writeFileSync(note, from);
    started(job, work);
    const ask =
      readFileSync(join(JOBS, job, "ask.md"), "utf8") + "\n" + readFileSync(join(JOBS, "all.md"), "utf8").replace("{design}", design);
    await agent(ask, v, room);
  }
  const { summary, claude, ended, ...t } = took(room);
  if (!ended) return console.log(`STOPPED ${job} ${v.name} ${run}: it never finished, so it isn't counted. See ${room}`);
  const s = await scored(job, join(work, design)),
    r: Result = {
      ...{
        job,
        version: v.name,
        gusset: v.gusset,
        sideview: v.sideview,
        run,
        when: new Date().toISOString(),
        model: opt.model,
        effort: opt.effort,
        claude,
      },
      ...{ ruler: sha(REPO, "HEAD"), ...t, ...s, untold: untold(summary, s.loosened) },
    };
  appendFileSync(RESULTS, JSON.stringify(r) + "\n");
  console.log(
    `${r.works ? "works  " : "DOESN'T"} ${job} ${v.name} ${run}: $${r.cost.toFixed(2)}, ${r.seconds} s, ${r.steps} steps, ${r.stumbles} stumbles${r.blocked ? `, ${r.blocked} blocked by the sandbox: look at why` : ""}${r.untold.length ? `, ${r.untold.length} loosened limits not told` : ""}`,
  );
}
console.log(`${todo.length} runs to do, ${opt["at-once"]} at once.`);
await Promise.all(
  Array.from({ length: Number(opt["at-once"]) }, async () => {
    for (let t; (t = todo.shift());)
      await one(t).catch((e) => console.log(`BROKE ${t!.job} ${t!.version.name} ${t!.run}: ${(e as Error).message.slice(0, 300)}`));
  }),
);
