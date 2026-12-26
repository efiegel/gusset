# Welds, bought parts and fatigue

Lines for a `.fem` file that judge what a joint is made of, or how long it lasts. Leave them out unless the person asks, or a joint can't be sized without them.

```
connect tube to boss at boss.root: rigid, weld 1/16 in "E70"
connect arm to bracket at arm.ball: pinned, component "SKF SAKB 8 F" along z

repeats "Hits a rock": 100000 times
repeats "Up", "Down": 2e6 times
allowance fatigue 0.5 "Sawn tube, one 6 mm hole"

check welds() > 2
check components() > 1.5
check fatigue() > 1
```

| | |
|---|---|
| `weld LEG "FILLER"` | A fillet all around the end of a beam: a tube on a plate, a boss or another tube. The leg is its size on the drawing, and the filler is `"E70"` unless you say: `"ER70S-6"`, `"ER4043"`, or a strength such as `"190 MPa"`. Judged on breaking, at 60% of the filler's strength, so a factor of 2 is the usual allowable. Prefer `welded`, which takes the size from the weldment, follows the real seam and judges the thinner metal beside it too. The metal beside a weld in aluminum or hard steel is softer, and this doesn't know that: use `allowance` |
| `component "NAME" along z` | A bought part from the handbook, judged on its maker's rating, along the axis that it turns about. `gusset find bearing` lists them. Put others in a `.handbook` file in the design's folder: `gusset guide calc`. It says whether a rating means "don't pass this in use" or "it breaks here" |
| `repeats "CASE": N times` | From nothing to that load and back. With two cases, from one to the other. Several lines add up |
| `allowance fatigue` | How much of a polished sample's endurance the real part keeps. Beams don't see holes, corners and rough ends, so you must say. Roughly 0.7 for smooth machined parts, 0.5 with an ordinary hole or a sawn end, and less at anything sharp |
| `check fatigue() > F` | How many times bigger every load could be and still last |

Fatigue needs `ultimate` and `endurance` for the metal, from the handbook or a `material` line. Beams use modified Goodman; welds use
the usual curve for fillets in steel, 36 MPa of swing at two million times. For another metal or a better weld, give its own:
`weld 5 mm "190 MPa", category 12`. It judges only beams and their welds, and lists what it left out. Lives come out within a factor of
several at best, so don't pass on a number of cycles as a promise.
