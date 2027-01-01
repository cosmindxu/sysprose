# Metrics

Seven figures say how far Sysprose has come towards one goal: that what it says of a model is what the model's text says, and
that it says it of most models. They are measured with `npm run metrics` and noted here once for each release.

Three pages belong together:

- **This table** has the figures of each release, side by side.
- **[The open-items dashboard](../scripts/todo-dashboard/standalone.html)** has the detail behind metric 4: every open item of
  [`TODO.md`](../TODO.md), how serious it is, and how the list has moved from merge to merge.
- **[The coverage page](../scripts/todo-dashboard/coverage.html)** has the detail behind metric 7: every element of the
  language that is followed, what is known of it, and the test or example that shows it.

The two pages are files: open them in a browser from a copy of the repository.
[`scripts/todo-dashboard/README.md`](../scripts/todo-dashboard/README.md) says how to bring them up to date.

## The releases

| Release | Date | 1. Wrong for each 1,000 definite answers | 2. OMG formulas answered | 3. OMG files loaded and saved without loss | 4. Known wrong answers, in items | 5. Load; longest task after an edit | 6. Use by others | 7. Language elements decided / partial / refused / unmeasured |
|---|---|---|---|---|---|---|---|---|
| `c1f66425` | 2026-12-26 | 7.2 (40 of 5,571; seeds 20000 to 20199) | 1 of 67, where 7 could be | 252 of 252 | 4 | 1,428 ms; 407 ms (load average 8 to 9 on 16 processors) | not measured | 75 / 21 / 16 / 30 of 157, on 2026-12-21 |
| `9bcc351a` | 2026-12-27 | 0 (0 of 5,878; seeds 20000 to 20199), and 0 of 5,968 over new models (seeds 30000 to 30199) | 1 of 67, where 7 could be | 252 of 252 | 7 | 1,345 ms; 72 ms (load average 4 to 7 on 16 processors) | not measured | 75 / 20 / 17 / 30 of 157, on 2026-12-27 |
| `129105f9` | 2026-12-29 | 0.05 (2 of 40,133, both one lost answer; seeds 20000 to 20199), and 0 of 12,914 over new models (seeds 400001 to 400060) | 4 of 84, where 7 could be | 252 of 252 | 73 | 839 ms; 73 ms (load average 3 to 5 on 16 processors) | not measured | 75 / 20 / 17 / 30 of 157, on 2026-12-27 |
| the fifth, the commit that adds this row | 2026-12-31 | 0.3 (19 of 62,000, in 2 of 7,413 new models; seeds from 10000000). The release before on the same models: 5,220 | 2 of 85, where 7 could be | 252 of 252 | 23 | 1,218 ms; 174 ms (load average 1 on 16 processors; the release before, measured beside it: 835 ms; 78 ms) | not measured | 75 / 20 / 17 / 30 of 157, on 2026-12-29 |
| `7670e75b` | 2027-01-01 | 0 (of 63,528, in 7,441 new models; seeds from 13000000). The release before on the same models: the same; right answers lost: 0. Before the last correction (`aee7bbeb`, seeds from 12000000): 3 of 65,318, the same in the release before | 2 of 85, where 7 could be | 252 of 252 | 23 | 699 ms; 56 ms (load average 0.7 to 2.0 on 16 processors; `129105f9`, measured in turn with it: 823 ms; 73 ms) | not measured | 75 / 20 / 17 / 30 of 157, on 2027-01-01 |

Notes on the fifth release (2026-12-31):

- *What is new.* What the tool names and does not read makes an answer undecided. Each result in the JSON says yes, no or undecided in one
  field. `bounds`, `verify` and `consistency` read `satisfy … by` alike, and a type is said to hold at its default.
- *Metric 1.* Counted another way than in the rows above, and not comparable with them: 64 lots of small models in 47 areas, new to
  the tool, beside the release before. 24 answers were reported as wrong, in five models, and each model was read by hand. In three the
  tool is right and the comparison too narrow. The 19 answers in the other two are wrong, in the release before as well: an `if`
  condition read with a feature of its own block, and a model that states two numbers of one thing. The first was put right after the
  count, on the same day; the second is on the open list.
