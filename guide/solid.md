# Solid parts

A stress model sees a part as a beam, a plate or a lump. It can't see the part's own shape: a hole's edge, a fillet, a lug, a pocket. This can.

    gusset isolate FOLDER PART          write PART.test: every push on the part, from the stress model
    gusset test FOLDER                  solve every test, and judge the checks
    gusset test FOLDER PART --picture part.png --mesh

Test the parts that a design hangs on: whatever `fem` says it can't judge, and those that work hardest. Not every bracket.

## The file

`NAME.test` sits beside the design. `isolate` writes one, or you can.

```
test "Swing arm, at its pivot"
part arm

case "Hard stop"
  load bore.sides: [1200, 0, -3400] N "from the post"
  load plate.top at [180, 0, 12] within 10 mm: [-1200, 0, 3400] N, [0, 612, 0] N m "from the tray"

allowance 0.7 "Weld heat"
check strength >= 2
```

| Line | What it does |
|---|---|
| `part arm` | Which part. Leave it out if there's only one |
| `load FACE: 200 lb down` | A push on a face, named as in the part's file: `bore.sides`, `block.top`, `ear.sides.near([0, 0, 5])`, or several with commas. In the part's own axes |
| `load FACE at [180, 0, 12] within 10 mm: ...` | Only near a place, for something smaller than the face. `at` alone is where the force acts, even off the face. It can be one of the part's frames. In a design in inches, say the unit: `at [7, 0, 0.5] in` |
| `[0, 0, -500] N`, `50 N toward [0, 1, 0]`, `20 N m about [0, 0, 1]` | Ways to write it. Join a force and a moment with a comma |
| `support FACE: fixed`, or `hold x, z` | Something that can't move. **Best left out:** see below |
| `case "Name"` | Loads that act together. The lines under it are indented. More cases cost almost nothing |
| `allowance 0.7 "why"` | The share of strength that's left |
| `check strength >= 2`, `check breaking >= 1.5` | Yield, or ultimate strength, over the peak |
| `check moves < 0.5 mm` | How far the loads move their own faces, which is how springy the part is |

**Leave out supports if you can.** Give every push on the part, from every neighbor, and they balance, as in the real thing. A support is stiffer than anything
real, and makes a false peak at its rim. If the loads don't balance, it says by how much. A sideways push in a hole bears on one side, as a pin does.

**Read what `isolate` wrote before you believe the answer:** is each push on the face where it really goes? It finds holes, and faces that touch. Where it finds neither, it takes the nearest spot and warns
you. A push on the wrong face is the likeliest way to get this wrong. If a load's `at` is well away from its face, the test says so, since the load then also bends the part.

After the design or its loads change, run `isolate` again. It brings the loads in the file up to date, and leaves the rest as you wrote it.

## Reading the answer

    Hard stop  132 MPa at bore.sides [6.1, 0, 12] mm  settled: 118 > 129 > 131 > 132
               its loads move 0.21 mm
               and 260 MPa right in a sharp corner at rib.front [40, 3, 8] mm, which only grows with a finer mesh
    HOLDS  strength >= 1.5: 1.89

It solves a rough mesh, makes it finer wherever the stress is high or might be, and goes on until the peak stops moving. There's nothing to set. Most parts take a few seconds.

- **its loads move** says how far the pushes travel, on average, as the part gives way. Stiffness is force over that. A press frame can be strong enough and still open too far to be of use.
- **settled** means that the peak held still while the mesh around it got finer, and that nowhere else could be much higher. Starting from other meshes gave the
  same peak within a few percent on nearly every part it was tried on.
- **NOT SETTLED** gives the most that it could be. If a check holds even then, it holds. If not, it says `UNSURE`: read why it stopped. If it ran out of time, give it
  longer with `--time 200`. If the stress *grows without end*, two surfaces only just touch there: let them overlap, or leave a gap. Otherwise, make the shape simpler.
- **A sharp inner corner has no true stress.** Every finer mesh reads higher, forever. So the peak is read a little way from it, 0.4 of the thickness, where weld rules take their first reading too, and
  the corner is named beside it. Then it's your call:
  - *Usually ignore it,* if the metal can stretch, the load is steady, and the corner is only sharp because nobody drew its fillet. It yields a hair and evens out.
  - *It's real,* if the load comes and goes many times (that's where cracks start), if the material is brittle, such as cast iron, or if it's the root of a weld. Draw the fillet that will really
    be there, and test that. A fillet's stress is true, and it settles.
- **Past yield,** the numbers mean only "too much". Real metal bends and stops climbing.
- **Compare it with a hand sum** away from the peak: force over area, or bending. If the two are far apart, a load is on the wrong face. Look with `--picture`.

## What it doesn't do

Metal, or plastic that's the same in every direction. Not wood: use a `.fem` file. Small movements, one part at a time, no contact between parts, no buckling (`fem` checks slender ones), no heat, no
fatigue. A few percent off is normal, before counting what nobody knows about the loads.

It needs [Gmsh](https://gmsh.info) to make its mesh, which `npm install` brings along. How it works, and how it was checked, is in `validation/README.md`.
