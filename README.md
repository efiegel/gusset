# gusset

**Mechanical engineering in plain text.** Take a design from its first sums to its shop drawings in one folder of small text files: hand calculations, 3D parts and assemblies, mechanisms, stress
analysis, reviews and drawings, all reading the same numbers. Built for engineers, and for agents that work at a command line.

| | | |
|---|---|---|
| ![A sawmill with a log on it](docs/sawmill.jpg) | ![A go-kart, with a figure where the driver sits](docs/kart.jpg) | ![A blanket chest, half open on its gas struts](docs/chest.jpg) |
| A bandsaw mill of 389 parts, by a team of agents | A go-kart, with a bent tube frame and steering that turns | A blanket chest, whose lid stays where you leave it |
| ![A woodworking bench with a leg vise](docs/workbench.jpg) | ![A jib crane](docs/crane.jpg) | ![A lunar lander's leg](docs/lander.jpg) |
| [A bench](examples/workbench) that stands still under a plane | [A half-ton jib crane](examples/crane), from standard sections | [A lander's leg](examples/lander-leg) that folds, and crushes as it lands |

Agents designed all of these with gusset, with a person steering, and gusset drew the pictures. The top three aren't kept here.

## One small part, start to finish

A bracket that hangs a pulley under a beam. This is most of [its file](examples/bracket/main.part), as it was at first. A size has its reason beside it, and its range if it may change:

```
part "Hoist pulley bracket"
units in
material "6061-T6"
size drop = 1.5 within 1.25..2 "Pin to beam: lets the pulley clear the base, and no more than that"
size ear = 1/4 within 3/16..3/8 "Each side of the pulley. With the slot, 1 in: the bar that it's cut from"
size thick = 5/16 within 1/4..1/2 "Bent from the bolts to the ears"

base = extrude(rect(apart + 1, 2 * ear + slot, corner: 1/8) on xy, -thick)
bore = hole(ears.front, at: [0, -drop], d: bolt_d + 0.0035)
soft = fillet(edges(ears.sides, base.bottom, concave), 1/8)
frame pulley = [0, 0, -drop] along y
```

**By hand first.** [A calc sheet](examples/bracket/sums.calc) takes its sizes from the part. The rope goes up, over the pulley and off to the side, so the pin carries nearly twice the load. What nobody
has measured is a guess, and both of its ends are tried:

```
let jerk = guess 1.5..2 "How much a pull by hand snatches it"
let down = rope * (1 + cos(lead))
body bracket "Cut free at the heads of its two bolts"
  force pull = [side, 0, -down] at pulley
  unknown near at seats[0] along x, z
  unknown far at seats[1] along z
check ear_safe.shears_out > 4 "It hangs over people's heads"
```

    $ gusset calc bracket
    CHECK ear_safe.shears_out > 4: HOLDS (25.09 to 33.46)

**Then its real shape.** The sums pass easily. The stress test takes the same loads from the sheet, and it doesn't: the stress peaks where the ears meet the base, which no sum had looked at.

    $ gusset stress bracket
    FAILS  strength() > 3: 2.20

![Stress in the bracket, and a close-up of the peak with its mesh](docs/bracket-stress.png)

**So how thick must the base be?**

    $ gusset need bracket shape.stress thick
    strength() > 3
      holds from 0.3994 in to 0.5 in. At 0.25 in: 1.64

It's 7/16 now. That one line changed, and the sums, the stress, the review and the drawing follow.

    $ gusset drawing bracket bracket.pdf

![The bracket's drawing](docs/bracket-drawing.png)

## Start

You need Node 22.18 or later. In this folder, once:

    npm install && npm link

Then, anywhere:

    gusset new shelf               a small design to change
    gusset review shelf            run everything on it: what fails, and what's still open
    gusset view shelf shelf.html   a page to look it over on
    gusset guide                   how to write the files
    gusset help                    every command

To have an agent use it, open a session in this folder, or in any folder once it's linked, and say: *run `gusset guide`, then design me a ...*

`examples/` has five designs to read: the [bracket](examples/bracket), the [crane](examples/crane), the [bench](examples/workbench), the [lander's leg](examples/lander-leg), and a
[gear reducer](examples/reducer) that began as a page of sums.

## What's in it

- **Parts, welded frames and assemblies** in one small language, with joints, linkages and springs.
- **Hand sums** with units that must agree and free bodies that must balance, and a small handbook of formulas, materials, bolts and bearings, each with its source.
- **The whole structure** as beams, plates and joints, with its bolts and welds judged where the design puts them. A few seconds.
- **The stress in one part's own shape,** on a mesh that gets finer where it matters, until the answer holds still. If it doesn't, it says so.
- **Fit:** what clashes, along a joint's whole travel too, and whether every bolt suits its hole.
- **What if:** `--set` tries another size or guess with any command, and `need` asks how big, or how good, it must be.
- **Review:** a brief says what the design has to do. One command checks everything, and lists what a person still has to answer.
- **For the shop:** drawings, cut lists, flat patterns, STEP, STL and DXF.

## Why it's like this

- **Text is the only source.** Solids, meshes and drawings are made from it and thrown away. So nothing goes stale, a change shows in a diff, and an agent can write it.
- **A number lives in one file,** with its reason, and the others read it from there. A figure that's typed twice is one that will disagree with itself.
- **Files, and not a program.** Someone who didn't write a file can still read it, line by line. For what the files can't say, a script can call the same functions that the commands do.
- **What nobody knows is a range.** Both ends are tried, and a check that hangs on a guess says so, where it might have just passed.
- **Its own solvers,** in a little Rust. They start at once, and they know the design's joints, bolts and guesses. [The structure's](src/fem/README.md) and [the solid part's](src/solid/README.md) each say how they work.
- **[OpenCascade](https://dev.opencascade.org) for the shapes.** Exact solids are too much to write again. It makes and measures them, and [Gmsh](https://gmsh.info) makes a solid part's first mesh from them.
- **It stays small.** A formula goes in the handbook, not in the code, and what only one design has needed stays in that design's folder. [What was left out, and what may come next](PLAN.md).

## How it was checked

- **Against books:** beams, plates, buckling, bolts, gears and stress raisers, in the 160 or so tests that `npm test` runs.
- **Against CalculiX:** 119 real parts, on the same mesh. The worst stresses differ by 0.2%. And since a rough mesh can fool both, [each part from two starting meshes](validation/README.md).
- **By use:** agents that had never seen it designed lifts, racks and chests with it. What tripped them was fixed, or is in [the plan](PLAN.md).

## Not for safety-critical use

gusset is for working out ideas, and for finding what's wrong with them early. Its results are estimates. They rest on loads, joints and materials that someone guessed or looked up, on
simplified models, and on code that may have mistakes. **Don't rely on it alone for anything that could hurt someone or cost a lot if it failed.** Have a
qualified engineer check it, and test the real thing. As the license says, it comes with no warranty of any kind.

**What it doesn't do:** large movements, yielding, impact, heat, or fatigue beyond beams, shafts and welds. Bolted joints are judged by the usual rules, and not solved with their preload and prying.
Stress in one part's own shape is for metal and plastic, not wood. And nothing here has been checked against a real part in a test rig.

## License

MIT, for the code here. `npm install` gets two packages with licenses of their own:

- OpenCascade, in [`occt-wasm`](https://www.npmjs.com/package/occt-wasm), under the LGPL 2.1 with an exception.
- Gmsh, in [`@loumalouomega/gmsh-wasm`](https://www.npmjs.com/package/@loumalouomega/gmsh-wasm), under the GPL. It runs as a program of its own, and it's optional:
  `npm install --omit=optional` leaves it out, and everything but `gusset stress` still works.
