// Reads a motion study's text, NAME.motion. The words are explained in gusset guide motion.
import { amount, NUMBER, UNITS } from "../catalog/amounts.js";
import { Fault } from "../language/words.ts";

const PLACE = String.raw`[\w[\]]+(?:\.\w+)+`;
const WATCHES = /^(-?)(height|slope|heading|x|y|z) of (\S+)$/;

/** "40 N/mm" or "230 lb/inch" to N/mm, and "1.2 N s/mm" to N s/mm. */
function rate(text, line, perSpeed) {
  const m = new RegExp(`^(${NUMBER})\\s*(\\w+)${perSpeed ? "[ *]?s" : ""}\\s*/\\s*(\\w+)$`).exec(text.trim());
  if (!m || !(m[2] in UNITS.force) || !(m[3] in UNITS.length))
    throw new Fault(line, `"${text}" isn't a rate. Write ${perSpeed ? "a damper as 1.2 N s/mm" : "a spring as 40 N/mm"}.`);
  return (m[1] * UNITS.force[m[2]]) / UNITS.length[m[3]];
}
/** "60 kg" or "130 lb" to kg. */
const mass = (text, line) => amount(text, "force", line) / 9.80665;

export function read(text) {
  const study = { title: "", move: null, watches: [], springs: [], load: null, rests: [], lands: [], checks: [] };
  const rows = text.split("\n");
  rows.forEach((raw, i) => {
    const line = i + 1;
    const no = (why) => {
      throw new Fault(line, why);
    };
    let s = raw.replace(/\/\/.*$/, "").trim(),
      m;
    if (!s) return;
    if ((m = /^motion\s+"([^"]*)"$/.exec(s))) return void (study.title = m[1]);
    if (!study.title) no('Start with: motion "Name"');
    let note = "";
    if ((m = /^(.*\S)\s*"([^"]*)"$/.exec(s))) [, s, note] = m;
    if ((m = new RegExp(`^move\\s+(\\w+)(?:\\s+(${NUMBER})\\s*\\.\\.\\s*(${NUMBER}))?(?:\\s*(deg|mm))?$`).exec(s)))
      study.move = { joint: m[1], from: m[2] && Number(m[2]), to: m[3] && Number(m[3]), line };
    else if ((m = /^watch\s+(\w+)\s*=\s*(.+)$/.exec(s))) {
      const one = WATCHES.exec(m[2]),
        two = new RegExp(`^distance (${PLACE}) to (${PLACE})$`).exec(m[2]);
      if (!one && !two) no("Watch the height, slope, heading, x, y or z of a place, or a distance, as in: watch lean = slope of lid.face");
      const [kind, a, b] = one ? [one[2], one[3]] : ["distance", two[1], two[2]];
      study.watches.push({ name: m[1], kind, a, b, sign: one?.[1] ? -1 : 1, note, line });
    } else if ((m = new RegExp(`^spring\\s+(\\w+)\\s*=\\s*(${PLACE}) to (${PLACE})\\s*,\\s*(.+)$`).exec(s))) {
      const spring = { name: m[1], a: m[2], b: m[3], rate: 0, damper: 0, shortest: 0, note, line };
      for (const word of m[4].split(",").map((w) => w.trim())) {
        const k = /^(free|shortest|damper)\s+(.+)$/.exec(word);
        if (!k) spring.rate = rate(word, line);
        else if (k[1] === "damper") spring.damper = rate(k[2], line, true);
        else spring[k[1]] = amount(k[2], "length", line);
      }
      if (!spring.rate || !spring.free) no("A spring needs its rate and its free length, as in: 40 N/mm, free 230 mm");
      study.springs.push(spring);
    } else if ((m = new RegExp(`^ground pushes\\s+(${PLACE})$`).exec(s))) study.load = { place: m[1], line };
    else if ((m = /^rest\s+(.+)$/.exec(s))) study.rests.push({ mass: mass(m[1], line), text: m[1], note, line });
    else if ((m = /^land\s+(.+?)\s+from\s+(.+)$/.exec(s)))
      study.lands.push({
        mass: mass(m[1], line),
        drop: amount(m[2], "length", line),
        text: `${m[1]} from ${m[2]}`,
        note,
        line,
      });
    else if ((m = new RegExp(`^check\\s+(\\w+)\\s+(${NUMBER})\\s*\\.\\.\\s*(${NUMBER})\\s*(\\w*)$`).exec(s))) {
      const unit = m[4] || "deg",
        by = unit === "deg" ? 1 : UNITS.length[unit];
      if (!by) no(`I don't know the unit ${unit}.`);
      study.checks.push({ name: m[1], low: m[2] * by, high: m[3] * by, unit, text: s.replace(/^check\s+/, ""), line });
    } else no(`I can't read "${s}". Lines start with move, watch, spring, ground pushes, rest, land or check.`);
  });
  if (!study.move) throw new Fault(1, "Say which joint moves, as in: move travel");
  for (const c of study.checks)
    if (!study.watches.some((w) => w.name === c.name)) throw new Fault(c.line, `Nothing watched is called ${c.name}.`);
  if ((study.rests.length || study.lands.length) && !(study.springs.length && study.load))
    throw new Fault((study.rests[0] ?? study.lands[0]).line, "This needs a spring, and a line such as: ground pushes wheel.contact");
  return study;
}
