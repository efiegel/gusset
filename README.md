# gusset

A command-line toolkit for mechanical engineering. A design is represented as a folder of text files, and gusset builds the 3D model, runs the hand calculations and the stress analysis, checks it all
against the requirements, and makes the drawings. It's written for engineers, and for AI agents that work at a command line.

| | | |
|---|---|---|
| ![A bandsaw mill with a log on it](docs/sawmill.jpg) | ![A go-kart, with a figure where the driver sits](docs/kart.jpg) | ![A blanket chest, half open on its gas struts](docs/chest.jpg) |
| Bandsaw mill, 389 parts | Go-kart with a bent tube frame and working steering | Blanket chest with a lid on gas struts |
| ![A woodworking bench with a leg vise](docs/workbench.jpg) | ![A jib crane](docs/crane.jpg) | ![One leg of a lunar lander](docs/lander.jpg) |
| [Workbench](examples/workbench) with a leg vise | [Half-ton jib crane](examples/crane) | [Lunar lander leg](examples/lander-leg), after Apollo's |

AI agents designed all six with gusset, with a person directing them. The lander leg isn't an original design: it was made from NASA's requirements for the Apollo lunar module, to see
[how close it would come to the real one](examples/lander-leg/README.md). The bottom three are in `examples/`. The top three aren't in this repository.

## What's different

- **One small language covers the whole design.** Shapes, hand calculations, the structural model and the requirements are all written in it, and can use each other's numbers. No scripts are needed to tie a CAD library to a
  solver.
- **It can answer "it depends".** A number that you don't know goes in as a range. Each check then holds, fails, or depends on that guess, and names it: `DEPENDS ON jerk`. `gusset need` works out how good the guess has to be.
- **The structural model is measured from the real parts.** You say which parts act as beams or plates, and gusset takes their sections and lengths from the 3D geometry. The forces it finds at the joints can go straight into the
  solid FEA of one part.
- **It has its own solvers,** for whole structures and for solid parts. They're written in Rust, come with gusset, and are [checked against CalculiX and textbook answers](#validation).
- **Reasons stay beside the numbers.** A size, a guess, a check or a decision can carry a note on why, and the design review shows what was assumed and what's still open.

## Features

- **3D modeling:** parts, weldments and assemblies, with joints, linkages and springs that move. Clash and bolt fit checks, over the whole travel of a joint.
- **Hand calculations:** calculations with units, free bodies that must balance, and a handbook of formulas, materials, bolts and bearings with their sources.
- **Structural analysis:** the whole design as beams, plates and joints, with contact, buckling, natural frequencies, fatigue, bolts and welds.
- **Solid FEA:** the stress in a single part, on a mesh that's refined until the peak settles. If it doesn't, it says so.
- **What-if:** rerun anything with another size, or ask what size is needed to pass.
- **What changed:** compare a design with an earlier copy: what now fails, what moved, and which hand checks didn't move but maybe should have.
- **Design review:** every check against the requirements in one report, with what was assumed and what's still open.
- **Output:** reports whose figures are worked out from the design, PDF drawings, cut lists, bills of materials, renders, an interactive 3D page, STEP, STL and DXF.

## Install

