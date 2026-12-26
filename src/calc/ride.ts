// How a design rides on its springs: what the ground pushes with as a joint gives way, where a weight comes to rest, and how hard it lands.
import { build, travel, type Built, type Design } from "../design.ts";
import type { Joint } from "../assembly/place.ts";
import { measures } from "../assembly/measures.ts";
import { pushOf, reachOf } from "../assembly/springs.ts";

const G = 9806.65, // mm/s2
  STEPS = 24;
type Row = {
  at: number;
  ground: number;
  springs: { name: string; long: number; rate: number; free: number; damper: number; push: number }[];
};
/** `s` is how far the ground has pushed up, in mm, from where it hangs free. `at` is where the joint stands then. In N, and N s/mm. */
type Pushed = { s: number; at: number; force: number; damp: number };

/** Moves a joint through its travel. `on` is the place that the ground pushes, straight up, such as tire.contact. */
export async function ride(design: Design, on: string, through: string): Promise<Motion> {
  const rows: Row[] = [],
    cut = on.lastIndexOf(".");
  let joint: Joint | undefined;
  for (const { joint: j, value } of await travel(design, through, {}, STEPS)) {
    if (joint && joint.name !== j.name) throw Error(`${through} is several joints, and a landing goes through one.`);
    joint = j;
    const built = await build(design, { pose: value }),
      own = await measures(built),
      body = own.body(on.slice(0, cut));
    if (!body) throw Error(`There's no part called ${on.slice(0, cut)}.`);
    rows.push({ at: value[j.name], ground: own.spot(body, on.slice(cut + 1), 0)[2], springs: long(built) });
  }
  if (!rows[0].springs.length)
    throw Error(
      "There's no spring in the assembly for it to land on. Add one, as in: spring shock = spring(frame.top, arm.lug, rate: 40 N/mm, free: 230 mm)",
    );
  return new Motion(on, joint!, rows);
}
const long = (built: Built): Row["springs"] => built.springs.map((s) => ({ ...s, long: reachOf(s) }));
const monotone = (v: number[]) => v.every((x, i) => !i || x > v[i - 1]) || v.every((x, i) => !i || x < v[i - 1]);

export class Motion {
  joint: Joint;
  private push: Pushed[];
  constructor(on: string, joint: Joint, rows: Row[]) {
    this.joint = joint;
    if (!monotone(rows.map((r) => r.ground)))
      throw Error(`${on} doesn't go steadily up or down through ${joint.name}, so I can't balance it. Give the joint a shorter range.`);
    const up = [...rows].sort((a, b) => a.ground - b.ground);
    this.push = up.map((r, i) => {
      const a = up[Math.max(0, i - 1)],
        b = up[Math.min(up.length - 1, i + 1)];
      let force = 0,
        damp = 0;
      r.springs.forEach((s, k) => {
        // Virtual work: the ground's force times its movement is the spring's force times its own
        const ratio = -(b.springs[k].long - a.springs[k].long) / (b.ground - a.ground);
        force += pushOf(s, s.long) * ratio;
        damp += s.damper * ratio ** 2;
      });
      return { at: r.at, s: r.ground - up[0].ground, force, damp };
    });
  }
  /** What the ground pushes with once it has pushed up by `s`. */
  pushed(s: number): Pushed {
    const p = this.push,
      found = p.findIndex((r) => r.s >= s),
      i = Math.max(1, found < 0 ? p.length - 1 : found),
      t = (s - p[i - 1].s) / (p[i].s - p[i - 1].s),
      mix = (k: keyof Pushed) => p[i - 1][k] + (p[i][k] - p[i - 1][k]) * t;
    return { s, at: mix("at"), force: mix("force"), damp: mix("damp") };
  }
  /** Where `kg` on this place settles. `hangs` if the springs hold it at full droop, `bottoms` if they can't hold it. */
  rest(kg: number): Pushed & { hangs?: boolean; bottoms?: boolean } {
    const W = (kg * G) / 1000,
      far = this.push.at(-1)!.s;
    if (this.pushed(0).force >= W) return { ...this.pushed(0), hangs: true };
    if (this.pushed(far).force < W) return { ...this.pushed(far), bottoms: true };
    let [lo, hi] = [0, far];
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (this.pushed(mid).force < W) lo = mid;
      else hi = mid;
    }
    return this.pushed(hi);
  }
  /**
   * Drops `kg` from `drop` mm onto this place: one mass on the ground's force and the dampers, in small steps. The most force, and how deep it goes. The place's own
   * mass, a tire's give, friction and the parts' weight are left out.
   */
  land(kg: number, drop: number): Pushed & { bottoms?: boolean; hangs?: boolean } {
    const m = kg / 1000, // N s2/mm
      far = this.push.at(-1)!.s,
      dt = 1e-5;
    let v = Math.sqrt(2 * G * drop),
      s = 0,
      most: Pushed = { s: 0, at: 0, force: 0, damp: 0 };
    const pull = (s: number, v: number) => {
      const p = this.pushed(s);
      return { ...p, force: p.force + p.damp * v };
    };
    while (v > 0 && s < far) {
      const p = pull(s, v);
      if (p.force > most.force) most = p;
      const half = v + (G - p.force / m) * (dt / 2); // midpoint rule
      v += (G - pull(s + (v * dt) / 2, half).force / m) * dt;
      s += half * dt;
    }
    return { ...most, s: Math.min(s, far), ...(s >= far && { bottoms: true }) };
  }
}
