# Stress models

A stress model solves the whole structure at once, with long parts as beams and flat ones as plates, so you can see how loads pass from
part to part. It's quick, so change things and run it again. What it can't see is one chunky part's own shape: see `gusset guide solid`.

    gusset look FOLDER              before solving: where every joint, load and support landed. Read it once for a new model
    gusset fem FOLDER               solve every case, at both ends of every guess, and judge the checks
    gusset ask FOLDER PART          everything that acts on one part, adding up to zero
    gusset vary FOLDER              which guess matters
    gusset need FOLDER              how good must the guesses be, before each check holds?
    gusset need FOLDER tube_wall    the same for one of the design's own sizes, over its range or tube_wall=2..6
    gusset against FOLDER OLDER     side by side with an earlier copy of the design

A place is `post.foot`, or `[350, -130, 410]` in mm. In a design that counts in inches, say which: `[14, -5, 16] in`. In commands, a bare number is in the design's own units.

`--set NAME=VALUE` tries a guess or a size without changing a file. `--case WORDS` picks cases. `--pose travel=10` solves a mechanism in
another position. `--picture loads.png` (`--show strength` colors it by strength used), `--deck gear.bdf` (Nastran) and `--json out.json`
save results. The page that `view` makes shows the loads bending the design.

The exit code is 2 if a check fails or depends on a guess.

## The file

`NAME.fem` sits beside the design. It holds only the decisions. Every size comes from the real parts, so the two can't
drift apart: change a part, run it again, and the beams change with it.

```
fem "Bench for two"
param glued = guess joint "glued mortise and tenon"
let seat_load = 2 * 200 lb

idealize legs, *_rails as beam
idealize top as plate (grain: x)
ignore screws "The joints below stand for them"

connect *_rails to legs: glued
connect top to side_rails along: bears
connect top to side_rails at [-350, -130, 410], [350, -130, 410]: pinned, slides [0, 1, 0] "Screws in slots"

allowance 0.7 "Grain that runs out a little"
support legs at bottom: rests, grips

case "Two people"
  load top: seat_load down

check strength >= 2
check moves < 0.25 in
```

Indented lines under a `case` belong to it. `//` starts a comment. Every line but `material` can end with a note in quotes: say why.

| Line | What it does |
|---|---|
| `param glued = guess turns 1..7 kN m/rad "Why"` | A named value. With a range, both ends are solved. `guess` marks what nobody knows. |
| `let push = 2.25 * static "Rule 23.499"` | A formula, from numbers with units, params and earlier lets. Or a direction: `let strut = [0, 0.17, 0.98]`. |
| `idealize A, B as beam` | A line through the middle of the part's sections, which are measured all along it. Curves and tapers are fine. `(pieces: 20)` makes it finer than 12. |
| `idealize A as plate (size: 1 in, grain: y)` | A grid through the middle of a flat or gently curved part, with the thickness found at each place. Solid wood needs its `grain`, in the part's own axes. |
| `idealize A as block` | One rigid lump, for a part that's too chunky for either. It passes its loads on, but has no stress here. |
| `ignore A, B "why"` | Leaves parts out. Every part must be idealized or ignored, so that none is forgotten. A narrower name wins: `ignore frame.bumper*` after `idealize frame.* as beam`. Stand-ins are left out by themselves. |
| `connect A to B: HOW` | Joins two beams where they come closest. With `*`, or several parts on both sides, only the pairs that meet. If A ends inside B, as a tenon does, A's beam starts where it comes out. Offsets between their middles are kept. |
| `connect frame.* to frame.*: rigid` | A welded frame, in one line: every pair of its pieces that meets. A block and its neighbor join where they touch. |
| `connect A to B at PLACE, PLACE: HOW` | Joins them at those places, such as screws. A plate needs `at` or `along`. |
| `connect A to B along: HOW` | Joins them all along, such as a glued or closely screwed edge. |
| `support A at PLACE: rests, grips` | A foot on the floor: it can lift, and friction stops it from sliding. Plain `rests` slides freely. `fixed`, `pinned` (can turn) and `hold z`, `hold x, y` or `hold turn x` (only those ways) are bolted down: they pull as well as push. `hinge [1, 0, 0]` turns only about that axis, and `pinned, slides [0, 0, 1]` is a sleeve. |
| `load A: 200 lb down` | Spread over the part by its volume. Several parts share one load. Sums work here, and commas join loads: `weight down, 1.5 * weight left`. |
| `load A at PLACE within 6 in: 50 N toward [0, 1, 0]` | At a place, or spread within a distance of it. `20 ft lb about [0, 0, 1]` is a moment. |
| `gravity off` | Leaves out the parts' own weight, which otherwise counts. |
| `allowance 0.7 "why"` | The share of strength that's left. Several multiply. For some parts only, `allowance(arms, posts) 0.6 "Weld heat"`, or for a material, `allowance("6061-T6") 0.6 "Weld heat"`. |
| `joint "NAME"` | A measured joint's stiffness, from `gusset catalog joint`, or a `.catalog` file in the design's folder. It goes where `turns 1..7 kN m/rad` would. |
| `material "White oak" (E: 12.3 GPa, across: 1 GPa, G: 0.8 GPa, strength: 50 MPa)` | Overrides figures. Otherwise they come from the part's own `material` line. |
| `check strength >= 2`, `check strength(legs) >= 2`, `check moves(top) < 5 mm`, `check bolts >= 2`, `check breaking >= 1.5`, `check weight < 20 lb` | Judged over every case, at every end of every guess. `strength` counts yielding, bowing out sideways and rolling over, and `breaking` counts tearing apart, for rules that ask for both. |
| `check moves(rotor.axis to table at [0, 0, 100] along z) < 0.05 mm` | How far two points move apart, for a machine where what counts is a gap staying the same. Leave out `along z` for any way. Give it both ends of the whole path, frame included: in a hand sum, the frame is what gets forgotten |

