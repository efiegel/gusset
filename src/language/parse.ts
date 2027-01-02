// Lines to statements, for every kind of file. Which words may start a line depends on what kind it is. Nothing is worked out here.
import { Reader, like, shown, type Tree } from "./reader.ts";
import { Fault, type Word } from "./words.ts";
export { like, trees, type Tree } from "./reader.ts";

/** How something is joined or held: a word, and what goes with it, as in slides along y, or bolt "M8 8.8" along x. */
export type How = { line: number; word: string; value?: Tree; text?: string; along?: Tree; ways?: string[]; named?: Record<string, Tree> };
/** One load: an amount toward or about some way, or three amounts at once. */
export type Push = { line: number; amount: Tree; toward?: Tree; about?: Tree };

export type Statement = { line: number } & (
  | { is: "size"; kind: "size" | "count"; name: string; value: Tree; within?: Tree; why: string }
  | {
      is: "let";
      name: string;
      value: Tree;
      as?: string;
      why: string;
      /** Nobody knows it: a range, and both ends are tried. */ guess?: boolean;
    }
  | { is: "frame"; name: string; values: Tree[] }
  | { is: "make"; name: string; value: Tree }
  | { is: "about"; word: string; text: string; named: Record<string, Tree> }
  | { is: "note"; of: string; face: string; text: string }
  | { is: "use"; name: string; file: string; named: Record<string, Tree> }
  | { is: "put"; moving: Tree[]; onto: Tree[]; facing: boolean }
  | { is: "spring"; name: string; value: Tree; why: string }
  | { is: "joint"; name: string; value: Tree; closes: boolean }
  | { is: "pose"; name: string; named: Record<string, Tree> }
  | { is: "bolt"; name: string; size: string; at: Tree[]; /** Its torque. */ tight?: Tree; why: string }
  | { is: "overlap"; parts: string[]; why: string; /** They only meet when something moves, as a stop does. */ moving?: boolean }
  | { is: "weld"; leg: Tree; filler: string }
  | { is: "buy"; count: Tree; what: string; why: string }
  | {
      is: "check";
      text: string;
      value: Tree;
      sign: "<" | ">" | "within" | "outside";
      limit: Tree;
      /** Moved to this pose. */ when?: string;
      /** Everywhere along this joint's travel. */ through?: string;
      /** Only from here to here. */ over?: Extract<Tree, { is: "range" }>;
      why: string;
    }
  | { is: "open"; what: string }
  | { is: "decided"; what: string; by: string; why: string }
  // In a structural model, and in a test of one solid part. `inside` is whether it's indented, under a case
  | { is: "idealize"; group: Tree[]; as: "beam" | "plate" | "block"; named: Record<string, Tree> }
  | { is: "ignore"; group: Tree[]; why: string }
  | { is: "connect"; a: Tree[]; b: Tree[]; along: boolean; at?: Tree[]; how: How[]; why: string; inside: boolean }
  | { is: "support"; group: Tree[]; at?: Tree[]; how: How[]; why: string; inside: boolean }
  | { is: "case"; name: string; when?: string }
  | { is: "load"; group: Tree[]; at?: Tree[]; within?: Tree; pushes: Push[]; why: string }
  | { is: "allowance"; group?: Tree[]; fatigue: boolean; share: Tree; why: string }
  | { is: "repeats"; cases: string[]; times: Tree }
  | { is: "gravity" }
  | { is: "poses"; names: string[] }
  | { is: "tests"; group: Tree[] }
  | { is: "loads"; from: string; only?: string }
  | { is: "lands"; from: Tree[]; faces: Tree[]; at?: Tree; within?: Tree }
  // On a calc sheet
  | { is: "body"; name: string; why: string }
  | { is: "act"; kind: "force" | "moment"; name: string; value: Tree; at?: Tree; why: string }
  | { is: "unknown"; kind: "force" | "moment"; name: string; at?: Tree; along: Tree[]; why: string }
  | { is: "cut"; name: string; of: string; at: Tree; along: Tree }
  // In a handbook
  | { is: "rule"; name: string; title: string }
  | { is: "source"; text: string }
  | { is: "takes"; name: string; unit: string; or?: Tree; why: string }
  | { is: "gives"; name?: string; value?: Tree; as?: string; why: string }
  | { is: "columns"; names: string[] }
  | { is: "row"; over?: Tree; upto: Tree; values: Tree[] }
  | { is: "example"; named: Record<string, Tree>; value: Tree; of?: string; why: string }
);

