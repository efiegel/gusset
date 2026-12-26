# Hand sums

A calc sheet is the page of sums an engineer does before drawing anything, and to check the computer afterward. It's text like the rest, `NAME.calc`, and it needs no design:
size a shaft in ten lines, see that the idea doesn't close, and change it, before there's anything to throw away. Once there is a design, the sheet reads the real
parts, so it can't go stale.

    gusset calc DESIGN              work out every sheet. --set arm=2.2in tries another number, without changing a file
    gusset need DESIGN hoist.calc arm=1..3   from what to what does each check hold?
    gusset find formula             formulas and tables to use in one
    gusset find bearing life        one of them in full: what it needs, where it holds, where it comes from

**Do the cheapest sum that could change your mind, and stop once the answer is clear.** Three lines may be plenty. A sheet is a tool, not a deliverable, unless someone asks for one.

```
calc "Winch shaft"
let twist = 1.5 kW / 300 rpm as N m
let pull = twist / 40 mm "The drum's radius"

body shaft "Cut free of its two bearings"
  force rope = [0, 0, -pull] at [60 mm, 0, 0]
  moment rope_twist = [twist, 0, 0] at [60 mm, 0, 0]
  unknown left at [0, 0, 0] along x, y, z
  unknown right at [150 mm, 0, 0] along y, z
  unknown moment motor at [200 mm, 0, 0] about x
cut drum = shaft at [60 mm, 0, 0] along x

let steel = material("1045 cold drawn")
let d = 25 mm
let limit = endurance_limit(ultimate: steel.ultimate, d: d)
let safe = shaft_fatigue(d: d, bend: drum.bend, twist: drum.twist, endurance: limit, ultimate: steel.ultimate, yield: steel.yield, Kf: 2)
check safe.tires > 1.5 "With a keyway at the drum"
check bearing_life(load: size(left), rating: 14 kN, speed: 300 rpm) > 10000 h
```

| Line | What it does |
|---|---|
| `let NAME = SUM as N m "why"` | Units follow every number, and have to agree. Beside a design in inches, answers are in inches. `as` says what to show it in. `lb` is a force, and `lbm` a mass. Also `^`, `sqrt`, `min`, `max`, and `sin` of an angle such as `20 deg` |
| `let NAME = guess 30..150 lb "why"` | A number that nobody knows. Both ends are tried, each answer shows from where to where, and a check says if it hangs on the guess. `review` asks about it |
| `body NAME` | A free body: what's cut loose, and everything that acts on it. The lines under it are indented |
| `force NAME = [x, y, z] at PLACE`, `moment ...` | What's known. A moment's place only matters to a cut |
| `unknown NAME at PLACE along x, z`, `unknown moment NAME at PLACE about x` | What holds it. Balance finds these. If it can't, it says which way nothing holds the body, or that there's one support too many, so the answer hangs on stiffness: then use a `.fem` |
| `cut NAME = BODY at PLACE along x` | What the body carries inside there: `NAME.bend`, `.twist`, `.shear` and `.pull` |
| `check SUM > LIMIT "why"`, `check SUM within 0.9..1.1` | Judged, here and in `gusset review` |
| `open "..."` | A question for a person |

## From the real parts

`shaft.gear` is a part's named point, and `shaft.d` one of its sizes. `weight(gear)` is a force and `mass(gear)` isn't. `distance`, `gap`, `center`, `wide` and the rest are as in a brief. A point is in the design's axes.
`section(shaft, at: shaft.gear, along: x)` cuts the part there, keyway and all, and gives `area`, `I`, `Z`, `J` and `deep`. So does `section("W8x18")` for a standard one. The handbook answers to
`material(shaft).yield`, `component("SKF 6204").dynamic`, `bolt("M10 10.9").tight` and `screw("lag 1/4 inch in Douglas fir").pull`.

**Next to a structural model:** `solved(shaft).stress`, `.factor` and `.moves`, and `.pull`, `.shear`, `.bend` and `.twist` inside a beam, are the most that the `.fem` found in any case or pose. `solved(arm, lug).force` and `.moment` are the most that pass between two parts (of two groups, the hardest pair), so that a pin's or a glued joint's sum needs no typed load, and `solved(foot).support` the most that
the ground gives it. One line holds the two against each other: `check solved(arm).moves / hand.moves within 0.9..1.1`. The
other way round, a `.fem`, a `.stress` or another sheet takes its loads from here: in `sizing.calc`, `mesh.along` is `sizing.mesh.along` there. **Don't type one file's answer into another.**

**Springs:** with one in the assembly, `rest(mass: 60 kg, on: tire.contact, through: travel)` is where it settles, and `landing(mass: 60 kg, from: 150 mm, on: tire.contact, through: travel)` drops it. `strut.push` and `strut.long` are what a spring does in the pose at hand. The first two give `.force`, `.travel` and `.at`, which is the
pose to solve it in. They leave out friction, the parts' own weight, a tire's give, and what the stop does.

## Where formulas come from

Use what you know, and write down whose it is: `let Kt = 1.7 "Peterson, shoulder in bending"`. **You don't have to go and read the source.** The name is for whoever checks this after you. To be surer, work
it a second way: a limiting case, a rougher formula, the structural model. That's quicker than a book, and it also finds what a book can't, such as the wrong load.

Look something up when the brief names a standard, when two ways disagree and you can't see why, or when a table value that you can't work out decides the answer. A coefficient that may be 20% out
is no matter with a factor of 4, and matters a lot with 1.1.

The handbook holds what nearly every machine or frame needs and is easy to half remember: each with its source, where it holds, and an example that the tests run. It isn't meant to have everything.
A formula that you'll use once goes straight in the sheet. One that you'll use again goes in `NAME.handbook` beside the design, and `gusset find DESIGN` tries its example:

```
handbook "Our shop"

rule bend_radius "The tightest bend that our brake makes without a crack"
  source "Shop trials, 2024"
  takes thick: mm
  takes yield: MPa = 250 MPa
  check thick < 6 mm "Nothing thicker was tried"
  gives max(thick, thick * yield / 250 MPa)
  example (thick: 3 mm, yield: 350 MPa) = 4.2 mm
```

A table has `columns wide, high` and then rows: `row 22 mm to 30 mm: 8 mm, 7 mm` holds all the way between, and `row 20: 0.322` is a point, with straight lines from one to the next.
Several answers each get a name: `gives press = ...`, and then `fit.press`.

A material or a bought part goes there too, with its figures from the maker's own sheet: `material "ash" (density: 670 kg/m3, modulus: 12 GPa, yield: 50 MPa) "source"`, or
`component "UC205" (type: ball bearing, bore: 25 mm, radial: 7.9 kN, basis: static rating) "source"`. `gusset find component` shows more.

## Bolted joints

Who carries what hangs on how stiff the plates are and how each bolt was tightened, and nobody knows either well. So nothing here tries to solve one. It shares
the load simply, and then holds each bolt to the usual rules, with tightening taken as poor. What it checks is in `gusset guide fem`. For a joint that decides the design, `bolt_pull` in the
handbook is a sum to start from, and a test is better than any of it.
