# Layouts and reviews

Something with many parts starts with a layout: where everything goes, before any of it is designed. It's the same folder, early on.

## Laying it out

1. **Say what it has to do,** in a `.brief`. Write it first. It's what every later choice is held against.
2. **Put the few points that everything hangs on in a skeleton:** axles, pivots, where the load comes in, the floor.
3. **Stand in for what you don't design.** Bought parts as plain blocks with their real `mass` and mounting holes. People, loads and room to keep clear as parts that
   say `stands for "a large driver, 1.88 m"`: they show, they weigh in the brief, and `fit` keeps other parts out of them, but they're never drawn, listed or built.
4. **Rough parts next,** sized by a structural model (`gusset guide fem`). Then `gusset review`, and put right what it finds, before you add detail.
5. **Before any detail, and after any big change, show the person what it has become:** how big, how heavy, how it's used, what's still open, and one like it that they could buy.
   `gusset review DESIGN --against COPY` sets it beside an earlier copy of the folder: what now fails, what moved, and which hand checks didn't. One that should have moved has a typed number in it that's out of date.
6. **Detail, and review again.** Moving one thing upsets another.

## The brief

`NAME.brief`, beside the design. Give each check its reason. It's read as a calc sheet is: the brief is what was asked, and the sheet is how you worked it out.

```
brief "A kart that one person can build"

check wheelbase within 1010..1070 mm "The rule book"
check weight() < 85 kg "Two people can lift it"
check gap(driver, engine) > 25 mm "It gets hot"
check low(frame.*) > 40 mm "Clears a curb"

let front = -center()[1] / wheelbase
check front within 0.38..0.45 "Share of the weight on the front wheels"

open "Who picks the brake's master cylinder?"
```

| | |
|---|---|
| `weight()`, `weight(frame.*, seat)` | Everything that's built, or just these. Stand-ins count only when they're named |
| `center()[0]` | Where the weight acts: [0] is x, [1] is y and [2] is up |
| `gap(seat, engine)` | The least room between two parts, or two groups |
| `wide()`, `deep()`, `tall()` | The overall size along x, y and z |
| `left()`, `right()`, `front()`, `back()`, `low()`, `high()` | Where it reaches to: least and most x, y and z |
| `distance(axle.middle, skeleton.pivot)` | Between two named points. `along: y` takes only that way |
| `slope(lid.face)`, `heading(wheel.axle)` | How a frame's z stands: degrees above level, so a lid's face is under 0 once it's past upright, and degrees around from x, seen from above |
| `check high(table) > 36 in when raised` | With it moved to one of the assembly's poses: `pose raised(lift: 24 in)` |
| `check gap(log, dogs) > 5 mm through slide` | Everywhere along a joint's travel, or part of it: `through swing 45..95 deg` |
| `wheelbase`, `frame.rail_long` | Any size in the main file, or in a part. `let` works anything else out |

`open` is a question for a person. Once they've answered, write `decided "Four wheel brakes" by "Sam" "One wheel locks on gravel"` in its place. If you had to settle something yourself to carry on,
leave out `by` and say what you turned down: the review then asks about it.

## The review

    gusset review DESIGN [out.md]

It runs everything there is, afresh: the brief, the fit, each joint through its travel, every calc sheet, structural model and solid. Then it lists what a person must
answer: the open questions, the guesses in the structural models, and the parts that nothing has judged. `gusset view` shows the brief beside the model.

`gusset review DESIGN --against OLDER` puts it beside an earlier copy. It lists each limit that got `LOOSER`, what now fails and what moved. If you loosen one, tell whoever set it. It also tells which parts came apart, touch now or have another gap; `gusset fit DESIGN --against OLDER` tells only that.

## The report

People read the report, not the files, so its figures have to come from the files. Write it as `report.md` in the design's folder, with each figure in curly brackets, and then `gusset report DESIGN out.md` works them all out:

```md
It weighs {weight() as lb}. The bar holds {solved(bar).factor} times the load, and the bracket {tested(bracket).factor} times.

{review}
```

A figure is anything that a calc sheet can say: `{sums.load}`, `{frame.rail_long}`, `{solved(arm, lug).force as lb}`. `tested(NAME)` has the `.factor` and `.stress` that NAME.stress found. `{review}`, on a line of its own, is the
list of checks. A number typed into the text stays as it is when the design changes, so type only what the design doesn't know.

It can only check what's written down. So before you call a design ready, go through the list below, and write an `open` line for each that hasn't been settled.

- **What isn't here?** Fasteners, wiring, hoses, guards, stops, and whatever connects two things that are drawn side by side.
- **Can it be made, put together and taken apart?** In what order, and does a hand or a wrench reach?
- **What if it's used wrongly,** or one part breaks, or comes loose?
- **What if it stalls or jams?** Whatever drives it then pushes as hard as it can, and all of that goes into the part that's stuck.
- **Which bought parts did someone measure,** and which came from a data sheet or a guess?
