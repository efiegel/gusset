# Stress in one part

This solves one part, or a few welded ones, as the solid that it is. `fem` gives stresses too, but only the plain ones: it sees a part as a beam, a plate or a lump. It can't see the part's own shape: a hole's edge, a fillet, a lug, a pocket. This can.

    gusset stress DESIGN --look         before solving: the face that each load is on. Read it once
    gusset stress DESIGN                solve every one, and judge the checks
    gusset stress DESIGN lug --picture lug.png --mesh

Take the parts that a design hangs on: whatever `fem` says it can't judge, and those that work hardest. Not every bracket.

## The file

`NAME.stress` sits beside the design. With a structural model there's nothing to type but which part it is:

```
stress "Stop's dial"
part dials
loads from frame
check strength() > 2
check moves() < 0.5 mm "The stop leans this far before the log is held"
```

`loads from frame` takes every push on the part from `frame.fem`, in each of its cases and poses, at the end of the guesses that loads it hardest. It's read as it runs, so it can't go stale. Copies of one shape are one solid: what's on
each of them is one more case. Without a check of its own, it asks for the strength that the model asks for.

For a part with no model, write the loads:

```
stress "Swing arm, at its pivot"
part arm

case "Hard stop"
  load bore.sides: [1200, 0, -3400] N "from the post"
  load plate.top at [180, 0, 12] within 10 mm: [-1200, 0, 3400] N, [0, 612, 0] N m "from the tray"

allowance 0.7 "Weld heat"
check strength() > 2
```

| Line | What it does |
|---|---|
| `part frame.lug, frame.pin` | Pieces of one weldment, as one solid, joined over all that they touch: right for a weld that goes through, and a little kind to a fillet. Faces keep the names that they have in its file. As strong as the weakest piece |
| `loads from frame, case "Shoved"` | Only the cases with these words in their names |
| `load from stops on dial.front` | Where a neighbor's push goes. It finds holes, and faces that touch. Where it finds neither, it stops and asks for this line |
| `load FACE: 200 lb down` | A push on a face, named as in the part's file: `bore.sides`, `block.top`, `ear.sides.near([0, 0, 5])`, or several with commas. In the part's own axes |
| `load FACE at [180, 0, 12] within 10 mm: ...` | Only near a place, for something smaller than the face. `at` alone is where the force acts, even off the face. It can be one of the part's frames |
| `support FACE: fixed`, or `hold x, z` | Something that can't move. **Best left out:** see below |
| `case "Name"` | Loads that act together. More cases cost almost nothing |
| `check strength() > 2`, `check breaking() > 1.5` | Yield, or ultimate strength, over the peak |
| `check moves() < 0.5 mm` | How far the loads move their own faces, which is how springy the part is |

**Take a lug or a cap together with what's welded to it.** By itself it's loaded through a weld line that isn't there, or loses the pin that spreads its load.

**Leave out supports if you can.** Give every push on the part, from every neighbor, and they balance, as in the real thing. A support is stiffer than anything
real, and makes a false peak at its rim. If the loads don't balance, it says by how much. A sideways push in a hole bears on one side, as a pin does.

A push on the wrong face is the likeliest way to get this wrong, so look at where each landed before you believe the answer.

## Reading the answer

    Hard stop  132 MPa at bore.sides [6.1, 0, 12] mm  settled: 118 > 129 > 131 > 132
               its loads move 0.21 mm
               and 260 MPa by a sharp corner at rib.front [40, 3, 8] mm. Nothing within 2.1 mm of one is counted: in it, a finer mesh always reads more
    HOLDS  strength() > 1.5: 1.89

It solves a rough mesh, makes it finer wherever the stress is high or might be, and goes on until the peak stops moving. There's nothing to set. Most parts take a few seconds.

- **its loads move** says how far the pushes travel, on average, as the part gives way. Stiffness is force over that. A press frame can be strong enough and still open too far to be of use.
- **settled** means that the peak held still while the mesh around it got finer, and that nowhere else could be much higher. Starting from other meshes gave the
  same peak within a few percent on nearly every part it was tried on.
- **NOT SETTLED** gives the most that it could be. If a check holds even then, it holds. If not, it says `UNSURE`: read why it stopped. If it ran out of time, give it
  longer with `--time 200`. If the stress *grows without end*, two surfaces only just touch there: let them overlap, or leave a gap. Otherwise, make the shape simpler.
- **A sharp inner corner has no true stress.** Every finer mesh reads higher, forever. So the peak is read a little way from it, 0.4 of the thickness, where weld rules take their first reading too, and
  the most beside the corner is named too, if it's higher. The review asks about it if counting it would make a check fail. Then it's your call:
  - *Usually ignore it,* if the metal can stretch, the load is steady, and the corner is only sharp because nobody drew its fillet. It yields a hair and evens out.
  - *It's real,* if the load comes and goes many times (that's where cracks start), if the material is brittle, such as cast iron, or if it's the root of a weld. Draw the fillet that will really
    be there, and test that. A fillet's stress is true, and it settles.
- **Under a bolt's washer** the stress is named, and not counted: `bolts()` in the structural model judges what a bolt does to the metal round it.
- **Past yield,** the numbers mean only "too much". Real metal bends and stops climbing.
- **Compare it with a hand sum** away from the peak: force over area, or bending. If the two are far apart, a load is on the wrong face. Look with `--picture`.

## What it doesn't do

Metal, or plastic that's the same in every direction. Not wood: use a `.fem` file. Small movements, one part at a time, no contact between parts, no buckling (`fem` checks slender ones), no heat, no
fatigue. A few percent off is normal, before counting what nobody knows about the loads.

It needs [Gmsh](https://gmsh.info) to make its mesh, which is installed with gusset unless it was left out. How it works, and how it was checked, is in [validation](https://github.com/efiegel/gusset/blob/main/validation/README.md).
