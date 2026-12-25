// Prints how a mechanism moves, from NAME.motion. A thin layer over tools/motion/study.mjs.
import { existsSync, writeFileSync } from "node:fs";
import { chart } from "../motion/chart.js";
import { motion, studies } from "../motion/study.js";
import { openDesign, readPose } from "../design.ts";
import { Done, quit } from "./done.ts";

export default async function run(args) {
  const USE = `Use: gusset motion FOLDER [NAME] [--pose JOINT=5] [--steps 24] [--csv out.csv] [--chart out.svg]
NAME is the motion study NAME.motion in that folder. See gusset guide motion.`;
  const words = [],
    opt = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) words.push(a);
    else if (["pose", "steps", "csv", "chart"].includes(a.slice(2)) && args[i + 1]) opt[a.slice(2)] = args[++i];
    else quit(`I don't know ${a}.\n\n${USE}`);
  }
  const [folder, given] = words;
  if (!folder) quit(USE);
  if (!existsSync(folder)) quit(`There's no folder ${folder}.`);
  const found = studies(folder),
    name = given ?? found[0];
  if (!found.length) quit(`${folder} has no motion study yet. Write one as NAME.motion: see gusset guide motion.`);
  if (!found.includes(name)) quit(`There's no ${name}.motion in ${folder}. It has: ${found.join(", ")}.`);
  if (!given && found.length > 1) quit(`Name one: ${found.join(", ")}.`);

  let bad = false;
  try {
    const pose = readPose(openDesign(folder), opt.pose) ?? {};
    report(await motion(folder, name, { pose, steps: Number(opt.steps ?? 24) }));
  } catch (e) {
    if (e instanceof Done) throw e;
    console.log(`ERROR ${name}.motion${e.line ? `:${e.line}` : ""} ${e.message}`);
    bad = true;
  }
  throw new Done(bad ? 2 : 0);

  function report(m) {
    const { study, joint, rows, inch } = m,
      unit = joint.does === "slides" ? "mm" : "deg",
      r = (v, n = 3) => String(+v.toPrecision(n)),
      len = (v) => (inch ? `${r(v / 25.4)} in` : `${r(v)} mm`),
      force = (v) => (inch ? `${Math.round(v / 4.4482216)} lb` : `${Math.round(v)} N`),
      stiff = (v) => (inch ? `${r(v * 5.710147)} lb/in` : `${r(v)} N/mm`),
      angle = (w) => ["slope", "heading"].includes(w?.kind),
      where = (p) => `${joint.name} = ${r(p.at)} ${unit}`;
    console.log(`MOTION ${study.title}: ${joint.name} from ${r(rows[0].at)} to ${r(rows.at(-1).at)} ${unit}`);
    const heads = [...study.watches.map((w) => [w.name, angle(w)]), ...study.springs.map((s) => [s.name, false])],
      cell = (v, deg) => (deg ? v.toFixed(2) : inch ? (v / 25.4).toFixed(3) : v.toFixed(1));
    const wide = Math.max(10, ...heads.map(([h]) => h.length + 6));
    console.log(
      `  ${`${joint.name}, ${unit}`.padStart(14)}${heads.map(([h, deg]) => `${h}, ${deg ? "deg" : inch ? "in" : "mm"}`.padStart(wide)).join("")}`,
    );
    const every = Math.max(1, Math.round(rows.length / 9));
    rows.forEach((row, i) => {
      if (i % every && i !== rows.length - 1) return;
      console.log(`  ${row.at.toFixed(2).padStart(14)}${heads.map(([h, deg]) => cell(row[h], deg).padStart(wide)).join("")}`);
    });
    for (const s of study.springs) {
      const short = Math.min(...rows.map((x) => x[s.name])),
        long = Math.max(...rows.map((x) => x[s.name]));
      if (short < s.shortest)
        ((bad = true), console.log(`FAILS ${s.name} is squeezed to ${len(short)}, and it can't go below ${len(s.shortest)}.`));
      if (long > s.free)
        console.log(`NOTE ${s.name} comes loose at full droop: it's ${len(s.free)} long when free, and the gap opens to ${len(long)}.`);
    }
    if (m.push) {
      const [a, b] = [m.push[0], m.push.at(-1)];
      console.log(
        `GROUND at ${study.load.place}: it moves ${len(b.s)} in all, and needs ${force(a.force)} at full droop to ${force(b.force)} fully up.`,
      );
      for (const x of study.rests) {
        const p = m.rest(x.mass),
          near = [m.pushed(Math.max(0, p.s - 1)), m.pushed(Math.min(b.s, p.s + 1))];
        if (p.bottoms) ((bad = true), console.log(`REST ${x.text}: FAILS. The springs can't hold it: it sits on the stop.`));
        else if (p.hangs) console.log(`REST ${x.text}: the springs hold it at full droop, so it has no travel downward.`);
        else
          console.log(
            `REST ${x.text}: settles at ${where(p)}, with ${len(p.s)} of travel down and ${len(b.s - p.s)} up. Rate at the ground: ${stiff((near[1].force - near[0].force) / (near[1].s - near[0].s))}.`,
          );
      }
      for (const x of study.lands) {
        const p = m.land(x.mass, x.drop),
          W = x.mass * 9.80665;
        if (p.bottoms) {
          bad = true;
          console.log(
            `LAND ${x.text}: FAILS. It uses all ${len(b.s)} of travel and still hits the stop at ${Math.round((p.bottoms / p.start) * 100)}% of its landing speed. The force then depends on the stop.`,
          );
        } else
          console.log(
            `LAND ${x.text}: peaks at ${force(p.force)} (${(p.force / W).toFixed(1)} times the weight) at ${where(p)}, and uses ${len(p.deepest.s)} of ${len(b.s)}. In a stress model: --pose ${joint.name}=${r(p.at)}`,
          );
      }
    }
    for (const c of m.checks()) {
      if (!c.ok) bad = true;
      const show = (v) => (c.unit === "deg" ? `${v.toFixed(2)} deg` : len(v));
      console.log(`CHECK ${c.text}: ${c.ok ? "HOLDS" : "FAILS"} (${show(c.seen[0])} to ${show(c.seen[1])})`);
    }
    if (m.push) console.log("ESTIMATE: it leaves out friction, the parts' own weight, the tire's give and the wheel's mass.");
    if (opt.csv) {
      const keys = ["at", ...heads.map(([h]) => h)];
      writeFileSync(
        opt.csv,
        [
          [`${joint.name}_${unit}`, ...heads.map(([h, deg]) => `${h}_${deg ? "deg" : "mm"}`)],
          ...rows.map((x) => keys.map((k) => +x[k].toFixed(5))),
        ].join("\n") + "\n",
      );
      console.log(`Saved ${opt.csv}, in mm and degrees.`);
    }
    if (opt.chart) {
      writeFileSync(
        opt.chart,
        chart(
          study.title,
          `${joint.name}, ${unit}`,
          rows.map((x) => x.at),
          heads.map(([h, deg]) => ({
            name: `${h}, ${deg ? "deg" : inch ? "in" : "mm"}`,
            values: rows.map((x) => x[h] / (deg || !inch ? 1 : 25.4)),
          })),
        ),
      );
      console.log(`Saved ${opt.chart}. Open it in a browser.`);
    }
  }
}
