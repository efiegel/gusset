// Everything that's known about a design, worked out afresh and gathered for a review: does it do what it has to, and what's still open?
import { boltsOf, troubles } from "../assembly/bolts.ts";
import { clashes, loose, near } from "../assembly/clash.ts";
import { build, sizes, type Built, type Design } from "../design.ts";
import { calc, calcs } from "../hand/calc.ts";
import { motion, studies } from "../motion/study.js";
import { runTest, tests } from "../strength/bench.ts";
import { models, stress } from "../strength/stress.js";
import { briefs, judge } from "./brief.ts";

/** `asks` is for a person: nothing here can answer it. */
export type Item = { says: "holds" | "fails" | "unsure" | "asks"; text: string; got?: string; why?: string };
export type Section = { title: string; items: Item[] };
export type Review = {
  title: string;
  built: Built;
  sections: Section[];
  fails: number;
  unsure: number;
  asks: number;
  /** What nothing here looked at. */ unseen: string[];
};

const STEPS = 8; // places along each joint's travel

export async function review(design: Design): Promise<Review> {
  const built = await build(design),
    { folder } = design,
    sections: Section[] = [],
    asks: Item[] = [],
    ask = (text: string, why?: string) => asks.push({ says: "asks", text, ...(why && { why }) });
  const length = (v: number) => (design.inches ? `${+(v / 25.4).toPrecision(3)} in` : `${+v.toPrecision(3)} mm`);
  /** A file with a mistake in it is a finding too, and mustn't hide the rest. */
  const tried = async (title: string, work: () => Promise<Item[]>) => {
    let items: Item[];
    try {
      items = await work();
    } catch (e) {
      const { line, message } = e as Error & { line?: number };
      items = [{ says: "fails", text: `It can't be run${line ? `, line ${line}` : ""}`, got: message }];
    }
    sections.push({ title, items });
  };

  for (const name of briefs(folder))
    await tried(`The brief: ${name}.brief`, async () => {
      const b = await judge(design, built, name);
      b.open.forEach((q) => ask(q));
      return b.checks.map((c) => ({ says: c.ok ? "holds" : "fails", text: c.text, got: c.got, why: c.why }));
    });
  if (!sections.length) ask("What does it have to do? There's no .brief file, so nothing here was checked against that.");

  await tried("Fit", async () => {
    const items: Item[] = built.problems.map((p) => ({ says: "fails", text: p })),
      now = new Set<string>();
    for (const c of await clashes(built)) {
      now.add(c.pair.join(" and "));
      items.push({ says: "fails", text: `${c.pair.join(" and ")} share room`, got: `about ${length(c.deep)} deep` });
    }
    for (const l of await loose(built)) items.push({ says: "fails", text: `${l.name} isn't joined to the rest of its weldment` });
    const bolts = boltsOf(built),
      amiss = troubles(built, length);
    for (const { text, count } of amiss) items.push({ says: "fails", text: `Bolt ${text}${count > 1 ? `, on ${count} of them` : ""}` });
    if (bolts.length && !amiss.length)
      items.push({ says: "holds", text: `${bolts.length} bolts fit their holes, and are far enough from every edge` });
    if (!items.some((i) => i.says === "fails")) items.push({ says: "holds", text: `${built.bodies.length} parts fit together, as drawn` });
    for (const j of built.joints) {
      if (j.free || !j.limit || j.limit[0] === j.limit[1]) continue;
      const met = new Set<string>();
      let stuck = "";
      for (let i = 0; i <= STEPS; i++) {
        const at = j.limit[0] + ((j.limit[1] - j.limit[0]) * i) / STEPS;
        try {
          for (const c of await clashes(await build(design, { pose: { [j.name]: at } })))
            if (!now.has(c.pair.join(" and "))) met.add(c.pair.join(" and "));
        } catch (e) {
          stuck ||= (e as Error).message;
        }
      }
      const text = `${j.name} moves through ${j.limit.map((v) => (j.does === "slides" ? length(v) : `${+v.toFixed(1)} deg`)).join(" to ")}`;
      if (stuck) items.push({ says: "fails", text, got: stuck });
      if (met.size) {
        const [first, ...rest] = met,
          alone = built.joints.filter((o) => o.limit && !o.free).length === 1;
        items.push({
          says: alone ? "fails" : "unsure",
          text: `${text}${alone ? "" : ", by itself"}`,
          got: `${first} meet${rest.length ? `, and ${rest.length} more pairs` : ""}${alone ? "" : ". Does another joint move out of the way first?"}`,
        });
      }
      if (!stuck && !met.size) items.push({ says: "holds", text, got: "nothing in the way" });
    }
    return items;
  });

  for (const name of calcs(folder))
    await tried(`By hand: ${name}.calc`, async () => {
      const s = await calc(folder, name, built);
      s.open.forEach((q) => ask(q));
      for (const g of s.guesses) ask(`${name}.calc guesses that ${g.name} is ${g.text}. Is that right?`, g.why);
      return [
        ...s.rows.flatMap((r): Item[] =>
          r.is === "check"
            ? [
                {
                  says: r.on ? "unsure" : r.ok ? "holds" : "fails",
                  text: r.text,
                  got: `${r.got}${r.on ? `. It depends on ${r.on.join(" and ")}` : ""}`,
                  why: r.why,
                },
              ]
            : [],
        ),
        ...s.outside.map((text): Item => ({ says: "unsure", text })),
      ];
    });

  /** Parts that some model or test judged. */
  const judged = new Set<string>();
  for (const name of models(folder))
    await tried(`Strength: ${name}.fem`, async () => {
      const m = await stress(folder, name),
        s = m.study();
      for (const [n, p] of m.ready.parts) if (p.kind !== "block") judged.add(n);
      for (const p of m.params.values())
        if (p.guess && !p.inline) ask(`${name}.fem guesses that ${p.name} is ${p.text}. Is that right?`, p.note);
      if (!m.ready.spec.checks.length) ask(`${name}.fem has no checks, so it judges nothing. What should hold?`);
      return s.verdicts().map((c: Record<string, any>): Item => {
        const show = (v: number) =>
            c.kind === "moves"
              ? length(v)
              : c.kind === "weight"
                ? design.inches
                  ? `${(v / 4.4482216).toFixed(1)} lb`
                  : `${(v / 9.80665).toFixed(1)} kg`
                : v.toFixed(2),
          { where } = c.worst;
        return {
          says: c.verdict === "holds" ? "holds" : c.verdict === "fails" ? "fails" : "unsure",
          text: c.text.replace(/^check /, ""),
          got: `${show(c.worst.value)}${where?.part ? `, in ${where.part}, ${where.case}` : ""}${c.verdict === "depends" ? `. It depends on ${c.on.join(" and ") || "the guesses together"}` : ""}`,
        };
      });
    });
  for (const name of tests(folder))
    await tried(`Solid test: ${name}.test`, async () => {
      const r = await runTest(design, built, name);
      judged.add(r.body.name);
      return r.verdicts.map((v) => ({
        says: v.ok,
        text: `${v.kind} ${v.kind === "moves" ? `< ${length(v.limit)}` : `>= ${v.limit}`}, "${v.case}"`,
        got: v.kind === "moves" ? length(v.limit / v.factor) : v.factor.toPrecision(3),
      }));
    });
  for (const name of studies(folder))
    await tried(`Motion: ${name}.motion`, async () => {
      const m = await motion(folder, name);
      return m.checks().map((c: { ok: boolean; text: string; unit: string; seen: number[] }) => ({
        says: c.ok ? "holds" : "fails",
        text: c.text.replace(/^check /, ""),
        got: c.seen.map((v) => (c.unit === "deg" ? `${v.toFixed(1)} deg` : length(v))).join(" to "),
      }));
    });

  // What nothing above has looked at
  const about = (b: Built["bodies"][0]) => b.part.about,
    made = built.bodies.filter((b) => about(b).bought === undefined && about(b).stands === undefined),
    plain = (list: { name: string }[]) => [...new Set(list.map((b) => b.name.replace(/\[\d+\]$/, "")))].join(", "),
    // one of a pair, or of several copies, speaks for the rest
    shapes = new Set(built.bodies.filter((b) => judged.has(b.name)).map((b) => b.key)),
    unjudged = made.filter((b) => !shapes.has(b.key));
  if (judged.size && unjudged.length) ask(`No strength model or test judges these: ${plain(unjudged)}. Do any of them matter?`);
  const unseen = [...(briefs(folder).length ? [] : ["what it has to do"]), ...(judged.size || !made.length ? [] : ["its strength"])];
  if (!judged.size && made.length) ask("Nothing here says whether it's strong enough. Does it need to be?");
  // Something that's near nothing is often a part that somebody forgot to hold up, or to connect
  const met = new Set((await near(built, 1.5, true)).flatMap((n) => n.pair)),
    alone = built.bodies.filter((b) => !met.has(b.name) && about(b).stands === undefined);
  if (alone.length && built.bodies.length > 1) ask(`These touch nothing: ${plain(alone)}. What holds them, or what are they joined to?`);
  const bare = sizes(design).filter((s) => s.within && !s.why);
  if (bare.length) ask(`These sizes have a range and no reason: ${bare.map((s) => `${s.name} (${s.file})`).join(", ")}.`);
  const light = built.bodies.filter((b) => about(b).bought !== undefined && about(b).mass === undefined);
  if (light.length) ask(`These are bought, and have no weight given: ${plain(light)}.`);
  sections.push({ title: "For a person to answer", items: asks });

  const count = (k: Item["says"]) => sections.reduce((s, t) => s + t.items.filter((i) => i.says === k).length, 0);
  return { title: design.title, built, sections, fails: count("fails"), unsure: count("unsure"), asks: count("asks"), unseen };
}
