# What's next

In this order, and only when a design asks for it. Three whole builds showed what was missing so far: `examples/kart` (a vehicle), `examples/crane` (a structure) and `examples/reducer` (a machine). `bench/` holds a job to give an agent, and what its runs have shown.

A rule for sorting new ideas: **if it needs the geometry, it goes in the code. If it's a formula, it goes in the handbook,** once more than one design has needed it.

1. **Anchors in concrete.** A support says what each must hold, and nothing judges it.
2. **STEP files in,** for bought parts. They're drawn by hand from data sheets now, which is where a layout is most likely to be wrong. The faces would have no names, so mostly for fit.
3. **Fatigue at a solid part's peak,** for a shaft's shoulder or a lug. The handbook does shafts by hand.
4. **Solid stress on the review page.** For now it's a picture: `gusset solid ... --picture`.
5. **Ratings for what's bought again and again:** Acme screws and nuts, thrust and flange bearings, chain, belts and pulleys, hubs. Every designer in the benchmark went looking for them, and typed them from memory. Only from makers' sheets.
6. **3MF out,** for printing.

Then, for things that go in water: pressure on a face in a solid test, shells that buckle under it, and what a design displaces and where that lifts it.

`src/solid` could be a package of its own, since it knows nothing of designs. Wait until its front door has held still for a while, and someone else wants it.

**Asked for once so far,** by designers in the trials:
- a strap that only pulls, as X bracing has. It would go in `src/fem/joints.js`, beside `bears`
- `section("L", leg, leg, thick)` from sizes, so that `need` can try a thicker one
- lengths to buy, from the stick or sheet that stock comes in
- figures from a sheet, filled in where an `open` line or a report quotes them
- a piano hinge as a line in the stress model, and not one point

**Smaller things:** a solid of several pieces is judged by the weakest one's strength, wherever its peak is. A stress model can't `use` another, so an assembly that's in two models says how it's joined twice.

Break up `run` in `src/drawing/drawing.js` when it next needs real work: it's long. The `.js` files came from an earlier
version and have no types yet.

Not planned: modeled threads, lofts, text, gear teeth, plugins, settings, a library of standards. A bolted joint solved as it really is, with preload, prying and slip, isn't either: the
guesses would be larger than what it told you.
