# The whole structure

A structural model solves the whole structure at once, with long parts as beams and flat ones as plates, so you can see how loads pass from
part to part. It's quick, so change things and run it again. What it can't see is one chunky part's own shape: see `gusset guide stress`.

    gusset fem DESIGN --look        before solving: where every joint, load and support landed. Read it once for a new model
    gusset fem DESIGN               solve every case, at both ends of every guess, and judge the checks
    gusset fem DESIGN --on PART     everything that acts on one part, adding up to zero
    gusset fem DESIGN --on "A to B"  what passes between two: each bolt, weld or place, in its worst case. --on "*" is a table of every part
    gusset need DESIGN lid.fem push  how good must that guess be, before each check holds? Or how big a size: tube_wall=2..6

`--set NAME=VALUE` tries another guess or size, with any command, without changing a file. `--case WORDS` prints the cases with those words in full, and `--full` all of them. `--pose travel=10` solves a mechanism in
another position. `--picture loads.png` (`--show strength` colors it by strength used), `--deck gear.bdf` (Nastran) and `--json out.json`
save results. The page that `view` makes shows each load bending the design, and the stress in every part that has a `.stress` file. The exit code is 2 if a check fails or hangs on a guess.

## The file

`NAME.fem` sits beside the design. It holds only the decisions. Every size comes from the real parts, so the two can't
drift apart: change a part, run it again, and the beams change with it.

```
fem "Bench for two"
let glued = guess joint("glued mortise and tenon").turns
let seat_load = 2 * 200 lb

idealize legs, *_rails as beam
idealize top as plate (grain: x)
ignore screws "The joints below stand for them"

connect *_rails to legs: turns glued
connect top to side_rails along: bears
connect top to side_rails at top.screws: pinned, slides along y "Screws in slots"

allowance 0.7 "Grain that runs out a little"
support legs at bottom: rests, grips

case "Two people"
  load top: seat_load down

check strength() > 2
check moves() < 0.25 in
```

| Line | What it does |
|---|---|
| `let push = 2.25 * static "Rule 23.499"` | A value, as in a calc sheet. The design's own sizes are here by name, and `sizing.push` is what `sizing.calc` found |
| `idealize A, B as beam` | A line through the middle of the part's sections, which are measured all along it. Curves and tapers are fine. `(pieces: 20)` makes it finer than 12 |
| `idealize A as plate (size: 1 in, grain: y)` | A grid through the middle of a flat or gently curved part, with the thickness found at each place. Solid wood needs its `grain`, in the part's own axes |
| `idealize A as block` | One rigid lump, for a part that's too chunky for either. It passes its loads on, but has no stress here |
| `ignore A, B "why"` | Leaves parts out. Every part must be idealized or ignored, so that none is forgotten. A narrower name wins: `ignore frame.bumper*` after `idealize frame as beam`. Stand-ins are left out by themselves |
| `connect A to B: HOW` | Joins two beams where they come closest, and blocks where they touch. Where a name stands for several, only the pairs that meet. If A ends inside B, as a tenon does, A's beam starts where it comes out. Offsets between their middles are kept |
| `connect frame: welded` | A frame's own pieces to each other: every pair that meets |
| `connect A to B at PLACE, PLACE: HOW` | Joins them at those places, such as screws. A plate needs `at` or `along`. `at tail` is a point that A or B has |
| `connect A to B along: HOW` | Joins them all along, such as a glued or closely screwed edge |
| `support A at PLACE: rests, grips` | A foot on the floor: it can lift, and friction stops it from sliding. Plain `rests` slides freely. Both only push up: against a wall, make a stand-in for it a block, support that `fixed`, and say `bears`. `fixed`, `pinned` (can turn) and `hold z`, `hold x, y` or `hold turn x` (only those ways) are bolted down: they pull as well as push. `hinge about x` turns only so, and `pinned, slides along z` is a sleeve. `support A: fixed` holds all of it |
| `case "Name"`, `case "Name" when raised` | Loads that act together. Under it go `load` lines, and any `support` or `connect` that's only there in this case, on top of the rest. A case may be empty: weight and springs are loads |
| `load A: 200 lb down` | Spread over the part by its volume. Each copy gets all of it, as does each place after `at`. Different parts, and a frame's pieces, share it. Commas join loads: `200 lb down, 50 lb left` |
| `load frame: 2 * weight down` | So many times the parts' own weight, on top of the 1 g that already counts: this makes 3 g. Commas join these too: `weight down, 1.5 * weight left` |
| `load A at PLACE within 6 in: 50 N toward y` | At a place, or spread within a distance of it. `[0, 50, -20] N` says all three at once, and `20 ft lb about z` is a moment |
| `poses drawn, halfway, raised` | For something that moves: every case that doesn't name its own is judged in each of these. A linkage's forces are often worst folded nearly flat |
| `gravity off` | Leaves out the parts' own weight, which otherwise counts |
| `allowance 0.7 "why"` | The share of strength that's left. Several multiply. For some parts only, `allowance(arms, posts) 0.6 "Weld heat"`, or for a material, `allowance("6061-T6") 0.6 "Weld heat"` |
| `material "White oak" (modulus: 12.3 GPa, modulus_across: 1 GPa, shear_modulus: 0.8 GPa, yield: 50 MPa, shear: 8 MPa)` | Overrides figures. Otherwise they come from the part's own `material` line |

