// Everything that's known about a design, worked out afresh and gathered for a review: does it do what it has to, and what's still open?
import { matches } from "../language/names.ts";
import { boltsOf, empties, troubles } from "../assembly/bolts.ts";
import { adrift, clashes, loose } from "../assembly/clash.ts";
import { spot } from "../commands/words.ts";
import { allOf, faultIn } from "../language/words.ts";
import { build, openDesign, sizes, type Built, type Design } from "../design.ts";
import { inner } from "../files.ts";
import { calc, calcs } from "../calc/calc.ts";
import { solids, solve } from "../fem/solid.ts";
import { aside } from "../fem/aside.ts";
import { everywhere } from "../fem/answers.ts";
import { grouped, measured, merged, together } from "../fem/report.ts";
import { models, type Verdict } from "../fem/stress.ts";
import { briefs, judge } from "./brief.ts";

/** `asks` is for a person: nothing here can answer it. */
export type Item = {
  says: "holds" | "fails" | "unsure" | "asks";
  text: string;
  got?: string;
  why?: string;
  /** How many times over a limit holds: 1 is right at it. */ room?: number;
  /** What kind of thing a person is asked. */ about?: "decision" | "guess";
  /** The part that's nearest to its limit, and the load that does it. */ where?: { part: string; case?: string };
};
export type Section = { title: string; /** What was checked. */ file: string; items: Item[] };
export type Review = {
  title: string;
  built: Built;
  sections: Section[];
  fails: number;
  unsure: number;
  asks: number;
  /** What nothing here looked at. */ unseen: string[];
  /** The shapes whose strength something judged. */ judged: Set<string>;
};

export const UNRUN = "It can't be run";
const STEPS = 8; // places along each joint's travel

