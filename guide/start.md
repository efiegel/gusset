# gusset

A design is a folder of plain text: one file for each part, one for how they go together, and, if it matters, one for the loads. Commands build it, check it
and draw it. The text is the only source: change it, and everything else follows.

    gusset new bracket           a small design to change
    gusset build bracket         sizes, weights, and what's wrong
    gusset check bracket         do any parts share room?
    gusset calc bracket          sums by hand, before there's a design or beside one (needs a .calc file)
    gusset fem bracket           does it hold? (needs a .fem file)
    gusset test bracket          how high does one solid part's stress peak? (needs a .test file)
    gusset render bracket a.png  look at it
    gusset view bracket a.html   a page to review it on
    gusset review bracket        run all of that, and say what still fails and what's still open
    gusset parts bracket         what to buy, and what to cut
    gusset help                  everything else

Guides: `gusset guide language`, about two pages, before you write a part. `gusset guide stress` before you write a `.fem`, and `gusset guide solid` for a part that
a beam or a plate can't stand for. `gusset guide calc` for sizing something with a few sums before you draw it. `gusset guide review` first of all for anything with many parts: it says how to lay one out. `gusset guide motion` only
if someone asks how a mechanism moves.

## What helps

- **As much detail as was asked for.** A first idea is plain tubes, plates and blocks, sized for the loads. Bolts and other hardware are chosen, not drawn,
  unless the fit depends on them. Leave out motion, fatigue, welds, bought parts' ratings and tolerances unless they're asked for.
- **Give each size that matters its reason,** in quotes. It shows on the review page, and it's what the next person will ask.
- **Put the sizes that several parts share in the assembly,** and pass them down. If many parts hang on the same few points, keep those in a part of their own that
  has frames and no solid: a skeleton. It's optional.
- **Meet at named frames,** in the assembly and in the `.fem` file, not at typed coordinates. Then a changed size carries everything with it.
- **Look at it.** Render it from two sides after each real change. A number won't tell you that a part is upside down.
- **Say what a result rests on.** These are estimates, not proof. Report the guesses, what wasn't judged, and what a person should check, beside the headline.
- If it holds a person's weight, is for a child, or could badly hurt someone, have someone who didn't design it look for how it would.
