# Writing parts and assemblies

One file for each part (`arm.part`), welded frame (`frame.weld`) and assembly (`main.asm`). A design starts at `main.asm`, or at `main.part` if it's a single part.
`gusset guide` has what's the same in every file.

```
part "Arm"
material "white oak"
made by saw then drill
size long = 120 within 80..200 "Pivot to tip"
size thick = 15 "Matches the post's slot"

arm = extrude(slot([0, 0], [long, 0], width: 30) on xy, thick)
bore = hole(arm.top, at: [0, 0], d: 8.2)
soft = fillet(edges(arm.top, arm.sides), 2)
frame pivot = axis(bore, arm.bottom)
frame tip = [long, 0, 0]
```

## Sizes and units

- `size` is a number someone may want to change. Give it a range with `within`, and the reason for it in quotes.
- `count` is a whole number of things. `let` names anything else: a formula, a point, a shape. A sheet, a brief or a structural model can read either: `arm.wall`.
- A bare number is in mm, or say `units in` at the top. `units mm show in` works in mm and
  reports in inches and pounds.
- Sums use `+ - * / ( )`, `pi`, and `min max abs sqrt round floor ceil sin cos tan asin acos atan atan2`. Angles are in degrees.

## Flat shapes

| | |
|---|---|
| `rect(40, 20, center: [5, 0], corner: 3)` | `circle(d: 12, center: [5, 0])` |
| `polygon([[0, 0], [30, 0], [0, 20]], corner: [0, 2, 2])` | `slot([0, 0], [30, 0], width: 8)` |
| `stroke([[0, 0], [30, 0], [30, 25]], width: 2)` | `ngon(6, across: 13)` |
| `section("W8x18")`, or `"HSS 4x4x1/4"`, `"SHS 40x40x3"`, `"L 2x2x1/4"`: `gusset find section` | |

- `a + b` joins, `a - b` cuts, `a & b` keeps what's in both. `mirror(a, across: y)` turns one over.
- `repeat(a, at: points)` puts copies at points. `row([0, 0], [60, 0], count: 4)` and `grid(count: [3, 2], step: [20, 15])` make points.
- A shape goes `on` a plane, a flat face or a frame. `xy`, `xz` and `yz` pass through the origin, and `xz(10)` stands at y = 10. Their positive sides are up, to the right and to the back.
- On a face, x runs right and y runs up, as you look at it from outside, so on `back` and `left` it's the other way from the part's own. On `top` and `bottom`, x is the part's x, so on `bottom` y runs to the front. [0, 0] is the part's origin, moved
  straight onto the face. `gusset measure DESIGN PART` lists each flat face with how far it reaches in its own x and y.

## Solids

Each named line adds material or takes it away, in order.

| | |
|---|---|
| `extrude(shape on xy, 10)` | From a plane toward its positive side, or out from a face. `3..8` starts and ends anywhere, and `both: true` puts half on each side |
| `revolve(shape on xz, about: z)` | A full turn. The shape stays on one side of the axis |
| `tube([[0, 0, 0], [0, 0, 100]], d: 20, wall: 2, bend: 30)` | Round, along straight lines. For a spring, use `helix(d: 14, pitch: 6, turns: 3)` as the path |
| `bar([[0, 0, 0], [0, 900, 0]], section("W8x18"), up: z)` | A flat shape run from one point to another. Its height, or y, stands along `up`. An angle has its corner on the line, one leg up, and the other to the left as you look along it |
| `flange(plate.right, 40, toward: z, bend: 2)` | Sheet metal: turns a plate's narrow edge up, from where the plate ends. 40 is measured from where the outsides would meet, and `bend` is the inside radius. Also `angle: 60 deg`. A lip on it goes on `wall.end`. Drawings give the flat pattern |
| `hole(block.top, at: [[0, 0], [20, 0]], d: 5, depth: 12)` | Right through, unless it has a depth. Also `tap: "M6"` or `"1/4-20"` in place of `d:`, `counterbore: [9, 5]` and `countersink: 10`, or `[10, 82 deg]` |
| `cut(shape on block.top, 5)` | Into a face. Right through, with no depth. It also takes a whole `tube()`, `revolve()` or `extrude()` |
| `keep(shape on xy)` | Takes away all that's outside the shape |
| `cut(above: xy(15))`, or `below:` | Takes away all on one side of a plane or a face |
| `fillet(edges(block.top, block.sides), 2)`, `chamfer(...)` | Write these after the solids whose edges they change |
| `copy(ear, across: x)` | The same again, on the other side |

**Faces:** `top bottom left right front back` are the flat faces toward +z, -z, -x, +x, -y and +y. `start`, `end` and `sides` go by how it was made, and
`side(0)` is the one from a shape's first corner to its second. If there are several, `.near([0, 0, 5])` picks one.

**Edges:** `edges(a, b)` lie between two faces, and `edges(a)` all round one. Add `concave`, `convex`, `straight` or `circular` to pick among them.

## Frames

A frame is a point with directions. Parts meet at frames. It can have the name of a size or a solid in its part: `frame pin = axis(pin, body.top)`. In that file `pin` is still the solid, and `arm.pin` elsewhere is the frame.

- `[10, 0, 5]` faces the way the part does. `along x`, `along -z` or `along [0, 1, 1]` points its z that way, and `turned 90 deg` turns it about its z.
- `axis(bore, arm.top)` is on a hole's axis, where it meets a face. `axis(bolts[2], ...)` is the third hole's.
- `tip + [0, 0, 5]` is moved in the frame's own directions.
- A frame can have several places: a row of holes, `[[0, 0, 0], [0, 450, 0]]`, `row(...)`, or several of these with commas, in the order that they're written. `feet[1]` is the second.

