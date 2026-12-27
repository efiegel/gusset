# The structural model

This turns a `.fem` file and the real parts into beams, plates and joints, solves them, and judges the checks. `gusset guide fem` says how to write the file. This says how it works.

## Why beams and plates

They answer in seconds what a mesh of the whole thing would take hours over: how a load passes from part to part. They miss what happens at a hole or a fillet, which is what [`src/solid`](../solid/README.md) is for, and it
takes its loads from here. A beam's line and sections, and a plate's middle and thickness, are measured on the real part (`measure.js`), so nobody types a section in and the two can't drift apart.

## From text to answer

| | |
|---|---|
| `read.ts` | the file's lines, with their sums worked out |
| `places.js`, `joints.js`, `loads.js`, `pieces.js` | where things meet, how each joint holds, what pushes and what's held, and the beams and plates between those places. `model.js` runs them in order |
| `solve.js` | hands it to [`solver.wasm`](../../solver/README.md): beams that also shear, four-sided plates, and joints with a stiffness each way |
| `contact.js` | solves again until nothing that only rests is being pulled |
| `buckling.js`, `modes.js` | what bows out sideways or rolls over first, and what it swings at |
| `results.js`, `hold.js`, `fatigue.js` | stresses, bolts, welds, and wear over time |
| `stress.js` | all of it as one object. The commands are a thin layer over this, and so is any script |
| `report.ts`, `answers.ts` | what's printed, and what's kept for the sheets |

`solid.ts` and `handed.ts` go with `src/solid`: they read a `.stress` file, and hand a part's loads over.

## The choices in it

- **A joint is as stiff as someone says, and that's usually a guess.** So a guess is solved at both ends. With more than three of them, it's all low, all high, and each one alone against the rest, which could miss a worst case in between.
- **Only `bears` and `rests` let go.** Everything else pulls as well as pushes, and the report says where that matters.
- **Bolts are judged by the usual rules** (AISC, NDS for wood). They're stiff here, with no slip and no tightening. A row of them shares a load less evenly than it would in life.
- **A weld is a line along the edges that really touch** (`seam.js`), judged at its throat.
- **Buckling starts from what's perfectly straight,** and then takes off what real struts lose, by the European steel code's curves.
- **It's linear.** Movements are small, and metal springs back.

## Adding a way to join two parts

Start from `bears`, and follow it: its word in `src/language/parse.ts` and `read.ts`, how it holds in `joints.js`, whether it lets go in `contact.js`, and how it's told in `results.js` and `report.ts`. `numbers()` in `model.js` copies a joint's
fields one by one, so a new one that isn't there vanishes without a word. A joint that has let go loses all of its stiffness, and a part that's left hanging by nothing else is reported as tipping over.

## Where a quick model goes wrong

`tests/limits.test.ts` holds the cases where this once gave a clean answer that was wrong: a web in shear, a hole in a strap, a channel that twists, a thin angle. If you find another, add it there first. `tests/members.test.ts` sets
beams beside the solid solver. Most agree within 5%, and an I-beam within 11%.
