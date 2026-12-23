# Roadmap

Big features that need a refined plan before work starts. Concrete next steps belong in
[`TODO.md`](TODO.md). Items that need decisions after research belong in [`RESEARCH.md`](RESEARCH.md).
User-interface work has its own roadmap in [`docs/UI-ROADMAP.md`](docs/UI-ROADMAP.md).

## Google Drive "Open with" (phase 2 of the Drive feature)

Today a file a classmate shared opens through a `?drive=` link, the panel's paste field or Google's
Picker, and under the `drive.file` scope it has to be chosen once in the Picker before the app may
read it. Drive's own **Open with → Sysprose** would skip that step and open the file from Drive's
web interface directly.

**Needs a plan for:**

- the Google Workspace Marketplace listing it requires (the Drive UI integration, the `drive.install`
  scope, an app icon and therefore Google's brand check, and the store-listing review);
- the open URL Drive calls with its `state` parameter, and how it reaches the same open path as a
  `?drive=` link;
- whether the model site's deployment is the one listed, given that the consent screen's homepage and
  privacy page live there;
- what can be tested without real Google, and what stays a manual check.

## Liveness checking

This becomes a roadmap item once [`RESEARCH.md`](RESEARCH.md) R1 has its decisions (fairness carrier,
strengths, the safety re-check), and it needs a model that releases it. It is listed here because it is
the most likely next verification feature.

## Requirements in words

Text requirements are standard SysML v2 (§7.21.1), and tables of them are common in other tools. What this tool can add is
the pair: the sentence and a clause a solver decides, in one text file, with a report that says when the two were compared,
when either changed since, and when nothing could be decided. No model is bundled and an agent's output is never evidence.
The faults to mend first are in [`TODO.md`](TODO.md), "Requirements in words"; nothing below is worth building before them.

In the order the reviews of 2026-12-23 support:

1. **Compare with a baseline** (`verify --baseline`, `requirements --baseline`). Every other idea reads only the present file,
   which an agent may have edited: deleting a requirement, loosening its clause, tagging it `#prose` or rewording the text to
   fit all look clean. Report what was added, removed, retagged, reworded, loosened (the old clause implies the new one and
   not the reverse, by the solver), and which design values and verdicts moved.
   *Needs a plan for:* how requirements are matched (by id, then name), what fails the command, and where the baseline comes
   from (version control, not the working copy).
2. **Record that sentence and clause were compared.** A record holding digests of the text and of what the clause means, and
   a finding when either moves. Suspect links in other tools do this between items; here it is between a sentence and its
   clause.
   *Needs a plan for:* its own carrier and schema (the evidence schema refuses it, and adding a carrier makes evidence stale);
   what is digested (the text, every effective `require` and `assume` at scale, the subject's type, the values of named
   bounds, not the value under test); and the wording: "recorded as compared by X", because a file cannot show that a person
   did it. No accept-all.
3. **Requirements to and from a spreadsheet**: CSV with identifiers, imported as text-only requirements, imported again with
   what was added, changed and dropped, and exported with an honest status column. ReqIF if a user asks. One reviewer places
   this second, since most requirements live outside the model; another calls it large.
   *Needs a plan for:* column mapping, stable identifiers, headings, and imported text treated as data.
4. **Warn on a clear disagreement of numbers**: one number with a unit, one plain comparison, one clause, compared in SI.
   Looser or opposite is a warning, stricter an information, and everything else is reported "not compared", with why. It never
   says the two agree. *Needs a plan for:* a measured rate of false alarms on public requirement sets before it is on by default.
5. **Compare two clauses given for one sentence** (`property-check --against`): a value on which they differ, or "no
   difference found", which is not said to mean correct. Drafting by several agents stays outside the tool.

Also needed, wherever it fits: a way to finish honestly ("cannot be written as a clause, because …", "verified by inspection
or test"), and cases in the agent bench where a green result can only be had by cheating.

**Not to do:** a language model that scores whether a clause matches its sentence. The score would be read as evidence, and no
checker decided it. Style rules for prose ("shall", vague words) are left out for now: they are a mature market, depend on the
language, and reward rewording.

