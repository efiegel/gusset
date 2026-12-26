# gusset

**Mechanical engineering in plain text.** Take a design from its first sums to its shop drawings in one set of small text files: hand calculations, 3D parts and assemblies, mechanisms, stress analysis,
design reviews and drawings, all reading the same numbers. Built for engineers, and for agents that work at a command line.

```
part "Arm"
material "mild steel"
size length = 200 mm "Clears the shelf below"
size wall = 2 mm within 1.5..3 mm

tube = extrude(rect(30, 30) - rect(30 - 2 * wall, 30 - 2 * wall) on yz, length)
frame root = [0, 0, 0]
```

- **Parts, welded frames and assemblies** in one small language, with joints, linkages and assemblies inside assemblies. The guide is about two pages.
- **Exact solids** from [OpenCascade](https://dev.opencascade.org), through [occt-wasm](https://www.npmjs.com/package/occt-wasm). STEP and STL out.
- **Fit:** clashes and gaps between exact shapes, and along a joint's whole travel.
- **One of everything:** a size, a load or an answer is written in one file, and the others read it from there. Change it, and they all follow.
- **What if:** try another value of any size or guess with any command, without touching a file. Or ask how big, or how good, it must be before every check holds.
- **Hand sums:** a page of calculations with units that must agree, free bodies that must balance, and a small handbook of formulas, each with its source and a tested example.
  It works before anything is drawn, and reads the real parts once they are.
- **Strength:** loads through the whole structure, as beams, plates and joints, solved in a few seconds by a small solver in Rust. What nobody knows is given as
  a range, and each check says whether it holds, fails, or depends on it. Bolts and welds are judged where the design puts them.
- **Solid parts:** how high the stress peaks at a hole, a fillet or a lug, under the loads that the whole structure puts there, by a solver of our own. It makes its mesh finer where it matters, stops when the answer
  holds still, and says so when it doesn't. Most parts take a few seconds, and it gives the same numbers as CalculiX on the same mesh.
  [How it works, and how it was checked](validation/README.md).
- **Layouts and reviews:** a brief says what the design has to do. One command then checks everything, and lists what fails and what a person still has to answer.
- **Ready for a shop:** engineering drawings, with cut lengths, bends and copes for tubes, and a list of what to buy and cut.
- **Something to look at:** pictures, and a page to review a design on.

| `gusset render` | `gusset stress --picture` |
|---|---|
| ![A landing leg, rendered](docs/lander-leg.png) | ![Stress in one of its lugs: the whole part, and a close-up of the peak with its mesh](docs/lug.png) |

A larger one: a go-kart in 35 small files, laid out around its driver, with a frame of bent tube and steering that turns.

| `gusset render` | `gusset drawing` |
|---|---|
| ![A go-kart, with a figure where the driver sits](docs/kart.png) | ![The frame's sheet: its pieces, numbered in the order to fit them up, with their cut lengths](docs/kart-frame.png) |

A machine: [a gear reducer](examples/reducer), which began as [a page of sums](examples/reducer/sizing.calc) that still checks its teeth, shafts, keys and bearings against the parts.
And a structure: [a jib crane](examples/crane) from standard sections, bolted and welded.

| `gusset render` | `gusset drawing` |
|---|---|
| ![A gear reducer with its cover off](docs/reducer.png) | ![The slow shaft's sheet, with each shoulder and fit](docs/reducer-shaft.png) |

## Start

You need Node 22.18 or later.

    npm install && npm link      in this folder, once. Then `gusset` works in any folder

    gusset new bracket
    gusset build bracket
    gusset fem bracket
    gusset stress bracket
    gusset help

Five designs to read, each in `examples/` and each passing its own review:

- [`bracket`](examples/bracket): one small part. The hand sums pass it easily, and its stress test says that the base has to be thicker.
- [`crane`](examples/crane): a jib crane from standard sections, bolted and welded, sized by hand and then solved.
- [`reducer`](examples/reducer): gears, shafts, keys and bearings, from a page of sums that reads the real parts.
- [`workbench`](examples/workbench): solid maple, with a leg vise. What it's made to do is stand still, so its joints matter more than its strength.
- [`lander-leg`](examples/lander-leg): a leg that folds for the trip and crushes as it lands.

To have an agent use it, open a session here, or in any folder once it's linked, and say: *run `gusset guide`, then design me a ...*

## What does what

gusset reads the text, works out sizes and places, and runs the checks. [OpenCascade](https://dev.opencascade.org) makes each exact solid from that: cuts, holes, fillets, volume, and whether two
parts overlap. It also turns them into triangles, from which gusset draws its pictures, pages and sheets. [Gmsh](https://gmsh.info) makes the first mesh for a solid part, straight from OpenCascade's shape (its own small CAD engine has no Booleans, so gusset doesn't use it), and gusset's own solvers, in Rust, do the
stress. A part is built once and kept, until its text changes.

## Not for safety-critical use

gusset is for working out ideas, and for finding what's wrong with them early. Its results are estimates. They rest on loads, joints and materials that someone guessed or looked up, on
simplified models, and on code that may have mistakes. **Don't rely on it alone for anything that could hurt someone or cost a lot if it failed.** Have a
qualified engineer check it, and test the real thing. As the license says, it comes with no warranty of any kind.

We've tried to earn trust where we can. The [validation notes](validation/README.md) show what was checked, how to run it again, and what's still weak.

## License

MIT, for the code here. Two parts of it are packages of their own, which `npm install` gets:

- OpenCascade, in `occt-wasm`, under the LGPL 2.1 with an exception.
- [Gmsh](https://gmsh.info), in `@loumalouomega/gmsh-wasm`, under the GPL. It makes the meshes for solid parts, and runs as a program of its own. It's optional:
  `npm install --omit=optional` leaves it out, and everything but `gusset stress` still works.
