// Reads a stress model's text, NAME.fem. The words are explained in gusset guide stress.

import { NUMBER, UNITS, amount } from "../catalog/amounts.js";
import { Fault } from "../language/words.ts";
import { fastener } from "../catalog/bolts.js";

const KSI = 6.89476;

const PI = Math.PI;
/** "100 ft lb" or "20 N m" to N mm. */
export function moment(text, line) {
  const m = new RegExp(`^(${NUMBER})\\s*([A-Za-z]+)[ *-]([A-Za-z]+)$`).exec(text.trim());
  if (m)
    for (const [f, l] of [
      [m[2], m[3]],
      [m[3], m[2]],
    ])
      if (f in UNITS.force && l in UNITS.length) return m[1] * UNITS.force[f] * UNITS.length[l];
  throw new Fault(line, `"${text.trim()}" isn't a moment that I can read. Write it as 100 ft lb, or 20 N m.`);
}
function stiffness(text, line) {
  const [m, per] = text.split("/");
  if (!(per?.trim() in UNITS.turn))
    throw new Fault(line, `"${text.trim()}" isn't a turning stiffness. Write it as 5 kN m/rad, or 500 in lb/deg.`);
  return moment(m, line) * UNITS.turn[per.trim()];
}
const three = (text, line) => {
  const v = text
    .trim()
    .replace(/^\[|\]$/g, "")
    .split(",");
  if (v.length !== 3) throw new Fault(line, `"${text}" needs three numbers, as in [0, 0, 1].`);
  return v;
};
export function direction(text, line, up) {
  const words = {
    up,
    down: up.map((v) => -v),
    x: [1, 0, 0],
    y: [0, 1, 0],
    z: [0, 0, 1],
    left: [-1, 0, 0],
    right: [1, 0, 0],
    front: up[2] ? [0, -1, 0] : [0, 0, 1],
    back: up[2] ? [0, 1, 0] : [0, 0, -1],
  };
  const t = text.trim();
  const v = words[t] ?? (t.startsWith("[") ? three(t, line).map(Number) : null),
    l = v && Math.hypot(...v);
  if (!l || !Number.isFinite(l))
    throw new Fault(line, `"${t}" isn't a direction. Use down, up, left, right, front, back, or a list such as [0, 1, 0].`);
  return v.map((x) => x / l + 0);
}
/** Splits at commas that aren't inside brackets. */
export const split = (text) => {
  const out = [""];
  let deep = 0;
  for (const c of text) {
    if ("[(".includes(c)) deep++;
    if ("])".includes(c)) deep--;
    if (c === "," && deep === 0) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim()).filter(Boolean);
};
const options = (text, line, allowed) =>
  Object.fromEntries(
    split(text ?? "").map((o) => {
      const [k, ...v] = o.split(":");
      if (!allowed.includes(k.trim()) || !v.length) throw new Fault(line, `I don't know "${o}". These can go here: ${allowed.join(", ")}.`);
      return [k.trim(), v.join(":").trim()];
    }),
  );

// ---------- Named values ----------
/** The two ends of "3..30 kN m/rad" or "turns 3 kN m/rad .. rigid", as text. One value gives itself twice. */
function endsOf(value) {
  const m = new RegExp(`^(.*?)(${NUMBER})\\s*\\.\\.\\s*(${NUMBER})(.*)$`).exec(value);
  if (m) return [m[1] + m[2] + m[4], m[1] + m[3] + m[4]];
  const two = value.split(/\s*\.\.\s*/);
  return two.length === 2 ? two : [value, value];
}
const INLINE = new RegExp(`turns\\s+${NUMBER}\\s*\\.\\.\\s*${NUMBER}\\s*[^,"]+`);
const tidy = (s) => s.trim().replace(/\s+/g, " ");

/**
 * The model's named values, from lines such as: param post_joint = guess turns 3..30 kN m/rad "Nobody measured it".
 * A range that's written straight into a connect line counts too, under its own text: all lines with the same text move together.
 */
