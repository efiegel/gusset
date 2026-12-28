# gusset

A design is a folder of plain text: one file for each part, one for how they go together, and, if it matters, one for the loads. Commands build it, check it
and draw it. The text is the only source: change it, and everything else follows.

    gusset new bracket           a small design to change
    gusset build bracket         what's wrong, sizes and weights
    gusset render bracket a.png  look at it
    gusset fit bracket           do any parts share room, and do the bolts fit?
    gusset calc bracket          sums by hand (NAME.calc)
    gusset fem bracket           does the whole structure hold, as beams, plates and joints? (NAME.fem)
    gusset stress bracket        how high does the stress peak in one part, at a hole or a fillet? (NAME.stress)
    gusset review bracket        run all of that, and say what still fails and what's still open
    gusset help                  everything else

| File | Starts with | Holds |
|---|---|---|
| `.part` `.weld` `.asm` | `part "..."`, `weldment "..."`, `assembly "..."` | one piece, pieces welded together, and what goes where |
| `.brief` | `brief "..."` | what it has to do: checks on the real parts, questions, decisions |
| `.calc` | `calc "..."` | hand sums: loads, free bodies, formulas |
| `.fem` | `fem "..."` | the whole structure as beams, plates and joints |
| `.stress` | `stress "..."` | one part's own shape, under the loads that the `.fem` found |
| `.handbook` | `handbook "..."` | what you add to the built-in handbook: materials, bought parts and formulas |

Read a guide when you need it, with `gusset guide NAME`: `language` before you write a part, and `review` first for anything with many parts, since it says how to lay one out. Then `calc`, `fem`, `stress`,
and `fatigue` for welds, bought parts' ratings and fatigue.

## The same in every file

- **One statement to a line.** It runs on while a bracket is open. Indented lines belong to the line above. `//` starts a comment. Any line can end with its reason in quotes.
- **Names.** `frame.rail` is a piece of `frame`, and `frame` is everything in it. `legs` is every copy, `legs[2]` one, `legs[0..3]` four. `rail_*` is all that start so. Commas list, and `except` leaves out all that follows it: `rail, screws except
  screws[2], screws[6]`. The same goes for `--only` and other options.
- **A design that's one file goes by `main`:** `idealize main as beam`, `main.tip`.
- **A group's point is each one's own.** `connect stops to dials at stops.tail` joins each stop at its own tail.
- **Units** follow a number: `3/4 in`, `15 deg`, `200 lb`, `36 ksi`. A bare number is a length in the file's units where a length is wanted, and a plain number anywhere else. A file without a `units` line counts as `main` does.
  Where a force is wanted, a mass means its weight.
- **Places** come after `at`: a named point (`arm.tip`, or `arm.tip + [0, 0, 20]` in its own directions), a side (`top bottom left right front back middle`), or a point in the axes of the assembly that the file is about.
- **Directions** are `x`, `-y`, `up`, `left` and so on, or a list. x is to the right, y to the back, and z up.
- **Checks:** `check SUM < LIMIT "why"`, with `>`, `within 3..5 mm` or `outside`. Then `when raised`, for one of the assembly's poses, or `through swing`, for a joint's whole travel.
- **What nobody knows** is `let push = guess 300..800 lb "why"`. Both ends are tried, and every check says if it hangs on it. Another file reads it as `sums.push`, with both ends.

## What helps

- **As much detail as was asked for.** A first idea is plain tubes, plates and blocks, sized for the loads. Bolts and other hardware are chosen, not drawn,
  unless the fit depends on them. Leave out motion, fatigue, welds, bought parts' ratings and tolerances unless they're asked for.
- **Give each size that matters its reason,** in quotes. It shows on the review page, and it's what the next person will ask.
- **Put the sizes that several parts share in the assembly,** and pass them down. If many parts hang on the same few points, keep those in a part of their own that
  has frames and no solid: a skeleton. It's optional.
- **Meet at named frames,** in every file, not at typed coordinates. And read a figure from the file that worked it out: don't copy it. Then a changed size carries everything with it.
- **Look at it.** Render it from two sides after each real change. A number won't tell you that a part is upside down.
- **For a script,** `measure`, `parts`, `fit`, `calc`, `fem` and `review` take `--json out.json`. Each file starts with `gusset` (the format's number), `title`, `units` (mm, g, N, MPa and degrees, whatever the design uses) and `ok`,
  which is false when the command ends with 2. A sum in `calc` has its value as printed and as `si`: in m, kg, s, N and Pa, or both ends if it hangs on a guess.
- **Say what a result rests on.** These are estimates, not proof. Report the guesses, what wasn't judged, and what a person should check, beside the headline.
- If it holds a person's weight, is for a child, or could badly hurt someone, have someone who didn't design it look for how it would.
