// Text to words. A line ends a statement, unless a bracket is still open.

/** A mistake in a design, with the line it's on. */
export class Fault extends Error {
  line: number;
  constructor(line: number, message: string) {
    super(message);
    this.line = line;
  }
}

export type Word = { line: number } & (
  | { is: "number"; value: number; unit?: string }
  | { is: "text"; value: string }
  | { is: "name"; value: string }
  | { is: "sign"; value: string }
  | { is: "end" }
);

export type Kind = "length" | "angle" | "mass" | "density" | "stress";
/** Every unit, and how many of ours it is: mm, degrees, g, g/mm3 and MPa. */
export const UNITS: Record<string, [Kind, number]> = {
  mm: ["length", 1],
  cm: ["length", 10],
  m: ["length", 1000],
  in: ["length", 25.4],
  inch: ["length", 25.4],
  ft: ["length", 304.8],
  deg: ["angle", 1],
  rad: ["angle", 180 / Math.PI],
  g: ["mass", 1],
  kg: ["mass", 1000],
  lb: ["mass", 453.59237],
  oz: ["mass", 28.349523],
  "g/mm3": ["density", 1],
  "g/cm3": ["density", 1e-3],
  "kg/m3": ["density", 1e-6],
  "lb/in3": ["density", 453.59237 / 25.4 ** 3],
  MPa: ["stress", 1],
  GPa: ["stress", 1000],
  psi: ["stress", 0.00689475729],
  ksi: ["stress", 6.89475729],
};

const WORD =
  /\s*(?:\/\/.*|"([^"]*)"|(?:(\d+)\s+)?(\d+)\/(\d+)\s*(in|inch|ft)\b|(\d+(?:\.\d+)?(?:e-?\d+)?|\.\d+)|((?:g|kg|lb)\/(?:mm3|cm3|m3|in3)\b|[A-Za-z_]\w*)|(\.\.|.))/y;

/** `units` finds the unit that a text starts with, for files whose units aren't only lengths, such as "N m" or "kg/m3". */
export function words(text: string, units?: (text: string) => string): Word[] {
  const found: Word[] = [];
  let open = 0;
  text.split("\n").forEach((source, i) => {
    const line = i + 1;
    WORD.lastIndex = 0;
    const before = found.length;
    while (source.slice(WORD.lastIndex).trim()) {
      const [, quoted, whole, top, bottom, unit, number, name, sign] = WORD.exec(source)!;
      if (quoted !== undefined) found.push({ line, is: "text", value: quoted });
      else if (top) found.push({ line, is: "number", value: Number(whole ?? 0) + Number(top) / Number(bottom), unit });
      else if (number) {
        const unit = units?.(source.slice(WORD.lastIndex));
        WORD.lastIndex += unit?.length ?? 0;
        found.push({ line, is: "number", value: Number(number), ...(unit && { unit: unit.trim() }) });
      } else if (name) {
        const last = found.at(-1);
        if (!units && name in UNITS && last?.is === "number" && last.line === line && !last.unit) last.unit = name;
        else found.push({ line, is: "name", value: name });
      } else if (sign) {
        if ("([".includes(sign)) open++;
        if (")]".includes(sign)) open--;
        found.push({ line, is: "sign", value: sign });
      }
    }
    if (open <= 0 && found.length > before) found.push({ line, is: "end" });
  });
  if (open > 0) throw new Fault(found.findLast((w) => w.is === "sign" && "([".includes(w.value))!.line, "This bracket is never closed.");
  return found;
}
