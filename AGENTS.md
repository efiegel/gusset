# gusset

**Asked to design something?** Run `gusset guide` and follow it. Put each design in a folder of its own under `designs/`, unless you're told where. You don't need to read or
change the code here.

If `gusset` isn't found, run `npm install && npm link` in this folder, once. (`npm install -g gusset` gets the published version, not the code here.) If linking isn't allowed, `node src/cli.ts` does the same job from here.

# Working on this code

- **The text file is the only source of a design.** Solids, meshes and drawings are worked out from it, so change the file and make them again. Only the engine knows where a face is: ask it, and never work it out again.
- **Arrows go one way:** `language` → `geometry` → `assembly` → `design.ts` → `solid`, `calc`, `fem`, `drawing` → `review` → `view` → `commands`. `language` has no engine in
  it, and only `geometry` and `assembly/clash.ts` talk to OpenCascade.
- **What others may rely on** is the commands, their exit codes, the kinds of file and the `--json` files. Anything in `src/` can change, so nobody outside should import it.
- **Commands hold no engineering.** They read words, call a function and print. A command ends by returning 0 (fine) or 2 (something fails), or by `quit()` (couldn't run).
- **A mistake in someone's design is a `Fault`** with its line, what's wrong, and what was probably meant. `Mistakes` tries every line, so that all of them are said at once: each one that isn't costs its designer another run.
- **Add only what a real design needed.** A new word goes in the guide for its kind of file, and stays short. The tests run the guides' examples.
- **A formula goes in `handbook/`, not in the code,** unless it needs the geometry. And only once more than one design has needed it: until then it lives in the design's own folder.
- **Keep it quick.** A build that's been done before takes milliseconds: shapes, meshes, clashes and gaps are cached by what made them (`src/cache.ts`). If you change how
  something is worked out, make sure that its file is in the list there. Solved models have a list of their own, in `src/fem/answers.ts`.
- **Say what a result rests on, beside the result.** People quote the headline and lose the footnote.

| | |
|---|---|
| `src/language/` | text to a recipe. Every kind of file goes through `reader.ts` (words to sums and names) and `parse.ts` (its statements), and `units.ts` has every unit |
| `src/geometry/` | a recipe to a solid, its mesh, and where each face came from |
| `src/assembly/` | where every part sits, what clashes, and what to buy and cut |
| `src/design.ts` | opens a folder and builds it: start here |
| `src/fem/` | a structural model: `read` the text, `model` it (`places`, `joints`, `loads` and `pieces` are its steps), `solve`, then `stress` for the answers and `report` for what `fem` prints. `solid` takes one part's loads from it (`handed`) to `src/solid`. Its readme says how, and why |
| `src/solid/` | the solver for solid parts. It knows nothing of designs or files, only a shape and its loads, so it could stand alone. Its readme says how it works |
| `src/calc/` | sums with units, for every kind of file: `sums` works them out, `guess` has their ends, `balance` free bodies, `rules` the handbook's formulas, `ride` springs, and `calc` a whole sheet or brief |
| `handbook/` | formulas, tables, materials and bought parts. A new one needs a source, and a formula also where it holds, and an example that was worked out another way |
| `src/review/` | the brief, and everything else run at once |
| `src/handbook/` `drawing/` `view/` `commands/` | as they sound. `view/page.html`, `panel.js`, `scene.js` and `real.js` run in the browser, which is why they're the only JavaScript here |
| `solver/` | Rust: numbers in, numbers out. Its readme says how to build it |
| `validation/` | how the solid solver was checked: classic cases, 124 real parts, and CalculiX. If you change `src/solid`, run `node validation/known.ts` |
| `bench/` | jobs for agents, to tell whether one version of gusset serves them better than another. Its readme says how |
| `tests/` | textbook answers, published tests, and real designs against what an earlier, separate program said about them. A new case goes in the file whose first line fits it |

Run `npm test` (a few minutes, most of it on solid parts) and `npm run types`. There's nothing to compile here: Node runs the TypeScript as it is, so a change works at once.
It won't run TypeScript from an installed package, so `npm pack` and `npm publish` first compile `src/` to `dist/` (`prepack`), and `bin/gusset.js` runs whichever is there. The compiler changes `.ts` to `.js`
only in imports, so a path to a source file in a string takes its ending from `import.meta.url`.