- *Right answers lost.* 1,448 of the 56,582 right answers of the release before are undecided now, 2.6 %. The limit set for a release is
  2 %. It was passed knowingly, for this release only; the table by command is in [CHANGES.md](CHANGES.md).
- *A crash.* The count before the last one ended early in one model: `verify` stopped with an error where a part has two types that each
  have a port of one name. It was put right, and the whole count was made again.
- *Metric 2.* 2 where the last row had 4: two answers rested on something that is not read.
- *Metric 4.* 23 items after the correction of the next day (24 at the release), where the last row had 73. Many are lost or unclear answers and not wrong ones; the count does not tell them apart.
- *Metric 5.* Slower: to load takes half as long again, and the pause after an edit is twice as long. It is on the open list.
- *Metric 7.* The elements were not measured again.

Notes on the fourth release (2026-12-29):

- *What is new.* Values are read through the ends of an interface, constraints with parameters, and sums over several parts.
- *Metric 1.* The row is not directly comparable with the last one: ten areas are new, and the models of the older ones hold
  more kinds of statement. While the release was made, reviews by reading and by hand found wrong answers that the models of
  that day did not draw, some of them in the release before too. The areas were then widened to draw most of them. Two parts
  of one name at different levels are still not drawn; a fault of that kind was found by hand and put right. The last counts of
  new models found wrong answers of `bounds` in a few models, and those are put right; three rules of the comparison were too strict
  or too lax and are corrected, with the reason beside them. For one model of the row (seed 20119) the tool gives no value where
  one can be worked out. The program lists that among the disagreements; it is a lost answer and no wrong one, and is an item of
  the open list. The new models (seeds 400001 to 400060) are of all nineteen areas; at seed 400023 the comparison read a right
  refutation as a wrong one, and that is the third of its rules corrected.
- *Metric 2.* `verify` now lists 17 more formulas, those inside a group of requirements or inside one that is satisfied. All 17
  were read, and none can be answered from what the text says. The three new answers are values through the ends of an interface.
- *Metric 4.* 73 items, where the last row had 7. That is what was found, not what was added: reviews of the whole tool, part by
  part, listed the faults they met, and those left open are in the release before too. Many are lost or unclear answers, not wrong ones, and
  the count does not tell them apart. What was new in this release and wrong was put right before it.
- *Metric 5.* The load is shorter; the pause after an edit is as it was.
- *Metric 7.* As in the last row; the elements were not measured again.
- *Answers that can change with this release.* A model that got a definite answer before may now be undecided, or the other way:
  - A plain number beside a quantity with a unit is undecided.
  - An assertion does not replace a default: the default stands, and the assertion is reported as violated.
  - `consistency` and `bounds` release the design's own values only, not what requirements and packages state, and they read
    whole requirements.
  - `bounds` answers for the one thing that is named. It gives no end where that thing may not exist, is of a variant, has no
    name, or where the subject of a requirement cannot be told.
  - `bounds` asks a requirement that names what it is about (`subject q : D = w;`) of that one only, also where the name is a reference
    to it. Where the name is not followed (an alias, a requirement inside another), no end is given.
  - A value that is only a start (`:=`) is no fixed value.
  - One part of several, without `[1]`, may be all of them, and an answer can stay open.
  - A name that an import or an alias gives is read as what it is there. A part of the same name further out was read instead.
  - A name in a guard or a requirement written in one package and used in another is what it is where it is written.
  - `bounds` does not read a value named by its type (`E::x`) where the model has several of that type, unless it is given with `=`.
  - What is proved of a definition is asked again of each part and special that has something of it otherwise.
  - An end of an interface has no value where a part or a special changes what it is connected to.
  - `refine` does not use a part's own number, unless a formula of that part reads it.
  - A verification case over an inherited clause that is not read is inconclusive, not passed.
  - The last line of `check` says OK only where nothing is violated or left unjudged. Exit codes are as before.
  - Evidence recorded with the release before is stale once.
  - A link that names a relay for shared editing asks before it joins.

