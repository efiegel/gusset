# gusset

Gusset is a command-line toolkit for mechanical design that you can hand to an AI agent. Its plain-text language is based on Partdown, the format Anthropic's Claude 3D Builds uses for parts and assemblies. Gusset adds new file types for hand calcs and weldments, and includes its own finite element solvers.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/efiegel/gusset/main/docs/kart/design-dark.jpg"><img width="32%" src="https://raw.githubusercontent.com/efiegel/gusset/main/docs/kart/design-light.jpg" alt="A red go-kart: tube frame, engine, seat and steering"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/efiegel/gusset/main/docs/kart/frame-dark.jpg"><img width="32%" src="https://raw.githubusercontent.com/efiegel/gusset/main/docs/kart/frame-light.jpg" alt="The kart's bare frame, bent under load, yellow where it works hardest"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/efiegel/gusset/main/docs/kart/spindle-dark.jpg"><img width="32%" src="https://raw.githubusercontent.com/efiegel/gusset/main/docs/kart/spindle-light.jpg" alt="The front spindle, red where the stress peaks beside its shoulder"></picture>
</p>

An AI agent built this 71-part kart with a person directing the design. The three views come from the same folder of text files. In the middle, the frame deflects under a curb-landing load case. On the right, a front spindle's solid stress analysis uses loads taken from the kart's structural model. [Browse the kart files.](examples/kart)

Sizes, guesses and checks are all written in the same language, each with its reason:

```
size od = 32 within 28..34 "Main tubes. 30 wasn't enough for a 4 g landing"
let bump = guess 2..4 "Landing off a curb, as a multiple of rest. Nobody measured it"
check gap(driver, engine) > 25 mm "It gets hot"
```

A gusset braces a joint. This one strengthens an agent's design, from the first layout to the last fit check.

## Install

