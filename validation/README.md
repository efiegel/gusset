# The solid solver: how it works, and how it was checked

`gusset stress` says how high the stress peaks in a solid part. This is why we think it can be believed, and where it can't. Nearly all of it can be run again,
with the command beside it.

**It isn't for safety-critical use.** These checks say that the solver works out the problem it's given. They say nothing of whether the loads, the material or the way a part is held
are right, and that's where most wrong answers come from.

An answer can be wrong in three places, so each was checked by itself:

| | How | What came out |
|---|---|---|
| **The sums** | The same mesh, loads and supports go to CalculiX, a well known solver | 119 parts. At the worst node of all, the stresses differ by 0.19% of the peak |
| **The physics** | Shapes whose answers are in books | All seven within 5%, on a mesh that's fine enough |
| **The mesh** | Each of 121 real parts is solved from two different starting meshes, and a quarter of them from a third, twice as fine | 117 could be. 104 called themselves settled both times, and all of those agree within 5%, 98 within 2%. Against the fine start, 26 of 28 are within 3%, and the worst reads 6% low |

CalculiX can't check the third. On a mesh that's too rough, both are wrong together.

## How it works

Most of the time in a test like this goes into making meshes and solving each from scratch, round after round. So this makes one rough mesh, and then only ever changes it.

1. **Gmsh meshes the part once, roughly.** That mesh is solved directly.
2. **Tets are cut in two where the stress is high or might be,** each across its longest side, and new points go on the part's true surface (`grow.ts`).
3. **The next solve starts from the last answer.** What's still wrong is smoothed only where the mesh changed, level by level, down to the rough mesh, which was solved directly and is kept (`levels.ts`).
   Where thin walls hold that up, it solves the mesh as it is directly, and builds on from there.
4. **Before it calls a peak settled, it asks what the peak leans on** (`lean.ts`). A second solve, with a push at the peak alone, shows where else in the part a rough mesh could still change it, and those places get cut too.
5. **Where a cut can't follow the surface,** it asks Gmsh for a fresh mesh, finer there, up to five times.

### What's new, and what isn't

**The method isn't new.** Its pieces are well known, and some have been used together before:

| | Known from |
|---|---|
| Cutting tets across their longest side | Rivara, 1984 |
| Cut tets, estimated errors and multigrid, all in one solver | [Arnold and Mukherjee](https://www-users.cse.umn.edu/~arnold/papers/bistetima.pdf), late 1990s |
| Smoothing only where the mesh changed | Brandt, 1977. On cut meshes like these: [Chen and others](https://arxiv.org/abs/1006.3277), 2010 |
| Judging a mesh by how stress jumps between tets | Zienkiewicz and Zhu, 1987 |
| Weighing that by what the answer leans on | Becker and Rannacher, 2001 |
| That, with new points put on the CAD surface | [Larson](https://www.sintef.no/globalassets/project/evitameeting/2004/geilosubmodeling.pdf), in a talk in 2004, who warned of false stress peaks without it |

**What's ours is how it's put together, and what it does when something goes wrong,** so that one command gives a peak stress with nothing to set:

- It keeps track of every place that could still be the peak, not only the one that is.
- A point that can't reach the true surface makes the answer unsure, and leads to a fresh mesh there.
- If the quick solve drags, it solves directly and builds on from there.
- It would rather say "not settled" than guess.

We looked for others that do all of this together and didn't find one, but it was a short look. Commercial solvers mostly don't say how they work.

The quick ones of these run in `npm test` as well, in `tests/elements.test.ts` and `tests/solid.test.ts`: that a part moved without being bent has no stress, that an even pull gives an even one, NAFEMS's plate, Peterson's
charts, and CalculiX's answers on one mesh, kept as numbers so that nobody needs the program.

## Classic cases

`node validation/known.ts`

| Case | Known, MPa | gusset | off by | CalculiX, same mesh | tets | time | settled | Known from |
| - | - | - | - | - | - | - | - | - |
| Bar, bent evenly | 33.33 | 33.33 | 0.0% | 33.33 | 5,337 | 1.0 s | yes | 6 M / (b h²) |
| Round shaft, twisted | 110.27 | 111.51 | 1.1% | 111.51 | 24,590 | 3.3 s | yes | √3 × 16 T / (π d³) |
| Plate with a hole, pulled | 31.34 | 32.13 | 2.5% | 32.13 | 2,824 | 1.0 s | yes | Peterson: 2.507 × 12.5 |
| Stepped bar, 5 mm fillet, pulled | 20.76 | 21.05 | 1.4% | 21.05 | 4,103 | 1.6 s | yes | Peterson: 2.076 × 10 |
| Stepped bar, 1 mm fillet, pulled | 34.63 | 36.12 | 4.3% | 36.12 | 3,661 | 1.1 s | yes | Peterson: 3.463 × 10 |
| Stepped shaft, 5 mm fillet, pulled | 17.50 | 18.07 | 3.3% | 18.07 | 5,015 | 2.9 s | yes | Peterson: 1.750 × 10 |

| NAFEMS LE10, thick plate | target, MPa | gusset, σy at D | off by | CalculiX, same mesh | tets | time |
| - | - | - | - | - | - | - |
|  | -5.38 | -5.22 | -2.9% | -5.22 | 288 | 0.0 s |
|  | -5.38 | -5.17 | -4.0% | -5.17 | 1,440 | 0.2 s |
|  | -5.38 | -5.24 | -2.6% | -5.24 | 5,760 | 1.3 s |
|  | -5.38 | -5.29 | -1.7% | -5.29 | 14,784 | 6.5 s |

Peterson's formulas are fits to charts, for thin plates, and are good to a few percent themselves. Midway through a thick plate, the stress at a hole or a fillet is a little higher than in a thin one:
started five times as fine, the 1 mm fillet comes out at 36.7.
LE10 is a standard test from NAFEMS, on a regular mesh, so it checks the elements and not the refining.

## The same mesh, side by side

Left, colored by gusset's stress. Right, by CalculiX's. Each shows the whole part and a close-up of the peak. `node validation/pictures.ts`

| gusset | CalculiX |
|---|---|
| ![A plate with a hole, by gusset](pictures/hole.png) | ![The same, by CalculiX](pictures/hole-calculix.png) |
| ![A stepped bar with a 5 mm fillet, by gusset](pictures/fillet.png) | ![The same, by CalculiX](pictures/fillet-calculix.png) |
| ![The same bar with a sharp corner, by gusset](pictures/corner.png) | ![The same, by CalculiX](pictures/corner-calculix.png) |

The last has a sharp corner, where the stress has no true answer: it only grows with a finer mesh. So the peak is read a little way out from it. See `gusset guide stress`.

## Real parts

`node validation/parts.ts out.csv`. The last run is in [parts.csv](parts.csv).

The parts come from designs made with gusset: a landing gear, a gantry, a car's suspension, benches. Each gets a slanted push on one flat face and the same back on another, far from it. The loads mean
nothing. They're there to stress the part. Then it's solved twice, once from a starting mesh with tets 1.5 times as large, and the two peaks are compared.

| | |
|---|---|
| Solids in `tests/parts` | 121. Three more files there aren't: one has only frames, and two use a word that gusset dropped |
| Solved from both starts | 117 |
| Settled both times | 104. Apart by 2% or less: 98. The worst pair: 4.6% (`wall-bench--angle_low`) |
| Settled once, or not at all | 13. Eight of the pairs are within 7% anyway. The others are a spring, a mitered tube that comes to a knife edge, a long thin angle, a big beam, and a welded frame where two surfaces only touch |
| Solved from one start | 2, `suspension-corner--chassis` and `workbench--top` |
| Couldn't be meshed at all | 2, `lander-leg--body` and its double. It says so |
| Time | 3.0 s for the one in the middle, 18 s or less for 9 in 10, on two slow cores with another run beside it. The spring took 164 s, of a limit of 150: one step can run past it |

**Two starts can agree and both be wrong.** Early on, round rods did: both read 8 to 12% high, because the first mesh had them nearly triangular. A third start, much finer, gave that away. So a quarter of the parts were tried from a
start with tets half as large as well (`node validation/parts.ts out.csv "" 0.5` does it for all), and 28 settled. 26 came out within 3% of it. The other two read 5% and 6% low (`workbench--leaf_rail` and `wall-bench--angle_top`).

**What "could be" is worth.** An answer that isn't settled comes with the most that it could be. That's an estimate, not a promise. On `gantry--brace`, one start said 871 and at most 872 MPa, and the other found 994.

## Speed

One solve on a mesh that's already made, with one processor core. `node validation/speed.ts`

| Part | tets | first load | each load after | CalculiX |
|---|---|---|---|---|
| bracket_solid--tip | 2,877 | 0.4 s | 0.0 s | 1.0 s |
| suspension-corner--upright | 10,571 | 2.1 s | 0.1 s | 4.4 s |
| nose-gear--crown | 16,923 | 4.5 s | 0.1 s | 9.0 s |
| nose-gear--crown | 30,399 | 12.8 s | 0.2 s | 25.3 s |
| fold-down-bench--brace | 4,808 | 0.6 s | 0.0 s | 1.4 s |

CalculiX was a plain build with its SPOOLES solver, and its time has its files in it. Faster builds of it exist, and commercial solvers that we can't try. More load cases on the same part are nearly free.

**A whole test,** next to gusset's own first solid solver, which made a new mesh and solved it from scratch every round. 23 parts, one at a time, on the same machine.
This one can't be run again, since the old solver is gone:

| | before | now |
|---|---|---|
| Typical (the median) | 6.0 s | 1.6 s |
| All of them | 319 s | 137 s |

Part by part, that's usually about 3 times as fast, 10 times at best (`wall-bench--arm`, 32.6 s to 3.3 s), and no faster at worst (`fold-down-bench-welds--bracket`, with long thin fillets that need a fresh mesh again and again).
Starting Gmsh and making the first mesh take about 0.7 s of even the smallest test.

## What this found

Every one of these was wrong at some time, looked right, and was caught by one of the checks above:

- **It said "settled" when it wasn't.** One part read 31 MPa from one start and 40 from the other. The true peak was beside a sharp corner, where the mesh was too rough to show it. Now
  such a corner is a risk until the mesh there is finer than the distance that it's read at.
- **An answer that nobody looks at more closely holds still too.** So the mesh around the peak must really have got finer before a still answer counts.
- **Round edges with too few tets have small false kinks,** which read up to 6% high in random places.
- **A push that ends where the surface goes on smoothly** makes a stress that never stops growing, slowly, right at that line. One arm crept from 101 to 262 MPa and called itself settled. The rim of a push is treated like the rim of a
  support now, and read a little way out: 115.
- **A mesh can be fine at the peak and wrong for lack of tets elsewhere.** A thin mitered tube settled at 422 MPa from one start and 250 from the other, and the truth is somewhere between 870 and 1,000. That's why it asks what the peak leans on.
- **New points that couldn't go on the true surface left dents,** and the dents read high. Now the answer isn't settled while there's a dent near the peak.
- **A tet with two sides on one round surface has no volume along the edge between them.** CalculiX refused such meshes, where ours had quietly gone on. They're split at the start now.
- **Gmsh now and then makes a tet of no volume,** next to a crack. Such a mesh is thrown away and made again.
- **One part hung forever.** Gmsh had left a point on no tet, and a loop looked for its neighbors. Such points are dropped now, faces are checked against their true areas, and meshing counts toward the
  time limit.
- **A push on a tube's coped end went into its sharp tip,** because it was taken for a hole. A picture showed it.
- **A link's pin between two ears pushed on the side of one,** because the ears were a hair too far away for `isolate` to look. It made a good part look bad: 0.68 instead of 1.21. It looks farther now, and
  says so whenever it only took the nearest spot. **Read each load's face before you believe the answer.**
- **A part that nothing holds was sometimes pinned in a way that still let it spin.** There's a test for that now.

How far off a rough mesh can be wasn't guessed either. On 11 of the parts, with the first solver, we compared a rough mesh with one 8 times as fine. Of 3,714 places that read at least 0.7 of the peak, about 99 in 100 were no more than a
fifth of the peak too low, plus 0.3 of how far neighboring tets disagree. That's the rule in `src/solid/peak.ts` for where to look next.

## What isn't checked

- Parts held by a support, beyond the bar above. The rim of a support is a sharp corner of its own.
- Several loads at once on real parts. They're solved one by one on the same mesh, as the sums allow.
- Anything against a real part in a test rig. No solver here has been.
- Springs, and other shapes with no formula for their surface, are slow: Gmsh has to place each new point.
- Meshes come from Gmsh, whose own mistakes we only catch if they leave a tet flat or a face out of place.
