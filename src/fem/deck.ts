// Writes a structural model as a Nastran deck (.bdf), in N, mm and MPa, for an engineer to open or another solver to run.
// Beams are CBAR, plates CQUAD4, and each joint is two stiff arms (RBE2) with a CBUSH between them.
import type { Made, Sprung } from "./joints.ts";
import { holding } from "./loads.ts";
import { cross, unit } from "./measure.ts";
import type { Ready } from "./model.ts";
import type { Stood } from "./results.ts";

/** What one box of a card holds. A real number is marked, so that it's written as one. */
type Field = string | number | { r: number } | null | undefined;

const real = (v: number) => {
  if (Math.abs(v) < 1e-12) return "0.0";
  let s = String(+v.toPrecision(10));
  if (/e/.test(s)) {
    const [m, e] = s.split("e");
    s = `${m.includes(".") ? m : m + ".0"}E${Number(e)}`;
  } else if (!s.includes(".")) s += ".0";
  if (s.length <= 16) return s;
  const [m, e] = v.toExponential(8).split("e");
  return `${m}E${Number(e)}`;
};
const R = (...v: number[]) => v.map((x) => ({ r: x }));
function card(name: string, fields: Field[]) {
  const f = fields.map((x) => (x === null || x === undefined ? "" : typeof x === "object" ? real(x.r) : String(x)));
  while (f.length % 4) f.push("");
  let out = "";
  for (let i = 0; i < f.length; i += 4)
    out += `${(i === 0 ? `${name}*` : "*").padEnd(8)}${f
      .slice(i, i + 4)
      .map((x) => x.padStart(16))
      .join("")}${i + 4 < f.length ? "*" : ""}\n`;
  return out;
}

type Tied = Sprung & { who: string; note: string; on?: number };
const tied = (j: Made): Tied => ({ ...j, who: `${j.joint.a.name} to ${j.joint.b.name}`, note: j.joint.note, on: undefined });