- **HOW** says how a joint holds:

      connect rail to leg: rigid
      connect rail to leg: turns 1..7 kN m/rad                         glued: gives a little
      connect rail to leg: pinned                                      free to bend, but doesn't let a beam spin
      connect top to rail at screw: pinned, slides [0, 1, 0]           a slotted screw
      connect top to rail at screw: pinned, slides [1, 0, 0], slides [0, 1, 0]
      connect top to rail along: bears                                 rests on it: pushes, but never pulls or rubs

      connect link to crown at pin: hinge [1, 0, 0]                    turns only about that axis
      connect plate to post: bolted                                    at every bolt that the assembly puts through both
      connect rail to post: welded                                     as their weldment says
      connect leg to crown at bolts: pinned, bolt 3/8-16 grade 8 [1, 0, 0]  judged as a bolt that isn't in the assembly

- **`bolt`** goes with any joint but `bears`: its standard name, then the way it points: `M8 8.8`, `3/8-24 grade 5`, `#10-24
  grade 2`, `1/2-20 AN`, or `0.5 in grade 8` for a smooth pin or shank. Without a grade it's taken as 8.8 or grade 5. Areas
  and strengths come from the usual tables. A named thread is taken to cross the joint. Shear (at 60% of its strength) and pull are
  judged on breaking together. If the holes are drawn, so is the metal round them: crushed, torn out to the nearest edge (AISC 360, J3), or stripped of its thread. `check clamped >= 1.2` asks for more: that the
  joint neither slips nor opens, tightened no better than a wrench manages. Prying and uneven tightening aren't counted.
- **Only `bears` and `rests` can let go.** Everything else also pulls. The command finds what really touches and prints
  `LIFTS` for the rest. If nothing is left to hold the design, the case fails with "it tips over". `bears` pushes along a
  plate's thickness, or the line between two beams. Give a direction if it can't tell, as in `bears [0, 0, 1]`.
- **PLACE** is `top`, `bottom`, `left`, `right`, `front`, `back` or `middle` of the part, a named frame such as
  `rail.screw_1`, a part such as `clips[0]`, or a point such as `[0, 10 in, 0]` in the whole design's axes. `rail.screw_1 + [0, 0, 20]` is moved in that frame's own directions.
