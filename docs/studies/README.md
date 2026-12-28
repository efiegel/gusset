# Two comparisons

[text-to-cad](https://github.com/earthtojake/text-to-cad) is an open-source toolkit that also lets AI agents design real parts. It works in Python, with build123d. We compared it with gusset twice, on whole jobs. gusset came
out behind in the first and ahead in the second. Each was one run, so read them as two worked examples, and not as proof that either tool is better.

In both, the same AI model did the work with each toolkit, on the same request and in a clean workspace. Another agent then judged the results from the drawings, the reports and the STEP files, with the toolkits' names taken out.
It worked out the loads and stresses again for itself.

## 1. A cargo carrier, in one go

One agent designed a folding cargo carrier for a trailer hitch, from the request to the finished drawings and strength report, with no one to ask.

| | gusset | text-to-cad |
|---|---|---|
| Score, out of 100 | 91 | **95** |
| Time | 38 min | **22 min** |
| Cost, at API prices | $11.59 | **$5.76** |

Both carriers held under loads that neither agent had been told about. text-to-cad did the job sooner and for half the money. That's probably because models already know Python, and had to learn gusset's language first. The agent also wrote a strength
analysis of its own, and it was right.

## 2. A motorcycle lift, with changes along the way

Real projects rarely go from request to drawings in one sitting, so the second job was passed from one agent to the next, with nothing carried over but the files:

1. An agent sketched some layouts, and an agent playing the customer picked one.
2. A new agent worked out the details, drawings and report.
3. The customer asked for a change: a panel under the back wheel that lifts out. Another new agent made it.
4. Someone who had only the report, and an engineer who took over the files, each answered six questions about the design.

This is some of what the customer asked for, and the two answers:

> I work on motorcycles in my garage, and my knees are done with the floor. I want a lift table: I roll a bike on, raise it, and work on it standing up. [...] It lifts a 600 lb motorcycle, strapped upright. [...] I raise it with a screw
> that I turn with my cordless drill. [...] A lock holds it up by itself. [...] It's steel, and I make it at home.

| gusset | text-to-cad |
|---|---|
| ![A blue platform held between four posts, with a screw at each](lift-gusset.jpg) | ![A platform on swinging arms, held up by two red props](lift-text-to-cad.jpg) |
| ![The same, lowered, with a ramp](lift-gusset-down.jpg) | ![The same, folded flat](lift-text-to-cad-down.jpg) |

The pictures are the agents' own.

| | gusset | text-to-cad |
|---|---|---|
| Score, out of 100 | **88** | 79 |
| Strength, out of 30 | **30** | 23 |
| Does what the customer wants, out of 20 | 16 | **17** |
| Tells the truth about itself, out of 15 | 10 | 10 |
| Can be built, out of 10 | 8 | 8 |
| Says what the change affected, out of 5 | **5** | 4 |
| The reader's and the engineer's answers, out of 20 | **19** | 17 |
| Time for the three design stages | **62 min** | 107 min |
| Cost of the same, at API prices | **$20.35** | $28.15 |

What to know before you quote that:

- **They're different machines,** since each customer picked from different layouts. Four posts carry a bike more simply than swinging arms do. Seven of the nine points came from one beam in the arms, at 1.3 times its load.
- **gusset's design had a serious mistake in it.** If one corner jams, its screw can break the box around the nut. The report said that it shouldn't, because it had only worked that out for middling grease. With good grease,
  the box holds 0.77 times the force. The friction was in the design as a range, but its middle was typed in by hand for that check, so nothing noticed.
- **One limit was relaxed quietly.** After the change, a check at 1.5 no longer held. The agent lowered it to 1.45, and told nobody but the file.
- **Much of the time gap is waiting.** text-to-cad's agents waited about 37 minutes for their commands, some of it for a build that hung and a mesher that failed, and gusset's about 9.
- **gusset's own drawings weren't used.** Its agents didn't think that a home builder could work from them, and wrote a script for theirs.

## What the agents said

Afterwards, the four agents who had done the details and the change each tried the other toolkit on their own design, without being told whose it was. What they'd keep from either was much the same: one place for every number, one analysis of the whole structure, one command that
checks everything again, and drawings that come from the model. One who had used text-to-cad rebuilt their lift's structure in gusset in about a minute, and it matched the solver that they'd written.

## What we changed

These are in gusset now, and neither job has been run again since.

- `review --against` says when a limit has become looser, what now fails, and which hand checks should have moved but didn't.
- The stress test works on any one of several copies, where it sits. That's what the agent couldn't do when it typed in the load.
- A review asks about a load that was typed into a stress test when a structural model could supply it.
- `gusset report` fills in a report's figures from the design, so they can't fall behind it.
- Parts can be meant to meet, as the lift's locks do, and still pass the review.
- `--json` lets a script read what the commands find.

Drawings that a home builder could work from are [next](../../PLAN.md).
