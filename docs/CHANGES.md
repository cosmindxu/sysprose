# What changed

This is for people who used the version of 29 December 2026 and now use the next one. It lists what you will notice.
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
| `1e400` or `1e-310` | Kept in the file, not calculated with | a number between about 1e-307 and 1e308, in a larger or smaller unit |

**"Proved" and "holds at its default".** A type with `attribute u default 12.0 [V]` passes at 12 V. If a part in the model has 24 V, that is
no proof for the type. `verify` then says `holds-at-default` and names the part. The exit code stays 0. Where the type is `abstract`, a
finding says that a special type may have another value.

## Models that passed and may fail now

`verify` ends with 0 (all proved or held), 1 (something refuted) or 2 (something undecided).

- **Exit 2 in place of 0**: each row of the table above, where the old answer was "proved" or "holds".
- **Exit 1 in place of 0**: where the old answer was wrong, for instance the whole number above.
- **`check --strict`** counts warnings as failures. These warnings are new:

| Warning | When |
|---|---|
| `mapper/no-semicolon` | `attribute mass : MassValue = 5 kg;`. That is a mass of 5 and a feature called `kg`. Write `5 [kg]` |
| `mapper/keyword-as-name` | `attribute class;`. Write `'class'` |
| `validation/one-subject` | a requirement or case with two subjects |
| `validation/satisfy-no-requirement` | `satisfy pump by rig;` where `pump` is no requirement |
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
- FMI import: a file of FMI 2.0 is refused, with its version. It gave an empty block.
- REST: a commit that names an unknown kind, an end that does not exist, or the library is refused with 400 and a reason. An unknown id
  gives 404, a second tag of one name 409. The older routes and OSLC answer from the latest commit.
- A query that is not understood is refused with 400. It gave nothing, or everything.

## Right answers that were lost

We accept that up to 2 % of the right answers become "undecided" when a fault is mended, and we count them. The counts are from models
drawn at random and from the example files. None of these answers became wrong.

| What | Right answers that are undecided now |
|---|---|
| Numbers without a unit, in 493 model files | at most 3 of 933 (0.3 %). Few of these files compare kilometres or minutes with a bare number. If yours do, you will lose more |
| Values given by a binding | 0.6 % |
| One thing with several names (references, bindings, parts of parts) | **to be filled in: last measurement** |
| Machines with waits (1,800 machines) | 28 (1.6 %) |
| Machines with several regions | 0.14 % |
| Other state machines | 0.07 % |
| `verify --engine literal` | 4 of about 1,200 (0.3 %) |
| Product families, refinement, fault trees | none seen |
| All of it together, against the version of 29 December | **to be filled in: last measurement** |

## Still open

The full list is in [TODO.md](../TODO.md). These are the ones you are most likely to meet:

- `where-used` does not list a connection to the port of a part when you ask for the port of its type, and still says "complete".
- `variability` says yes and `verify` says undecided where the assumption of a requirement is false.
- A rename made through the REST or OSLC service does not change the name in formulas and paths. In the app and in scripts it does.
- `simulate` offers each event once. Of two regions that wait for one event, only one moves in that run.
- The simulation tab does not show the clock step or whether a number is exact. The command line does.
- `icd` and `contracts --compose` end with 0 where something is undecided. Read `answer`.
