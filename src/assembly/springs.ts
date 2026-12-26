// What a spring does where it stands: how long it is there, and what it pushes with.
import type { Spring } from "../language/assembly.ts";
import { add, size } from "../language/shapes.ts";
import type { Sprung } from "./place.ts";

/** How long it is, in mm. */
export const reachOf = (s: Sprung) => size(add(s.b.at.at, s.a.at.at, -1));
/** What it pushes its ends apart with, in N. A gas strut pushes with `push` when it's fully out, and harder as it goes in. */
export const pushOf = (s: Omit<Spring, "shortest">, long: number) => Math.max(0, s.push + s.rate * (s.free - long));
/** Whether it would have to be shorter or longer than it can be. A coil that's too long only hangs loose. */
export const wrongOf = (s: Sprung, long = reachOf(s)) =>
  long < s.shortest - 0.01 ? "short" : s.push && s.free && long > s.free + 0.01 ? "long" : undefined;