You need [Node.js](https://nodejs.org) 22.18 or later. Clone this repository, and in its folder run:

```sh
npm install
npm link      # puts the gusset command on your path
```

There's nothing to compile.

## Quick start

```sh
gusset new shelf               # make a small design to start from
gusset review shelf            # run every check on it
gusset view shelf shelf.html   # make a 3D page of it, to open in a browser
gusset drawing shelf shelf.pdf # make its drawings
```

Change the files in `shelf/` and run them again. `gusset guide` explains how to write each kind of file, and `gusset help` lists every command.

**To use it with an AI agent,** start a session in this folder, or anywhere once it's linked, and say: *"Run `gusset guide`, then design me a ..."*

**For colors in VS Code,** build the small extension in [`editor/vscode`](editor/vscode) and install it:

```sh
cd editor/vscode
npx @vscode/vsce package --allow-missing-repository --skip-license
code --install-extension gusset-1.0.0.vsix
```

## Example

[`examples/bracket`](examples/bracket) is an aluminum bracket that hangs a pulley from a beam. Run these commands from the repository's folder.

**1. Model the part.** Dimensions have names, and can have an allowed range and a reason. This is some of [`main.part`](examples/bracket/main.part):

```
size drop = 1.5 within 1.25..2 "Pin to beam: lets the pulley clear the base, and no more than that"
size thick = 7/16 within 1/4..1/2 "Bent from the bolts to the ears. At 5/16 the corners there held only 2.2 times the load"

base = extrude(rect(apart + 1, 2 * ear + slot, corner: 1/8) on xy, -thick)
bore = hole(ears.front, at: [0, -drop], d: bolt_d + 0.0035)
```

**2. Check it by hand.** [`sums.calc`](examples/bracket/sums.calc) works out the load on the pin, the ears and the bolts. How hard someone jerks the rope isn't known, so it's a range, and every result is worked out
at both ends of it:

```
let load = 100 lb "A kayak and its straps"
let jerk = guess 1.5..2 "How much a pull by hand snatches it"
check ear_safe.shears_out > 4 "It hangs over people's heads"
```

```console
$ gusset calc examples/bracket
  CHECK ear_safe.shears_out > 4: HOLDS (25.09 to 33.46)   "It hangs over people's heads"
  ...
```

**3. Run the FEA.** The base was 5/16 in thick at first. That passed every hand calculation, but not the stress analysis, which finds a peak in the corner between the ears and the base:

```console
$ gusset stress examples/bracket --set thick=5/16
FAILS  strength() > 3: 2.20, in "Pulled hardest, off to the side, sums.jerk 2"
```

![Stress in the bracket, and a close-up of the peak with its mesh](docs/bracket-stress.png)

**4. Find a thickness that works.** `need` tries the range that the dimension allows. This takes a few minutes.

```console
$ gusset need examples/bracket shape.stress thick
strength() > 3
  holds from 0.3994 in to 0.5 in. At 0.25 in: 1.64
```

So `thick` became 7/16. The calculations, the analysis and the drawing all read it from the same line, so nothing else had to change.

**5. Review it, and make the drawing.**

```console
$ gusset review examples/bracket
Hoist pulley bracket: 1 part, 0.24 lb, 2026-12-26, design b89706e
Nothing fails. 2 questions still open.
  ...
$ gusset drawing examples/bracket bracket.pdf
```

![The bracket's drawing](docs/bracket-drawing.png)

There are four more designs to read in [`examples/`](examples): the [crane](examples/crane), the [workbench](examples/workbench), the [lander leg](examples/lander-leg), and a [gear reducer](examples/reducer).

## How it works

A design is a folder with one file for each part, assembly, calculation or analysis:

| File | What's in it |
|---|---|
| `.part` `.weld` `.asm` | a part, a weldment, an assembly |
| `.brief` | the requirements, open questions, and decisions made |
| `.calc` | hand calculations |
| `.fem` | the structural model: supports, loads, and how parts are joined |
| `.stress` | the loads on one part, for solid FEA |
| `.handbook` | what you add to the built-in handbook: materials, bought parts and formulas |

- **Each number is written once.** The other files refer to it, so a change carries through to every result.
- **Everything else is generated from these files,** so you can keep a design in git and see what changed in a diff. When you release a drawing, add a `revision` line to the part's file. The sheet shows it,
  along with a short code for the exact version of the design that it was made from.
- **[OpenCascade](https://dev.opencascade.org) builds the geometry,** and [Gmsh](https://gmsh.info) makes the first mesh for solid FEA.
- **The solvers are gusset's own,** in Rust and compiled to WebAssembly. Their readmes explain how they work: [structural analysis](src/fem/README.md), [solid FEA](src/solid/README.md), and [the Rust code](solver/README.md).
- **Scripts can use it too.** The commands are thin, and a TypeScript script can import the same functions. [AGENTS.md](AGENTS.md) is a map of the code.

## Validation

- **Textbook cases:** `npm test` checks beams, plates, buckling, bolts, gears, stress concentrations and a NAFEMS benchmark against known answers. It takes a few minutes.
- **Solid FEA against CalculiX:** 119 parts were solved by both on the same mesh. The stresses differ by at most 0.2% of the peak.
- **Mesh convergence:** 117 parts were each solved from two starting meshes. 104 reported a settled answer both times, and all of those agree within 5%.
- **Structural analysis against solid FEA:** most members agree within 5%, and the worst within 11%.

The solid FEA results, and the parts that it couldn't solve, are in [validation/](validation/README.md). Nothing has been compared with a physical test yet.

## How it compares

[text-to-cad](https://github.com/earthtojake/text-to-cad) also has AI agents design parts, in Python with build123d. We gave the same job to the same model with each: a folding cargo carrier for a hitch,
with drawings and a strength report. A third agent scored both without being told which was which.

| | text-to-cad | gusset |
|---|---|---|
| Score, out of 100 | 95 | 91 |
| Cost | $5.76 | $11.59 |
| Time | 22 min | 38 min |

Both designs held under loads that neither agent had seen. With one run of each, the scores are too close to call, but text-to-cad was cheaper and quicker. Models
already know Python, and they have to learn gusset's language as they go. What gusset gives in return is a design that a person can read and check.

## Limitations

**gusset isn't for safety-critical use.** Its results are estimates. They rest on loads, joints and materials that someone assumed, on simplified models, and on code that may have mistakes. Don't rely on it alone
for anything that could hurt someone or cost a lot if it failed. Have a qualified engineer check the design, and test the real thing.

- The analysis is linear: no large movement, yielding, impact or heat.
- Fatigue covers beams, shafts and welds.
- Bolted joints are checked by code rules (AISC, and NDS for wood). Preload, prying and slip aren't solved.
- Solid FEA is for metal and plastic. Wood can only go in the structural model.
- Drawings show tolerances where you write them. There's no GD&T and no tolerance stack-up.
- `review` can only check what's written down. It won't notice a load case that nobody thought of.
- STEP files can be exported but not imported, so bought parts are modeled by hand.

[PLAN.md](PLAN.md) has what may come next.

## License

MIT. `npm install` also fetches two packages with licenses of their own:

- OpenCascade, as [`occt-wasm`](https://www.npmjs.com/package/occt-wasm): LGPL 2.1 with an exception.
- Gmsh, as [`@loumalouomega/gmsh-wasm`](https://www.npmjs.com/package/@loumalouomega/gmsh-wasm): GPL. It runs as a separate program and is optional. `npm install --omit=optional` leaves it out, and
  everything but `gusset stress` still works.