A **spring** in the assembly is in the model too: it pushes as hard as its length in that pose says. `ignore NAME` leaves it out.

## What can be checked

| | |
|---|---|
| `strength()`, `strength(legs)` | How many times over it holds before it yields, at each beam's weakest cut: pull, bending, shear and twist together, and bowing out, twisting or rolling over |
| `breaking()` | The same on tearing apart, for rules that ask for both |
| `bolts()`, `clamped()`, `welds()` | Every bolt and pin, and every weld. See below |
| `moves(top) < 5 mm` | How far a part moves. `moves(rail at P, bunk at top, along: z)` is how far two places move apart: for a machine, where what counts is a gap staying the same. Give it both ends of the whole path, frame included |
| `hold(lift) < 500 lb` | What has to hold a joint where it stands |
| `support(feet) > 0 N` | The least that the ground pushes up: no foot leaves it |
| `frequency() > 40 Hz`, `frequency() outside 1500..2100 rpm` | How it swings by itself: keep it clear of every speed that it runs at. It counts the parts' own mass, so an engine is a block with its `mass`, not a load |
| `weight(...) < 20 lb` | |

Each is judged at its worst, over every case and pose and every end of every guess. One can be multiplied or divided: `check hold(hinge) / sums.lever within -15..15 N through hinge` asks that a lid stays where it's left. Any other sum goes
in a calc sheet, with `solved()`.

## How a joint holds

    connect rail to leg: rigid
    connect rail to leg: turns give                                  a stiffness: let give = guess 2..20 kN m/rad
    connect rail to leg: pinned                                      free to bend, but the first one named can't spin about its own length
    connect top to rail at screw: pinned, slides along y             a slotted screw
    connect lock to ear_r, ear_l, post at lock.holes: pinned          a loose pin, as a beam of its own: pinned in every hole, so that it bends and shears
    connect top to rail along: bears                                 rests on it: pushes, but never pulls or rubs

    connect arm to fork.cheek_*: joint swing                         as the assembly's own joint of that name
    connect sleeve to post at sleeve.high, sleeve.low: joint lift    a slide, carried on two pads
    connect link to crown at pin: hinge about x                      turns only about that axis
    connect plate to post: bolted                                    at every bolt that the assembly puts through both
    connect frame: welded                                            as its weldment says
    connect leg to crown at bolts: pinned, bolt "3/8-16 grade 8" along x    judged as a bolt that isn't in the assembly

- **`joint NAME`** takes the axis from the assembly, in whatever pose it's solved, and works out the rest. Its pin is a `bolt` line on it, a part that's drawn through the holes, or
  `joint swing, bolt "12 mm 8.8"` here. Name whole frames, `connect arms to base: joint swing`, and each side gets a hinge of its own where they meet. The pin is judged in shear and bending, and the lugs at their holes, as `bolts()`. If something has to move the joint, such as a hoist or a crank, and nothing in the model
  holds it, `HOLD` says what that would take in each pose. That's a force along the slide or a moment about the pin, above nothing if it has to push the joint toward more. A catch that holds it farther
  out, by a tail or a hook, loads the pin more, so connect that too, with `bears`.
