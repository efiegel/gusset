# What's next

In this order, and only when a design asks for it.

1. **Solid stress, for one part.** `gusset isolate` already writes the loads and faces (`NAME.test`). First connect a solver that exists, CalculiX with Gmsh for the mesh, as
   something you install only if you want it. Write our own in Rust if that install turns out to put people off, and use CalculiX to check it. Give `.test` files the same look as `.fem` files.
2. **Several placed parts as one solid,** to test a welded frame in one go.
3. **STEP files in,** for bought parts. They'd have faces with no names, so mostly for fit.
4. **DXF out,** for laser and water jet, and 3MF for printing.
5. **Quicker stress runs.** Most of the time goes into solving each guess at both ends, one after another. They could run side by side.

Break up `prepare` in `src/strength/model.js` and `run` in `src/drawing/drawing.js` when they next need real work: they're long. The `.js` files came from an earlier
version and have no types yet.

Not planned: modeled threads, lofts, text, gears, sheet metal, plugins, settings.
