# Layouts and reviews

Something with many parts starts with a layout: where everything goes, before any of it is designed. A layout isn't a separate kind of thing here. It's the same
folder, early on, and it turns into the finished design part by part.

## Laying it out

1. **Say what it has to do,** in a `.brief`. Write it first. It's what every later choice is held against.
2. **Put the few points that everything hangs on in a skeleton:** axles, pivots, where the load comes in, the floor.
3. **Stand in for what you don't design.** Bought parts as plain blocks with their real `mass` and mounting holes. People, loads and room to keep clear as parts that
   say `stands for "a large driver, 1.88 m"`: they show, they weigh in the brief, and `check` keeps other parts out of them, but they're never drawn, listed or built.
4. **Rough parts next,** sized by a stress model (`gusset guide stress`). Then `gusset review`, and put right what it finds, before you add detail.
5. **Before any detail, hold it against two things.** One is how the person will use it: a new limit on size, or an extra step for every piece, is theirs to accept, so ask. The other is
   one that you can buy. If yours weighs three times as much, some guess is probably three times too careful.
6. **Detail, and review again.** Moving one thing upsets another. In `examples/kart`, the first review found too little weight on the front wheels. Moving the driver forward fixed
   that and overloaded the frame, which then needed bigger tubes.
7. **Before a big change, copy the folder.** Afterwards, `gusset against FOLDER COPY` shows what grew, which limits moved and which questions went away. Show the person that page before you
   draw anything: a design that got four times heavier, or a question that closed without their answer, is a decision that they haven't made yet.

## The brief

`NAME.brief`, beside the design. Give each check its reason.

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
| `low()`, `high()`, `wide()`, `deep()`, `tall()` | Lowest and highest point, and the overall size along x, y and z |
| `distance(axle.middle, skeleton.pivot)` | Between two named points |
| `wheelbase` | Any size in the main file. `let` works anything else out |

`open` is a question that no figure can answer. Leave it there until someone has, and then put the answer in a `check`, or in a size's reason, and delete it. Use it freely: a gap that's written down is one that somebody can close.

## The review

    gusset review FOLDER [out.md]

It runs everything there is, afresh: the brief, clashes, each joint through its travel, every stress model, solid test and motion study. Then it lists what a person must
answer: the open questions, the guesses in the stress models, and the parts that nothing has judged. `gusset view` shows the brief beside the model.

It can only check what's written down. So before you call a design ready, go through the list below, and write an `open` line for each that hasn't been settled.

- **What isn't here?** Fasteners, wiring, hoses, guards, stops, and whatever connects two things that are drawn side by side.
- **Can it be made, put together and taken apart?** In what order, and does a hand or a wrench reach?
- **What if it's used wrongly,** or one part breaks, or comes loose?
- **Which bought parts did someone measure,** and which came from a data sheet or a guess?
