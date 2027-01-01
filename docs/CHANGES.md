# What changed

This is for people who use Sysprose and take the next version. It lists what you will notice. First what is new since 31 December 2026, then
what was new in the version of 31 December.

# Since the version of 31 December 2026

**In short.** A model loads fast again, and the longest pause after an edit is short again. Five known wrong
answers are "undecided" now. No right answer was lost where we counted.

## Speed

Measured on one PC, in turn with the versions before, as the median of five rounds (load average 0.7 to 2.0 on 16 processors; `consistency`:
three rounds). The first three figures of 31 December are from three rounds
earlier the same day, at a load average of 1.8 to 2.7.

| | 29 December | 31 December | now |
|---|---|---|---|
| a model of about 3,900 elements loads in | 823 ms | 1,362 ms | 699 ms |
| the longest pause after an edit | 73 ms | 176 ms | 56 ms |
| the edit itself | 16 ms | 52 ms | 43 ms |
| `consistency` on a model with 180 places (30 wholes of 6 parts each, and 6 requirements) | 0.1 s | 9.1 s | 6.7 s |
| `consistency` on the drone swarm | 0.7 s | 5.2 s | 4.4 s |

The notes of 31 December named 22 s "with 180 parts" and 37 s "with another". Both were the same model, the one with 180 places, measured on a PC that
was busy with other work. The version of 29 December is faster there because it asks far less: 2 questions in place of 196.

## Answers that were wrong and are "undecided" now

- Solve said "feasible" where a strict limit on a curved quantity holds by the rounding alone: `x * x > 25.0` and `x * x <= 25.0`.
- Solve said "not feasible" where only a part that need not be there (`[0..1]`) contradicts itself.
- `verify` said "proved" by a `bind` between two parts of a package that is written in a `part def` nothing is of.
- `check` called a limit "satisfied" for a type at its default, where a binding of that type gives the feature a number that is not known. A
  part that has the number has its own row, as before.
- Two references that may be one thing, each with another number, kept both numbers, where one is chosen by a condition
  (`ref part r1 : Lamp = if amp > 0.0 ? lamp else two { … }`) and the other is given with a cast and a body.

## What we counted

7,441 small models drawn at random, each asked with this version and with that of 31 December: 63,528 definite answers, none of them another
word than before, and no crash. Readers written from the standard alone reported one of them as wrong, in both versions alike; a
reviewer who did not write the change read that model and found the answer right, and the reader mistaken. Another 7,436
models, drawn before the last correction to Solve, gave 65,318 definite answers and no loss either; 44 were reported there, in 13 models, and a
reviewer who did not write the change found the answer wrong in two of these, the first two below.

The 63,528 are the rows from `verify` to the values of features; the last two rows stand beside them. Another 2,063 definite answers were
given that no reader could judge.

| Command | Definite answers | Right answers that are undecided now |
|---|---|---|
| `verify` | 5,830 | 0 |
| `check` | 11,509 | 0 |
| `consistency` | 970, and 997 with `--with-values` | 0 |
| `bounds` | 11,475 | 0 |
| `refine` | 1,051 | 0 |
| `variability` | 823 | 0 |
| `reach` | 16,449 | 0 |
| `check-behaviour` | 1,478 | 0 |
| `simulate` | 3,668 | 0 |
| the values of features | 9,278 | 0 |
| `fault-tree`, `contracts --compose` | 1,216 and 207 | 0 |
| Solve, of 549 model files taken one by one | 467 | 0 |

## Known wrong answers

They are rare, and the version of 31 December has them too:

- `verify` can say "refuted" of a constraint over several parts (`ws->forAll {in w : W; w.m <= 2.0}`) at a default that other assertions of
  the same type rule out. We saw it only where `--free` names that feature; without it the answer is "undecided".
- `bounds --with-requirements` can give an end where a requirement on another part cannot be met at all.
- `verify` can say "proved", and `check` "satisfied", by a default where a binding gives the feature a number that is not known: in a
  requirement on a part, in a constraint inside the nested part, in a part of a package, and by a derived value. A constraint of the type itself is undecided now.
- Solve can say "feasible" where a limit on a curved quantity that is not strict holds by the rounding alone: `x * x <= 0.0` with `x > 0.0`. So
  too with very small numbers, and where large numbers cancel before a division.