export function params(text) {
  const out = new Map();
  text.split("\n").forEach((raw, i) => {
    const s = raw.replace(/\/\/.*$/, "").trim(),
      m = /^param\s+([A-Za-z]\w*)\s*=\s*(guess\s+)?(.+?)(?:\s*"([^"]*)")?$/.exec(s);
    if (m) {
      if (/^(load|support|connect|idealize|material|case|check|repeats|gravity|ignore)$/.test(m[1]))
        throw new Fault(i + 1, `"${m[1]}" is a word that starts a line here, so call the param something else.`);
      if (out.has(m[1])) throw new Fault(i + 1, `There are two params called ${m[1]}.`);
      const [low, high] = endsOf(tidy(m[3]));
      out.set(m[1], {
        name: m[1],
        guess: !!m[2],
        text: tidy(m[3]),
        low,
        high,
        varies: low !== high,
        note: m[4] ?? "",
        line: i + 1,
      });
    } else if (/^param\b/.test(s)) throw new Fault(i + 1, 'Write a param as: param post_joint = guess turns 3..30 kN m/rad "Why".');
    else {
      const r = INLINE.exec(s.replace(/"[^"]*"/g, ""));
      if (r) {
        const name = tidy(r[0]),
          [low, high] = endsOf(name);
        if (!out.has(name))
          out.set(name, {
            name,
            inline: true,
            guess: true,
            text: name,
            low,
            high,
            varies: true,
            note: "",
            line: i + 1,
          });
      }
    }
  });
  return out;
}

/** A param's value as text. `v` is "low", "high", a share of the way from 0 to 1 as { share }, a bare number, or the text itself. */
export function valueOf(p, v) {
  if (v === undefined || v === "high") return p.high;
  if (v === "low") return p.low;
  const num = new RegExp(NUMBER),
    a = num.exec(p.low),
    b = num.exec(p.high);
  if (typeof v === "object") {
    if (v.share >= 1) return p.high;
    if (v.share <= 0 || !a) return p.low;
    const lo = Number(a[0]),
      hi = b && p.low.replace(a[0], "") === p.high.replace(b[0], "") ? Number(b[0]) : lo * 1e4; // up to "rigid" is taken as 10,000 times stiffer
    return p.low.replace(a[0], String(+(lo > 0 && hi > 0 ? lo * (hi / lo) ** v.share : lo + (hi - lo) * v.share).toPrecision(4)));
  }
  if (/^\s*[-+]?[\d.]+(e[-+]?\d+)?\s*$/i.test(String(v)) && a) return p.low.replace(a[0], String(v).trim());
  return String(v);
}

// ---------- Formulas ----------
const KIND = (u) => Object.keys(UNITS).find((k) => k !== "turn" && u in UNITS[k]);
/** Works out a formula such as 2.25 * static, or 3100 lb * (46 inch - 33 inch) / wheelbase. Units are kept, and added up only with their own kind. */
export function work(text, get, line) {
  const no = (why) => {
      throw new Fault(line, `I can't work out "${text}": ${why}.`);
    },
    T = text.match(new RegExp(`(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?|[A-Za-z_]\\w*|[-+*/()]|\\S`, "g")) ?? [];
  let i = 0;
  const same = (b, u) => {
    if (b.u === u) return b.n;
    const k = KIND(b.u);
    if (!k || k !== KIND(u)) no(`${b.u || "a plain number"} and ${u || "a plain number"} don't add up`);
    return (b.n * UNITS[k][b.u]) / UNITS[k][u];
  };
  const atom = () => {
    const t = T[i++];
    if (t === "(") {
      const v = sum();
      if (T[i++] !== ")") no("a ) is missing");
      return v;
    }
    if (t === "-") {
      const v = atom();
      return { ...v, n: -v.n };
    }
    if (/^[\d.]/.test(t ?? "")) {
      const u = [];
      while (T[i] && KIND(T[i])) u.push(T[i++]); // "20 N m" has two
      return { n: Number(t), u: u.join(" ") };
    }
    const v = t && get(t);
    if (v === undefined || v === null) no(t ? `${t} isn't a number, a unit or a name from an earlier line` : "it stops too soon");
    const m = new RegExp(`^(${NUMBER})\\s*([A-Za-z]*)$`).exec(v.trim());
    if (!m) no(`${t} is "${v}", which isn't a plain amount`);
    return { n: Number(m[1]), u: m[2] };
  };
  const times = () => {
    let a = atom();
    while (T[i] === "*" || T[i] === "/") {
      const d = T[i++] === "/",
        b = atom();
      if (d) {
        // cancel each unit below the line with one of its kind above it
        const up = a.u.split(" ").filter(Boolean);
        let n = a.n / b.n;
        for (const u of b.u.split(" ").filter(Boolean)) {
          const k = up.findIndex((w) => KIND(w) && KIND(w) === KIND(u));
          if (k < 0) no(`there's no unit to cancel ${u}`);
          n *= UNITS[KIND(u)][up[k]] / UNITS[KIND(u)][u];
          up.splice(k, 1);
        }
        a = { n, u: up.join(" ") };
      } else {
        if (a.u && b.u && new Set([KIND(a.u), KIND(b.u)]).size + (KIND(a.u) === "stress" || KIND(b.u) === "stress") !== 2)
          no(`${a.u} times ${b.u} isn't a force, a length or a moment`);
        a = { n: a.n * b.n, u: [a.u, b.u].filter(Boolean).join(" ") };
      }
    }
    return a;
  };
  const sum = () => {
    let a = times();
    while (T[i] === "+" || T[i] === "-") {
      const m = T[i++] === "-",
        b = times();
      a = { n: a.n + (m ? -1 : 1) * same(b, a.u), u: a.u };
    }
    return a;
  };
  const v = sum();
  if (i < T.length) no(`I don't expect "${T[i]}" there`);
  return `${+v.n.toPrecision(6)} ${v.u}`.trim();
}

