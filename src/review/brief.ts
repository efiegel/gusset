// What a design has to do, from its NAME.brief files. It's read as a calc sheet is, and holds what was asked, where a sheet holds how it was worked out.
import { briefs, calc, type Decided, type Row } from "../calc/calc.ts";
import type { Built, Design } from "../design.ts";

export { briefs, type Decided };
export type Checked = Extract<Row, { is: "check" }>;
export type Brief = { name: string; title: string; checks: Checked[]; open: string[]; decided: Decided[] };

export async function judge(design: Design, built: Built, name: string): Promise<Brief> {
  const { title, rows, open, decided } = await calc(design.folder, name, built, "brief");
  return { name, title, checks: rows.flatMap((r) => (r.is === "check" ? [r] : [])), open, decided };
}
