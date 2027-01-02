# Changes to a finished design

Each folder is one job: a design that exists (`start` in `case.json`), what its owner now wants (`ask.md`), and the checks that say whether they got it (`hidden.*`). The hidden checks are
the design's own first brief with the new wish in it, so an agent can't pass by loosening a limit. The agent sees `ask.md`, then `all.md`, and never the rest.

`start` is a folder at a commit, so that a job stays the same when the example changes.

- **Small changes,** a few lines each: `gear-ratio`, `tall-bench`, `heavier-lift`, `narrow-kart`, `stronger-bracket`, `tighter-stow`. They show what it takes to understand a design and keep it right.
- **Something new on it,** with parts and sums of its own: `add-shelf`, `add-swing`, `add-motor`, `add-tank`. Most mistakes in writing gusset's files are made here. Each says what to call the new part, so that the checks can find it.