export function read(text, up = [0, 0, 1], values = {}) {
  const named = params(text),
    chosen = new Map([...named].map(([n, p]) => [n, valueOf(p, values[n])]));
  text.split("\n").forEach((raw, i) => {
    const s = raw.replace(/\/\/.*$/, "").trim();
    if (!/^let\b/.test(s)) return;
    const m = /^let\s+([A-Za-z]\w*)\s*=\s*(.+?)(?:\s*"([^"]*)")?$/.exec(s);
    if (!m) throw new Fault(i + 1, 'Write a formula as: let vertical = 2.25 * static "Why".');
    if (/^(load|support|connect|idealize|material|case|check|repeats|gravity|ignore|allowance|at|to|as|down|up)$/.test(m[1]))
      throw new Fault(i + 1, `${m[1]} is a word that this file uses. Call the value something else, such as ${m[1]}_1.`);
    if (chosen.has(m[1])) throw new Fault(i + 1, `There are two values called ${m[1]}.`);
    chosen.set(
      m[1],
      /^\[.*\]$/.test(m[2])
        ? m[2]
        : work(
            m[2],
            (w) => {
              if (named.has(w)) named.get(w).used = true;
              return chosen.get(w);
            },
            i + 1,
          ),
    );
    named.set(m[1], { name: m[1], formula: tidy(m[2]), note: m[3] ?? "", line: i + 1 });
  });
  const words = [...named.values()].filter((p) => !p.inline).map((p) => p.name),
    swap = words.length ? new RegExp(`(?<![\\w.])(${words.join("|")})(?![\\w.\\[])`, "g") : null;
  const model = {
    title: "",
    materials: {},
    ideas: [],
    ignore: [],
    connects: [],
    supports: [],
    cases: [],
    checks: [],
    allowance: { list: [] },
    repeats: [],
    gravity: true,
  };
  let now = null; // the case that indented lines belong to
  text.split("\n").forEach((raw, i) => {
    const line = i + 1;
    let s = raw.replace(/\/\/.*$/, "").trim(),
      m;
    if (!s) return;
    const no = (help) => {
      throw new Fault(line, help);
    };
    if ((m = /^fem\s+"([^"]*)"$/.exec(s))) {
      model.title = m[1];
      return;
    }
    if (!model.title) no('Start with: fem "Name"');
    if (/[{}]$/.test(s)) no("There are no braces here. Indent the lines that belong to a case.");
    const deep = /^\s*/.exec(raw)[0].length;
    if (now && deep <= now.deep) now = null;
    if ((m = /^case\s+"([^"]*)"$/.exec(s))) {
      if (now) no("A case can't be inside another case.");
      now = { name: m[1], loads: [], supports: [], line, deep };
      model.cases.push(now);
      return;
    }
    // A closing note in quotes is allowed on every line but `material`.
    let note = "";
    if (!s.startsWith("material")) {
      m = /\s*"([^"]*)"$/.exec(s);
      if (m) {
        note = m[1];
        s = s.slice(0, m.index);
      }
    }
    if (/^(param|let)\b/.test(s)) return;
    if (swap)
      s = s.replace(/"[^"]*"|[^"]+/g, (t) =>
        t[0] === '"'
          ? t
          : t.replace(swap, (w) => {
              named.get(w).used = true;
              return chosen.get(w);
            }),
      );
    s = s.replace(INLINE, (t) => chosen.get(tidy(t)) ?? t);
    s = s.replace(/^(load\s.+?)(\s+within\s+[^:]+?)(\s+at\s+[^:]+?)(\s*:)/, "$1$3$2$4"); // either order
    if ((m = /^material\s+"([^"]+)"\s*\((.*)\)$/.exec(s))) {
      const o = options(m[2], line, ["E", "across", "G", "nu", "strength", "strength_across", "ultimate", "endurance", "cycles"]);
      model.materials[m[1]] = Object.fromEntries(
        Object.entries(o).map(([k, v]) => [k, k === "nu" || k === "cycles" ? Number(v) : amount(v, "stress", line)]),
      );
    } else if ((m = /^idealize\s+(.+?)\s+as\s+(beam|plate|block)\s*(?:\((.*)\))?$/.exec(s))) {
      const o = options(m[3], line, m[2] === "beam" ? ["pieces"] : m[2] === "plate" ? ["size", "grain"] : []);
      if (o.grain && !/^[xyz]$/.test(o.grain)) no("Give the grain as x, y or z, in the part's own axes.");
      model.ideas.push({
        parts: split(m[1]),
        kind: m[2],
        pieces: o.pieces ? Number(o.pieces) : 12,
        size: o.size && amount(o.size, "length", line, "mm"),
        grain: o.grain,
        line,
      });
    } else if ((m = /^ignore\s+(.+)$/.exec(s))) model.ignore.push({ parts: split(m[1]), note, line });
    else if ((m = /^connect\s+(.+?)\s+to\s+(.+?)(?:\s+(along)|\s+at\s+(.+?))?\s*:\s*(.+)$/.exec(s))) {
      const c = {
        a: split(m[1]),
        b: split(m[2]),
        along: !!m[3],
        places: m[4] ? split(m[4]) : null,
        note,
        line,
        turns: Infinity,
        slides: [],
      };
      c.meet = (c.a.length > 1 && c.b.length > 1) || /\*/.test(m[1] + m[2]); // join only the pairs that really meet
      let how = 0;
      m[5] = m[5].replace(/([^,\s])\s+(?=slides\b)/g, "$1, "); // the comma is optional
      for (const w of split(m[5])) {
        let k;
        if (w === "rigid") how++;
        else if ((k = /^bears(?:\s+(.+))?$/.exec(w))) {
          how++;
          c.bears = true;
          if (k[1]) c.push = direction(k[1], line, up);
        } else if (w === "pinned") {
          how++;
          c.turns = 0;
          c.pinned = true;
        } else if ((k = /^hinge\s+(.+)$/.exec(w))) {
          how++;
          c.turns = 0;
          c.hinge = direction(k[1], line, up);
        } else if ((k = /^turns\s+(.+)$/.exec(w))) {
          how++;
          c.turns = stiffness(k[1], line);
          if (!(c.turns > 0)) no("A stiffness is more than zero. For none, use pinned.");
        } else if (w === "bolted") {
          how++;
          c.turns = 0;
          c.pinned = c.bolted = true;
        } else if (w === "welded") {
          how++;
          c.welded = true;
        } else if ((k = /^bolt\s+([^[]+?)\s+(\[.+?\]|up|down|left|right|front|back)(?:\s+(.+))?$/.exec(w))) {
          const f = fastener(k[1]);
          if (!f)
            no(`I don't know the bolt "${k[1]}". Write M8 8.8, 3/8-16 grade 5, #10-24 grade 2, or a plain 0.5 inch for a smooth pin.`);
          c.bolt = {
            ...f,
            way: direction(k[2], line, up),
            ...(k[3] ? { strength: amount(k[3], "stress", line) } : {}),
            text: k[1],
          };
        } else if ((k = /^component\s+"([^"]+)"\s+(\[.+?\]|up|down|left|right|front|back)$/.exec(w)))
          c.component = { name: k[1], way: direction(k[2], line, up) };
        else if ((k = /^weld\s+(.+?)(?:\s+(E\d{2,3}|[\d.]+\s*(?:MPa|ksi)))?$/.exec(w)))
          c.weld = {
            text: k[1],
            leg: amount(k[1], "length", line),
            strength: k[2] ? (k[2][0] === "E" ? k[2].slice(1) * KSI : amount(k[2], "stress", line)) : 70 * KSI,
          };
        else if ((k = /^category\s+([\d.]+)$/.exec(w)) && c.weld) c.weld.category = Number(k[1]);
        else if ((k = /^slides\s+(.+)$/.exec(w))) c.slides.push(direction(k[1], line, up));
        else
          no(
            `I don't know "${w}". A connection is rigid, pinned, hinge [1, 0, 0], bears or turns 5 kN m/rad, or bolted or welded as the design says. All but bears can also slide, as in: pinned, slides [0, 1, 0], and be judged as what holds it, as in: pinned, bolt M8 8.8 [1, 0, 0], or rigid, weld 3 mm E70, or pinned, component "SKF 6004" [1, 0, 0].`,
          );
      }
      if (how !== 1)
        no(
          "Say how it holds, once: bolted, welded, rigid, pinned, hinge with its axis, bears (pushes but can't pull), or turns with a stiffness. If you aren't sure, give a range, as in turns 2..20 kN m/rad.",
        );
      if (c.bears && c.slides.length) no("bears already lets it slide and lift, so leave out slides.");
      model.connects.push(c);
    } else if ((m = /^support\s+(.+?)\s+at\s+(.+?)\s*:\s*(.+)$/.exec(s))) {
      const slides = [];
      let hinge = null,
        h = split(m[3].replace(/([^,\s])\s+(?=slides\b)/g, "$1, "))
          .filter((w) => {
            const k = /^slides\s+(.+)$/.exec(w);
            if (k) slides.push(direction(k[1], line, up));
            return !k;
          })
          .join(", ");
      const x = { x: 0, y: 1, z: 2 };
      let holds,
        k = /^hinge\s+(.+)$/.exec(h);
      if (k) {
        hinge = direction(k[1], line, up);
        h = "pinned";
      }
      if (h === "fixed") holds = [0, 1, 2, 3, 4, 5];
      else if (h === "pinned") holds = [0, 1, 2];
      else if (/^hold\s+(turn\s+)?[xyz](\s*,\s*(turn\s+)?[xyz])*$/.test(h))
        holds = h
          .slice(4)
          .split(",")
          .map((v) => x[v.trim().at(-1)] + (/^\s*turn\s/.test(v) ? 3 : 0));
      else if (/^rests(\s*,\s*grips)?$/.test(h)) holds = [];
      else
        no(
          "A support is fixed, pinned, hinge [1, 0, 0] (turns only about that axis), rests (can lift), rests, grips (can lift but not slide), or hold with the ways that it can't move, as in hold x, z or hold turn x. Those that hold can also slide, as in pinned, slides [0, 0, 1].",
        );
      if (slides.length && h.startsWith("rests")) no("rests already slides, unless it grips.");
      (now ?? model).supports.push({
        parts: split(m[1]),
        places: split(m[2]),
        holds,
        slides,
        hinge,
        rests: h.startsWith("rests"),
        grips: h.endsWith("grips"),
        note,
        line,
      });
    } else if ((m = /^load\s+(.+?)(?:\s+at\s+(.+?))?(?:\s+within\s+([^:]+?))?\s*:\s*(.+)$/.exec(s))) {
      if (!now) no('Put loads under a case, indented, as in: case "Sitting"');
      const l = {
          parts: split(m[1]),
          place: m[2] ?? null,
          within: m[3] ? amount(m[3], "length", line, "mm") : 0,
          note,
          line,
        },
        w = m[4].trim();
      /** A sum may be written right here: 1.5 * weight down */
      const sum = (t) => (/[*/+()]/.test(t) ? work(t, () => undefined, line) : t);
      for (const one of split(w)) {
        const own = { ...l },
          w = one.trim();
        let k;
        if ((k = /^(.+?)\s+about\s+(\[.+\])$/.exec(w))) {
          const a = moment(sum(k[1]), line);
          own.moment = direction(k[2], line, up).map((v) => v * a);
          if (!l.place) no("Say where the moment acts, with at.");
        } else if ((k = /^(.+?)\s+(?:toward\s+)?(\[.+\]|up|down|left|right|front|back)$/.exec(w))) {
          const a = amount(sum(k[1]), "force", line);
          own.force = direction(k[2], line, up).map((v) => v * a);
        } else
          no(
            "Write a load as 200 lb down, 50 N toward [0, 1, 0], or 20 ft lb about [0, 0, 1]. Several can follow each other, with commas.",
          );
        now.loads.push(own);
      }
    } else if ((m = /^repeats\s+"([^"]+)"(?:\s*,\s*"([^"]+)")?\s*:\s*([\d.e+]+)\s+times$/.exec(s))) {
      if (!(m[3] >= 1000)) no("Fatigue is for loads that come back a thousand times or more. For fewer, check strength.");
      model.repeats.push({ cases: [m[1], m[2]].filter(Boolean), cycles: Number(m[3]), line });
    } else if ((m = /^allowance\s+fatigue\s+([\d.]+)$/.exec(s))) {
      if (!(m[1] > 0 && m[1] <= 1)) no("An allowance is the share of strength that's left, from 0 to 1.");
      if (!note) no('Say why, as in: allowance fatigue 0.5 "sawn tube, one 6 mm hole"');
      model.allowance.fatigue = Number(m[1]);
      model.allowance.why = note;
    } else if ((m = /^allowance(?:\((.+)\))?\s+([\d.]+)$/.exec(s))) {
      const v = Number(m[2]);
      if (!(v > 0 && v <= 1)) no("An allowance is the share of strength that's left, from 0 to 1.");
      model.allowance.list.push({ of: m[1] ? split(m[1]) : null, share: v, note: note || `${v}`, line });
    } else if (s === "gravity off") model.gravity = false;
    else if ((m = /^check\s+(strength|breaking)(?:\((.+)\))?\s*>=\s*([\d.]+)$/.exec(s)))
      model.checks.push({ kind: m[1], part: m[2]?.trim(), limit: Number(m[3]), text: s, line });
    else if ((m = /^check\s+moves(?:\((.+)\))?\s*<\s*(.+)$/.exec(s))) {
      const [, one, two, way] = /^(.+?)\s+to\s+(.+?)(?:\s+along\s+(.+))?$/.exec(m[1]?.trim() ?? "") ?? [];
      model.checks.push({
        kind: "moves",
        ...(one
          ? {
              between: [one, two].map((t) => /^(.+?)\s+at\s+(.+)$/.exec(t)?.slice(1) ?? [t.replace(/\.\w+(\[\d+\])?$/, ""), t]),
              way: way && direction(way, line, up),
            }
          : { part: m[1]?.trim() }),
        limit: amount(/\*|\s\/\s/.test(m[2]) ? work(m[2], () => undefined, line) : m[2], "length", line, "mm"),
        text: s,
        line,
      });
    } else if ((m = /^check\s+(bolts|clamped|welds|components|fatigue)\s*>=\s*([\d.]+)$/.exec(s))) {
      if (m[1] === "fatigue" && !model.repeats.length)
        no('First say how often the loads come back, as in: repeats "Full bump", "Droop": 200000 times');
      model.checks.push({ kind: m[1], limit: Number(m[2]), text: s, line });
    } else if ((m = /^check\s+weight(?:\((.+)\))?\s*<\s*(.+)$/.exec(s)))
      model.checks.push({ kind: "weight", part: m[1]?.trim(), limit: amount(m[2], "force", line), text: s, line });
    else
      no(
        `I can't read "${s}". Lines start with param, let, material, idealize, ignore, connect, support, case, load, repeats, allowance, gravity or check.`,
      );
  });
  if (!model.title) throw new Fault(1, 'Start with: fem "Name"');
  if (!model.cases.length)
    throw new Fault(1, 'Add at least one case, as in: case "Sitting", and under it, indented: load seat: 225 lb down');
  model.params = [...named.values()].filter((p) => !p.formula).map((p) => ({ ...p, value: chosen.get(p.name) }));
  model.lets = [...named.values()].filter((p) => p.formula).map((p) => ({ ...p, value: chosen.get(p.name) }));
  const idle = [...model.params, ...model.lets].find((p) => !p.inline && !p.used && !named.get(p.name).used);
  if (idle) throw new Fault(idle.line, `Nothing uses the param ${idle.name}.`);
  return model;
}
