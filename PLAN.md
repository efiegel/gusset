# What's next

In this order, and only when a design asks for it. What was missing so far showed up in whole builds.

A rule for sorting new ideas: **if it needs the geometry, it goes in the code. If it's a formula, it goes in the handbook,** once more than one design has needed it.

1. **Drawings that a home builder could work from.** The views and sizes are right, but every designer in the trials ended up drawing their own: an exploded view, what to cut and drill in order, and only the sizes that matter at each step.
2. **`fit --against OLDER`,** for changing a design that exists: which parts came apart, now touch, or have a different gap. `fit` finds clashes, but says nothing when a joint opens. Three agents who widened the drum sander worked that out with `measure`, 194 to 2,493 times each, and took
   4 to 11.5 minutes. Three with a prototype used `measure` once between them, and took 4.6 to 5.3. That's one job, so try it on another.
3. **Anchors in concrete.** A support says what each must hold, and nothing judges it.
4. **STEP files in,** for bought parts. They're drawn by hand from data sheets now, which is where a layout is most likely to be wrong. The faces would have no names, so mostly for fit.
5. **Tolerances that add up.** A drawing shows the ones that a note gives, and nothing works out what a chain of parts comes to at its worst.
6. **Fatigue at a solid part's peak,** for a shaft's shoulder or a lug. The handbook does shafts by hand.
7. **Ratings for what's bought again and again:** Acme screws and nuts, thrust and flange bearings, chain, belts and pulleys, hubs. Every designer in the benchmark went looking for them, and typed them from memory. Only from makers' sheets.
8. **3MF out,** for printing.

Then, for things that go in water: pressure on a face in a solid test, shells that buckle under it, and what a design displaces and where that lifts it.

`src/solid` could be a package of its own, since it knows nothing of designs. Wait until its front door has held still for a while, and someone else wants it.

**Asked for once so far,** by designers in the trials:
- `weight()` and `center()` of all that a joint moves, so that something new on a lid can't be left out of its sums
- a strap that only pulls, as X bracing has. One was built to see whether a newcomer could, in about 135 lines, starting at `bears` in `src/fem/joints.ts`
- `section("L", leg, leg, thick)` from sizes, so that `need` can try a thicker one
- lengths to buy, from the stick or sheet that stock comes in
- a piano hinge as a line in the structural model, and not one point
- spruce as a material, and what a lag screw holds sideways: the handbook has only its pull
- `solved().support` as a range over the guesses, and not only the worst

**Smaller things:** a solid of several pieces is judged by the weakest one's strength, wherever its peak is. A structural model can't `use` another, so an assembly that's in two models says how it's joined twice.

**First to do when the code itself needs work:** break up the two longest functions, `run` in `src/drawing/drawing.ts` and in `src/commands/fem.ts`.

Not planned: a search over several sizes at once, or for the lightest design. `need` answers for one, and `--set` makes the loop round the rest a few lines of anyone's own script. Nor modeled threads, lofts, text, gear teeth, plugins, settings, a library of standards. A bolted joint solved as it really is, with preload, prying and slip, isn't either: the
guesses would be larger than what it told you.