You need [Node.js](https://nodejs.org) 22.18 or later.

```sh
npm install -g gusset
```

To work on Gusset itself, clone this repository and run `npm install && npm link` in its folder. The command then runs the TypeScript there as it is, with nothing to compile.

## Quick start

```sh
gusset new shelf                # start with a small bracket assembly
gusset review shelf             # run the checks and see what's still open
gusset view shelf shelf.html    # open this 3D review page in a browser
gusset drawing shelf shelf.pdf  # generate the drawings
```

Try changing `reach` in `shelf/main.asm` and rerunning the review. `gusset guide` explains how to write each design file, and `gusset help` lists the commands.

**Working with an agent?** Start a session where `gusset` is on the path and give it a brief. *“Run `gusset guide`, then design me a …”* is enough to get started. To pick up an existing design, point the agent at its folder and ask it to run `gusset review`.

## Example

[`examples/bracket`](examples/bracket) is an aluminum bracket that hangs a pulley from a beam. The examples aren't in the npm package, so clone this repository and run these commands from its folder.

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

**4. Find a thickness that works.** `need` tries the range that the dimension allows. It solves the part again at each size, so give it a minute.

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

Gusset's design language uses the same named dimensions, faces and reference frames across geometry, calculations and analysis. A hole can locate a pin in the assembly, and the structural model can apply a load at that same pin. A calculation can read a dimension from a part file, and a drawing is generated from the resulting solid.

| File | What's in it |
|---|---|
| `.part` | The shape, dimensions and material of a single part |
| `.weld` | The pieces of a weldment and how they're joined |
| `.asm` | How parts and subassemblies fit together and move |
| `.brief` | Requirements, open questions and design decisions |
| `.calc` | Hand calculations with units, free bodies and checks |
| `.fem` | Structural idealizations, connections, supports and load cases |
| `.stress` | A solid stress analysis with its own loads or loads from a `.fem` file |
| `.handbook` | Additions to the built-in handbook of materials, hardware and formulas |

A line can carry the reason behind a dimension, load or check. If a load is still a guess, give it a range. Gusset runs the cases and can report which checks depend on that assumption. The folder goes in Git, so a diff can show a wall getting thinner, a load case being added, or a requirement changing.

### The two solvers

Both do their heavy arithmetic in [Rust](solver/README.md), compiled to WebAssembly, so there's no other solver to install.

- **At the assembly scale**, with the [structural solver](src/fem/README.md), you choose which parts act as beams or plates and how they're joined. Gusset measures the lengths and sections of the beams and the thicknesses of the plates from the CAD geometry. The structural solver finds the load paths and supports checks for buckling, vibration, fatigue, bolts and welds.
- **At the part scale**, the [solid solver](src/solid/README.md) can take forces and moments straight from that assembly analysis. It refines the tetrahedral mesh where it could still change the peak stress, reuses the previous solution as it goes, and reports whether the peak settled.

[OpenCascade](https://dev.opencascade.org) builds the CAD solids, and [Gmsh](https://gmsh.info) supplies the starting mesh for solid FEA.

## Reviewing and sharing a design

`gusset review` gathers fit checks, calculations and analysis into one report with the requirements, assumptions and open questions. It checks for clashes and bolt fit and can check clearances through a joint's travel. With `--against OLDER`, it also shows new failures, relaxed limits and hand checks that may have gone stale.

![The crane's review page shows the loaded structure alongside its checks](docs/view.jpg)

`gusset view` saves the review as a single interactive HTML file. Move a joint, take a section through the assembly, or select a check to see the part and load it refers to. Leave notes on parts and copy them back to the agent for the next pass.

Gusset generates PDF drawings, cut lists, bills of materials and STEP, STL and DXF exports. A drawing carries the part's revision and a short code for the design version it came from. Use `gusset report` to fill figures in a Markdown report directly from the design.

For automation, the CLI, design files and JSON outputs are the public interface. Commands such as `review`, `fit` and `fem` support `--json out.json`. The code in `src/` can change in any version, and [AGENTS.md](AGENTS.md) is a map of it.

## Validation

- **Test suite.** `npm test` covers textbook problems, a NAFEMS benchmark and structural checks against published [compression tests of steel tubes](tests/strength.test.ts).
- **Solid FEA against CalculiX.** Both solvers ran on the same meshes for 119 parts. The largest stress difference at any node was 0.2% of the peak.
- **Mesh convergence.** 117 parts were each solved from two starting meshes. Of those, 104 reported a settled answer both times, and their peak stresses agreed within 5%.
- **Structural analysis against solid FEA.** In the member tests, most results agree within 5%, with the largest difference at 11%.

The solid solver hasn't been compared with a physical test yet. The [validation write-up](validation/README.md) includes the parts that failed to mesh or settle, and the commands to reproduce the checks.

## Agent design studies

We compared Gusset with [text-to-cad](https://github.com/earthtojake/text-to-cad), an open-source toolkit for agents that works in Python, on a drill-powered motorcycle lift. A fresh agent picked up the files at each stage, from proposing layouts to detailing the chosen design to adding a removable panel under the rear wheel. Gusset completed the three stages in **62 minutes** and scored **88/100** in a blind review. Text-to-cad took **107 minutes** and scored **79/100**.

The agents chose how the lift worked, what loads to model, and what to check. Gusset gave them commands to build the geometry, check fit and solve the structure, so the next agent could revise the design and rerun the checks from the same files. In a follow-up, an agent that had used text-to-cad rebuilt its lift's structural model in Gusset in about a minute. The built-in solver matched the results of the solver that agent had written for the job.

Most of the score gap came from a single beam in the text-to-cad lift. The write-up covers the designs, the time each agent spent waiting on commands, and the earlier cargo-carrier study where text-to-cad came out ahead. [Read both studies.](docs/studies/README.md)

## Limitations

**Gusset isn't for safety-critical use.** Its results are estimates. They rest on loads, joints and materials that someone assumed, on simplified models, and on code that may have mistakes. Don't rely on it alone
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

MIT. Installing it also fetches two packages with licenses of their own:

- OpenCascade, as [`occt-wasm`](https://www.npmjs.com/package/occt-wasm): LGPL 2.1 with an exception.
- Gmsh, as [`@loumalouomega/gmsh-wasm`](https://www.npmjs.com/package/@loumalouomega/gmsh-wasm): GPL. It runs as a separate program and is required for solid FEA. To leave it out, install Gusset in a folder with `npm install gusset --omit=optional` and run it there with `npx gusset`: npm ignores that option with `-g`.
