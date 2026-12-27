---
name: probe
description: Looks for wrong definite answers in what a commit changed, with models written by hand by agents that are not told what the change is for. Use before a branch or a batch that can change what the tool answers is landed, after such a fault was fixed, for the review of a release, or when asked to probe or review answers. Depth is quick, standard or deep.
argument-hint: "[quick|standard|deep] [<commit>] [<base>]"
---

# Probe

Models written by hand, the answer worked out before the tool is asked, found the faults the tests had let through: about
one in 35 models on 2026-12-27, two of them new that day, where 5,471 random models found none. So this puts such models
to a commit and to what it is based on. The gate runs meanwhile in GitHub Actions; do not run the suite here as well.

## 1. How deep

| Depth | Probers | Effort of each | Models of each | For |
|---|---|---|---|---|
| `quick` | 1 | medium | 20 | a small change, a fix after a probe, or little usage left |
| `standard` | 2 | high | 50 | a batch that changes what the tool answers |
| `deep` | 5, then 1 over what they found | xhigh | 80 | a release, or usage that would lapse unused |

`deep` only when it is asked for by name. With no depth given, count the lines changed in
`git diff --shortstat <base> <commit> -- src ':!src/ui'`: `quick` below 150, `standard` from there; none, and there is
nothing to probe: say so and stop. Say which depth you start, and how many agents that is.

The commit is `HEAD` if none is named. The base is what it would land on: `git merge-base <commit> origin/<branch>`, with
the branch `bash scripts/where.sh` says the work goes towards.

## 2. The two versions

Without their history, so that nobody reads there what the change is for:

```bash
commit=$(git rev-parse HEAD) base=$(git merge-base HEAD origin/main)   # or what was asked for
at=$(mktemp -d); mkdir "$at/models"
for v in base commit; do mkdir "$at/$v"; git archive "${!v}" | tar -x -C "$at/$v"; ln -s "$PWD/node_modules" "$at/$v/node_modules"; done
cp scripts/ask-models.ts "$at/base/scripts/"; cp scripts/ask-models.ts "$at/commit/scripts/"; echo "$at"
```

## 3. The probers

Which commands the change can have moved:

| Changed in `src/` | Commands |
|---|---|
| `semantics/{refinement,contracts,promises,fault-tree,consistency,bounds}*`, `api/verification.ts` | refine, fault-tree, consistency, bounds |
| `semantics/mc/`, `semantics/{execute,simulate,run-*}*` | reach, check-behaviour, simulate |
| `semantics/{icd,link-*,connectors,port-conformance,variability}*` | icd, links, connectivity, variability |
| `semantics/{evaluate-model,obligations,requirements,verify,units*,expr}*`, `semantics/smt/` | verify, requirements, trace |
| `text/`, `core/`, `semantics/{inheritance,resolve-names,instance-read,path-values}*` | all of these |

Divide the commands among the probers; if there is one row, give each the same, and do not tell them of each other. In
`deep`, one prober each has a row of the table, and the fifth has models in which two of them meet, such as a behaviour
that sets what a promise reads. Start them together, in the background, with the effort of the table set on each agent and
no `isolation: worktree`, which would start them from the default branch. The prompt is [`prober.md`](prober.md) with its
four places filled in, and not a word about what was changed or why.

In `deep`, one more agent then gets the findings, to refute them: is `right` what the text gives, by another way of
working it out, and is the model the smallest that shows it?

## 4. What comes of it

1. Work out each finding again yourself before you touch the code. Where the standard can be read in two ways it is no
   finding: put the question into `RESEARCH.md`.
2. A wrong answer the base does not give holds the commit: it is not landed before that is mended. One the base gives as
   well does not hold it: it becomes an item of `TODO.md`, and its model gets a `today` line. If `main` gives it too, users
   have it now: mend it on a branch of its own from `main`.
3. Keep the models, or they go with the container: each finding, and of the sound ones those that say something in a way
   no kept one does, into `test/models/<subject>/`, about ten a time.
4. Who mends a wrong answer also makes the generator of that subject (`test/support/independent`) draw the form it had.
5. A mended commit is another commit: ask it all the models again, then probe the new difference `quick`.
6. Report the depth, what was asked, every finding with its model, and the count. With none wrong of n, what is known is
   that fewer than about 3 in n such models are answered wrongly, and not that there is no fault. Add the tokens each
   prober used, so that the next depth can be chosen by what it costs.
