# What's next

In this order, and only when a design asks for it. Three whole builds showed what was missing so far: `examples/kart` (a vehicle), `examples/crane` (a structure) and `examples/reducer` (a machine).

A rule for sorting new ideas: **if it needs the geometry, it goes in the code. If it's a formula, it goes in the handbook,** once more than one design has needed it.

1. **Several placed parts as one solid,** to test a welded corner or a bolted end plate in one go. Blocks in a stress model are rigid, so ribs and thick plates now share a load too evenly.
2. **Anchors in concrete.** A support says what each must hold, and nothing judges it.
3. **STEP files in,** for bought parts. They're drawn by hand from data sheets now, which is where a layout is most likely to be wrong. The faces would have no names, so mostly for fit.
4. **DXF out,** for laser and water jet, and 3MF for printing.
5. **Natural frequencies,** for something that turns or gets shaken. The solver already has the stiffness; it needs the mass. `sag_shake` in the handbook does for one lump.
6. **Fatigue at a solid part's peak,** for a shaft's shoulder or a lug. The handbook does shafts by hand.
7. **Solid stress on the review page.** For now it's a picture: `gusset test ... --picture`.
8. **Quicker stress runs.** Most of the time goes into solving each guess at both ends, one after another. They could run side by side.

Then, for things that go in water: pressure on a face in a solid test, shells that buckle under it, and what a design displaces and where that lifts it.

`src/solid` could be a package of its own, since it knows nothing of designs. Wait until its front door has held still for a while, and someone else wants it.

Break up `prepare` in `src/strength/model.js` and `run` in `src/drawing/drawing.js` when they next need real work: they're long. The `.js` files came from an earlier
version and have no types yet.

Not planned: modeled threads, lofts, text, gear teeth, sheet metal, plugins, settings, a library of standards. A bolted joint solved as it really is, with preload, prying and slip, isn't either: the
guesses would be larger than what it told you.