Notes on the third release (2026-12-27):

- *Metric 1.* No wrong answer in any of the nine areas, on the models of the last row and on models nobody had seen. The readers
  and the fixes were written side by side, so this says that the faults these models can show are gone. It does not say that
  there are none: every item of metric 4 is a wrong answer that these models do not draw. Links between parts are a new area.
- *Metric 4.* The wrong answers named in the last row's items are put right. Of the 7 items now open, 6 name wrong answers that
  the searches and reviews for this release found, some of them also in the release before, and one is an open question of how
  the standard is to be read, which the count takes in.
- *Metric 5.* The check after an edit now runs in short steps, so the page is held for less.
- *Metric 7.* One element went from partial to refused: a fault in what is said of operators the tool does not read is gone, and
  they are now plainly refused.
- *Metric 2.* Not worked on in this release.

Notes on `c1f66425`:

- *Metric 1, by area.* Requirement values 4 of 1,531 (2.6 for each 1,000), refinement 27 of 523 (51.6), state machines 9 of 844
  (10.7). None in proofs (500 definite answers), bounds (100), actions (298), values over a run (564) and the walk (1,211).
- *Metric 2.* 89 more rows state no formula. Of the 66 undecided, 14 have no value given in the model, 39 are not relations
  the tool reads, 5 are about a unit or a type, and 8 are left open by another part of the file.
- *Metric 4.* Two of the 4 items name several wrong answers. The other two were work that stood in the same section of the
  list on that day: a test to write, and a slow search.
- *Metric 7.* The remaining 15 elements are 4 notations that a check reads and 11 views that are drawn.

## What each figure means

### 1. Wrong answers for each 1,000 definite ones

A definite answer is one that says true, false, "nothing to show", a value, a bound or an end state. "Cannot tell" is not one.

Small models are drawn at random. A second reader, written from the text of the standard and sharing no code with the tool,
works out what each model says. Where the tool gives a definite answer that the text does not give, it is wrong. There are
nineteen areas: requirement values, proofs, bounds, refinement, promises further down, actions, values over a run, state
machines, the walk over all states, the load on links, rules written in other forms (constraints with parameters, sums over
several parts, the ends of an interface), fault trees, which requirements are covered, ports in ports, interface ends that a part
or a special has otherwise, designs left open, and three on the ends of a value: of one thing among several, as limited by
what is said elsewhere, and of parts that may be absent, are one of several variants or stand in no package. "Promises further
down" and the last nine are new with the fourth release. The seeds are named beside the figures, so that anybody can draw the same models again.

What it does not say:

- The random models are small and use the part of the language the second reader knows. Variants and views, for example, are
  not drawn. No wrong answer here means none of these kinds was found, not that there is none.
- The second reader can be wrong too. Each disagreement was settled by hand from the standard, and in many of them
  it was the second reader that had to be put right.
- For proofs, bounds and refinement the second reader looks for a design that breaks the answer, over a grid of values. A
  wrong answer that only a value between the grid's points shows is missed. The area of designs left open has no such grid:
  its models hold only sums and multiples, and for those each question is worked out exactly.
- One fault can give several wrong answers, and a fault of a rare kind of model gives none in most samples.
- The numeric check may give an answer for a feature with no value, at a value it solved for. Those are counted apart and
  not compared.
- A question the standard leaves open is not asked. There is one: when a composite state counts as completed while a state
  further in is at its end.

The same comparisons run in the test suite over fixed seeds. What they find and is not fixed yet is listed in
`test/support/compared/known-faults.ts`; a wrong answer that is not in that table makes the suite fail, and so does one
that is in it and no longer there.

### 2. Formulas answered

Of the formulas in the example models the OMG publishes, how many `verify` answers. A row that states no formula, a
requirement in words for instance, is counted apart: there is nothing in it to work out.

The others are sorted by the first obstacle the tool met:

- **no value given in the model**: the formula reads a feature the text gives no value;
- **not a relation the tool reads**: a function, a name or a connection it does not follow. `sum(...)` over a list, a value
  that comes through the end of an interface, and a constraint definition with no plain formula are the usual ones;
- **unit or type**: a quantity whose unit or type cannot be told;
- **other**: another part of the same file leaves every proof over it open, or the solver gave no answer.

Only the first obstacle is counted. A formula in the second class may have no value either, and many do.

So the share answered cannot reach 100%. **How many could be answered at all** was judged by hand, by reading all 84
formulas: one can be when every feature it reads leads, through the values and connections the text writes, to a number the
text gives. There are 7. The list, with the reason for each, is `scripts/lib/omg-answerable.ts`. The other 77 read a mass, a
range or a fuel economy that no line gives, or state words only. Somebody else might count one or two more or fewer; one of the 7 needs
`(a length) [mm]` to be read as that length in millimetres.

This is a small sample of teaching examples. It says little about a model written to be checked.

### 3. Models loaded and saved without loss

Of the same example files, how many load with no error of their own, each with the files it imports, and give the same model
when they are saved and read again: the same elements, names, ends and attributes. It does not say that the tool
understands every line, only that it keeps it.

The comparison does not look at the order in which the elements stand. A separate comparison on 28 December 2026 did: the
order was the same in all 252 files.

### 4. Known wrong answers

The open items of [`TODO.md`](../TODO.md) that say the tool gives a wrong answer. The dashboard calls their class FALSE, and
both take the number from one place, `scripts/todo-dashboard/severity.py`.

Items are counted, not faults: one item may name several. The number goes up when somebody looks harder, so a rise is not
by itself bad news, and a zero would mean that nobody knows of one. Most items are classed by the section they stand in or
by a word in them, not one by one.

### 5. Speed

On one model of about 3,900 elements (`test/fixtures/drone-swarm-v9.sysml.txt`): the time to load it, and the longest time
the page is held at once after an edit, while the model is checked and its text and diagram are made again. Both are the
median of several, each edit made when the page is at rest, measured in Node and not in a browser, where the layout of the diagram runs beside the page and is left
out here too. They depend on the machine and on what else runs on it, so its load is noted beside them. Two rows measured
on different machines cannot be compared.

### 6. Use by others

Not measured. The app does not track anyone: it sends nothing about who uses it or for what, so there is no number to give.

### 7. Coverage of the language

The coverage page follows 157 elements of the language and its surroundings. Each has a state:

- **decided**: a test or an example shows that the tool reads the element and gives an answer that depends on it;
- **partial**: some ways to write it are read, others are not, or it is shown and not used in an answer;
- **refused**: the tool says that it does not read it;
- **unmeasured**: no test or example shows either;
- **read** and **rendered**: a notation some check reads, and a kind of view that is drawn. The words of the page for those rows.

**Decided does not mean right.** It means that one test or example shows the element read. It does not mean that every
combination with other elements is right. For state machines, 12 of 14 elements were decided while the second reader of
metric 1 found wrong answers in them. The 157 are also not the whole standard: the page lists the clauses that have no row.

The figure is as old as the page's last measurement, whose date is given with it.

## Measuring

```sh
npm run metrics -- --only 4,7                              # seconds
npm run metrics -- --only 5 --edits 7                      # a minute
npm run metrics -- --only 1 --seeds 20000:200              # some ten minutes; take seeds nobody has looked at
npm run metrics -- --only 2,3 --omg list.txt               # some ten minutes
npm run metrics -- --only 2,3 --omg list.txt --part 1/4 --json > part1.json    # or in parts,
npm run metrics -- --add part1.json part2.json part3.json part4.json           # added up
```

`list.txt` names the `.sysml` files of [the OMG's repository](https://github.com/Systems-Modeling/SysML-v2-Release), one
path to a line: `find SysML-v2-Release/sysml/src -name '*.sysml' | sort > list.txt`. They are not kept here.

A row is added at a release, with figures measured on that commit and nothing else. A figure nobody measured stays "not
measured".