/** `files` picks the files whose checks are run. The main one stands for how it fits together. */
export async function review(design: Design, files = (_: string) => true): Promise<Review> {
  const built = await build(design),
    { folder } = design,
    sections: Section[] = [],
    asks: Item[] = [],
    ask = (text: string, why?: string, about?: Item["about"]) =>
      asks.push({ says: "asks", text, ...(why && { why }), ...(about && { about }) });
  const length = (v: number) => (design.inches ? `${+(v / 25.4).toPrecision(3)} in` : `${+v.toPrecision(3)} mm`);
  /** A file with a mistake in it is a finding too, and mustn't hide the rest. */
  const tried = async (title: string, file: string, work: () => Promise<Item[]>) => {
    if (!files(file)) return;
    let items: Item[];
    try {
      items = await work();
    } catch (e) {
      items = allOf(faultIn(file, e)).map((got) => ({ says: "fails", text: UNRUN, got }));
    }
    sections.push({ title, file, items });
  };

  for (const name of briefs(folder))
    await tried(`The brief: ${name}.brief`, `${name}.brief`, async () => {
      const b = await judge(design, built, name);
      b.open.forEach((q) => ask(q));
      for (const d of b.decided) if (!d.by) ask(`The designer decided: ${d.what}. Is that right?`, d.why, "decision");
      return b.checks.map((c) => ({ says: c.ok ? "holds" : "fails", text: c.text, got: c.got, why: c.why, room: c.room }));
    });
  if (!sections.length) ask("What does it have to do? There's no .brief file, so nothing here was checked against that.");

  await tried("Fit", design.entry, async () => {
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
    for (const e of empties(built))
      ask(
        `${e.empty} of the ${e.of} ${e.hole} in ${e.part} ${e.empty > 1 ? "have" : "has"} no bolt. Is one missing, or is the part turned the wrong way?`,
      );
    if (bolts.length && !amiss.length)
      items.push({ says: "holds", text: `${bolts.length} bolts fit their holes, and are far enough from every edge` });
    if (!items.some((i) => i.says === "fails"))
      items.push({ says: "holds", text: `${built.bodies.length} part${built.bodies.length === 1 ? "" : "s"} fit together, as drawn` });
    for (const j of built.joints) {
      if (j.free || !j.limit || j.limit[0] === j.limit[1]) continue;
      const met = new Set<string>(),
        stops = new Set<string>();
      let stuck = "";
      for (let i = 0; i <= STEPS; i++) {
        const at = j.limit[0] + ((j.limit[1] - j.limit[0]) * i) / STEPS;
        try {
          for (const c of await clashes(await build(design, { pose: { [j.name]: at } })))
            if (c.stops) stops.add(c.stops);
            else if (!now.has(c.pair.join(" and "))) met.add(c.pair.join(" and "));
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
      if (!stuck && !met.size)
        items.push({
          says: "holds",
          text,
          got: stops.size ? `only what's meant to stop it is in the way: "${[...stops].join('", "')}"` : "nothing in the way",
        });
    }
    return items;
  });

  for (const name of calcs(folder))
    await tried(`By hand: ${name}.calc`, `${name}.calc`, async () => {
      const s = await calc(folder, name, built);
      s.open.forEach((q) => ask(q));
      for (const g of s.guesses) ask(`${name}.calc guesses that ${g.name} is ${g.text}. Is that right?`, g.why, "guess");
      return [
        ...s.rows.flatMap((r): Item[] =>
          r.is === "check"
            ? [
                {
                  says: r.on ? "unsure" : r.ok ? "holds" : "fails",
                  text: r.text,
                  got: `${r.got}${r.on ? `. It depends on ${r.on.join(" and ")}` : ""}`,
                  why: r.why,
                  room: r.room,
                },
              ]
            : [],
        ),
        ...s.outside.map((text): Item => ({ says: "unsure", text })),
      ];
    });

  /** Parts that some model or test judged. */
  const judged = new Set<string>(),
    /** And their shapes: one of a pair, or of several copies, speaks for the rest. An assembly inside this one brings its own. */ shapes =
      new Set<string>();
  const verdict = (
    c: Pick<Verdict, "kind" | "text" | "scale" | "turns" | "from" | "limit" | "worst" | "on"> & { verdict: string },
  ): Item => {
    const { where } = c.worst;
    const more = !["moves", "weight", "hold"].includes(c.kind);
    return {
      room: c.from !== undefined || !Number.isFinite(c.worst.value) ? undefined : more ? c.worst.value / c.limit : c.limit / c.worst.value,
      says: c.verdict === "holds" ? "holds" : c.verdict === "fails" ? "fails" : "unsure",
      text: c.text,
      ...(where?.part && { where: { part: where.part, case: where.case } }),
      got: `${measured(c, c.worst.value, design.inches)}${where?.part ? `, in ${where.part}, ${where.case}` : ""}${c.verdict === "depends" ? `. It depends on ${c.on.join(" and ") || "the guesses together"}` : ""}`,
    };
  };
  // Every pose but the first, and every solid, runs beside the rest of this
  const beside = new Map(
    solids(folder)
      .filter((s) => files(`${s}.stress`))
      .map((solid) => [solid, aside({ folder, solid })]),
  );
  const moving = built.joints.filter((j) => j.limit && !j.free).map((j) => j.name);
  for (const name of models(folder))
    await tried(`Structure: ${name}.fem`, `${name}.fem`, async () => {
      const all = (await everywhere(folder, name)).map((k) => k.digest),
        [{ model, pose: first, parts }] = all,
        pieces = Object.entries(model.kinds).filter(([, kind]) => kind !== "block");
      const poses = all.filter((d) => !d.only).map((d) => d.pose);
      if (moving.length && all.length < 2)
        ask(
          `${name}.fem is solved only ${first === "drawn" ? "as drawn" : first}, but ${moving.slice(0, 3).join(", ")} can move. Is that where it's loaded worst? It can be judged in more, as in: poses drawn, raised`,
        );
      const strong = model.checks.filter((c) => ["strength", "breaking"].includes(c.kind));
      for (const [n] of pieces) if (strong.some((c) => matches(c.part ?? "*", n))) judged.add(n);
      for (const p of model.guesses) if (!p.file) ask(`${name}.fem guesses that ${p.name} is ${p.text}. Is that right?`, p.note, "guess");
      const items = merged(all).map(({ v, says, on, pose, several }): Item => {
        const one = verdict({ ...v, on, verdict: says.toLowerCase() });
        return {
          ...one,
          text: `${one.text}${v.through ? ` through ${v.through}` : ""}${v.when ? ` when ${v.when}` : ""}`,
          got: `${one.got}${several && poses.length + (v.through ? 1 : 0) > 1 ? `, ${pose === "drawn" ? "as drawn" : pose}` : ""}`,
        };
      });
      for (const d of all) for (const t of d.tips) items.push({ says: "fails", text: `"${t.case}" stands`, got: t.why });
      // The worst case of each reason, or of none
      for (const list of Map.groupBy(
        all.flatMap((d) => d.rubs),
        (r) => r.why,
      ).values()) {
        const { need, all: whole, case: c, why } = list.reduce((a, b) => (b.need > a.need ? b : a)),
          who = grouped([...new Set(list.map((r) => r.who))]),
          got = `it needs friction of ${need.toFixed(2)}, more than any floor has, in "${c}"${whole > 0.6 ? "" : `. ${together(whole)}`}`;
        if (why) ask(`${name}.fem says why ${who} won't slide: ${got}. Is that so?`, why);
        else items.push({ says: "unsure", text: `${who} stays put on the floor`, got });
      }
      const least = [...parts].sort((a, b) => a.factor - b.factor)[0];
      if (!strong.length && least)
        items.push({
          says: "unsure",
          text: `${name}.fem has no check on strength`,
          got: `${least.factor.toFixed(2)} is the lowest factor, in ${least.name}, ${least.case}. Is that enough?`,
        });
      return items;
    });
  for (const name of solids(folder))
    await tried(`Stress: ${name}.stress`, `${name}.stress`, async () => {
      await beside.get(name);
      const r = await solve(design, built, name);
      r.judges.forEach((n) => judged.add(n));
      if (r.typed && !r.modeled && models(folder).length)
        ask(
          `${name}.stress has a load that was typed in, and ${models(folder)[0]}.fem works out loads too. Should it come from there? Then write: loads from ${models(folder)[0]}`,
        );
      // What's left out beside a sharp corner is only worth a question if it would turn a check
      for (const c of r.checks) {
        if (c.kind !== "strength") continue;
        const f = r.look.found.reduce((a, b) => ((b.corner?.reads ?? 0) > (a.corner?.reads ?? 0) ? b : a)),
          own = Math.min(...r.verdicts.filter((v) => v.line === c.line).map((v) => v.factor)),
          factor = f.corner && (r.yields * r.keep) / f.corner.reads;
        if (factor && factor < c.limit && own > c.limit)
          ask(
            `${name}.stress doesn't count the stress beside a sharp corner near ${spot(design, f.corner!.at)}. With it, the strength there would be ${factor.toPrecision(3)}, and not ${own.toPrecision(3)}. Should that corner have a fillet?`,
          );
      }
      // Each check by its hardest case
      return [...new Set(r.verdicts.map((v) => v.line))].map((line): Item => {
        const mine = r.verdicts.filter((v) => v.line === line),
          v = mine.reduce((a, b) => (b.factor < a.factor ? b : a));
        return {
          says: (["fails", "unsure", "holds"] as const).find((k) => mine.some((o) => o.ok === k))!,
          room: v.kind === "moves" ? v.factor : v.factor / v.limit,
          text: `${v.kind}() ${v.kind === "moves" ? `< ${length(v.limit)}` : `> ${v.limit}`}`,
          got: `${v.kind === "moves" ? length(v.limit / v.factor) : v.factor.toPrecision(3)}${mine.length > 1 ? `, in "${v.case}"` : ""}`,
        };
      });
    });
  // An assembly with checks of its own is a design by itself, and has to pass its own review
  for (const part of inner(folder))
    await tried(`On its own: ${part}`, part, async () => {
      const r = await review(openDesign(part)),
        failing = (r.judged.forEach((k) => shapes.add(k)), r.sections).flatMap((s) =>
          s.items.filter((i) => i.says === "fails" || i.says === "unsure").map((i) => i.text),
        );
      return [
        {
          says: r.fails ? "fails" : r.unsure ? "unsure" : "holds",
          text: r.title,
          got: `${r.fails} fail, ${r.unsure} unsure, ${r.asks} open${failing.length ? `: ${failing.slice(0, 3).join("; ")}` : ""}`,
        },
      ];
    });

  // What nothing above has looked at
  for (const b of built.bodies) if (judged.has(b.name)) shapes.add(b.key);
  const about = (b: Built["bodies"][0]) => b.part.about,
    made = built.bodies.filter((b) => about(b).bought === undefined && about(b).stands === undefined),
    plain = (list: { name: string }[]) => grouped(list.map((b) => b.name)),
    unjudged = made.filter((b) => !shapes.has(b.key));
  if (shapes.size && unjudged.length) ask(`No strength model or test judges these: ${plain(unjudged)}. Do any of them matter?`);
  const unseen = [
    ...(briefs(folder).length ? [] : ["what it has to do"]),
    ...(shapes.size && unjudged.length ? [`the strength of ${unjudged.length} part${unjudged.length > 1 ? "s" : ""}`] : []),
    ...(shapes.size || !made.length ? [] : ["its strength"]),
  ];
  if (!shapes.size && made.length && !models(folder).length && !solids(folder).length)
    ask("Nothing here says whether it's strong enough. Does it need to be?");
  // Something that's near nothing is often a part that somebody forgot to hold up, or to connect
  const lost = files(design.entry) ? await adrift(built) : [],
    alone = lost.filter((g) => g.length === 1).flat();
  if (alone.length) ask(`These touch nothing: ${grouped(alone)}. What holds them, or what are they joined to?`);
  for (const g of lost) if (g.length > 1) ask(`These touch only each other, and nothing else: ${grouped(g)}. What holds them to the rest?`);
  const bare = sizes(design).filter((s) => s.within && !s.why);
  if (bare.length) ask(`These sizes have a range and no reason: ${bare.map((s) => `${s.name} (${s.file})`).join(", ")}.`);
  const light = built.bodies.filter((b) => about(b).bought !== undefined && !b.grams);
  if (light.length) ask(`These are bought, and have no weight given: ${plain(light)}.`);
  sections.push({ title: "For a person to answer", file: "", items: asks });

  const count = (k: Item["says"]) => sections.reduce((s, t) => s + t.items.filter((i) => i.says === k).length, 0);
  return {
    title: design.title,
    built,
    sections,
    fails: count("fails"),
    unsure: count("unsure"),
    asks: count("asks"),
    unseen,
    judged: shapes,
  };
}