const KINDS = ["part", "weldment", "assembly", "brief", "calc", "fem", "stress", "handbook"] as const;
export type File = {
  kind: (typeof KINDS)[number];
  title: string;
  units: string;
  /** Whether it says its units, or leaves them to the design that it goes with. */ says: boolean;
  /** What reports are written in: "in" also means pounds. */ show: string;
  /** Each time that its drawing was given out, the latest last. */ revisions: { name: string; why: string }[];
  statements: Statement[];
  /** What's wrong with some of its lines, and what those were to name. Only when it's read with `on`. */ faults: Fault[];
  lost: string[];
};
type Line = (r: Reader, line: number) => Statement;
const why = (r: Reader) => r.quoted() ?? "";

// ---------- Lines that several kinds of file have ----------
const size: Line = (r, line) => {
  const kind = (r.all[r.i - 1] as { value: string }).value as "size" | "count",
    name = r.name("a name");
  r.need("=");
  const value = r.sum(),
    within = r.take("within") ? r.range() : undefined;
  return { line, is: "size", kind, name, value, within, why: why(r) };
};
const let_: Line = (r, line) => {
  const name = r.name("a name");
  r.need("=");
  const guess = r.sums && r.take("guess"),
    value = r.whole();
  return { line, is: "let", name, value, as: r.unit(), why: why(r), ...(guess && { guess }) };
};
const open: Line = (r, line) => ({ line, is: "open", what: why(r) });
const decided: Line = (r, line) => {
  const what = r.quoted(),
    by = r.take("by") ? r.quoted() : "";
  if (!what || by === undefined)
    throw new Fault(
      line,
      'Write a decision as: decided "Boards up to 6 ft" by "Sam" "The shop is 14 ft long". Leave out `by` until a person has said yes.',
    );
  return { line, is: "decided", what, by, why: why(r) };
};
const check: Line = (r, line) => {
  const text = (r.lines[line - 1] ?? "")
      .replace(/^\s*check\s+/, "")
      .replace(/\s*("[^"]*"\s*)?(\/\/.*)?$/, "")
      .replace(/\s+(?:when|through)\s.*$/, ""),
    value = r.sum(),
    sign = (["<", ">", "within", "outside"] as const).find(r.take);
  if (!sign) throw new Fault(line, `Expected <, >, within or outside here, as in: check weight() < 85 kg "Two people can lift it"`);
  r.take("="); // at a real thing's size, < and <= are the same
  const limit = r.range(),
    tail: { when?: string; through?: string; over?: Extract<Tree, { is: "range" }> } = {};
  for (;;)
    if (r.take("when")) tail.when = path(r, "a pose's name");
    else if (r.take("through")) {
      tail.through = path(r, "a joint's name");
      if (r.here.is === "number" || (r.here.is === "sign" && r.here.value === "-")) {
        const over = r.range();
        if (over.is !== "range") throw new Fault(line, "Only part of a joint's travel is written: through swing 45..95 deg");
        tail.over = over;
      }
    } else break;
  if (r.isName("at")) throw new Fault(line, "`at` says where. For a pose, write `when`, as in: check high(table) > 36 in when raised");
  return { line, is: "check", text, value, sign, limit, ...tail, why: why(r) };
};
/** A name with others before it: carriage.lift, legs[0].swing or slide_* */
function path(r: Reader, what: string): string {
  let text = r.name(what);
  for (;;)
    if (r.take(".")) text += `.${r.name(what)}`;
    else if (r.take("*")) text += "*";
    else if (r.take("[")) {
      const w = r.here;
      if (w.is === "number") r.i++;
      text += `[${w.is === "number" ? w.value : ""}]`;
      r.need("]");
    } else return text;
}

// ---------- A part, a weldment and an assembly ----------
const about: Line = (r, line) => {
  const word = (r.all[r.i - 1] as { value: string }).value,
    text = why(r);
  return { line, is: "about", word, text, named: r.named() };
};
const joint: Line = (r, line) => {
  const closes = (r.all[r.i - 1] as { value: string }).value === "close",
    name = r.name("a name");
  r.need("=");
  return { line, is: "joint", name, value: r.one(), closes };
};
/** Places, with commas between them. */
const listed = (r: Reader): Tree[] => {
  const all: Tree[] = [];
  do all.push(r.turned());
  while (r.take(","));
  return all;
};
const DESIGN: Record<string, Line> = {
  spring: (r, line) => {
    const name = r.name("a name");
    r.need("=");
    return { line, is: "spring", name, value: r.one(), why: why(r) };
  },
  size,
  count: size,
  let: let_,
  frame: (r, line) => {
    const name = r.name("a name");
    r.need("=");
    return { line, is: "frame", name, values: listed(r) };
  },
  material: about,
  color: about,
  bought: about,
  designation: about,
  made: (r, line) => {
    r.need("by");
    let text = "";
    for (let w = r.here; w.is !== "end"; w = r.here) {
      text += ` ${w.value}`;
      r.i++;
    }
    return { line, is: "about", word: "made by", text: text.trim(), named: {} };
  },
  stands: (r, line) => {
    r.need("for");
    return { line, is: "about", word: "stands for", text: why(r), named: {} };
  },
  mass: (r, line) => ({ line, is: "about", word: "mass", text: "", named: { value: r.sum() } }),
  note: (r, line) => {
    const of = r.here,
      face = /^\s*note\s+([^"]*?)\s*"/.exec(r.lines[line - 1])?.[1] ?? "";
    if (of.is !== "name") throw new Fault(line, `A note is written: note bore.sides "H7, reamed"`);
    r.one();
    return { line, is: "note", of: of.value, face, text: why(r) };
  },
  use: (r, line) => {
    const name = r.name("a name"),
      file = r.take("=") ? r.name("a file's name") : name,
      named = r.named();
    why(r); // a reason, for whoever reads the file
    return { line, is: "use", name, file, named };
  },
  put: (r, line) => {
    const moving = [r.one()];
    while (r.take(",")) moving.push(r.one());
    const facing = r.take("facing");
    if (!facing) r.need("on");
    const onto = [r.turned()];
    while (r.take(",")) onto.push(r.turned());
    if (moving.length > 1 && onto.length > 1)
      throw new Fault(line, "Several parts on several places: give each part a line of its own, so that it's plain which goes where.");
    return { line, is: "put", moving, onto, facing };
  },
  joint,
  close: joint,
  bolt: (r, line) => {
    const name = r.name("a name");
    r.need("=");
    const size = r.quoted();
    if (size === undefined || !r.take("at"))
      throw new Fault(line, `A bolt is written: bolt ${name} = "M10 10.9" at hub.bolts "Why this size"`);
    return { line, is: "bolt", name, size, at: listed(r), tight: r.take("tight") ? r.sum() : undefined, why: why(r) };
  },
  overlap: (r, line) => {
    const parts = [path(r, "a part")];
    while (r.take(",")) parts.push(path(r, "a part"));
    const moving = r.take("when") && (r.need("moving"), true),
      says = why(r);
    if (parts.length > 1 && !says)
      throw new Fault(line, `Say why they share room, in quotes at the end: overlap ${parts.join(", ")} "Screwed in"`);
    if (parts.length < 2)
      throw new Fault(
        line,
        'Two parts that share room on purpose are written: overlap rods, studs "Screwed in", or overlap stops, arm when moving "The end of its travel"',
      );
    return { line, is: "overlap", parts, why: says, ...(moving && { moving }) };
  },
  weld: (r, line) => ({ line, is: "weld", leg: r.product(), filler: why(r) }),
  buy: (r, line) => {
    const count = r.sum(),
      what = r.quoted();
    if (what === undefined) throw new Fault(line, 'Write what to buy as: buy 8 "M10 x 35 bolt, 10.9" "Axle bearings"');
    return { line, is: "buy", count, what, why: why(r) };
  },
  pose: (r, line) => {
    const name = r.name("a name"),
      named: Record<string, Tree> = {};
    r.need("(");
    while (!r.take(")")) {
      const joint = path(r, "a joint's name");
      r.need(":");
      named[joint] = r.whole();
      if (!r.isSign(")")) r.need(",");
    }
    return { line, is: "pose", name, named };
  },
};

// ---------- A brief and a calc sheet ----------
const act =
  (kind: "force" | "moment"): Line =>
  (r, line) => {
    const name = r.name("a name");
    r.need("=");
    return { line, is: "act", kind, name, value: r.sum(), at: r.take("at") ? r.sum() : undefined, why: why(r) };
  };
const SHEET: Record<string, Line> = {
  let: let_,
  check,
  open,
  decided,
  body: (r, line) => ({ line, is: "body", name: r.name("a name"), why: why(r) }),
  force: act("force"),
  moment: act("moment"),
  unknown: (r, line) => {
    const kind = r.take("moment") ? "moment" : "force",
      name = r.name("a name"),
      at = r.take("at") ? r.sum() : undefined,
      along: Tree[] = [];
    if (!r.take(kind === "moment" ? "about" : "along"))
      throw new Fault(line, "An unknown is written: unknown left at shaft.left along y, z   or: unknown moment brake about x");
    do along.push(r.product());
    while (r.take(","));
    return { line, is: "unknown", kind, name, at, along, why: why(r) };
  },
  cut: (r, line) => {
    const name = r.name("a name");
    r.need("=");
    const of = r.name("a body"),
      at = r.take("at") ? r.sum() : undefined,
      along = r.take("along") ? r.product() : undefined;
    if (!at || !along) throw new Fault(line, `A cut is written: cut ${name} = ${of} at shaft.gear along x`);
    return { line, is: "cut", name, of, at, along };
  },
};

// ---------- A structural model, and a test of one solid part ----------
/** Several parts, or places: legs, *_rails except legs[2], back_rail. All that comes after "except" is left out. */
function group(r: Reader): Tree[] {
  const { line } = r.here,
    list = () => {
      const all = [r.sum()];
      while (r.take(",")) all.push(r.sum());
      return all;
    },
    a = list();
  return r.take("except") ? [{ line, is: "except", a, b: list() }] : a;
}
const PLAIN = ["rigid", "pinned", "bolted", "welded", "fixed", "rests", "grips"],
  WAYS = ["up", "down", "left", "right", "front", "back"];
function hows(r: Reader): How[] {
  const all: How[] = [];
  do {
    const { line } = r.here,
      word = r.name("how it holds, such as rigid"),
      way = (by: string, must = true) => {
        if (r.take(by)) return r.product();
        if (must) throw new Fault(line, `Say which way, as in: ${word} ${by} x`);
      };
    if (PLAIN.includes(word)) all.push({ line, word });
    else if (word === "bears") all.push({ line, word, along: way("along", false) });
    else if (word === "slides") all.push({ line, word, along: way("along") });
    else if (word === "hinge") all.push({ line, word, along: way("about") });
    else if (word === "turns" || word === "category") all.push({ line, word, value: r.sum() });
    else if (word === "joint" || word === "pin")
      all.push({ line, word, text: path(r, word === "joint" ? "the joint's name in the assembly" : "a part") });
    else if (word === "weld") all.push({ line, word, value: r.product(), text: r.quoted() });
    else if (word === "bolt" || word === "component") {
      const text = r.quoted();
      if (text === undefined)
        throw new Fault(
          line,
          `Its name goes in quotes, as in: ${word === "bolt" ? 'bolt "M8 8.8" along x' : 'component "SKF 6004" along x'}`,
        );
      all.push({ line, word, text, named: r.named(), along: way("along", false) });
    } else if (word === "hold") {
      const ways: string[] = [];
      do ways.push(`${r.take("turn") ? "turn " : ""}${r.name("x, y or z")}`);
      while (r.isSign(",") && r.next?.is === "name" && ["x", "y", "z", "turn"].includes(r.next.value) && r.take(","));
      all.push({ line, word, ways });
    } else
      throw new Fault(
        line,
        `I don't know "${word}" as a way to hold something.${like(word, [...PLAIN, "bears", "slides", "hinge", "turns", "joint", "pin", "weld", "bolt", "component", "hold"])}`,
      );
  } while (r.take(","));
  return all;
}
function pushes(r: Reader): Push[] {
  const all: Push[] = [];
  do {
    const { line } = r.here,
      amount = r.sum(),
      w = r.here;
    if (r.take("toward")) all.push({ line, amount, toward: r.product() });
    else if (r.take("about")) all.push({ line, amount, about: r.product() });
    else if (w.is === "name" && WAYS.includes(w.value)) all.push({ line, amount, toward: r.one() });
    else all.push({ line, amount }); // all three at once, as a list or by a name
  } while (r.take(","));
  return all;
}
const indented = (r: Reader, line: number) => /^\s/.test(r.lines[line - 1]),
  support: Line = (r, line) => {
    const g = group(r),
      at = r.take("at") ? group(r) : undefined;
    r.need(":");
    return { line, is: "support", group: g, at, how: hows(r), why: why(r), inside: indented(r, line) };
  },
  case_: Line = (r, line) => {
    const name = r.quoted();
    if (!name) throw new Fault(line, 'A case has a name in quotes, as in: case "Two people sitting"');
    return { line, is: "case", name, ...(r.take("when") && { when: path(r, "a pose's name") }) };
  },
  load: Line = (r, line) => {
    const g = group(r);
    let at: Tree[] | undefined, within: Tree | undefined;
    for (;;)
      if (r.take("at")) at = group(r);
      else if (r.take("within")) within = r.sum();
      else break;
    r.need(":");
    return { line, is: "load", group: g, at, within, pushes: pushes(r), why: why(r) };
  },
  allowance: Line = (r, line) => {
    const fatigue = r.take("fatigue"),
      of = r.take("(") ? group(r) : undefined;
    if (of) r.need(")");
    return { line, is: "allowance", group: of, fatigue, share: r.sum(), why: why(r) };
  };
const STRESS: Record<string, Line> = {
  let: let_,
  material: about,
  check,
  support,
  case: case_,
  load,
  allowance,
  use: (r, line) => ({ line, is: "use", name: "", file: r.name("a structural model"), named: {} }),
  idealize: (r, line) => {
    const g = group(r);
    r.need("as");
    const as = r.name("beam, plate or block");
    if (as !== "beam" && as !== "plate" && as !== "block")
      throw new Fault(line, `A part stands as a beam, a plate or a block, not as "${as}".`);
    return { line, is: "idealize", group: g, as, named: r.named() };
  },
  ignore: (r, line) => ({ line, is: "ignore", group: group(r), why: why(r) }),
  connect: (r, line) => {
    const a = group(r),
      b = r.take("to") ? group(r) : [], // without it, a part's own pieces
      along = r.take("along"),
      at = r.take("at") ? group(r) : undefined;
    r.need(":");
    return { line, is: "connect", a, b, along, at, how: hows(r), why: why(r), inside: indented(r, line) };
  },
  repeats: (r, line) => {
    const cases: string[] = [];
    do cases.push(r.quoted() ?? "");
    while (r.take(","));
    r.need(":");
    const times = r.sum();
    r.need("times");
    return { line, is: "repeats", cases, times };
  },
  gravity: (r, line) => {
    r.need("off");
    return { line, is: "gravity" };
  },
  poses: (r, line) => {
    const names: string[] = [];
    do names.push(path(r, "a pose's name"));
    while (r.take(","));
    return { line, is: "poses", names };
  },
};
const SOLID: Record<string, Line> = {
  let: let_,
  check,
  support,
  case: case_,
  load: (r, line) => {
    // load from stops[2] on dial.front: where a push from the model goes
    if (!r.isName("from") || r.next?.is !== "name") return load(r, line);
    r.i++;
    const from = group(r);
    r.need("on");
    const faces = group(r),
      at = r.take("at") ? r.sum() : undefined,
      within = r.take("within") ? r.sum() : undefined;
    why(r);
    return { line, is: "lands", from, faces, at, within };
  },
  allowance,
  part: (r, line) => ({ line, is: "tests", group: group(r) }),
  loads: (r, line) => {
    r.need("from");
    const from = path(r, "a structural model").replace(/\.fem$/, "");
    return { line, is: "loads", from, ...(r.take(",") && (r.need("case"), { only: r.quoted() ?? "" })) };
  },
};

// ---------- A handbook ----------
const HANDBOOK: Record<string, Line> = {
  let: let_,
  check,
  rule: (r, line) => ({ line, is: "rule", name: r.name("a name"), title: why(r) }),
  source: (r, line) => ({ line, is: "source", text: why(r) }),
  takes: (r, line) => {
    const name = r.name("a name");
    r.need(":");
    r.i--;
    const w = r.all[r.i];
    if (w.is === "sign") w.value = "as"; // what follows is a unit
    const unit = r.unit() ?? "";
    return { line, is: "takes", name, unit, or: r.take("=") ? r.sum() : undefined, why: why(r) };
  },
  gives: (r, line) => {
    const { here, next } = r,
      own =
        here.is === "name" &&
        ((next?.is === "sign" && next.value === "=") ||
          next?.is === "end" ||
          next?.is === "text" ||
          (next?.is === "name" && next.value === "as")),
      name = own ? r.name("a name") : undefined,
      value = !own || r.take("=") ? r.sum() : undefined;
    return { line, is: "gives", name, value, as: r.unit(), why: why(r) };
  },
  columns: (r, line) => {
    const names = [r.name("a name")];
    while (r.take(",")) names.push(r.name("a name"));
    return { line, is: "columns", names };
  },
  row: (r, line) => {
    const a = r.sum(),
      upto = r.take("to") ? r.sum() : undefined;
    r.need(":");
    const values = [r.sum()];
    while (r.take(",")) values.push(r.sum());
    return { line, is: "row", over: upto && a, upto: upto ?? a, values };
  },
  example: (r, line) => {
    const { named } = r.inside(),
      of = r.take(".") ? r.name("what it gives") : undefined;
    r.need("=");
    return { line, is: "example", named, of, value: r.sum(), why: why(r) };
  },
};

const LINES: Record<File["kind"], Record<string, Line>> = {
  part: DESIGN,
  weldment: DESIGN,
  assembly: DESIGN,
  brief: SHEET,
  calc: SHEET,
  fem: STRESS,
  stress: SOLID,
  handbook: HANDBOOK,
};
/** What names something straight away, as in rail = tube(...). */
const MAKES = ["part", "weldment"];

/** Reads a file. With `on`, its mistakes are left in it, so that whoever asked can look for more. */
export function parse(text: string, on = false): File {
  const r = new Reader(text);
  while (r.here.is === "end" && !r.done) r.i++;
  const { line } = r.here,
    kind = r.name(`"part", "weldment" or "assembly"`) as File["kind"];
  if (!KINDS.includes(kind)) throw new Fault(line, `A file starts with what it is, and its title in quotes: ${KINDS.join(", ")}.`);
  const file: File = {
      kind,
      title: r.quoted() ?? "",
      units: "mm",
      says: false,
      show: "",
      revisions: [],
      statements: [],
      faults: [],
      lost: [],
    },
    known = LINES[kind];
  r.sums = known !== DESIGN;
  const one = () => {
    const { line } = r.here,
      word = r.name("a word");
    if (r.isSign("=") && MAKES.includes(kind)) {
      r.i++;
      file.statements.push({ line, is: "make", name: word, value: r.whole() });
      why(r);
    } else if (word === "units") {
      const unit = () => {
        const w = r.name("mm, cm or in");
        if (!["mm", "cm", "in", "inch"].includes(w)) throw new Fault(line, `Units are mm, cm or in, not ${w}.`);
        return w === "inch" ? "in" : w;
      };
      file.units = unit();
      file.says = true;
      if (r.take("show")) file.show = unit();
    } else if (word === "revision" && known === DESIGN) {
      const name = r.quoted();
      if (!name) throw new Fault(line, 'Write a revision with its name, and what changed: revision "B" "Base thickened to 7/16"');
      file.revisions.push({ name, why: why(r) });
    } else if (known[word]) file.statements.push(known[word](r, line));
    else {
      const other = KINDS.find((k) => LINES[k][word]);
      throw new Fault(
        line,
        other
          ? `"${word}" belongs in a ${other}, and this is a ${kind}.`
          : `I don't know "${word}" at the start of a line.${like(word, Object.keys(known))} ${MAKES.includes(kind) ? `To name something, write ${word} = ...` : `Lines here start with ${Object.keys(known).join(", ")}.`}`,
      );
    }
    if (r.here.is === "text") r.i++; // a reason, for whoever reads the file
    const left = r.here as Word;
    if (left.is !== "end") throw new Fault(left.line, `I didn't expect ${shown(left)} here.`);
  };
  while (!r.done) {
    if (r.here.is === "end") {
      r.i++;
      continue;
    }
    const from = r.i,
      { length } = file.statements;
    try {
      one();
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      file.faults.push(e);
      file.statements.length = length;
      // Go on at the next line. What this one was to name comes before its =
      while ((r.here as Word).is !== "end") r.i++;
      const said = r.all.slice(from, r.i),
        names = said.slice(0, said.findIndex((w) => w.is === "sign" && "=(".includes(w.value)) + 1);
      file.lost.push(...names.flatMap((w) => (w.is === "name" && !known[w.value] ? [w.value] : [])));
    }
  }
  if (!on && file.faults.length) throw Object.assign(file.faults[0], { more: file.faults.slice(1) });
  file.show ||= file.units;
  return file;
}
