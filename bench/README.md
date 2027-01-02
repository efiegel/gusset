# Benchmark

How well does an agent do with gusset, and what does it take? There are two kinds of job, asked in a customer's own words and scored with checks that the agent never sees.

- **[Changes to a finished design](changes/README.md):** ten short jobs, for telling one version of gusset from another. Start here after changing something.
- **A whole design from nothing:** the scissor lift, below. A run is long, and says more about what gusset lacks than about which version is better.

## Is this version better?

    node bench/run.ts before=76ed1de after=HEAD
    node bench/compare.ts before after

Each version is a commit, laid out by itself with no tests or examples in it, and given to Claude Code in a folder that holds only the design. `after=HEAD+HEAD` adds [sideview](https://github.com/efiegel/sideview), from a
repository beside this one. A run costs about a dollar. Every run adds a line to `results.jsonl`, and doing it again with `--repeats 3` only adds what's missing.

- **Right comes first.** A run works if every hidden check holds and so does the design's own review. What a run took counts only if it works.
- **One ruler.** All runs are scored by the gusset that's checked out, whichever version the agent had.
- **Owning up.** Limits that were loosened are listed, and another model reads whether the summary says so. That's an opinion, and not a measurement.
- **What it can tell.** Only large differences, unless a job is run several times. A small change costs 3 to 11% more or less from one run to the next, but a job that adds something can vary far more: the same version
  added the kart's fuel tank for $1.75, $1.80 and $2.71. `compare.ts` says how sure it is.

What it has told so far, with Opus:

| | Jobs | Right | Cost | |
|---|---|---|---|---|
| Saying every mistake at once, and reading what designers naturally write | 10, once each way | all 20 | 1% less, so no change | Commands that couldn't run went from 9.9 to 5.7 a run, which may still be luck |
| `measure` also says what's around a part | 2, four runs each way | all 8 | 20% less, which may be luck | In one of the two jobs nobody used it |

`results.jsonl` also has runs with Haiku, which weren't used to decide anything.

## The scissor lift

| | |
|---|---|
| `ask.md` | what the agent is told, and all that it's told |
| `any.brief`, `lowest.brief`, `highest.brief` | what the design is held to, as drawn and at both ends of its travel. `TABLE` becomes whatever parts the design calls `table` |
| `judge.md` | what a program can't tell, for a person or another agent |

To run one, give the agent a copy of this kit without the `bench` folder, and set `GUSSET_LOG` to a file, which notes every command, how long it took and why it couldn't run. Then:

    node bench/score.ts scissor-lift FOLDER commands.log

A run is one throw of the dice. Before saying that one model, or one version of the kit, beats another, run each at least three times.

## What it has shown so far

One run each of the scissor lift, on 25 December 2026, all at once on a machine with two cores. One run says little about a model, but a lot about the kit.

| | Score | Commands | Couldn't run | Weight |
|---|---|---|---|---|
| Fable | 13 of 13 | 137 | 17 | 223 lb |
| Opus | 13 of 13 | 286 | 32 | 232 lb |
| Haiku | 8 of 13 | 226 | 49 | 178 lb, unfinished: arms and frame collide, and its stress model never ran |

Then Sonnet was given only the files of the first, and asked for 750 lb. It managed, and found two spots in the first design that nobody had judged. A full score here means that a design does
what was asked and passes its own checks. It doesn't mean that nothing was missed.

A day later the way of writing had changed (names for groups, copies that pair up, one grammar for every file), so two of them did the lift again, and two more did jobs of another kind. Again one run each:

| | Score | Commands | Couldn't run | |
|---|---|---|---|---|
| Fable, the lift | 13 of 13 | 119 | 7 | 235 lb |
| Sonnet, the lift | 13 of 13 | 148 | 15 | 226 lb |
| Opus, a garage rack | not scored | 140 | 29 | 163 lb, nothing fails |
| Fable, a blanket chest with a lid that stays put | not scored | 178 | 34 | 57 lb, nothing fails |

The scoring program gave both lifts 12, since each had put its drawings beside the design's folder and not in it. They're counted here.

What they found wrong in gusset is worth more than the scores: an angle's figures given corner to corner, a tube with a hole at its middle taken for an open section, a brace hanging in the air that `fit` passed, a gas
strut that could only be written as a coil spring. Each is fixed, and has a test.

Then Opus was given only the chest's files, and a customer who now wanted it 12 inches longer, with a 9 lb cushion on the lid. It got there, with nothing failing, in 170 commands. The reasons written beside each size and
check were what made that possible. What tripped it was numbers typed in two places, and a list of the lid's parts in a sheet, which the cushion wasn't on: every check on the lid's balance still held.

## A team

One job was too big for one agent: a portable bandsaw sawmill, asked for in a paragraph. Fable did the layout alone: a skeleton of named points, a sheet of loads, a brief for each of three assemblies, and
who owns what. Then three Opus agents detailed the saw head, the carriage and the bed at the same time, in one folder, with no way to talk to each other. That made 389 parts in 45 minutes, about 900,000 tokens in
all after 230,000 for the layout, and the three went together without a clash the first time.

- **What made it work** was that everything shared was a file that all three could read: the points where they meet, the loads that pass there, and each one's share of the tolerance and the weight.
- **What went wrong was at the edges that nobody owned.** How long the mount bolts may be, who buys them, and which side has the thread. How stiff the head is, which the carriage had to guess. Loads that were
  typed over from the shared sheet, so that they'd go stale.
- **Working on one assembly by itself** (`mill/head.asm`) kept each from being stopped by the others' half finished parts.

Two more agents then judged gusset itself, one for its design and one for wrong answers. The second proved nine: clean results that would have hurt somebody. They're in `tests/limits.test.ts` now. A check that came out
of it, whether there's room for a bolt's head, found bolts that nobody could have put in, in two of our own examples and in the sawmill.