## About a part

`material "6061-T6"` from the handbook, or with its own figures: `material "ash" (density: 0.00067 g/mm3, modulus: 12000 MPa)`. `color "#c08a52"`.
`made by saw then weld`. `bought "608 bearing"`. `mass 1.2 kg`, or a size, for something bought or left hollow in the model. `stands for "a driver"`: it only leaves room, and isn't built.
`note bore.sides "H7, reamed"` puts words beside those faces on the part's drawing. `note body.sides.near([0, 0, 12.5]) "k6"` picks one step of a shaft.
`revision "B" "Base thickened to 7/16"` is for once a drawing has gone out. One line for each, and the drawings of that file show them.

## Weldments

```
weldment "Trailer frame"
material "mild steel"
size wide = 600

rail = tube([[wide / 2, 0, 0], [wide / 2, 1200, 0]], d: 40, wall: 3)
rail_l = copy(rail, across: x)
axle = tube([[-wide / 2, 300, 0], [wide / 2, 300, 0]], d: 40, wall: 3)
frame hitch = [0, 1200, 0]
```

Written like a part, but each solid line is a piece of its own: `frame.rail`, `frame.axle`. Each is cut to fit the pieces above it, so draw tubes from middle line to middle
line, and list what runs through before what butts into it. A hole or a cut works on the piece whose face it's on, or else on the last one. A cut with a shape of its own, such as `cut(tube(...))`, goes through every piece above it that it meets. `material` and the like hold for the pieces below,
and so does `weld 3 mm "ER70S-2"`: the fillet that joins each to what it meets. `rungs = repeat(rung, at: row([0, 0, 0], [0, 0, 1600], count: 3))` puts a whole piece in several places, holes and all, as `rungs[0]` to `rungs[2]`. With several pieces, `bays = repeat(post, rail, foot, at: ...)`, they go together, as `bays[0].post` and so on.
`fit` finds pieces that nothing joins, and drawings give cut lengths, bends and copes.

## Assemblies

```
assembly "Swing arm"
size reach = 140 "Clears the lamp"

use post
use arm(long: reach)
use clips = clip(copies: 2)

joint swing = revolute(post.seat, arm.pivot, -90..90 deg, at: 0 deg)
put clips.foot on arm.holes
spring back = spring(post.lug, arm.lug, rate: 2 N/mm, free: 90 mm, shortest: 40 mm)
pose parked(swing: -90 deg)
```

A `pose` is a position with a name, for `--pose parked`, a brief, or a structural model. It reaches joints further in too: `pose raised(carriage.lift: 28 in)`.

- `main.asm` is the whole design. Any other one can be worked on by itself, as in `gusset build mill/head.asm`, and `head.brief`, `head.fem` or `head-raised.fem` beside it are its own.
  Assemblies that meet can each `use skeleton`, a part with only named points and sizes. Then where they meet is written once, and several people can work on them side by side.
- `use` brings in a part or another assembly, with any of its sizes. `use upper = brace(...)` gives it another name, and `mirror: x` turns it over, left for right. Its frames keep
  their other two directions, so it goes on by the same `put`, unless a frame is laid along something that slants, such as a brace. Then give the part a second one for the other side.
- `put A on B` lays frame A on frame B and holds it there. `put A facing B` turns them face to face. B can also be a point, `put post.foot on [0, 0, 0]`, or several, with commas.
- **Groups pair up in order:** `put beams.left on sides.seats` puts eight beams on two sides with four seats each, part by part and place by place. If the counts differ, it says so. `joint knee = revolute(lows.b, ups.a)` makes
  `knee[0]`, `knee[1]` and so on, and there a single one goes with each of the others.
- The first part stands at the origin unless it's put somewhere. Everything else needs one `put` or `joint`.
- `revolute` turns about the first frame's z, and `prismatic` slides along it. Then comes how far it goes, and `at:` is where it is now.
  `ball(rod.eye, arm.eye)` turns any way and just follows, as a rod end does.
- The second part named is the one that a joint or a `put` places, so each part has just one. In a linkage that closes on itself, write a part's other joints with `close` in place of
  `joint`, and give each joint that just follows `free: true` and a rough `at:`.
- `bolt rim = "M6 8.8" at cover.bolts "Why this size"` puts a bolt in every hole of that frame, from the head's side. It's for what has a thread or a shank and goes through the parts, a pivot's pin included. Lengths, nuts and torques follow, the pictures and the 3D page show them, and `fit` says if one is loose, too near an edge
  or short of thread. `tight 15 ft lb` after its places sets the torque. `buy 2 "Oil seal 25 x 40 x 7"` lists anything else that has no shape here.
- `spring` pushes its two frames apart, by its `rate` and how much shorter it is than `free`. A gas strut has `push: 60 N, rise: 1.3, free: 350 mm, shortest: 230 mm` instead: its push fully out, and how much harder it is fully in. `damper: 2 N s/mm` is for `landing()` in a calc sheet. It's never drawn, but it's in `parts`, `fit` and every structural model.
- `overlap rods, studs "Screwed in"` says that parts share room on purpose, so `fit` and the review pass it. Name as many as do.
- `overlap lock_pins, platform when moving "They hold it up"` is for a lock or an end stop: the two are meant to meet when something moves, and still can't share room as it's drawn.
- After a change, `gusset fit DESIGN --against COPY` tells which parts came apart, touch now, or have another gap than in an earlier copy of the folder. `fit` alone can't know that a gap is new.
- `arm.tip` is a part's frame. In an assembly inside another, it's `gate.arm.tip`.
