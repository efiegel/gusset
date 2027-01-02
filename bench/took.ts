// What a run took, from its stream and gusset's own log.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Took = {
  /** At API prices. */ cost: number;
  /** From start to end, without the API's own stalls. */ seconds: number;
  /** Replies that ran something. */ steps: number;
  /** Results that were an error: of gusset, the shell, or Claude Code. */ stumbles: number;
  /** Calls that the sandbox got in the way of. More than one or two say that this benchmark is broken, and not the agent. */ blocked: number;
  /** Times that gusset was run, and how many of them couldn't. */ commands: number;
  couldnt: number;
  /** Pictures that it was shown or opened. */ pictures: number;
};
const lines = (f: string) =>
  existsSync(f)
    ? readFileSync(f, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

export function took(room: string): Took & { summary: string; claude: string; ended: boolean } {
  const all = lines(join(room, "stream.jsonl")),
    last = all.findLast((e) => e.type === "result"),
    steps = new Set<string>();
  let stumbles = 0,
    blocked = 0,
    pictures = 0,
    stalls = 0;
  for (const [i, e] of all.entries()) {
    if (e.subtype === "api_retry" && all[i + 1]) stalls += all[i + 1].t - e.t;
    for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (b.type === "tool_use") steps.add(e.message.id);
      if (b.type !== "tool_result") continue;
      const parts = typeof b.content === "string" ? [{ type: "text", text: b.content }] : (b.content ?? []),
        text = parts.map((p: { text?: string }) => p.text ?? "").join("\n");
      pictures += parts.filter((p: { type: string }) => p.type === "image").length;
      if (/operation not permitted/i.test(text)) blocked++;
      // gusset says 2 for a design that fails, which is an answer and not a stumble
      if (/^(ERROR|Traceback|\w*Error:) ?/m.test(text) || (b.is_error && !/^(Error: )?Exit code 2\b/.test(text))) stumbles++;
    }
  }
  const log = lines(join(room, "work/.commands.log")) as { code: number }[];
  return {
    cost: +(last?.total_cost_usd ?? 0).toFixed(3),
    seconds: all.length ? Math.round((all.at(-1).t - all[0].t - stalls) / 1000) : 0,
    steps: steps.size,
    stumbles,
    blocked,
    commands: log.length,
    couldnt: log.filter((l) => l.code === 1).length,
    pictures,
    summary: last?.result ?? "",
    claude: all.find((e) => e.subtype === "init")?.claude_code_version ?? "",
    ended: last?.subtype === "success",
  };
}