- Solve can say "not feasible" where a part `[0..1]` contradicts itself by a binding, by a requirement, or against its type.

# The version of 31 December 2026

This part is for people who used the version of 29 December 2026.
The [user guide](USER-GUIDE.md) says how each thing works.

**In short.** Many answers that were wrong are right now. More questions get the answer "undecided", with a reason. A few models that
passed now fail. If you run the checks in a script, read [Models that passed and may fail now](#models-that-passed-and-may-fail-now).

## Answers that were wrong and are right now

**Numbers**

- Whole numbers are compared exactly. `n = 9007199254740993` with `n <= 9007199254740992` was "proved". It is refuted.
- Five long unit names were read as another kind of quantity. `per` divides by all that follows it.
- A comparison that is closer than the rounding of the calculation is undecided. The rounding decided it before.
- `optimize` stays within the limits. It says when its result is only the best near its starting point.

**Parts and names**

- A value given by `:>>`, `bind` or a reference reaches the part it is given to. A port has the number of its own type.
- A private feature is not inherited. `part def Pump { private attribute p = 3.0; } part a : Pump { constraint c { p <= 4.0 } }` was
  "proved"; the `p` in `c` names nothing.
- A requirement whose subject is itself given a value is asked of that thing.
- `satisfy light by small;` asks the requirement of `small` alone, in `verify`, `consistency` and `bounds` alike. `bounds` used to
  put its limit on every part of the type.
- What a `satisfy` says in its own body counts (`satisfy low by main { attribute :>> top = 13.0 [V]; }`). It was passed over.
- `consistency` no longer finds a design where a binding to a type's value, an enumeration of numbers or a part's own value rules it out.
- `where-used` and `orphans` see names inside formulas, triggers and connections.

**State machines and runs**

- A long chain of steps is walked to its end. After 64 steps the tool stopped, and called the rest unreachable.
- Two transitions leave one state, after 5 s and after 6 s: the state after 6 s is never entered. It was "reachable".
- "At most 40 times" fails where a machine goes round for ever. It passed.
- One event is taken by one region. Where `motor` and `alarm` both wait for `Stop`, one of them takes it, and each possibility is
  followed. Before, both took it at once.
- A state named `final` is a state like another. The end of a machine is `then done`.
- `simulate` stops at an `accept` that nobody answers, and says what it waits for. It called such a run complete.

**Product families, refinement, links**

- Limits in `variability` are read with the values of each configuration.
- `refine` compares the parts' own numbers with the promise.
- A link budget with no limit is not judged. It could be "failed" before.

**Saving**

- Notes stay with what they stand by, a note at the end of a body too.
- A rename, a move or a deletion is followed into imports, formulas, paths and connections. Where that is not possible, you are told.
- A text with a syntax error loses lines when it is saved from the model. The saved file now begins with a note that lists them.

## Answers that are "undecided" now, and what to write

| You wrote | What happens | Write |
|---|---|---|
| `load <= 5.0`, where `load` is given in g, km, min, °C or another unit that is not the SI unit | Undecided: the 5 could mean several things. It was read in SI units, without a word | `load <= 5.0 [kg]` |
| `attribute level : Real := 10.0;` and an action that assigns another value | `verify` gives no proof from the first value | `=` if the value never changes. If it does, ask `check-behaviour` |
| `ref part main : Lamp = if heavy ? left else right;` | Undecided, and the message names `main`. It was judged at the values of the type `Lamp` | a constraint about `left` and one about `right` |
| Two values for one feature, for instance by two bindings | Nothing that reads it is decided. The message names both | one value |
| `state idle; … first idle then busy; first idle accept Stop then halted;` | `halted` is undecided. It was "unreachable". The step to `busy` needs no event, and the standard does not say that it must come before the `Stop` | an event or a guard on the first transition, if `idle` is a state to wait in |
| `require g { subject t = p.tank; }` | A row of its own, undecided | a requirement about `p.tank` with a `satisfy` |
| `flow of Real from pump.rate to tank.inflow;` and a limit on `inflow` | Undecided if the answer before the flow is another one than after it | `bind tank.inflow = pump.rate;` if they are always equal |
| `satisfy low by pump;` where `pump` is not of the type `low` is about | Undecided, with a warning. It was "proved" at the default of the type | a part of that type |
| `satisfy low by Boat::battery;`, a part inside a type | Undecided where boats differ | the part of one boat, `satisfy low by boat.battery;` |
| `constraint ok { … } attribute good : Boolean = ok;` and `good` asserted | `consistency` is undecided. It said "consistent" | `assert constraint ok { … }` |
| `1e400` or `1e-310` | Kept in the file, not calculated with | a number between about 1e-307 and 1e308, in a larger or smaller unit |

**"Proved" and "holds at its default".** A type with `attribute u default 12.0 [V]` passes at 12 V. If a part in the model has 24 V, that is
no proof for the type. `verify` then says `holds-at-default` and names the part. The exit code stays 0. Where the type is `abstract`, a
finding says that a special type may have another value.

## Models that passed and may fail now

`verify` ends with 0 (all proved or held), 1 (something refuted) or 2 (something undecided).

- **Exit 2 in place of 0**: each row of the table above, where the old answer was "proved" or "holds".
- **Exit 1 in place of 0**: where the old answer was wrong, for instance the whole number above. And where one part has a value of its
  own that breaks a requirement: `requirement low` asks at most 14 V of every battery, and `spare` has 24 V. The old version answered
  for the type alone. Now `spare` has a row, `low in spare`, and it is refuted. If only `main` is meant, write `satisfy low by main;`.
- **Exit 2 in place of 0**: where such a part cannot be judged, or where more than 256 parts would have to be asked.
- **`check --strict`** counts warnings as failures. These warnings are new:

| Warning | When |
|---|---|
| `mapper/no-semicolon` | `attribute mass : MassValue = 5 kg;`. That is a mass of 5 and a feature called `kg`. Write `5 [kg]` |
| `mapper/keyword-as-name` | `attribute class;`. Write `'class'` |
| `validation/one-subject` | a requirement or case with two subjects |
| `validation/satisfy-no-requirement` | `satisfy pump by rig;` where `pump` is no requirement |
| `validation/satisfy-subject-type` | `satisfy low by pump;` where `pump` is not of the type `low` is about |
| `validation/target-by-specialisation` (not new, but more often) | a part whose own value breaks a requirement on its type |
| `validation/name-looks-alike` | a name with invisible characters, or with letters of two alphabets that look the same |

- **`check` without `--strict` still ends with 0 for a violated constraint.** That has not changed. Read the new field `verdict`, or use
  `verify`.
- **`reach` still ends with 0.** Its rows can be "undecided" now.
- **Records of evidence** made by the old version stay readable. The old version may refuse records made by this one.
  `evidence-status` says when a record was made by another build.

## New fields in JSON

- Every result has `answer`: `yes`, `no` or `undecided`. `by` says how it was found: `proof`, `calculation`, `default`, `walk`, `structure`
  or `record`. `whyUndecided` has a code and a reason. `answers` counts them and states the question that `yes` answers.
- `check`: `verdict` for each file, with `violated`, `notJudged`, `notAsked` and `onlyWhereGiven`.
- `verify`: the claim `holds-at-default`, with `atDefault`.
- `reach`: `states.undecided` and `transitions.undecided`.
- `simulate`: `clockStep` and `exact`.
- Solve: `severalRoots` marks a value that is one of several. `optimize`: `isProved` and `notes`.
- Evidence: `proofScope.askedBy` says which parts a requirement was asked of. The record is stale once that changes.

The old fields are still there.

## In the app

- Typed text is no longer lost when you change the model with the mouse or in Properties. It goes into the model first, as a step of
  its own that you can undo. A text with a syntax error stays as you typed it.
- Save asks before it replaces another project of the same name, or a newer copy from another tab.
- A word above the canvas says whether your work is saved, and where.
- A save to Google Drive that replaced someone else's says whose, and when.
- A constraint has a field **Formula** in Properties. The checks read what you write there.
- Simulate and Solve no longer remove the rows about your model from Problems. The rows can be reached with the keyboard.
- Shared rooms: the model of the room opens in place of yours, and you are asked first if yours is not saved. A lost connection is
  said within about 15 seconds. Undo in a room is undo for everyone, and it says so.

## FMI and the services

- FMI export: what a block inherits is there. A value that is worked out from others is no parameter any more. A port with features of its
  own is left out, and the file says so.
- FMI export: `attribute :>> tire.moment = 200;` gives a value to the tire, and is not listed for the block that has the tire.
- FMI import: a file of FMI 2.0 is refused, with its version. It gave an empty block.
- REST: a commit that names an unknown kind, an end that does not exist, or the library is refused with 400 and a reason. An unknown id
  gives 404, a second tag of one name 409. The older routes and OSLC answer from the latest commit.
- A query that is not understood is refused with 400. It gave nothing, or everything. So is a request with a page size, a page mark or a
  text field that cannot be read.
- FMI export: long whole numbers are written with all their digits, up to 64 bits. Two variables of one name become `k` and `k_2`, and a
  note says whose the second is.

## Right answers that were lost

An answer that rested on something the tool does not read is "undecided" now. Some of those answers were right. We counted them on 7,413 small
models drawn at random, against the version of 29 December: 62,000 definite answers were compared with readers written from the standard alone.

- **Wrong answers:** 24 were reported, in five models, and each was read by hand. 19 of them, in two models, are wrong. The version of
  29 December has the same two faults. One of them, the condition of an `if`, was put right after the count; the other is under
  "Known wrong answers". The version of 29 December gives 5,220 wrong answers on the same models.
- **Right answers that are undecided now:** 1,448 of 56,582 (2.6 %). Our own limit is 2 %, and this release is above it.
- **Answers that are right now, and were not given before:** 5,785.

| Command | Right answers that are undecided now |
|---|---|
| `verify` | 5.9 % |
| `check` | 3.6 % |
| `consistency` | 3.9 %, and 3.1 % with `--with-values` |
| `refine` | 2.9 % |
| `fault-tree` | 2.6 % |
| `contracts --compose` | 2.3 % |
| the values of features, in the table and the panel | 5.4 % |
| `bounds` | 1.0 % |
| `check-behaviour` | 1.2 % |
| `reach` | 0.4 % |
| `simulate` | 0.1 % |
| Solve, of 459 model files taken one by one | 3.1 % (1.5 % with the files they import) |

Most of them read a value that a flow brings. Such a value is one number before the flow and may be another after it. Others read what a
binding of two whole parts, or the narrower type of a reference, says. These models hold more of such forms than most real ones do.

## Still open

The full list is in [TODO.md](../TODO.md).

**Known wrong answers** of that version. All five are undecided in the next one. The version of 29 December has them too:

- Solve can say "feasible" where two limits on a square contradict each other, for instance `x * x > 25.0` and `x * x <= 25.0`.
  Where one of the two is a requirement, `consistency` finds the contradiction.
- Solve says "not feasible" where only a part that need not be there (`[0..1]`) contradicts itself.
- `verify` can say "proved" by a `bind` between two parts of a package that is written in a `part def` nothing is of.
- `check` can call a limit "satisfied" for a type at its default, where a binding of that type gives the feature a number that is not known.
  A part that has the number is judged by it.
- A model that states two numbers of one thing by two references gets one of them as the value, where a reference is given with a cast
  and a body (`ref port r : Socket = lamp.in1 as Socket { … }`). Without the cast it is undecided.

**The ones you are most likely to meet:**

- Loading and editing are slower: a model of about 3,900 elements loads in 1.2 s in place of 0.8 s, and the longest pause after an edit is
  0.17 s in place of 0.08 s.
- `consistency` can take much longer on a model with many parts: 22 s in place of 3 s with 180 parts, 37 s in place of 9 s with another.
- What the narrower type of a reference or of a connection's end asserts is named, and not read. What rests on it is undecided.
- `forAll` and `sum` over several parts without values (`part w : W[3]`) are not read by `consistency`.
- `variability` says yes and `verify` says undecided where the assumption of a requirement is false.
- A rename made through the REST or OSLC service does not change the name in formulas and paths. In the app and in scripts it does.
- `simulate` offers each event once. Of two regions that wait for one event, only one moves in that run.
- `icd` and `contracts --compose` end with 0 where something is undecided. Read `answer`.
