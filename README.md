# gusset

Design physical things in plain text. Made for engineers and for agents that work at a command line.

```
part "Arm"
material "mild steel"
size length = 200 mm "Clears the shelf below"
size wall = 2 mm within 1.5..3 mm

tube = extrude(rect(30, 30) - rect(30 - 2 * wall, 30 - 2 * wall) on yz, length)
frame root = [0, 0, 0]
```

- **Parts and assemblies** in one small language, with joints, linkages and assemblies inside assemblies. The guide is about two pages.
- **Exact solids** from [OpenCascade](https://dev.opencascade.org), through [occt-wasm](https://www.npmjs.com/package/occt-wasm). STEP and STL out.
- **Fit:** clashes and gaps between exact shapes, along a joint's whole travel, and at the ends of each size's range.
- **Strength:** loads through the whole structure, as beams, plates and joints, solved in a few seconds by a small solver in Rust. What nobody knows is given as
  a range, and each check says whether it holds, fails, or depends on it.
- **Something to look at:** pictures, engineering drawings, and a page to review a design on.

## Start

You need Node 22.18 or later.

    npm install && npm link      in this folder, once. Then `gusset` works in any folder

    gusset new bracket
    gusset build bracket
    gusset fem bracket
    gusset help

`examples/` has a bench in wood, a fold-down wall bench in wood and steel that hangs from a skeleton, and a landing leg whose linkage folds.

To have an agent use it, open a session here, or in any folder once it's linked, and say: *run `gusset guide`, then design me a ...*

## What it doesn't do

It estimates. It has no solver for solid parts yet, so a chunky part, a hole's edge or a weld's toe isn't judged, and it says which ones it left out. Nothing here replaces
a person who knows the work, or a test, for anything that could hurt someone.

## License

MIT, for the code here. OpenCascade comes with `occt-wasm` under the LGPL 2.1 with an exception, and stays a separate package that you can swap.
