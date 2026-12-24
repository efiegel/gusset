# Motion: how a mechanism moves, and what its springs do

For when someone asks how a mechanism travels, what spring it needs, or how hard it lands. Most designs don't need this. To see
only whether parts hit each other, use `gusset check FOLDER --through JOINT`.

Write `NAME.motion` beside the design, then run `gusset motion FOLDER`. It builds the design at 25 positions and measures
the real parts, so any linkage that the design can draw will do. `examples/lander-leg` folds.

```
motion "Sprung lid"
move hinge
watch opening = height of lid.edge "How far the front has lifted"
watch lean = slope of lid.face
spring strut = box.lug to lid.lug, 20 lb/in, free 12 in, shortest 7 in, damper 2 lb s/in
check lean -80..0 deg
```

For something that carries weight on a spring, such as a seat or a wheel:

```
ground pushes wheel.contact
rest 130 lb
land 130 lb from 6 in
```

| Line | |
|---|---|
| `move JOINT` | The joint that drives it, over its whole range. Or `move JOINT -10..12 deg`. |
| `watch NAME = height of PLACE` | A place is a part's frame, as in `lid.edge`. Height is along up. Also `x`, `y` and `z`. |
| `slope of PLACE`, `heading of PLACE` | Where the frame's z axis points: degrees above level, and degrees around from +X seen from above. |
| `distance PLACE to PLACE` | |
| `spring NAME = PLACE to PLACE, ...` | Needs its rate and `free` length. `damper` and `shortest` may be left out. It only pushes. |
| `ground pushes PLACE` | Where the force comes in, straight up. |
| `rest MASS` | Where that much weight on this place settles, and the rate there. |
| `land MASS from HEIGHT` | Drops it, and gives the most force and travel. |
| `check NAME LOW..HIGH deg` | Over the whole travel. Also `mm` or `inch`. |

A minus before `slope`, `height` and the like flips its sign.

Options: `--pose JOINT=5` holds another joint, such as steering. `--steps 48` looks more often. `--csv FILE` and `--chart FILE.svg` save
the curves.

**From motion to stress.** `land` prints the force, and where the joint stands. Put the force in the stress model, and solve it
there: `gusset fem FOLDER --pose travel=-5.88`.

**How it works.** The ground's force times its small movement equals the spring's force times its own. A landing is one mass on that
force and the damper, in small steps. It leaves out friction, the parts' own weight, the tire's give and the wheel's mass. Once
it hits the stop, the force depends on the stop, so it says so and gives none.
