# Open-items dashboard for TODO.md

The dashboard (a claude.ai Artifact, not hosted here) charts how this repo's `TODO.md` evolves along `main`'s first-parent history: open items by severity (FALSE, WEAKER, POLISH, HELD), items found, closed and narrowed per merge, and the entries open now with their class, SysML v2 view and origin. This folder holds what generates it.

| File | Role |
|---|---|
| `refresh.py` | Entry point: re-extracts when `TODO.md`'s head moved; `--force` always; `--commit k=url ...` records uploaded blob URLs. |
| `severity.py` | The class of every open item of a `TODO.md` (FALSE, WEAKER, POLISH, HELD), by hand-given label, section or keyword. `series2.py` classes with it, and `npm run metrics` runs it: one count of known wrong answers. |
| `entries.py` | Walks `TODO.md` history, pairs entries across rewrites, writes `entries.json` and `counts.json` (regenerated, not kept). |
| `series2.py` | Applies the audit corrections and joins severity classes (`classified.json`, `labels_extra.json`, `label_overrides.json`, `corrections_extra.json`); writes `timeline.json`, `entries_final.json`. |
| `datasets.py` | Builds the four `ds_*.json` datasets the page reads (adds `classes.json`, `views.json`, `origin_extra.json`). |
| `ds_*.json` | The current datasets (timeline, windows, origin, open) as of commit `b700e85`. |
| `coverage.py` | Builds the SysML v2 coverage page: the clause-numbered universe, each row's state, weight and evidence links, the two weightings, the per-area false counts and the per-merge trend; writes `coverage-universe.json`, `coverage.html` and `coverage-history.json`. |
| `coverage-universe-source.json` | The normative clause inventory the coverage rows come from: KerML §8–9, SysML v2 textual §7, the view definitions and the API/services clauses. |
| `coverage-universe.json` | The generated coverage matrix and its metrics; the page reads it. |
| `coverage-history.json` | The per-merge coverage trend: the snapshot's four numbers at each timeline merge and at each later commit that changed the snapshot. |
| `coverage.html` | The coverage page the dashboard links as a first-class page; open it in any browser or serve it statically. |
| `index.html` | The page source. |
| `standalone.py` | Builds `standalone.html`: the same page, self-contained (datasets embedded, no artifact runtime). |
| `standalone.html` | The standalone dashboard; open it in any browser or serve it statically. |

The coverage universe also carries one row per construct for Variability, Interfaces, Block diagrams (structure) and State machines (the `VAR:`, `IF:`, `BD:` and `SM:` rows), each decided, partial, refused or unmeasured from a named test or a probe under `probes/` (`cov-*.sysml`), and a probe whose wrong model no command reports is listed in `TODO.md` under "Coverage matrix — silent passes found".

## For a release

Needed: `python3` with nothing installed, `git`, a full checkout (not a shallow one), and for `coverage.py` the folder of the 637 corpus models, which is not in the repository (`SYSPROSE_CORPUS=<folder>`; the default is `~/Work/sysprose-soundness-artifacts/gate-tools/corpus`). It takes about a quarter of a minute. The history read is that of the local `main`; `MAIN=origin/main` reads another branch, which is what to use where the local `main` is behind.

After the merge into `main`, from the root of the checkout:

```sh
git fetch origin
cd scripts/todo-dashboard
MAIN=origin/main python3 refresh.py --force    # the open-items data and the coverage page (it runs coverage.py)
python3 standalone.py                          # standalone.html, with the new data in it
cd ../..
npm run metrics -- --only 4,7                  # the same numbers, for the row in docs/METRICS.md
git add scripts/todo-dashboard && git commit
```

`refresh.py` prints one JSON line: `open_by.FALSE` is the number `npm run metrics` gives as known wrong answers when `TODO.md` is that of the branch read, and `provisional_ids` are the items only a rule has classed. `coverage.py` alone redoes the coverage page: `python3 coverage.py`. It counts what its tables and the documents record; it does not run the tests or the probes again, so a new test or probe is entered there by hand first, and `metrics.unmeasured` moves only then.

Notes:
- A keyword rule labels entries no pass has classified; those ids are reported as `provisional_ids`. `label_overrides.json` corrects them.
- `origin.json` (the origin classification) was lost; the origin dataset keeps its previous rows until it is regenerated.
- A severity of FALSE means a known wrong answer. A rollup of abstentions is WEAKER. Items are counted, and one item may name several faults.
- Every open item of the section "Wrong answers an independent reading found" of `TODO.md` is FALSE by its place (`FALSE_SECTIONS` in `severity.py`), unless a label says otherwise: other work goes elsewhere. `test/unit/metrics.test.ts` holds the dashboard, `severity.py` and the metrics to one number.
- An item that names no row of the coverage page (`SM:…`, `TXT:…`) counts there as unattributed, so an area can show no wrong answer while the list has one about it.
- Two open items with the same title are read as one.
