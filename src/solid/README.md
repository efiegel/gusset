# The solid solver

This finds how high the stress peaks in one part, under each of its loads. A shape and its loads go in, and a peak, where it is and whether it settled come out. It knows nothing of designs, text files or
commands, so it could be a package of its own. `look()` in `look.ts` is its front door. The heavy sums are in Rust, in [`solver/solid.rs`](../../solver/README.md).

## Why it's our own

Anyone who tests a part this way spends most of the time making a mesh, solving it, looking, and making a finer one. So the loop is what this is built around, and not one solve. A general solver would start
from scratch every round, and leave the judging of whether the peak has settled to someone who may not know to ask.

## How it works

Most of the time in a test like this goes into making meshes and solving each from scratch, round after round. So this makes one rough mesh, and then only ever changes it.

1. **Gmsh meshes the part once, roughly.** That mesh is solved directly.
2. **Tets are cut in two where the stress is high or might be,** each across its longest side, and new points go on the part's true surface (`grow.ts`).
3. **The next solve starts from the last answer.** What's still wrong is smoothed only where the mesh changed, level by level, down to the rough mesh, which was solved directly and is kept (`levels.ts`).
   Where thin walls hold that up, it solves the mesh as it is directly, and builds on from there.
4. **Before it calls a peak settled, it asks what the peak leans on** (`lean.ts`). A second solve, with a push at the peak alone, shows where else in the part a rough mesh could still change it, and those places get cut too.
5. **Where a cut can't follow the surface,** it asks Gmsh for a fresh mesh, finer there, up to five times.

## What's new, and what isn't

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

## What it takes for granted

The material springs back, and is the same in every direction. Movements are small. It uses ten-node tets with curved sides, and a node's stress is the average of what the tets round it say, each measured at its four best places. If nothing
holds a part, its loads have to balance, and it's pinned just enough not to drift. That's the best way to use it, since a support is stiffer than anything real.

A sharp inner corner has no true stress, so the peak is read a little way from it: 0.4 of the thickness. That's a rule of thumb from weld codes, and the corner is always named beside the answer.

**If you change anything here,** run `node validation/known.ts`, and `node validation/parts.ts` too if it's about the mesh. [How it was checked](../../validation/README.md) lists the mistakes that those have caught.
All of them had looked right.