- **Copies:** `legs` means every copy, and `legs[0]` means one. `*_rail` means every part whose name ends so.
- A load or support sits at its real place. If that's away from the part's middle line, the force also turns the part.
- A note on a line tells the command that you mean it, and silences its warnings about that line.
- `load` goes under a `case`. A `support` can too, and one that isn't under any applies to them all.

## Doing it well

- **Sizing:** give the sizes that matter ranges, write a `check strength(PART)` for each and a `check weight(...)`, and then `need FOLDER SIZE`, one at a time. To try stock sizes together,
  write a short script (below).
- **Guesses:** a check *holds*, *fails*, or *depends* on the guesses that it names, and then `need` says how good they must be. Report that, not a pass. Loads are usually the biggest guess, and a rule's minimum isn't the
  real load. The 1 to 7 above is measured, and has a name in the table: `connect rail to leg: joint "glued mortise and tenon"`. The table also says what bending broke it.
- **Supports and joints** hold no more than the real thing does. A pin with a little play can't resist bending, whatever its drawing says. Use `rests, grips` for feet on a floor: it prints the
  friction that they'd need. If they push sideways, add a case where one end only `rests`, since floors get slippery. `pinned` is for a foot that's bolted down.
- **Screws** count as stiff, with no play. Real ones give a little, so sideways loads on a row of them come out high. Screws into wood often decide a design that hangs on a wall: SUPPORTS at the
  end lists what each must hold, and `gusset catalog lag` what each can, for each inch of thread, with its margin already in it.
- **A link between two lugs on one pin:** pin it to both, and add `slides` along the pin to one of them. Two plain `pinned` lugs pry each other
  apart with a force that isn't there. If the lugs are thin, use `turns 0.001 kN m/rad` instead, so that they don't take the link's twist.
- **A frame of welded tubes** is a `.weld` file. One part that holds them all can't become beams.
- **PARTS** at the end lists what works hardest, and what has weight to spare. A volume far from 100% there means that the stand-in doesn't fit. A stubby part makes a poor beam.
- **Compare it with a hand sum** at the worst joint (`gusset guide calc`). Loads that take some working out belong there too, and this file can use them by name.

## Solid parts, welds and fatigue

A block, a lug or a hole's edge isn't judged here, and `fem` lists what it left out. `gusset isolate FOLDER PART` hands one part's loads over to a solid test, and
`gusset test FOLDER` solves it: see `gusset guide solid`.

Welds, bought parts' ratings and fatigue are in `gusset guide fatigue`. Leave them out unless the person asks, or a joint can't be sized without them.

## From a script

Each command is a thin layer over `src/strength/stress.js`. Use it for what the commands don't do, such as trying stock sizes:

```js
import { stress } from "./src/strength/stress.js";
const gear = await stress("designs/gear");                              // builds and measures it once
for (const wall of [3.2, 4, 4.8]) {
  const m = await gear.resize({ barrel_wall: wall });                   // the design's own sizes, in mm, or as "1/8 in" would be: "0.125 in". Changes no files
  const checks = m.study().verdicts();                                  // over every guess
  console.log(wall, checks.map((c) => c.verdict), m.weight("barrel"));  // N
}
const r = gear.with({ glued: "rigid" }).solve();                        // a param
r.moves("legs"); r.factor("barrel"); r.part("crown", "Side");           // mm, factor, and everything that acts on a part
```

## What it leaves out

- The strength of glue, tenons and screws, and stress at sharp corners. It says what a joint carries, not whether it holds.
- Friction between parts, gaps, the ends of slots, large movements, yielding, impact and vibration.
- A foot touches at the middle of its leg, not its edge, so a model tips a little sooner than the real thing. `tip` uses the edges.
- Thin plates that wrinkle. Struts that bow (EN 1993-1-1, 5.3.2) and deep beams that roll over are covered. An I-beam that's drawn by hand, not a named `section()`, comes out weaker there than it is.
- Plates near a screw are rough: the stress there depends on the grid. Look at the wider pattern.
- For wood, splitting and shear along the grain. Its shear and cross-grain figures are typical ones unless you give them.