/** With parts that can lift, `run` gives one solved case, and the deck holds only what touched in it. */
export function deck(m: Ready, run?: Pick<Stood, "k" | "open">) {
  const n = m.nodes.length,
    J: Tied[] = run
      ? [
          ...m.joints.map(tied),
          ...m.grounds.map((g) => ({
            ...g,
            who: `${g.part} to the floor`,
            note: "Can lift",
          })),
        ]
      : m.joints.map(tied),
    away = (i: number) => {
      const { on } = J[i];
      return run && (run.open.has(i) || (on !== undefined && on !== -1 && on !== run.k));
    },
    mine = (k: number) => !run || run.k === k,
    title = (s: string) => s.replace(/[^\x20-\x7e]/g, "?").slice(0, 60);
  let o = `$ ${title(m.spec.title)}. Units: N, mm, MPa.\n$ Made by "gusset fem". Every section was measured from the real part.\n${m.spec.params
    .filter((p) => p.varies || p.guess)
    .map((p) => `$ ${title(p.name)} = ${title(p.value)}${p.guess ? " (a guess)" : ""}\n`)
    .join(
      "",
    )}${run ? "$ Some parts here can lift. This linear deck has only the joints that touch in this one case.\n" : ""}SOL 101\nCEND\nTITLE = ${title(m.spec.title)}\nDISPLACEMENT(PRINT,PUNCH) = ALL\nSPCFORCES = ALL\nFORCE = ALL\nSTRESS = ALL\n`;
  m.cases.forEach((c, k) => {
    if (mine(k)) o += `SUBCASE ${k + 1}\n  SUBTITLE = ${title(c.name)}\n  SPC = ${k + 1}\n  LOAD = ${k + 1}\n`;
  });
  o += "BEGIN BULK\nPARAM,POST,-1\nPARAM,K6ROT,100.\n";
  m.nodes.forEach((p, i) => {
    if (!i || m.tag[i].part !== m.tag[i - 1].part) o += `$ Points of ${m.tag[i].part}\n`;
    o += card("GRID", [i + 1, "", ...R(...p)]);
  });
  const mats = new Map<string, number>();
  [...m.parts.values()].forEach((p) => {
    const k = `${p.kind}|${p.material.name}`;
    if (!mats.has(k)) {
      const id = mats.size + 1;
      mats.set(k, id);
      const q = m.plates.find((x) => x.part === p);
      o +=
        `$ ${p.material.name}, for ${p.kind}s\n` +
        (q ? card("MAT8", [id, ...R(q.E1, q.E2, q.nu, q.G12, q.G13, q.G23)]) : card("MAT1", [id, ...R(p.material.E, p.material.G), ""]));
    }
  });
  m.beams.forEach((b, i) => {
    if (!i || b.part !== m.beams[i - 1].part) o += `$ ${b.part.name}: beam\n`;
    // Nastran's plane 1 holds the direction given on CBAR, so I1 is our Iz.
    o +=
      card("PBAR", [
        i + 1,
        mats.get(`beam|${b.part.material.name}`),
        ...R(b.A, b.Iz, b.Iy, b.J),
        "",
        "",
        ...Array(8).fill(""),
        ...R(b.Ay / b.A, b.Az / b.A),
      ]) + card("CBAR", [i + 1, i + 1, b.ends[0] + 1, b.ends[1] + 1, ...R(...b.y)]);
  });
  const nb = m.beams.length,
    sheets = new Map<string, number>(),
    ways = new Map<string, number>();
  m.plates.forEach((p, i) => {
    if (!i || p.part !== m.plates[i - 1].part) o += `$ ${p.part.name}: plate\n`;
    const t = +p.t.toFixed(3),
      s = `${p.part.material.name}|${t}`,
      w = p.along.map((v) => v.toFixed(6)).join();
    if (!ways.has(w)) {
      const id = 1e6 + ways.size,
        up = unit(cross(p.along, Math.abs(p.along[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0])),
        a = [0, 0, 0];
      ways.set(w, id);
      o += card("CORD2R", [id, 0, ...R(...a, ...up, ...p.along)]);
    }
    if (!sheets.has(s)) {
      sheets.set(s, nb + 1 + sheets.size);
      const mat = mats.get(`plate|${p.part.material.name}`);
      o += card("PSHELL", [sheets.get(s), mat, ...R(t), mat, "", mat]);
    }
    o += card("CQUAD4", [nb + i + 1, sheets.get(s), ...p.corners.map((c) => c + 1), ways.get(w)]);
  });
  J.forEach((j, i) => {
    if (away(i)) return;
    const a = n + i * 2 + 1,
      e = nb + m.plates.length + i * 3 + 1,
      id = 2e6 + i,
      k = j.k;
    o +=
      `$ ${j.who}${j.note ? `: ${title(j.note)}` : ""}\n` + card("GRID", [a, "", ...R(...j.at)]) + card("GRID", [a + 1, "", ...R(...j.at)]);
    j.ends.forEach((g, q) => {
      o += card("RBE2", [e + q, g + 1, 123456, a + q]);
    });
    o +=
      card("CORD2R", [id, 0, ...R(...j.at, ...j.at.map((v, d) => v + 100 * j.axes[2][d]), ...j.at.map((v, d) => v + 100 * j.axes[0][d]))]) +
      card("PBUSH", [id, "K", ...R(...k)]) +
      card("CBUSH", [e + 2, id, a, a + 1, "", "", "", id]);
  });
  m.cases.forEach((c, k) => {
    if (!mine(k)) return;
    o += `$ Case ${k + 1}: ${title(c.name)}\n`;
    const held = new Map<number, string>();
    for (const [g, d] of c.held) held.set(g, (held.get(g) ?? "") + (d + 1));
    for (const g of m.grounds) if (!holding(g.on, k)) held.set(g.ends[1], "123456");
    for (const [g, d] of held) o += card("SPC1", [k + 1, [...d].sort().join(""), g + 1]);
    const sum = new Map<number, number[]>();
    for (const [g, f] of c.loads)
      sum.set(
        g,
        (sum.get(g) ?? [0, 0, 0, 0, 0, 0]).map((v, d) => v + f[d]),
      );
    for (const [g, f] of sum) {
      if (Math.hypot(...f.slice(0, 3))) o += card("FORCE", [k + 1, g + 1, 0, ...R(1, ...f.slice(0, 3))]);
      if (Math.hypot(...f.slice(3))) o += card("MOMENT", [k + 1, g + 1, 0, ...R(1, ...f.slice(3))]);
    }
  });
  return `${o}ENDDATA\n`;
}
