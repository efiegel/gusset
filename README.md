# gusset

A command-line toolkit for mechanical engineering. Gusset builds and maintains designs as a folder of text files. Designs are built as a folder of text files; from them, gusset renders 3D models, hand A design is represented as a folder of text files, and gusset builds the 3D model, runs the hand calculations and the stress analysis, checks it all
against the requirements, and makes the drawings. It's written for engineers, and for AI agents that work at a command line.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/kart/design-dark.jpg"><img width="32%" src="docs/kart/design-light.jpg" alt="A red go-kart: tube frame, engine, seat and steering"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/kart/frame-dark.jpg"><img width="32%" src="docs/kart/frame-light.jpg" alt="The kart's bare frame, bent under load, yellow where it works hardest"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/kart/spindle-dark.jpg"><img width="32%" src="docs/kart/spindle-light.jpg" alt="The front spindle, red where the stress peaks beside its shoulder"></picture>
</p>

This is one design, a go-kart of 71 parts, in one folder of text files. In the middle, its frame lands off a curb. On the right is one of its front spindles, with loads that come from the frame's analysis. An AI agent made it with gusset, with a person directing, and its files
are in [`examples/kart`](examples/kart).

## Why it's built this way

- **Each number is written once.** One small language covers the shapes, the hand calculations, the structural model and the requirements, and they all use each other's numbers. Change a size, and one command checks everything again.
- **It can answer "it depends",** because early on you don't know every number. One that you don't know goes in as a range. Each check then holds, fails, or depends on that guess, and names it: `DEPENDS ON jerk`.
- **The structural model is measured from the real parts,** so that it can't drift away from them. You say which parts act as beams or plates, and gusset takes their sections and lengths from the 3D geometry. The forces it finds
  at the joints can go straight into the solid FEA of one part.

## Comparing to text-to-cad
Gusset is purposefully built as a toolkit that agents can iterate on[text-to-cad](https://github.com/earthtojake/text-to-cad)

> I work on motorcycles in my garage, and my knees are done with the floor. I want a lift table: I roll a bike on, raise it, and work on it standing up. [...] I raise it with a screw that I turn with my cordless drill. [...]
> It's steel, and I make it at home.

| With gusset | With text-to-cad |
|---|---|
| ![A blue platform held between four posts, with a screw at each](docs/studies/lift-gusset.jpg) | ![A platform on swinging arms, held up by two red props](docs/studies/lift-text-to-cad.jpg) |
| **88 out of 100.** 62 minutes, $20 | **79 out of 100.** 107 minutes, $28 |

The same model designed both (Opus 5.6, high). A new agent took over at each stage with nothing but the files, and a judge scored them without knowing which was which. They came out as different machines, and most of the gap in the scores is one weak beam in the swinging arms.

gusset is made for that kind of job: real engineering work is iterative and collaborative, not one-shot. [The study](docs/studies/README.md) and another earlier comparison are written up, with their caveats and what gusset got wrong.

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

## Features

- **3D modeling:** parts, weldments and assemblies, with joints, linkages and springs that move. Clash and bolt fit checks, over the whole travel of a joint.
- **Hand calculations:** calculations with units, free bodies that must balance, and a handbook of formulas, materials, bolts and bearings with their sources.
- **Structural analysis:** the whole design as beams, plates and joints, with contact, buckling, natural frequencies, fatigue, bolts and welds.
- **Solid FEA:** the stress in a single part, on a mesh that's refined until the peak settles. If it doesn't, it says so.
- **Its own solvers,** in Rust, for both: nothing else to install, quick enough to run after each change, and [checked against CalculiX and textbook answers](#validation).
- **What-if:** rerun anything with another size, or ask what size is needed to pass.
- **What changed:** compare a design with an earlier copy: which limits got looser, what now fails, and which hand checks didn't move but maybe should have.
- **Design review:** every check against the requirements in one report, with what was assumed and what's still open. A size, a guess, a check or a decision can carry the reason for it.
- **Output:** reports whose figures are worked out from the design, PDF drawings, cut lists, bills of materials, pictures, STEP, STL and DXF.

![The crane on its review page: colored by how much of its strength a load uses, with the checks beside it](docs/view.jpg)

`gusset view` puts a whole design on one page, as a single HTML file that opens in any browser. You can turn it, cut through it, move its joints and see it bend under each load. The review is beside it, and a click on a check shows
the part and the load that it's about. You can also leave notes on parts, and copy them back to the agent. It has a light and a dark theme.

## Example

[`examples/bracket`](examples/bracket) is an aluminum bracket that hangs a pulley from a beam. Run these commands from the repository's folder.

**1. Model the part.** Dimensions have names, and can have an allowed range and a reason. This is some of [`main.part`](examples/bracket/main.part):

```
size drop = 1.5 within 1.25..2 "Pin to beam: lets the pulley clear the base, and no more than that"
size thick = 7/16 within 1/4..1/2 "Bent from the bolts to the ears. At 5/16 the corners there held only 2.2 times the load"

base = extrude(rect(apart + 1, 2 * ear + slot, corner: 1/8) on xy, -thick)
bore = hole(ears.front, at: [0, -drop], d: bolt_d + 0.0035)
```

**2. Check it by hand.** How hard someone jerks the rope isn't known, so [`sums.calc`](examples/bracket/sums.calc) has it as a range, and every result is worked out at both ends:

```
let load = 100 lb "A kayak and its straps"
let jerk = guess 1.5..2 "How much a pull by hand snatches it"
check ear_safe.shears_out > 4 "It hangs over people's heads"
```

**3. Run the FEA.** At first the base was 5/16 in thick. That passed every hand calculation, but not the stress analysis:

```console
$ gusset stress examples/bracket --set thick=5/16
FAILS  strength() > 3: 2.20, in "Pulled hardest, off to the side, sums.jerk 2"
```

![Stress in the bracket, and a close-up of the peak with its mesh](docs/bracket-stress.png)

**4. Find a thickness that works.** `need` tries the range that the dimension allows. It takes a few minutes.

```console
$ gusset need examples/bracket shape.stress thick
strength() > 3
  holds from 0.3994 in to 0.5 in. At 0.25 in: 1.64
```

So `thick` became 7/16. The calculations, the analysis and the drawing all read it from the same line, so nothing else had to change. `gusset review` then runs every check on it, and `gusset drawing` draws it:

![The bracket's drawing](docs/bracket-drawing.png)

There's more to read in [`examples/`](examples): the [go-kart](examples/kart), a [jib crane](examples/crane), a [workbench](examples/workbench), a [gear reducer](examples/reducer), and a [lunar lander leg](examples/lander-leg), made from NASA's
requirements to see [how close it would come to the real one](examples/lander-leg/README.md).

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
- **Scripts can use it too:** most commands can write what they found with `--json out.json`. The commands, the files and the JSON are what's kept steady. The code in `src/` can change in any version, and
  [AGENTS.md](AGENTS.md) is a map of it.

## Validation

- **Textbook cases:** `npm test` checks beams, plates, buckling, bolts, gears, stress concentrations and a NAFEMS benchmark against known answers. It takes a few minutes.
- **Solid FEA against CalculiX:** 119 parts were solved by both on the same mesh. The stresses differ by at most 0.2% of the peak.
- **Mesh convergence:** 117 parts were each solved from two starting meshes. 104 reported a settled answer both times, and all of those agree within 5%.
- **Structural analysis against solid FEA:** most members agree within 5%, and the worst within 11%.

The solid FEA results, and the parts that it couldn't solve, are in [validation/](validation/README.md). Nothing has been compared with a physical test yet.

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