- **`bolted`** bolts each carry a push or a pull, and no bending. Two leave the parts free to turn about the line between them, which only the faces that they clamp can stop.
- **`bolt`** goes with any joint but `bears`: `"M8 8.8"`, `"3/8-24 grade 5"`,
  `"#10-24 grade 2"`, `"1/2-20 AN"`, or `"0.5 in grade 8"` for a smooth pin or shank. Without a grade it's taken as 8.8 or grade 5. A named thread is taken to cross the joint. Shear (at 60% of its strength) and pull are
  judged on breaking together. If the holes are drawn, so is the metal round them: crushed, torn out to the nearest edge (AISC 360, J3), or stripped of its thread. A bolt through wood is judged by the NDS's yield formulas instead: ask for 4 there, not 2. `clamped()` asks for more: that the
  joint neither slips nor opens, tightened no better than a wrench manages. Prying and uneven tightening aren't counted. A screw into wood is a hand sum: `gusset find lag`.
- **Only `bears` and `rests` can let go.** Everything else also pulls. The command finds what really touches and prints
  `LIFTS` for the rest. If nothing is left to hold the design, the case fails with "it tips over". `bears` pushes square to
  the faces that meet. If it can't tell, give the way that the second part pushes the first, as in `bears along z`.
- A load or support sits at its real place. If that's away from the part's middle line, the force also turns the part.
- A reason on a line tells the command that you mean it, and silences its warnings about that line. The review still asks a person whether it's so.

## Doing it well

- **Sizing:** give the sizes that matter ranges, write a `check strength(PART)` for each and a `check weight(...)`, and then `need DESIGN SIZE`, one at a time. To try stock sizes together,
  loop over `--set` in a script of your own.
- **Guesses:** a check *holds*, *fails*, or *depends* on the guesses that it names, and then `need` says how good they must be. Report that, not a pass. Loads are usually the biggest guess, and a rule's minimum isn't the
  real load.
- **Supports and joints** hold no more than the real thing does. A pin with a little play can't resist bending, whatever its drawing says. Use `rests, grips` for feet on a floor: it says if
  they'd need more friction than a floor has. If they push sideways, add a case where one end only `rests`, since floors get slippery. `pinned` is for a foot that's bolted down.
- **Screws** count as stiff, with no play. Real ones give a little, so sideways loads on a row of them come out high. Screws into wood often decide a design that hangs on a wall: `--full` lists what each support must hold.
- **A link between two lugs on one pin** is what `joint NAME` is for. By hand, pin it to both, and add `slides` along the pin to one of them, or they pry each other
  apart with a force that isn't there. If the lugs are thin, use `turns 0.001 kN m/rad` instead, so that they don't take the link's twist.
- **A frame of welded tubes** is a `.weld` file. One part that holds them all can't become beams.
- **THINNEST** lists what works hardest, and what has weight to spare. With `--look`, a volume far from 100% means that the stand-in doesn't fit.
- **Compare it with a hand sum** at the worst joint (`gusset guide calc`). Loads that take some working out belong there too, and this file uses them by name.

A block, a lug or a hole's edge isn't judged here, and `fem` lists what it left out: `gusset guide stress`. Welds in detail, bought parts' ratings and fatigue are in `gusset guide fatigue`.

## From a script

Each command is a thin layer over `src/fem/stress.ts`. Use it for what the commands don't do:

```js
import { stress } from "./src/fem/stress.ts";
import { altered } from "./src/altered.ts";
for (const barrel_wall of ["0.125 in", "0.156 in"]) {
  const m = await stress(altered("designs/gear", { barrel_wall }));     // a copy with that size. The design is unchanged
  const checks = m.study().verdicts();                                  // over every guess
  console.log(barrel_wall, checks.map((c) => c.verdict), m.weight("barrel"));  // N
}
const r = (await stress("designs/gear")).with({ glued: "rigid" }).solve();  // one guess, set
r.moves("legs"); r.factor("barrel"); r.part("crown", "Side");           // mm, factor, and everything that acts on a part
```

## What it leaves out

- The strength of glue, tenons and screws, and stress at sharp corners. It says what a joint carries, not whether it holds.
- Friction between parts, gaps, the ends of slots, large movements, yielding, impact and vibration.
- A foot touches at the middle of its leg, not its edge, so a model tips a little sooner than the real thing.
- Thin plates that wrinkle, and thin webs or flanges that you draw yourself, as in a bracket folded from sheet. Struts that bow or twist (EN 1993-1-1, 5.3.2), deep beams that roll over, and the walls of square tube (EN 1993-1-5) are covered.
- Wood that crushes where something presses across its grain.
- Plates near a screw are rough: the stress there depends on the grid. Look at the wider pattern.
- For wood, splitting. Its shear and cross-grain figures are typical ones unless you give them.
