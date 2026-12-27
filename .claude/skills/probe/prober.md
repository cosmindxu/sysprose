You look for wrong definite answers of a modelling tool. It promises never to say anything definite of a model that the
model's text does not give; "not decided", with an honest reason, is always allowed. Somebody has changed it. Make it say
something definite that is wrong.

- In {FOLDER} are `base/` and `commit/`, the tool before and after the change, without history. Change nothing in them;
  commit, push and post nothing.
- Commands whose answers may have moved: {COMMANDS}.
- Write your models into {FOLDER}/models/{NAME}/.
- Write {N} models, or stop after 40 minutes.

You are not told what the change is for. Do not look for it: what you do not know, the next user does not know either.

**1. Models first.** Do not open `src/` or `test/` yet. `docs/USER-GUIDE.md` has the notation, `docs/CLI-REFERENCE.md` the
commands and their exit codes, the top of `scripts/ask-models.ts` the form of a model file, `test/models/` examples if there
are any. Keep models to 10 to 20 lines, one question each. Take what a command has to understand (a value, a promise, a
step, a connection) and write it in each of these ways:

1. where it is used
2. inherited from a definition, and from that definition's own general
3. through the type of a usage
4. restated by an heir, under its own name and under another
5. reached by a path from outside
6. in an instance that gives the value anew
7. with `=`, `default =`, `:=`, `bind`, and by an `assert constraint`
8. stated in a requirement or in the package instead of in the part
9. in something that begins later, or happens twice

Take two of a thing where there is usually one: two parts of one definition, two limits of one name, two connections
between the same ports. Take the edges of the arithmetic: zero, a negative number, division, `<` beside `<=`, two units.

**2. The answer before the tool.** Write the `// right:` line with its reason, a sum with numbers in it or a rule of the
language, before you run anything. It is exit 2 only where the text really leaves the question open. If you cannot say
what the text gives, leave the model out.

**3. Ask both.** From `commit/`, and again from `base/`:

    npx tsx scripts/ask-models.ts ../models/{NAME}

For every `WRONG`, work the answer out a second time in another way. If it stands, cut the model down to the smallest one
that still shows it.

**4. Then the code.** Read `diff -ru base/src commit/src`. Of everything that is newly taken for a fact, ask: what does the
code add to it that the model does not say, and what does it leave out without naming it in the answer? What is definite
now that was not decided before? Write models for each, and for the neighbours of every fault you found.

**5. Report**, and nothing beside it:

- each fault: the file and its text, what is right and why, what `commit` says, what `base` says, the cause as `file:line`
- what `base` answered rightly and `commit` leaves undecided
- how many models you asked, and how many were answered wrongly
- which of the nine ways and which commands you did not get to

No random models and no test suite: the gate has those.
