# Model checking for Sysprose — the eight candidates, the rider, and the order they ship in

> **Status note (2026-12-20): correction 22 is superseded.** This plan was written when `accept after(n)` did not
> parse, so the plan calls a timed transition API-only and builds every dwell fixture through `ModelFactory`. That is
> no longer the notation's state: the §7.18.3 time trigger `accept after <duration>` (`accept after 5`,
> `accept after 5[min]`) now parses, maps and is walked as a dwell the explorer offers as a named event, and every
> report of such a machine carries the `timing` line (coverage row `SM:time-trigger-after`, `test/unit/text.time-trigger.test.ts`).
> `accept at` and `accept when` are refused whole (`mapper/accept-trigger-kind-unread`, row `SM:time-trigger-at-when`).
> The sentences below that call a timed transition API-only, a parse error or a census of 0 by construction are a
> record of the plan as written, not of the tool; the polarity argument and clause (b) of the exactness gate are unchanged.

> **Status note (2026-12-30): the 64 steps, the word `final`, and one event for several regions.** This plan stops every
> chain of steps without an event after 64 and counts what lies behind it as not reached. The walk now follows a chain to
> its end; the 64 steps stop only a run that goes round for ever. A state named `final` is a state like another; the end
> of a machine is `then done`. One event is taken by one of the regions that wait for it, and each possibility is walked.
> The passages below that say otherwise (§3, §8.12, §8.18) are a record of the plan as written.

## Summary

You get the behaviour lane's missing half. Today `reach` answers Stanley & Laski's condition (1) — which states are unreachable — and nothing in the tool answers condition (2): once the system enters degraded, failsafe or maintenance, can it get back out? Today the only expressible spelling of "the design shall be *able* to enter `failsafe`" is `absence (state failsafe)`, which exits **1** with `verification/refuted` on the design that satisfies the intent and exits **0** on the design that violates it — both polarities inverted, both measured on `examples/uav-isr.sysml`. This plan closes both, and it does so on top of one ten-line engine change: `exploreMachine` already computes the successor relation and throws it away one line later.

It ships in nine lanes. **Lane A is the spine and is not optional**: one publishability predicate replacing the two duplicated conjunctions that exist today, **one exactness gate replacing the per-mechanism conditions on the whole increasing side**, two registers that make an unguarded absence claim or an ungated witness a red test rather than a review comment, the retained successor relation, one Tarjan pass, and two guards — a vocabulary ratchet and a widened claims guard — that land *before* the features they protect. **Lane B is a second spine** — lanes C, G and I depend on it and lane H depends on lane E; given A and B, lanes C, D, E, F and G may be re-ordered or dropped whole. The draft called B…I mutually independent, which its own dependency lines contradict (§4).

Nine of the eleven features can emit an **absence** claim — *not covered*, *no trap*, *not recoverable*, *guaranteed*, *holds on every maximal run*, *no fair cycle*, *no simulation relation*, *no cut set*, *current within this proof's scope*. That is the single way this lane starts lying, and it is one line away: recording the retained edge at the **admission** point in `exploreMachine` — where a newly discovered configuration is enqueued — instead of at the **revisit prune**, where the edge into an already-seen configuration is the one being discarded, yields the BFS spanning tree, acyclic by construction on every machine in this repository, and Tarjan over it names `{failsafe}` a bottom SCC on the flagship example — a shipped model reported as having an inescapable failsafe that does not exist. So the ordering lens is **risk retired**, not value delivered, and every absence claim in §3 carries the exact conjunction that licenses it, registered in one table.

**And the conjunction is not the same for all of them, which is the correction the adversarial review forced.** An absence claim's soundness under this engine depends on its **polarity in the edge relation**: the two claims that ship today are monotone-decreasing, which is exactly why the walk's deliberate over-approximation of time is sound for them, and most of the claims this plan adds are monotone-increasing, for which the same mechanism is a licence to lie. §2.3 states the rule and makes it a reflection test rather than a paragraph. Three contract sentences move with it (§2.1) and three of this plan's own draft claims were withdrawn or re-worded rather than shipped.

**A second review then broke the first fix in four places, and those corrections are in here too.** The publishability predicate is **two** conjunctions, not one — a single boolean would have turned the two shipped absence claims into refusals on any timed machine and emptied a true finding out of `reach`. There is a **second register**, for positive witnesses: a refutation, a named avoiding cycle and a published witness trace are increasing claims over the retained relation, and the draft gated none of them. And the hazard's own reachability moved: **`accept after(n)` is a parse error** (§0 row 22, measured), so a timed transition is API-only, every dwell fixture is factory-built, and the dwell census is re-priced as an SDK-population number rather than a claim about a user's corpus.

**Four reviews found four ways the walk's edge relation differs from the machine's, a fifth arrived while this section was being written, and the answer is structural rather than another patch — and the tree has since shipped the structure.** Round 1 found time (`after(n)` labels enter the alphabet and no clock advances). Round 3 found the **cooperative environment** — every trigger in the alphabet is offered wherever the walk takes an event, so `locked → nominal` exists in the walk only because the walk hands the machine `unlatch` (measured, §2.3) — and the **seeded store**, which under-approximates in the other direction, so a guard over an attribute with no declared literal manufactured a trap and a `not recoverable` at exit 1 on a correct design. Round 5 found the fourth and it was of a different kind: an edge **metaclass** simply absent from the step relation, so a `succession` between two states parsed clean, landed in the model and was never walked. That one is fixed at `a66ba1f` — and the way it was fixed is what this plan now stands on. `edgeCensus` (`explore.ts`) counts every edge-bearing element under a machine **without asking the walk** and puts each in a bucket that says what became of it; an edge in the `unaccounted` bucket fails a test **and refuses the machine**. So the question is inverted: **this plan stops enumerating the ways the relation can be wrong and requires instead that it be right** — one predicate, `walkIsExact`, on the whole increasing side (§2.3), whose element-set half is already carried by the shipped census and whose remaining three clauses are about what the walk *offers* at a configuration rather than which edges exist. Every increasing absence claim reads it; every **existential** witness reads its relation half, because a bound can hide such a witness and can never invent one; the two witnesses that are really **maximality** claims — a cycle with no exit, a run with no successor — read the whole of it, and the register's `kind` column is what makes that a test rather than a paragraph. The measured survey of every state machine in the tree (§5(d), re-taken at `dc6662c`) says the gate is **free on today's corpus and only partly falsifiable by it**: nine of eleven machines are exact, the two that are not are already suppressed today, no model contains a dwell or a named trigger — so clauses (b) and (c) are exercised only by fixtures this plan invents — while clause (d) and the element-set half now have real corpus witnesses, in the fixture models `c929278` and `a66ba1f` left behind.

Five of the eleven are **held behind a census the tool itself installs**, because their kill-measurement already reads *no* on this tree: 0 of 3 shipped machines are acyclic; 0 of every `.sysml` file in the tree relate two state machines by `refine` or `:>`; 0 of them carry a requirement that inherits a clause; exactly 1 part declares boundary ports over internal structure and it is degenerate; and the connector graph contains no dependency template at all, so conditions 1 and 2 as specified would fire on **100 % of ports on every model in the tree**. Each of those five is specified here in full, so that the day its census reads non-zero the build is a transcription and not a fresh design.

Nothing here creates a new exit-code contract. Four **sentences** inside three existing contracts move, and the behaviour lane's 0 row moves three times — `BEHAVIOUR_EXIT_CODES`' 0 and 2 rows (commits 6 and 16) and its 0 row again in commit 18, `FAULT_TREE_EXIT_CODES`' 2 row, `REFINE_EXIT_CODES`' 2 row — and §2.1 writes each one out, because a verdict routed to an exit code whose published sentence means something else is the laundering §2.2 exists to refuse. The claim vocabulary opens exactly once, from four words to six, and is then closed for the rest of the plan.

**Measured against `main @ dc6662c`, working tree clean.** Five commits landed under this plan while it was being written (§0.1) and every figure and every citation below is re-taken against that tree. Baseline: the counts this plan would otherwise quote — subcommands, validation rules, catalogue codes, property patterns, exit-code contracts, examples, test files, `.sysml` files in the tree — are **named by their guard rather than by their number** wherever a sentence can carry the guard instead. `test/unit/docs-counts.test.ts` is that guard for every prose figure (`COMMANDS.length`, `RULES.length`, `DIAGNOSTIC_CODES.length`, the example count, the two file counts); `test/unit/validation.rules.test.ts` pins `RULES.length`; `docs/CONFORMANCE.md`'s scorecard carries the suite figures and is itself checked. Where a number is unavoidable in prose it is stated once, at the point of use, with the guard that would redden if it moved. The two absolute figures this plan does still assert about the tree — that `COMMANDS.length` does not move and `RULES.length` does not move — are stated as *does not move*, which is what an implementer needs and what a test can hold.

---

## 0.0 The citation contract: line numbers are not normative anywhere in this document

Four revisions of this plan were spent re-pointing line numbers at a tree that kept moving underneath them, and roughly sixty percent of the last review's findings were exactly that. A 1,600-line plan pinned line-by-line to a repository under active change cannot converge. So the rule for this document, and it holds in every section:

- **An instruction names a SYMBOL and an ANCHOR.** *"In `reachOne`, after the unsupported refusal and before the product search"* — never *"insert at :1177"*. The symbol is what an implementer greps for; the anchor is what tells them which of its occurrences.
- **A line number, where one is kept, is a dated HINT.** The form is `` `explore.ts` (`reachOne`, ~:1199 as of `dc6662c`) `` — and every bare `` `file`:NNN `` still standing in this document is to be read that way, as a hint measured at `dc6662c` and not as an instruction. A hint that misses is stale, not wrong; the symbol beside it is the instruction and it is what the implementer follows.
- **An instruction that cannot be written without a line number is a sign the change is not yet understood.** Describe the edit by what it must achieve instead, and let the per-commit brief find the position.
- **The per-commit briefs carry the precision.** They are written fresh against the tree at implementation time, and that is the only place an exact anchor belongs. §4's *Files:* lists name files, symbols and the sentence that moves; they do not name positions.
- **A sentence being deleted or re-recorded is quoted, not located.** The standing rule in §4 already says this for deletions — grep for the SENTENCE across `test/` and `docs/`, never for the function that composed it — and it is now the rule for every re-record as well. A hand-pasted transcript is found by its text; it has never been findable by its line.

Two consequences worth stating before they surprise anybody. Nothing in this plan is blocked on a line number being right: every *Files:* entry resolves through a symbol name, a `it(...)` title, or a quoted string. And a reviewer who finds a stale number has found a stale hint, which is a one-word fix in a document, not a defect in a plan.

---

## 0. Corrections to the two source documents, measured before anything is built

Twenty-three statements in `docs/05-model-checking-literature.md`, the scope note, or `docs/04` have moved or are wrong. Thirteen of them would have produced a wrong line of code or a false finding. Rows 15–21 were added after the first adversarial review of this plan and rows 22–23 after the second; rows 15, 17, 19 and **22** are the four that gate the build. Everything below uses the measured form; **do not re-quote the originals into a commit message or a verdict line.**

| # | Stated | Measured | Consequence |
|---|---|---|---|
| 1 | "memory is bounded by `maxConfigs × (1 + \|alphabet\|)` edges — four edges on the shipped example" (scope note) | **Wrong, in the unsafe direction.** `FlightModes` (`examples/uav-isr.sysml`:111-121) declares 4 states and **5** trigger-less transitions over 4 configurations, so the relation is 4 nodes / **5** edges against a stated bound of 4. Exceeded on two of three shipped machines, because a nondeterministic choice point yields several successors on one input — which *is* the model's own headline `verification/nondeterministic-choice` row | State the bound as **one edge per innermost-level `stepConfig` call**, which is exact. Never re-quote the product form |
| 2 | `1 \| cover \| P` (scope-note dependency table) | **Overstated.** `search` (`patterns.ts`:857) already does the breadth-first product walk, already carries `ProductNode.parent`, already reconstructs the shortest path (`traceOf`, :1009) and already computes the exhaustiveness conjunction (:1178). The successor relation is never read | `cover` ships off the spine, not off P |
| 3 | `traceOf` at `patterns.ts`:1008 | :1008 is the JSDoc; the declaration is **:1009** | cosmetic; every citation here uses :1009 |
| 4 | `PATTERNS` at :132-172 | The table runs **:132-175**; :172 is mid-entry inside `response` | cosmetic |
| 5 | `checkProperty` lives in `src/semantics/mc/check.ts` (`docs/04` §3.8) | **That file does not exist.** `checkProperty` is `patterns.ts`:1085-1290 | pre-existing plan-vs-shipped drift; commit 0 fixes the sentence |
| 6 | `exploreMachine` at :405 | The declaration is **:418**; the walk body runs to :558 | cosmetic |
| 7 | `fault-tree`'s refusal points at `check-behaviour … --from-keywords` (`fault-tree.ts`:337-351) | **The pointer is dead.** Measured: `check-behaviour`'s flags are `element · pattern · max-configs · strict-vacuity`. `--from-keywords` is declared only on `obligations`. A user who follows the shipped sentence gets `unknown option` | Commit 5 fixes the sentence and adds the assertion that kills the class |
| 8 | the fairness set can default to "the transitions already named in `verification/nondeterministic-choice` rows" | **The rows exist; the names do not.** Both transitions at `autonomous` are anonymous and render as the identical placeholder `UAVSurveillanceSystem::FlightModes::«TransitionUsage»`, and `fires T` resolves by `declaredName` only | A fairness set addresses the **choice point's state** and, where present, a **trigger** — never a transition name |
| 9 | "ship the acyclic half of liveness first" | **0 of 3** shipped machines are acyclic; each is a single non-trivial SCC. The only acyclic machines in every `.sysml` file in the tree are two `off -> on` fixtures, whose terminal configuration is already a `verification/deadlock` row | 5a is specified in full and **held** behind commit 3's census |
| 10 | candidate 6 "the shipped examples contain none" | **Zero** `state def X :> Y` anywhere in every `.sysml` file in the tree; exactly **one** `refine` in the whole tree, requirement→requirement | 6 is held behind a census that already reads 0 |
| 11 | "`connectorEndsOf`, `bindingEquivalenceClasses`, `itemFlowsOf` and `propagateValues` already compute the value-flow relation the dependency template needs" | Three of the four contribute **nothing** on the flagship example: 0 non-library binding classes, 0 user item flows, 0 values propagated past the literal seeds, 0 relations joining two ports of one owner, 0 directed features inside any `port def`, 0 of 14 parts owning a State or Action | The Dependency Template is **absent from the model**, not uncomputed. Only the census ships |
| 12 | candidate 7's kill measurement: "if no `in` port fails condition 2, the check reduces to the dangling list" | The opposite is true and worse: **every** `in` port fails it, because no relation exists that could make one pass. 16 findings on `uav-isr` over 15 ports, 4/4 on `vehicle`, 6/6 on `views-tour` | The check is not redundant; it is empty |
| 13 | the rider: the two modalities differ on `FlightModes` "because the declaration-order tie-break means a simulation never reaches `failsafe`" | The fact holds; **the reason does not.** The measured reason is the `manual ⇄ autonomous` cycle inside the non-violating region. The tie-break is a fact about one simulated run | A modality computed from the tie-break prints a claim about the **simulator** as a claim about the **model** |
| 14 | `DIAGNOSTIC_CODES.length` is 103, and the `**N catalogue codes**` figure is a hand edit | **Neither number survives, and the second half is the durable correction.** The count is **100** at `dc6662c`, and it moves whenever a lane adds a code — so this plan never states it. The figure in `docs/AGENT-AUTHORING-CAMPAIGN.md` is **generated** by `npm run codes` and pinned against `DIAGNOSTIC_CODES.length` by `test/unit/docs-counts.test.ts`'s `catalogue codes` CLAIM | adding a code costs a regeneration, never a doc edit — and every guard line in §4 states a **delta**, never a total (§4 Standing rules) |
| **15** | candidates 1, 2 and 8 may print `covered`, `recoverable`, *"nothing this walk found is inescapable"* and a cut set under the four publishability conditions (`docs/05` §2) | **Unsound in one direction, and no bound sees it.** `machineAlphabet` (`explore.ts`:277, docstring :266-276) puts every `after(n)` label in the alphabet by design, `exploreMachine` offers every alphabet member wherever it takes an event (:457-460), and `matches` (`config.ts`:597-606) applies the dwell test **only** on the `timeout` branch — the walk issues no `timeout` and advances no clock. Executed on a two-dwell fixture — **`ModelFactory`-built, because `accept after(n)` does not parse; see row 22** — whose `after(5)` transition is declared before `after(10)`: `machineAlphabet → ["after(5)","after(10)"]`, the walk reports `configs 3, exhaustive TRUE, boundHit 'none'` and calls `B` reachable, while `runStateMachine` at every advance granularity (`[5]`,`[10]`,`[100]`,`3×8`,`1×12`) enters `B` on **no run** — `execute.ts`:1305-1308 fires `enabled[0]` | The edge relation is an over-approximation that is **not** a bound, so **every publishability condition is blind to it**. §2.3 states the **polarity rule**; after the third review found two more mechanisms (§2.3), the per-mechanism conditions are collapsed into ONE gate — `walkIsExact` — and every increasing absence claim reads it while every positive witness reads its relation half or is re-worded |
| **16** | candidate 5's refutation prints a lasso `standby → manual → (autonomous → manual)^ω` (`docs/05` §2) | A lasso is an ω-run. The finite-run semantics 5a must ship — which **this plan, not `docs/05`,** introduces — admits only finite maximal runs, and `BEHAVIOUR_EXIT_CODES`' 1 row spends the 1 on *"a witness trace of a run this semantics admits"* | §3.5a's semantic-profile field defines **both** run classes, and every 5a/5b verdict says which one it is about. §3.5b gains the Exit-code contract it lacked |
| **17** | candidate 2's `p` is read over any of the five atoms | `resolveProperty` (`patterns.ts`:539-550) applies no per-pattern kind filter, and `configStates` holds state ids only. A `fires`/`trigger` atom is a property of a STEP (`atoms.ts`:93-99, :346-348), and an `expression` atom needs the store §3.P deliberately does not retain — so the target set is empty and lands on §3.2b's second `fail` row: `verification/refuted`, **error, exit 1**, on a well-formed model | §3.2b gates the arm to `state` and `node` and refuses the other three as `verification/malformed-property`; §3.R takes the same gate |
| **18** | candidate 6 may print *"no simulation relation exists over the common labels …"* (`docs/05` §2) | `refinementExitCode` (`api/verification.ts`:2273-2288) has no bucket for a **decided** negative of this shape: `refined + notRefined === 0` returns **2** (:2280), whose published sentence says the model states no chain the `--via` family can read and nothing was decided | §3.6 gains an Exit-code contract and a Tests subsection; `REFINE_EXIT_CODES` (`sysprose-spec.ts`:154) gains one clause on its 2 row in commit 20, the way §2.1 writes one for `cover` |
| **19** | the scope note's hard constraint 3 — that the reserved-word guard covers this plan's new vocabulary once the forms are added | **Two of the four forms cannot be written at all, and the negative half of a third.** `negated()` (`claims.test.ts`:100-102) returns true when `NEGATION` (:93) matches the **matched span**, so any form containing `no`/`not`/`never` is defused at :157 before the allowance window is consulted. Executed on planted sentences: `no cut set` → **0** hits, `not covered` → **0**, `no simulation relation` → **0**; `recoverable` → 1, `guaranteed` → 1 | Commit 4 changes `negated()` itself (§2.6). Left alone, the guard §5(c) counts as one of two mechanisms is dead for exactly the three absence sentences this plan is organised around |
| **20** | `docs/05` §4's rejection of BDDs and symbolic representation | `docs/05`:295 carries the label *"This rejection is my inference, not a book claim"*, and :359 requires that label to travel wherever the inference is reused; §5 item 3 (the BDD ordering, and the explicit-state/symbolic scale figures) is a page its author did not open | §6.1 carries the label **and a trigger**, instead of shipping an unread-page inference as a settled, triggerless non-goal in a Reference doc linked from README |
| **21** | six further citations, re-measured after the review | liveness refusal **:1122-1146** (:1117-1121 are comment) · `exploreMachine` is called at **:1151**, and the unsupported refusal it guards closes at **:1169** · `ContractClause` **:193-209** (:193-220 runs into `ContractSubject`'s docstring) · `monitorStep` **:688-794** · the config-bound **test** is :533 and its `boundHit` assignment :534 · `judgeDerivation` **:1180**, docstring **:1156-1179** | Corrected throughout. The two load-bearing dispatch instructions are now phrased by **anchor** — "below the `const walk = exploreMachine(…)` call", "after the unsupported refusal" — not by number, so they survive the next commit that shifts the file |
| **22** | `docs/04`'s semantic profile describes `after(n)` as a dwell the explorer offers as a named event, and the first draft of §2.3 measured the time hazard on a fixture written as `.sysml` surface syntax — `transition failsafe accept after(5) then failsafeHold;` | **`accept after(n)` DOES NOT PARSE, and no user can write a timed transition in the notation at all.** Measured this session: `npm run check -- probe-after.sysml` → `expected: then \| -> found: (`, `FAILED — 8 error(s)`, rc=1 — one `no-viable-alt` per `accept`, and every following `then` in the block fails with it. `AcceptClause` is `'accept' payload=QualifiedName` (`sysml.langium`:214-215) and a QualifiedName admits no parentheses; there is **no `after` token** in the grammar and **no `attrs.after` write** anywhere in `map-to-model.ts`. The escaped spelling `accept 'after(5)'` does parse, but keeps the quotes: `attrs.trigger` is `'after(5)'` with them, `boundsSentence` (`explore.ts`:748-752) does no quoting, and `afterDuration`'s `/^after\s*\(\s*…\s*\)$/` (`config.ts`:265-270) returns `undefined` — a different trigger string, and **not** a timed transition | A timed transition is **API-only**, the same class of construct as `attrs.parallel`: reachable through `ModelFactory` (`{ trigger: 'after(5)' }`, as `semantics.mc.differential.test.ts`:403 already builds one) or through a numeric `attrs.after` written with `model.create` — **not** a `ModelFactory.transition` option, which accepts only `{ownerId, trigger, guard, effect}` and silently drops anything else (`factory.ts`:98-113). **The time clause stays** — the SDK is a supported surface and the over-approximation is real on it — but three things follow and are carried through §2.3, §3 and §4: every dwell fixture is built through the API in a `.test.ts` and **never** as a corpus `.sysml` file; **no time-clause assertion is made at the CLI level** in commits 6, 8, 9, 16 or 23; and the dwell census is re-priced as a census over **SDK/API-built** machines, because on any model a CLI command can load it is 0 by construction |
| **23** | `cover`'s `not covered` is a decided absence under the publishability conditions, and the bounds line names every parameter that decided it | **The seeded store is a sixth parameter, and when this row was first written no bound and no register row named it.** `seedStore` (`config.ts`) sets a feature only where `literalValueOf(f) !== undefined`, so an attribute declared without a literal is simply **absent** from the store; `evalStr` then yields `undefined`, and before `c929278` `guardHoldsStore` collapsed that into `false`, so the guarded edge was never offered and nothing said so. Reproduced at `2aced3c` on `package GuardProbe { part def Ctrl { attribute mode : Integer; state def Modes { state idle; state hazard; transition idle if mode == 3 then hazard; } } }`: `reach` printed `1 configuration(s) explored … exhaustive under {maxConfigs …, alphabet no named trigger}` with **every publishability condition of the day holding**, and raised `verification/unreachable-state`, `verification/dead-transition` and `verification/deadlock`. **`c929278` has since closed the decreasing half of this in the tree** — `ExploreResult.undeterminedGuards`, the fifth publishability conjunct and the `verification/guard-undetermined` warning — and it closed it **wider** than this row was written: the shipped predicate is *"a guard was consulted and decided nothing"*, which also catches a non-boolean operand under `not`/`and`/`or`, a mixed-type comparison and non-finite arithmetic. Re-executed at `dc6662c` on that same GuardProbe file: `undetermined under {…} — 1 guard(s) the walk could not evaluate; the unreachable, dead and no-way-out lists are WITHHELD`, one `verification/guard-undetermined` row, and **none of the three absence findings**. What is left for this plan is the **increasing** half | **Lifted, after the third review, from a §3.1 clause to a plan-wide disclosure and a gate clause; and after the fifth, wired to the field that shipped rather than to a narrower copy of it.** `boundsSentence` names the store, so every bounds line in every lane carries it (§2.3, §3.P); `--cover-required` **refuses to spend the 1** when every unreached cover state sits behind a guard the walk could not decide; the shape is recorded as a census field so the exposure is a number (§3.1); and **`ExploreResult.undeterminedGuards` — the shipped field, not a re-derived one — is clause (d) of `walkIsExact`**, because the same mechanism manufactures a trap, a `not recoverable` at exit 1 and a `no cut set` (§2.3, mechanism 3). A clause written to this row's original *"no declared value"* wording would read **empty** on `not mode` over a fully valued `mode`, and every increasing claim would publish over a relation missing an edge nobody decided — which is the exact failure clause (d) exists to prevent, re-entering through the definition |

**And what `docs/05` §5 flags as unverified on the page.** Item 2 (Baier & Katoen p.453, comparing over "the set of common atomic propositions") and item 4 (p.524, the `O(M·|S|)` simulation order) were **not read on the page by their own author**; item 5's Dependency Template and the SPARK `DERIVES` contrast carry the same label; item 3 (the BDD ordering and the explicit-state/symbolic scale figures) does too, and §6.1 is where this plan reuses it. Candidate 6 rests on 2 and 4; candidate 7 rests on 5. **Neither is cited as a source for a verdict anywhere in this document.** Candidate 6's labelling rule is declared as this tool's own choice, its cost is stated as "a genuinely new algorithm" rather than as a complexity bound, and candidate 7's conclusion is drawn from measurement on this tree and not from the book's transposition. **Where item 5 nevertheless shows up in prose — §3.7b's derived-vs-declared axis — it is now labelled unverified at the point of use and the sentence commit 14 ships into `docs/CONFORMANCE.md` states only the measured half** (correction 21's companion, §3.7b). `docs/05` §5's two labelled inferences ("liveness is cheap at this scale", "explicit-state beats symbolic below N states") travel with their label wherever this plan reuses them, which is §6.1 and nowhere else.

### 0.1 Five commits landed under this plan while it was being written, and this is what they moved

None of them is a lane here; all five are ground the lanes stand on. **Several things earlier revisions of this plan proposed to BUILD already exist**, and the rule for reading §3 and §4 is therefore: where this document describes a mechanism, the mechanism is described because a claim reasons about it, not because a commit adds it. A commit adds only what its own *Files:* list says it adds. Each item below was re-executed against `dc6662c` for this revision rather than taken from the commit message.

- **`c929278` — an undetermined guard is no longer indistinguishable from a false one.** `reach` used to publish `exhaustive` plus three absence findings on a model whose only transition is guarded by an attribute with no declared value. What SHIPPED, and what this plan therefore does **not** build: `ExploreResult.undeterminedGuards`, a `readonly UndeterminedGuardRow[]` populated by `stepCandidates`, which "returns the enabled transitions and the guards that decided" (`config.ts`); the three-valued `guardVerdictStore` beside it; a fifth publishability conjunct — `const guardsDecided = walk.undeterminedGuards.length === 0`, conjoined into `const publishable` in `reachOne`; the `verification/guard-undetermined` **warning**; and the `undetermined under {…} — N guard(s) the walk could not evaluate; the unreachable, dead and no-way-out lists are WITHHELD` qualification. **`undetermined` is deliberately WIDER than "no declared value"**, and the docstring on `guardVerdictStore` says so in as many words: it also covers a non-boolean operand under `not`/`and`/`or`, a mixed-type comparison and non-finite arithmetic — so `not mode` over a **fully valued** `mode` is undetermined while `mode` is decided. Any clause in this plan written as *"no declared value"* would be strictly narrower than the shipped predicate and would read green on a walk that is missing an edge; §2.3 spells clause (d) against the shipped field and nothing else. Three consequences run through this plan. (i) **`reach`'s golden output already moved**, so §3.P's *"the golden must not move"* differential is baselined on **`dc6662c`**; correction 23 below and §2.3's third mechanism are labelled with the tree they were taken on. (ii) **A bound does NOT withhold a deadlock row.** A bound stops the walk enqueueing successors and takes nothing from a configuration already dequeued and offered every input, so `recordDeadlock`'s subject is unaffected by it — which is a different fact from §2.4(b)'s Tarjan hazard, where a bound-dropped successor **does** leave a configuration looking like a sink *in the retained relation*. (iii) **A nondeterminism row IS withheld** when an undetermined guard sits strictly inside the level where the choice is reported, because that guard may have been the transition the priority rule would have picked — so §2.4(d)'s trigger is *"`nondeterministic > 0` **or** a nondeterminism row was withheld under that rule"*, or the simulator disclosure disappears on exactly the walks that least resemble the simulator.
- **`c37eb00` — `connectivity`'s self-contradiction is FIXED, and so is the same defect one level up.** It used to print *"every declared port is wired"* above three dangling ports its own connection list showed wired, because the wired and occurrence halves normalised the part reference differently. Re-executed at `dc6662c`: `connectivity examples/vehicle.sysml` prints `4 port(s), 2 connection(s), 4 connected, 0 unconnected`, the two connections, `every declared port is wired`, and the lifted-endpoint accounting line — **no `unconnected port usages` block at all**, exit 0. `ConnectivityReport.unreconciledPorts` exists and is the report's own check that the two readings agree; it is `[]` on the examples and non-empty only where they genuinely disagree. **This plan ships no commit for it**, and §3.7a cites the post-fix behaviour as the **baseline its tests re-run** rather than as a defect its census surfaces. Lane F's dependency lines say *needs the fixed inventory*, not *needs an unassigned fix*.
- **`a66ba1f` — every edge the machine has is walked, or the walk says which it did not.** `Succession` is now in `STEP_EDGE_KINDS` beside `TransitionUsage`; `SuccessionFlow` is refused by payload rather than by metaclass; `danglingTransitions` reads `CONTROL_EDGE_KINDS` so `first busy then nowhere;` and `transition busy then nowhere;` get the same answer. **And `edgeCensus` exists** — every edge-bearing element under a machine, counted off the model and not off the walk, each in exactly one bucket: `walked`, `opening`, `refused`, `off-stack`, `not-a-step`, `unaccounted`. It is published as `ExploreResult.census` and `MachineReach.census` (`--json` only). The `unaccounted` bucket is the failure bucket: a row in it **fails a test and refuses the machine**, through `unsupportedConstructs`, so an edge kind nobody enumerated cannot silently shrink an absence list. Re-executed at `dc6662c` on the probe that found the defect — three states, three transitions and one `succession degradedA then nominal` — `reach` now prints `4 of 4 transition(s) fired, 0 dead` and raises the nondeterminism row the fourth edge creates. **This is the generalisation the exactness gate was reaching for, and §2.3 is rewritten around it.**
- **`189fc6d` and `dc6662c` — the gate is 549 s, not 790 s, and the CLI campaign is restructured.** `test/campaign/cli.sysprose.test.ts` was 787 s of a 790 s run because every case spawned `npx tsx scripts/sysprose.ts`. `scripts/sysprose.ts` now exports `main(argv)` and runs `runMain` only when it was run as a script, and the campaign file keeps **two invokers**: `spawnCli(…)` for everything only a process can be wrong about — exit status, `-` on stdin, a payload past the pipe buffer, an unknown flag, an unreadable file, `--help`, one end-to-end run per exit contract — **and every solver-bearing subcommand, because z3's WASM module carries process-global state and does not survive being driven many times in one worker** — and `run(…)`, in-process, for what a case asserts about the TEXT. Measured at the gate: `npx vitest run` went **760.83 s → 548.74 s**, 0 failed and 0 solver aborts, over the file and test counts `docs/CONFORMANCE.md`'s scorecard records and `test/unit/docs-counts.test.ts` holds — **read them there rather than from this plan**, because they move with every commit that adds a test file and this document is not their guard. Every commit in §4 that budgets time, or that adds a case to that file, assumes **this** file: a case asserting text uses `run`, a case asserting the program or invoking a solver uses `spawnCli`, and a position in the file is named by its `it(...)` title. The failure mode of getting it wrong is a **green** run — vitest's own warning for an unhandled WASM abort says it "might cause false positive tests" — which is why the choice of invoker is part of a *Tests:* line and not a style preference.

---

## 1. What the tool has and lacks today, per candidate

Every "has" below is code that runs now; every "lacks" was reproduced this session.

| # | Candidate | What the tool already has | What it lacks — measured |
|---|---|---|---|
| **P** | the successor relation | `exploreMachine` computes every edge through `stepConfig` and discards it one line later at the revisit prune (`if (seen.has(key)) continue;`). `seen` is a `Set<string>` of configuration hashes; `Frontier` carries no identity. **What the machine's edge SET is, is already answered** — `edgeCensus` (`a66ba1f`) accounts for every edge-bearing element under the machine off the model — but the census counts edges, it does not relate configurations | No relation survives the walk, so nothing downstream can ask about cycles, bottom components, reverse reachability or acyclicity. `ExploreResult` has thirteen fields at `dc6662c` — `census` and `undeterminedGuards` among them — and **none of them is an edge between two configurations** |
| **1** | `cover` | `search` (:857) is already a breadth-first product walk with `parent` links and `traceOf`; five atoms; six patterns; the exhaustiveness conjunction at :1178 | No **existential** pattern. `pattern=existence` is refused (`verification/behaviour-unsupported-construct`, *"there is no flag that lowers it"*). The only expressible spelling of a positive reachability intent is `absence`, whose polarity **and** exit code are both inverted — measured rc=1 on the design that satisfies the intent, rc=0 on the design that violates it |
| **2** | recovery | `reach` reports unreachable states, dead transitions, deadlocks and nondeterminism; `recordDeadlock` (:631-648) already exempts `isFinalState` and `isTerminalNode` | Nothing computes what a run cannot leave. Measured on a five-state machine whose `failsafe ⇄ failsafeHold` is absorbing: *"5 configuration(s) explored, depth 4 — exhaustive … 5 of 5 state(s) reachable; 6 of 6 transition(s) fired, 0 dead"*, one pre-existing nondeterminism row, **exit 0, no finding** |
| **R** | modality | `fail` (`patterns.ts`:1219-1237) carries a witness, a code and exit 1 | `fail` means *there exists a run*, and nothing anywhere computes whether **every** run violates. Measured, the distinction separates real machines: `uav-isr` and the trap probe are *potential*; a mission DAG and a sink machine are *guaranteed* |
| **3** | `verify --why` | `encode.ts`:898 sets `(set-option :produce-unsat-cores true)` on every verify script; :923 labels every assertion `\|kind:qualifiedName\|` over four kinds — `axiom`, `premise`, `goal`, **`side`**; `z3-bridge.ts`:416 fills `CheckOutcome.core` on `unsat`; `coreSentence` (`smt.ts`:1014) already prints it for `axioms-inconsistent` and `vacuous`, **sorted** | The `proved` path drops it. `grep -rn 'negation\.core' src/ test/` returns **nothing** — the field is read nowhere in the tree. And `validation/stale-evidence` (`rules.ts`:1248) admits its own limitation verbatim at :1290: *"the digest is over the whole model, so this tool cannot say which of them moved"* |
| **4** | inheritance | `contracts` already prints `subject v : Vehicle (inherited)` — the tool owns the disclosure idiom | It withholds it for **clauses**. `clausesInheritedFrom` is populated only on the branch `clauses.length === 0 ? … : []` (`contracts.ts`:1085), so a child that writes one clause and inherits another gets `[]` and the reader is shown one clause where two apply. Measured population across every `.sysml` file in the tree: **0** |
| **7** | signature | `connectivityReport` (`analytics.ts`:1433) reports 15 ports / 9 connections / 14 connected / 1 unconnected on `uav-isr`, 5.08 ms warm; `portFacets` (`rules-connection.ts`:60) already resolves declared-or-inherited direction with **net conjugation** | The **intra-part** dependency relation the conditions need does not exist in these models (correction 11). The connector graph is one hop deep and bipartite: 9 directed edges, longest path **1**, intra-part edges **0** |
| **5a** | acyclic liveness | the liveness refusal at `patterns.ts`:1122-1146 | It returns **before** `exploreMachine` is called at :1151, so today a liveness row carries `configs: 0, exhaustive: false, witness: []` — **no graph is ever built for a liveness property.** And the engine has no finite-run semantics at all: it reasons only about finite **bad prefixes** |
| **5b** | fairness | `SYSPROSE_VERIFICATION_LIBRARY` (`verification-vocabulary.ts`:160-166) carries four `metadata def`s and the body-carrier idiom (`FaultHypothesis`, `PropertyPattern`) | No carrier for an assumption, no fair-SCC, and — measured — `bounds.alphabet` is `[]` on **all three** shipped machines, so environment justice has an empty domain exactly where it would be needed |
| **6** | simulation | `refine Abstract by Detailed;` between two `StateDefinition`s parses clean and lands as `Refine src=Detailed tgt=Abstract`; `:>` lands as `Subclassification src=Detailed tgt=Abstract` | `derivationsOf` (`refinement.ts`:1109) iterates **contracts**, so a `Refine` between two machines is invisible to it: measured, `refine <probe> --via refine` answers *"this model states no `refine` chain this lane can read"*, exit 2. The carrier exists; the reader does not |
| **8** | behavioural FTA | `judgeTarget` (`fault-tree.ts`:624-827) already owns the enumeration discipline: order-0 baseline, lexicographic `combinations`, superset pruning (*"MINIMALITY IS PRUNING, NOT FILTERING"*), `undecidedSets` tracked separately, three-valued `singlePointOfFailure`. The injection substrate works: seeding `navFail = false` leaves the hazard unreachable, `true` makes it reachable | `fault-tree` **refuses** a machine, and the refusal points at a flag that does not exist (correction 7). No failure-mode vocabulary |

---

## 2. The exit contract

### 2.1 Seven contract kinds exist, and this plan creates none

Measured: `ExitContract` (`scripts/lib/sysprose-spec.ts`:327) is `'report' | 'verify' | 'refine' | 'bounds' | 'write' | 'behaviour' | 'fault-tree'`, dispatched by `exitCodesFor` at :353-359. Six of the seven judge; `report` does not, and its 1 means *the model did not load cleanly* rather than *refuted*. Every feature here lands under one that already exists:

| Feature | Command | `exitContract` | Why this one and not a new one |
|---|---|---|---|
| P | — | — | no command, no output |
| 1 `cover` | `check-behaviour` | `behaviour` | it is a property stated on a machine and decided by the same walk |
| 2a traps | `reach` | `report` | `reach` refutes nothing; a trap is a finding **inside** a report, exit 0 |
| 2b `recovery` | `check-behaviour` | `behaviour` | the engineer named the state; its refutation is a refuted assertion |
| R modality | `check-behaviour` | `behaviour` | a field and a clause on an existing row |
| 3a `--why` | `verify` | `verify` | display only; it decides nothing |
| 3b staleness | `npm run check` | `check` (`CHECK_EXIT_CODES`) | it is a validation rule; **`RULES.length` stays 25** |
| 4a disclosure | `contracts` | `report` | reports only, never a truth verdict |
| 4b specialize | `refine` | `refine` | a new **value** of `--via`, not a subcommand |
| 7a census | `connectivity` | `report` | a flag on the existing command |
| 7b conditions | `connectivity` | `report` | a structural disagreement is not a refutation |
| 5a / 5b | `check-behaviour` | `behaviour` | as 1 |
| 6 | `refine` | `refine` | it shares 4b's `--via` value |
| 8 | `fault-tree` | `fault-tree` | it reuses `judgeTarget`'s enumeration and its exit rules |

**The two places an eighth kind could be argued, and why neither earns one.**

- **`cover`'s `not covered`.** It is a *decided absence*: neither a discharged obligation (0) nor a refuted one (1). `BEHAVIOUR_EXIT_CODES`' **2** row already reads *"or ANY undecided property"*, and `not covered` is decided — so the row gains one clause naming it, rather than the contract gaining a kind. The clause is: *"…or a `cover` property whose behaviour this walk did not find on any run it saw whole, which is a missing behaviour and not a violated requirement — `--cover-required` spends the 1 for it instead."* One sentence in one contract beats an eighth contract that would then have to be quoted by `renderCommandUsage`, the reference generator and `test/unit/cli-reference.test.ts`'s per-row assertion.
- **`reach`'s trap row.** A trap is a finding about a machine, exactly like `verification/unreachable-state`, and `reach` is `report`: exit **0** with findings. Giving `reach` a judging contract would change the meaning of its existing 1 — which today says *the model did not load cleanly* — for every one of its shipped rows.

**Four contract SENTENCES move, across three of the seven constants, in five edits — and the behaviour lane's 0 row is one of them, three times.** The draft of this plan said only the 2 row moved, and closed the subject with *"Nothing else in any of the seven changes"*; that was wrong in the direction that matters, and the first review caught it. The revised version then said the constant did not move again after commit 16, and the **third** review caught that too — 5b's fair pass discharges under none of the three shapes commit 16 leaves behind (the row below, and §3.5b). Measured, `BEHAVIOUR_EXIT_CODES` (`sysprose-spec.ts`:201) publishes its **0** as *"every property stated on this machine was shown to hold **on every reachable configuration, over a graph this walk saw whole**, and there was at least one of them to decide"*. Today that sentence is true by construction: exit 0 requires every row to be `pass`, and `pass` is unreachable past the publishability conjunction at `patterns.ts`:1178, so **exit 0 entails an exhaustive walk**. Two of this plan's verdicts break that entailment:

- **`covered` is existential and explicitly stands on a partial walk** (§3.1). `check-behaviour <reachable probe> --element M --pattern "pattern=cover, …" --max-configs 2` yields one `covered` row, `counts.failed = 0`, nothing vacuous or inconclusive ⇒ **exit 0**, while `boundHit !== 'none'`. And even on an exhaustive walk a cover is Manna–Pnueli **Guarantee** (`◇β`) witnessed on ONE run: on the `cover-reachable` probe `state failsafe` holds at exactly one of the reachable configurations, so *"held on every reachable configuration"* is false of it in a second, independent way.
- **5a's `pass` holds on every maximal RUN**, not on every reachable configuration, and commit 16 decides a liveness pattern — which falsifies the 2 row's clause *"a liveness pattern no bad-prefix search decides"* the moment it lands.

So the contract moves as follows, and the edits are commits, not review comments:

| Constant | Row | Moves in | The edit |
|---|---|---|---|
| `BEHAVIOUR_EXIT_CODES`:201 | **0** | commit 6 | *"every ASSERTION stated on this machine was shown to hold on every reachable configuration, over a graph this walk saw whole, **and every `cover` stated on it was witnessed on a run this walk saw**, and there was at least one of them to decide"* |
| `BEHAVIOUR_EXIT_CODES`:201 | **2** | commit 6 | the `not covered` clause quoted above |
| `BEHAVIOUR_EXIT_CODES`:201 | **0** and **2** | commit 16 | 0 gains *"…or, on an acyclic graph, on every maximal run"*; 2's *"a liveness pattern no bad-prefix search decides"* narrows to *"a liveness pattern on a graph that is cyclic or was not seen whole"* |
| `BEHAVIOUR_EXIT_CODES`:201 | **0** | **commit 18** | 0 gains a **third** discharge shape: *"…or, under a declared `FairnessAssumption` named on the verdict line, on every fair run of a graph this walk saw whole"*. **The draft said this constant did not move again after commit 16, and that was wrong on measurement.** After commit 16 the 0 row publishes three shapes — an assertion holding on every reachable configuration over a graph seen whole, a `cover` witnessed on a run this walk saw, and, **on an acyclic graph**, every maximal run — and 5b's `holds under fairness` is none of them: it is run-wise rather than configuration-wise, it is not a cover, and 5b runs **only** on cyclic graphs (§3.5a row 1 refuses whenever `acyclic !== true`), over the ω-run class §3.5a's profile invents for this arm alone. Without this edit `check-behaviour <cyclic fair model>` exits 0 while its own `--help` and the byte-pinned `docs/CLI-REFERENCE.md` publish a sentence asserting something the run did not establish — the third instance of the defect §2.1 exists to close. Commit 18's byte-identity assertion narrows accordingly (§3.5b, §4 commit 18) |
| `FAULT_TREE_EXIT_CODES`:230 | **2** | **commit 21** | a **replacement, not a removal**, and the assignment is single. *"a state machine passed as `--element` (contract-level fault trees do not cover behaviour)"* becomes *"a state machine whose failure modes this command found none of"* — the answer commit 21 actually returns. The draft assigned this edit twice, to commit 21's Files list and to commit 23 here, and the two orderings are not interchangeable because commit 23 is HELD behind commit 21's census, which §3.8 and §5 expect to read **0**: editing in 23 leaves `--help` and the byte-pinned `CLI-REFERENCE.md`:48/:400 publishing a refusal the command stopped performing, indefinitely; deleting rather than replacing in 21 leaves the most common cause of that exit unpublished. **Commit 23 changes nothing further in this constant** |
| `REFINE_EXIT_CODES`:154 | **2** | commit 20 | one clause naming a **decided** no-simulation result (§3.6), so it is not filed under *"states no chain the `--via` family can read"* |

Nothing else in any of the seven contracts changes, and **no eighth kind is created**. That sentence has now been wrong twice, so it is stated as a rule with a test rather than as a promise: **every commit that creates a new discharge shape re-reads the row it discharges under, and the byte-identity assertions between neighbouring commits are scoped to the rows those commits do not touch** (commit 18's, narrowed in §3.5b, is the one this rule was written from). Each edit is asserted in `test/unit/cli-reference.test.ts`'s per-contract block (the `BEHAVIOUR_EXIT_CODES` block at :206-214) in the commit that makes it, because the same constant is rendered into `--help` and into the byte-pinned `docs/CLI-REFERENCE.md` by `exitCodesFor`. **The alternative — routing `covered` on a non-exhaustive walk to exit 2 — was considered and rejected:** it would make `--max-configs` change the claim of a witness that a bound can hide and can never invent, which is the one thing §3.1's condition row is right about.

### 2.2 The claim vocabulary opens once, from four words to six

`PropertyClaim` (`patterns.ts`:270) is `'pass' | 'fail' | 'vacuous' | 'inconclusive'`. It gains exactly two words — `'covered' | 'not-covered'` — at the `cover` commit, **used only by `cover`**, and is then **closed for the rest of this plan**. Every later feature reuses `pass`/`fail`:

- `recovery` is a universal assertion (`AG EF p`) the author wrote. Its exhaustive refutation is a violated requirement: `fail`, `verification/refuted`, exit 1. **No new word, and no rendering of one word as another** — the JSON claim and the printed sentence must agree.
- `existence` / `response` under 5a are assertions: `pass` / `fail`.
- `cover` is the only feature here whose negative answer is *a behaviour the design does not admit* rather than *a requirement the design violates*, which is exactly why hard constraint 4 exists.

**Why not launder it into the existing four.** The cheap option — `covered ⇒ pass`, `not covered ⇒ inconclusive` — files a **decided** answer under the word this tool reserves for **undecided**. That distinction is the whole load-bearing content of the exit contract, and saving six lines by dissolving it is the one economy this lane cannot make.

**The four sites that move together, or the run silently exits 0.** A word added to `PropertyClaim` and not to `counts` leaves every bucket at zero with `rows.length > 0`, which falls through the ternary at `patterns.ts`:1375-1380 to exit **0** — a green run that decided nothing. The sites, measured: `counts` (:1369-1374, filters by literal string) · `exitCode` (:1375-1380) · `BehaviourVerdict`/`judgeBehaviour` (`scripts/sysprose.ts`:410-418) · the printed sentence at `scripts/sysprose.ts`:3235, *"pass, fail, vacuous, inconclusive are the four words this command reaches"*, which appears in **every transcript** — plus `docs/CONFORMANCE.md`:882.

**The guard that makes the failure impossible:** one assertion that `counts.passed + counts.failed + counts.vacuous + counts.inconclusive + counts.covered + counts.notCovered === rows.length`, on every behaviour fixture.

**The new arithmetic:**

```
exitCode =
  counts.failed > 0                                             ? 1
: coverRequired && counts.notCovered > 0                        ? 1
: counts.vacuous || counts.inconclusive || counts.notCovered
    || rows.length === 0                                        ? 2
: 0                                     // `covered` and `pass` are both discharged
```

`--cover-required` **raises the exit code and never the claim**: promoting `not-covered` to `fail` would print `verification/refuted` about a design that violates nothing — the exact defect candidate 1 exists to fix, reproduced by the fix. A test asserts both spellings produce byte-identical claim words and different exit codes.

**Severity is a property of the code — but the shipped code does not yet read it that way, and commit 6 is what makes the sentence true.** The intent stands: a catalogue entry carries one severity, `test/unit/diagnostic-codes.test.ts`:67-89 asserts `VERIFICATION_ERROR_CODES` and `VERIFICATION_WARNING_CODES` (`src/api/verification.ts`:1078 and :1061) equal the catalogue's marked `verification/*` entries exactly, and **no flag may re-grade a code**. What the review measured is that the behaviour lane does not honour it: `behaviourReport`'s findings loop hardcodes `severity: row.claim === 'fail' ? 'error' : 'info'` (`patterns.ts`:1401), so severity is a function of the **claim** with per-branch overrides above it (`--strict-vacuity`'s own branch at :1384-1397 `continue`s before :1401). A `not-covered` row is not `fail`, so `verification/cover-required` would be catalogued `error` and **emitted `info`** — and the guard cited compares two hand-maintained constants against the catalogue, never an emitted diagnostic, so it stays green through exactly that drift. Commit 6 therefore ships three things together: a dedicated findings-loop branch for `not-covered` under `--cover-required` (severity `'error'`, mirroring :1384-1397), the registration of the new code in `VERIFICATION_ERROR_CODES`, and **the assertion this plan assumed already existed** — for every diagnostic any behaviour fixture emits, its severity equals the catalogue's severity for its code.

**And the precedent cited for the two-code design does not exist.** Measured: `verification/vacuous` and `verification/vacuous-property` never coexist. The loop at `patterns.ts`:1384-1397 handles a `vacuous` row by `continue`-ing with **no** finding when the flag is absent and by pushing exactly one `verification/vacuous-property` when it is present — one code or none, never two — and the catalogue says so verbatim at `diagnostic-codes.ts`:586: *"`check-behaviour` raises it from a third row, **which carries no code of its own**."* The SMT lane is a ternary substitution too (`api/verification.ts`:1626). So the two-code design is **this plan's own choice, not an inherited pattern**, and the reason is stated rather than borrowed: the info row must survive so that a `--cover-required` run and a plain run print the same claim word and the same `verification/not-covered` finding, differing only by the added error and the exit code — which is what §3.1's byte-identity test asserts. An implementer copying the substitution shape literally would drop `verification/not-covered` on the flagged run, and that is the failure this paragraph exists to stop.

**`--allow-inconclusive` is untouched.** It is scoped over SMT-lane codes (`docs/04` §2) and the behaviour lane's `verification/behaviour-unsupported-construct` is published as un-lowerable. Nothing in this plan widens it, and no new code joins its scope.

### 2.3 The publishability spine, and the absence-claim register

The rule that governs every absence claim exists **twice** today, as a local `const publishable` in `reachOne` (`explore.ts`:786-787) and a local `const exhaustive` in `checkProperty` (`patterns.ts`:1177-1178), each with a comment saying the other must not be deleted alone. This plan adds five more readers of it. **Commit 1 lifts it into one exported predicate and one register**, before anything reads it.

```ts
// src/semantics/mc/publishable.ts   (new, commit 1)
export interface Publishability {
  readonly exhaustive: boolean;      // walk.exhaustive — boundHit === 'none'
  readonly alphabetOffered: boolean; // every named trigger was actually offered
  readonly supported: boolean;       // walk.unsupported.length === 0
  /** The fifth clause, SHIPPED at `c929278` and not built here (§0.1):
   *  `walk.undeterminedGuards.length === 0` — no transition guard was
   *  consulted and left undecided. Transcribe it as that expression and
   *  nothing else. "No declared value for a feature it reads" is STRICTLY
   *  NARROWER than the shipped predicate — `guardVerdictStore`'s own docstring
   *  says `'undetermined'` also covers a non-boolean operand under
   *  `not`/`and`/`or`, a mixed-type comparison and non-finite arithmetic, so
   *  `not mode` over a fully valued `mode` is undetermined while `mode` is
   *  decided — and a narrower copy would let commit 1 regress a shipped
   *  withholding on a walk its own byte-equality gate cannot see, because none
   *  of the six examples carries a guard at all (§5(d)).
   *  `verification/guard-undetermined` is the warning that prints where it
   *  fails, and the decreasing lists are emptied rather than shortened. */
  readonly guardsDetermined: boolean;
  /** found.boundHit === 'none'. PRODUCT SEARCH ONLY. On a walk-only claim
   *  no search ran, there is no `found`, and this field is absent — never
   *  `false`, which would print "bound exhausted" about a bound nobody hit. */
  readonly searchComplete?: boolean;
  /** The conjunction over the fields present. What a monotone-DECREASING
   *  claim asks for. `reachOne` and today's `checkProperty` read THIS, which is
   *  why they stay byte-identical on every model, timed or not, and it is the
   *  ONLY thing this plan asks of the claims that ship today. */
  readonly decreasingOk: boolean;
  readonly sentence: string;         // the qualification string the row prints
}

/** THE GATE FOR THE WHOLE INCREASING SIDE. One predicate, two named halves.
 *  Read `walkIsExact` from an increasing ABSENCE claim; read
 *  `relationIsTheMachines` from an EXISTENTIAL witness (a bound can hide such a
 *  witness and can never invent one); read `walkIsExact` again from a
 *  MAXIMALITY witness — W3's cycle with no exit, W4's run with no successor —
 *  which a bound and an undecided guard both manufacture. Nothing on the
 *  increasing side reads anything else from this family, and the register's
 *  `kind` column is what selects between the two readings. */
export interface Exactness {
  /** The walk saw the graph whole: `walk.exhaustive` ∧ `walk.boundHit === 'none'`
   *  ∧ `walk.unsupported.length === 0`. Both conjuncts of the first are stated
   *  because the unsupported early return sets `exhaustive: false` with
   *  `boundHit: 'none'` and a bound sets `boundHit` before it `continue`s —
   *  neither implies the other. The `unsupported` conjunct is also where the
   *  ELEMENT-SET half of exactness is enforced; see the note below. */
  readonly seenWhole: boolean;
  /** THE PROPERTY, and the three clauses are how it is checked — not what it
   *  means. What it means: every edge the machine has was retained, and every
   *  edge retained is one the machine has.
   *
   *  The first direction is answered OFF THE MODEL by `edgeCensus`
   *  (`explore.ts`, shipped at `a66ba1f`) and needs no clause here: an edge
   *  under the machine that the relation does not follow and nothing refused
   *  lands in the census's `unaccounted` bucket, which REFUSES the machine
   *  through `unsupportedConstructs` — so `seenWhole` is already false and no
   *  absence, increasing or decreasing, is published over it. That is why this
   *  field has no clause (e) for the succession hole that found it (§0.1).
   *
   *  The three clauses below are the OTHER direction, and they are all of one
   *  kind: an edge that IS in the relation but whose availability at a
   *  configuration the walk gets wrong. The census cannot see any of them,
   *  because to the census the edge is present and walked.
   *   • (b) `walk.timedTransitions` is empty — no transition of this machine is
   *     a dwell, whether or not it contributed a label to the alphabet. The
   *     walk offers the edge without waiting out its dwell, and advances no
   *     clock;                                                               AND
   *   • (c) `walk.alphabet` is empty — this engine cannot establish that an
   *     offered trigger is one the environment could actually supply, so the
   *     only alphabet it can be exact over is the empty one;                 AND
   *   • (d) `walk.undeterminedGuards.length === 0` — no transition guard was
   *     consulted and left undecided. THE SHIPPED FIELD (`c929278`), read as
   *     the shipped predicate: not "no declared value", which is narrower and
   *     which reads empty on `not mode` over a fully valued `mode`. */
  readonly relationIsTheMachines: boolean;
  /** Both. NAMED `walkIsExact`, which is what every register cell, verdict row
   *  and MUST-NEVER in this plan calls it; the function that computes an
   *  `Exactness` is `walkIsExact(walk, bounds)` and returns this field under
   *  the same name, so a row wired to `walkIsExact` names a field that exists.
   *  (An earlier draft declared it `exact` here and used `walkIsExact`
   *  everywhere else, which would have landed commit 1's reflection test red
   *  against a producer with no such field on nine rows.) */
  readonly walkIsExact: boolean;
  /** Which clause failed, for the `inconclusive` sentence. Exactly one is
   *  reported, in THIS order, so two machines that fail for two reasons never
   *  print the same sentence:
   *    'bound'       — !walk.exhaustive with a boundHit
   *    'unsupported' — the early return for a refused construct, which includes
   *                    an `unaccounted` census row
   *    'environment' — `alphabet ∖ timedLabels` non-empty: a named trigger that
   *                    is not a dwell label. FIRST of the three relation
   *                    clauses, because an author whose machine names `abort`
   *                    has something to do about it and the dwell sentence
   *                    would send them to the wrong carrier (§3.R rows 5-6)
   *    'time'        — not the above, and `timedTransitions` non-empty
   *    'store'       — neither, and `undeterminedGuards` non-empty
   *  The draft ordered 'time' before 'environment', which contradicted §3.R's
   *  own row-precedence test (row 5 beats row 6 on a machine carrying both). */
  readonly failedClause:
    | 'bound' | 'unsupported' | 'environment' | 'time' | 'store' | null;
  /** The one-line reason, printed beside every claim this gate withholds. */
  readonly sentence: string;
}
```

**One name per predicate, and the numbered-condition vocabulary survives only on the decreasing side.** `walkIsExact(walk, bounds): Exactness` is the **function**; where a register cell, a verdict row or a MUST-NEVER says **`walkIsExact`** it means that function's `walkIsExact` field, and where a row needs one half it names the half — `seenWhole` or `relationIsTheMachines`. The numbered conditions belong to `Publishability` and to nothing else, and the mapping is recorded once, here, so an older reading of a §3 row can be checked against it: PC1 → `Publishability.exhaustive`, PC2 → `.alphabetOffered`, PC3 → `.supported`, PC4 → `.searchComplete`. **There is no PC5 and there never was one in this document's own vocabulary** — the draft's fifth, time-only condition has no numbered successor; it is a clause of `relationIsTheMachines`, and a clause of the gate is named by its letter and its producer, never by a number. `Publishability.guardsDetermined` shipped at `c929278` and has no number either. **No `PC` name appears in `publishable.ts`, in a register cell, in a verdict row, in a MUST-NEVER list or in a test name**, and a cell naming one is a red test in exactly the way a per-mechanism conjunction is — the numbers are what let the last two rounds of this defect be re-argued one row at a time, and they survive here only as a decoder ring for the decreasing conjunction.

`exhaustive`, `alphabetOffered` and `supported` are `reachOne`'s conjunction verbatim; `searchComplete` is `checkProperty`'s extra conjunct; `guardsDetermined` is the fifth conjunct that shipped at `c929278` (§0.1). Together they are `decreasingOk`, which is what the claims that ship today already read and what they keep reading, unchanged, byte for byte — against the **`dc6662c`** golden, which is the baseline commit 1's byte-equality gate is measured on.

**Why the gate is a predicate and not a list, stated once here and not re-litigated per feature.** Five readers have now found five distinct ways the retained relation differs from the machine an author wrote, one per review round, each invisible to the condition set built for the last one. That is not five bugs; it is one observation about the method. Enumerating mechanisms cannot converge, because the enumeration is written by reading the code and the next mechanism is precisely the one the code did not make visible. **So the question is inverted, and the tree has already shipped the inversion:** `edgeCensus` counts the edge-bearing elements under a machine **without asking the walk** and requires each one to land in a bucket that says what became of it. An edge nobody thought about does not shrink an absence list quietly; it lands in `unaccounted`, fails a test and refuses the machine. The five mechanisms below are the **evidence for that rule, not the definition of it**, and they divide cleanly along the line the census draws:

1. **Time, over-approximating — the walk's offering, not the edge set.** `machineAlphabet` (`explore.ts`) puts every `after(n)` label in the alphabet by design; `exploreMachine` offers every alphabet member wherever it takes an event; `matches` (`config.ts`) applies the dwell test **only** on the `timeout` branch, and the walk issues no `timeout` and advances no clock. The edge is in the relation; what is wrong is when it is available. **Clause (b).**
2. **The cooperative environment, over-approximating — also the offering.** Every trigger in the alphabet is offered wherever the walk can decide that the interpreter takes its next event — at a configuration where no completion transition is due, and at one where the 64-step chase budget is spent with a completion transition still due — whatever an environment would actually send there. *[Dated note, 2026-10-15 (O1 `behaviour-sound`, review B's M1): this item first read that every trigger was offered everywhere, unconditionally, which was the walk at `dc6662c`. H1 (`0c9d2bd`) made the walk obey run-to-completion and offer an event only where no completion transition is due, which lost the runs the interpreter takes where its chase budget stops (§8.5); since §8.5 the walk offers the alphabet there too. On a walk that finished, where an event arrives is now the interpreter's exactly, and an absence the walk publishes is exact over that semantics — the U2 fallback, which would have offered the alphabet on whole completion cycles, was not needed. The one place the two part is one the walk cannot decide: where nothing is due but a completion transition whose guard is undecided, the interpreter reads the guard as false and takes its next event, and the walk offers no trigger — it fails closed, and reading 3's store clause withholds every absence on the machine (§8.7). What stays over-approximated is WHICH trigger arrives: every one, at every such place.]* Measured on a clean-loading file — `state nominal; state locked; transition nominal then locked; transition locked accept unlatch then nominal;` — `reach` prints `2 configuration(s) explored, depth 1 — exhaustive under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet unlatch}`, `2 of 2 state(s) reachable; 2 of 2 transition(s) fired, 0 dead`, rc=0, no findings. Every publishability condition holds — the guard clause included, since this machine has no guard at all — and no transition is a dwell, so the retained relation is one SCC of two containing the opening: exemption 3 fires, §3.2a would publish *no component of this walk is inescapable beyond its endings*, and §3.2b would answer `recovery p = state nominal` with `recoverable` at exit **0** — about a design in which `locked → nominal` exists only because the walk hands the machine `unlatch` wherever it takes an event. In the system where `unlatch` never arrives, `locked` is an inescapable mode: the defect §3.2a exists to find, published as its negation. **Clause (c).**
3. **The undecided guard, under-approximating — the offering again, in the other direction.** `seedStore` (`config.ts`) sets a feature only where `literalValueOf(f) !== undefined`, so a guard over an attribute declared without a literal evaluates `undefined`; before `c929278` `guardHoldsStore` collapsed that into `false` and the machine's edge was simply missing from the walk with nothing said. Measured at `2aced3c` on `attribute resetOk : Boolean;` with `transition nominal then degradedA; transition degradedA then degradedB; transition degradedB then degradedA; transition degradedA if resetOk then nominal;`: `3 configuration(s) explored, depth 2 — exhaustive under {…}`, `3 of 4 transition(s) fired, 1 dead`, rc=0, every publishability condition of the day holding. **`c929278` closed the decreasing half** — re-executed at `dc6662c` the same file reports `undetermined under {…} — 1 guard(s) the walk could not evaluate`, `3 of 4 transition(s) fired, dead withheld`, rc=0 — and left the increasing half exactly where it was: the retained relation still holds a non-trivial bottom SCC that does not contain the opening and whose states are neither final nor terminal, so all three of §3.2a's exemptions still pass, and without a gate §3.2a would publish `trap — 2 configuration(s) form a set nothing leaves: {degradedA, degradedB}` and §3.2b would answer `not recoverable: 2 configuration(s) cannot reach \`state nominal\``, `verification/refuted`, **error, exit 1**, on a design whose escape edge the model states. **Clause (d)**, and it reads the field `c929278` shipped rather than a narrower re-derivation of it.
4. **The unlabelled dwell — the same mechanism as 1, reached through the producer nobody instrumented.** A transition carrying a numeric `attrs.after` and **no** `attrs.trigger` is timed by the tool's own predicate (`afterDuration` reads the number before it tries the string), is a **completion** transition to `isCompletion` so `matches` never reaches the dwell test, and contributes **nothing** to the alphabet because `triggerLabelOf` is `''`. Measured on a `Model`+`ModelFactory` machine — `failsafe --after(5)--> failsafeHold`, `failsafe --after(60)--> standby`, `failsafeHold --after(5)--> failsafe`, all three written `m.create('TransitionUsage', {attrs:{after: n}})` — `afterDuration(t1) = 5`, `isCompletion(t1) = true`, `alphabet = []`, `configs 3 exhaustive true boundHit none unsupported 0 offered [] fired 3 reachable 3`. A clause (b) scoped to *alphabet contributors* reads **empty** here, clause (c) reads empty and clause (d) reads empty — the gate would return true on a machine every one of whose edges is a dwell the walk erased. **So clause (b)'s producer is the TRANSITION SET and not an alphabet subset**, the `timedLabels ⊆ alphabet` containment and the *"clause (c) entails clause (b)"* inference that rested on it are **deleted**, and the per-step disjunction tests `afterDuration` on the **step's transition id** and never on the recorded label, which for such a step is `''`. This one is not a fifth mechanism; it is the first mechanism read through the wrong field, and it is the sharpest argument in this section against clause-by-clause reasoning.
5. **The missing edge KIND — the element set, and the one the census now owns.** A `succession degradedA then nominal;` written between two states of a `state def` parsed clean, landed in the model as a real edge, and was dropped by the step relation because that relation enumerated `TransitionUsage` alone. Every clause above read green on it: no dwell, no alphabet, no guard, exhaustive, nothing unsupported. It manufactured a trap and a `not recoverable` at exit 1 in the increasing direction **and** invented a `verification/unreachable-state` and a `verification/deadlock` in the decreasing one — the only mechanism so far that falsifies both sides. **It is FIXED at `a66ba1f`** (`STEP_EDGE_KINDS` is `{TransitionUsage, Succession}`; `SuccessionFlow` is refused by payload) and, more to the point, the *class* is closed: `edgeCensus` reads its domain off `model.descendants(machineId)` — every element carrying an endpoint — so a sixth edge kind lands in `unaccounted`, refuses the machine, and is caught by the census's own test before any absence is published. Re-executed at `dc6662c`, the probe walks `4 of 4 transition(s) fired, 0 dead` and raises the nondeterminism row the fourth edge creates.

**What that leaves the gate to do, exactly.** `relationIsTheMachines` asks one question — *is the relation this walk retained the machine's relation?* — and it is answered in two places, deliberately: the **element set** by the shipped census, which needs no clause here because an `unaccounted` row already refuses the machine and therefore already falsifies `seenWhole`; and the **availability of an edge at a configuration** by the three clauses, which the census cannot see because to the census those edges are present and walked. A sixth mechanism of the first kind costs this plan nothing — the census catches it and no register row, verdict table or commit moves. A sixth mechanism of the second kind costs one clause inside `Exactness` and, still, no register row, no verdict table and no commit. That is the whole property the collapse was built for, and it is why the answer to *"a fifth mechanism will be found"* is not a fifth patch.

**What the gate costs, and where it is unfalsifiable.** Clause (c) is the expensive one: *the alphabet must be empty*. This engine has no carrier for "which triggers can the environment actually supply", so the only alphabet over which it can honestly claim exactness is the empty one — and that is a real narrowing, not a formality. It means A6 (traps), A7 (`recoverable`) and A11 (`no fair cycle`) publish **only** on completion-driven machines. §5(d)'s measured survey says what that costs today, and it is the kill-measurement every feature that reads this gate is retired on: all eleven analysable machines in this tree have an empty alphabet and **no dwell transition**, so the gate suppresses nothing that ships — and **no model in the corpus can falsify clause (b) or clause (c): there is no `after(n)` and no `accept` anywhere in it.** Clause (d) is the exception, and it is a recent one: `test/fixtures/verification/models/guard-undetermined.sysml` (`c929278`) carries an undecidable guard and two decided controls, so that clause has a corpus witness and this plan's trapguard fixtures extend a family rather than inventing one. Every `inconclusive` path this predicate creates is exercised only by the fixtures this plan invents (the latch machine, the trapguard machine, the preempted-dwell machine, and the numeric-`attrs.after` machine of reading 4 above), which makes those fixtures the only coverage those branches will ever get and not optional colour. **The element-set half is the exception and it is worth saying why:** `census.unaccounted` is checked on every machine every walk, including all six that ship, so the one clause of exactness with real corpus coverage is the one this plan does not implement. §5 states this plainly rather than implying the corpus exercises them, and each affected feature's census row carries the same number as its own kill-measurement.

**And one thing the gate does NOT cover, which must print anyway.** `walkIsExact` says the walk explored the machine's relation. It does not say the walk explored what the **shipped simulator** does: measured, `verification/nondeterministic-choice` reads **1** on `UAVSurveillanceSystem::FlightModes` (at `autonomous`) and **1** on `VehicleModel::VehicleStates` (at `idling`) — on two of the three shipped machines the walk explores both branches of a declaration-order tie-break that `runStateMachine` resolves by firing `enabled[0]`. That is exact for the machine and inexact for the simulator, so §2.4 gains a fourth standing sentence saying so, printed on every increasing claim.

**There are two conjunctions and not one, and that is a correction the second review forced.** The draft exported a single `ok`, "the conjunction over the fields present", and it would have shipped a regression on **already-shipped behaviour** the moment commit 3 landed. `reachOne` has one call site for its conjunction — `const publishable = walk.exhaustive && alphabetOffered && walk.unsupported.length === 0 && guardsDecided`, **four conjuncts at `dc6662c`, not the three it had before `c929278`** — feeding **five** published fields: `unreachable: []`, `dead: []`, `exhaustive`, `suppressed`, and the `qualification` string with its four branches. A1/A2 are monotone-**decreasing**: the polarity argument below is that the time clause is *unnecessary* for them. Under a single `ok`, any machine carrying an `after(n)` transition would flip `publishable` false, empty a sound `verification/unreachable-state` finding out of a shipped command, and print the `partial under {…} — a trigger the machine names was never offered` branch when every trigger **was** offered. The register's `walkRequires` column is per claim; a boolean cannot express it. So each claim's producer reads the conjunction its **own** row names — `decreasingOk` on the decreasing side, `Exactness.walkIsExact` or `Exactness.relationIsTheMachines` on the increasing one — and the reflection test of §5(a) asserts the selection rather than trusting it. The regression is also invisible to commit 1's gate — byte-equality on the six examples, none of which contains an `after(n)` transition, a named trigger or a guard (measured, §5's census; and correction 22 says why no `.sysml` file will ever carry the first) — so commits 1 and 3 each carry a **factory-built timed machine** in their differential, which is the only input that can tell `decreasingOk` and the exactness gate apart.

**The polarity rule, which the draft of this plan did not state and which is the reason the increasing side is gated at all.** Publishability is not one property. An absence claim is a statement of the form *"no object of this kind exists in the graph"*, and the graph this lane reasons over is not the machine's: it **over-approximates** what the machine offers in two ways (a dwell taken with no clock, a trigger nobody would send), **under-approximates** it in a third (an edge behind a guard nothing decided), and — until `a66ba1f` — could **miss an edge kind outright**, which is the one direction that falsifies both sides at once and the one the census now closes off the model rather than off the walk. Two things follow, and they point in opposite directions:

- **A1 and A2 — the two absence LISTS `reach` publishes today — are monotone-DECREASING in the edge relation.** (A0, the third shipped claim, is the exception that proves the rule and is why it has its own row: it is decreasing in the two over-approximating mechanisms and **increasing in the undecided-guard one**, because a missing edge invents a deadlock rather than hiding one — which is exactly why `c929278` gates it, and why the row survives as a register entry over shipped machinery rather than as a code change.) Add edges and the unreachable list can only shrink and the dead-transition list can only shrink. That is precisely why the over-approximation is sound for them, and the engine says so in its own words, in `explore.ts`'s header: *"an over-approximation can only shrink the absence claims, never invent one, which is the direction a finding may be wrong in"*, and again in `profile.ts`'s `time` facet, *"the unreachable and dead lists stay lower bounds."* **Both sentences are about an over-approximation and neither covers a missing edge**, which is why reading 5 above falsified them and why the census, not a clause, is what makes them true again. A5 (`not covered`), A3 (`pass`) and A4 (`vacuous`) are decreasing for the same reason: every one of them gets **harder** to state as edges are added, and they keep `decreasingOk` and nothing more.
- **A6, A7, A11, A12 and A13's positive half are monotone-INCREASING.** *"Nothing this walk found is inescapable"*, *"`state standby` is reachable from every reachable configuration"*, *"no fair cycle"*, *"no simulation relation"*, and every published witness — a cover, a trap entry, a cut set — get **easier** to state as edges are added. The exact mechanism that protects A1/A2 falsifies them, and they read `walkIsExact`.
- **A8 (`guaranteed`) and A10 (`holds on every maximal run`) are decreasing in edges and still read the exactness gate**, which is the case that shows why the mechanisms are not all edge-polarity phenomena. Both quantify over the **run set**, not over the edge set, and the cooperative environment changes the run set in a direction the edge polarity does not see: on the measured `latch` machine, `nominal` forever is a maximal run of the system and is not a run of the walk at all, so `guaranteed` is published about runs that were never candidates. Their own §3 sections already required an empty alphabet for exactly this reason; reading `walkIsExact` is that clause plus three more, and it removes the third independent spelling of one idea.

**The polarity column stays honest, and the executable column is SPLIT IN TWO — which is the decision the fourth review forced, because the draft's "one of exactly two values" was false of nine of its own fifteen absence rows and of all six of its witness rows.** The draft asked one column to hold both the walk predicate a producer reads and every non-walk conjunct a claim happens to need (acyclicity, a fair continuation, four solver digests, a non-empty dependency template), then asserted by reflection that the column held one of two values. That test could not have been written against the plan's own data, and the repair under a red gate is to weaken the test. So the register carries two columns and the assertion moves to the first:

- **`walkRequires`** — what the producer reads out of this family, and it takes one of exactly **four** values: **`'decreasingOk'`**, **`'walkIsExact'`**, **`'relationIsTheMachines'`**, or **`null`** for a claim that is not about a walk at all (A9, A14, A15). `relationIsTheMachines` is admissible because it is what a positive existential witness reads — *a bound can hide a witness and can never invent one* — and the draft's two-value rule made every witness row illegal by construction, which is how the register and §5(a) came to assert something no row could satisfy.
- **`alsoRequires`** — free-form conjuncts that are **not** members of this family: `acyclic === true`, the fair-continuation condition, both run classes checked, the four digests of A9, a non-empty dependency template. A per-mechanism conjunction is still a red test **in `walkRequires`**; what is now legal is a shape conjunct that was always legal and had nowhere honest to sit.

- **`polarity`** — and this column takes the same treatment `walkRequires` just got, because the two-value version of it was false of six of the plan's own fifteen absence rows in exactly the way the `requires` column was false of nine. It is a closed enumeration **wide enough for its own data**: `'decreasing' | 'increasing' | 'mixed' | 'not-a-walk'`. `mixed` is A0 (decreasing in the over-approximating mechanisms, increasing in the undecided-guard one), A8 and A10 (decreasing in edges, but quantifying over the **run set**) and A13 (`no cut set` decreasing, each published cut set increasing); `not-a-walk` is A9, A14 and A15. Beside it sits **`polarityNote`**, free-form, which names the mechanism the polarity flips in — *"increasing in the undecided-guard mechanism: a missing edge invents this row"*, *"over the run set, which the cooperative environment changes"* — because that detail is what the reflection test needs and what a two-valued cell was silently dropping.

The reflection test asserts, mechanically: `walkRequires` is one of the four values; A1–A5 read `decreasingOk` byte-identically to their shipped conjunctions; **no `alsoRequires` entry on any row names a member of the bound family** (`seenWhole`, `decreasingOk`, `Publishability.searchComplete`) — that is where a bound condition would otherwise creep back onto a witness one conjunct at a time; and `walkRequires: null` appears only on a row whose `polarity` is `'not-a-walk'`. **And the polarity rule, restated so that it is satisfiable and still bites:** *no row whose polarity is `'increasing'` or `'mixed'` may have `walkRequires === 'decreasingOk'` **unless** its `alsoRequires` names a conjunct that covers the mechanism its `polarityNote` identifies.* Exactly one row in the register uses that escape — A0, whose leaf-wise guard conjunct covers the one mechanism its note names — and it is legal by **stating why**, which is what the two-valued column could only have achieved by mis-typing the row. A row whose polarity is `'decreasing'` and whose `walkRequires` is the gate is legal in the other direction with no escape needed, and states the strengthening in its own `Otherwise` cell; the reverse, unexcused, is a red test.

The over-approximation is not hypothetical and it is not a bound. `machineAlphabet` (`explore.ts`, and its own docstring says so) puts every `after(n)` spelling in the alphabet on purpose; `exploreMachine` offers every alphabet member wherever it takes an event; and `matches` (`config.ts`) tests the dwell **only** on the `timeout` branch — `cfg.clock - entryTime[sid] >= n` — while the walk issues no `timeout` input and advances no clock. Measured, on a machine **built through `ModelFactory`** — `f.transition(failsafe, failsafeHold, { trigger: 'after(5)' })` declared before `f.transition(failsafe, standby, { trigger: 'after(60)' })` — the interpreter fires `enabled[0]` on any clock advance (`execute.ts`), so no run ever takes the dwell-60 edge and `{failsafe, failsafeHold}` **is** an inescapable trap — the exact defect §3.2a exists to find. The walk offers `"after(60)"` as a named event with no dwell test, the escape edge exists in `successors`, the component is not bottom, and the walk is fully exhaustive: `boundHit: 'none'`, alphabet offered, nothing unsupported, **the census clean** — every edge of this machine is walked, which is the point: the census is blind here by construction, because nothing is missing from the relation. Under the draft's four publishability conditions, A6 and A7 both held; `recoverable` printed at exit 0 and `reach --json` said nothing was inescapable. Under `walkIsExact` the machine fails clause (b) *and* clause (c) — it has dwell labels, and it has a non-empty alphabet — and both claims are withheld with the failed clause named. **No compensating diagnostic fires** — `recordNondeterminism` is per (configuration, input) and the two transitions match different trigger strings, so there is not even a `verification/nondeterministic-choice` row. And §2.4(a)'s standing sentence does not cover it: a dwell is not a trigger an environment can withhold, so that disclosure names the wrong hazard.

**And the dwell fixture is written through the factory because it cannot be written any other way — correction 22, and it re-frames what clause (b) costs and what it buys.** `accept after(n)` is a **parse error**: measured, `npm run check` on a file carrying `transition failsafe accept after(5) then failsafeHold;` reports `expected: then | -> found: (` and `FAILED — 8 error(s)`, rc=1, because `AcceptClause` is `'accept' payload=QualifiedName` (`sysml.langium`:214-215). The escaped spelling `accept 'after(5)'` parses and is a *different trigger string* — quotes included — which `afterDuration` (`config.ts`:265-270) does not match, so it is not a timed transition either. **A timed transition is therefore API-only**, exactly like `attrs.parallel`: it arrives through `ModelFactory`'s `{ trigger: 'after(5)' }` or a numeric `attrs.after`, and never from a `.sysml` file. Three consequences run through the rest of this plan, and none of them is that clause (b) is dropped — the SDK is a supported surface, `reach`, `check-behaviour` and `fault-tree` all run over API-built models in-process, and the over-approximation is real there:

1. **Every dwell fixture in this plan is factory-built, in a `.test.ts`.** The names stay — *the two-dwell fixture*, *the preempted-dwell fixture* — but they are `ModelFactory` machines, never corpus files. A campaign fixture written in text would fail the corpus gate on landing with 6–8 parse errors and then assert a failed time clause over a walk that never ran.
2. **No time-clause assertion is made at the CLI level.** Commits 6, 8, 9, 16 and 23 assert the dwell rows through the in-process API (`checkProperty`, `reachReport`), not through `check-behaviour`/`reach` argv. **The environment and store clauses are the opposite** — the latch machine and the trapguard machine are ordinary `.sysml` files that load clean (both measured this session), so those two clauses are asserted through argv as well as in-process, and they are the only clauses of the gate a corpus fixture can reach.
3. **The dwell census is a census over SDK-built machines, not over a user's `.sysml` corpus.** On anything a CLI command can load `timedTransitions.size` is 0 by construction, so §5's commit-3 row is re-priced accordingly: it can retire the time clause's *apparatus* only against API traffic, and against text models the honest reading is that the clause costs nothing and guards a surface only the SDK reaches.

**The gate's producers, and TWO OF THE FOUR ALREADY SHIP.** Read this list as *what the gate reads*, not as *what commit 2 builds*; the *Files:* line in §4 is what says which of them is new.

- **`timedTransitions: ReadonlySet<ElementId>`** — **clause (b)'s gate producer. NEW, commit 2.** Recorded by `exploreMachine` over `walkableTransitions(model, machineId).filter(tr => afterDuration(tr) !== undefined)` — **the transition set, not the subset of the alphabet those transitions contributed**, which is the correction reading 4 forced above: a numeric `attrs.after` with no trigger is a dwell that contributes no label, and a clause scoped to alphabet contributors reads empty on a machine made entirely of them. `afterDuration` has **two** producers, a numeric `attrs.after` and a `trigger` string matching `/^after\s*\(\s*n\s*\)$/`; correction 22 measured that neither is writable from the notation — the first arrives through `model.create` (**not** a `ModelFactory.transition` option, which accepts only `{ownerId, trigger, guard, effect}` and silently drops the rest) and the second through `ModelFactory`'s `{ trigger: 'after(5)' }`.
- **`timedLabels: ReadonlySet<string>`** — **not a gate producer. NEW, commit 2.** The alphabet members contributed by those transitions, retained for one job only: deciding whether a non-empty alphabet is *real triggers* or *all dwells*, which is what §3.R's rows 5-6 and §3.5a's rows 2-3 split on and what `failedClause`'s `'environment'`-before-`'time'` order is computed from. **The containment claim — `timedLabels ⊆ alphabet`, therefore "clause (c) entails clause (b)" — is deleted.** It is true of the field and false of the clause: the two clauses are **independent**, and the machine that shows it has `alphabet === []` and three dwell transitions.
- **`bounds.alphabet`** — clause (c). **Already computed** and already published on every bounds line; the gate reads `alphabet.length === 0` and nothing new is produced.
- **`walk.undeterminedGuards`** — clause (d). **ALREADY SHIPPED at `c929278`**, as `readonly UndeterminedGuardRow[]` on `ExploreResult`, populated by `stepCandidates` — *"returns the enabled transitions and the guards that decided"* — and already read by `reachOne` as the fifth publishability conjunct. **The gate reads `walk.undeterminedGuards.length === 0` and nothing else.** No second field, no narrower re-derivation, and no edit to `guardHoldsStore` or its callers: a second copy under a second name is precisely the drift `config.ts`'s own header exists to prevent, and the narrower reading would go green on `not mode` over a fully valued `mode`. **On the decreasing side this clause is not this plan's** — the earlier warrant here, *"the walk and the interpreter agree there, so no publishability condition on that side can see it"*, was true of `unreachable`, `dead` and `not covered`, whose polarity a missing edge does not flip, and **false of `verification/deadlock`**, whose polarity it inverts outright. `c929278` closed that too, gating the `deadlocks` array on the guards alone. What survives here is register row **A0**, which is now a row *about shipped machinery* plus one strengthening (below).
- **`walk.census`** — no clause, and that is the point. `census.unaccounted` non-empty already refuses the machine, so `seenWhole` carries the element-set half and the gate needs no producer for it. It is read by §5's exactness census as a recorded number.

Equivalently and more cheaply stated: *every retained edge is an edge the machine has, and every edge the machine has was retained — the second half checked off the model by the census, the first half by the three clauses.* Where the gate fails, the honest answer is stated per feature — an `inconclusive` naming the failed clause for A6, A7, A8, A10, A11, A12 and A13, and a **re-worded or withheld witness** for every positive claim (§2.4(c), and `WITNESS_CLAIMS` per row) — never a silent publish.

**A sixth mechanism arrived while this section was being written, and it is left
without a clause on purpose.** Run-to-completion preemption is an *availability*
difference: a transition the model states can be unavailable at a configuration
because the completion chase took the machine elsewhere first. It is the second
kind, so by the rule stated just above it would cost one clause — and it is
recorded here instead, because six mechanisms found by six readers is no longer a
list that can be completed by looking harder. What closes this class is the
element-set half, which `edgeCensus` answers off the MODEL without asking the
walk: an edge nobody accounted for refuses the machine whether or not anyone
predicted the way it would go missing. A seventh will arrive. The register's job
is to make its arrival a red test rather than a published sentence, and the
census is the half that does that without being told what to look for.

**The seventh arrived (2026-10-14, review B's C1 and H2), and it is the chase
budget.** The interpreter chases trigger-less transitions for at most
`maxCompletion` (64) steps after each event and then takes the next event
wherever the chase stopped; the walk read the budget as a bound instead, and on
a completion cycle never met it at all. It is fixed in the walk, not gated:
the walk now follows the budget (§8.5), so the decreasing claims are about the
interpreter's runs again. What remains is one clause on the increasing side —
**(e), `chaseStops === 0`, `failedClause === 'budget'`**: where the budget stops
a chase with a completion transition still due, the walk follows the
interpreter and does not fire it, so the relation holds a resting point the
budget makes where the machine states an edge. It is evaluated after (d), so
only a machine with no trigger, no dwell and no undecided guard is ever told it.
A machine that names no trigger at all keeps the relation it states and fails no
clause for the budget: there only the two claims read over where a run ENDS —
A7's `recoverable` and A8's `guaranteed` — are checked against the
configurations where the budget stops its one chase (`budgetStops`, §8.5), and
each register row names that conjunct. So, since the branch review, is the run
W3's `potential` names: a cycle or a sink of G₀ only where a path inside G₀
reaches it within the budget, else the run the budget stops inside G₀.

**And the bounds line names the store, in every lane, because that is what `exhaustive under {…}` has always meant.** Correction 23's clause is lifted out of §3.1 and into `boundsSentence` itself, which today names `maxConfigs`, `maxDepth`, `maxCompletion` and `alphabet` and omits the one parameter that decided the trapguard measurement above. After commit 3 it reads `…, store seeded from declared literal values — a guard over an attribute with no declared value is read as false`. One edit covers A5, A6, A7, A8, A10 and A13 at once, and it is the honest reading of the qualification string every one of them prints. **It is a disclosure and not a clause**, and it says less than clause (d) does: `c929278`'s predicate covers guards that decided nothing for reasons other than an undecided feature, and the bounds line names only the common one. Where the two differ the `verification/guard-undetermined` row is what a reader acts on.

**What the exactness gate is NOT for.** It is not a truncation flag. A truncation flag was considered and rejected as a *soundness* device: measured, every bound gate in `exploreMachine` — completion, depth, configs — sets `boundHit` before it `continue`s, so an edge into a dropped successor always implies `!exhaustive`, which already implies `!decreasingOk`. What ships beside the gate is one walk-level boolean, **`openFrontier`**, defined as **`!walk.exhaustive`** — *not* as `boundHit !== 'none'`, and the difference is a real bug the review caught. `exploreMachine` has an early return for a refused construct that sets `configs: 0`, `exhaustive: false` and `boundHit: 'none'`: no bound was hit because no walk happened. Reproduced from ordinary surface syntax — a transition with an unresolved endpoint gives `reach dangle.sysml → 0 configuration(s) explored … not explored — transition-without-endpoints`, so this is reachable from the corpus and not only through `attrs.parallel` via the API. Under the draft's definition that walk would publish `openFrontier: false` and, over an empty successor relation with no cycle, **`acyclic: true`** — a census field asserting a property of a graph that was never built, on the one machine class the tool refuses to walk, flipping lane G's release gate on a false reading. So: `openFrontier === !walk.exhaustive` is what the test asserts (the draft's `openFrontier === (boundHit !== 'none')` would have **pinned the bug**), and the census field `acyclic` is **three-valued** — `true | false | null`.

**And `acyclic` reads `null` whenever `walkIsExact` is false, not merely whenever `openFrontier` is true — which is the fourth review's correction and is the difference between a census and an artefact.** Acyclicity of the *retained* relation is precisely the property clause (d) manufactures: an edge the model states and `seedStore` never offered is a cycle-closing edge that is simply absent. Measured on the trapguard shape's two-state sibling — `attribute resetOk : Boolean;` with `transition nominal then degraded; transition degraded if resetOk then nominal;` — the retained relation is two nodes and the single edge 0→1, so **`acyclic` reads `true` on a machine whose stated relation has the cycle `nominal → degraded → nominal`**. Re-measured at `dc6662c` the printed report is `undetermined under {…} — 1 guard(s) the walk could not evaluate`, `1 of 2 transition(s) fired, dead withheld`, `boundHit none` — the *report* is withheld and the *relation* is unchanged, which is the whole point: `c929278` gates what is published and does not add the edge back. A10 is safe on its own (it conjoins the gate), but the census field is not A10 — it is published in `--json` as a fact about the machine and it is the number §5's table and **lane G's release gate** read, so a corpus machine that is acyclic only because a guard was unbound could flip lane G green and release §3.5a on a measurement of an artefact. §5's note that not one transition in this repository carries a guard is the same sentence read the other way: the first user model that does is also the first model that can flip this gate. **Lane G's release condition therefore counts only `acyclic === true` on a walk where `walkIsExact` holds**, and §3.P's test list asserts `acyclic: null` on the trapguard file and `acyclic: false` on its `= true` variant, with `acyclic: true` named as the wrong answer.

**The register.** Every claim in this plan whose truth is "nothing of this kind exists" is a row of data in `publishable.ts`, and `test/unit/semantics.mc.publishable.test.ts` asserts by reflection that each registered claim's producer is unreachable unless its condition holds. **Each row also carries its polarity** — `'decreasing' | 'increasing' | 'mixed' | 'not-a-walk'`, plus a free-form `polarityNote` — and the reflection test asserts the rule mechanically in the form stated above: *no `increasing` or `mixed` row may read `decreasingOk` unless `alsoRequires` names a conjunct covering the mechanism its note identifies.* That is how the polarity argument stops being prose. **`walkRequires` takes one of exactly four values and `alsoRequires` holds everything that is not one of them** (above), so the register is the wiring between the predicate and the claims and the reflection test checks the wiring rather than trusting the implementer to have read the right field. Any per-mechanism conjunction in `walkRequires` is a red test: the whole point of the collapse is that the increasing side has one gate and no menu.

The `Polarity` column below carries the enumerated value in bold and the note after it.

| # | Absence claim | Feature | Polarity | `walkRequires` | `alsoRequires` | Otherwise |
|---|---|---|---|---|---|---|
| **A0** | **`state X has no enabled outgoing transition and is not marked final`** (`verification/deadlock`) | `reach` (ships today, **gated today**) | **`mixed`** — *decreasing in the over-approximating mechanisms, increasing in the undecided-guard one: a missing edge invents this row* | `decreasingOk` | **no outgoing transition of the deadlocked leaf is in `walk.undeterminedGuards`** — the conjunct that excuses this row's `mixed` polarity, and the only such escape in the register | the row is **withheld** and the store sentence prints in its place. See the note below the table |
| A1 | `state X is not entered on any explored run` | `reach` (ships today) | **`decreasing`** | `decreasingOk` | — | list emptied |
| A2 | `transition T never fires` | `reach` (ships today) | **`decreasing`** | `decreasingOk` | — | list emptied |
| A3 | `pass — holds on every reachable configuration` | `check-behaviour` (ships today) | **`decreasing`** | `decreasingOk` | — | `inconclusive` |
| A4 | `vacuous: no explored run opens the scope` | `check-behaviour` (ships today) | **`decreasing`** | `decreasingOk` | — | `inconclusive` |
| A5 | **`not covered`** | 1 | **`decreasing`** — *an extra edge can only turn it into `covered`* | `decreasingOk` | — (the seeded store is **disclosed**, by `boundsSentence` in every lane, and is not a conjunct on this side) | `inconclusive`, `verification/bound-exhausted`. The store clause is not written as a condition here: this claim's polarity is not flipped by a missing edge. It is a disclosure plus §3.1's `--cover-required` refusal, and the exposure is a census field |
| A6 | **the trap list is complete** (including "no trap") | 2a | **`increasing`** | **`walkIsExact`** | — | rows **suppressed**, never shortened, with the failed clause named (§2.4(a) for the environment, §2.4(c) for time, the store sentence for the guard) |
| A7 | **`recoverable`**, and the cannot-reach count | 2b | **`increasing`** | **`walkIsExact`** | — | `inconclusive`, naming the failed clause |
| A8 | **`guaranteed` — every run violates** | R | **`mixed`** — *decreasing in edges, but a quantification over the run set, which the cooperative environment changes* | **`walkIsExact`** — a deliberate strengthening; its own §3.R restriction 2 already required an empty alphabet, and the gate is that clause plus the rest | — | `potential` or `not-decided` |
| A9 | **`current within this proof's scope`** | 3b | **`not-a-walk`** — *a set of global solver facts* | `null` | core digest ∧ footprint membership ∧ axiom-set digest ∧ **premise-row digest**, all four unmoved | `stale`, or the two-tier sentence |
| A10 | **`holds on every maximal run`** | 5a | **`mixed`** — *decreasing in edges, but a quantification over the run set* | **`decreasingOk`** (the liveness licence, §8.18) | every trigger offered (`alphabetOffered`) ∧ every chase-budget cut state carries a monitor no continuation can violate (`monitorSaturated`) ∧ for a `before`/`between` scope no owed cycle and no owed sink (`owedRunOf`) — **shipped by `livenessRow` in the liveness wave** | `inconclusive`, naming the condition |
| A11 | **`no fair cycle`, and no finite maximal run avoids `p`** | 5b | **`increasing`** | **`walkIsExact`** | the fair-continuation condition ∧ **both run classes checked** (R3-12: a cyclic graph still reads `inconclusive`) | **HELD** — no producer ships (§8.18 names fair-SCC as the next feature) |
| A12 | **`no simulation relation exists`** | 6 | **`increasing`** — *an extra edge in the child makes the search fail more easily* | **`walkIsExact`** | the gate is evaluated on **both** walks, child and parent, and both must hold | `inconclusive` |
| A13 | **`no cut set up to order N`**, and the cut sets it publishes | 8 | **`mixed`** — *`no cut set` decreasing, each published cut set increasing* | **`walkIsExact`** | evaluated on **every injected walk** ∧ every order-≤N query decided | `inconclusive`, never `no cut set`, and no cut set is published bare |
| A14 | `no cut set` (contract lane) | ships today | **`not-a-walk`** | `null` | baseline non-vacuous ∧ every check decided | `inconclusive: contract set vacuous` |
| A15 | **`no in port fails condition 2`** | 7b | **`not-a-walk`** — *structural* | `null` | the census non-degenerate ∧ a non-empty DT | the feature is not built |

**A0 was the fourth review's finding, and the fifth review found that the tree had closed it first — so the row survives as a REGISTER ENTRY over shipped machinery, plus one strengthening.** `verification/deadlock` — *"no transition is enabled at this configuration"* — is a fifth absence claim `reach` publishes, and it was in neither register. It **used** to be emitted unconditionally: `reachOne` returned `deadlocks: walk.deadlocks` with no guard, in contrast to the neighbouring `unreachable` and `dead`. **`c929278` gated it**, and gated it on exactly the argument A0 was written from — the comment above the line says so: *"Gated on the guards ALONE, not on `publishable`. A deadlock row says one configuration the walk REACHED had no enabled edge out, and a bound cannot make that wrong … An undetermined guard CAN make it wrong: it is an edge out that may have been enabled, and nothing here decided whether it was."* The shipped expression is `deadlocks: guardsDecided ? walk.deadlocks : []`.

**So the pre-`c929278` measurement this row was built on no longer reproduces, and quoting it would send an implementer to write a fixture that cannot fail.** Re-executed at `dc6662c` on the file A0 named — `package P { state def Modes { attribute resetOk : Boolean; state nominal; state degraded; transition nominal then degraded; transition degraded if resetOk then nominal; } }` — `reach --json` gives `"exhaustive": false`, `"boundHit": "none"`, `"deadlocks": []`, `"suppressed": true`, and **one** finding, `verification/guard-undetermined`. No deadlock row, and no dead-transition row either. The pre-`c929278` transcript (`deadlocks ['P::Modes::degraded']`, codes `['verification/dead-transition','verification/deadlock']`, rc 0, with the shipped hint *"Give it a way out"* on a model that states one) is retained above only as the record of what the defect was.

**What is left for this plan is one strengthening, and it is stated unambiguously because the earlier wording contradicted itself.** The shipped gate is **walk-wise**: one undetermined guard anywhere in the machine empties the whole `deadlocks` array. A0 proposes to make it **also leaf-wise** — `decreasingOk ∧ (no outgoing transition of the deadlocked leaf is in `walk.undeterminedGuards`)` — so that an undecided guard in one region does not silence a genuine, fully-decided sink in another. That is a **strengthening of the row's availability, not a relaxation of its gate**: the walk-wise conjunct stays and the leaf-wise conjunct is added on top. The earlier phrasing said *"suppressed leaf-wise, not walk-wise"* in one clause and *"the walk-wise clause is the first conjunct"* in the next; read the first way it would have **regressed `c929278`**, and read the second way it is a no-op on every input this plan names. It is written as a conjunction here and nowhere else.

**And the fixture the row needs is one no earlier revision named**, because on the trapguard family the two gates agree: a machine with an undetermined guard in one region **and a real, fully-decided sink in another**. That is the only input on which the leaf-wise conjunct changes an output, and without it commit 3's A0 assertion passes vacuously. §5(d)'s two fixture machines that do carry a deadlock (`on`, `running`) carry no guard at all, so both gates are vacuously true on them and their goldens do not move; no shipped example carries a deadlock row, so the campaign's exact diagnostics array does not move either. **The motivating contradiction also has a sharper form now, and it survives `c929278`:** the succession probe of reading 5 invented a `verification/deadlock` with every guard clause vacuously true — which is what the census, not this row, is what closes.

**A9 is the odd one out, deliberately:** it is the only row whose condition is not a walk fact at all but a set of *global solver facts* (§3.3b). **A13 is the second odd one:** its two halves have opposite polarity, so it is the one row where the gate holds a report rather than a sentence — the `no cut set` half would survive without it, but the two print together and a reader cannot be asked to know which half is which.

**Why A7 names no product-search condition, stated so the register is not decorative.** §3.2b makes `recovery` a dispatch arm that never reaches `search`, and the commit's headline test asserts exactly that. With no search there is no `found`, so `Publishability.searchComplete` has **no value** on this path. The draft required it anyway, which is executable — the register is asserted by reflection — and so had two failure modes and no third: read as `false`, `recovery` on `examples/uav-isr.sysml` with `p = state standby` (an exhaustive four-configuration walk, `boundHit: 'none'`) publishes *"inconclusive: bound exhausted"* about a bound nobody hit and §3.2b's own `recoverable` test goes red; read as vacuously `true`, the register row is decoration and the reflection test passes on nothing. The collapse fixes this by construction: `Exactness` has no `searchComplete` field to get wrong. `searchComplete` stays **optional and absent** on `decreasingOk` for walk-only claims, asserted once in `semantics.mc.publishable.test.ts`.

**The second register: positive witnesses, because a refutation is a positive claim too — and an EXISTENTIAL one reads the RELATION half of the gate, not the whole of it, while the two that are maximality claims read all of it.** The draft registered absences and left every witness to prose, and the second review found the hole in three places at once: §3.1's two `covered` rows leave a walk with dwell labels whose witness fired **no** after-label matched by neither row, with no test that could go red either way; §3.R's `potential` names an avoiding **cycle** computed over the retained relation and is gated on nothing; and §3.5a's `fail` and §3.5b's `refuted under fairness` spend **exit 1** on a witness run — the existence of a `p`-free maximal run is monotone-**increasing** in the edge relation, which is the polarity §2.3 says the approximation falsifies. So `publishable.ts` carries a **second table**, `WITNESS_CLAIMS`, with the same shape and the same reflection assertion, and §5(a)'s "the polarity rule is machine-checked" becomes true of witnesses as well as absences.

**And the split of the gate is forced by measurement, not by taste.** A witness row must read `relationIsTheMachines` and must **not** read `seenWhole`, because **a bound can hide a witness and can never invent one** — while a wrong relation can invent one. Measured at this plan's own named boundary: `check-behaviour examples/uav-isr.sysml --element FlightModes --pattern "pattern=absence, scope=globally, p=state failsafe" --max-configs 3` (witness depth 3) gives rc=1 `FAIL` with the qualification `3 product state(s) explored — **partial under** {maxConfigs 3, …} — the configuration bound was reached`; at `--max-configs 4` the same row reads `exhaustive under`. `cover` reuses that identical breach, so a witness row that required `seenWhole` would make commit 6's own headline test (*"`--max-configs <depth>` keeps `covered`"*, §3.1) and §5(a)'s reflection test mutually unsatisfiable — one of them lands red, and the cheap repair under time pressure is to weaken the reflection test, which hollows out one of the two mechanisms §5 counts. §2.1 already rejected routing a bounded `covered` anywhere else, and §3.1 already says the `covered` row *"stands on a partial walk, for the same reason `fail` does"*. So the rule is stated once, positively, and asserted — **but it is scoped by an explicit column, because two of the six witness rows are not existential at all and the draft's unscoped assertion could not have been satisfied by its own register.** `WITNESS_CLAIMS` carries a **`kind`** column, `'existential' | 'maximality'`. An **existential** witness says *this run exists*; a bound can hide it and can never invent it, so such a row reads `relationIsTheMachines` and is **required NOT to read the bound family** — not `seenWhole`, not `decreasingOk`, not `Publishability.searchComplete` — and the reflection test asserts exactly that, scoped to `kind === 'existential'`. A **maximality** witness says *this cycle has no exit* or *this run has no successor*: an absence wearing a witness's clothes, falsified by a **missing** edge, which is what a bound and clause (d) both produce. Such a row reads the **whole gate**, `walkIsExact`, and its `kind` cell is what exempts it — the draft instead wrote a bare bound condition into two rows and then asserted, four times over, that no row had one. The `--max-configs <depth>` case lives in `semantics.mc.publishable.test.ts` as well as in commit 6's fixture list, so the next author cannot re-add a bound condition to an **existential** row without a red test.

**`ridesOn` is the second column, and it is what stops a row naming another row's gate.** Three witnesses are riders on an absence row rather than independent claims — W2 on A6, W5 on A11, W6 on A13 — and the draft spelled that by writing *"A6's gate"* into the `Required` cell, which is neither of the admissible values and is unassertable. `ridesOn` names the row; the reflection test resolves it and requires the rider's own `walkRequires` to be no weaker than what its host publishes under.

| # | Positive witness | Feature | `kind` | `walkRequires` | `ridesOn` | `alsoRequires` | Otherwise |
|---|---|---|---|---|---|---|---|
| W1 | the `covered` witness trace | 1 | **existential** | **`relationIsTheMachines`**, or the **per-step disjunction** below in its place | — | `found.violation !== null` | the **walk-admits re-wording** (§3.1), never suppression — a bound can hide a witness and can never invent one |
| W2 | a trap's `entry` path | 2a | **existential** | `relationIsTheMachines`, or the per-step disjunction | **A6** | — | the row is already suppressed with A6; this clause is what stops a per-claim relaxation of the gate being made silently (§3.2a) |
| W3 | **`potential` — the named avoiding cycle or full-relation sink** | R | **maximality** | **`walkIsExact`** — both halves, and the per-step disjunction does **not** substitute: the claim is that the cycle or sink has no exit, and a missing edge is exactly what invents one (§3.R's sink-scoping rule) | — | memoryless monitor ∧ configuration-valued atom | `not decided`, with the reason split by §3.R's `not decided` rows |
| W4 | **5a's `fail` — the refuting finite maximal run** | 5a | **maximality** | **`decreasingOk`** (the liveness licence, §8.18) | the run ends at a product node with no outgoing edge that is **not** one the chase budget cut, and every trigger the machine names was offered — **shipped by `livenessRow`** | `inconclusive` |
| W5 | **5b's `refuted under fairness` — the lasso** | 5b | **existential** | `relationIsTheMachines`, or the per-step disjunction over the prefix **and** the cycle | **A11** (HELD; no producer ships) | — | `inconclusive` |
| W6 | each **published** cut set | 8 | **existential** | `relationIsTheMachines`, or the per-step disjunction | **A13** | — | `inconclusive`; A13's gate holds the whole report first, so in practice no cut set is published and no `no cut set` is printed (§3.8). As with W2, this row is what stops that gate being relaxed per claim without a sentence |
| W8 | **the lasso — a prefix and a cycle the interpreter takes, repeated forever, on which nothing delivers what the property asks** | 5a | **existential** | **`decreasingOk`** (the liveness licence, §8.18) | `replayWitness` replays every step at the user's maxCompletion ∧ every trigger offered ∧ no cut state is owed — **shipped by `livenessRow`** | — | `inconclusive` (`verification/witness-not-replayed`), never a fail |

**The per-step disjunction, written once here and referenced by row — and the environment is deliberately NOT in it.** A witness may still publish on a walk whose relation is not the machine's, **provided no step of the witness was taken across a dwell transition and no step crossed a transition in `undeterminedGuards`**. **The first half is tested as `afterDuration(step.transition) !== undefined` on the step's transition id, never as a match against the recorded label** — `labelFor` (`config.ts`:617-621) records a completion step as `''`, so a numeric-`attrs.after` dwell is a step whose label is empty and a label-based test waves it through, which is the same defect the gate's clause (b) had and must not be re-introduced one row down. That is a per-trace check over the retained edges the trace used, not a walk-level one, and it is what makes W1's two `covered` rows partition rather than overlap. Its store half is satisfied by construction and stated anyway: an edge in `undeterminedGuards` was never offered, so no witness can have crossed one — the store cannot invent an existential witness, which is why the store gates the maximality rows and only discloses on the existential ones. When it fails, the witness is **re-worded** (§3.1, §3.2a, §3.8) or **withheld** (§3.R, §3.5a, §3.5b) — `WITNESS_CLAIMS` says which per row, and §2.4(c) or the store sentence prints beside whatever survives.

**A step that consumed a trigger is a different case and keeps the bare claim, with §2.4(a) beside it — stated here so the asymmetry is a decision and not an oversight.** A trace that fires `abort` **is** a run of the system, under an environment that supplies `abort`; §2.4(a)'s sentence names that environment, and the reader is told what the witness costs. A step under a dwell is not that: the interpreter fires `enabled[0]` at every advance granularity, so the trace is a run of **no** environment. A step across an undecided guard is not that either: the model states the edge and the walk never had it, so a witness that crossed one crossed an edge the walk manufactured from a `false` it should have read as unknown. That is why the environment mechanism gates the increasing **absence** side (clause (c), where "no escape exists" is falsified by a trigger nobody will send) and discloses on the **witness** side, while time and the store do both. The register carries the asymmetry as data, so it is checkable rather than argued: `WITNESS_CLAIMS`' per-step clause names two mechanisms and `Exactness.relationIsTheMachines` names three.

**Why the refutation direction is not free, which the draft asserted and the review broke.** §3.5a's warrant for leaving refutations ungated was: *any prefix of a `p`-free run is `p`-free, so a restricted environment either admits the same refuting run or stalls earlier.* That argument is about a **withheld trigger** — an environment that offers less. A dwell is not that. Under a dwell the interpreter does not stall; it takes a **different** edge, and that edge may satisfy the property. Measured shape: a machine built with `{ trigger: 'after(5)' } idle → done` declared before `{ trigger: 'after(60)' } idle → stuck`, `stuck` terminal. The alphabet is `["after(5)","after(60)"]`, the graph is acyclic, the walk is exhaustive and `boundHit` is `'none'` — `seenWhole` holds and only `relationIsTheMachines` fails — and `existence (state done) globally` finds the walk-only maximal run `idle → stuck` and prints `fail — refuted — finite maximal run of 1 step(s) on which \`state done\` never holds`, `verification/refuted`, **error, exit 1**, on a design where `runStateMachine` fires `enabled[0]` at every advance (`execute.ts`:1305-1308) and `matches` tests the dwell only on the `timeout` branch (`config.ts`:601-604), so `stuck` is entered on **no** run. 5b's lasso has the identical shape: the fair cycle may be composed entirely of dwell edges. Hence W4 and W5, and hence the re-worded transfer argument in §3.5a: it covers withheld triggers and **not** preempted dwells, and it says nothing at all about the store.

### 2.4 The four standing sentences

**(a) The environment sentence.** `exploreMachine` offers the alphabet wherever it can decide that the interpreter takes its next event — at a configuration where no completion transition is due, and at one where the chase budget is spent with a completion transition still due — and completion alone everywhere else (§2.3 reading 2, §8.5, §8.7). Any witness that consumed a trigger, and any escape from a trap, is a claim under a maximally cooperative environment. Measured: `grep -rniE 'cooperative|offers every trigger|every trigger in the alphabet'` over `src/ scripts/ docs/` returns **zero** hits outside `docs/05`. **This sentence does not exist in the tool today** — it is new prose, written once as a shared constant and printed by 1, 2, 5 and 8 on every verdict line whose alphabet is non-empty:

> `the environment offered every trigger this machine names wherever the walk could decide that the interpreter takes its next event (no completion transition due, or the chase budget spent), so a witness that consumes \`abort\` is a claim about that environment and not about one that withholds it`

> *Dated note, 2026-09-16 (commit 24).* The sentence above names `abort` because this plan's example does. It was shipped as a constant, verbatim, and pinned verbatim by three lanes with the example trigger inside it — measured printing *consumes `abort`* about `latch.sysml`, a machine that names `unlatch`. Since commit 24 it is `environmentSentence(triggers)`: the same words with the consumed triggers backticked in the caller's order, throwing on none. The plan's example stays the pin for the spelling; §8.4 records the change.

**(b) The absence rule.** Every A-row above is suppressed, **never qualified**, when its condition fails. Two measured hazards attach:

- `search` **returns at the first violation** (`patterns.ts`:944-953), so `found.configs` is "product states seen up to the witness" and the code says so in its own words at :1223-1228. **No absence sentence may quote `found.configs` as a total.** Where a row's prose wants the configuration-graph count instead, it quotes a **named field** — `PropertyVerdict` gains `machineConfigs` (§3.1) — because `base` sets `configs: found.configs` unconditionally at :1189 and every verdict branch spreads it, so a row that says one number in JSON and another in prose publishes two unlabelled counts for one row.
- A configuration whose successors were all dropped at a bound looks, to Tarjan, exactly like a sink. Under `seenWhole` — the gate's first half, which every SCC-derived claim reads through `walkIsExact` — no such claim publishes from such a walk at all; `openFrontier` keeps the census honest as well. **This is not the same fact as `c929278`'s** (§0.1): a bound does **not** withhold a `verification/deadlock` row, because `recordDeadlock`'s subject is a configuration that was dequeued and offered every input and found nothing enabled, which a bound does not touch. The bound damages the **retained relation** (an edge into a dropped successor is not recorded), and that is what Tarjan reads. Two objects, two rules, and a §3 row that reasons about one may not quote the other.

**(c) The dwell sentence.** Printed on every verdict line whose walk has a non-empty `timedTransitions` — i.e. wherever the gate's clause (b) fails — beside whatever claim survives:

> `this walk advances no clock: a transition carrying an \`after(n)\` dwell is offered without waiting out its dwell — as a named event where the dwell is written as a trigger, as a completion where it is written as \`attrs.after\` — so a step taken across one is a step the interpreter may never take`

The second half of that sentence is the fourth reading of §2.3 made visible to the reader: the draft's wording said *"every `after(n)` label"*, which is a true sentence about the machines the draft measured and a false one about a machine whose dwells carry no label at all.

It is not a substitute for the gate. Where the claim is increasing the claim is **withheld** and this sentence says why; where the claim is a positive witness, `WITNESS_CLAIMS` says per row which of the two happens — the witness is **re-worded** at §3.1 (`covered`), §3.2a (a trap's `entry` path) and §3.8 (a published cut set), and it is **withheld** at §3.R (the named avoiding cycle or sink — the row the draft left ungated entirely), §3.5a (the refuting finite maximal run) and §3.5b (the lasso). In every case this sentence stands beside whatever survives. The two hazards are different and the disclosure must not be asked to do the suppression's job — which is exactly the error §2.4(a) would have made if it had been left to cover this case, since a dwell is not a trigger an environment can withhold or offer out of order. **The store has the third sentence of this family**, printed by `boundsSentence` on every bounds line in every lane (§2.3): `store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge`.

**(d) The simulator sentence — what the exactness gate does NOT cover, and the reason it must print on every increasing claim.** **Every increasing claim in this plan is a claim about the MACHINE's semantics and never a claim about what the shipped simulator does.** That sentence is the standing one; the rest of this paragraph is why it has to be printed rather than assumed. `walkIsExact` establishes that the retained relation is the **machine's**. It establishes nothing at all about what the shipped interpreter does with that machine, and the two differ on every nondeterministic choice point: the walk explores both branches of a declaration-order tie-break and `runStateMachine` fires `enabled[0]` (`execute.ts`:1300-1308). Measured, this is not a corner case — `verification/nondeterministic-choice` reads **1** on `UAVSurveillanceSystem::FlightModes` (at `…::autonomous`, `event=""`, enabled `autonomous→manual` and `autonomous→failsafe`, taken `→manual`, notTaken `→failsafe`) and **1** on `VehicleModel::VehicleStates` (at `…::idling`, `event=""`, enabled `idling→moving` and `idling→off`, taken `→moving`, notTaken `→off`). On **two of the three shipped machines**, every increasing claim this plan publishes is therefore a claim about the machine's semantics and not about the simulator's. So, printed once as a shared constant beside every increasing claim and every published witness, whenever `nondeterministic > 0` **or a nondeterminism row was withheld under `c929278`'s rule** (§0.1 — a row is withheld when an undetermined guard sits strictly inside the level where the choice is reported, and a trigger written as *"the count is non-zero"* would drop the disclosure on exactly the walks that least resemble the simulator):

> `every claim above is about this MACHINE's semantics — the walk explores both branches of a nondeterministic choice; the simulator takes the first declared one, so a run this verdict quantifies over may be a run \`simulate\` never produces`

It is deliberately **not** gated away. Correction 13 already forbids deriving a *verdict* from the tie-break — that would print a claim about the simulator as a claim about the model — and this sentence is the mirror discipline: the verdict is about the model, and the reader is told so rather than left to assume the two agree. Where §3.R's `potential` names a cycle and §3.5a's `fail` names a run, the same sentence prints, because those are the two rows a reader is most likely to try to reproduce with `simulate`.

### 2.5 The census rule

`mc-scope`'s standing rule — *a feature that cannot report on its own usefulness is not finished* — ships as a **field in a report, not a note**. Every census is `--json`-only, costs nothing on the text path, and lands **inside** the existing payload object, never beside it: `test/campaign/cli.sysprose.test.ts` pins the top-level key lists (`['file','ok','reach']`, `['connectivity','file','ok']`) and a census at the top level breaks them on contact. §5 is the single table of what each census retires.

**And a HELD feature owes a census in the same way, but it does not write one: it is retired or released by the census of the commit that gates it.** §3.4b reads commit 12's, §3.7b reads commit 14's, §3.5a reads commit 3's `acyclic`, §3.6 reads commit 19's pair count — which is why those four subsections carry a **Release condition** where a shipped feature carries a **Census**, and why each of those release conditions names the field and the number it is read against rather than a judgement. §3.8 was the exception and it was an oversight: it is HELD behind commit 21's census *and* ships a permanent vocabulary commitment, so it now carries both, and §5's table has the row for commit 23 that the draft never wrote.

### 2.6 Reserved words, and what the guard does **not** catch

Measured in `test/unit/claims.test.ts`: `RESERVED_FORMS[1]` bans `deadlock-free` and `realizable` as **bare words with no allowance at all**. Consequence for 5b: Baier & Katoen's fair-continuation condition may never be called by its book name; it is written here as *the fair-continuation condition*, and its verdict says *"the declared assumption has a fair continuation from every reachable configuration"*.

**And the guard is narrower than three of the input analyses assumed.** `SUBJECT` (:303) is `sysprose|(the|this|that|these|those|our) (tools|models|properties|requirements|obligations|proofs|clauses|verdicts|results|architectures|systems)`. It does **not** contain *machine*, *design*, *state*, *run* or *cut set*, and no form mentions `guaranteed`, `covered`, `recoverable`, `no cut set` or `no simulation relation`. So:

- *"the machine is safe to enter failsafe"* would **pass** the guard today.
- `guaranteed` and `every run is guaranteed to …` **pass** it today.

**And the guard, as it is written, CANNOT RESERVE A NEGATIVE PHRASE AT ALL.** This is the third of the three findings that gate the build, and it was confirmed by running the guard's own scanner. `scanDocs` calls `negated(before, m[0])` at `claims.test.ts`:157, and `negated` (:100-102) returns true when `NEGATION.test(matched)` — `NEGATION` (:93) being `/\b(not|never|no|non|without|isn't|aren't|nor|neither)\b/i`. Any form whose **matched span** contains `no`, `not` or `never` is defused unconditionally, before the allowance window is even consulted. Executed on planted sentences:

```
"This design has no cut set."                    -> 0 hits   (defused)
"The design is not covered."                     -> 0 hits   (defused)
"There is no simulation relation between them."  -> 0 hits   (defused)
"The machine is recoverable."                    -> 1 hit
"The machine is guaranteed."                     -> 1 hit
```

So two of the four forms the draft promised, and the negative half of a third, are **dead on arrival** — and the claims they would have covered are exactly the ABSENCE claims (`no cut set`, `no simulation relation`, `not covered`) that hard constraint 1 and §1 name as the single way this lane starts lying. Worse than a gap: the draft's own `it('… asserted to fire')` test would either go red on landing or be quietly rewritten to pass on a positive stand-in, and then §5(c) counts a guard that covers nothing as one of two mechanisms.

**Commit 4 therefore changes `negated()` itself, and that is the point of the commit.** `RESERVED_FORMS`' entry shape (`claims.test.ts`:328, `{what, pattern, allow}`) gains a fourth optional field, `negativeIsTheClaim?: true`; the call site at :157 passes the form and skips the **in-span** half of the defusal for those entries, keeping the look-back half (`NEGATION` in `before`) for every form, so *"we do not claim there is no cut set"* is still defused by the words in front of it.

**And then the tree was measured with that change in place, before any form was written — which is what decided the forms' shape, and which contradicts the draft's own promise.** The draft said each new form is "measured at **0** pre-existing hits over the tree first". Executed against the real tree — 698 scanned files, the shipped `SKIP_FILES` applied, the look-back defusal kept and only the in-span half skipped — the **bare phrases** are not at 0:

```
bare  no cut set              -> 23 hits
bare  not covered             ->  3 hits
bare  recoverable             ->  2 hits
bare  no simulation relation  ->  0 hits
```

Nine of the 23 are in `src/semantics/fault-tree.ts`, and **two of those are the command's own shipped verdict strings** — :859 `` `${input.events} basic event(s); no cut set was found ${input.bound} and ` `` and :861 `` `… no cut set ${input.bound} — ${ORDERS_NOT_EXPLORED_NOTE}` `` — i.e. the honest, bounded absence A14 that this plan's register keeps. The rest are prose about the sentence (`sysprose-spec.ts`:45/:215, `sysprose.ts`:2444/:2446, `refinement.ts`:2619/:2660, `USER-GUIDE.md`:1411, `cli-reference.test.ts`:419, `verification.test.ts`:3641/:3931/:3933/:3960) and innocent uses elsewhere (`CONFORMANCE.md`:11 *"states, candidly, what is and is not covered"*, `metaclasses.ts`:258, `AGENT-AUTHORING-CAMPAIGN.md`:2511, `analytics.ts`:896 and `metamodel.ts`:15's *"recoverable from"*). A bare-phrase form lands **red on arrival** with 28 violations, and the only allowance that clears :859/:861 is one matching `no cut set (was found|up to order)` — which defuses precisely the sentence the form was added to reserve. Reserving the bare phrase fails in one direction or the other, and there is no third setting.

**So commit 4 scopes the new forms rather than landing a triage list, and the scoped forms are measured at 0.** That is the choice, and it is the one the guard's own design already makes — `RESERVED_FORMS` reserves *sentence forms, not words*, and every form that ships today is subject-scoped for exactly this reason. Re-measured with `negativeIsTheClaim` in place, over the same 698 files:

| Reserved form (commit 4) | Allowance | Pre-existing hits | Planted sentence it fires on | Planted sentence it leaves alone |
|---|---|---|---|---|
| `SUBJECT COPULA GAP guaranteed` \| `guaranteed to (reach\|enter\|hold\|terminate)` | — | **0** | *"The machine is guaranteed."*, *"This design is guaranteed to reach failsafe."* | — |
| `SUBJECT COPULA GAP (covered\|not covered\|uncovered)` | — | **0** | *"The design is not covered."* | `CONFORMANCE.md`:11's *"what is and is not covered"* |
| `SUBJECT COPULA GAP recoverable` \| `(can\|will) always recover` | — | **0** | *"The machine is recoverable."* | `analytics.ts`:896's *"recoverable from"* |
| `(SUBJECT (has\|have\|had\|contains\|holds) \| there (is\|are)) no cut sets?` \| `SUBJECT COPULA GAP (free of cut sets\|cut-set-free)` | `/up to order/i` | **0** | *"This design has no cut set."*, *"There is no cut set."* | *"The design has no cut set up to order 2."*, and `fault-tree.ts`:859/:861 |
| `no simulation relation` | `/over the common labels/i` | **0** | *"There is no simulation relation between them."* | §3.6's printed *"no simulation relation exists over the common labels {idle, active}: the pair … fails"* |

Each row was executed both ways in this session: **0** hits over the tree, and the planted sentence asserted to fire. **Widening `SUBJECT` with `machines?|designs?|state machines?|runs?` costs 0 additional hits** on the three subject-scoped forms that ship today — verified/correct/safe 0 → 0, proved 0 → 0, consistent 0 → 0 — so the widening is free and is measured to be, exactly as the `GAP` widening was.

**What this buys, stated exactly, so §5(c) is not overclaimed.** The guard now reserves the **sentence a reader would quote** for all five pieces of new vocabulary — that is the prose half, and it is real: *"the machine is recoverable"*, *"this design has no cut set"* and *"the design is not covered"* each go red on landing after commit 4. It does **not** reserve the verdict strings themselves, which carry no subject (`not covered under {…}`, `no cut set up to order 2`) and are pinned byte-identically by mechanism (b) instead. That division is the honest one and it is written into §5(c) rather than left to be discovered: no claim in this plan is covered by fewer than two mechanisms, and for these five the two are the register (a) and the fixture (b), with the sentence guard (c) covering the prose.

Commit 4 adds these five forms **before** any feature that could print them. A form that is planted and does not fire is a red test in commit 4, not a review comment in commit 23. This plan does not lean on a guard that would not fire, and it does not claim a measurement it did not take.

---

## 3. Tools and features

| Lane | Ships | Name | Question | CLI | Engine | Verdict it can give |
|---|---|---|---|---|---|---|
| A | 1–5 | spine | — | — | TS | *no verdict; no printed change* |
| B | 6 | `cover` | Can this design ever get into the state I care about? | `check-behaviour … --pattern "pattern=cover, …" [--cover-required]` | TS | covered · not covered · vacuous · inconclusive |
| B | 7 | modality | Does *every* run violate, or only some? | (annotates an existing `fail`) | TS | guaranteed · potential · not decided |
| C | 8 | traps | Which reachable configurations can a run not leave? | `reach <file> [--element REF]` | TS | trap · silence |
| C | 9 | `recovery` | Can it always get back to the state I name? | `check-behaviour … --pattern "pattern=recovery, …"` | TS | recoverable · not recoverable · vacuous · inconclusive |
| D | 10 | `verify --why` | Which axioms did z3's core name? | `verify … --engine smt --why` | z3 | *annotates* `proved` |
| D | 11 | staleness | Which edits can invalidate this proof? | `npm run check` | TS | current within scope · stale (three parts) |
| E | 12 | inheritance | What subset does a verdict named after a child report on? | `contracts <file> [--json]` | TS | *reports only* |
| E | 13 | `--via specialize` | Is this specialization a contract refinement? | `refine <file> --via specialize` | z3 | (held) |
| F | 14 | signature census | Is there a dependency template to read at all? | `connectivity <file> --signature` | TS | *reports only* |
| F | 15 | conditions 1 & 2 | Does every in port influence an out port? | same | TS | (held) |
| G | 16 | 5a | Does every maximal run satisfy it? | `check-behaviour … pattern=existence` | TS | (held) |
| G | 17-18 | 5b | Does it hold under a declared assumption? | same, with a `FairnessAssumption` carrier | TS | (held) |
| H | 19-20 | 6 | Does the detailed machine do only what the abstract one allows? | `refine <file> --via specialize` | TS | (held) |
| I | 21-23 | 8 | Which mode combinations reach the hazard? | `fault-tree <file> --element REF` | TS | (held) |

---

### 3.P — Retain the successor relation `exploreMachine` already computes

**What it decides.** Nothing. It is an engine change with no report, no diagnostic and no verdict, and that is why it is its own commit: its gate is *"`reach`'s output did not move"*, and that gate proves something only when nothing else moved with it.

**Command and flags.** None.

**Engine.** In-process TypeScript. **Zero new compute** — every edge is already produced by `stepConfig` at `explore.ts`:509 and discarded at :512.

**The change, ~12 lines inside `exploreMachine`.** Every row below names the construct it edits; the positions are found by reading `exploreMachine` top to bottom, and the order of the rows is the order they appear in it.

| Site | Today | After |
|---|---|---|
| the `seen` declaration | `const seen = new Set<string>([hashConfig(opening.config)])` | `new Map<string, number>([[hash, 0]])` — indexed by BFS discovery order |
| the opening `queue.push` | `queue.push({config, depth, completionRun})` | `+ index: 0`; `Frontier` gains `readonly index: number` |
| — | — | `const succ: number[][] = [[]];` beside `seen` |
| **the revisit prune** | `if (seen.has(key)) continue;` | `const known = seen.get(key); if (known !== undefined) { succ[here.index].push(known); continue; }` — **the edge is recorded before the prune, then the prune happens exactly as before.** This is the one line the feature's honesty turns on |
| the three bound gates (completion, depth, configs) | `boundHit = …; continue;` | unchanged — **no edge is recorded into a dropped target**; `openFrontier` is derived from `walk.exhaustive`, **not** from `boundHit` (§2.3) |
| the admission point — `seen.add(key); queue.push(…)` | — | `const to = seen.size; seen.set(key, to); succ.push([]); succ[here.index].push(to); queue.push({…, index: to});` |
| the config-bound **test** | `if (seen.size >= bounds.maxConfigs)` | unchanged — `Map.size` is `Set.size`; the `boundHit` assignment beside it is unchanged too |
| the walk's result assembly | `machineAlphabet` returns labels only | unchanged; `exploreMachine` additionally records **`timedTransitions`**, the walkable transitions with `afterDuration(tr) !== undefined` — **clause (b)'s producer, the TRANSITION set and not an alphabet subset** (§2.3: a numeric `attrs.after` with no trigger is a dwell that contributes no label, and an alphabet-scoped version reads empty on a machine made entirely of them) — and `timedLabels`, the labels those transitions did contribute, which gates **no** clause and exists only to split the environment sentence from the time one |
| ~~`guardHoldsStore` and its caller~~ | **NOT EDITED. Clause (d)'s producer already ships.** `stepCandidates` records every guard it consulted and could not evaluate, and `ExploreResult.undeterminedGuards` is that list (`c929278`, §0.1) | nothing. A second, narrower field under a second name is the drift `config.ts`'s header exists to prevent, and it would read empty on `not mode` over a fully valued `mode` |
| `boundsSentence` | names `maxConfigs`, `maxDepth`, `maxCompletion`, `alphabet` | += `store seeded from declared literal values — a guard over an attribute with no declared value is read as false`, **appended AFTER the `alphabet …` clause**, which is not a style choice: the campaign asserts a **prefix** that stops before `alphabet` and asserts the substring `alphabet no named trigger` separately, so appending keeps both green while inserting earlier reddens the first. **In commit 3, not commit 2** — every qualification string in every lane moves with it, so it cannot land in the one commit whose entire gate is *"`reach`'s output did not move"*. It is a deliberate re-record in commit 3, and it takes the **hand-pasted `docs/USER-GUIDE.md` transcripts that print this string in full** with it, which are found by grepping the guide for `exhaustive under {maxConfigs` and not by line number — measured at `dc6662c` there are two, one under the `reach` walkthrough (`4 configuration(s) explored, depth 3 — …`) and one under the `check-behaviour` walkthrough (`3 product state(s) explored — …`) — neither machine-checked by any `docs-counts` claim, which is exactly why a Files list that says *"every qualification string in every lane"* and then names only `CONFORMANCE.md` leaves them publishing output the tool no longer produces |

`ExploreResult` — thirteen fields at `dc6662c` — gains **six** `readonly` fields. **Clause (d)'s producer is not among them:** `undeterminedGuards` is already there, and a seventh field duplicating it is what the fifth review found and what this list no longer asks for.

```ts
  /** Successor indices, in BFS discovery order. No edge points at a
   *  configuration a bound refused — that configuration is not a node. */
  successors: readonly (readonly number[])[];
  /** The ACTIVE STACK per index — not the leaf. One state spans many
   *  configurations and a composite sits on the stack of every configuration
   *  inside it, so `stack.includes(p)` is the correct target predicate for a
   *  `state` atom, for recovery and for simulation labelling. */
  configStates: readonly (readonly ElementId[])[];
  /** The ACTIVE LEAF per index — `leafOf(config)`, `null` where there is none.
   *  One integer array beside `configStates`, and it is NOT redundant with it:
   *  `atomHolds` reads a `state` atom as `obs.config.stack.includes(...)` and a
   *  `node` atom as `leafOf(obs.config) === ...` (`atoms.ts`:341-345), and
   *  `nodesOf` (:137-151) admits every StateUsage in the machine, composites
   *  included, so the two readings DIVERGE on any composite state. Retaining
   *  both is what lets §3.2b and §3.R read `p` through `atomHolds`'s own
   *  selection instead of a hand-written predicate that silently picks one. */
  configLeaves: readonly (ElementId | null)[];
  /** This walk did not see the graph whole. Equals `!exhaustive`, asserted —
   *  NOT `boundHit !== 'none'`, which reads `false` on the unsupported-construct
   *  early return at :440-455 (`configs: 0, exhaustive: false, boundHit: 'none'`)
   *  and would let the acyclicity CENSUS publish `acyclic: true` over an empty
   *  relation on the one machine class this engine refuses to walk. */
  openFrontier: boolean;
  /** Every walkable transition of this machine for which `afterDuration` is
   *  defined — a numeric `attrs.after` OR an `after(n)` trigger string, and
   *  NOT only the ones that reached the alphabet. Empty is the exactness
   *  gate's clause (b). Non-empty means every escape, every recovery and
   *  every witness in this walk may be an artefact of a dwell the interpreter
   *  never grants (§2.3, mechanism 1). Measured: a transition carrying only
   *  `attrs.after` is a COMPLETION transition to `isCompletion` and
   *  contributes nothing to the alphabet, so the draft's alphabet-scoped
   *  version of this field read empty on a machine all of whose edges are
   *  dwells. */
  timedTransitions: ReadonlySet<ElementId>;
  /** The alphabet members those transitions contributed. Gates NOTHING. Its
   *  only reader is the `alphabet ∖ timedLabels` subtraction that decides
   *  whether a non-empty alphabet is real triggers (`failedClause` reads
   *  'environment') or all dwells ('time') — §3.R rows 5-6, §3.5a rows 2-3. */
  timedLabels: ReadonlySet<string>;

  //  NOT ADDED — clause (d)'s producer already exists on this interface:
  //    undeterminedGuards: readonly UndeterminedGuardRow[];
  //  shipped at c929278, populated by `stepCandidates`, and already read by
  //  `reachOne` as the fifth publishability conjunct. The gate reads
  //  `walk.undeterminedGuards.length === 0`. Do not add a narrower ElementId
  //  set beside it: the shipped predicate is "consulted and decided nothing",
  //  which is WIDER than "no declared value" and catches `not mode` over a
  //  fully valued `mode` — the machine on which the narrow reading publishes
  //  a trap over a missing edge with the gate green.
  //
  //  NOT ADDED, for the same reason:
  //    census: EdgeCensus;
  //  shipped at a66ba1f. §2.3 reads it; nothing here produces it.
```

**Clause (c) needs no new field**: it reads `bounds.alphabet`, which is already computed, already published on every bounds line, and already `[]` on every machine in this tree (§5(d)).

The census field `acyclic` (commit 3) is **three-valued** — `true | false | null` — and reads `null` whenever **`walkIsExact` is false**, which subsumes `openFrontier` and adds the three clauses that matter here: an undecided guard is a cycle-closing edge the walk never had, so a walk that is exhaustive and inexact can report `acyclic: true` about a machine whose stated relation has a cycle (§2.3, measured). Lane G's release condition counts only `acyclic === true` **on a walk where `walkIsExact` holds**.

**Never** export a `Map` keyed on the configuration hash. `hashConfig` (`config.ts`:677-696) builds `regionId|stack|dwell|store|history` from element ids, ids are fresh per load (`docs/04` D3), and the `FlightModes` hash is 114 characters of them. Intern to integers in BFS discovery order, which depends only on model structure because `hashConfig` sorts store and history by name. **No hash string may reach a report, a digest or a JSON payload.**

**The one line that decides whether this feature lies.** Recording at the admission point (:537) instead of at the prune (:512) yields the **BFS spanning tree** — `nodes − 1` edges, acyclic by construction on every machine in this repository — and Tarjan over it names `{failsafe}` a bottom SCC on `examples/uav-isr.sysml`. The two pruned edges on `FlightModes` are precisely the cycle-closing ones (`autonomous → manual`, `failsafe → standby`). This is the exact failure direction `docs/04` §6 forbids, and it is one line away.

**Verdict vocabulary.** None.

**MUST NEVER.** Emit anything. The moment this commit adds one diagnostic, `test/campaign/cli.sysprose.test.ts`:3175-3177 — `expect(body.reach.diagnostics.map(d => d.code)).toEqual(['verification/nondeterministic-choice'])`, an **exact array** — moves, and the differential that is the whole point of the commit stops proving anything. That assertion is the intended trip-wire, not a nuisance.

**Exit-code contract.** Unchanged everywhere.

**Tests.**
- NEW `test/unit/semantics.mc.successors.test.ts`: on `FlightModes`, `successors` is the **5-edge** relation over 4 nodes — `standby→manual`, `manual→autonomous`, `autonomous→manual`, `autonomous→failsafe`, `failsafe→standby`; on `examples/vehicle.sysml` 3 nodes / 4 edges; on `views-tour` 2 / 2.
- **The named negative test:** a fixture asserting that recording at the admission point yields 4 nodes / 3 edges, so the regression has a name in the suite rather than a comment.
- `--max-configs 2` on `uav-isr`: `successors.flat().every(i => i < configs)`, and `openFrontier === true`.
- **The unsupported-construct fixture, which is the second named negative test.** A `.sysml` file with a transition whose endpoint does not resolve — reproduced: `reach dangle.sysml` prints `0 configuration(s) explored … not explored — transition-without-endpoints` — asserts `configs: 0`, `exhaustive: false`, `boundHit: 'none'` **and `openFrontier === true`**. The assertion is `openFrontier === !walk.exhaustive`; writing it as `openFrontier === (boundHit !== 'none')` would pin the bug, so the wrong spelling is named here for the reviewer.
- `timedTransitions` holds both dwell transitions on the two-dwell fixture and `timedLabels` is `{"after(5)","after(10)"}` — **built through `ModelFactory` in this test file, because `accept after(n)` does not parse (correction 22)** — and both are **empty** on every machine in the tree (§5(d)), so clause (b) holds everywhere the notation reaches today and costs nothing on any model a CLI command can load.
- **The numeric-`attrs.after` fixture, which is the test the draft's clause (b) could not have passed.** A machine whose only timed transitions carry `attrs.after` and no trigger — written `m.create('TransitionUsage', {attrs:{after: n}})`, since `ModelFactory.transition` drops the field (`factory.ts`:98-113) — asserts `afterDuration` defined and `isCompletion` **true** on each, `bounds.alphabet === []`, `timedLabels` **empty**, **`timedTransitions` non-empty**, and **`walkIsExact === false` with `failedClause === 'time'`**. The wrong answers are named: `walkIsExact === true`, and downstream of it §3.2b's `recoverable` at exit 0 and §3.2a's `no component of this walk is inescapable beyond its endings` on a machine whose `{failsafe, failsafeHold}` is absorbing under `enabled[0]`.
- **`undeterminedGuards`, from both sides, and unlike the dwell fixture this one is a `.sysml` file.** The trapguard model — `attribute resetOk : Boolean;` with `transition nominal then degradedA; transition degradedA then degradedB; transition degradedB then degradedA; transition degradedA if resetOk then nominal;` — loads clean and, re-measured at `dc6662c`, walks `3 configuration(s) explored, depth 2 — undetermined under {…} — 1 guard(s) the walk could not evaluate`, `3 of 4 transition(s) fired, dead withheld`, rc=0. **`walk.undeterminedGuards` already holds exactly the `if resetOk` transition on it — that is `c929278`'s field and this plan asserts it rather than building it.** Both literal variants assert it **empty**: `= true` with the escape edge present, `= false` with the escape edge absent-but-decided (`3 of 4 transition(s) fired, 1 dead`, `dead degradedA -> nominal`, `exhaustive under {…}`). The trio is what shows the field tracks *decidedness* and not the presence of a guard, and it is the only fixture set in this plan that separates clause (d) from a narrower "no declared value" reading — for which the fourth member is `attribute mode : Integer = 3;` with `transition degradedA if not mode then nominal`, measured `"undeterminedGuards": [{ … "guard": "not mode", "unresolved": [] }]`: a **fully valued** feature, an empty `unresolved`, and the guard undetermined all the same. Measured baseline: `undeterminedGuards` is empty on every machine in the tree, because **not one transition in this repository carries a guard at all** (`grep -c ' if '` is 0 in every one of the six source files) — which is exactly why this fixture is the only coverage clause (d) will ever have. **And the `acyclic` census is asserted on the same file's two-state sibling**, because that is where the artefact shows: `transition nominal then degraded; transition degraded if resetOk then nominal;` walks `2 configuration(s) explored, depth 1 — exhaustive`, `1 of 2 transition(s) fired, 1 dead`, and asserts **`acyclic: null`** with **`acyclic: true` named as the wrong answer**; the `= true` variant asserts **`acyclic: false`**, because the escape edge closes the cycle the walk could not see. That pair is what stops lane G's release gate being flipped green by a machine that is acyclic only because a guard was unbound.
- **The alphabet baseline, asserted rather than assumed:** `bounds.alphabet` is `[]` on all eleven machines in the tree (`grep -c accept` is 0 in every source file), so clause (c) is satisfied everywhere today; the latch model — `state nominal; state locked; transition nominal then locked; transition locked accept unlatch then nominal;`, also a clean-loading `.sysml` file, measured `alphabet unlatch` — asserts a non-empty alphabet and is the fixture every clause-(c) refusal in §3 is written against.
- **The parse fact itself is a test, so it cannot rot back in as an assumption:** a `.sysml` source carrying `transition idle accept after(5) then done;` is asserted to fail the parse with the `no-viable-alt` at the `(`, and the escaped spelling `accept 'after(5)'` is asserted to yield `attrs.trigger === "'after(5)'"` with `afterDuration` returning `undefined`. If a future grammar change makes `after(n)` writable, this is the assertion that goes red and tells the next author to re-price the time clause's census.
- `configStates[i]` is the full stack **and `configLeaves[i]` is the leaf**, asserted on the composite-state fixture where the two differ: `state nominal; state degraded { state sub1; state sub2; transition sub1 -> sub2; } transition nominal -> degraded;`. The same fixture pins the two readings apart at the atom level, because that is where a hand-written predicate goes wrong — measured on the same walk, one atom spelled two ways: `--pattern "pattern=absence, scope=globally, p=node degraded"` → **PASS**, `` `node degraded` never holds, over the whole run ``; `p=state degraded` → **FAIL** with a 1-step witness. The test asserts `configStates` explains the second and `configLeaves` explains the first, and that both agree with `atomHolds` (`atoms.ts`:341-345) on every configuration of the walk.
- **The differential:** `reachReport(model)` is deep-equal before and after on all six examples, by structural comparison in the same file. `test/unit/semantics.mc.reach.test.ts` (26 tests) and the campaign reach block are **re-run untouched**; any movement is a defect, not a re-record.

**Cost.** Compute zero; memory one integer pair per innermost-level `stepConfig` call — measured 5 on `uav-isr`, 4 on `vehicle`, 2 on `views-tour`. Code ~12 lines plus **six** `ExploreResult` fields, of which one (`configLeaves`) is the third review's addition and a plain integer array, and one (`timedTransitions`) is the fourth's. The seventh field earlier revisions listed here — a re-derived undetermined-guard set — is **not built**: `c929278` shipped it. `reachReport` on `uav-isr` is 3.0 ms warm today and gains one array push per existing call.

**Census.** `successors.length`, `openFrontier`, **`timedTransitions.size`**, `timedLabels.size`, **`alphabet.length`**, **`walk.undeterminedGuards.length`** and **`walk.census.counts`** — the last two already produced, recorded here rather than computed — plus the existing `boundHit`, per machine, which makes commit 3's acyclicity census, lane C's trap census and — new here — **the exactness census** free. The last is the number §5's table reads: how many machines in a corpus `walkIsExact` would publish about at all. Measured on this tree it is **5 of 6** (the sixth is the unsupported-construct fixture, already suppressed), and the three clauses that could ever refuse are at 0 across the board: 0 dwell transitions, 0 named triggers, 0 guards. **`timedTransitions.size` is priced honestly, not as the draft priced it.** The draft offered it as "how many machines in a user's corpus this plan can make an increasing-polarity claim about", which correction 22 makes impossible: on every model any CLI command can load it is **0 by construction**, because no `.sysml` file can carry a timed transition. What it actually measures is **API traffic** — machines built through `ModelFactory` or carrying `attrs.after`, which is where the SDK's own callers live. So the census is recorded per machine and read as an SDK-population number, and the retirement question it answers is *"does anything but our own test suite build a timed machine?"* — not *"is the time clause a wall for users?"*, whose answer is already known and is **no**.

---

### 3.1 `cover` — an existential reachability property with a witness

**What it decides.** Can this design *ever* get into the situation I care about — and did my safety property pass because the machine cannot get anywhere interesting? Manna–Pnueli's **Guarantee** class (`◇β`): not finitely refutable, which is why the bad-prefix engine correctly refuses `existence`; finitely **witnessable**, which is why the same engine can confirm it.

**Why it is a gap and not a rename, measured on both polarities.** A probe machine that *can* reach `failsafe` and one that cannot, against the only expressible spelling of the intent:

- `--pattern "pattern=absence, scope=globally, p=state failsafe"` on the reachable machine → **rc=1**, `1 fail`, `verification/refuted`, **error** severity. The design that satisfies the intent is red.
- The same pattern on the sealed machine → **rc=0**, `1 pass`. The design that violates the intent is green.
- `pattern=existence` on the reachable machine → **rc=2**, `verification/behaviour-unsupported-construct`, *"there is no flag that lowers it"*.

**Command and flags.**
```
npm run sysprose -- check-behaviour <file> --element REF \
    [--pattern "pattern=cover, scope=globally, p=state failsafe"] [--cover-required]
```
`--cover-required` is a **flag**, never a subcommand: `COMMANDS.length` stays 22, so `test/unit/readme.test.ts`:307 (`APP_DOORS.length === COMMANDS.length + 1`), the README capability table and the two `docs-counts` subcommand claims all stay still. The carrier form needs no new *metaclass* — `resolveProperty` reads `pattern.fields ++ scope.fields` generically at `patterns.ts`:539-551 and the five atoms need no work:
`@SysproseVerification::PropertyPattern { attribute pattern = "cover"; attribute scope = "globally"; attribute p = "state failsafe"; }`

**But the VALUE is a forward-compatibility commitment, and it is priced here rather than left unsaid.** The carrier shape is unchanged; the string `"cover"` is persisted in a user's `.sysml` file. Any build before commit 6 reads it through the same generic cell reader (`patterns.ts`:460-475) and then refuses it in `resolveProperty` as `verification/malformed-property` (:499-502), which the docstring at :505-509 says makes the property **inconclusive** — reproduced today: **rc=2** on a model that is green on the new build. That is the same direction and the same permanence as an added evidence-record field, so hard constraint 6's reasoning applies to a persisted enum value as much as to a `metadata def`. It is recorded in `docs/CONFORMANCE.md` beside the two `metadata def` commitments, in the commit that spends it. The alternative — making `cover` a `--pattern`-only feature with no carrier value — is **rejected explicitly**: it would make the one pattern class an author cannot write into the model the one class the model cannot be re-checked on, and `PropertyPattern` exists so a property travels with the file. §3.2b's `"recovery"` carries the identical row.

**Engine.** In-process TypeScript, no solver, and **no dependency on P** (correction 2). `search` is unchanged. The monitor breach for `cover` is byte-for-byte `absence`'s (`breach = v.p === true`), so `monitorStep` (:688-794) gains one `case` falling to the same body; all the work is in `checkProperty`'s verdict tail (:1200-1299), re-reading the same result.

**Catalogue placement, and the one ordering rule.** `PatternClass` gains `'guarantee'`; the `PATTERNS` entry inserts **before `existence`**, because `test/unit/cli-reference.test.ts` asserts `PATTERNS.filter(p => p.kind === 'liveness').map(p => p.name)` equals `PATTERN_NAMES.slice(-2)` with the message *"the liveness pair moved"* — appending breaks it by construction, and inserting before `existence` keeps it green with no edit, which is the point. `PATTERN_NAMES` (`sysprose-spec.ts`) is a hand-copy kept free of model imports and is compared for **order** in the same file; that comparison does move, in this commit.

**Verdict vocabulary it MAY print, with the precise condition for each.**

| Claim | Sentence | Condition |
|---|---|---|
| `covered` | `covered — witness trace of N step(s), a run this semantics admits` + the environment sentence of §2.4(a) when the witness consumed a trigger + §2.4(d) when the machine has a choice point | **W1**, an **existential** row. `found.violation !== null` ∧ (**`relationIsTheMachines` ∨ the per-step disjunction of §2.3 — no step of the trace was taken across a transition for which `afterDuration` is defined, tested on the step's transition id and not on its recorded label, and no step crossed a transition in `undeterminedGuards`; a step that consumed a trigger keeps this row and prints §2.4(a) beside it**). **It reads no member of the bound family — not `seenWhole`, not `decreasingOk`, not `Publishability.searchComplete` — and that is asserted rather than left implicit** (§2.3): it **stands on a partial walk**, for the same reason `fail` does (`patterns.ts`:1214-1218) — a bound can hide a run and can never invent one — and measured, `--max-configs 3` on the 3-step `uav-isr` witness prints `partial under {maxConfigs 3, …}` and still publishes the row |
| `covered` | `covered — witness trace of N step(s), a run this WALK admits: step 2 fires \`after(10)\`, a dwell this engine offers as a named event without advancing a clock, so the interpreter may never take this trace` + §2.4(c) | `found.violation !== null` ∧ **some step of the trace was taken across a dwell transition (`afterDuration(step.transition) !== undefined`) or crossed a transition in `undeterminedGuards`**. The claim survives; the warrant is re-worded to the one the walk actually has, naming the mechanism the step used — a dwell (§2.4(c)) or a guard read against an undecided store (the store sentence) |
| `not-covered` | `not covered under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet …, store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge} — over W configuration(s)` | **A5**, and it reads `decreasingOk` and nothing from the exactness gate. `W` is the new named field `machineConfigs` (= `walk.configs`), **never** `found.configs`. The store clause is no longer §3.1's own prose: `boundsSentence` prints it in every lane (§2.3, §3.P), which is what lifted correction 23 from a one-feature clause to a plan-wide disclosure |
| `vacuous` | `vacuous: no explored run opens the \`before\` scope` | `!found.activated`, non-`globally` scope, walk publishable |
| `inconclusive` | `inconclusive: bound exhausted — the not-covered claim is not made` | A5's condition fails and there is no breach |

**Sentences it MUST NEVER print, and why.**

- **"reachable"**, unqualified, when the witness consumed a trigger. The walk's environment offers every letter wherever the walk can decide that the interpreter takes its next event; the word without §2.4(a) beside it claims something about the real environment. Measured on the probe: the witness consumes `abort`, and the bounds line says `alphabet abort` while nothing says where every letter is offered.
- **"not covered" on a non-exhaustive walk** — A5, suppressed exactly as `reach`'s unreachable list is at `explore.ts`:792.
- **"not covered over N product states"** where N is `found.configs` — the search short-circuits and :1228 says in the tool's own words that the number was never a total. **And the JSON must not disagree with the prose**: `base` (:1189) sets `configs: found.configs` unconditionally and every branch spreads it, so this commit adds `machineConfigs` to `PropertyVerdict`, the sentence names that field, and a test asserts the two numbers are both present, both labelled, and equal only where they should be.
- **`covered — … a run this semantics admits`** on a walk whose `timedTransitions` is non-empty and whose witness crossed one of them. This is the first affirmative claim this lane has ever published, and the engine's soundness note (`explore.ts`:29-31, *"an over-approximation can only shrink the absence claims, never invent one"*) was written when the lane had no positive claims at all. Measured, on a `ModelFactory` machine with `{trigger:'after(5)'} idle → A` declared before `{trigger:'after(10)'} idle → B` (there is no `.sysml` spelling — correction 22): the interpreter fires `enabled[0]` at every advance granularity, so `B` is entered by **no run**; the walk offers `"after(10)"` as a named event with no dwell test and finds a one-step witness. `reach` reporting `B` reachable is the safe direction — it only shrinks the unreachable list — while `cover` republishes the identical over-approximation as an affirmative finding **with a witness**, flipping the direction. The re-worded sentence above is what prints instead; the bare one is banned. **The two rows are exhaustive and mutually exclusive, and the draft's were not:** the draft required the time condition on row 1 and its negation *plus an after-label step* on row 2, leaving a real shape — a walk with `timedLabels` non-empty whose witness fired **no** after-label — matched by neither row, with the implementer free to pick either sentence and no test able to go red. Row 1's condition is therefore the disjunction, over all three mechanisms rather than only time, and `WITNESS_CLAIMS` row W1 is what makes the choice machine-checked instead of a coin toss. Measured shape: `{trigger: 'abort'} idle → target` and `{trigger: 'after(5)'} target → sink`; `cover (state target)` has `timedLabels = {"after(5)"}` and a one-step witness that fired `abort` — row 1, and the bare wording, correctly.

- **Exit 1 under `--cover-required` when every unreached state of the cover sits behind a guard that evaluated `undefined`.** Correction 23: `seedStore` (`config.ts`:231-243) fills the store from **declared literal values only**, so `attribute mode : Integer;` with no value is absent, `evalStr` yields `undefined`, `guardHoldsStore` (:70-77) returns false and the edge is never offered. **Before `c929278` that happened on a walk where every publishability condition held; after `c929278` (§0.1) it is `Publishability.guardsDetermined` that fails and `verification/guard-undetermined` that prints**, and this flag's refusal is the *cover*-shaped answer to the same shape rather than a substitute for it. The draft's warrant here — *"the walk and the interpreter agree on the decreasing side, which is why no publishability condition can see it"* — is **withdrawn**: it is true of `not covered`, whose polarity a missing edge does not flip, and false of `verification/deadlock`, which a missing edge invents (register A0, §2.3). (`undeterminedGuards` is non-empty on this walk, so the *increasing* side is already refused by the gate's clause (d); the flag's refusal below is the decreasing side's answer to the same shape, and the two are not interchangeable.) Reproduced this session: `part def Ctrl { attribute mode : Integer; state def Modes { state idle; state hazard; transition idle if mode == 3 then hazard; } }` walks `1 configuration(s) … exhaustive under {…}` and raises `verification/unreachable-state`, `verification/dead-transition` and `verification/deadlock`. `not covered` is still the honest answer there — the design as written admits no run into `hazard` — but it is an answer about an **unbound model parameter**, not about a violated requirement, so the store clause prints on the line and the flag does not spend the 1. The refusal sentence: `--cover-required not applied: every unreached state of this cover sits behind a guard over an attribute with no declared value, so the walk read it as false — exit 2, not 1`.
- **`claim: 'fail'` + `verification/refuted`** on a `not-covered` row. `cover` reuses `absence`'s identical monitor breach, so falling into that branch (:1229-1234) exits 1 for a correct design — the exact defect this feature exists to fix, reproduced by the fix.
- **"verified" / "safe"**, and **"the design can enter failsafe"** as a bare sentence — it drops the bound and the environment, and (measured, §2.6) today's guard would not catch it, which is why commit 4 widens the guard first.
- **Exit 1 by default.** A missing behaviour is not a violated requirement.

**Exit-code contract.** `behaviour`. `covered` counts toward the **0** row — **and the 0 row's own sentence moves in this commit to say so** (§2.1): it names the two discharge shapes separately, an assertion shown to hold on every reachable configuration over a graph seen whole, and a cover witnessed on a run this walk saw. Without that edit the command publishes, in its own `--help` and in the generated `docs/CLI-REFERENCE.md`, a 0 that means something the run did not establish — on every `covered` row, exhaustive or not. `not-covered` ⇒ **2**, or **1** under `--cover-required` — **except on correction 23's shape, where the flag refuses to spend the 1 and says so** (the MUST-NEVER above): a cover whose unreached states all sit behind a guard over an attribute with no declared value is an answer about an unbound model parameter, not about a design that violates something. **The flag is recorded on the summary line and in the `--json` payload, and nowhere else.** The draft said "recorded in the evidence record's `flags`"; measured, `check-behaviour` writes no evidence record and has no way to — its flags are exactly `element · pattern · max-configs · strict-vacuity` (`sysprose-spec.ts`:878-907), `--record` is declared on `verify` alone (:616), and `EvidenceRecord.flags` (`api/evidence.ts`:613) is only ever filled on that path. Adding one would mean a new record kind through `evidence-record.schema.json`'s `additionalProperties: false`, i.e. exactly the one-directional schema commitment §3.3a says this plan does not spend outside commit 11. If a durable record of a flag-raised exit is wanted, it is §7 decision 11, priced the way commit 11's is — not a clause here. `BEHAVIOUR_EXIT_CODES` (:201) gains the **0**-row rewrite and the **2**-row clause, both quoted in §2.1, and both asserted in `cli-reference.test.ts`'s per-contract block at :206-214.

**Tests.**
- A fixture pair (`cover-reachable`, `cover-sealed`): `cover` is `covered` with a 2-step witness on the first and `not-covered` / exit 2 on the second, **with the inverse `absence` verdicts asserted in the same test** — that pair is the polarity regression.
- `--cover-required` turns the second into exit **1** with the second code, turns nothing else red, and leaves both claim words byte-identical.
- **The bound frontier, asserted from BOTH sides, because the draft's version of this test would have failed on landing.** A witness at depth *d* needs `--max-configs ≥ d`: the violation check runs on a freshly-stepped successor (`patterns.ts`:944-953) but that successor is only enqueued **past** the config bound at :969, and `seen` starts holding the root. Measured on the shipped example — `check-behaviour examples/uav-isr.sysml --element FlightModes --pattern "pattern=absence, scope=globally, p=state failsafe"`, a 3-step witness — gives rc=2 `inconclusive` / `verification/bound-exhausted` at `--max-configs 1` **and 2**, and rc=1 `fail` only from `--max-configs 3`. `cover` reuses `absence`'s identical breach, so the draft's "`--max-configs 1`: `covered` still stands" was false for the 2-step probe. The test asserts the frontier instead of assuming it: `--max-configs <depth>` keeps `covered`, `--max-configs <depth − 1>` gives `inconclusive`. The sealed machine is `inconclusive` at any bound below exhaustion, **not** `not-covered`.
- **The two-dwell fixture** (§2.3), **built through `ModelFactory` inside the test file and exercised through `checkProperty` in-process, never through argv** — `accept after(n)` is a parse error (correction 22), so there is no `.sysml` spelling of it and a CLI-level assertion here is unwritable. `cover (state B)` where the shorter dwell preempts prints the **walk-admits** wording and never a bare `covered`, and `timedTransitions` is asserted non-empty in the same test.
- **The row-1 disjunction, which the draft could not have tested:** the `{trigger:'abort'} idle → target`, `{trigger:'after(5)'} target → sink` machine — `timedLabels` non-empty, witness fired no after-label — asserts the **bare** `covered` wording **with §2.4(a) beside it**, because the witness consumed `abort`; the walk-admits wording is named as the wrong answer. Together with the previous bullet the two rows are shown to partition, which is what W1 asserts by reflection.
- **The witness row does not read the bound, asserted from the register rather than only from the fixture.** In `semantics.mc.publishable.test.ts`, every row of `WITNESS_CLAIMS` whose `kind` is `'existential'` is asserted to read `relationIsTheMachines` and **not** to name any member of the bound family (`seenWhole`, `decreasingOk`, `Publishability.searchComplete`) in either column, and the `--max-configs <depth>` case is repeated there: the measured `partial under {maxConfigs 3, …}` walk still publishes `covered`. Without this assertion the reflection test and commit 6's bound-frontier test are mutually unsatisfiable and the cheap repair is to weaken the reflection test (§2.3).
- **The undecided-guard witness**, which is the store's half of the same partition and is an ordinary `.sysml` file rather than a factory machine: a cover whose witness crosses `transition idle if mode == 3 then hazard;` with `attribute mode : Integer;` undeclared cannot arise (the edge is never offered), so the fixture is its mirror — `attribute mode : Integer = 3;` gives a bare `covered`, and dropping the `= 3` gives `not covered` with the store named on the bounds line and `undeterminedGuards` non-empty. The pair pins that clause (d) tracks the declared literal and not the guard.
- **The unset-guard fixture** (correction 23): `attribute mode : Integer;` with `transition idle if mode == 3 then hazard;` ⇒ `not covered` whose bounds line **names the seeded store**, exit 2, and — under `--cover-required` — still exit **2** with the refusal sentence, never exit 1. The census field `coverUnreachedBehindUndefinedGuard` is asserted non-zero on it and zero on the sealed probe, so the two shapes are told apart by a number and not by a reviewer.
- Cover over a **`fires T`** atom, over an **expression** atom, and under a **`between`** scope — the three shapes `reach` structurally cannot answer, which are this feature's whole justification. (`cover` accepts all five atom kinds; `recovery` does not, and §3.2b says why.)
- **The counts-sum guard** (§2.2) across every behaviour fixture.
- `cli-reference.test.ts`'s `PATTERN_NAMES`-order assertion re-recorded, **and its liveness-pair guard asserted UNCHANGED** — green with no edit, because `cover` inserts before `existence` and `[existence, response]` stays the last two.
- The carrier round-trips **idempotently from the second save**.

**One semantic decision, written down before the first fixture is recorded.** `absence`'s `before`/`between` scopes only establish a breach once the segment closes (`needsClosing`, :782-793), so a cover witness under those scopes extends to the closing R. Defensible, but a decision and not a re-label: it goes in `docs/CONFORMANCE.md` §8.5 with the pattern table.

**Cost.** One `PatternClass` member, one `PATTERNS` entry, one `monitorStep` case, ~60 lines of verdict tail, two claim words, two codes, one flag. The real cost is documentation: `CONFORMANCE.md`:865-883 (*"Four patterns … are safety"*, *"Two … are liveness"*, *"the verdict vocabulary is four words"* — all three move), `USER-GUIDE.md`:1744-1751 (the pattern table with its `Decided here?` column), `DIAGNOSTIC-CODES.md`, `AGENT-AUTHORING-CAMPAIGN.md`:3556/:3608, `docs/04`:337/:590, and the sentence at `scripts/sysprose.ts`:3235 that appears in **every** transcript.

**Census.** `check-behaviour --json` records `{atomKind, scope, coverUnreachedBehindUndefinedGuard}` per cover row — the third being correction 23's exposure, counted rather than argued about: the number of states this cover did not reach whose only inbound guard read `undefined` against the seeded store. The kill measurement: if ≥80 % are `state X × globally`, `reach` already answers them and `cover` should be retired in favour of printing the witness path in `reach`. **Sharpened by measurement:** that shape *is* answered today — in the negative direction only, as a warning that changes no exit code, with no witness for the positive direction — and nothing in `reach`'s JSON reports an expression atom, a `fires T` or a scoped question. The escape hatch is real and the census is what decides it.

---

### 3.R — The guaranteed / potential modality on an existing `fail`

**What it decides.** Whether the violation the tool just printed happens on **some** run or on **every** run. It annotates; it replaces nothing.

**Command and flags.** None. `PropertyVerdict` (:286-314) gains one field and the text row gains one clause.

**Engine.** In-process TypeScript over P's relation. `walk` is already in lexical scope at `checkProperty`'s `fail` block — it is the same `const walk = exploreMachine(…)` the function opens with — so after P the machine graph with edges is in hand at the fail site at **zero extra cost**.

**Scope, restricted three times, all three restrictions measured.**

1. **Memoryless monitors only** — `absence` / `universality` × `globally` — where the product collapses onto the configuration graph. `search` short-circuits at :944-953, so the *product* graph does not exist at the fail site; a stateful monitor (`precedence`, `bounded-existence`, every non-`globally` scope) needs a second, non-short-circuiting pass and is refused with that reason.
2. **BOTH modality values require an empty alphabet, and the draft restricted only one of them.** Measured on `nominal --latch--> locked`, `locked --latch--> locked`: the naive computation calls `absence(locked)` **guaranteed**, because under the maximally cooperative environment every configuration has a successor. In the real system where `latch` never arrives, the machine sits in `nominal` forever. Restricting to completion-only machines is the only honest option before 5b lands a fairness carrier; the alternative — admitting "the environment stops offering" as a maximal run — degenerates the modality to `potential` on every triggered machine. **`potential` needs the same gate, for the mirror-image reason, and the draft left it ungated.** Its sentence names a specific avoiding **cycle** computed over the retained relation, and that relation over-approximates time: on a machine built with `{trigger:'after(5)'} nominal → hazard` declared before `{trigger:'after(60)'} nominal → hold` plus `{trigger:'after(1)'} hold → nominal`, `absence (state hazard) globally` correctly `fail`s, the violating set is `{hazard}`, *G₀* holds the cycle `nominal → hold → nominal` built **entirely** from dwell edges the walk offers as named events — and the tool would print `potential — some run avoids it: the cycle nominal → hold → nominal never enters \`hazard\`` about a machine on which `enabled[0]` sends **every** run into `hazard` and the named cycle exists on no run at all. That is this section's own MUST-NEVER — a claim about the simulator's tie-break, published as a claim about the model — reached from the other side. **The draft closed both hazards with one clause, on the containment `timedLabels ⊆ alphabet`; that containment is deleted (§2.3) and the two clauses are independent**, so the modality field is `not decided` whenever the alphabet is non-empty **or a transition of this machine is a dwell** — for either value — and §2.4(c)'s dwell sentence prints beside the refusal rather than beside a claim. On the measured machine above both clauses fail; on a machine whose dwells carry a numeric `attrs.after` and no trigger only the time clause does, and that is the machine the alphabet-only version of this rule published `potential` about. It is registered as `WITNESS_CLAIMS` **W3** so §5(a)'s reflection test sees it. **And the third review added a third hazard to the same gate**: on the trapguard machine (§2.3, mechanism 3 — a clean-loading `.sysml` file, unlike the dwell fixtures) the escape edge `degradedA → nominal` is guarded by an attribute with no declared value, so the walk never offered it, *G₀* holds the cycle `degradedA → degradedB → degradedA`, and the tool would print `potential — some run avoids it` about a machine whose model states the escape. That is neither a time nor an environment hazard and neither of the draft's two rows caught it, which is precisely why this section now reads one gate — `walkIsExact` — rather than its own conjunction. Row 7 is its sentence.

3. **Configuration-valued atoms only, and that means `state` and `node` — not `expression`.** The restriction the draft stated over patterns and scopes is not enough, because the violation set is a predicate over CONFIGURATIONS and **three** of the five atoms are not configuration predicates readable from what §3.P retains. `fires T` and `trigger t` are properties of a **step** (`atoms.ts`:93-99, and `patterns.ts`'s monitor reads the fired label). And `expression` needs the **store**: `atomHolds` evaluates `evalStr(atom.argument, obs.config.store, scope)` (`atoms.ts`:350-353), while the only per-configuration data §3.P retains is `configStates`, the stack of state ElementIds. **The draft accepted `expression` here and refused it in §3.2b, and the two sections stated opposite gates** — §6.1 and §7 decision 12 both already say `expression` "needs the store", so §3.R was the outlier and it is the one that moves. Measured consequence if left open, and it is the identical failure to the `fires` one: `--pattern "pattern=absence, scope=globally, p=(mode == 3)"` partitions the configurations with no store, so **no** configuration is marked violating, *G* is the whole graph, which on any cyclic machine holds a cycle, and the row prints `potential — some run avoids it: the cycle …` beside the `fail` on a machine where every run sets `mode = 3` and every run violates. So **`state` and `node` are accepted; `fires`, `trigger` and `expression` are refused**, each with the reason its own kind earns. That is the same shape as the stateful-monitor refusal, and §3.2b takes the identical gate — one gate, one wording, two sections.

**The decision, written over the retained relation explicitly.** Let *G* be the sub-graph **induced** on the non-violating configurations, and let *G₀* be the configurations of *G* reachable from the opening **within *G***. A run avoiding the violation exists iff *G₀* holds a cycle, **or** *G₀* holds a configuration `i` with `successors[i].length === 0` **in the full retained relation**. `guaranteed` iff neither.

**Both scopings in that sentence are load-bearing, and the draft got both wrong.**

- *"reachable from the opening"* alone admits a cycle that is only entered by passing **through** a violating configuration. On such a machine every run violates, the truth is `guaranteed`, and the tool would print `potential` naming a cycle no violation-avoiding run reaches — a sentence about a specific run that does not exist.
- *"a configuration with no successors"* alone reads naturally as *no successors in G*, and that reading is unsound. Take `nominal --completion--> hazard`, `hazard --completion--> hazard`, property `absence (state hazard) × globally`. Violating = `{hazard}`; *G* = `{nominal}`; in *G*, `nominal` has no successor, because its only successor is outside *G*. The rule would report `potential — some run avoids it`, while every maximal run is `nominal → hazard → hazard …` and every one violates. A sink is a sink in the **full** graph or it is not a sink.

The failure direction of both mistakes is toward `potential`, which is the safe direction for the *claim word* and the wrong direction for the *sentence* — and the sentence is the entire deliverable of this feature.

**Verdict vocabulary — and the rows are a DISPATCH, evaluated top to bottom, because the precedence is part of the specification.** The draft listed them unordered, the `potential` row and the `alphabet` row overlapped, and the prose beside the table resolved the overlap toward the unsound answer. The order below is the fix; a test asserts it by running a machine that satisfies rows 5, 6 and 7 at once and requiring row 5's sentence.

| # | Value | Condition |
|---|---|---|
| 1 | `not decided: the walk was not exhaustive` | **`!seenWhole`** — `!walk.exhaustive`, `boundHit !== 'none'`, or an unsupported construct |
| 2 | `not decided: this monitor carries state (\`precedence\`), so the product does not collapse onto the configuration graph` | stateful monitor (restriction 1) |
| 3 | `not decided: this atom is a property of a step, not of a configuration, so the product does not collapse onto the configuration graph` | `fires` or `trigger` atom (restriction 3) |
| 4 | `not decided: this atom reads the store, which this walk does not retain` | **`expression` atom** (restriction 3 — the row the draft's version of this table did not have, because §3.R accepted the kind that §3.2b, §6.1 and decision 12 all refuse) |
| 5 | `not decided: this machine names triggers, and "every run" would be a claim about an environment this walk has no carrier for` | **`alphabet ∖ timedLabels` non-empty** — a real trigger, not a dwell. `Exactness.failedClause === 'environment'` |
| 6 | `not decided: this machine carries \`after(n)\` dwell transitions this walk takes without advancing a clock, so a run that avoids the violation may be one the interpreter never takes` + §2.4(c) | **`timedTransitions` non-empty** and `alphabet ∖ timedLabels` empty. `failedClause === 'time'`. **No pointer to `FairnessAssumption`**: a dwell is not a trigger an environment can withhold, and §2.4(c) says so |
| 7 | `not decided: a transition of this machine is guarded by an attribute with no declared value, so this walk never offered an edge the model states and a run that avoids the violation may be one it could not see` + the store sentence | **`undeterminedGuards` non-empty.** `failedClause === 'store'`. This is the row the trapguard measurement (§2.3, mechanism 3) produced a false `potential`/`guaranteed` from, and it is a **`.sysml`-reachable** shape, unlike row 6 |
| 8 | `potential — some run avoids it: the cycle manual → autonomous → manual never enters \`failsafe\`` + §2.4(d) | **W3.** rows 1–7 all passed — i.e. `walkIsExact` holds and the atom and monitor are admissible — and *G₀* holds a cycle or a full-relation sink |
| 9 | `guaranteed — every maximal run of this machine reaches it` + §2.4(d) | **A8.** rows 1–7 all passed, and neither |

**Rows 1 and 5–7 are the four clauses of `walkIsExact`, spelled as four sentences rather than one.** The gate is one predicate and the dispatch is one `failedClause` switch: the implementer computes `Exactness` once and the table selects the sentence. That is what the collapse buys here — the draft had this section carrying its own bespoke conjunction (`walk.exhaustive ∧ alphabet.length === 0` on one value and nothing on the other), and §3.2a, §3.2b, §3.5a and §3.8 each carried a different one. **Why the clauses stay four sentences and not one:** an author whose machine names `abort` and an author whose machine guards on an unset attribute have two different things to do about it, and a single *"this walk is not exact"* would tell neither of them which.

**Why rows 5 and 6 are two rows and not the draft's one.** The draft's condition was `alphabet.length > 0` and its sentence was *"this machine names triggers"*. But `bounds.alphabet` **is** `machineAlphabet`, which by design contains every `after(n)` label (`explore.ts`:277, docstring :266-276), so on a machine whose only labelled transitions are dwells the tool would print *"this machine names triggers"* about a machine that names none — and send the author to a carrier for a hazard §2.4(c) explicitly says is not one. The split is by subtraction, and §3.5a takes the identical split for the identical reason.

**MUST NEVER print, and why.**

- **`guaranteed` on a triggered machine** — the `latch` measurement above.
- **`guaranteed` from a non-exhaustive walk** — A8.
- **`potential` on a triggered machine, on one whose `timedTransitions` is non-empty, or on one whose `undeterminedGuards` is non-empty** — rows 5, 6 and 7, and W3, which reads the whole gate because a claim that a cycle has no exit is a maximality claim (§2.3). The avoiding cycle is a positive existential claim over a relation that over-approximates the environment and time and under-approximates the store; the draft gated the universal value and left the existential one open, which is the polarity error §2.3 exists to stop, committed inside the section that names it.
- **`guaranteed` on a machine with an undecided guard** — row 7, and the mirror of the same measurement: an edge the model states and the walk never offered can only make *G₀* smaller, so it manufactures `guaranteed` as easily as `potential`.
- **`potential` or `guaranteed` from an `expression` atom** — row 4. The store is not retained, so no configuration is ever marked violating and *G* is the whole graph: the answer would be `potential` on every cyclic machine, whatever the model says.
- **The sentence *"this machine names triggers"* about a machine whose alphabet is all dwells** — row 5 vs row 6.
- **A modality derived from the declaration-order tie-break** (correction 13): it would print a claim about the simulator as a claim about the model.
- **A modality derived from `found`** — the prefix walked before the first witness is an accident of where the search stopped.
- **Any downgrade of the existing `fail`.** `claim`, `code`, `severity`, the witness and exit 1 are untouched.

**Exit-code contract.** Unchanged. `counts` and `exitCode` never see the field.

**Tests.** Four measured machines, four answers: `uav-isr absence(failsafe)` ⇒ `potential`, **with the reason string asserted to name the cycle and not the tie-break**; a mission DAG ⇒ `guaranteed`; a sink ⇒ `guaranteed`; the `latch` machine ⇒ `not decided` — the regression that stops the naive `guaranteed`. A `precedence` row ⇒ `not decided` with the stateful reason. `--max-configs 1` on the DAG ⇒ `not decided`. **Two fixtures that pin the corrected decision, and each names a wrong answer:** (a) a machine whose avoiding cycle sits **behind** a violating configuration — the reachability-within-*G* test, asserted `guaranteed`, with `potential` named as the wrong answer; (b) `nominal → hazard`, `hazard → hazard`, `absence (state hazard)` — the sink-scoping test, asserted `guaranteed`, with `potential` named as the wrong answer. Plus a `fires` atom ⇒ `not decided` with the step-property reason, **and an `expression` atom (`p=(mode == 3)`) ⇒ `not decided` with the store reason** — the refusal the draft's §3.R did not have, with `potential — some run avoids it: the cycle …` named as the wrong answer on a machine where every run sets `mode = 3`. **The dwell-cycle fixture, factory-built** (correction 22): `{trigger:'after(5)'} nominal → hazard` before `{trigger:'after(60)'} nominal → hold`, `{trigger:'after(1)'} hold → nominal` ⇒ row 6's `not decided` with §2.4(c) beside it, with `potential … the cycle nominal → hold → nominal` named as the wrong answer and **`FairnessAssumption` asserted absent from the string**. **The same fixture re-spelled with numeric `attrs.after` and no trigger** — `alphabet []`, so the draft's alphabet-only rule decided the modality — asserts row 6 as well, with `guaranteed` and `potential` both named as wrong answers; it is the fixture that shows rows 5 and 6 are two independent clauses and not one. **The trapguard fixture — an ordinary `.sysml` file, driven through argv as well as in-process** (`attribute resetOk : Boolean;` with `nominal → degradedA → degradedB → degradedA` and `degradedA if resetOk then nominal`) ⇒ row 7's `not decided` with the store sentence beside it, with **`potential — some run avoids it: the cycle degradedA → degradedB → degradedA`** named as the wrong answer; **both literal variants of the same file assert the modality is DECIDED** — `= true` and `= false` alike, because clause (d) is about whether the guard was decided and not about which way it went — so the row is shown to track decidedness and not the presence of a guard; the value each one decides to is asserted from the run rather than quoted here. **The latch fixture** (`transition locked accept unlatch then nominal;`, also a `.sysml` file) ⇒ row 5, which is the same machine §3.2a and §3.2b use for their clause-(c) refusals — one model, three sections, one gate. **The row-precedence test:** a machine satisfying rows 5, 6, 7 and 8 at once — a real trigger, a dwell, an undecided guard, and an avoiding cycle — asserts row 5's sentence, so the dispatch order is pinned rather than inferred. And a test asserting `claim`, `code`, `severity`, `detail` prefix and witness are **byte-identical** to today's with and without the field.

**Cost.** ~35 lines and one field. No new code, no new pattern, no doc-count movement — the cheapest honest thing in this plan. `guaranteed` is **not** caught by today's claims guard (§2.6); commit 4 adds the form.

**Census.** `{guaranteed, potential, notDecided}` per run — the observation that says whether the annotation ever separates anything on real models.

---

### 3.2a — Traps on `reach`: bottom strongly-connected components

**What it decides.** Which reachable configurations form a set nothing leaves — Stanley & Laski's condition (2), the half `reach` does not ship. *"If condition (2) is violated, program exit is never reached if the node is reached on some computation."*

**Command and flags.** `npm run sysprose -- reach <file> [--element REF] [--max-configs N]` — **unchanged**. No new flag, no new subcommand: the engineer changes nothing about what they type.

**Engine.** In-process TypeScript. One iterative Tarjan pass (commit 3) over `ExploreResult.successors`, then the bottom-component filter.

**The report.** `MachineReach` (:653-684) gains one field, gated on **`walkIsExact`** — *not* on the `publishable` the unreachable and dead lists use, which is `decreasingOk` and which register row A6 (polarity `increasing`) may not read. A bound or an unsupported construct **empties** the field rather than shortening it, exactly as `states.unreachable` is emptied; the other three clauses produce the named `inconclusive` rows of the verdict table below. **The draft's sentence here said `publishable`, and it is the one place in this section that contradicted its own table** — an implementer writing the field from this paragraph lands `semantics.mc.publishable.test.ts` red on the reflection rule *"no `increasing` row reads `decreasingOk`"*, on the very commit that introduces the register's first new increasing consumer, and the cheap repair under a red gate is to weaken the reflection test:

```ts
traps: readonly {
  configs: number;
  states: readonly StateRef[];   // the union of the ACTIVE STACKS, not the leaves
  entry: readonly StateRef[];    // shortest path from the opening
}[];
```

**Three exemptions, each with code already in the tree, and the third is the one that keeps the shipped examples silent.**

1. **A trivial bottom SCC with no self-loop is already `verification/deadlock`.** It is a configuration with no successors — precisely `recordDeadlock`'s subject (`explore.ts`:631-648). Same defect, two codes, two rows, and the report looks like it found twice as much. **This exemption hands the claim to another producer, so that producer has to be gated too**, which is register row **A0** (§2.3): without it, this section's clause-(d) refusal — *"a set it calls inescapable may not be"* — prints two lines above an ungated deadlock row asserting the configuration has no way out, on a file whose model states the escape. The exemption is what makes that structural rather than incidental, and A0 is what closes it.
2. **An ending is not a trap.** A bottom SCC whose configurations are final or terminal is where the machine is *meant* to stop. Reuse `isFinalState` and `isTerminalNode` **verbatim** — `recordDeadlock` already calls both at :639-640 with the comments *"an ending, not a deadlock"* and *"`done` — the same ending, spelled in the notation"*. Measured on a four-state mission DAG into `done`: its only bottom SCC is `{landed}`.
3. **A bottom SCC containing the opening configuration is the machine's recoverable core, not a trap.** Nothing leaves a bottom SCC, so if the opening lies inside one, the reachable set *is* that component: there is no configuration to be trapped *from*. **This exemption is load-bearing, not decorative.** Measured: `FlightModes` is one SCC of all four configurations (`standby → manual → autonomous → failsafe → standby` closes the cycle), it is its own bottom SCC, and **none** of its four states is final or terminal — so exemptions 1 and 2 alone would file a `trap` row saying *"no run leaves them once entered"* about the flagship example's entire normal operating region, and would move `cli.sysprose.test.ts`:3175's exact diagnostics array. All three shipped machines are single SCCs and all three are silent for exactly this reason.

The genuinely new information over shipped `reach` is therefore: **non-trivial bottom SCCs that do not contain the opening, plus trivial self-looping ones that are neither final nor terminal.** The trap probe of §1 — `failsafe ⇄ failsafeHold` absorbing, completion-driven throughout — is exactly that shape, and it is the feature's positive fixture.

**And the exactness gate takes the draft's second positive fixture away, which is stated here rather than discovered in the commit.** The draft also offered a latch machine (`nominal ⇄ degraded → locked`, `locked → locked accept latch`) as a trap this section finds. Under clause (c) it is **refused**, because `latch` is a named trigger and the walk supplies it: `locked → locked` is a self-loop the environment causes, and whether `{locked}` is inescapable is a question about the environment this engine has no carrier for. That is the correct answer and it is a real narrowing of the feature — the trigger-driven trap, which is the intuitive one, is the one the gate withholds. What survives is the completion-driven trap, which is what the trap probe is and what the corpus contains. Whether that is enough to justify the feature is what the trap census is for (below), and it is now the honest question.

**Verdict vocabulary.**

| Sentence | Condition |
|---|---|
| `trap — 2 configuration(s) form a set nothing leaves: {failsafe, failsafeHold}. Entered in 3 step(s) from \`standby\`.` + §2.4(d) when the machine has a choice point | **A6** — `walkIsExact` holds — and the component survives all three exemptions. **§2.4(a) no longer appears on this row**: the environment is now clause (c) of the gate, so a machine with a non-empty alphabet does not get a trap row with a disclosure beside it, it gets the refusal below |
| `no component of this walk is inescapable beyond its endings — 1 ending, 0 deadlock row(s) and 1 whole-graph component were exempted, exhaustive under {…}` | A6 holds and no component qualifies. **`--json` only, never a text row.** The counts come from the census fields this section already specifies (`exemptedAsEnding`, `exemptedAsDeadlock`, `exemptedAsCore`) |
| `inconclusive: this machine names triggers this walk offers wherever it can decide that the interpreter takes its next event, so an escape it found may be one the environment never supplies and no absence of an escape is claimed` + §2.4(a) | **`failedClause === 'environment'`.** The trap list is suppressed **and so is the no-trap sentence**. Measured, this is the row the latch machine takes — `state locked; transition locked accept unlatch then nominal;` walks as one SCC of two containing the opening, so without this row exemption 3 fires and the tool publishes *"no component of this walk is inescapable"* about a design in which `locked` is inescapable unless somebody sends `unlatch` |
| `inconclusive: this machine carries \`after(n)\` dwell transitions this walk takes without advancing a clock, so the escape relation is an over-approximation and no absence of an escape is claimed` + §2.4(c) | **`failedClause === 'time'`.** Both the list and the sentence are suppressed |
| `inconclusive: a transition of this machine is guarded by an attribute with no declared value, so this walk never offered an edge the model states and a set it calls inescapable may not be` + the store sentence | **`failedClause === 'store'`.** Measured on the trapguard machine: without this row the tool publishes `trap — 2 configuration(s) form a set nothing leaves: {degradedA, degradedB}. Entered in 1 step(s) from \`nominal\`` as `verification/unrecoverable-mode`, at exit 0, about a design that states the escape edge |
| *(nothing at all)* | `!seenWhole` — suppressed, exactly as `states.unreachable` is |

**Why the "no trap" sentence is two sentences and not one, and why it counts.** The draft printed `every reachable configuration lies in one component — nothing this walk found is inescapable`. Both clauses are false on this section's **own fixtures**. (a) The mission DAG into `done` has four configurations in four **trivial** SCCs, so "lies in one component" is plainly false — that wording is only ever true of the single-SCC shape the three shipped machines happen to have, while the condition that triggers it (no component qualifies) is satisfied by every DAG whose ending is exempted. (b) On the two-state sink fixture the report would carry a `verification/deadlock` row saying a configuration has no way out **and** this sentence saying nothing is inescapable, in one `reach` output — the tool contradicting itself in one report, which is the identical defect §3.5a forbids for the *"every run of this machine terminates"* clause and which the draft did not carry over to here. The replacement asserts no component cardinality and names what was exempted, so the deadlock row and the sentence are two halves of one accounting rather than two answers. **It is asserted byte-identically on the mission DAG and on the sink**, which is where the old wording failed.

**MUST NEVER print, and why.**

- **"the system can always recover"** — escaping a trap may need a trigger the real environment never offers.
- **"livelock"**, **"deadlock-free"** — the second is a bare-word ban with no allowance. *(Since U1, 2026-10-14, the first is the name of a finding of its own — a cycle the interpreter's chase goes round, `verification/completion-livelock`, §8.8 — and stands on that row and nowhere else; the trap row still never says it.)*
- **A trap row on a non-exhaustive walk** — A6.
- **Any trap row, and any "nothing is inescapable" sentence, on a machine `walkIsExact` refuses** — A6, all four clauses, and this is where the collapse earns its keep. Four separate measured shapes reach this section and the draft's single time condition caught exactly one of them — and then only in the spelling it was written for. (i) **Time:** `failsafe` with `after(5) → failsafeHold` declared before `after(60) → standby` — **built through `ModelFactory`, since `accept after(n)` is a parse error (correction 22)** — is a genuine inescapable trap that the walk sees an escape from, on a walk that is exhaustive, alphabet-offered and fully supported, with no `verification/nondeterministic-choice` row to hint at it. (ii) **The environment:** the latch machine, an ordinary `.sysml` file, is one whole-graph SCC only because the walk supplies `unlatch`; without clause (c) exemption 3 fires and the no-trap sentence publishes. (iii) **The store:** the trapguard machine, also an ordinary `.sysml` file, publishes a `trap` row naming a component the model states an escape from. (iv) **Time again, in a second spelling:** the numeric-`attrs.after` machine of §2.3, whose three dwells contribute no alphabet member at all, so an alphabet-scoped clause (b) reads clean and this section publishes *"no component of this walk is inescapable beyond its endings"* about a machine whose `{failsafe, failsafeHold}` no run leaves. Enumerating one condition per shape is what failed twice, and scoping a clause to the producer that happened to be measured is what failed the third time; the gate plus a producer defined over the **transitions** is what stops a fifth shape needing a fifth MUST-NEVER bullet.
- **A trap `entry` witness whose path crossed a dwell transition, stated as a run the semantics admits.** The entry path is a positive claim and takes §3.1's re-wording: `Entered in 3 step(s) from \`standby\` — on a run this WALK admits: step 2 fires \`after(10)\` …`. In practice A6's gate already suppresses the whole row, so this clause exists for the day the gate is relaxed per-claim rather than per-walk, and the sentence is written now so that relaxation cannot be made silently.
- **A trap row for an SCC of final states**, or **a trap row and a `verification/deadlock` row about the same configuration** — exemptions 2 and 1.
- **A trap row about the whole reachable graph** — exemption 3.
- **A trap named by leaf state** — one state spans many configurations; `states` is the union of `configStates`, never `leafOf()`.
- **The bottom-SCC cardinality printed under the recovery question.** Measured on the trap probe: the bottom SCC is **2** configurations while the set that cannot reach `standby` is **4**, because that machine has no edge back to `standby` at all. `docs/05`'s own verdict sentence fuses the two and prints the first number under the second question. They are separate answers, in separate sections, with separate sentences.

**Exit-code contract.** `reach` stays `report`: **exit 0, with findings.** A trap is `verification/unrecoverable-mode`, a **warning** — the severity `explore.ts`:114-119 reserves for *"findings about a MACHINE — a state nothing reaches, a transition nothing fires, a state nothing leaves"*, which is exactly what this is.

**Tests.** The trap probe (one trap of 2 configurations, 3-step entry, completion-driven so the gate holds) · the mission DAG into `done` (**none** — exemption 2, **with the no-trap sentence asserted byte-identically**, naming 1 ending exempted) · a two-state sink (`verification/deadlock` **only**, trap list asserted empty — exemption 1, **and the no-trap sentence asserted byte-identically in the same output as the deadlock row**, naming 1 deadlock exempted) · `examples/uav-isr.sysml`, `vehicle.sysml`, `views-tour.sysml` (**none** — exemption 3) with `cli.sysprose.test.ts`:3175's exact array **unchanged and re-run** · `--max-configs 2` on the trap probe (list **empty**, not shortened).

**The three gate fixtures are the commit's named negatives, one per mechanism, and two of the three are ordinary `.sysml` files.**

- **The preempted-dwell fixture** (`after(5) → failsafeHold` before `after(60) → standby`), **built through `ModelFactory` in the test file and driven through `reachReport` in-process — not a corpus `.sysml` file and not through argv, because the text spelling does not parse (correction 22)**: the trap list is **suppressed** with the time sentence, and the test names the wrong answer explicitly — a `recoverable`/no-trap pair on a machine whose failsafe is genuinely inescapable.
- **The latch fixture**, `state nominal; state locked; transition nominal then locked; transition locked accept unlatch then nominal;` — a `.sysml` file, asserted through argv **and** in-process. Measured today it walks `2 configuration(s) explored, depth 1 — exhaustive under {…, alphabet unlatch}`, `2 of 2 state(s) reachable; 2 of 2 transition(s) fired, 0 dead`, rc=0, **no findings**. The test asserts the clause-(c) refusal and names `no component of this walk is inescapable beyond its endings … 1 whole-graph component was exempted` as the wrong answer — the sentence the draft would have published about a machine whose `locked` is a mode nothing leaves unless an operator acts.
- **The trapguard fixture, in THREE variants and not two**, and the arithmetic of which variant proves what is where an earlier revision was wrong. The base file is `attribute resetOk : Boolean;` with `nominal → degradedA → degradedB → degradedA` and `degradedA if resetOk then nominal` — a `.sysml` file, asserted through argv and in-process. Re-measured at `dc6662c`: `3 configuration(s) explored, depth 2 — undetermined under {…, alphabet no named trigger} — 1 guard(s) the walk could not evaluate; the unreachable, dead and no-way-out lists are WITHHELD`, `3 of 3 state(s) reachable; 3 of 4 transition(s) fired, **dead withheld**`, one `verification/guard-undetermined`, rc=0. It asserts the clause-(d) refusal and names `trap — 2 configuration(s) form a set nothing leaves: {degradedA, degradedB}. Entered in 1 step(s) from \`nominal\`` as the wrong answer. **`= false` is the variant that asserts the trap row IS published** — measured `3 of 4 transition(s) fired, 1 dead`, `dead degradedA -> nominal`, `exhaustive under {…}`: the guard is present and *decided*, `undeterminedGuards` is empty, the gate holds, and `{degradedA, degradedB}` is a genuine bottom SCC that survives all three exemptions. **`= true` is the THIRD variant and it asserts the exemption-3 sentence, not a trap** — with the guard true the escape edge is retained, the relation is one SCC of all three configurations containing the opening, and the correct output is `no component of this walk is inescapable beyond its endings … 1 whole-graph component was exempted`. Written as two fixtures with `= true` in the positive slot, this test lands **red on commit 8**, and the cheap repair under a red gate is to weaken exemption 3 — the exemption §3.2a calls load-bearing, without which the flagship `FlightModes` gets a trap row over its entire normal operating region. Written as three, the pair proves both halves of the intended claim: **the clause tracks the guard's decidedness, not the guard's presence** (`= false` publishes a trap, the unset variant refuses), and **a decided-false guard is not a withheld edge**. The code-set guard — `it('names the seven codes this engine can raise')` in `test/unit/semantics.mc.reach.test.ts`, an exact sorted array — goes to **eight**, title string included; see commit 8.

**Cost.** One `MachineReach` field, one Tarjan consumer, **one code (+1; `npm run codes` regenerates the figure, which is why no absolute catalogue count appears in this plan)**, one renderer block in `machineLines` (`scripts/sysprose.ts`:3085-3111), `npm run codes`. the guide's `reach` transcript is **not machine-checked** — `docs-counts.test.ts` pins its figures from the shipped example and not one of them is a `reach` number — so it is re-pasted by hand here and added to the claims list rather than trusted. Grep the guide for `configuration(s) explored`.

**Census.** `{sccs, bottomSccs, trapsAfterExemptions, exemptedAsEnding, exemptedAsDeadlock, exemptedAsCore, refusedByGate}` per machine, the last carrying the failed clause. The kill measurement — *three consecutive real models that are one SCC or a DAG into final states* — becomes a query over recorded runs, and the gate adds a second, sharper one: **if `refusedByGate` reads `'environment'` on most machines carrying a trigger, the feature answers only completion-driven designs and the honest question is whether that population exists.** Measured, from §5(d): **3 of 3** shipped examples are exempted as core, and of the eleven machines in the tree only `GuardProbe::Ctrl` would be refused by the gate, on clause (d) — every machine has an empty alphabet and no dwell transition — so the gate costs this feature nothing on the shipped examples and the whole exposure is in models nobody in this tree has written. That is a pass and not evidence; the census is what turns it into data.

---

### 3.2b — The `recovery` pattern: reverse reachability to a named state

**What it decides.** Once the system enters degraded / failsafe / maintenance, can it get back to a state the engineer **names**? `AG EF p`, over any atom and any scope — which is what §3.2a's structural report cannot ask.

**Command and flags.** `check-behaviour <file> --element REF --pattern "pattern=recovery, scope=globally, p=state standby"`, or the same fields on a `PropertyPattern` carrier. `p` is read by the existing `readAtom` — **but only two of the five atom kinds are accepted, and the gate is part of the arm.** `AtomKind` is `'state' | 'trigger' | 'fires' | 'node' | 'expression'` (`atoms.ts`:58) and `resolveProperty` applies no per-pattern filter: it calls `readAtom` for every field in `pattern.fields ++ scope.fields` (`patterns.ts`:539-550), so `p=fires T` and `p=(mode == 3)` both resolve today. They must not reach the reverse-reachability pass. `configStates[i]` holds state ElementIds only (the stack, from `MachineConfig.stack`), §3.P deliberately retains no `MachineConfig`, and `trigger`/`fires` hold on a **step** rather than at a configuration (`Observation`, `atoms.ts`:93-99). Left ungated the target set is **empty**, and an empty target set lands on this section's own second `fail` row — `not recoverable: \`fires T\` holds at no reachable configuration at all`, `verification/refuted`, **error, exit 1**, printed about a well-formed model on the strength of an atom kind the engine cannot observe. So the arm accepts `state` and `node`, and refuses the other three with `verification/malformed-property`, **each with the reason its own kind earns**: `a trigger is observed on a step, not at a configuration, so \`recovery\` has no target set to reverse from` for `trigger` and `fires`, and `this atom reads the store, which this walk does not retain` for `expression`. **§3.R takes the identical gate in the identical wording** — the draft had §3.R accepting `expression` and this section refusing it, two sections stating opposite gates for one restriction, and §3.R is the one that moved (§3.R restriction 3), because §6.1 and §7 decision 12 already said the store is what `expression` needs. (The larger alternative — retaining a per-index atom valuation in `ExploreResult` instead of just `configStates` — is a much bigger change than §3.P describes and is not taken here; it is what would release the other three kinds, and §7 decision 12 records that.)

**The carrier value is a forward-compatibility commitment**, exactly as `"cover"` is (§3.1): a file carrying `pattern = "recovery"` is refused by any build before commit 9 as `verification/malformed-property` and exits 2 there. Recorded in `docs/CONFORMANCE.md` in this commit.

**Engine.** Reverse reachability over P's relation from `{configurations whose stack contains p}`, read **reflexively** — a configuration already holding `p` reaches it in zero steps, or `standby`'s own configuration is reported as unable to reach `standby`.

**The dispatch arm, which is not optional, and its position is load-bearing.** `recovery` is **branching-time**, and this engine is a bad-prefix search: `search` finds no bad prefix for `AG EF p` on *any* graph and would return **`pass`** for free — the exact failure mode the liveness refusal at :1122-1146 exists to prevent. `PatternClass` gains `'branching'` and `checkProperty` gains a **third dispatch arm placed AFTER the unsupported-construct refusal and BEFORE the `search` call** — by anchor, and only by anchor: after the `if (walk.unsupported.length > 0) { … }` block, and before `const found = search(…)`. An earlier revision named a line number for this, and the line it named held a **comment** sitting above the `const walk = exploreMachine(…)` call; an arm placed there would have **no walk, no `successors` and no `configStates`** and could only ever return `inconclusive`. That is the whole reason §0.0's contract exists, committed in the one instruction where the position is the specification. Calling `exploreMachine` a second time inside the arm to make it work is worse: the arm then sits **ahead of** the unsupported refusal, which is the only enforcement point on this function for the **unsupported clause of `seenWhole`** (`walk.unsupported.length === 0`, one of the two conjuncts §2.3 spells out because the early return sets `exhaustive: false` with `boundHit: 'none'`) — A7 would read a gate half nothing on this path enforces. The stated position is the only one where the walk exists, that clause has been enforced, and no bad-prefix search has run, which is what the commit's headline test asserts.

**The target predicate, and the draft got it wrong in a way that flips an exit code.** The draft mandated one predicate for both accepted kinds — *"reaches p" is `configStates[i].includes(p)`, never `leafOf() === p`* — and that is `state`'s observation function, not `node`'s. `atomHolds` (`atoms.ts`:341-345) reads a `state` atom as `obs.config.stack.includes(...)` and a `node` atom as `leafOf(obs.config) === ...`, and `nodesOf` (:137-151) admits **every** `StateUsage` in the machine, composites included, so the two readings diverge on any composite state. Measured this session on `state nominal; state degraded { state sub1; state sub2; transition sub1 -> sub2; } transition nominal -> degraded;` — same command, same walk, one atom spelled two ways: `--pattern "pattern=absence, scope=globally, p=node degraded"` → **PASS**, `` `node degraded` never holds, over the whole run ``; `p=state degraded` → **FAIL** with a 1-step witness.

The consequence in this section is a flipped verdict **and** a flipped exit code. Under the mandated `configStates[i].includes(p)`, `recovery p = node degraded` sees 2 target configurations and prints `recoverable`, exit 0. Under the shipped reading the target set is empty and the row is this section's own second `fail` — `not recoverable: \`node degraded\` holds at no reachable configuration at all`, `verification/refuted`, **error, exit 1**. Whichever is implemented, `recovery` and `absence` then disagree about the same atom inside one command, which is what this section's MUST-NEVER (*"a claim word rendered as a different word"*) and its *one gate, one wording* discipline exist to stop.

**So `p` is read through `atomHolds`'s own selection, never through a hand-written predicate.** §3.P retains `configLeaves` beside `configStates` — one integer array — and the arm selects `stack.includes(p)` for a `state` atom and `configLeaves[i] === p` for a `node` atom, exactly as `atomHolds` does. The selection is asserted **against `atomHolds`** on the composite fixture in commit 9's test file, on every configuration of the walk, so the two cannot drift. **The fallback, if `configLeaves` is judged not worth its array:** restrict the gate to `state` alone and refuse `node` with the reason its own kind earns — `a \`node\` atom names the active leaf, which this walk does not retain per configuration` — in this arm **and** in §3.R's dispatch, in the identical wording the plan already requires for `expression`. What is not available is keeping `node` and reading it as `state`. And **do not reuse `walk.reachable`** under either reading: it is fed from `next.effects.visited` (the entry cascade), so a state can be in it without being any configuration's leaf or on any configuration's stack.

**Verdict vocabulary.**

| Claim | Sentence | Condition |
|---|---|---|
| `pass` | `recoverable: \`state standby\` is reachable from every reachable configuration, exhaustive under {…}` + §2.4(d) when the machine has a choice point | **A7** — `walkIsExact`, and **no product-search condition**: no search runs on this path, `Publishability.searchComplete` is absent rather than false, and the gate has no field for it — and the reverse-reachable set is everything. **§2.4(a) no longer appears on this row**: the environment is clause (c) of the gate, so a machine that names triggers is refused rather than qualified |
| `fail` | `not recoverable: 4 configuration(s) cannot reach \`state standby\`: {manual, autonomous, failsafe, failsafeHold}; entered in 3 step(s). Of these, 2 form a set nothing leaves — see the \`verification/unrecoverable-mode\` row.` | A7 holds and the complement is non-empty. Refutation is monotone-**decreasing** in edges, so on the time and environment mechanisms it would survive without the gate — but **not on the store**, which removes edges and therefore manufactures this row directly (the trapguard measurement, §2.3, prints exactly this sentence at exit 1 on a design that states the escape). The row keeps the whole gate; see the note below |
| `fail` | `not recoverable: \`state standby\` holds at no reachable configuration at all — see the \`verification/unreachable-state\` row.` | A7 holds, the atom kind was accepted, **and the target set is empty for a reason other than the atom kind** |
| `inconclusive` | `inconclusive: bound exhausted — the recovery claim is not made` | **`!seenWhole`** |
| `inconclusive` | `inconclusive: this machine names triggers this walk offers wherever it can decide that the interpreter takes its next event, so "reachable from every configuration" would be a claim about an environment this walk has no carrier for` + §2.4(a) | **`failedClause === 'environment'`.** Measured on the latch machine, this is the row that replaces the draft's `recoverable`, exit 0, for `recovery p = state nominal` — a `pass` about a design in which `locked → nominal` exists only because the walk supplies `unlatch` |
| `inconclusive` | `inconclusive: this machine carries \`after(n)\` dwell transitions this walk takes without advancing a clock, so "reachable from every configuration" would be a claim about escapes this walk invented` + §2.4(c) | **`failedClause === 'time'`** |
| `inconclusive` | `inconclusive: a transition of this machine is guarded by an attribute with no declared value, so this walk never offered an edge the model states and neither direction of this claim is made` + the store sentence | **`failedClause === 'store'`.** This one refuses the `fail` as well as the `pass`, which is the asymmetry note below made concrete: the store is the one mechanism that manufactures the refutation |
| `inconclusive` | `verification/malformed-property`: `a trigger is observed on a step, not at a configuration, so \`recovery\` has no target set to reverse from` | the atom kind is `trigger` or `fires` |
| `inconclusive` | `verification/malformed-property`: `this atom reads the store, which this walk does not retain` | the atom kind is `expression` — the same wording §3.R's row 4 prints |

**A note on the asymmetry, stated rather than left to the implementer.** `recoverable` is monotone-increasing and `not recoverable` is monotone-decreasing, so a strictly minimal design would gate only the first on the time and environment clauses. This section gates **both**, for two reasons and not one. First, the two sentences print from one arm under one `qualification` string, and a per-direction condition would put two different exhaustiveness promises on one row — the shape §2.2 refuses. Second, and this is the third review's finding rather than an aesthetic: **the store clause is not decreasing-safe in either direction.** An edge the model states and the walk never offered makes `not recoverable` *easier* to state, and measured on the trapguard machine it produces `not recoverable: 2 configuration(s) cannot reach \`state nominal\``, `verification/refuted`, error, **exit 1**, on a design that declares the recovery transition. A per-direction gate would have kept exactly that row. The cost of gating both is one lost refutation on a timed or triggered machine; the alternative is a row whose qualification means one thing when it says `pass` and another when it says `fail`, and a correct design at exit 1 — which is the shape §3.1 exists to abolish, re-entering through the store.

**MUST NEVER print, and why.**

- **`vacuous` when `p` is unreachable.** `AG EF p` over a non-empty reachable set with an empty target set is decidedly **false**: there is no antecedent left unopened and no scope left un-entered. Printing it as undecided would file a refutation at exit 2.
- **The bottom-SCC cardinality under the cannot-reach question** — 2 vs 4, measured.
- **A recoverability claim, in either direction, from a walk `walkIsExact` refuses** — A7. Three measured shapes, one gate: the latch machine (environment), the preempted-dwell machine (time), the trapguard machine (store).
- **A `node` atom read as a `state` atom.** Measured, the two disagree on any composite state and the disagreement flips both the verdict and the exit code; `p` is read through `atomHolds`'s own selection or `node` is refused outright.
- **A refutation whose target set is empty because the atom kind cannot be observed.** That is the atom-kind gate above, and it is a MUST-NEVER and not only a design note: it is the one path in this plan where a well-formed model earns `verification/refuted` and exit 1 from a tool limitation.
- **"the system can always recover"** — §2.4(a).
- **A claim word rendered as a different word.** The JSON says `fail` and the text says `not recoverable`; the text is a *detail*, and no reader or downstream consumer is shown two different claims for one row. **The same rule applies to numbers:** where a sentence quotes a configuration count it quotes the named `machineConfigs` field (§3.1), never the `configs` field `base` fills from the product search.

**Exit-code contract.** `behaviour`. `recoverable` counts as `pass` ⇒ 0. `not recoverable` is a refuted assertion the author wrote: `verification/refuted`, **error**, exit **1**. This is the substantive difference from `cover`, and it is the right one — `cover` asks whether the design *admits* a behaviour, `recovery` asserts that it *always* does. **`BEHAVIOUR_EXIT_CODES` does not move for this feature, and that was checked rather than assumed:** `recoverable` is a property that holds **at every reachable configuration** (`AG EF p` is configuration-wise), so the 0 row's shipped sentence is true of it as written — unlike `covered` (§3.1) and 5a's `pass` (§3.5a), which are run-wise and forced the two edits §2.1 lists. The atom-kind refusal exits **2** as `verification/malformed-property` already does.

**Tests.** The trap probe ⇒ `not recoverable` naming **4** configurations, with the trap row's **2** in its own clause. `uav-isr` with `p = state standby` ⇒ `recoverable`, exit 0 — **and `searchComplete` asserted absent, not false**, which is the register's half of the dispatch test. A machine whose `p` is unreachable ⇒ `fail` with the second sentence, **not** `vacuous`. **Reflexivity:** `recovery` with `p` = the opening state does not report the opening configuration. **Composite, and it is now a pair rather than one assertion:** `p = state degraded` on `state nominal; state degraded { state sub1; state sub2; transition sub1 -> sub2; } transition nominal -> degraded;` matches every configuration inside it, **and `p = node degraded` matches none** — asserted against `atomHolds` on every configuration of the same walk, with the `absence` pair (`node degraded` PASS / `state degraded` FAIL, both measured today) asserted in the same test as the thing the two readings must keep agreeing with. Under the fallback design the same fixture asserts `node` is refused with the leaf reason instead. What must go red either way is `recovery p = node degraded` answering `recoverable` at exit 0 while `absence p = node degraded` passes. **The dispatch test:** a `recovery` row never reaches `search`, asserted by a spy, and the arm's position asserted by a fixture with an unsupported construct ⇒ the unsupported refusal wins, never the recovery arm. **The atom-kind tests, one per refused kind:** `p=fires T`, `p=trigger abort` and `p=(mode == 3)` each ⇒ `verification/malformed-property` and **never** `verification/refuted` — with `not recoverable … holds at no reachable configuration at all` named as the wrong answer, and with the `expression` row's reason asserted **byte-identical to §3.R's row 4**, so the two sections cannot drift back apart. **The three gate fixtures, one per mechanism, with the wrong answer named in each:** the **preempted-dwell** machine — factory-built and driven through `checkProperty` in-process (correction 22) — ⇒ the time sentence, with `recoverable` named as the wrong answer; the **latch** machine, an ordinary `.sysml` file asserted through argv and in-process, with `p = state nominal` ⇒ the environment sentence, with `recoverable`, **exit 0** named as the wrong answer (measured: the walk is `2 configuration(s) … exhaustive under {…, alphabet unlatch}`, one whole-graph SCC, so the draft's A7 held and published it); the **trapguard** machine, also a `.sysml` file both ways, with `p = state nominal` ⇒ the store sentence, with `not recoverable: 2 configuration(s) cannot reach \`state nominal\``, `verification/refuted`, **exit 1** named as the wrong answer — the one gate fixture whose wrong answer is a refutation rather than a pass, and the reason the arm gates both directions. `--max-configs 2` ⇒ `inconclusive`.

**Cost.** One `PATTERNS` entry, one `PatternClass` member, one dispatch arm, one reverse-reachability pass, one atom-kind gate. **No new claim word** — it reuses `verification/refuted`, `verification/bound-exhausted` and `verification/malformed-property`. The catalogue prose moves in four documents (six patterns → eight).

**Census.** `check-behaviour --json` records, per `recovery` row, `{atomKind, targetConfigs, cannotReach, bottomSccOverlap, refusedByGate}` — the last carrying the failed clause, or `null`. The kill measurement: **if `cannotReach` is always either 0 or the whole complement of the opening's component, `recovery` is answering the question `reach`'s trap row already answers** and the pattern should be retired in favour of the structural report — which is the same escape hatch §3.2a's census offers from the other side, and the two are read together at Checkpoint A. **`refusedByGate` replaces the draft's `timeSound` and asks a wider question**: it records how often the pattern refuses and on which clause, which is the number that says whether the gate is a guard or a wall. Measured baseline from §5(d): on this tree it would read `null` on ten of the eleven machines and `'store'` on `GuardProbe::Ctrl` — no dwell and no trigger anywhere — so the honest reading today is that the gate costs `recovery` nothing on the shipped examples, that clause (d) has one corpus witness, and that clauses (b) and (c) are still fixture-only.

---

### 3.3a — `verify --why`: the axioms a proof used

**What it decides.** Nothing new. It publishes a value the tool computes on every run and throws away.

**Command and flags.** `npm run sysprose -- verify <file> [--case REF] --engine smt --why`. A flag on the existing row, so `COMMANDS.length` stays 22.

**Engine.** z3, already the `--engine smt` dependency, and **zero new solver calls.** Half the display already ships: `axioms-inconsistent` prints the core at `smt.ts`:676-678 and `vacuous` at :784, both through `coreSentence` (:1014), which **sorts** because the order was measured to move under worker-pool contention (:1003-1013). Only the `proved` path (:810-834) drops it.

**Verdict vocabulary.**

| Sentence | Condition |
|---|---|
| `proved (negation unsat, QF_LRA) using 4 of 12 axiom(s) in the core: AirVehicle::cruisePower, AirVehicle::endurance, AirVehicle::usableEnergyFraction, BatteryPack::capacity — and 1 side condition (AirVehicle::endurance, divisor non-zero)` | outcome `proved`, `negation.core` non-empty. Numerator = `axiom:` members; denominator = the **model's** axiom count (12 on `uav-isr`), not the script's |
| `the set z3 returned is sufficient, not minimal: an axiom listed here may not have been needed, and an axiom NOT listed may still carry the claim` | **every `--why` line** |
| `the core names no premise; the non-vacuity step stands on the premises separately` | premises exist and none is in the core |
| `no core: the solver named none for this check` | `core.length === 0` on unsat |

**MUST NEVER print, and why.**

- **"minimal core"** — there is no deletion loop here. `consistency.ts` owns that machinery (`minimized`, `coreLabel`, `DEFAULT_MAX_CORE = 8`, the loop at :107-118) and `--minimize` is what earns the word.
- **"the axioms this proof depends on"** / **"this proof does not depend on X".** Measured: with `mtow = 18.5`, `mtowCapA {mtow <= 20}` and `mtowCapB {mtow <= 22}` all in scope, z3's core for `mtow <= 25.0 [kg]` is `{axiom:…mtowCapB, goal:…}` — cardinality-minimal, naming the **weakest** of three sufficient reasons, and **not naming the model's own value at all.** Swapping the two caps' declaration order did not change the pick, so this is not an ordering artefact. The permitted line in `docs/05` covers the false-**positive** direction only; the measured hazard is the false-**negative** one.
- **A display filtered to the `axiom:` prefix.** R-UAV-001's core is **six** labels, not three: four `axiom:`, one `goal:`, and **`side:…AirVehicle::endurance`** — the divisor-non-zero condition on `capacity * fraction / cruisePower` (`encode.ts`:169-176, emitted at `smt.ts`:449/:658), a real proof dependency that **shares its qualified name** with an axiom. A filter drops it; a name mapping must dedupe.
- **"what the verdict stands on".** Measured on `examples/uav-power-budget.sysml`: `ComputerDraw`, `PropulsionDraw` and `RadioDraw` each assert a `premise:` and **none** of the three cores contains it — yet the non-vacuity step (`smt.ts`:768-800) that separates `proved` from `vacuous` is exactly a check on those premises.

**Exit-code contract.** Unchanged. `--why` changes what is printed and nothing about what is decided.

**No schema change here — a deliberate ordering decision.** The core is *displayed*, and `EvidenceRecord` is not touched. `docs/schemas/evidence-record.schema.json` is 184 lines of draft-07 with `additionalProperties: false` at **all ten levels**, compiled with ajv in **two** places (`test/campaign/verification.test.ts`:958 and `loadRecords` in `scripts/sysprose.ts`, which refuses the **whole** attach if any record fails), so a field added there is one-directional: a record written by the new build is refused by `evidence-attach` on an older build. It is not spent until the census that justifies it comes back positive, and it lands with 3b, which is the feature that actually needs a *recorded* core.

**It is not, however, the only forward commitment in this plan, and the draft's "only" was wrong.** Three others have the same direction and the same permanence, and all three are recorded in `docs/CONFORMANCE.md` in the commit that spends them: a `.sysml` carrying `pattern = "cover"` (commit 6) or `pattern = "recovery"` (commit 9) is refused by any older build as `verification/malformed-property` and exits 2 there — reproduced today, rc=2 — and the two `metadata def`s of commits 17 and 22 are compatibility commitments by hard constraint 6. What is true of the evidence field, and distinguishes it, is narrower: it is the only one a later commit cannot undo **by re-recording the artifact**, because the artifact is validated by ajv in two places with `additionalProperties: false`. A model file's pattern value can be edited back; a written record cannot be un-written on a build that refuses to read it.

**Tests.** `uav-isr --why`: R-UAV-001's core is the six labels, rendered as *"4 of 12 axioms plus 1 side condition"*, with the `side:` member present and deduped against the same-named axiom; R-UAV-002 is 1 of 12. `uav-power-budget --why`: BatterySupply 5 script axioms → **1** core axiom; ComputerDraw 6 + 1 premise → 1 core axiom with the **premise absent**; aggregate **24 → 9** over six obligations. The three-reasons fixture asserts the core is `{mtowCapB, goal}` **and** that the sufficiency sentence prints — the test that stops the false-negative sentence being written later. **Byte-stability across two processes**, because the tool's own comment at :1003-1013 records that the core's order already moved between a solo run and the full suite. The three `proved` fixtures' `detail` re-recorded here with the reason.

**The trap that makes this look pointless if measured in the wrong place.** On `uav-isr` the core **equals** the syntactic footprint `relevantAxioms` (`smt.ts`:643, :956-983) already computes — 4 of 4 and 1 of 1, zero further narrowing — and the four symbols are already printed as `witnessSymbols` in the golden. **Any measurement of this feature against the flagship example alone will conclude it does nothing.**

**Cost.** ~30 lines of display, one field on `SmtJudgement` (:133-156) carried to `ObligationVerdict` (`api/verification.ts`:850-898). Blast radius: the `proved` detail string (:818-825) is pinned in six places, of which only **3 of 38** verification fixtures carry a `proved` claim.

**Census.** `verify --json` records, per obligation, `{scriptAxioms, coreAxioms, footprintAxioms}` — the three numbers that decide 3b.

---

### 3.3b — Staleness scoped to a proof's core — *gated on 3a's census*

**Gate.** 3a's census shows real narrowing (core axioms < footprint axioms) on a model the user runs. Measured today: **zero** narrowing on `uav-isr`, **24 → 9** on `uav-power-budget`.

**What it decides.** Whether an edit could have invalidated *this* proof, rather than whether the model changed at all.

**The kill measurement, run, and it survives wide.** One edit at a time, whole-model digest vs a digest over the canonical form of exactly the elements the core names: `uav-isr`, 19 edits × 2 proofs — whole-model stale **38/38 = 100 %**, core-scoped **4/38 = 11 %**. `uav-power-budget`, 8 edits × 5 proofs — **40/40** vs **8/40 = 20 %**. Combined **12/78 = 15 %** against a stated 90 % kill threshold.

**And it is unsound as sketched.** Measured via the CLI: adding `assert constraint powerCap { uav.cruisePower <= 100.0 [W] }` to `uav-isr` flips **both** obligations to `verification/inconsistent-axioms` — `MassRequirement` included, whose core is `{AirVehicle::mtow}` and whose read-closure never touches `cruisePower`. Cause: **STEP 0 is global.** `smt.ts`:364 checks the satisfiability of *every* axiom in the model, once per run, and :667 makes every obligation stand on that one answer. `proved` here means *"negation unsat **under a satisfiable axiom set**"*, and the second conjunct is a whole-model property no per-proof scope can capture. `docs/05`'s MUST-NEVER list names the per-obligation vacuity hazard and **not this one**, and this one is worse: the vacuity check at least overlaps the core, and STEP 0 shares nothing with it.

**So it ships as three parts, all solver-free and inside `ValidationRule.run`'s synchronous contract (`src/validation/types.ts`:97) — and part (ii) needs a function that does not exist yet.** The draft budgeted one line, "export `relevantAxioms`". Measured, that gives `src/validation/rules.ts` nothing it can call: `relevantAxioms(axioms: readonly EncodedRow[], premises: readonly EncodedRow[], goal: EncodedRelation)` (`smt.ts`:956-960) is typed over SMT-**encoded** artefacts, `EncodedRow` (:309) is a non-exported local interface and `encodeRow` (:406) a non-exported local function, so the rule cannot construct an argument. Exporting the three of them alongside it would make every `npm run check` of any file carrying an evidence record run the encode half of the verify pipeline synchronously — and, because `RULES` is reached from `safeValidate` in `src/ui/store.ts`, would pull the SMT encoder into the **browser bundle**. That cost is real, it is not in this section's cost paragraph, and it is not paid. **What ships instead:** `footprintOf(model, obligation): ReadonlySet<ElementId>` — the same read-closure computed over `Obligation` rows at the model level, with no encoding — placed beside the obligation worklist and exported from `src/api/index.ts`. It is not asserted to be *cheaper*; it is asserted to be **the same answer**: a test runs it against `relevantAxioms`' membership on all 38 verification fixtures and requires set equality, so the two cannot drift and the rule reads the model-level one. The rejected alternative is written down here, with its bundle impact, so nobody re-derives it as a shortcut in the commit.

| Part | What it catches | Measured (uav-isr, 19 edits, EnduranceRequirement) |
|---|---|---|
| (i) canonical digest of exactly the elements the core names | an edit to a load-bearing axiom | 3/19 — misses both adversarial additions |
| (ii) the footprint **membership** recomputed on the **current** model (`relevantAxioms`) | a new axiom entering the read-closure | 5/19 — catches `assert constraint packFloor { uav.battery.capacity >= 100.0 [Wh] }`, and does **not** fire on an unrelated `+attribute txPower` |
| (iii) a digest over **STEP 0's inputs** — the set of axiom rows | the global-consistency flip measured above | on `uav-isr` all 12 axioms are feature-value bindings, so **any numeric edit anywhere moves it** |
| **(iv) a digest over this obligation's PREMISE ROWS in canonical form** — the rows `premisesByRequirement` (`smt.ts`:350-356) hands STEP 2 | **the non-vacuity check**, which is what separates `proved` from `vacuous` and which parts (i)–(iii) all miss | per-requirement, so unlike (iii) it does not fire on every numeric edit anywhere |

(ii) is KeY §9.3.1 made mechanical — *"a specification cannot possibly talk about memory entities which are only to be included in an extension"*. (iii) is the price of honesty, and it is the trade this candidate hides: it is measurable per model **before** anything is built, which is what 3a's census is for.

**(iv) is the third review's finding, and without it this feature ships a green absence claim over a proof the tool itself calls vacuous.** Part (iii) closes STEP 0 and leaves **STEP 2** open, and STEP 2 is the check that separates `proved` from `vacuous`. The premise set is in none of the other three digests: STEP 0's script is built from `axioms` alone (`smt.ts`:347-366), `relevantAxioms` returns `kept` over axioms and never returns a premise — premises only seed the symbol closure (:950-983) — and §3.3a's own measurement records premises absent from the cores (`uav-power-budget`: *"ComputerDraw 6 + 1 premise → 1 core axiom with the premise absent"*). So a premise edit that changes no symbol moves nothing (i)–(iii) look at. **Executed this session on a copy of `examples/uav-power-budget.sysml`, one edit, `assume constraint { fc.supplyVoltage >= 20.0 [V] }` → `>= 200.0 [V]`** — same feature, same symbols, no axiom touched: the run goes from `0 inconclusive, 6 discharged` with `UAVPowerBudget::ComputerDraw … proved` to `1 inconclusive, 5 discharged` with `vacuous: the premises are unsatisfiable under the axioms … verification/vacuous`. Under the three-part design the stored evidence for that obligation reports `current within this proof's scope` after that edit. §3.3b's own MUST-NEVER names the hazard (*"the non-vacuity precondition can break and turn `proved` into `vacuous`"*) and trap 18 names it again; three conjuncts that do not reach it are not a scope, they are a gap with a sentence in front of it.

**Verdict vocabulary.**

| Sentence | Condition |
|---|---|
| `current within this proof's scope — no element in its core moved, its axiom footprint is unchanged in membership, its premises are unchanged, and the model's axiom set is unchanged` | **A9**, now **four** digests unmoved rather than three |
| `stale — \`BatteryPack::capacity\` is in this proof's core and moved` | (i) moved |
| `stale — \`packFloor\` entered this proof's axiom footprint since the record was written` | (ii) moved |
| `stale — the model's axiom set changed, so the consistency check every proof in this file stands on was not the one that ran` | (iii) moved |
| `stale — this proof's premises changed, so the satisfiable-assumptions check that separated \`proved\` from \`vacuous\` was not the one that ran` | **(iv) moved** |
| `partially current — the whole-model digest moved; no element in this proof's core moved and the axiom set is unchanged in membership, so the negation is still unsat. Non-vacuity and axiom-set consistency were NOT re-checked.` | the two-tier fallback, if (iii) proves too coarse to be worth its false-positive rate on a real model |
| today's whole-model sentence, verbatim | the record carries no core (`--engine literal`, or a record written before this commit) |

**MUST NEVER print.** Plain **`current`** — the claim is scoped and the words say so. **"this edit cannot affect the claim"** — UNSAT of a subset survives, so the negation stays unsat, but the non-vacuity precondition can break and turn `proved` into `vacuous`; part (iv) is what makes that sentence checkable rather than a warning. A verdict from part (i) alone, or from any three of the four. **`current within this proof's scope` after a premise edit** — measured, one `>= 20.0 [V]` → `>= 200.0 [V]` and the obligation the record covers is `vacuous`. **"the axioms this proof used"** as a synonym for "what the verdict stands on".

**Exit-code contract.** `validation/stale-evidence` stays a **warning** under `npm run check`. **`RULES.length` stays 25** — no new rule — so the eight `docs-counts` assertions keyed on it stay green.

**Tests.** The 19-edit and 8-edit sweeps as golden tables — and, separately, the **census fields** asserted on a single run of each sweep member, because the goldens are a one-off pre-build measurement and the census is the instrumentation. `footprintOf` equals `relevantAxioms`' membership on all 38 verification fixtures, asserted as set equality. `powerCap` ⇒ **stale** via (iii), on a proof whose core it never touches. `packFloor` ⇒ stale via (ii) where (i) says current. `txPower` ⇒ **nothing fires**. **`supplyVoltage >= 20.0 [V]` → `>= 200.0 [V]` on `uav-power-budget` ⇒ stale via (iv)**, where (i), (ii) and (iii) all say current — added to the 8-edit sweep as its ninth member, and it is the row that must never read `current`; the same run asserts the obligation itself has gone `vacuous`, so the fixture pins the two halves together. A record with no core ⇒ today's sentence, verbatim. Byte-stability across two processes. `api.evidence.test.ts`:668 and `test/fixtures/agent-authoring/L8-evidence-stale/` re-recorded, deliberately. **Probe hygiene, learned expensively:** after ~130 `check` calls in one process the z3 WASM worker aborted with *"the application has corrupted its heap memory area"*; any sweep judging many variants batches across processes.

**Cost, and the one-directional commitment.** `EvidenceRecord` (`api/evidence.ts`:563-616, 14 fields, 11 required) gains **optional** core and digest fields, plus the matching schema properties. **Keep `schema` at the const `'sysprose-evidence/1'`:** bumping it makes `recordOfCarrier` (:740) treat every already-attached carrier in the wild as `unreadable`. Old records still validate against the new schema because the fields are optional — and they must be optional anyway, since `--engine literal --record` produces records with no core. A record written after this commit is refused by `evidence-attach` on any build before it, and that is stated in the commit message and in `docs/CONFORMANCE.md` as a measured fact. Second commitment: `canonicalElement` (:414) is private and `canonicalElements` (:280) returns an **unkeyed** sorted array behind a comment that deliberately narrows it (*"EXPORTED FOR THE GUARD, not for callers"*), so a keyed per-element export is required against that comment — the one API-shape argument in this lane. Plus `footprintOf` and its equality test against `relevantAxioms` (above), which is the part the draft mis-sized.

**Census — and it is per-run, not per-edit, which is the correction.** §5's table promised commit 11 would record a "whole-model vs core-scoped vs three-part stale **rate over edits**". That quantity cannot be a census field under §2.5's own rule — every census is `--json`-only and lands inside the existing payload object — because a rate over edits is longitudinal and one `npm run check -- model.sysml --json` sees a single model version and emits `{ok, files: CheckReport[]}` (`sysml-check.ts`:141). Left as written, this plan's only one-directional schema commitment would have been spent with **no artifact from which "the second digest earns nothing" could ever be read back**, so the commitment could neither be justified nor unwound by data. What ships instead: `staleEvidence` emits, inside the check payload and **per evidence record**, `{wholeModelMoved, coreMoved, footprintMembershipMoved, axiomSetMoved, premisesMoved}` — five booleans, no new top-level key. The >90 %-agreement kill measurement is then an **aggregation over recorded runs**, exactly the way commit 8's trap census turns "three consecutive real models" into a query. §5's row for commit 11 is corrected to match.

---

### 3.4a — Inheritance: disclose the clause a child did not write

**What it decides.** Nothing new. It discloses what the tool already withholds.

**The defect, reproduced on a 20-line probe.** `contracts` prints `SpecInherit::StrictMassLimit [RequirementDefinition]` / `subject v : Vehicle (inherited)` / `require v.topSpeed <= 60 [m/s]` — **one** guarantee — and does not list the inherited `v.mass <= 1500 [kg]`. `verify --engine literal` reports the child's own clause and refutes the parent separately (exit 1, so the run is not silently green). `clausesInheritedFrom` is populated only on the branch `clauses.length === 0 ? inheritedClauseOwners(model, el) : []` (`contracts.ts`:1085). **The asymmetry:** the same block already prints `(inherited)` for the *subject* — the tool owns the disclosure idiom and withholds it from clauses only.

**Command and flags.** `contracts <file> [--element REF] [--json]` — unchanged.

**The change.** Drop the ternary at :1085 so `clausesInheritedFrom` is populated unconditionally; `ContractClause` (**:193-209** — :193-220 as first written runs into `ContractSubject`'s docstring) gains `origin: 'declared' | 'inherited'` (the word already exists on `ContractSubject` at :233); add one renderer line.

**Safe at three of four consumers by guard order, measured.** `obligations.ts`:487 (`if (withClause.has(contract.id)) continue;`) runs **before** :494's `clausesInheritedFrom.length > 0` skip; `api/verification.ts`:418 tests `assumptions.length + guarantees.length === 0` first; `scripts/sysprose.ts`:1124 `emptyClauseLine` is called only from :1243 under the same emptiness test. The **fourth** — `diagram/contracts-table.ts`:114 → `ui/panels/ContractsTable.tsx`:84-86 — renders `clauses filed on X` unconditionally and needs its string split in two. That is the only behaviour change in this commit.

**Verdict vocabulary.** `2 guarantee(s): 1 declared, 1 inherited from MassLimit` when the contract owns clauses and inherits some; today's `no clause of its own; clauses filed on MassLimit` when it owns none. Reports only — never a truth verdict.

**MUST NEVER.** Show two clauses without saying where the second came from. Say **"redefines"** where the names do not mask — `effectiveFeatures` masks by `declaredName` (`inheritance.ts`:70-74) and the shipped idiom `require constraint { … }` builds an **anonymous** ConstraintUsage, for which masking never fires. Say **"behavioural subtype"** — KeY p.220: *"Respecting inherited specifications is a good practice, but it does not guarantee behavioral subtyping per se."* Change what enters the worklist: nothing does here.

**Exit-code contract.** `report`. Nothing moves.

**Tests.** The probe in **both** spellings (bare-Real and `[kg]`), asserting identical obligation digests — measured identical, because `obligationDigest` is over the SI-lowered normal form. The five tests that pin today's non-inheritance behaviour stay **green, unchanged**: `api.verification.test.ts`:274, `contracts-table.test.ts`:140, `ui.contracts-table.test.ts`:156, `campaign/cli.sysprose.test.ts`:1200, `property.test.ts`:455. **Zero of 120 goldens move** — measured: no model in every `.sysml` file in the tree inherits a non-empty clause, and the 37 verification goldens are a field-selected projection carrying no clause-origin field. Plus `npm run test:e2e` (touches `src/ui/**`).

**Cost.** One ternary, one field, one renderer line, one UI string split, one census. **Do not build `verification/inherited-clause-not-read` as the cheap fallback:** measured, it fires on **0 of every model in the tree**  while costing a code bump, a `npm run codes` regeneration and a `docs-counts` claim. The disclosure costs less and says more.

**Census — this is the deliverable.** `contracts --json` gains `{contractsWithInheritedClauses, byEdgeKind: {Subclassification, FeatureTyping}, namedClausesMasked, anonymousClausesInherited}`. Measured today across every `.sysml` file in the tree: **0, 0/0, 0, 0**. The one typed usage in the corpus (`test/fixtures/agent-authoring/L4-requirement-subject-inherited/input.sysml`:8) inherits a **subject**, not a clause. The `byEdgeKind` split is the whole gate for 4b.

---

### 3.4b — `refine --via specialize` — **HELD**

**Release condition.** 4a's census reports `contractsWithInheritedClauses ≥ 1` **by Subclassification**, with `namedClausesMasked ≥ 1`, on a real model.

**What it would decide.** Whether `requirement def X :> Y` is a contract refinement: parent assumption ⊨ child assumption, child guarantees ⊨ parent guarantees — the two obligations `judgeDerivation` (`refinement.ts`:**1180**, docstring **:1156-1179**) already computes as `A_R ∧ γ ⊨ A_D` and `A_R ∧ ⋀ nf(C_D) ∧ γ ⊨ G_R`.

**Command.** `refine <file> [--element REF] --via specialize` — a new **value** of an existing flag (`VIA_VALUES`, `scripts/sysprose.ts`:2072), never a subcommand. It moves the `--via` doc string (`sysprose-spec.ts`:707-710), the error message at :2087, the byte-pinned `CLI-REFERENCE.md`, the family pin at `cli-reference.test.ts`:181-191, and `cli.sysprose.test.ts`:2053 whose **name** says "the four families".

**Engine.** z3. Orientation is measured, not guessed: `requirement def X :> Y` stores `Subclassification src=X tgt=Y` — the child points at the parent.

**MAY print.** `specialization refines: the child assumes no more and guarantees at least as much — over 1 declared clause; 1 inherited clause was not re-checked` · `not a refinement: StrictMassLimit redefines \`massOk\` and weakens it — witness v.mass = 1600 kg` · `not evaluated: both clauses are anonymous, so redefinition cannot be expressed and no weakening could have been detected` · `vacuous` · `inconclusive`.

**MUST NEVER.** **"behavioural subtype."** · Any verdict over `origin === 'inherited'` clauses — if the inventory folds the parent's guarantees into the child, the guarantee obligation becomes true by construction wherever masking did not fire: a pass manufactured by the tool's own bookkeeping. · Any claim that the check *can* refute on the shipped idiom — **weakening is inexpressible without a clause name**, so on anonymous clauses it can only ever pass, and a check that cannot fail on real input is vacuous. That fact goes on the verdict line, not in a footnote.

**Three traps, all measured, and the second is why inherited clauses stay on the display side forever.**

- **Double-filing.** `generalizationsOf` follows the whole specialization family **including FeatureTyping**, so `requirement massOk : MassLimit;` — the OMG's ordinary apply-shape — returns the definition's clauses too. Gate on the edge **kind**, not on `effectiveFeatures` alone. A test asserts that shape files exactly one obligation.
- **Obligation identity collides.** `obligationDigest` (`api/evidence.ts`:473-483) is over the SI-lowered normal form and nothing else; the evidence key is `clause` + `obligationDigest` (:830); an inherited clause's `clause` is the **parent's** qualified name, because the ConstraintUsage lives in the parent's body. `evidence-attach` would write the child's evidence into the parent's braces. Fixing that by adding the owning requirement to the digest input moves **every digest in the tree** — all 37 verification goldens and every stored record stale at once.
- **Masking is by bare name, with no `redefines` keyword required.** Two clauses sharing a `declaredName` across a chain mask silently, and `effectiveFeatures` returns the **survivor** — which is the *weaker* one, i.e. the violation to report. Whatever prints must name the **masked** clause and its owner, not only the survivor.

**Exit-code contract.** `refine`, and **no clause of `REFINE_EXIT_CODES` moves for this feature.** Every verdict above lands in a bucket that already exists: a refinement counts as `refined` ⇒ 0; `not a refinement` is `notRefined` ⇒ 1 with a witness the tool re-read, which is exactly what the published 1 row promises; `not evaluated` (both clauses anonymous) and `vacuous` are `inconclusive`/`vacuous` ⇒ 2, and neither is lowerable. This is stated here rather than assumed, because §3.6 shares the `--via specialize` value and its verdict does **not** land in an existing bucket (see there).

**Tests, if built.** The `--via` family pin and `cli.sysprose.test.ts`:2053 re-recorded with the fifth value · the FeatureTyping apply-shape files exactly **one** obligation · the anonymous-clause case prints the could-not-have-been-detected sentence and exits 2, never 0 · a masked named clause names the **masked** clause and its owner, not the survivor · **no `obligationDigest` in the tree moves**, asserted across all 37 verification goldens · a verdict is refused over any `origin === 'inherited'` clause, asserted by the absence of the parent's qualified name in the obligation list.

**Cost.** Low code, **high blast radius**: `contractsOf`/`contractOf` has 9 production callers outside `contracts.ts` and sits under 9 of 22 subcommands; `Contract.guarantees`/`assumptions` is read at 16 sites in 6 files. New code: `verification/specialization-weakens` (error) — which must join `VERIFICATION_ERROR_CODES` (`api/verification.ts`:1078) in the same commit or `diagnostic-codes.test.ts`:71-74 goes red on landing.

---

### 3.7a — The signature census

**What it decides.** Whether there is a dependency template in these models to read at all.

**Why the proposed check cannot be built as written.** The Dependency Template is **intra-procedure**: transposed, *"this part's `in` port may be used inside it to obtain that `out` port"*. Every candidate source of that relation reads **zero** on `examples/uav-isr.sysml` (correction 11), and the connector graph is the **composition** of the parts' templates across boundaries — never any part's own — which is why its longest directed path is **1 hop** with **0** intra-part edges. With DT = ∅ the arithmetic is 16 findings over 15 ports on `uav-isr`, 4/4 on `vehicle`, 6/6 on `views-tour`: **100 % of ports flagged on every model in the tree.** A check that fires on everything reports nothing. And the obvious retreat — "a part with an empty export set fails condition 2" — flags 1 pure source (`BatteryPack`) and 1 pure sink (`PropulsionUnit`); in the book's setting an export-less procedure is a bug, in SysML a leaf actuator with `in` ports and no `out` ports is a correct model.

**A validation rule is ruled out outright.** All six shipped examples check **0 errors / 0 warnings / 0 info**, measured. A condition-1/2 rule emits 26 findings across three of them and breaks that guard on contact. If it ever ships it is a **report**.

**Command and flags.** `npm run sysprose -- connectivity <file> [--signature]` — a **mode on the existing command**, never a subcommand. The cost comparison is the argument: a flag adds one entry to `connectivity`'s (today empty) `flags` array, turns `backedBy` into the `fn1 + fn2 (path)` form the README parser already accepts (`readme.test.ts`:280-289), and moves **no count guard**. A subcommand moves `COMMANDS.length` 22→23, two `docs-counts` claims, a README row in order, and the generated exit-contract sentence — and would then have to explain why two commands disagree about what a port is.

**What it reports (`--json`, inside the `connectivity` object).**

```
census.signature: {
  partsWithBoundaryPortsAndInternalParts,   // uav-isr 0 · vehicle 1 (degenerate)
  sameOwnerPortRelations,                   // 0
  directedFeaturesInPortDefs,               // 0
  partsOwningBehaviour,                     // 0 of 14
  userItemFlows,                            // 0
  nonLibraryBindingClasses,                 // 0
  constraintParametersCountedAsPorts,       // views-tour 4 of 6
  inoutPorts                                // uav-isr 1 (DataLink::antenna)
}
```

Plus, on the text path, the realised-connection line: `9 of 9 declared connections realised; uav.battery.powerOut → uav.gimbal.powerIn in 1 hop`, and — on **every** verdict, findings or not — `structural only — a \`connect\` is not a guarantee that anything is transported`.

**MUST NEVER.** Call it verification. Call a port an anomaly. Read a bare `connect` as value flow — that is `refine`'s standing refusal (`refinement.ts`:187, :845; measured, all 9 edges file as `verification/unsupported-expression … a connection is not an equality`), and two commands contradicting each other on the same nine edges is not an option. Read `attrs.direction` — `portFacets` (`rules-connection.ts`:60-70) is the only correct reading in the tree: declared-or-inherited, **net conjugation** where `~` cancels twice, plus the PortDefinition generalization closure. Present the port inventory as a port inventory: on `views-tour`, 4 of 6 "ports" are `in cap` / `in p` constraint parameters and all four reported unconnected ports are those parameters.

**One defect in `connectivity`'s own inventory that this census surfaces, and one that is already fixed and is this section's baseline.** `analytics.ts` reads the graph through `CONNECTION_KINDS` (8 kinds) while `connectors.ts` uses `CONNECTOR_KINDS` (10) — the delta is `BindingConnector` and `ItemFlow` — and that one is reported as a **census row**, not as a finding.

**The three false danglers on `vehicle.sysml` were FIXED at `c37eb00`, and this section's job is to hold the fix rather than to report the defect.** An earlier revision filed them as a `--json` census row named for the enumeration defect, and that was the wrong instrument: both halves of the contradiction printed on the **default text path with no flag** — `every declared port is wired` immediately above an `unconnected port usages` block listing three ports the `connections` block two lines earlier showed wired — so a `--json` census row would have neither removed nor qualified them, and after the census landed `connectivity` would still have contradicted itself in its default output on a shipped example. The mechanism was the one the mission brief named: the wired side keyed on `${ownerId}\0${liftImplicitEndpoint(model, id)}` with the port lifted and the owner raw, while the occurrence side keyed on `${o.part.id}\0${o.port.id}` off `portOccurrences`, which enumerates declaration-level usages. The fix normalised both sides the same way, lifting an implicit part copy back to the declaration exactly as the port already was. **Re-executed at `dc6662c`:** `connectivity examples/vehicle.sysml` prints `4 port(s), 2 connection(s), 4 connected, 0 unconnected`, the two connections, `every declared port is wired`, and `4 endpoint(s) lifted onto the port they redefine; 8 library and 4 re-derived candidate(s) excluded` — **no `unconnected port usages` block**, exit 0. The report also carries `ConnectivityReport.unreconciledPorts`, which is the fix's own standing check that the two readings agree; it is `[]` on the examples. What this section owes it is a **baseline, not a census row**: §3.7a's tests re-run that behaviour and assert it did not move, §3.7b's condition-2 fixture asserts against the fixed enumeration, and both cite `unreconciledPorts` by name rather than asserting the absence of a sentence.

**Exit-code contract.** `report`, exit 0. Two hard constraints: the **default first line stays byte-identical** (four `docs-counts` claims regex it off `USER-GUIDE.md`:503 — measured `15 port(s), 9 connection(s), 14 connected, 1 unconnected`), and the `--json` top level stays exactly `['connectivity','file','ok']`.

**Tests.** The four `docs-counts` figures and the campaign JSON key list re-run **unchanged**. The census values pinned on all six examples. The `inout` port counted once in each of import and export. The constraint parameters labelled as parameters. **The `c37eb00` baseline asserted rather than the defect re-reported:** on `examples/vehicle.sysml`, `unconnectedPortUsages` is **empty** and `unreconciledPorts` is **empty**, and `every declared port is wired` is asserted never to appear in the same output as an `unconnected port usages` block — on any example, which is the invariant rather than the instance. All three hold at `dc6662c` before this commit is written, so each is a **regression** assertion; a commit that reports them as new findings is reporting somebody else's fix. `uav-isr`'s `15 port(s), 9 connection(s), 14 connected, 1 unconnected` first line is asserted **byte-identical** through this commit.

**Cost.** ~60 lines, one flag, one `ConnectivityReport` nested field, one `portFacets` export.

---

### 3.7b — Conditions 1 and 2 — **HELD**

**Release condition.** `partsWithBoundaryPortsAndInternalParts ≥ 1` **and** a non-empty dependency template derivable from that part. Measured today: **1**, and degenerate — `Vehicle` has 1 `in` port, 2 internal parts and **no `out` port at all**.

**MAY print, if built.** `condition 2 not satisfied: in port \`radio.videoIn\` influences no out port of \`DataLink\`` · `conditions 1 and 2 not evaluated for DataLink: the model states no dependency inside it` · the structural-only line on every verdict.

**MUST NEVER.** Say **which side is wrong** — the book's own triage (p.159): *"perhaps the code is correct and only the signature should be adjusted."* The finding says the declaration and the structure **disagree**. Let an `inout` port satisfy both conditions through itself — `DataLink::antenna` sits in import and export at once and is *simultaneously* the one genuinely dangling port `connectivity` already reports; it will be the first port any implementation gets wrong, in both directions. Mix granularities in one sentence — `connectivity` keeps `unconnectedPorts` (per declaration) and `unconnectedPortUsages` (per occurrence) strictly apart, and the comment block at `analytics.ts`:1278-1300 exists because collapsing them hid real dangling ends. Claim **conditions 3 and 4**: both presuppose a procedure *activation* — an entry at which an `out` parameter is undefined and a program order over which it becomes defined — and a SysML part is a continuously existing structure with no entry. The nearest analogue is an `action def` with directed parameters, of which there are **0 across all six examples**. `docs/CONFORMANCE.md` records "3 and 4 not transposed" as a **declared limit**; silence would read as coverage.

**One design axis to state rather than leave to silence — and the warrant for half of it is a page nobody opened.** The axis: an author-written dependency annotation (SPARK's `DERIVES` is the canonical example) versus a template derived from the code. `docs/05` puts Sysprose on the derived side and rules out new vocabulary — and on this corpus there is nothing to derive from. **Candidate 7 as written cannot be built without either contradicting its own design axis or waiting for models with internal structure behind boundary ports.**

**What goes in `docs/CONFORMANCE.md` is the measured half only:** *"there is no intra-part dependency relation in these models to derive a template from, so conditions 1 and 2 are not evaluated and conditions 3 and 4 are not transposed."* The SPARK contrast **stays out of the conformance record**, because its only warrant in this lane is `docs/05` §5 item 5 — book pp.153-154, listed by `docs/05`'s own author as a supporting passage they did not verify — and `docs/CONFORMANCE.md` is the record readers treat as measured. The axis sentence keeps its place *here*, in the plan, labelled: *SPARK's `DERIVES` is cited from `docs/05` §5 item 5, unverified on the page; the design decision does not rest on it, and the measurement on this tree does not speak to it.* The failure direction is conservative either way — no verdict is affected — so the fix is to put the unverified sentence where an unverified sentence belongs, not to re-derive a book page to justify a hold. §0's accounting is corrected to match: item 5 **is** reused in this plan's prose, with the label, and nowhere in a shipped doc.

**Exit-code contract, if built.** `report`, exit **0 with findings**, exactly as §3.7a. A structural disagreement between a declared signature and the connector graph is not a refutation and never spends the 1 — which is also why it is a `connectivity` mode and never a `ValidationRule` (a rule would break the six examples' 0/0/0 guard on contact, measured).

**Tests, if built.** The structural-only line on **every** verdict, findings or not · the `inout` self-dependency excluded in both directions, on `DataLink::antenna`, which is simultaneously the one genuinely dangling port `connectivity` already reports · a bare `connect` never read as value flow, asserted against `refine`'s census on the same nine edges · per-port and per-occurrence granularities never mixed in one sentence · **and the `vehicle.sysml` regression, against the `c37eb00` tree**: the three false danglers were an enumeration defect in `portOccurrences` that `c37eb00` fixed (§0.1, §3.7a), so a condition-2 finding built on that enumeration does not inherit it — and the fixture asserts the fixed baseline (`unconnectedPortUsages` empty, `unreconciledPorts` empty, no condition-2 finding on any of the three) rather than asserting the absence of something this commit never produced. An earlier revision of this fixture could not have passed: it promised a regression against a defect no commit in §4 fixes, because the fix is not in §4 at all.

---

### 3.5a — Liveness on an acyclic graph — **HELD**

**Release condition.** Commit 3's census reports ≥1 machine with **`acyclic === true` on a walk where `walkIsExact` holds** — the three-valued field of §2.3, which reads `null` whenever the gate fails, so neither an unsupported-construct walk over an empty relation nor a machine that is acyclic only because a guard was unbound can flip this gate. Measured today: **0 of 3** shipped; 2 of every `.sysml` file in the tree, both `off -> on` fixtures whose terminal configuration is already a `verification/deadlock` row.

**What it would decide.** `existence` and `response` on a machine whose reachable configuration graph is acyclic, where every run is finite and no fairness assumption is needed.

**It is not an acceptance flip.** The refusal returns **above** the `const walk = exploreMachine(…)` call in `checkProperty`, so today a liveness row carries `configs: 0, exhaustive: false, witness: [], activated: false` — no graph is ever built. 5a is *walk first, then classify*: **move the class check below the `exploreMachine` call and below the unsupported-construct refusal that guards it** (the block that refuses when `walk.unsupported.length > 0`), and decide only when the walk is exhaustive **and** `acyclic === true`. The instruction names the two constructs it must sit between and no position; an earlier revision named a line, and the line held a comment.

**It must ship a finite-run semantics, because the engine has none.** `patterns.ts` reasons only about finite **bad prefixes**; `existence`/`response` over finite maximal runs is not merely unimplemented, it is **undefined** here. The commitment, printed on the verdict line and added to the semantic profile as a seventh field — **and it defines two run classes, not one**, because 5b's fair arm needs the second and the draft's single-class wording would have made 5b's own refutation a sentence about a run its profile says does not exist:

> This engine admits two classes of run, and every liveness verdict says which one it is about. A **finite maximal run** is a finite path from the opening configuration ending at a configuration nothing leaves; it is the only class the acyclic arm (5a) uses. An **ω-run** is an infinite path, presented as a *lasso* — a finite prefix plus a named cycle; it is admitted only by the fair arm (5b), only over a declared `FairnessAssumption`, and only on a cyclic graph. `F p` is refuted by a finite maximal run on which `p` never holds, or by a fair lasso whose cycle never holds `p`; a `response` is refuted by either class carrying a `p` with no later `s`.

**The seventh field is named `run classes`, and adding it moves `reach`'s published output as well — which the draft did not say and which is not free.** `SEMANTIC_PROFILE` is **one** constant, rendered into **both** reports — `patterns.ts`:1416 and `explore.ts`:916 — so a seventh field changes `reach`'s text and JSON in a commit whose lane is liveness. That is taken here as a **deliberate re-record** rather than dodged with a behaviour-only profile extension, because a reader who runs `reach` and `check-behaviour` on the same machine must not be shown two different readings of it. The price is named in commit 16 rather than discovered on landing — three **exact six-element arrays**, each becoming the same seven-element array ending `…, 'deferred events', 'time', 'run classes'`:

- `test/campaign/cli.sysprose.test.ts` — the `expect(body.reach.profile.map((f) => f.field)).toEqual([…])` array
- `test/campaign/cli.sysprose.test.ts` — the `expect(body.behaviour.profile.map((f) => f.field)).toEqual([…])` array, **a different `it(…)` some hundreds of lines further down; the two are found by their expression and not by their position, and an earlier revision pointed the second at a `--max-configs` refusal case that has no profile array in it**
- `test/unit/semantics.mc.reach.test.ts` — the `expect(r.profile.map((f) => f.field)).toEqual([…])` array, inside `it('carries the semantic profile on the report')`

plus the `docs/USER-GUIDE.md` paragraph whose prose reads *"names **six** things every published formalisation of state machines disagrees about"* and then enumerates them — grep for that sentence; it becomes **seven**, with the run classes spelled out beside `time`. And `reach`'s text report grows one row under *"semantic profile (the reading every figure above holds under)"* for a distinction no `reach` verdict uses — the cost of one constant serving two reports, stated rather than absorbed.

**Where the two classes touch the exit contract.** `BEHAVIOUR_EXIT_CODES`' 1 row spends the 1 on *"a witness trace of a run this semantics admits"*, and after this commit that sentence is true of both classes — which is the whole reason the profile field names both rather than committing to finiteness and then contradicting itself two lines later on 5b's lasso row.

**Verdict vocabulary.**

**Evaluated top to bottom, like §3.R's — the precedence is part of the specification.**

| # | Claim | Sentence | Condition |
|---|---|---|---|
| 1 | `inconclusive` | today's refusal sentence, **verbatim** | `acyclic !== true`, or **`!seenWhole`** — every cyclic machine, and every walk not seen whole |
| 2 | `inconclusive` | `inconclusive: this machine names triggers, so "every maximal run" would be a claim about an environment this walk has no carrier for — see \`FairnessAssumption\`` | acyclic, `seenWhole`, **`failedClause === 'environment'`** — a real trigger, not a dwell |
| 3 | `inconclusive` | `inconclusive: this machine carries \`after(n)\` dwell transitions this walk takes without advancing a clock, so both "every maximal run" and "a run on which \`p\` never holds" are claims about runs the interpreter may never take` + §2.4(c) | acyclic, `seenWhole`, **`failedClause === 'time'`**, **and** the surviving verdict is either a `pass` or a `fail` **whose witness crossed one of those dwell transitions** (**W4**, and the per-step test is `afterDuration(step.transition)`, never the recorded label — §2.3). **No `FairnessAssumption` pointer** — a dwell is not a trigger an environment can withhold |
| 3b | `inconclusive` | `inconclusive: a transition of this machine is guarded by an attribute with no declared value, so this walk never offered an edge the model states and a run it calls maximal may not be` + the store sentence | acyclic, `seenWhole`, **`failedClause === 'store'`**. A missing edge is what makes a configuration look terminal, so the store manufactures a *maximal run* directly — it belongs in this dispatch for exactly the reason the other two do, and the draft had no row for it |
| 4 | `pass` | `holds on every finite maximal run — the configuration graph is acyclic, so every run of this machine ends and no fairness assumption was needed` + §2.4(d) when the machine has a choice point | **A10** — `walkIsExact` ∧ `acyclic === true`. *[Superseded by §8.18 (`sm-live`, 2026-12-10): the shipped `pass` is a lasso over the interpreter’s product relation with the cut-saturation licence, it runs on cyclic graphs too, and its sentence is “holds on every maximal run” — this row is the HELD acyclic design, not the shipped rule.]* |
| 5 | `fail` | `refuted — finite maximal run of N step(s) on which \`state done\` never holds` + §2.4(d) | *[Superseded by §8.18: the shipped `fail` is a lasso — a prefix and a cycle repeated forever, or a prefix ending where nothing is enabled — replayed at the user’s `maxCompletion`, and it needs the cut fence rather than `acyclic`.]* **W4**, a **maximality** row (HELD). Rows 1–3b passed, and a refuting finite maximal run was found — i.e. **`seenWhole`** ∧ `acyclic === true` ∧ (`relationIsTheMachines` ∨ the per-step disjunction of §2.3 **over the over-approximating clauses only**, clause (d) having been refused outright at row 3b). Row 1 spells the first conjunct `!seenWhole` and this row spells it `seenWhole`; they are the same field, and no row in this section names a `PC` |

**Why rows 2 and 3 are two rows.** `bounds.alphabet` **is** `machineAlphabet`, which contains every `after(n)` label by design (`explore.ts`:277), so the draft's single `alphabet.length > 0` row would print *"this machine names triggers"* about a machine whose only labelled transitions are dwells, and then send the author to `FairnessAssumption` for a hazard §2.4(c) says is not a fairness question at all. Worse downstream: §3.5b's carrier *"addresses states and triggers, never transitions"* and its census counts `fairTriggers`, so a dwell label recorded as a fair trigger would inflate Checkpoint B's `domainSize` — the one number the whole carrier is retired on. The split is by subtraction, and §3.R takes the identical split.

**MUST NEVER print, and why.**

- **A `pass` on a triggered machine.** A10 reads `walkIsExact`, whose clause (c) is `alphabet.length === 0`, for exactly the reason the rider's `guaranteed` does: on a triggered machine the real environment can stall the run wherever it stops offering, and `F p` can then fail on a run this walk never considered maximal. Making the claim in one lane and refusing it in the other would be the plan contradicting itself. **The refutation direction needs no restriction of the ENVIRONMENT, and that asymmetry is sound — but the draft over-generalised it, and this is the correction:** any prefix of a `p`-free run is `p`-free, so an environment that *offers less* either admits the same refuting run or stalls earlier on a `p`-free maximal run of its own. Refutation transfers across **withheld triggers**; the universal claim does not. **It does not transfer across a preempted dwell**, and that is a different mechanism entirely: under a dwell the interpreter does not stall, it takes a **different edge**, and that edge may satisfy the property. Worked, factory-built (correction 22): `{trigger:'after(5)'} idle → done` declared before `{trigger:'after(60)'} idle → stuck`, `stuck` terminal, graph acyclic, walk exhaustive, `boundHit 'none'` — **`seenWhole` holds and only `relationIsTheMachines` fails**, and `existence (state done) globally` finds the walk-only maximal run `idle → stuck` and prints `fail — refuted — finite maximal run of 1 step(s)` at **exit 1**, on a design where `runStateMachine` fires `enabled[0]` at every advance (`execute.ts`:1305-1308) and `matches` tests the dwell only on the `timeout` branch (`config.ts`:601-604), so `stuck` is entered on **no run**. The existence of a `p`-free maximal run is monotone-**increasing** in the edge relation. Hence row 3, hence **W4**, and hence the same clause on 5b's lasso.

- **A `fail` whose witness run crossed a dwell transition** — W4, and row 3 is what prints instead. The `fail` row is a positive claim over the retained relation, not a bare absence, and the draft's MUST-NEVER list gated it on exhaustiveness alone.
- **A `fail` on a non-exhaustive walk.** A refutation of `F p` asserts that the witness run *has no successors*, which is an absence claim wearing a witness's clothes: on a truncated walk a configuration whose successors were dropped at a bound is indistinguishable from a terminal one. **Both directions of a maximal-run verdict read `seenWhole`** — which is why W4's `kind` is `maximality` and why it reads the whole gate rather than the relation half every existential witness reads (§2.3).
- **A liveness verdict on a cyclic graph without a declared assumption** — that is 5b, and the refusal at :1122-1146 exists to prevent exactly this.
- **A verdict that does not name its run class.** After this commit the engine admits two, and a `refuted` line that says only "run" leaves the reader to guess whether the witness is finite or a lasso.
- **"every run of this machine terminates"** beside a deadlock row without the clause tying them. Measured, on both acyclic machines in this tree the terminal configuration is **already** reported as *"no way out … not marked final"*. Both are true; printed together without a sentence tying them they read as the tool contradicting itself. **The clause is conditional on there being such a row** — a machine ending at a properly marked final state has none, and pointing at absent evidence is its own defect.
- **"deadlock-free"**, ever.

**Exit-code contract.** `behaviour`. `pass` ⇒ 0; `fail` ⇒ 1; both inconclusive rows ⇒ 2, and neither is lowerable by any flag. *[Superseded by §8.18 (`sm-live`, 2026-12-10): the two edits this paragraph predicted were never shipped in that form. The **0** row gains the liveness discharge shape — a maximal-run claim by a lasso search over the interpreter’s product relation, every state the chase budget cut carrying a monitor state no continuation can violate — and the **2** row’s clause *“a liveness pattern no bad-prefix search decides”* is replaced by the refusal classes (an unfinished walk, an unsaturated cut, an owed `before`/`between` run, a row the cut would make vacuous), not by “cyclic or not seen whole”. Both edits are asserted in `cli-reference.test.ts`’s `BEHAVIOUR_EXIT_CODES` block, and `verification/behaviour-unsupported-construct`’s "not lowerable by `--allow-inconclusive`" promise survives both.]*

**Tests.** An acyclic mission machine ⇒ `pass` with the acyclic sentence **and** the deadlock row asserted in the same output; a variant ending at a marked final state ⇒ `pass` **without** the deadlock clause; a dead-ending variant ⇒ `fail` with the maximal-run witness; the same machine with a trigger ⇒ the environment refusal (row 2); every cyclic machine in the corpus ⇒ today's refusal text asserted **byte-identically** (row 1); `--max-configs 2` on the acyclic fixture ⇒ today's sentence, never a pass and never a fail.

**And one already-passing test flips on landing, which the draft did not name.** In `test/unit/semantics.mc.patterns.test.ts`, the `it(…)` that loops `PATTERNS.filter(p => p.kind === 'liveness')` over `buildChain()` — `A -a→ B -b→ C -c→ D` plus an orphan `E` — runs on a machine that is **acyclic and exhaustive with `bounds.alphabet = ['a','b','c']`**, which is precisely the one shape §3.5a's *"byte-identical on every cyclic machine in the corpus"* promise does not cover. After the move that row takes **row 2** rather than today's refusal. The block is identified by that loop and by `buildChain`, never by a line: it has moved twice already, and an earlier revision of this table was **off by one against it**, which mattered because the off-by-one re-recorded a `v.code` control and left a `v.detail` assertion in place — a red gate on this commit's own test. Re-measured at `dc6662c`, the assertions inside the loop, **in source order**, and what each does:

| Assertion, in the order it appears in the loop | Today | After commit 16 |
|---|---|---|
| `expect(v.claim, …).toBe('inconclusive')` | passes | **unchanged** — row 2 is still a refusal to decide |
| `expect(v.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE)` | passes | **unchanged** |
| `expect(v.code).not.toBe('verification/unsupported-construct')` | passes | **unchanged — a CONTROL, and it must not be touched**: it is what keeps the catalogue's *"not lowerable by `--allow-inconclusive`"* promise true across the move, and an earlier revision re-recorded this line by miscount |
| `expect(v.detail).toContain('liveness not checked in-process')` | passes | **re-recorded** to `toContain('names triggers')` |
| `expect(v.detail).toContain('fairness')` | passes | **re-recorded** to `toContain('FairnessAssumption')` — `toContain` is case-sensitive and row 2's sentence carries the carrier's name, not the bare word. **This is the SECOND `detail` assertion, not the first**; leaving it in place while re-recording only the one above it is exactly how this commit reddens on its own gate |
| `expect(v.patternClass).toBe('liveness')` | passes | **unchanged** |
| `expect(v.configs).toBe(0)`, `expect(v.exhaustive).toBe(false)` | passes, under the comment *"no walk was paid for"* | **unchanged, deliberately** — `configs` and `exhaustive` are the **product-search** fields (`base` fills `configs` from `found.configs`) and a refused liveness row still runs **no** product search, so `0` / `false` remain true of it. The walk the row now pays for is reported through `machineConfigs` (§3.1's named field), which is the whole reason that field exists. The comment beside them is re-worded to *"a walk was paid for; no product search was"* |

The rule this table is written under: **re-record by the assertion's text, never by its position.** An implementer greps for `'liveness not checked in-process'` and for the `toContain('fairness')` beside it, and changes those two.

The two `detail` re-records are the commit's only assertion movement in that file, and they are named here so the diff reads as a re-record and not a fixup. **The three semantic-profile arrays and the USER-GUIDE prose** listed above move in the same commit, for the seventh field.

**Cost.** ~50 lines of engine. **The documentation is the work:** the refusal sentence is quoted in several places outside the source, and the *Files:* list is built by **grepping for the sentence** rather than from this enumeration — measured at `dc6662c` the sites are `docs/CLI-REFERENCE.md` (generated, twice), `docs/USER-GUIDE.md` (the liveness walkthrough and its surrounding prose), `docs/CONFORMANCE.md`, `docs/DIAGNOSTIC-CODES.md` (generated, in `verification/behaviour-unsupported-construct`'s entry — **not** in `verification/bound-exhausted`'s, which an earlier revision pointed at), and `docs/AGENT-AUTHORING-CAMPAIGN.md` — plus the `--pattern` help row in `sysprose-spec.ts` whose text says the last two "report inconclusive", plus the liveness-pair guard in `cli-reference.test.ts`. Every one becomes conditionally false, and `verification/behaviour-unsupported-construct`'s published entry — explicitly **not** lowerable by `--allow-inconclusive` — changes meaning while that promise must survive the edit.

---

### 3.5b — A declared, checked fairness assumption, and fair-SCC — **HELD**

**Release condition.** 5a has shipped, and a real model carries a cyclic machine with a liveness question **and** an assumption an author can write that carries information. Measured warning about its own value: `bounds.alphabet` is `[]` on **every** machine in the tree (§5(d)), so environment justice has an empty domain exactly where it is most needed, and the only writable assumption is over choice points — which is the case `docs/05` itself flags as possibly carrying none.

**And the exactness gate makes that narrowing structural rather than incidental, which sharpens the hold rather than softening it.** A11 reads `walkIsExact`, whose clause (c) requires an empty alphabet, so **this arm can only ever run on a machine with no named trigger** — and on such a machine `fairTriggers` is empty by construction and the assumption quantifies over choice points alone. The carrier's `strength`/`fair` cells and its splitting reader are unchanged (a future build that gains a carrier for what the environment can supply would release clause (c) and the trigger half with it), but the honest statement of what 5b buys today is *strong fairness over declaration-order choice points*, and `domainSize` — the number Checkpoint B retires the carrier on — is now measurably the count of choice points and nothing else. If that reads 0, the carrier is a permanent compatibility commitment bought for nothing, and §7 decision 6's answer is already *be prepared to retire it*.

**The one new definition, and the naming argued.** `metadata def FairnessAssumption;` as a **fifth** definition in `SYSPROSE_VERIFICATION_LIBRARY` (`verification-vocabulary.ts`:160-166), whose doc string opens *"Four definitions SysML v2 does not express…"* and therefore moves to five — and `test/unit/semantics.keywords.test.ts` asserts that package text round-trips byte-identically, so text and test move together.

A **body carrier, not a tag**, by the file's own stated rule: it has a body (a strength and a set), and a bare `#FairnessAssumption` would be a tag claiming to be an assumption while carrying none — the reasoning already given there for `Evidence`, `PropertyPattern` and `FaultHypothesis`. It belongs in `CONFORMANCE.md` §8.6's **READ** table: the tool never authors it, exactly as it never authors a `FaultHypothesis`.

```
@SysproseVerification::FairnessAssumption {
    attribute strength = "strong";
    attribute fair = "state autonomous; trigger abort";
}
```

**The set-valued cell is ONE cell holding a delimited list, and the repeated-cell spelling the draft used is rejected on measurement.** `attribute fair = "state autonomous"; attribute fair = "trigger abort";` parses — the draft measured that, and stopped there, at the parser. The **tool's own validator refuses it**: `validation/duplicate-name` (`rules.ts`:181, `severity: 'error'` at :183) groups every non-library element by `ownerId` + `declaredName` and files an error on each sibling of a repeated name. Executed against this tree: `npx tsx scripts/sysml-check.ts` on a file carrying exactly that block prints `error validation/duplicate-name  Duplicate name "fair" within FairProbe::Modes::«MetadataUsage».` **twice**, and the file **FAILS** the check, rc=1. So the one new model vocabulary lane G commits to could not have appeared in any model that passes `npm run check`, and §3.5b's "collecting reader" was built to read a shape the tool calls malformed. (`#failureMode` was measured the same way and is clean; the defect is specific to the repeated-cell spelling.)

Of the three re-spellings available — one delimited cell, indexed cells (`fair1`, `fair2`), or a nested usage per constraint — this plan takes **the delimited cell**, for three stated reasons: sibling names stay unique so `validation/duplicate-name` is satisfied by construction; `propertiesOf`'s reader is `cells.set(name, value)`, i.e. last-wins, so one name per cell means nothing can be silently dropped (§6.2 trap 28 stops being reachable rather than being worked around); and the tool already owns a delimiter discipline in `--pattern`, so `;` inside a constraint is **refused** the way `--pattern` refuses an embedded delimiter, with `carrier-unreadable` provenance and the offending text quoted. The trade is written down: `;` becomes reserved inside a fairness constraint, and that is a compatibility statement in `docs/CONFORMANCE.md` §8.6 beside the definition.

**The measurement, and the layer it was taken at.** Parses with zero diagnostics **and passes `npm run check` with 0 errors** (the second half is the one the draft omitted, and it is what commit 17's test list now asserts); round-trips **idempotently from the second save**, with the delimiter and the internal spacing byte-identical.

**Rejected names, with reasons.** Anything containing **`realizable`** — a bare-word ban with no allowance, which is why `docs/05` needed a whole-file exemption merely to quote a theorem title. **`FairScheduling` / `Scheduler`** — there is no scheduler; the interpreter concatenates regions. **`LivenessAssumption`** — it constrains runs, not properties.

**Two reader rules that are load-bearing.** (1) **Split, do not collect.** The set arrives as one cell whose value is a `;`-delimited list; the reader splits it, trims, and refuses a member containing a second delimiter. The draft's rule — *collect* repeated same-named cells, because `propertiesOf`'s reader is last-wins — is retired with the spelling it was written for: with one name per cell there is nothing for last-wins to drop, which is a better outcome than a reader that works around it. An **empty member**, a **duplicate member** and an **unparseable member** are each `carrier-unreadable` provenance and **no verdict**, never a silently shortened set. (2) Read both cell spellings (`AttributeUsage` and the keyword-less `ReferenceUsage` with `attrs.keywordless === true`, `fault-tree.ts`:375-381) and report a seen-but-unreadable carrier as **provenance**, never as a default.

**The set addresses states and triggers, never transitions** (correction 8).

**Engine.** Tarjan plus the fair-SCC procedure, whose recursion depth is the number of constraints (1–3 here). **Not** nested depth-first search: that is the on-the-fly answer to a product you cannot store, and this walk stores four configurations.

**Verdict vocabulary.**

| Sentence | Condition |
|---|---|
| `holds under fairness {strong: state autonomous} — no fair cycle **and no finite maximal run** avoids \`state done\`; the four safety verdicts on this machine were re-checked under it and none changed` | **A11**, and **both run classes are checked, which is the third review's correction.** `F p` under an assumption is refuted by a fair lasso whose cycle never holds `p` **or** by a finite maximal run on which `p` never holds — those are the two classes §3.5a's own semantic profile commits to (`docs/05`-independent, this plan's own words at §3.5a), and a cyclic graph still admits the second. Concrete counter-example to the draft's row: `idle → busy`, `busy → idle`, `busy → done`, `idle → parked` with `parked` a dead end, completion transitions throughout. Under a strong-fairness assumption naming the choice point `busy` the `idle ⇄ busy` cycle is unfair and every fair lasso reaches `done`, so *"no fair cycle avoids `state done`"* is true and the draft prints it at exit 0 — while `idle → parked` reaches `done` on no continuation and is a finite maximal run this engine's profile admits. The second half is **one reachability query over the same retained relation** (from the opening, restricted to `p`-free configurations, to an `i` with `successors[i].length === 0`), so it costs nothing beyond the Tarjan pass this arm already runs, and it reuses §3.R's sink-scoping rule verbatim: *a sink is a sink in the full graph or it is not a sink.* **The assumption's example loses its `weak: trigger abort` member**, because `walkIsExact`'s clause (c) means this arm only ever runs on machines with an empty alphabet — see the release-condition note below |
| `…; and 1 changed: \`absence (state failsafe)\` is now inconclusive` | as above, with a moved safety verdict named |
| `refuted under fairness {…}: fair ω-run, presented as a lasso — prefix standby → manual, then the 2-step cycle (autonomous → manual) repeated` | **W5.** A fair cycle avoiding the promise, ∧ A11's gate ∧ (**`relationIsTheMachines` ∨ the per-step disjunction of §2.3 over the prefix and the cycle**). **The words "ω-run" and "lasso" are licensed by the second run class of §3.5a's semantic profile**, which this arm is the only user of; the draft printed this row under a profile that admitted finite runs only, so the verdict and the profile contradicted each other two lines apart in one output. **And the draft left it ungated in the other direction as well:** a lasso whose cycle is composed entirely of dwell edges is a run the interpreter never takes, and this row spends **exit 1** on it — the identical defect as §3.5a's `fail`, which is why W4 and W5 are one clause written twice rather than an argument made once |
| `inconclusive: the fair cycle this walk found is composed of \`after(n)\` dwell edges it takes without advancing a clock, so the refutation would rest on a run the interpreter may never take` + §2.4(c) | **¬W5** — a fair cycle was found and some step of its prefix or cycle crossed a transition for which `afterDuration` is defined (tested on the step's transition id, §2.3) |
| `inconclusive: the declared assumption has no fair continuation from configuration #3, so it may also change the safety verdicts and is not applied` | the fair-continuation condition fails |
| `inconclusive: the machine names no trigger and declares no choice point, so the declared assumption has an empty domain and carries no information` | the assumption quantifies over nothing |

**MUST NEVER.** A liveness verdict **without the assumption on the same line** — `CONFORMANCE.md` §8.5 already promises this. The reserved word, for this condition or anything else. **A fairness assumption applied to a safety verdict without re-running the four safety patterns under it and reporting any change** — the theorem that makes fairness irrelevant to safety holds only for assumptions with a fair continuation from every reachable state, and the counter-example in the same source shows a non-conforming assumption changing the verdict on "never a". The check is the same SCC pass, so it is free. `no fair cycle` from a non-exhaustive walk — A11. **A `holds under fairness` that quantified over fair cycles only** — the `idle → parked` machine above; the pass line names **both** run classes or it is a claim about one of the two the profile admits, which is the shape §3.5a's *"a verdict that does not name its run class"* forbids one section earlier. **A `refuted under fairness` whose lasso runs on dwell edges** — W5; the refutation is a positive claim over the retained relation and spends the 1, so it carries the same clause as 5a's `fail`. **A dwell label counted as a `fairTrigger`** — the census field feeds Checkpoint B's `domainSize`, and `machineAlphabet` puts every `after(n)` label in the alphabet, so `fairTriggers` is computed over `alphabet ∖ timedLabels` or the number that retires the carrier is inflated by labels no environment schedules.

**Exit-code contract — the subsection this section did not have, and its first version routed a verdict under a sentence that means something else.** `behaviour`. `holds under fairness {…}` counts as `pass` ⇒ **0**; `refuted under fairness {…}` is a `fail` ⇒ **1**, and the 1 row's *"a witness trace of a run this semantics admits"* is satisfied by the **ω-run** class §3.5a's profile defines — that is the whole reason the profile names two classes. Both inconclusive rows ⇒ **2**, neither lowerable.

**But the 0 row does NOT already cover the fair pass, and the draft said it did.** After commit 16 that row publishes three discharge shapes — *"every ASSERTION … shown to hold **on every reachable configuration, over a graph this walk saw whole**"*, *"every `cover` … witnessed on a run this walk saw"*, and *"or, **on an acyclic graph**, on every maximal run"* — and 5b's pass is none of them: it is run-wise rather than configuration-wise, it is not a cover, and this arm runs **only on cyclic graphs** (§3.5a row 1 refuses whenever `acyclic !== true`) over the ω-run class the profile invents for it. Left as the draft had it, `check-behaviour <cyclic fair model>` exits 0 while its own `--help` and the byte-pinned `docs/CLI-REFERENCE.md`, rendered from this constant by `exitCodesFor`, publish a sentence asserting something the run did not establish — the exact laundering §2.2 forbids and the third instance of the defect §2.1 was rewritten to close.

**So `BEHAVIOUR_EXIT_CODES` moves a third time, in commit 18** — the commit that creates the shape, per §2.1's rule that the edit lands in the commit that changes what the code means. The 0 row gains *"…or, under a declared `FairnessAssumption` named on the verdict line, on every fair run of a graph this walk saw whole"*, asserted in `cli-reference.test.ts`'s `BEHAVIOUR_EXIT_CODES` block at :206-214 in the same commit, exactly as §2.1 requires of the other four edits. **And commit 18's byte-identity assertion is narrowed to what it was actually for:** it asserted the constant did not move between commits 17 and 18, which — with this edit — would be red on landing and would then be "fixed" by deleting the clause. It becomes an assertion over commits **16 and 17** (the constant does not move in the carrier commit), plus, in commit 18, an assertion that **only the 0 row moved and the 1 and 2 rows are byte-identical**. That keeps the trip-wire — nobody re-opens the constant quietly — without pinning the omission.

**Census — the field that decides Checkpoint B, and it did not exist.** `docs/05` candidate 5's kill measurement has two halves, and the draft instrumented only the first: *"If most machines carrying a liveness question turn out acyclic, the fairness machinery has no customer. If most are cyclic **and** the assumption a user would write is always 'everything is strongly fair', the assumption carries no information."* Commit 3's `acyclic` census answers the first. Nothing answered the second — no Census subsection here, no census in commits 17 or 18, no row in §5's table — so after commit 18 shipped a permanent compatibility commitment, Checkpoint B's instruction to *"re-read the fairness census"* would have pointed at nothing, and the retirement decision would have been taken on an argument rather than on a number, which is exactly what §2.5's rule forbids. What ships, inside the behaviour payload, per run: `{strength, fairStates, fairTriggers, domainSize, continuable, safetyVerdictsMoved}`. `domainSize` is the number of choice points and triggers the declared set actually quantifies over on this machine — **`0` is the measurement that retires the carrier**, and it is a recorded number rather than a judgement. `safetyVerdictsMoved` is free: the four-pattern re-check runs anyway. §5's table gains a row for commit 18 naming these fields, and Checkpoint B cites `domainSize` by name.

**Tests.** An acyclic / cyclic-fair / cyclic-unfair-lasso **trio**, the third asserting the ω-run wording and the run class named; **a fourth member, `idle → busy`, `busy → idle`, `busy → done`, `idle → parked` with `parked` a dead end**, under a strong-fairness assumption on the choice point `busy` — every fair lasso reaches `done` and `idle → parked` does not, so the test asserts the verdict is a **refutation over the finite-maximal-run class** and names `holds under fairness {…} — no fair cycle avoids \`state done\`` at exit 0 as the wrong answer (R3-12); a **non-conforming** assumption ⇒ the no-fair-continuation row **and** an assertion that no liveness verdict was printed; a fixture where a safety verdict moves ⇒ the change named. Carrier: package text byte-identical; **`npm run check` on the fixture asserts 0 errors** — the assertion whose absence let the repeated-cell spelling through — and a second fixture carrying the **repeated same-named cells is asserted to FAIL with `validation/duplicate-name`**, so the rejected spelling has a name in the suite; the delimited list splits into both members; an embedded second delimiter ⇒ `carrier-unreadable` and no verdict; an unknown field ⇒ `carrier-unreadable` and no verdict; missing `import SysproseVerification::*;` ⇒ `verification/keyword-names-nothing` (measured — so every shipped example carries the import or it documents a broken model). The census fields asserted on all three trio members, `domainSize: 0` asserted on a machine with no choice point and no trigger.

**Cost.** The largest behaviour-lane item: a carrier (a compatibility commitment), a splitting reader, the fair-SCC procedure, the fair-continuation precondition, the safety re-check and the census. Two codes: `verification/fairness-not-continuable` (info), `verification/safety-verdict-moved` (warning) — and the warning is raised from `patterns.ts`, not `explore.ts`, so it has no existing set to join: commit 18 adds `PATTERN_WARNING_CODES` in `patterns.ts` and feeds `VERIFICATION_WARNING_CODES` (`api/verification.ts`:1061) from both it and `BEHAVIOUR_WARNING_CODES`, or `diagnostic-codes.test.ts`:86-89's set equality goes red on landing.

---

### 3.6 — Stutter-simulation between an abstract machine and its refinement — **HELD**

**Release condition.** A census reports ≥1 pair of state machines related by `Refine` or `Subclassification` on a real model. Measured today: **0 across every `.sysml` file in the tree** (correction 10).

**What it would decide.** Does the detailed machine do only what the abstract one allows? Simulation, not bisimulation and not trace inclusion.

**Command.** `refine <file> [--element REF] --via specialize` — the **same** `--via` value 4b adds, dispatching on the metaclass of the two ends. One flag value, two features.

**No new vocabulary, and that is the finding.** Both carriers already exist and both were measured; what is missing is a **reader**, because `derivationsOf` iterates contracts. Ship the reader off `model.relationshipsTo`, exactly as `contracts.ts`:1074 does for requirements, and make the report **state which orientation was read**.

**Labelling is this tool's own choice and must say so.** The rule: the `state X` atoms whose names **both** machines declare. On the measured probe pair that is `{idle, active}` with `warmup` unlabelled — so **the stutter rule for an unlabelled intermediate state decides the verdict on the very example that motivates the feature**, and it is written down before the first fixture is recorded. The book's remark that would license comparing over common atomic propositions is `docs/05` §5 item 2, flagged unverified by its own author; it is **not cited**.

**MAY print.** `Detailed is simulated by Abstract — simulation relation of 7 pairs, over graphs of 3 and 2 configurations, both exhaustive; labels {idle, active}; \`warmup\` carries no common label and was read as a stutter step` · `no simulation relation exists over the common labels {idle, active}: the pair (Detailed::warmup, Abstract::idle) fails — \`warmup → active\` has no matching step` · **and four refusal sentences, one per clause of the gate, because a verdict refused on three of them had no sentence to print at all** — the draft's MAY-print list offered only the first, while §5(b) and commit 20 both said the refusal covers *"any of its four clauses"*:

- `inconclusive: \`Abstract\` was not walked to exhaustion` — clause (a), `!seenWhole`, on either machine, and the machine is named.
- `inconclusive: \`Detailed\` carries \`after(n)\` dwell transitions this walk takes without advancing a clock, so a step it matched may be one the interpreter never takes` + §2.4(c) — `failedClause === 'time'` on either machine.
- `inconclusive: \`Detailed\` names triggers this walk offers wherever it can decide that the interpreter takes its next event, so a step it matched may be one the environment never supplies` + §2.4(a) — `failedClause === 'environment'` on either machine.
- `inconclusive: a transition of \`Detailed\` is guarded by an attribute with no declared value, so this walk never offered an edge the model states and the pair that would have broken the relation may be one it could not see` + the store sentence — `failedClause === 'store'` on either machine.

Each names **which** machine failed and **which** clause, exactly as §3.2a, §3.2b, §3.R, §3.5a and §3.8 do; one `Exactness` is computed per walk and the sentence is a `failedClause` switch over the pair.

**MUST NEVER.** **"equivalent"** — simulation is a pre-order. **"`Detailed` does not implement `Abstract`"** from a failed search — the method is sound but **incomplete** for trace inclusion, so the only honest sentence names the pair that broke it. **Any verdict when either walk fails `walkIsExact`, on any of its four clauses** (A12) — and the sentence printed is the clause-named one above, naming which of the two machines failed. An earlier revision spelled this MUST-NEVER as *"either walk fails the first three publishability conditions"*, which is strictly weaker than the register in the direction that matters: that conjunction is `seenWhole` and nothing else, and it contains **none** of the time, environment or guard clauses, so a probe pair that fails clause (b), (c) or (d) would have published a simulation verdict over a relation that is not either machine's — while §5(b) and commit 20 both already said *"any of its four clauses"*. **The numbered-condition vocabulary is retired for exactly this reason** (§2.3): a MUST-NEVER that names conditions by number is a MUST-NEVER that goes stale the moment the gate gains a clause, and this section was the last one still carrying it. Two sections stating different gates for one claim is this plan's own trap 62, committed in the last section still carrying the draft's conjunction. A verdict without saying **which reading of the child machine** was used: measured, the walk is containment-only (`regionTransitions` is `model.descendants`; `directStates` is `model.children`), so a specialized machine inherits **nothing** behavioural today, while `effectiveFeatures(Detailed)` returns 3 states (masked correctly) but **five** TransitionUsages, because name-masking is vacuous for anonymous features and every transition in this corpus is anonymous. A check using `effectiveFeatures` would compare a machine nobody wrote and that `reach` never walked.

**Exit-code contract — and this is the one held feature whose verdict has no bucket today.** `refine`. A refinement found ⇒ `refined` ⇒ **0**. `inconclusive: \`Abstract\` was not walked to exhaustion` ⇒ `inconclusive` ⇒ **2**, correctly. But *"no simulation relation exists over the common labels {idle, active}: the pair (Detailed::warmup, Abstract::idle) fails"* on the measured probe pair is a **DECIDED negative**, and `refinementExitCode` (`api/verification.ts`:2273-2288) has nowhere to put it: it buckets runs into refined/notRefined/vacuous/inconclusive and returns **2** when `refined + notRefined === 0` (:2280), while `REFINE_EXIT_CODES` (`sysprose-spec.ts`:154) publishes 2 as *"a model that states no decomposition or derivation chain the `--via` family can read, or ANY undecided group"*. So the run would print a decided answer under a sentence saying nothing was read and nothing was decided.

**The decision, and the alternative that was rejected.** This plan takes **option (a)**: the result counts as `inconclusive` for the arithmetic and `REFINE_EXIT_CODES`' **2** row gains one clause in commit 20 — *"…or a simulation search that decided no relation exists over the common labels, which names the pair that broke it and refutes no obligation"* — exactly the shape §2.1 writes for `cover`'s `not covered`, and `verification/no-simulation-relation` stays **info**. Option (b) — count it in `notRefined` for exit **1** — is rejected because it contradicts this section's own MUST-NEVER (*never say `Detailed` does not implement `Abstract` from a failed search*, the method being sound but incomplete for trace inclusion) and because `verification.ts`:2290-2298 documents 1 as *"one ERROR per decomposition that does not refine"* with REFINE_EXIT_CODES' 1 reading *"at least one obligation refuted, with a counterexample this tool re-read and confirmed"*. There is no obligation here and nothing was re-read. Taking (b) would require rewriting the MUST-NEVER and re-grading the code to error, and this plan does neither.

**Tests, if built.** The probe pair with the measured orientation and the **unlabelled-intermediate rule asserted byte-identically** — it decides the verdict on the very example that motivates the feature, so it is the fixture, not a footnote · the pair `(Detailed::warmup, Abstract::idle)` named in the failure sentence · exit **2** with the new REFINE_EXIT_CODES clause asserted in `cli-reference.test.ts`'s refine block, and `verification/no-simulation-relation` emitted at **info** · a verdict refused when **either** walk fails `walkIsExact` — asserted once per clause, with the latch machine as the child (environment), the trapguard machine as the child (store) and a factory-built dwell machine as the child (time) — A12: extra edges in the child make the search fail more easily, so this is an increasing claim on the child's side and a decreasing one on the parent's, and the gate is required on **both** rather than reasoned about per side · the verdict line naming **which reading of the child machine** was used (walked, not `effectiveFeatures`) · the words *"equivalent"* and *"does not implement"* absent from every string this feature can print · `refine --via refine` on a requirement chain **unchanged**, and no `obligationDigest` moved.

**Cost.** A genuinely new algorithm plus one new relationship reading — the highest-value item here that needs real machinery rather than a re-use, and the one with the clearest measured absence of a customer. New code: `verification/no-simulation-relation` (info) — info, so it joins neither `VERIFICATION_ERROR_CODES` nor `VERIFICATION_WARNING_CODES`, and `diagnostic-codes.test.ts`'s third assertion (*every remaining `verification/*` entry is info*) covers it with no constant to edit.

---

### 3.8 — Behavioural fault tree by failure-mode injection — **HELD**

**Release condition.** The behavioural-lane census (commit 21) reports a real model whose hazard is a **mode** rather than a broken contract — i.e. a machine carrying an `#exceptional` state that a contract-level fault tree cannot reach.

**What it would decide.** Which combinations of component failure modes drive this **machine** into the hazard state. A cut set is an `EF` query — candidate 1's engine — run once per fault configuration.

**Command.** `npm run sysprose -- fault-tree <file> --element <StateDefinition|StateUsage> [--max-order N]`. **`fault-tree` stops refusing a machine**, which is also what finally deletes the dead pointer rather than building a flag to satisfy it: commit 5 makes the message name a command that exists, commit 21 replaces the refusal with a measured "no subject here" answer, and this commit gives the input a lane.

**One new name, two reuses.** `metadata def <failureMode> FailureMode;` in the same package, applied as a **keyword on a Boolean attribute of the machine**:

```
#failureMode attribute navFail : Boolean = false;
```

A **tag**, not a body carrier, because the model can already declare the thing — the failure mode **is** the store Boolean the guards read, and a body carrier would invent a second name and then join the two by string. This is the specification's own tag case: *"a metadata definition with no nested features simply acts as a user-defined syntactic tag"*, and it says one thing by being present: **this Boolean is a fault variable the analysis may set, not a design parameter.** Measured: parses, stores `attrs.metadata = ["failureMode"]` beside `attrs.value = false`, round-trips idempotently, coexists with `#exceptional` and a `FaultHypothesis` carrier, and is inventoried by `contracts --keywords` as *sysprose vocabulary* once the package is imported. **Reuse `#exceptional`** for the top-level event and **`FaultHypothesis { maxOrder }`** for the order bound, read off the machine. So candidate 8 ships **one** new name, halving the compatibility commitment.

**Rejected:** `Fault` / `Failure` alone (collides with `FaultHypothesis` and with `#exceptional`'s outcome sense) · `FailureModeVariable` (jargon) · `@FailureMode { name = …; effect = …; }` (re-invents addressing for a declared attribute).

**Engine.** In-process TypeScript downstream of `cover`, over a **seeded store, not a new engine**: guards read the same store `seedStore` fills from the model's literal values. Measured, with `transition first nominal if navFail then hazard`, seeding false leaves `hazard` unreachable and 3 transitions dead; seeding true makes 3 of 3 states reachable.

**The enumeration discipline is `judgeTarget`'s, parameterised rather than transcribed** (`fault-tree.ts`:624-827): order-0 baseline first (an already-open hazard ⇒ `top-event-open`, the empty set is the cut set, no enumeration); then the order loop over lexicographic `combinations` (model order, for byte-identical JSON), **skipping supersets of found cut sets**; `undecidedSets` tracked separately so a cut set with an undecided proper subset publishes `minimal: false` and *"MINIMALITY NOT ESTABLISHED"*; `singlePointOfFailure` three-valued, **null** the moment one order-1 check is undecided; `maxOrder` clamped and reported back. Every group gains `lane: 'contract' | 'behavioural'` and every verdict line says which.

**MAY print.** `3 failure mode(s); minimal cut sets up to order 2: {navFail}, {radioFail, gpsFail}; 7 cover queries, all decided` · `no cut set up to order 2 — higher orders not explored` (**A13**) · `inconclusive: a bound stopped the walk under fault set {navFail} — no absence is claimed for it` · `inconclusive: this machine's edges include \`after(n)\` labels offered as named events, so a cut set found here may rest on a dwell the interpreter never grants — no cut set is published and no absence is claimed` (**`walkIsExact` fails on clause (b)**) + §2.4(c) · the same row for the other two clauses, with the injected machine's failed clause named — `…names triggers this walk offers wherever it can decide that the interpreter takes its next event…` + §2.4(a), and `…is guarded by an attribute with no declared value, so an edge the model states was never offered and \`no cut set\` would be an absence over a graph this walk did not have…` + the store sentence, the last being the one that matters most here because **the injection substrate IS the store** · `top event already open with every failure mode cleared` · and, on **every** verdict: `cut sets are computed under a PERMANENCE assumption: each flag is set at the opening configuration and never cleared` · `no temporal ordering between failures is captured` · `the absence rows above are about the INJECTED machine; \`reach\`'s unreachable and dead rows on this file are about the nominal one`.

**Why the gate holds the whole report and not one sentence (A13's mixed polarity).** `no cut set` is monotone-**decreasing** in edges — extra edges make the hazard easier to reach, so they can only *add* cut sets — and would survive the two over-approximating mechanisms on its own. Every **published** cut set is the opposite: `{navFail}` is an existential reachability claim over the injected machine, and a hazard reachable only through a preempted timing edge, or only through a trigger the walk supplied, yields a cut set no run of the interpreter realises. **And the store cuts the other way and catches the half that would otherwise have been safe:** an edge the model states and the walk never offered makes the hazard *harder* to reach, so it manufactures `no cut set` — the decreasing half — directly, on a machine whose guards read exactly the store this feature injects into. So all four clauses hold the report, both halves together, and they are not split — for the same reason §3.2b does not split its arm: a reader cannot be asked to know which half of a report a qualification applies to.

**MUST NEVER.** `no cut set` with any order-≤N query undecided (A13). "No single point of failure" when any order-1 query was undecided — `singlePointOfFailure` stays `null`. Either of the two stated limits omitted. **A permanence claim it did not check:** guards read the same store `assign` effects write, so an effect can clear a `#failureMode` flag mid-run. The plan **refuses** such a model, naming the effect, rather than printing "permanence assumed and not checked" — the second is a claim nobody can act on. A behavioural cut set mixed into a contract-level group. An empty cut-set list over a machine the command did not walk — the refusal's own docstring: *"'0 cut sets' reads as 'no combination of failures breaks this', which about a behaviour this command never looked at is the loudest false statement it could make."*

**Exit-code contract.** `fault-tree`, and **this commit does not touch `FAULT_TREE_EXIT_CODES` at all** — the 2 row's state-machine clause was *replaced* in commit 21, in the commit that changed the behaviour it publishes (§2.1). A single point of failure ⇒ 1; undecided ⇒ 2; the no-`--free` and no-`--allow-inconclusive` rules apply to both lanes.

**Tests.** A three-mode machine with an `#exceptional` hazard ⇒ `{navFail}` and `{radioFail, gpsFail}`, exit 1, 7 queries. A redundant variant ⇒ order-2 only, exit 0. An `assign navFail = false` variant ⇒ **refused by name**. A `--max-configs 2` variant ⇒ inconclusive with the absence suppressed. **A timed variant** whose hazard is reachable only across a preempted dwell ⇒ **the clause-(b) row** — the one §3.8's MAY-print list spells *"`walkIsExact` fails on clause (b)"* — with **no cut set published and no `no cut set` printed either**, and `minimal cut sets up to order 2: {navFail}` named as the wrong answer. **That variant is built through the API and injected in-process, not added to the example this commit ships**: `accept after(n)` does not parse (correction 22), so a timed `.sysml` fixture would fail the corpus gate with parse errors and then assert a failed time clause over a walk that never ran. **A second timed variant carries its dwells as numeric `attrs.after` with no trigger** (§2.3's fourth reading) and asserts the same row, because that is the shape an alphabet-scoped clause (b) reads clean. Both limit sentences on every verdict. The two-world sentence wherever a `reach` row is printed beside it. Round-trip and import tests as above.

**Cost.** One new module (`injection.ts`), `judgeTarget` parameterised over a query function rather than transcribed, one `lane` field on every group, one example model carrying `#failureMode`, one code — `verification/failure-mode-cleared` (info), so it joins neither `VERIFICATION_ERROR_CODES` nor `VERIFICATION_WARNING_CODES` — and one prose figure in `CONFORMANCE.md`:29 (**6 shipped example models** → 7; `docs-counts`' `exampleCount` is derived and moves by itself, §4 commit 23). No exit-code contract moves here: commit 21 already replaced the `FAULT_TREE_EXIT_CODES` 2-row clause, and a test asserts the constant is byte-identical across commits 21 and 23. The compute is `cover` run once per fault configuration, bounded by `maxOrder`, and the report is the one place in this plan where the gate holds a whole report rather than a sentence.

**Census.** `fault-tree --json` records, per behavioural group: `{failureModeFlags, exceptionalStates, ordersExplored, queriesDecided, queriesUndecided, cutSetsByOrder, singlePointOfFailure, refusedByGate}` — the last carrying the injected walk's `failedClause`, or `null`. **The kill measurement is commit 21's census read a second time, after the vocabulary exists:** if `machinesWithFailureModeFlags` stays 0 on recorded runs, the `#failureMode` tag is a permanent compatibility commitment nobody applied and the lane retires with it. **The second, sharper measurement is `refusedByGate`, and §5(d) is its baseline:** the injection substrate *is* the store, so clause (d) is the clause most likely to fire here — on a model whose guards read any unbound attribute that is not one of the flags — and the only machine in the corpus that fires it today is the `guard-undetermined` fixture. If `queriesUndecided` is non-zero on most recorded runs, `singlePointOfFailure` is `null` on most of them and the report answers nothing an engineer can act on. **The measured baseline, from §5(d): of the eleven machines in the tree exactly one is refused by the gate (`GuardProbe::Ctrl`, clause (d)) and **none** carries a `#failureMode` flag or an `#exceptional` state**, so nothing in this repository exercises the second number and the fixtures are the whole of the evidence for it.

---

## 4. Commit plan

**Per-commit convention, unchanged from `docs/04` §4:** implement → adversarial review → fix → full gate.

```
npm run codes && npm run commands && npm run typecheck && npm run lint && npm test && npm run build
```
plus `npm run test:e2e` on any commit touching `src/ui/**`, `src/diagram/**` or `vite.config.ts` — **commits 12 and 24**. The draft's parenthetical said *"commit 12 only"*, and commit 24's own *Files:* list is `src/ui/panels/Properties.tsx` and `diagram/contracts-table.ts`: both paths exist, both are inside the rule's own scope, and taken literally the closing commit shipped two UI changes with the e2e suite never run — with the parenthetical as the reason an implementer would skip it. `npm run campaign` is inside `npm test`.

**Standing rules.**

- Anything §3 calls an in-process API is re-exported from `src/api/index.ts` **in the commit that adds it** — **and the same rule runs in the removal direction**, which is what the draft's version did not say and what commit 21 needed: a commit that **deletes** an exported symbol names every barrel that re-exports it, every test that imports it **and every test or document that asserts a sentence it composed**, in its own *Files:* list. `behaviourLaneRefusal` is the measured case (commit 21), and it has one site of each kind.
- Every commit adding a code runs `npm run codes` — the `**N catalogue codes**` figure is generated, so it can never be the thing that fails.
- **No absolute catalogue count appears anywhere in this plan.** Every guard line states a **delta** (`+1`, `+2`) and nothing else. The draft stated absolutes — commit 6's *"99 → 101"*, commit 8's *"101 → 102"* — which are only correct under one lane ordering: commit 8's own dependency line is 3, 4, so a build that runs lane C before lane B makes the real move `99 → 100`, and an implementer following the written number lands a `DIAGNOSTIC-CODES.md` regen that disagrees with `docs-counts.test.ts`. The re-order licence below and an absolute count cannot both be right.
- A new flag is **never** a new subcommand: `COMMANDS.length` stays 22 through the whole plan, and `RULES.length` stays 25.
- **A commit that deletes or replaces a printed sentence names every campaign case that asserts that sentence THROUGH THE CLI, not only the ones that import the function which composed it.** A symbol grep finds the second kind and misses the first; commit 21 is the measured case (`cli.sysprose.test.ts`'s `fault-tree refuses a state machine…` block asserts two substrings of a refusal it never imports), and a hand-pasted transcript in `docs/USER-GUIDE.md` is the same class of site with no test at all behind it. The check is a **string** grep for the sentence across `test/` and `docs/`, run in the commit that changes it.
- **Every commit that budgets time, or that adds a case to `test/campaign/cli.sysprose.test.ts`, assumes the restructured campaign file, which is what the tree already has** (§0.1, `189fc6d`). The gate is **548.74 s** measured at `dc6662c`, not the 790 s an earlier revision budgeted against, and that file is still the longest pole. **A new case picks its invoker, and the choice is part of the *Tests:* line**: `run(…)` in-process for anything asserting the TEXT a command prints, `spawnCli(…)` for anything only a process can be wrong about — exit status, `-` on stdin, an oversized payload, an unknown flag, an unreadable file, `--help` — **and for every solver-bearing subcommand**, because z3's WASM module carries process-global state and driving it many times in one worker aborts the module. The failure mode of choosing wrong in that last case is a **green** run, not a red one, which is why it is written down. A position in the file is anchored by `it(...)` title, never by line number.
- **A commit's *Files:* list never names a line.** It names a file, a symbol inside it, and — where a sentence moves — the sentence. §0.0 is the contract; §4 is where it is easiest to break.

**Lane A is the spine and is mandatory. Lane B is a SECOND spine, and the draft's "B…I are independent of one another" was wrong on its own dependency lines.** Measured against §4's own text: commit 9 (lane C) *Depends on:* 6, 8; commit 16 (lane G) *Depends on:* 3, 6; commit 19 (lane H) *Depends on:* 13; commit 23 (lane I) *Depends on:* 22, 6. Commit 6 is lane B and commit 13 is lane E. Drop lane B and commit 9's `recovery` arm has no `cover` dispatch to sit beside, commit 16 has no first `BEHAVIOUR_EXIT_CODES` edit to be *"the second pair of edits"* to, and commit 23's engine — *"`patterns.ts` (the `cover` query over a seeded store)"* — has no query function at all. So the rule is stated as it actually is:

> **A is the spine. B is a second spine: C, G and I depend on it. H depends on E. Given A and B, lanes C, D, E, F and G may be re-ordered or dropped whole; H and I may not be dropped independently of the lanes they name.**

Each lane's row says what it retires, and the two columns after it say what it needs and what needs it.

| Lane | Retires | Commits | Needs | Needed by |
|---|---|---|---|---|
| A — spine | "an absence claim escapes its condition"; **"a shipped absence claim sits in no register at all"** (A0); "an increasing claim borrows a decreasing one's conditions"; "the relation the walk retained is not the machine's and nothing says so"; "a census reads `acyclic: true` off a walk that never happened, **or off a relation missing an edge the model states**"; "a new carrier breaks a user's file"; "a reserved sentence cannot be reserved"; "a message names a command that does not exist" | 0–5 | — | everything |
| B — guarantee class | "a correct design exits 1"; "`fail` is read as *every run*"; "exit 0 stops entailing what its own `--help` says" | 6–7 | A | C, G, I |
| C — recovery | "a trap is invented from a spanning tree"; "an escape is invented from a dwell, a trigger nobody sends, or an unset guard"; "an unrecoverable mode is never reported"; "an atom the engine cannot observe earns a refutation"; "a `node` atom is read as a `state` atom" | 8–9 | A, B | — |
| D — proof footprint | "evidence says *current* over a voided proof" | 10–11 | A | — |
| E — inheritance | "a verdict named after the child reports a subset of the child" | 12–13 | A | H |
| F — signature | "a check that fires on 100 % of ports ships as a finding" | 14–15 | A | — |
| G — liveness | "a fairness assumption silently moves a safety verdict"; "a fair pass discharges under a sentence about configurations" | 16–18 | A, B | — |
| H — simulation | "a feature ships for a modelling style nobody practises" | 19–20 | A, **E (commit 13)** — see the gate note below | — |
| I — behavioural FTA | "a second vocabulary is committed to before there is a subject for it" | 21–23 | A, B | — |
| — | closing | 24 | all | — |

**Lane H's gate is a conjunction, and the draft presented it as a single census that its own text predicts will not open.** §3.6's command is `refine <file> [--element REF] --via specialize` — *"the **same** `--via` value 4b adds. One flag value, two features."* That value is created only by commit 13, and commit 13 is **HELD**, gated on 12's census by Subclassification — while commit 12's own *Gate proves:* line says that census *"reads 0 on all six examples and every corpus file."* A gate that reads 0 means 13 is not built, means the `--via specialize` value does not exist, means commit 20 has no flag to dispatch on and commit 20's stated `REFINE_EXIT_CODES` guard move is unreachable. So:

> **Lane H opens only if BOTH: commit 12's census reads `contractsWithInheritedClauses ≥ 1` by Subclassification (so commit 13 ships and the `--via specialize` value exists), AND commit 19's machine-pair census reads ≥ 1 (so there is a pair to compare).** Measured today both read **0**, so lane H is held behind two gates and not one, and it is **not** an independently droppable lane. The alternative — give §3.6 its own `--via` value so it stops inheriting lane E's gate — is available and costs one more `VIA_VALUES` member plus a second family pin; it is **not** taken here, because two values for one dispatch would then have to explain why the tool has two names for "read a specialization", and because the honest reading of both zeros is that neither feature has a customer.

---

### Lane A — the spine

**Commit 0 — `docs: land the model-checking implementation plan`** *(doc-only)*
*Status (measured at `510793c`, 2026-09-16):* `96d68be`.
*Files:* ADD `docs/06-model-checking-implementation-plan.md`. CHANGE `README.md` — add its row to the Reference-docs index (`readme.test.ts > links every document in docs/` walks the directory and fails on any unlinked file). CHANGE `test/unit/claims.test.ts` `SKIP_FILES` beside `docs/04` and `docs/05`, for the same stated reason: **the MUST-NEVER lists are the list of sentences the guard exists to catch**, and they quote `deadlock-free` and the reserved word verbatim in order to ban them. CHANGE `docs/04`:§3.8 — one sentence: `checkProperty` is `patterns.ts`, not `mc/check.ts`, which does not exist. CHANGE the ledger.
*Tests:* none. The gate is the point.
*Gate proves:* the document does not itself turn the repository red.
*Depends on:* —

**Commit 1 — `refactor(mc): one publishability predicate, and the absence-claim register`**
*Status (measured at `510793c`, 2026-09-16):* `e64f0d1`.
*Files:* ADD `src/semantics/mc/publishable.ts` (§2.3: `Publishability` with `decreasingOk` and **no bare `ok`**; the `Exactness` predicate `walkIsExact` with its two named halves `seenWhole` and `relationIsTheMachines`, **the conjunction field named `walkIsExact` to match every register cell and verdict row that reads it**, its `failedClause` and its sentence; `publishabilityOf`; `ABSENCE_CLAIMS` as data — `{id, claim, feature, polarity, polarityNote, walkRequires, alsoRequires, otherwise, producedBy}` where **`walkRequires` is one of exactly four values** (`'decreasingOk' | 'walkIsExact' | 'relationIsTheMachines' | null`), **`polarity` is one of exactly four** (`'decreasing' | 'increasing' | 'mixed' | 'not-a-walk'`) with `polarityNote` carrying the per-mechanism detail, and `alsoRequires` holds the non-walk conjuncts; and `WITNESS_CLAIMS` in the same shape **plus `kind: 'existential' | 'maximality'` and `ridesOn: ClaimId | null`**, for the six positive witnesses of §2.3 — **register row A0 included**, which is the shipped `verification/deadlock` claim neither register had — **and it registers machinery that already exists**: `c929278` gates that array on the guards alone, so A0's `producedBy` points at the shipped gate and this commit adds no code for it). CHANGE the two duplicated conjunctions to call it — `const publishable` in `reachOne` (`explore.ts`), **four conjuncts at `dc6662c` including `guardsDecided`, not the three it had before `c929278`**, and `const exhaustive` in `checkProperty` (`patterns.ts`), which adds the product-search conjunct — **both read `decreasingOk`**, which is what keeps them byte-identical on every model, timed or not; transcribe `guardsDetermined` as `walk.undeterminedGuards.length === 0` and not as a narrower store test, or this refactor silently regresses a withholding that shipped and its own byte-equality gate cannot see it (none of the six examples carries a guard, §5(d)) — `src/api/index.ts`, `docs/CONFORMANCE.md`. **Two of `Exactness`'s producers do not exist yet** — `timedTransitions` and `timedLabels` arrive in commit 2 — while the other two already do: `bounds.alphabet` has always been there and `walk.undeterminedGuards` shipped at `c929278`. So the predicate ships here as a pure function over an `ExploreResult`-shaped argument and is wired in commit 3; nothing reads it before then, which is what makes commit 1 a refactor with a byte-equality gate.
*Tests:* NEW `test/unit/semantics.mc.publishable.test.ts` — the two existing conjunctions are byte-equal to `decreasingOk` on all six examples, **against the post-`c929278` golden** (§0.1); every `ABSENCE_CLAIMS` and `WITNESS_CLAIMS` row names a producer that exists and a **`walkRequires` that is one of the four admissible values**, with `null` only where the polarity column says *not a walk*; **no `'increasing'` or `'mixed'` absence row reads `decreasingOk` unless its `alsoRequires` names a conjunct covering the mechanism its `polarityNote` identifies** — A0 is the one row that uses that escape and it is asserted to be the only one; **no `alsoRequires` entry on any row names a member of the bound family** (`seenWhole`, `decreasingOk`, `Publishability.searchComplete`) — the assertion that stops a bound condition being re-added one conjunct at a time; **every `WITNESS_CLAIMS` row whose `kind` is `'existential'` reads `relationIsTheMachines` and names no bound**, and **every row whose `kind` is `'maximality'` reads `walkIsExact`** (§2.3 — W3 and W4 are the two, and the draft's unscoped version of this assertion was red against its own register, which is the shape that lands commit 6's bound-frontier test and the reflection test mutually unsatisfiable); **every `ridesOn` resolves to a row that exists and whose own gate is no weaker**; `reachReport` and the behaviour report are deep-equal before and after on all six examples. **Plus a factory-built timed machine in the differential**, because the six examples cannot exercise the difference (measured, §5's census: zero `after(` in any of the six machine files, and correction 22 says no `.sysml` file can ever contain one): on a `{trigger:'after(5)'}` machine `decreasingOk` is asserted **true** and `reachReport`'s `unreachable`/`dead` lists asserted non-empty and unchanged — the assertion that would have gone red under the draft's single `ok`, which flipped `publishable` false and emptied a sound finding out of a shipped command.
*Gate proves:* there is now exactly one definition of "may this absence be stated" and exactly one gate on the increasing side; adding a claim without a condition, wiring an increasing claim to the decreasing conjunction, or wiring a witness to a bound is a red test rather than a review comment.
*Guards moved:* none. Zero goldens.
*Depends on:* 0

**Commit 2 — `feat(mc): exploreMachine retains the successor relation`** — §3.P
*Status (measured at `510793c`, 2026-09-16):* `eb36d71`.
*Files:* CHANGE `explore.ts` per §3.P's table — `exploreMachine`'s `seen` declaration, its opening `queue.push`, the **revisit prune**, the **admission point**, and the walk's result assembly — and `ExploreResult` (+ `successors`, `configStates`, **`configLeaves`**, `openFrontier`, **`timedTransitions`**, `timedLabels` — **six** fields, and `timedTransitions` is the one clause (b) reads: the transition set, **not** the alphabet subset, §2.3); `Frontier` (+ `index`). **NOT `config.ts`, and not `guardHoldsStore` or its callers: clause (d)'s producer already ships.** `ExploreResult.undeterminedGuards` exists at `dc6662c` (`c929278`), is populated by `stepCandidates`, and is what the gate reads; adding a second, narrower field beside it is the duplication the fifth review found, and it would read empty on `not mode` over a fully valued `mode`. ADD the fixture models this plan drives through argv, since this is the first commit that reads them: `test/fixtures/verification/models/latch.sysml`, `trapguard.sysml`, `trapguard-true.sysml`, `trapguard-false.sysml` and `trapguard-typed.sysml` (the `not mode` machine) — measured, **none of them is in the tree today** (`grep -rl 'resetOk' --include=*.sysml` returns nothing), so a commit that drives them without adding them fails on a missing file. CHANGE `src/api/index.ts`, `docs/CONFORMANCE.md` (the relation is retained, is over innermost-level steps only, is interned to integers and is never published as hashes). **NOT `boundsSentence`** — the store clause lands in commit 3 (§3.P), because it moves every qualification string in every lane and cannot land in the one commit whose gate is *"`reach`'s output did not move"*.
*Tests:* NEW `test/unit/semantics.mc.successors.test.ts` — the 5-edge relation, the named spanning-tree negative test, the bound test, **the unsupported-construct fixture asserting `openFrontier === !walk.exhaustive` (the second named negative test; `openFrontier === (boundHit !== 'none')` is the spelling that pins the bug)**, **`timedTransitions` and `timedLabels` both non-empty on the two-dwell fixture — built through `ModelFactory` in this file, never as a corpus `.sysml`, because `accept after(n)` is a parse error (correction 22) — and both empty on every machine in the tree**, **the numeric-`attrs.after` fixture asserting `timedTransitions` non-empty with `timedLabels` EMPTY and `bounds.alphabet === []`** (written with `model.create`, since `ModelFactory.transition` drops the field — `factory.ts` — and this is the fixture the draft's alphabet-scoped clause (b) read clean), **the parse fact itself asserted** (a `.sysml` source carrying `accept after(5)` fails the parse at the `(`; `accept 'after(5)'` yields `attrs.trigger === "'after(5)'"` and `afterDuration → undefined`), **`walk.undeterminedGuards` — the SHIPPED field, characterised rather than built — holding exactly the `if resetOk` transition on `trapguard.sysml`, empty on both literal variants, empty on the ten machines in the tree whose guards all decide (`GuardProbe::Ctrl` is the eleventh, and is asserted NON-EMPTY as the corpus witness clause (d) gained at `c929278`), and NON-EMPTY on `trapguard-typed.sysml` (`attribute mode : Integer = 3;` with `transition degradedA if not mode then nominal`, measured `"guard": "not mode", "unresolved": []`)** — that last row is the one fixture in this plan that separates the shipped predicate from a narrower "no declared value" reading, and without it commit 1's transcription of `guardsDetermined` is untested in the direction it can go wrong; **`bounds.alphabet` non-empty on `latch.sysml` and `[]` on every machine in the tree**; **`walk.census.counts.unaccounted === 0` on all eleven machines and on every fixture this commit adds** — the shipped element-set check, asserted here because §2.3 leans on it and a fixture that quietly refuses would make every other assertion in this file vacuous; the `configStates`-is-the-stack **and `configLeaves`-is-the-leaf** pair on the composite fixture with both asserted to agree with `atomHolds`; and the **differential** on all six examples **plus the factory-built timed machine**. `test/unit/semantics.mc.reach.test.ts` and the campaign's `reach` block **re-run untouched** — including its exact diagnostics array, which is this commit's trip-wire and is named by its `it(...)` title, not by a line.
*Gate proves:* `reach`'s published output is byte-identical, and the retained relation is the one reachability was computed from.
*Guards moved:* **none.** That is the commit's entire claim.
*Depends on:* 1

**Commit 3 — `feat(mc): Tarjan components, acyclicity, and the census`**
*Status (measured at `510793c`, 2026-09-16):* `63d228b`.
*Files:* ADD `src/semantics/mc/scc.ts` — iterative Tarjan over `successors`, plus `bottomComponents`, `acyclic`, `reverseReachable`. CHANGE `explore.ts` (`acyclic` computed **three-valued, `true | false | null`, `null` whenever `walkIsExact` is false** — not merely whenever `openFrontier`, because an undecided guard is a cycle-closing edge the walk never had and the field is what lane G's release gate reads — and recorded in `reach --json`'s census, **not** in the text report; `timedTransitions.size`, `timedLabels.size`, `alphabet.length` and `undeterminedGuards.length` recorded beside it as **the exactness census**; **the `deadlocks` return in `reachOne` STRENGTHENED per register row A0** — it already reads `guardsDecided ? walk.deadlocks : []` (`c929278`), which is walk-wise; A0 adds the leaf-wise conjunct **on top of it**, so the expression becomes *walk-wise ∧ no outgoing transition of the deadlocked leaf is in `walk.undeterminedGuards`*, and the store sentence prints in place of a withheld row. **This is a strengthening of availability, not a relaxation of the shipped gate:** written as a replacement it would regress `c929278`, and the commit message says which of the two it is (§2.3, A0); **and `boundsSentence` gains the store clause, appended AFTER the `alphabet …` clause so the campaign's prefix assertion and its separate `alphabet no named trigger` substring both stay green — a deliberate re-record moving every qualification string in every lane, held out of commit 2 so that commit's differential stays meaningful**), `publishable.ts` (**`walkIsExact` wired to its producers — `walk.timedTransitions`, `bounds.alphabet`, `walk.undeterminedGuards`, with `walk.timedLabels` feeding only the `failedClause` split — plus both registers' `walkRequires`/`alsoRequires` columns, `kind`, `ridesOn`, and the reflection assertions**), `src/api/index.ts`, `docs/CONFORMANCE.md`, **`docs/USER-GUIDE.md` — every hand-pasted transcript that prints `boundsSentence`'s output in full, found by grepping the guide for `exhaustive under {maxConfigs` (measured at `dc6662c`: two, one under the `reach` walkthrough and one under `check-behaviour`) and machine-checked by nothing.** The campaign stops its prefix substring before `alphabet` and checks `alphabet no named trigger` separately, so an appended store clause keeps both green and leaves both transcripts silently stale; they are added to the claims list in the same commit.
*Tests:* NEW `test/unit/semantics.mc.scc.test.ts` — `FlightModes` is **one** SCC of 4 and its own bottom component; `vehicle` one of 3; `views-tour` one of 2; **all three cyclic**; the two `off -> on` fixtures acyclic; the trap probe has a bottom component of 2 with **4** configurations unable to reach `standby` (both numbers, separately asserted); reverse reachability is **reflexive**; a 5 000-configuration chain does not overflow the stack (iterative, asserted). **And the unsupported-construct fixture reads `acyclic: null`, never `true`** — the commit's named negative test, because the early return at `explore.ts` gives an empty relation with no cycle and a naive boolean would publish `acyclic: true` about a graph that was never built, flipping lane G's gate. **The second named negative test for the same field is the two-state trapguard file** — `transition nominal then degraded; transition degraded if resetOk then nominal;`, re-measured at `dc6662c` as `undetermined under {…} — 1 guard(s) the walk could not evaluate`, `boundHit none`, `1 of 2 transition(s) fired, dead withheld` — asserting **`acyclic: null`** with **`acyclic: true` pinned as the wrong answer**, and its `= true` variant asserting `acyclic: false`; without it lane G can be released by a machine that is acyclic only because a guard was unbound. **And A0's assertion, which needs a fixture no earlier revision named.** On the trapguard family the shipped walk-wise gate and A0's leaf-wise conjunct agree — `deadlocks` is already `[]` there at `dc6662c`, measured, with `verification/guard-undetermined` in its place — so asserting A0 on that file proves nothing. The fixture that separates them is **a machine with an undetermined guard in one region and a real, fully-decided sink in another**: today the whole array is emptied and the sink's row is lost; after A0 the sink's row survives and only the undecided leaf is withheld. That machine is ADDed here. The two fixture machines that carry a real deadlock — `on` and `running`, §5(d) — keep their rows byte-identically, because neither carries a guard, and no shipped example carries a deadlock row at all. In `semantics.mc.publishable.test.ts`: every `increasing` absence row reads the exactness gate, every `existential` witness row reads `relationIsTheMachines` and names no bound, and every `maximality` witness row reads `walkIsExact` — asserted by reflection over `ABSENCE_CLAIMS` and `WITNESS_CLAIMS`; **`walkIsExact` asserted machine by machine over §5(d)'s eleven — `true` on nine, `false` on the unresolved-endpoint fixture with `failedClause: 'unsupported'`, and `false` on `GuardProbe::Ctrl` with `failedClause: 'store'`, which is the corpus witness clause (d) did not have when this list was first written** (§5's census, re-measured in the suite rather than quoted); **`walk.census.counts.unaccounted === 0` on all eleven, asserted as the element-set half the gate does not re-check** — the one clause of exactness the corpus can actually exercise; **`failedClause` asserted to read `'environment'` on the latch file, `'store'` on the trapguard file, `'time'` on the factory-built dwell machine and `'time'` on the numeric-`attrs.after` machine whose alphabet is empty — one fixture per clause plus the second spelling of clause (b), which is the only coverage those branches will ever get**; **and the `'environment'`-before-`'time'` order asserted on a machine carrying both**, which is the order §3.R's row-precedence test reads (§5: no shipped model has a dwell, a trigger or a guard, so this is fixture-only coverage); **and the A1/A2 non-regression on the factory-built timed machine is re-run here**, now that the gate is live — `reachReport`'s `unreachable` and `dead` lists are asserted **unchanged and non-empty** on a `{trigger:'after(5)'}` machine, which is the assertion that fails the moment anyone points the decreasing side at the gate.
*Gate proves:* the algorithm is right on graphs whose answer is known by construction, before any sentence is printed from it — the acyclicity census that gates lane G is installed here, already reading **0 of 3** — the polarity rule and the collapse are machine-checked rather than reviewed, and the gate going live does **not** move a single shipped `reach` finding.
*Guards moved:* **the bounds line in every lane**, for the store clause — a deliberate re-record with the reason in the diff, and the reason it is not in commit 2 — **plus every `USER-GUIDE.md` transcript that prints it in full and that no gate protects, found by grepping the guide for `exhaustive under {maxConfigs`**, and **`reach`'s `deadlocks` output on a machine with an undetermined guard on one leaf and a decided sink on another** (A0's strengthening), which moves no shipped golden because no example has a deadlock row and neither fixture machine that does carries a guard.
*Depends on:* 2

**Commit 4 — `test(guards): the vocabulary ratchet, and the claims guard widened to this plan's sentences`**
*Status (measured at `510793c`, 2026-09-16):* `863ac05`, one hash with commit 10.
*Files:* CHANGE `test/unit/semantics.keywords.test.ts` — generalise the byte-identity round-trip from the four hand-listed definitions to **every** definition parsed out of `SYSPROSE_VERIFICATION_LIBRARY`; assert a **set-valued cell holding a `;`-delimited list** round-trips with the delimiter and spacing byte-identical and splits into its members, **and assert that a carrier with repeated same-named cells FAILS `npm run check` with `validation/duplicate-name`** — the shape §3.5b's draft used, named here so it cannot come back; assert a keyword-less `{ maxOrder = 2; }` cell is read; assert a **seen-but-unreadable** carrier yields provenance and never a default; assert the package doc string's count word matches the definition count. CHANGE `test/unit/claims.test.ts` — widen `SUBJECT` with `machines?|designs?|state machines?|runs?` (**measured: 0 additional hits on all three subject-scoped forms that ship today**); **add the `negativeIsTheClaim?: true` field to the `RESERVED_FORMS` entry shape and change the `negated(before, m[0])` call site to skip the in-span defusal for those entries, keeping the look-back half for every form** (§2.6 — without this, `no cut set`, `no simulation relation` and `not covered` cannot be reserved at all: measured 0 hits each); then add the **five scoped forms of §2.6's table** — not the bare phrases the draft promised. **The scoping is the decision this commit records, and the measurement is why.** Executed against the tree with the `negated()` change in place, the bare phrases read `no cut set` **23**, `not covered` **3**, `recoverable` **2**, `no simulation relation` **0** — 28 violations on landing, nine of the 23 inside `src/semantics/fault-tree.ts` and **two of those the command's own honest bounded verdict strings** at /. The five forms that ship instead are subject- or shape-scoped, carry two allowances between them (`/up to order/i`, `/over the common labels/i`), and are measured at **0** pre-existing hits each; the bare-phrase counts and the file list go in the commit message as the record of what was scoped away and why. CHANGE `docs/CONFORMANCE.md` §8.6.
*Tests:* the above, plus: a definition added to the package with no reader still round-trips; *"Four definitions"* going to five is a **red test**, not a review catch; **each of the five new forms asserted at 0 hits over the tree AND asserted to fire on its planted sentence** — the pairs of §2.6's table, both halves executed, including the three the guard must leave alone (`CONFORMANCE.md`'s *"what is and is not covered"*, `analytics.ts`'s *"recoverable from"*, and `fault-tree.ts`'s bounded `no cut set`); **and the widened `SUBJECT` asserted to cost 0 additional hits on the three existing subject-scoped forms**, the way the `GAP` widening was.
*Gate proves:* both compatibility commitments (commits 17, 22) and every new verdict sentence land against guards that already exist and that **actually fire** — this is the commit where the plan's coverage claim in §5(c) becomes true rather than assumed, in the narrowed and honest form §2.6 states: the guard reserves the **prose sentence** a reader would quote, and the verdict strings themselves are pinned by mechanism (b).
*Guards moved:* `negated()`'s behaviour for forms flagged `negativeIsTheClaim` — **a deliberate widening of the guard, with the bare-phrase hit counts (23 / 3 / 2 / 0) and the scoping decision in the commit message.** No definition and no feature is added here. **Note for commits 17 and 22:** the library text has **three** sites that move together, not two — the export, `semantics.keywords.test.ts`'s round-trip, and the verbatim paste in `docs/USER-GUIDE.md` that `user-guide.test.ts` pins with the message *"paste the export, do not retype it"*.
*Depends on:* 0

**Commit 5 — `fix(cli): every command a refusal names exists`**
*Status (measured at `510793c`, 2026-09-16):* `8ea181d`.
*Files:* CHANGE `src/semantics/fault-tree.ts` `behaviourLaneRefusal` — the pointer names `check-behaviour … --pattern`, which exists, instead of `--from-keywords`, which does not. **CHANGE `test/campaign/verification.test.ts`**, which is not optional and which the draft's *"Files: `fault-tree.ts` alone / Guards moved: none"* would have discovered on landing: that line reads `expect(withCommand).toContain('check-behaviour <file> --element P::FlightModes --from-keywords');`, driven from `behaviourLaneRefusal('P::FlightModes', 'check-behaviour')` in the case above it, and the substring is composed at `fault-tree.ts`. Replacing `--from-keywords` with `--pattern` makes that `toContain` fail, so the one commit in lane A whose entire purpose is proving the tool never names a command that does not exist would land **red on the very assertion that recorded the defect**.
*Tests:* NEW assertion, and it is the point of the commit: **every command any refusal message names resolves through `findCommand`, and every flag it names is in that command's spec row.** That kills the class, not the instance. Plus the one-line re-record above; the rest of the surrounding `it(...)` is unaffected and **stays green unchanged** — it also asserts `findCommand('check-behaviour')` is defined and that `withCommand.startsWith(fallback)`, and both survive the edit, so exactly one line moves.
*Gate proves:* the tool does not send a user to a command that does not exist. Commit 21 deletes the refusal entirely.
*Guards moved:* **`test/campaign/verification.test.ts` — a deliberate re-record, `--from-keywords` → `--pattern`, with the reason in the diff.** Nothing else.
*Depends on:* 0

### Lane B — the guarantee class

**Commit 6 — `feat(behaviour): cover — an existential reachability property with a witness`** — §3.1
*Status (measured at `510793c`, 2026-09-16):* `b97f391`.
*Files:* CHANGE `patterns.ts` (`PatternClass` += `'guarantee'`; `PATTERNS` += `cover` **before `existence`**; `PropertyClaim` → six words; `monitorStep` += one `case`; the verdict tail ; **`PropertyVerdict` += `machineConfigs`, because `base` sets `configs: found.configs` unconditionally and no row may publish two unlabelled counts**; **the findings loop — a dedicated `not-covered` branch under `--cover-required` emitting at `severity: 'error'`, mirroring `--strict-vacuity`'s own branch, because the loop's own `severity:` expression derives it from the CLAIM and a `not-covered` row is not `fail`**; `counts`; `exitCode`; the §2.4(a) and §2.4(c) constants). CHANGE **`src/api/verification.ts` — add `verification/cover-required` to `VERIFICATION_ERROR_CODES`**, or `diagnostic-codes.test.ts`'s set equality goes red on landing. CHANGE `sysprose-spec.ts` (`PATTERN_NAMES`, `--cover-required`, **`BEHAVIOUR_EXIT_CODES` — the 0-row rewrite AND the 2-row clause, both quoted in §2.1**, the `--pattern` help row, **and `CommandSpec.question`, today *"Does this safety pattern hold on every reachable configuration?"*, which after this commit is false: it becomes *"Does this behaviour pattern hold on every reachable configuration, and can this design reach the situation I name?"***), `scripts/sysprose.ts` (`judgeBehaviour`, the summary line, **the four-words sentence at **), `src/text/langium/diagnostic-codes.ts` (+ `verification/not-covered` info, `verification/cover-required` error, **and an amendment to `verification/malformed-property`'s published `when`, which enumerates its causes exhaustively and spells the catalogue as six pattern names — *"a `pattern` outside the catalogue (`absence`, `universality`, `bounded-existence`, `precedence`, `existence`, `response`) …"*. The moment `cover` is in the catalogue that parenthesis is wrong, and a user who mistypes a field on a `cover` property reads in the generated `DIAGNOSTIC-CODES.md` that `cover` is a pattern outside the catalogue — plus the hint beside it telling them to write `pattern=absence`. The `when` sources its pattern list from `PATTERNS` rather than spelling names, and the hint follows**), `publishable.ts` (register A5 and **witness row W1**), `src/api/index.ts`; REGEN `CLI-REFERENCE.md` (the question renders **twice** — the per-command headline at `gen-cli-reference.ts` and the summary table at ), `DIAGNOSTIC-CODES.md`; CHANGE `CONFORMANCE.md` (**and the forward-compat row for the persisted `pattern = "cover"` value**), `docs/USER-GUIDE.md` — the pattern table with its `Decided here?` column, **and, in a different guide section, the transcript line carrying the four-words sentence verbatim (*"…pass, fail, vacuous, inconclusive are the four words this command reaches"*)**, which becomes a false transcript the moment `covered`/`not covered` exist and which no gate protects; both are found by grepping the guide for the sentence, not by line. **`docs/04-formal-verification-plan.md` — the ONE copy of the `CommandSpec.question` string it carries** (measured at `dc6662c`: `grep -n 'Does this safety pattern hold on every reachable configuration'` returns exactly four sites outside the spec — `docs/CLI-REFERENCE.md` twice, both **generated** and both covered by the REGEN; `docs/04`; and `README.md`. An earlier revision also listed two other `docs/04` positions, which carry the safety-pattern list and a *Files:* line and **not the question**, so the "fourth copy" arithmetic double-counted) — edited beside the others, or declared in commit 0's `docs/04` correction as a historical record; silence is what leaves it wrong. `AGENT-AUTHORING-CAMPAIGN.md`'s two copies of the refusal, **`README.md`'s capability row, which hand-copies the same question string**. **And THREE docstrings inside `patterns.ts`, a file already in this list, which are where the old arity and the old question survive an edit to the code beneath them:** *"The four words this command may reach"* directly above `PropertyClaim`; *"Does this safety pattern hold on every reachable configuration (plan §3.8)?"* above `behaviourReport`; and **`/** The six patterns, split by what a bad-prefix search can decide. */` above `PATTERNS`**, which an earlier revision left unnamed while naming the other two. None of the three reddens a gate, which is why a Files-list-driven implementation leaves them.
*Tests:* the §3.1 list in full, including **the polarity regression**, **the counts-sum guard**, **the bound frontier asserted from both sides** (`--max-configs <depth>` keeps `covered`, `<depth−1>` gives `inconclusive` — measured, a witness at depth *d* needs `maxConfigs ≥ d`), **the two-dwell fixture** (walk-admits wording, never a bare `covered`) **and the row-1 disjunction fixture** — both `ModelFactory`-built and driven through `checkProperty` **in-process, never through argv**, because `accept after(n)` is a parse error (correction 22) — **the unset-guard fixture** (correction 23: the store named on the `not covered` line, and `--cover-required` refusing to spend the 1, asserted exit **2**), and **the emitted-severity assertion the plan assumed existed**: for every diagnostic any behaviour fixture emits, `severity` equals the catalogue's severity for its code — with a `--cover-required` run asserted to print `error verification/cover-required` and **not** `info`. Plus `npm run codes` green with the amended `when`, and a test asserting the `when` names no pattern the catalogue does not contain.
*Gate proves:* a positive reachability intent gets a claim word, a witness and an exit code of its own; its negative answer is decided rather than undecided; it does not spend the 1 unless asked; **and exit 0 still means what the command's own `--help` says it means.**
*Guards moved:* `DIAGNOSTIC_CODES.length` **+2** (`npm run codes` regenerates the figure; no absolute count is written here, per the standing rule) · in `test/unit/cli-reference.test.ts`: **the `PATTERN_NAMES` ORDER assertion, the per-command byte-pin, the every-question-verbatim assertion, and the `BEHAVIOUR_EXIT_CODES` block for the 0-row and 2-row edits**. **NOT the liveness-pair guard** — `expect(PATTERNS.filter(p => p.kind === 'liveness').map(p => p.name)).toEqual(PATTERN_NAMES.slice(-2))`, whose message is *"the liveness pair moved"*: inserting `cover` **before** `existence` keeps `[existence, response]` as the last two, so it stays green by construction. It belongs in an *asserted unchanged* line and is named here as one, because that guard is the whole reason `cover` inserts where it does · `diagnostic-codes.test.ts`'s error-set equality · `CONFORMANCE.md`'s "four words" · `README.md` · every `check-behaviour` transcript. **Not** `COMMANDS.length`, **not** `RULES.length`.
*Depends on:* **1, 2, 3, 4.** *Correction 2's finding survives and is narrowed to what it actually measured:* `cover` reads **no successor relation** — `search` does its own product walk and never touches `ExploreResult.successors`, so this commit ships off the spine and not off P's graph. But the exactness gate's producers include `ExploreResult.timedTransitions`, which **commit 2 adds and commit 3 wires into `walkIsExact`** (`ExploreResult.undeterminedGuards`, the other producer this feature's rows lean on, already ships — `c929278`), and §3.1's `covered` rows and W1 both read `relationIsTheMachines`. The draft's `explicitly not 2` was written before the gate existed and was never updated: at commit 6 alone `walk.timedTransitions` is a type error and `Exactness` is unwired, so an implementer following the dependency line drops the conjunct and the **first affirmative claim this lane ever publishes ships ungated** — on the two-dwell machine, `cover (state B)` prints `covered — witness trace of 1 step(s), a run this semantics admits` at exit 0, which is verbatim the sentence the MUST-NEVER list bans. The dependency moves; the feature does not.

**Commit 7 — `feat(behaviour): guaranteed vs potential on a refutation`** — §3.R
*Status (measured at `510793c`, 2026-09-16):* `0872666`, landed after 8.
*Files:* CHANGE `patterns.ts` (one `PropertyVerdict` field; ~35 lines at the `fail` block, reading `walk` and `scc.ts`; **the nine-row dispatch of §3.R in its stated order, including the `expression` refusal at row 4, the trigger/dwell split at rows 5–6 and the store refusal at row 7 — rows 1, 5, 6 and 7 are one `Exactness.failedClause` switch and not four bespoke conditions**), `scripts/sysprose.ts` (one clause **plus the §2.4(d) simulator sentence on rows 8 and 9**), `publishable.ts` (**register A8 with `walkRequires: 'walkIsExact'`, and witness row W3 with `kind: 'maximality'` and `walkRequires: 'walkIsExact'` — `potential` names a cycle with no exit, which is an absence wearing a witness's clothes, and the draft registered nothing for it**), `CONFORMANCE.md` §8.5.
*Tests:* the §3.R four machines including the **`latch` regression**, the cycle-not-tie-break assertion, **the `expression`-atom refusal with `potential — some run avoids it: the cycle …` named as the wrong answer**, **the factory-built dwell-cycle fixture ⇒ row 6 with `FairnessAssumption` asserted absent from the string**, **the trapguard `.sysml` fixture ⇒ row 7, driven through argv and in-process, with `potential — some run avoids it: the cycle degradedA → degradedB → degradedA` named as the wrong answer and **both** its literal variants asserting the modality is decided, `= true` and `= false` alike**, **the row-precedence test** (a machine satisfying rows 5, 6, 7 and 8 at once asserts row 5), and byte-identity of `claim`/`code`/`severity`/`witness`/exit with and without the field.
*Gate proves:* neither modality value is ever made from a partial walk, from a triggered machine, from a dwell the walk over-approximates, from a guard the walk could not decide because nobody bound the attribute, from an atom the walk cannot observe, or from the simulator's tie-break — and the two values are gated **together and by one predicate**, which the draft did for the universal one only and with its own conjunction.
*Guards moved:* none.
*Depends on:* 3, 4

### Lane C — recovery

**Commit 8 — `feat(reach): report configurations no run leaves`** — §3.2a
*Status (measured at `510793c`, 2026-09-16):* `faf61e1`.
*Files:* CHANGE `explore.ts` (`MachineReach` += `traps`, **gated on `walkIsExact` — NOT on the `publishable` the unreachable and dead lists use, which is `decreasingOk` and which register row A6, polarity `increasing`, may not read**; the three exemptions reusing `recordDeadlock`'s predicates verbatim; `reachReport` emits the row; `BEHAVIOUR_CODES` and `BEHAVIOUR_WARNING_CODES` each += one member), `src/text/langium/diagnostic-codes.ts` (+ `verification/unrecoverable-mode`, warning), `scripts/sysprose.ts` `machineLines`, `publishable.ts` (**register A6 with polarity `increasing` and `walkRequires: 'walkIsExact'`, and witness row W2 for the trap's `entry` path — `kind: 'existential'`, `ridesOn: 'A6'`**), `src/api/index.ts`, `README.md`, `docs/USER-GUIDE.md`'s `reach` walkthrough **including its hand-pasted transcript, found by grepping the guide for `configuration(s) explored`**, `CONFORMANCE.md`; REGEN `DIAGNOSTIC-CODES.md`. `src/api/verification.ts` is **not** needed here — `VERIFICATION_WARNING_CODES` is fed from `BEHAVIOUR_WARNING_CODES`, which this commit already edits; that is why this commit gets it right and 6, 13 and 18 have to be told.
*Tests:* the §3.2a list. **The four exemption tests are half the commit:** the mission DAG produces no row **and prints the no-trap sentence byte-identically naming 1 ending exempted**, the sink produces `verification/deadlock` **and the same sentence naming 1 deadlock exempted, in one output, which is the self-contradiction the draft's wording would have shipped**, all three shipped machines are silent with `cli.sysprose.test.ts`'s exact array **unchanged**. **The three gate fixtures are the other half, one per mechanism, and two of them are ordinary `.sysml` files** (§3.2a): the **preempted-dwell** machine — `ModelFactory`-built, driven through `reachReport` in-process, no `.sysml` file and no argv (correction 22) — suppresses the list on clause (b) with `recoverable`/no-trap named as the wrong answer; the **latch** file (`transition locked accept unlatch then nominal;`, measured `alphabet unlatch`, one whole-graph SCC, rc=0 with no findings today) suppresses it on clause (c) with `no component of this walk is inescapable beyond its endings … 1 whole-graph component was exempted` named as the wrong answer; the **trapguard** file (`attribute resetOk : Boolean;`, re-measured at `dc6662c` as `3 of 4 transition(s) fired, dead withheld`, `undetermined under {…} — 1 guard(s) the walk could not evaluate`, rc=0) suppresses it on clause (d) with `trap — 2 configuration(s) form a set nothing leaves: {degradedA, degradedB}` named as the wrong answer; **its `= false` variant asserts the trap row IS published** (measured `3 of 4 transition(s) fired, 1 dead`, `exhaustive under {…}` — the guard is present and decided, so the gate holds and the component is a genuine bottom SCC); and **its `= true` variant asserts the exemption-3 no-trap sentence**, because with the escape edge retained the relation is one SCC containing the opening. Putting `= true` in the positive slot — which an earlier revision did — lands this test red and invites weakening exemption 3. **The draft's second positive fixture is deleted, deliberately:** the latch machine was listed as *"one trap naming `{locked}`"* and is now a refusal, which is the feature's real narrowing and is recorded in the commit message rather than absorbed.
*Gate proves:* condition (2) is answered where it has an answer, and an ending, a deadlock, a whole-graph component, a bound, **a dwell, a trigger nobody may send, and a guard nobody bound** each produce **no** trap row — the last three by one predicate rather than three conditions.
*Guards moved:* **`test/unit/semantics.mc.reach.test.ts`'s code-set guard, `it('names the seven codes this engine can raise')` — an exact sorted array holding SEVEN entries at `dc6662c` (`c929278` added `verification/guard-undetermined`), which goes to EIGHT, and the `it(...)` TITLE STRING moves with it.** An earlier revision said *six → seven* and pointed at the profile-provenance loop above it, which has no code list in it; following that line an implementer edits the wrong block and then writes a seven-element array where eight are required, and `npm test` reddens on this commit's own gate. **`explore.ts`'s docstring above `BEHAVIOUR_WARNING_CODES` — *"The five this engine raises as WARNINGS, and none of the seven as an error"* — becomes six of eight and is in the *Files:* list for it.** · `diagnostic-codes.test.ts` warning-set equality · `DIAGNOSTIC_CODES.length` **+1** (delta, not an absolute: this commit's own dependency line is 3, 4, so the base depends on whether lane B ran first) · the USER-GUIDE transcript added to the claims list.
*Depends on:* 3, 4

**Commit 9 — `feat(behaviour): the recovery pattern`** — §3.2b
*Status (measured at `510793c`, 2026-09-16):* `510793c`.
*Files:* CHANGE `patterns.ts` (`PatternClass` += `'branching'`; one `PATTERNS` entry before `existence`; **a third dispatch arm placed AFTER the unsupported-construct refusal — the block that refuses when `walk.unsupported.length > 0` — and BEFORE the `const found = search(…)` call; **by anchor, never by number** — an earlier revision pointed at a line that holds a COMMENT, two lines above the `const walk = exploreMachine(…)` call, and an arm placed there would have no walk at all; **plus the atom-kind gate: `state` and `node` accepted, `trigger`/`fires`/`expression` refused as `verification/malformed-property`; and `p` read through `atomHolds`'s own selection — `configStates[i].includes(p)` for `state`, `configLeaves[i] === p` for `node` — never one hand-written predicate for both, which measured flips both the verdict and the exit code on any composite state (§3.2b)**), `sysprose-spec.ts` (`PATTERN_NAMES`, the `--pattern` help; **re-check `CommandSpec.question` — commit 6's replacement already covers the branching case, and a test asserts it did not need a second edit**), `publishable.ts` (**register A7 with polarity `increasing`, `walkRequires: 'walkIsExact'` and an empty `alsoRequires` — no product-search condition, which the gate has no field for, so `Publishability.searchComplete` is absent rather than false**), **`src/text/langium/diagnostic-codes.ts` — `verification/malformed-property`'s published `when` enumerates its causes *exhaustively*, and a well-formed `pattern=recovery, scope=globally, p=fires T` is none of them; the entry gains the atom-kind cause (*"…or a `p` whose atom kind this pattern cannot observe"*) on top of commit 6's pattern-list amendment**, `USER-GUIDE.md`, `CONFORMANCE.md` §8.5 (**and the forward-compat row for the persisted `pattern = "recovery"` value**); REGEN both generated docs, **`npm run codes` included**.
*Tests:* the §3.2b list. **The dispatch test is the one that matters:** a `recovery` row never reaches `search`, asserted by a spy, plus a fixture with an unsupported construct asserting the unsupported refusal wins and the recovery arm is never entered. Plus the 4-vs-2 test, the reflexivity test, **the composite PAIR — `p = state degraded` matches every configuration inside it and `p = node degraded` matches none, both asserted against `atomHolds` on every configuration of the same walk, with the shipped `absence` answers (`node degraded` PASS / `state degraded` FAIL, measured today) asserted in the same test; `recovery p = node degraded` answering `recoverable` at exit 0 is named as the wrong answer**, the unreachable-`p` test asserting `fail` and **not** `vacuous`, **`searchComplete` asserted absent on a `recoverable` row**, **the three atom-kind refusals each asserting `verification/malformed-property` and never `verification/refuted`, with the `expression` reason asserted byte-identical to §3.R's row 4**, and **the three gate fixtures, one per mechanism, each with its wrong answer named**: the preempted-dwell machine (factory-built, in-process, correction 22) ⇒ the time row, never `recoverable`; the **latch `.sysml` file** with `p = state nominal` ⇒ the environment row, with **`recoverable`, exit 0** named as the wrong answer (measured: the draft's A7 held on that walk and published it); the **trapguard `.sysml` file** with `p = state nominal` ⇒ the store row, with **`not recoverable: 2 configuration(s) cannot reach \`state nominal\``, `verification/refuted`, exit 1** named as the wrong answer — the one whose wrong answer is a refutation, and the reason the arm gates both directions.
*Gate proves:* a branching-time question is answered by a branching-time algorithm, at the one position in `checkProperty` where the walk exists and the unsupported clause of `seenWhole` has been enforced; `p` is read through the same observation function `absence` reads it through, so one atom never means two things inside one command; the two numbers of §3.2 are never printed under each other's question; no atom kind the engine cannot observe can earn exit 1; and neither direction of the claim is made over a relation that is not the machine's.
*Guards moved:* `PATTERN_NAMES` order, the liveness-pair guard, the catalogue prose in four documents, **and `verification/malformed-property`'s generated entry in `docs/DIAGNOSTIC-CODES.md`**. **No new catalogue ENTRY** — `verification/malformed-property`, `verification/refuted` and `verification/bound-exhausted` all ship today, so `DIAGNOSTIC_CODES.length` does not move — **but the draft's flat "no new code" was wrong about the file**: an entry's published `when` is a contract a user reads after a refusal, and this commit adds a cause to it. `src/text/langium/diagnostic-codes.ts` and `npm run codes` are in the Files list for that reason.
*Depends on:* 6, 8

> **Checkpoint A.** The behaviour lane now answers *can it?*, *can it get back?* and *every run or some run?* Re-read the cover atom/scope census and the trap census with the user before anything else in this lane is built, and decide whether `--cover-required` should be default-on for a cover over an `#exceptional` state.

### Lane D — the proof footprint

**Commit 10 — `feat(verify): --why prints the axioms z3's core named`** — §3.3a
*Status (measured at `510793c`, 2026-09-16):* `863ac05`, one hash with commit 4.
*Files:* CHANGE `smt.ts` (`SmtJudgement` += `core`, sorted through `coreSentence`; the `proved` return reads `negation.core`, the field the verify path already has in hand and discards), `api/verification.ts` (`ObligationVerdict`), `sysprose-spec.ts` (`--why` on `verify`), `scripts/sysprose.ts`, `src/api/index.ts`, `USER-GUIDE.md`, `CONFORMANCE.md`; REGEN `CLI-REFERENCE.md`. **No schema change** (§3.3a).
*Tests:* the §3.3a list, including the six-label core with the `side:` member deduped, the `uav-power-budget` 24 → 9 narrowing, the three-reasons fixture, and two-process byte-stability. Three `proved` fixture details re-recorded.
*Gate proves:* the value the verify path has had in hand since the lane shipped reaches a reader, with the two things that make it honest — the side condition kept, and the sufficiency caveat printed.
*Guards moved:* three verification goldens · `CLI-REFERENCE.md`. **Not** the evidence schema.
*Depends on:* 0

**Commit 11 — `feat(evidence): staleness scoped to the core, the footprint and the axiom set`** — §3.3b · *gated on 10's census*
*Status (measured at `510793c`, 2026-09-16):* `3ec6c01` — the gate opened: `{modelAxioms 10, footprintAxioms, scriptAxioms, coreAxioms}` = (4,4,4) (5,5,1) (1,1,1) (6,6,1) (6,6,1) (2,2,1) over six `proved` rows — Σ footprint 24 → Σ core 9.
*Files:* CHANGE `api/evidence.ts` (a keyed per-element canonical export against the narrowing comment at ; optional core and digest fields on `EvidenceRecord`), `docs/schemas/evidence-record.schema.json` (optional properties; `schema` const **unchanged**), `src/validation/rules.ts` (`staleEvidence`, its message, **and the five per-record census booleans `{wholeModelMoved, coreMoved, footprintMembershipMoved, axiomSetMoved, premisesMoved}` inside the check payload**), **ADD `footprintOf(model, obligation)` — the model-level read-closure part (ii) actually needs**, exported from `src/api/index.ts`. **ADD the part-(iv) premise digest** — a canonical digest over the obligation's premise rows, the ones `premisesByRequirement` (`smt.ts`) hands STEP 2. It is per-requirement, so unlike (iii) it does not fire on every numeric edit anywhere, and it is the only one of the four that reaches the check separating `proved` from `vacuous`: measured, `assume constraint { fc.supplyVoltage >= 20.0 [V] }` → `>= 200.0 [V]` on `uav-power-budget` moves the obligation from `proved` to `vacuous` while moving no axiom, no core member and no symbol — so under the three-part design the stored evidence reads `current within this proof's scope` over a proof the tool itself now calls vacuous. **NOT `smt.ts`:** the draft's "export `relevantAxioms`" gives `rules.ts` nothing constructible — the function is typed over `EncodedRow` (, not exported) and `encodeRow` (, not exported), and exporting those would run the encode pipeline synchronously inside `ValidationRule.run` on every `npm run check` and pull the SMT encoder into the browser bundle through `src/ui/store.ts`'s reach into `RULES`. CHANGE `USER-GUIDE.md`, `CONFORMANCE.md`.
*Tests:* the §3.3b list, including **the STEP-0 case** (`powerCap` ⇒ `MassRequirement` stale, not current), **the STEP-2 case** (`supplyVoltage >= 200.0 [V]` ⇒ stale via (iv) where (i), (ii) and (iii) all read current, asserted in the same run as the obligation going `vacuous`; `current within this proof's scope` is named as the wrong answer), the no-core fallback, **`footprintOf` asserted set-equal to `relevantAxioms`' membership on all 38 verification fixtures**, and **the five census booleans asserted on one run of each sweep member** — the goldens are the pre-build measurement, the census is the instrumentation, and §5's row is corrected to the per-record form because a "rate over edits" cannot be a field in a payload that sees one model version. The `uav-power-budget` sweep goes from 8 edits to **9**, the ninth being the premise edit. `api.evidence.test.ts` and the L8 stale fixture re-recorded, deliberately. Sweeps batched across processes.
*Gate proves:* a proof survives an edit that provably cannot affect it, and does **not** survive one that voids it through a mechanism the core does not see.
*Guards moved:* the evidence schema — **a one-directional forward incompatibility**, stated in the commit message and in `CONFORMANCE.md`. **`RULES.length` stays 25.**
*Depends on:* 10

### Lane E — inheritance

**Commit 12 — `feat(contracts): disclose an inherited clause, and count who writes one`** — §3.4a
*Status (measured at `510793c`, 2026-09-16):* `c6b46ab` — `clauseInheritance` on `uav-isr` `{contractsWithInheritedClauses 0, byEdgeKind {Subclassification 0, FeatureTyping 0}, namedClausesMasked 0, anonymousClausesInherited 0}`.
*Files:* CHANGE `contracts.ts` and its `ContractClause` interface, `scripts/sysprose.ts`, `diagram/contracts-table.ts`, `ui/panels/ContractsTable.tsx` (**the one behaviour change**), `api/verification.ts` (the census), `src/api/index.ts`, `USER-GUIDE.md`, `CONFORMANCE.md`.
*Tests:* the §3.4a list; the five pinning tests **green and unchanged**; the census reads 0 on all six examples and every corpus file. Plus `npm run test:e2e`.
*Gate proves:* a reader shown two clauses having written one sees where the second came from, and **nothing enters the worklist** — no digest, no evidence record, no obligation, and zero of 120 goldens move.
*Depends on:* 0

**Commit 13 — `feat(refine): --via specialize`** — §3.4b · **gated on 12's census by Subclassification**
*Status (measured at `510793c`, 2026-09-16):* HELD — 12's census reads 0 on all six examples and the corpus.
*Files:* CHANGE `refinement.ts` (a specialize arm over `origin === 'declared'` clauses, gated on the edge **kind**), `contracts.ts`, `scripts/sysprose.ts`, `sysprose-spec.ts`, `diagnostic-codes.ts` (+ `verification/specialization-weakens`, error), **`src/api/verification.ts` — add the new code to `VERIFICATION_ERROR_CODES`, or `diagnostic-codes.test.ts` goes red on landing**; REGEN both generated docs. **`REFINE_EXIT_CODES` does not move here** (§3.4b) — every verdict lands in a bucket that exists.
*Tests:* the §3.4b list, including **no `obligationDigest` moves**, the FeatureTyping apply-shape filing exactly one obligation, and the anonymous-clause case printing the could-not-have-been-detected sentence.
*Guards moved:* the `--via` family pins at `cli-reference.test.ts` and `cli.sysprose.test.ts`, whose **name** says "the four families" · `diagnostic-codes.test.ts`'s error-set equality · `DIAGNOSTIC_CODES.length` **+1** (delta).
*Depends on:* 12

### Lane F — signature

**Commit 14 — `feat(connectivity): --signature, and the measurement that would justify more`** — §3.7a
*Status (measured at `510793c`, 2026-09-16):* `570d077` — `census.signature` on `uav-isr` `partsWithBoundaryPortsAndInternalParts 0` (`parts 14`, `sameOwnerPortRelations 0`, `directedFeaturesInPortDefs 0`, `partsOwningBehaviour 0`, `userItemFlows 0`, `nonLibraryBindingClasses 0`, `connectorKindsOutsideTheWalk [BindingConnector, ItemFlow]`, `connectionsBetweenCountedPorts 9`, `portGraphAcyclic true`).
*Files:* CHANGE `analytics.ts` (the census, reading direction through `portFacets` only), `rules-connection.ts` (export `portFacets`), `sysprose-spec.ts` (one flag; `backedBy` → the two-function form), `scripts/sysprose.ts`, `src/api/index.ts`, `README.md` (the In-process cell), `CONFORMANCE.md` (**conditions 3 and 4 declared not transposed**; **the measured half of the dependency-template sentence only — the SPARK `DERIVES` contrast does NOT ship into the conformance record, because its sole warrant is `docs/05` §5 item 5, a page its own author did not open, and CONFORMANCE is the doc readers treat as measured; see §3.7b**; the per-port vs per-feature reading declared as this tool's); REGEN `CLI-REFERENCE.md`.
*Tests:* the §3.7a list — the four `docs-counts` figures and the `--json` key list **unchanged**, the census pinned on all six examples, the constraint parameters labelled as parameters, the `inout` port counted once each way, and **the post-`c37eb00` baseline asserted rather than the defect re-reported**: `unconnectedPortUsages` empty on `examples/vehicle.sysml`, `every declared port is wired` never printed in the same output as an `unconnected port usages` block on any example, and `uav-isr`'s `15 port(s), 9 connection(s), 14 connected, 1 unconnected` first line byte-identical.
*Gate proves:* the question is measured before it is answered, and **the one remaining defect in `connectivity`'s own inventory — the `CONNECTION_KINDS`/`CONNECTOR_KINDS` 8-vs-10 delta — is surfaced as a census row rather than inherited.** The other, the three false danglers, is **not this commit's to surface**: it printed on the default text path with no flag, so a `--json` census row would have left `connectivity` contradicting itself on a shipped example, and it is fixed ahead of this lane as `c37eb00` (§0.1) with this commit asserting its baseline.
*Depends on:* 0. **The `c37eb00` inventory is a PRECONDITION, not a dependency, and it is already met** (§0.1): the census is measured on the normalised inventory, and a commit 14 built on the pre-`c37eb00` tree would pin three numbers that changed underneath it. Re-verify before writing the fixture — `connectivity examples/vehicle.sysml` must print `0 unconnected` and no `unconnected port usages` block — rather than taking this line's word for it.

**Commit 15 — `feat(connectivity): conditions 1 and 2`** — §3.7b · **gated; measured 1 and degenerate today**
*Status (measured at `510793c`, 2026-09-16):* HELD — 14's census: 0 on `uav-isr`, degenerate on `vehicle.sysml`.
*Files:* CHANGE `analytics.ts`, `scripts/sysprose.ts`, `diagnostic-codes.ts` (+ `verification/signature-disagreement`, info), `CONFORMANCE.md`. **Never `src/validation/rules.ts`.**
*Tests:* the structural-only line on every verdict; the `inout` self-dependency excluded in both directions; a bare `connect` never read as value flow, asserted against `refine`'s census on the same nine edges; **and the `vehicle.sysml` regression asserted against the `c37eb00` enumeration** — no condition-2 finding on the three ports that were false danglers, plus `unreconciledPorts` empty, which is a property of the normalised inventory this commit builds on and not something this commit's own Files list produces (§3.7b).
*Depends on:* 14. As with 14, the `c37eb00` inventory is a met precondition and not an unbuilt dependency (§0.1): condition 2 is computed off `portOccurrences` and inherits that enumeration verbatim, so its fixture asserts the fixed baseline rather than the absence of a defect.

### Lane G — liveness

**Commit 16 — `feat(behaviour): a finite-run semantics, and liveness on an acyclic graph`** — §3.5a · **gated on commit 3's census (0 of 3 today)**
*Status (measured at `510793c`, 2026-09-16):* HELD — `exactness.acyclic` `false` on 3 of 3 shipped machines (`edges` 5 / 4 / 2, `walkIsExact true`, `failedClause null`, `alphabet 0`, `timedTransitions 0`, `undeterminedGuards 0`).
*Files:* CHANGE `patterns.ts` (**move the class check out of its position ahead of the walk and down to below the `const walk = exploreMachine(…)` call and below the unsupported-construct refusal that guards it — by anchor, never by number — an earlier revision named a line that holds a comment**; the **six** verdict branches of §3.5a's dispatch, in its stated order, including the trigger/dwell split at rows 2–3 **and the store refusal at row 3b, which the draft had no row for**; the seventh semantic-profile field, named **`run classes`** and **defining BOTH of them**), `src/semantics/mc/profile.ts`, `publishable.ts` (register A10 — polarity `decreasing` in edges, `walkRequires: 'walkIsExact'` with `alsoRequires: ['acyclic === true']`, and the *"decreasing row reading the gate"* justification in its `Otherwise` cell so the reflection test does not read it as a mis-wiring — **and witness row W4 for the `fail`, `kind: 'maximality'`, `walkRequires: 'walkIsExact'`, `alsoRequires: ['acyclic === true']`. W4 reads the WHOLE gate and W1 reads only the relation half because a refutation of `F p` asserts the witness run has no successors, which a bound and an undecided guard both manufacture, while a bound can only ever hide the existential witness W1 publishes. Writing a numbered publishability condition into this row — which an earlier revision did — reddens §5(a)'s reflection test on this commit's own edit, since `walkRequires` admits exactly four values and no numbered one is among them**), `sysprose-spec.ts` and **`BEHAVIOUR_EXIT_CODES` — the second pair of edits: the 0 row gains the maximal-run shape, the 2 row's liveness clause narrows (§2.1)**, and the **nine** documents quoting the refusal, **plus `docs/CONFORMANCE.md`'s two prose statements of the profile's arity (six-field → seven-field), which are protected by no test at all and were in neither list**; REGEN `CLI-REFERENCE.md`, `DIAGNOSTIC-CODES.md`.
**And the seventh profile field moves `reach`, not only `check-behaviour` — `SEMANTIC_PROFILE` is one constant rendered from `patterns.ts` AND `explore.ts`.** Three exact six-element arrays become the same seven-element array ending `…, 'time', 'run classes'`: in `test/campaign/cli.sysprose.test.ts` the `body.reach.profile.map((f) => f.field)` array and the `body.behaviour.profile.map((f) => f.field)` array — **two different `it(…)`s, found by those expressions** — and in `test/unit/semantics.mc.reach.test.ts` the `r.profile.map((f) => f.field)` array inside `it('carries the semantic profile on the report')`. The guide's *"names six things"* prose goes to seven with the new item spelled out. All four are **deliberate re-records with the reason in the diff**, and this commit says out loud that a liveness commit changes `reach`'s published payload.
*Note (`behaviour-rest` S2, 2026-10-21, §8.13):* the profile has had **seven** fields since then — `exits`, between `priority` and `history` — so `run classes` is the **eighth**: each of the three arrays this commit re-records already holds `'exits'` after `'priority'` and becomes the eight-element array ending `…, 'time', 'run classes'`; the guide's *"names seven things"* and `CONFORMANCE.md`'s two *"seven-field"* sentences go to eight, and the `docs-counts` arity claims on the guide and on `CONFORMANCE.md` §8.5 (trap 83's CLAIM, which now exists) turn red until they do. Where this commit's text says six → seven, read seven → eight.
*Tests:* the §3.5a list, including the final-state variant with **no** deadlock clause, the triggered variant refused at row 2, **the factory-built dwell variant refused at row 3 with `FairnessAssumption` asserted absent**, **the factory-built `after(5) → done` before `after(60) → stuck` machine asserting row 3 and NOT `fail` — the W4 regression, with `refuted — finite maximal run of 1 step(s)` at exit 1 named as the wrong answer**, the refusal text asserted byte-identically on every cyclic machine in the corpus, **every verdict line asserted to name its run class**, and **`cli-reference.test.ts` asserting both contract-row edits**. Plus **`test/unit/semantics.mc.patterns.test.ts` over `buildChain()`** — the already-passing test this move flips, with §3.5a's table as the record of what changes and what does not: **the two `v.detail` assertions re-recorded** to `toContain('names triggers')` and `toContain('FairnessAssumption')` — found by their present text, `'liveness not checked in-process'` and `'fairness'` — and the `v.claim`, both `v.code`, `v.patternClass`, `v.configs` and `v.exhaustive` assertions **asserted UNCHANGED**, because `configs`/`exhaustive` are the product-search fields and a refused liveness row still runs no product search.
*Gate proves:* liveness is decided only where every run is finite and the environment is not a party to the claim; the refusal is unchanged everywhere else; and the exit contract says what the verdict established rather than what the safety lane established.
*Guards moved:* nine doc quotations · `BEHAVIOUR_EXIT_CODES`' 0 and 2 rows (second edit; the first was commit 6) · the `verification/behaviour-unsupported-construct` catalogue entry's meaning, whose "not lowerable" promise must survive · **the three exact semantic-profile arrays, six elements → seven — the two `profile.map((f) => f.field)` arrays in `cli.sysprose.test.ts` and the one in `semantics.mc.reach.test.ts`'s `it('carries the semantic profile on the report')`, each found by its expression** · **the guide's "names six things" prose** · **`docs/CONFORMANCE.md`'s two prose statements of the profile's arity — *"every verdict it prints carries the **six-field** semantic profile"* and, in the behaviour lane's conformance record, *"every verdict prints the **six-field** profile it holds under"* — both false after this commit, both absent from the draft's list, and neither protected by any test or `docs-counts` claim, which is exactly why a Guards-moved list is where they have to appear. The second of the two also names the run-class distinction the way the other profile facets are named there. Optionally, and recommended, a `docs-counts` CLAIM `/carries the (\S+)-field semantic profile/` mapped to `SEMANTIC_PROFILE.length` spelled as a word, so the next field addition is a red test rather than a review catch — which is the discipline every other count in this plan already has** · **`semantics.mc.patterns.test.ts`'s two `v.detail` assertions on the `buildChain()` liveness loop, re-recorded; the `v.configs`/`v.exhaustive` pair beside them explicitly NOT moved.**
*Depends on:* 3, 6

**Commit 17 — `feat(vocab): the FairnessAssumption carrier`** — §3.5b
*Status (measured at `510793c`, 2026-09-16):* HELD behind 16.
*Files:* CHANGE `verification-vocabulary.ts` (a fifth definition; the doc-string count *"Four definitions … All four"* → five), **CHANGE `docs/USER-GUIDE.md` — the guide carries the package text VERBATIM (find it by grepping the guide for `SYSPROSE_VERIFICATION_LIBRARY`; measured at `dc6662c` the paste and its doc-string sit together in the vocabulary section) and `user-guide.test.ts` asserts `GUIDE` contains it with the message *"paste the export, do not retype it"*. Editing the export without re-pasting turns that assertion red, so `npm test` fails on the one commit whose whole point is landing against an existing guard** — verified: that assertion is the mechanism, and it is the reason this file is in the list, ADD the **splitting** reader (one delimited cell, both cell spellings, `carrier-unreadable` provenance on an empty, duplicate or unparseable member), CHANGE `CONFORMANCE.md` §8.6's **READ** table (**including the reserved `;` inside a fairness constraint**).
*Tests:* commit 4's ratchet, now over five definitions — **plus `npm run check` on the carrier fixture asserting 0 errors**, which is the assertion whose absence let the repeated-cell spelling through (measured: two `validation/duplicate-name` errors, rc=1), **and the repeated-cell fixture asserted to FAIL**.
*Gate proves:* the compatibility commitment lands against a ratchet that already exists; the carrier can appear in a model that passes `npm run check`; and the assumption-dropping failure mode is a red test.
*Depends on:* 4, 16

**Commit 18 — `feat(behaviour): fair components, and the safety re-check under an assumption`** — §3.5b
*Status (measured at `510793c`, 2026-09-16):* HELD behind 16.
*Files:* CHANGE `scc.ts` (the fair-SCC procedure **plus the finite-maximal-run query R3-12 adds — from the opening, restricted to `p`-free configurations, to an `i` with `successors[i].length === 0`, over the same retained relation and the same Tarjan pass, so it costs nothing new**), `patterns.ts` (the cyclic arm, the fair-continuation precondition, **the second run-class check and the pass line that names both classes**, the four-safety-pattern re-check, **`PATTERN_WARNING_CODES` — a new export, because `verification/safety-verdict-moved` is raised here and not from `explore.ts`, so it has no existing set to join**, **and the fairness census `{strength, fairStates, fairTriggers, domainSize, continuable, safetyVerdictsMoved}` inside the behaviour payload — with `fairTriggers` and `domainSize` computed over `alphabet ∖ timedLabels`, because `machineAlphabet` puts every `after(n)` label in the alphabet and a dwell counted as a fair trigger would inflate the one number Checkpoint B retires the carrier on**), **`src/api/verification.ts` — feed `VERIFICATION_WARNING_CODES` from `PATTERN_WARNING_CODES` as well as `BEHAVIOUR_WARNING_CODES`, or `diagnostic-codes.test.ts`'s set equality goes red on landing**, `publishable.ts` (**register A11 with polarity `increasing`, `walkRequires: 'walkIsExact'` and `alsoRequires: ['the fair-continuation condition', 'both run classes checked']` — and witness row W5 for the lasso, `kind: 'existential'`, `ridesOn: 'A11'`, whose cycle may be built entirely from dwell edges and which spends the 1. The draft's *"A10's conditions minus the empty-alphabet clause"* is gone: under the gate this arm runs only on machines with an empty alphabet, which narrows the assumption to choice points and is exactly what §3.5b's release note and Checkpoint B's `domainSize` now measure**), `diagnostic-codes.ts` (+2), `scripts/sysprose.ts`, `USER-GUIDE.md`, `CONFORMANCE.md` §8.5. **CHANGE `sysprose-spec.ts` — `BEHAVIOUR_EXIT_CODES`'s 0 row gains a THIRD discharge shape** (§2.1, §3.5b): *"…or, under a declared `FairnessAssumption` named on the verdict line, on every fair run of a graph this walk saw whole"*. The draft said the constant did not move here; measured, after commit 16 the 0 row publishes three shapes and 5b's pass is none of them — it is run-wise not configuration-wise, it is not a cover, and this arm runs only on **cyclic** graphs while the third shape says *"on an acyclic graph"*. Without the edit `check-behaviour <cyclic fair model>` exits 0 under a published sentence asserting something the run did not establish. **And the byte-identity assertion is narrowed rather than deleted**: it asserts the constant does not move between commits **16 and 17**, and, in this commit, that **only the 0 row moved** and the 1 and 2 rows are byte-identical — so the trip-wire survives without pinning the omission.
*Tests:* the §3.5b list, including the non-conforming assumption asserting **no liveness verdict was printed**, the moved-safety-verdict fixture, the lasso row asserting the **ω-run** wording and the run class named, **the fourth trio member (`idle → busy`, `busy → idle`, `busy → done`, `idle → parked`, `parked` a dead end) asserting a refutation over the finite-maximal-run class with `holds under fairness … no fair cycle avoids \`state done\`` at exit 0 named as the wrong answer**, **the new 0-row clause pinned in `cli-reference.test.ts`'s `BEHAVIOUR_EXIT_CODES` block, and the run that exits 0 asserted to match the sentence the constant publishes**, and **the census fields asserted on all four members with `domainSize: 0` asserted on a machine that quantifies over nothing**.
*Guards moved:* `diagnostic-codes.test.ts`'s warning-set equality · `DIAGNOSTIC_CODES.length` **+2** (delta) · **`BEHAVIOUR_EXIT_CODES`' 0 row, third edit, and its `cli-reference.test.ts` pin** · the byte-identity assertion re-scoped from *"across 17 and 18"* to *"across 16 and 17, and 1-and-2-rows-only across 17 and 18"*.
*Depends on:* 17

> **Checkpoint B.** Re-read the fairness census — specifically **`domainSize`**, the field commit 18 records per run, which counts the choice points and triggers the declared set actually quantifies over. If it reads 0, or if the only assumption anyone writes is "everything is strongly fair" over choice points — measured, the only domain available on all three shipped machines — the assumption carries no information and the honest answer stays inconclusive. `safetyVerdictsMoved` is the second number: an assumption that never moves a safety verdict and never decides a liveness one has bought nothing for a permanent compatibility commitment. Decide with the user whether 5b keeps its carrier or retires it — **on those two numbers, not on an argument**, which is the whole point of §2.5.

### Lane H — simulation

**Commit 19 — `feat(refine): read Refine between two state machines, and count the pairs`**
*Status (measured at `510793c`, 2026-09-16):* never built, and it has no census field — the only measurement is §0 row 10's grep.
*Files:* CHANGE `refinement.ts` (a machine-pair reader off `model.relationshipsTo`, the way `contracts.ts` reads it; the census in `refine --json`), `CONFORMANCE.md`.
*Tests:* the probe pair is found with the measured orientation; the corpus census reads **0** across every `.sysml` file in the tree; `refine --via refine` on a requirement chain is unchanged.
*Gate proves:* the orientation is read, not guessed, and the kill measurement is instrumented before the algorithm is written.
*Depends on:* **13 — which is itself HELD behind commit 12's census, and that is lane H's real gate.** §3.6's command is the `--via specialize` value commit 13 creates; commit 12's *Gate proves:* line predicts its census reads 0 on all six examples and every corpus file, so on today's measurement 13 is not built and this commit has no flag value to attach to. Lane H opens only on the conjunction stated in the lane table: **12's census non-zero by Subclassification AND 19's pair census non-zero.** This commit's own census is the second conjunct, not the whole gate, and the draft presented it as the whole gate.

**Commit 20 — `feat(refine): stutter-simulation over two walked machines`** — §3.6 · **gated on 19's census**
*Status (measured at `510793c`, 2026-09-16):* HELD behind 19 and 13.
*Files:* ADD `src/semantics/mc/simulation.ts`. CHANGE `refinement.ts`, `publishable.ts` (**register A12 with polarity `increasing`, `walkRequires: 'walkIsExact'` and `alsoRequires: ['the gate is evaluated on BOTH walks']`**), `scripts/sysprose.ts`, `diagnostic-codes.ts` (+1, info — no `VERIFICATION_*_CODES` edit needed), **`sysprose-spec.ts` — `REFINE_EXIT_CODES`'s 2 row gains the decided-no-simulation clause (§3.6), because `refinementExitCode` otherwise files a decided answer under a sentence saying nothing was read**, `CONFORMANCE.md` (**the labelling rule declared as this tool's own**); REGEN both generated docs.
*Tests:* the §3.6 list; the unlabelled-intermediate rule asserted on the probe pair; a verdict refused when **either** walk fails `walkIsExact` on any of its four clauses, asserted once per clause; the verdict line naming which reading of the child was used; the words "equivalent" and "does not implement" absent; **exit 2 asserted with the new REFINE_EXIT_CODES clause pinned in `cli-reference.test.ts`'s refine block**.
*Guards moved:* `REFINE_EXIT_CODES`' 2 row and its `cli-reference.test.ts` pin · `DIAGNOSTIC_CODES.length` **+1** (delta).
*Depends on:* **19, 13, 3.** The 13 is explicit because this commit dispatches on the `--via specialize` value commit 13 creates; the draft's dependency line named 19 and 3 only, which made lane H look self-contained while §3.6's own command line said otherwise. On today's measurement 13 is held and this commit's stated guard move — `REFINE_EXIT_CODES`' 2 row plus its `cli-reference.test.ts` pin — is therefore unreachable, which the lane table now says out loud.

### Lane I — behavioural fault tree

**Commit 21 — `feat(fault-tree): accept a machine, and report what a behavioural lane would need`**
*Status (measured at `510793c`, 2026-09-16):* `2969d38` — `faultTree.behaviouralLane` on `uav-isr` `{machines 1, machinesWithExceptionalStates 0, machinesWithFailureModeFlags 0, hazardsUnreachableFromTheContractLane 0}`; 0 across the corpus.
*Files:* CHANGE `fault-tree.ts` — `behaviourLaneRefusal` is **deleted**; a machine passed as `--element` now gets a measured answer, and the sentence is quoted here with the numbers the tree actually produces: on `examples/uav-isr.sysml`'s `FlightModes` it is `0 failure-mode flag(s), 0 \`#exceptional\` state(s) — the behavioural lane has no fault variable to inject here`, exit 2, plus a census of `{machinesWithExceptionalStates, machinesWithFailureModeFlags, hazardsUnreachableFromTheContractLane}`. **The draft quoted `1 \`#exceptional\` state` and that number does not exist in this repository:** `grep -rl "exceptional" --include=*.sysml .` (excluding `node_modules`) returns nothing, `FlightModes` (, states `standby`, `manual`, `autonomous`, `failsafe`) carries none, and this commit's own *Tests:* line already says the census reads 0 across the corpus. An implementer writing the campaign assertion from the quoted sentence — which is exactly what the *Tests:* line directs — would have landed a red case on the one input the commit names. A **`1`** appears only on a factory-built fixture, and the test list below says which.

**REMOVE the two barrel re-exports and the campaign case that pin the deleted function, which the draft's *Files:* list did not name and which turn this commit red before `npm test` is even reached.** Measured, `behaviourLaneRefusal` is re-exported twice and imported three times outside `fault-tree.ts`: **`src/api/index.ts`** (`export { behaviourLaneRefusal, isBehaviouralElement, … }`), **`src/semantics/index.ts`** (the same barrel shape), `scripts/sysprose.ts` (both the import and the call site), and **`test/campaign/verification.test.ts`** (the import and the two places it is used). Deleting the export while three of those files still name it is a `tsc` error — `npm run typecheck` fails first — and the whole `it('a state machine is refused in both builds…')` block in **`test/campaign/verification.test.ts`** asserts a refusal the command no longer performs. That block is **deleted, not re-recorded**: its `fallback === null` branch has no successor in the new design, because there is no refusal left to fall back from. The plan's standing rule covered only the *addition* direction; it now runs both ways (§4 Standing rules), and this is the commit it was written from. CHANGE `FAULT_TREE_EXIT_CODES` — **the REPLACEMENT quoted in §2.1, and it lands here rather than in commit 23**, because this is the commit that changes what exit 2 means for a machine input: *"a state machine passed as `--element` (contract-level fault trees do not cover behaviour)"* becomes *"a state machine whose failure modes this command found none of"*. The draft assigned this one edit to two commits, and commit 23 is HELD behind this commit's census (expected 0), so editing there would leave `--help` and the byte-pinned `CLI-REFERENCE.md` publishing a refusal the command no longer performs, indefinitely — while deleting rather than replacing here would leave the most common cause of that exit unpublished. CHANGE **`src/api/index.ts`** and **`src/semantics/index.ts`** (drop the re-export), **`test/campaign/verification.test.ts`** (drop the import and the refusal block, **except its two `isBehaviouralElement` assertions — see *Guards moved***), `scripts/sysprose.ts`, `CONFORMANCE.md`; REGEN `CLI-REFERENCE.md`.

**And a SECOND campaign case, in a different file, which a symbol grep cannot find because it asserts the refusal through the CLI rather than through the exported function.** `test/campaign/cli.sysprose.test.ts`, `it('fault-tree refuses a state machine with the pointer, and a --max-order that is not a bound')`, runs `run(['fault-tree', UAV, '--element', 'FlightModes'])` (, `UAV` = `examples/uav-isr.sysml`) and asserts `machine.stderr` contains `'contract-level fault trees do not cover behaviour'` and `'check-behaviour'`. This commit replaces that refusal with the measured answer quoted above, which contains **neither** substring, so both assertions go red on `npm test` — on the exact input this commit names — while `npm run typecheck` passes first, so the barrel-deletion tripwire does not catch it. It is a **deliberate re-record, not a deletion**: the `code === 2` assertion survives, the two `toContain` substrings are replaced with the new sentence asserted from the same run, and the `not.toContain('cut set')` assertion survives. **And `docs/USER-GUIDE.md` publishes the deleted refusal as a hand-pasted transcript** — the *"The two safety lanes stay apart…"* passage plus the verbatim refusal line, found by grepping the guide for `contract-level fault trees do not cover behaviour`; it is re-pasted here and added to the claims list. Both sites are found by the standing rule this commit was written from: **a commit that deletes a printed sentence greps for the SENTENCE across `test/` and `docs/`, not for the function that composed it** (§4 Standing rules).
*Tests:* `fault-tree --element FlightModes` no longer refuses and no longer names a flag that does not exist, **and the sentence it returns is asserted with `0 \`#exceptional\` state(s)`, measured, not `1`**; a **`ModelFactory`-built machine carrying one `#exceptional` state** is the fixture that asserts the `1` spelling and its plural, so the number in the sentence is pinned from a model that has one rather than from the flagship that does not — the same discipline commits 6, 8, 9 and 16 already use for their dwell fixtures; **the new 2-row clause pinned in `cli-reference.test.ts`'s fault-tree block, and the run that returns exit 2 asserted to match the sentence the constant publishes**; the census reads 0 across the corpus; **no empty cut-set list is ever printed over a machine**; **`npm run typecheck` green with `behaviourLaneRefusal` gone from both barrels**, which is the assertion the draft's Files list would have failed; **and the routing predicate keeps its coverage across the deletion — the new dispatch is asserted to be taken for a `StateUsage` and not for a `PartUsage`**, which is what the two re-homed `isBehaviouralElement` assertions become.
*Gate proves:* the gate for candidate 8 is a number the tool records, the dead pointer is gone rather than re-pointed, and a deleted export takes its barrels, **both** its campaign cases — the one that imported it and the one that only asserted its printed sentence — **and its hand-pasted transcript** with it.
*Guards moved:* **`test/campaign/verification.test.ts` — DELETED, a recorded decision and not a green diff, EXCEPT its last two assertions.** The refusal it asserts no longer exists and its `fallback === null` branch has no successor; but its last two assertions — `isBehaviouralElement({eClass:'StateUsage'})` is `true`, `… 'PartUsage'` is `false` — are not about the refusal at all, and `isBehaviouralElement` is **not** deleted by this commit — it survives in `fault-tree.ts` and in both barrels, and it becomes **more** load-bearing here, because `scripts/sysprose.ts` (`if (el !== undefined && isBehaviouralElement(el))`) is now the predicate that routes a machine into the new behavioural answer instead of into a refusal. Deleting the block wholesale would take the only test of that predicate with it: a regression making it return `false` for a `StateUsage` would send a machine down the contract-level path — the empty-cut-set-list outcome this commit exists to prevent — with `npm test` green, and with `noUnusedLocals: false` and no `--max-warnings` on lint, the orphaned :88 import would pass both gates too. **So the two assertions move into the new machine-answer test** (or into a small `it('the predicate that routes a machine into the behavioural lane')`), and the :88 import is dropped only if they land in a different file. · **`test/campaign/cli.sysprose.test.ts` — a deliberate re-record**, two substring assertions replaced, the exit code and the `not.toContain('cut set')` kept. · **`docs/USER-GUIDE.md`'s hand-pasted refusal transcript — re-pasted and added to the claims list**, found by the sentence, not the line. · `FAULT_TREE_EXIT_CODES`' 2 row (the replacement quoted in §2.1) and its `cli-reference.test.ts` pin.
*Depends on:* 5

**Commit 22 — `feat(vocab): #failureMode`** — §3.8 · **gated on 21's census**
*Status (measured at `510793c`, 2026-09-16):* HELD — 21's census reads 0.
*Files:* CHANGE `verification-vocabulary.ts` (a sixth definition, the tag; the doc-string count five → six), **`docs/USER-GUIDE.md` — the verbatim paste of the package text, found by grepping for `SYSPROSE_VERIFICATION_LIBRARY`, for the same reason as commit 17: `user-guide.test.ts` pins it and `npm test` goes red without the re-paste**, `keywords.ts`, `CONFORMANCE.md` §8.6.
*Tests:* commit 4's ratchet over six definitions; the parse/round-trip/coexistence list; **without the import it is `verification/keyword-names-nothing`**, asserted, so no example omits the import; `contracts --keywords` inventories it as sysprose vocabulary.
*Depends on:* 4, 21

**Commit 23 — `feat(fault-tree): behavioural cut sets by failure-mode injection`** — §3.8
*Status (measured at `510793c`, 2026-09-16):* HELD — 21's census reads 0.
*Files:* ADD `src/semantics/mc/injection.ts`. CHANGE `fault-tree.ts` (`judgeTarget` parameterised over a query function so the enumeration, pruning, `undecidedSets` and three-valued `singlePointOfFailure` are **not transcribed**; `lane` on every group), `patterns.ts` (the `cover` query over a seeded store), `sysprose-spec.ts` (**`FAULT_TREE_EXIT_CODES` does NOT move here — commit 21 already replaced the 2 row's state-machine clause, and a test asserts the constant is byte-identical across commits 21 and 23**), `publishable.ts` (**register A13 with `walkRequires: 'walkIsExact'` and `alsoRequires: ['evaluated on every injected walk', 'every order-≤N query decided']`, and witness row W6 — `kind: 'existential'`, `ridesOn: 'A13'`**), `diagnostic-codes.ts` (+1), ADD an example carrying `#failureMode` (**never touching the shipped examples, whose counts are pinned**), **`docs/CONFORMANCE.md` — *"over **6 shipped example models**"* → 7**, `USER-GUIDE.md`, `CONFORMANCE.md`; REGEN both generated docs. **`docs-counts.test.ts` needs no edit and the draft was wrong to list one:** `exampleCount` is already derived — `readdirSync(root('examples'), …).filter(e => e.isFile() && e.name.endsWith('.sysml')).length`, consumed as `actual: () => exampleCount` — so the count moves by itself. The figure that actually moves is **prose**, pinned by the `example-model count in the command-line surface row` CLAIM (`/\*\*(\d+)\s+shipped\s+example\s+models\*\*/`), and naming the test file rather than the document points the implementer at a file with nothing to change while leaving the one edit that keeps `docs-counts` green unexplained. The `22 subcommands` figure at `CONFORMANCE.md` and `README.md` stays put, correctly.
*Tests:* the §3.8 list, including the **`assign`-clears-a-flag refusal**, the two-world sentence, and **the three gate refusals over the injected machine — the timed variant (clause b), a triggered variant (clause c), and a variant whose guard reads an attribute with no declared value that is NOT one of the `#failureMode` flags (clause d)**. The last needs saying because the injection substrate *is* the store: a `#failureMode attribute navFail : Boolean = false;` carries a literal and never enters `undeterminedGuards`, so clause (d) here fires only on some *other* unbound attribute the guards read — which is exactly the model where `no cut set` would be an absence over a graph the walk did not have.
*Gate proves:* a behavioural cut set uses the same enumeration discipline as a contract one, its two stated limits print every time, permanence is enforced rather than assumed, and the two lanes are never mixed in one group.
*Depends on:* 22, 6

**Commit 24 — `docs+app: the honesty pass, and every number re-measured`**
*Status (measured at `510793c`, 2026-09-16):* this commit — §8.4.
*Files:* CHANGE `src/ui/panels/Properties.tsx` and `diagram/contracts-table.ts` (the inherited-clause and trap chips), `USER-GUIDE.md`'s verdict table (claim → engine → exact condition → exit code, now six claim words), `CONFORMANCE.md`, `FEATURE-PARITY.md`, `AGENT-AUTHORING-CAMPAIGN.md`, `docs-counts.test.ts`.
*Tests:* every reserved form added in commit 4 re-asserted against the shipped strings; `docs-counts` green with **every number measured in this commit**. **Plus `npm run test:e2e`** — both files above are inside the e2e rule's own scope (`src/ui/**`, `src/diagram/**`), so the per-commit convention's parenthetical reads *"commits 12 and 24"* and this line says so rather than leaving the closing commit as the one place two UI changes ship with the suite unrun.
*Depends on:* every commit that shipped.

---

## 5. Verification of the verifier — how each new claim is itself checked

Three mechanisms, and every new claim in §3 is covered by at least two — plus **(d)**, which is not a fourth mechanism but the measurement that says what the other three are worth on the models that actually exist.

**(a) The two registers are executable, and so is the polarity rule.** `ABSENCE_CLAIMS` is data, and `semantics.mc.publishable.test.ts` asserts by reflection that every row's producer is unreachable unless its condition holds. Adding a seventeenth absence claim without a condition is a red test — and the sixteenth, **A0**, is the one the fourth review found shipping ungated and the fifth found already closed: `verification/deadlock` is gated on the guards alone at `dc6662c` (`c929278`), so A0's value here is that a shipped absence claim is now **in the register** with its `producedBy` pointing at that gate, rather than that this plan repairs it. The headline for §5(a) is therefore *sixteen registered claims*, not *a sixteenth defect*. **And every row carries a polarity — one of four values, with a `polarityNote` — under the assertion that no `'increasing'` or `'mixed'` row reads `decreasingOk` unless its `alsoRequires` covers the mechanism its note names** — which is what makes §2.3's argument a check rather than a paragraph, and which is the mechanism that would have caught A6/A7 across the polarity flip. The two-valued version of that column was itself a defect one register down: six of the fifteen absence rows hold a value it could not express, and A0 could only have been made to type by stating the opposite of the paragraph that justifies it. This is hard constraint 1 made mechanical rather than reviewed. **After the third and fourth reviews the reflection test asserts four more things, and every one of them is there because a reviewer found the thing it checks:** that **`walkRequires`** takes one of exactly **four** values — `decreasingOk`, `walkIsExact`, `relationIsTheMachines`, or `null` for a claim that is not about a walk — so a per-mechanism conjunction cannot re-enter one row at a time, which is how the last two rounds of this defect arrived; that **`alsoRequires` names no member of the bound family on any row**, which is where a bound would otherwise creep back in as a conjunct; that **every `existential` witness row reads `relationIsTheMachines` and no bound**, which is what keeps §5(a) and commit 6's bound-frontier test from being mutually unsatisfiable; and that **every `maximality` witness row reads `walkIsExact`** — W3 and W4, the two rows whose claim is *this cycle has no exit* / *this run has no successor*, which a bound and an undecided guard both invent. **The draft asserted the third of those unscoped over all six witness rows while writing a bound condition into two of them**, so the register as tabled satisfied neither the test nor the rule it was written from — a defect one register down from the one it was written to prevent. Without the scoping the likely repair on landing is to weaken the reflection test, and then this mechanism covers nothing while still being counted. **`WITNESS_CLAIMS` is the second register and the second review's correction:** a refutation and a named avoiding cycle are *positive* claims over the retained relation, monotone-increasing in exactly the direction the time over-approximation falsifies, and the draft left all six of them — `covered`'s trace, a trap's `entry` path, `potential`'s cycle, 5a's `fail`, 5b's lasso, a published cut set — to prose, so §5(a)'s own sentence *"the polarity rule is machine-checked"* was false of every witness this plan prints. The reflection test runs over both tables, and the six witness rows are the reason §3.1's two `covered` rows now partition instead of leaving a hole an implementer resolves by taste.

**(b) Each claim has a fixture whose answer is known by construction**, and — for the three that can invent a finding — a **named negative test** that pins the wrong answer so the regression has a name in the suite:

| Claim | Positive fixture | The negative test that names the trap |
|---|---|---|
| the retained relation | 5 edges / 4 nodes on `FlightModes`, 4/3 on `vehicle`, 2/2 on `views-tour` | recording at the admission point yields 4 nodes / 3 edges — pinned as the wrong answer |
| `openFrontier` / `acyclic` | `--max-configs 2` on `uav-isr` ⇒ `openFrontier: true` | the unresolved-endpoint fixture: `configs 0, exhaustive false, boundHit 'none'` ⇒ `acyclic: null`. `acyclic: true` and `openFrontier: false` are pinned as the wrong answers, and `openFrontier === (boundHit !== 'none')` is named as the assertion that would pin the bug. **And the two-state trapguard file — exhaustive, `boundHit 'none'`, one dead transition — ⇒ `acyclic: null`, with `acyclic: true` pinned as the wrong answer**: the field reads `null` on `!walkIsExact` and not merely on `openFrontier`, or lane G's release gate can be flipped by a machine that is acyclic only because a guard was unbound |
| **the exactness gate's clause (b)** | the two-dwell fixture: `timedTransitions` and `timedLabels` both non-empty | **the numeric-`attrs.after` machine — three dwell transitions, `timedLabels` EMPTY, `bounds.alphabet` `[]` — ⇒ `walkIsExact: false`, `failedClause: 'time'`.** `walkIsExact: true` is pinned as the wrong answer, and with it `recoverable` at exit 0 and *"no component of this walk is inescapable beyond its endings"* on a machine whose `{failsafe, failsafeHold}` no run leaves |
| **`verification/deadlock`** (A0) | the two `off -> on` fixtures and `SuccMix::Ctrl` keep their rows byte-identically — none of the three carries a guard | **the machine with an undecidable guard in one region and a fully-decided sink in another** — the fixture A0's leaf-wise conjunct needs and no earlier revision named. Today the whole array is emptied and the decided sink's row is lost; after A0 only the undecided leaf is withheld. The trapguard file cannot serve here: at `dc6662c` `c929278`'s walk-wise gate already empties it (measured `"deadlocks": []`, `verification/guard-undetermined` in its place), so asserting A0 on that file passes without the leaf-wise conjunct existing |
| trap | the trap probe (completion-driven, so the gate holds) | the mission DAG, the sink, and all three shipped machines produce **no** row; **the three gate fixtures each suppress the list, one per mechanism, and two are ordinary `.sysml` files** — the preempted-dwell machine (a `trap`-free report *plus* `recoverable` pinned as the wrong pair), the **latch** file (*"no component of this walk is inescapable beyond its endings … 1 whole-graph component was exempted"* pinned as the wrong answer), and the **trapguard** file (`trap — … {degradedA, degradedB}` pinned as the wrong answer, with its **`= false`** variant asserting the row IS published and its `= true` variant asserting the exemption-3 no-trap sentence — three variants, because `= true` retains the escape edge and is exempted, not trapped). **The latch machine has moved from the positive column to the negative one**, which is the feature's real narrowing |
| the no-trap sentence | the mission DAG (1 ending exempted), the sink (1 deadlock exempted) | *"every reachable configuration lies in one component"* — false on the DAG's four trivial SCCs, and self-contradictory beside the sink's deadlock row |
| `not covered` | the sealed probe | at `--max-configs <depth−1>` it is `inconclusive`, not `not-covered` — **the bound is the witness depth, measured, not 1**; **the unset-guard fixture is `not covered` with the store named and exit 2 under `--cover-required`, never exit 1** |
| `covered` | the reachable probe, witness at depth *d*, asserted at `--max-configs d` | `--max-configs d−1` ⇒ `inconclusive` (measured: rc=2 at 1 **and 2** for a 3-step witness on `uav-isr`); `absence` on the same two machines still gives rc 1 / rc 0; **the two-dwell fixture prints the walk-admits wording and never a bare `covered`**; **the `abort`-then-dwell fixture (`timedTransitions` non-empty, witness crossed none of them) prints the BARE wording and never the walk-admits one — the hole the draft's two rows left, now W1** |
| `guaranteed` / `potential` | a DAG, a sink | the `latch` machine is `not decided`; **the avoiding-cycle-behind-a-violation machine is `guaranteed`, not `potential`**; **`nominal→hazard`, `hazard→hazard` is `guaranteed`, not `potential`**; a `fires` atom is `not decided`; **an `expression` atom is `not decided`, with `potential — some run avoids it: the cycle …` pinned as the wrong answer on a machine where every run sets `mode = 3`**; **the dwell-cycle machine is `not decided` at row 6, with the named cycle `nominal → hold → nominal` pinned as the wrong answer and `FairnessAssumption` asserted absent** |
| 5a's `fail` (the refuting run) | the dead-ending acyclic variant | **`after(5) → done` before `after(60) → stuck` is row 3's `inconclusive`, NOT `fail` at exit 1** — the W4 regression, on a machine where `enabled[0]` reaches `done` on every run; **and an acyclic machine whose only dead end is reached across an undecided guard is row 3b's `inconclusive`, not `fail`** — the store makes a configuration look terminal, which is what a maximal-run refutation is entirely about |
| `recoverable` | `uav-isr` | the trap probe reports **4**, not 2; the opening configuration is not listed; **`p=fires T` is `verification/malformed-property`, never `verification/refuted` at exit 1**; **`p=node degraded` on the composite fixture agrees with `absence`'s reading of the same atom — `recoverable` at exit 0 there is pinned as the wrong answer**; and the three gate fixtures each refuse — the preempted-dwell machine is `inconclusive` not `recoverable`; the **latch** file is `inconclusive` with **`recoverable`, exit 0** pinned as the wrong answer; the **trapguard** file is `inconclusive` with **`not recoverable … verification/refuted`, exit 1** pinned as the wrong answer, the only gate fixture whose wrong answer is a refutation |
| `current within scope` | `txPower` fires nothing | `powerCap` marks a proof stale whose core it never touches |
| `--why` | `uav-power-budget` 24 → 9 | the three-reasons fixture prints the sufficiency caveat |
| `no fair cycle` **and no finite maximal run** | the cyclic-fair fixture | the non-conforming assumption prints **no** liveness verdict; **a lasso whose cycle is built entirely from `after(n)` edges is `inconclusive`, never `refuted under fairness` at exit 1** (W5); **`idle ⇄ busy` + `busy → done` + `idle → parked` with `parked` a dead end is a REFUTATION over the finite-maximal-run class — `holds under fairness … no fair cycle avoids \`state done\`` at exit 0 is pinned as the wrong answer** (R3-12), and §5(d) records that this shape exists in the fixture corpus and in none of the three examples, so the member has to be built rather than borrowed |
| the behaviour lane's 0 row | three discharge shapes after commit 16 | **four after commit 18** — the fair pass discharges under none of the three, so `check-behaviour <cyclic fair model>` exiting 0 under the unedited sentence is pinned as the wrong answer, and commit 18's byte-identity assertion is narrowed to the 1 and 2 rows rather than deleted |
| the semantic profile | six fields when this was written; seven since `behaviour-rest` S2 (`exits`, §8.13) | **seven after commit 16 — eight, since `exits`; see the note under commit 16** — the three exact arrays and the guide's *"six things"* re-recorded, `reach`'s payload moving in a liveness commit, named in the commit rather than found on landing. **And `CONFORMANCE.md`:855 and :939, which state the arity in prose twice and are protected by no test at all**: after commit 16 both sentences are false in the one document readers treat as measured, and nothing reddens — which is why they are in the commit's Guards-moved list and why the optional `docs-counts` CLAIM over *"the N-field semantic profile"* is recommended |
| `no cut set` | the redundant variant | one undecided order-1 query ⇒ `singlePointOfFailure` null; **the timed variant publishes no cut set AND no `no cut set`**, and so do the triggered variant and the undecided-guard variant — the last being the one that matters most here, because the injection substrate *is* the store and an unbound attribute the guards read manufactures `no cut set` directly |
| `no simulation relation` | the probe pair | either walk fails **`walkIsExact`, on either machine, on any of its four clauses** ⇒ inconclusive; exit **2 under the new clause**, never exit 2 under *"states no chain the `--via` family can read"*. (The draft had this row twice, once naming only exhaustiveness; the weaker copy is deleted) |
| the `FairnessAssumption` carrier | the delimited cell, `npm run check` 0 errors | **the repeated-cell spelling FAILS with two `validation/duplicate-name` errors, rc=1** — pinned so the rejected spelling has a name in the suite |

**(c) The sentence guards — and this claim is true only because commit 4 changes `negated()` AND scopes the forms, both of which were measured.** Commit 4 widens `claims.test.ts` to this plan's vocabulary before any of it can be printed, and commit 24 re-asserts every form against the shipped strings. Every new verdict string lives in `.ts`, which the guard already scans. **The guard as shipped cannot reserve a negative phrase at all** — `negated()` (:100-102) defuses any match whose span contains `no`/`not`/`never`, measured at 0 hits for `no cut set`, `not covered` and `no simulation relation` — which is why `negativeIsTheClaim` is in commit 4 and not in the closing pass. **And once that change is in place, the bare phrases the draft promised do not measure 0, which is the second correction:** executed over the 698-file scan set, `no cut set` reads **23**, `not covered` **3** and `recoverable` **2**, and nine of the 23 are in `src/semantics/fault-tree.ts` with two of those being the command's own honest bounded verdict. So commit 4 reserves the **sentence** rather than the phrase — the five scoped forms of §2.6's table, each measured at **0** and each asserted to fire on its planted sentence — and this section's opening count survives with its division stated plainly rather than implied: for the five new pieces of vocabulary, mechanism (c) covers the **prose sentence a reader would quote** (*"the machine is recoverable"*, *"this design has no cut set"*, *"the design is not covered"* all go red after commit 4), while the **verdict strings** — which carry no subject and are bounded by construction — are covered by (a) the register and (b) the byte-identical fixture. Two mechanisms each, and neither is the one that was quietly assumed.

**(d) The exactness survey — every state machine in the tree, RE-MEASURED at `dc6662c`, and the corpus has changed under it.** §2.3's collapse is only honest if somebody has counted what it refuses, and the honest answer moved between revisions: `c929278` and `a66ba1f` each landed a fixture model, and one of them is the first machine in this repository that carries a guard. Re-taken with `npm run sysprose -- reach <file>` over the complete population: `grep -rl "state def" --include=*.sysml` outside `node_modules` finds **10 files**. Three examples carry a machine (`uav-isr`, `vehicle`, `views-tour`); `contract-authoring-prompts`, `uav-isr-verification` and `uav-power-budget` report `"machines": []`. Under `test/fixtures/` there are now five: the two agent-authoring pairs (`L2-bare-transition-arrow`, `L3-unresolved-transition-end`) and **three new verification models** — `guard-undetermined.sysml`, `succession-mixed.sysml` and `succession-only.sysml`. That is **11 analysable machines**, plus `L2-bare-transition-arrow/input.sysml`, which does not parse (`ok:false`, `parse/bare-transition-arrow`, rc=1, no machine record), plus `succession-only.sysml`, which declares a `state def` owning only a succession and is therefore **not one of this tool's machines at all** — `stateMachinesIn` reads *directly owns a `TransitionUsage`* — so `reach` prints `0 state machine(s)` and makes no absence claim about it. That file is itself a fixture for the reading, not an omission.

| # | Machine | File | configs / depth | qualification | `alphabet` | dwell | nondet. rows | guard | **`walkIsExact`** |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `UAVSurveillanceSystem::FlightModes` | `examples/uav-isr.sysml` | 4 / 3 | `exhaustive` | `[]` | no | **1** — at `…::autonomous`, `event=""`, enabled `→manual` and `→failsafe`, taken `→manual` | none | **holds** |
| 2 | `VehicleModel::VehicleStates` | `examples/vehicle.sysml` | 3 / 2 | `exhaustive` | `[]` | no | **1** — at `…::idling`, `event=""`, enabled `→moving` and `→off`, taken `→moving` | none | **holds** |
| 3 | `DroneDemo::FlightModes` | `examples/views-tour.sysml` | 2 / 1 | `exhaustive` | `[]` | no | 0 | none | **holds** |
| 4 | `P::M` | `…/L2-bare-transition-arrow/fixed.sysml` | 2 / 1 | `exhaustive` | `[]` | no | 0 | none | **holds** |
| 5 | `P::M` | `…/L3-unresolved-transition-end/fixed.sysml` | 2 / 1 | `exhaustive` | `[]` | no | 0 | none | **holds** |
| 6 | `P::M` | `…/L3-unresolved-transition-end/input.sysml` | **0 / 0** | `not explored — transition-without-endpoints` | `[]` | no | 0 | none | **fails**, on `seenWhole` alone |
| **7** | **`GuardProbe::Ctrl::Modes`** | `…/verification/models/guard-undetermined.sysml` | **1 / 0** | **`undetermined … — 1 guard(s) the walk could not evaluate; the unreachable, dead and no-way-out lists are WITHHELD`** | `[]` | no | 0 | **`if mode == 3` over an unvalued `mode`** | **fails, on clause (d)** — the first machine in the tree that does |
| 8 | `GuardProbe::Decided::Modes` | same file | 1 / 0 | `exhaustive` | `[]` | no | 0 | `if mode == 3` over `mode = 4` — **decided false** | **holds** |
| 9 | `GuardProbe::Fires::Modes` | same file | 2 / 1 | `exhaustive` | `[]` | no | 0 | `if mode == 3` over `mode = 3` — **decided true** | **holds** |
| 10 | `SuccMix::Ctrl::Modes` | `…/verification/models/succession-mixed.sysml` | 3 / 2 | `exhaustive` | `[]` | no | 0 | none | **holds** |
| 11 | `SuccMix::Loop::Modes` | same file | 2 / 1 | `exhaustive` | `[]` | no | 0 | none | **holds** |
| — | *(no machine — parse error)* | `…/L2-bare-transition-arrow/input.sysml` | — | — | — | — | — | — | — |
| — | *(no machine — owns no `TransitionUsage`)* | `…/verification/models/succession-only.sysml` | — | `0 state machine(s)` | — | — | — | — | — |

Supporting figures, re-measured: 1 — 4/4 reachable, 5/5 fired, `deadlocks []`, rc 0 · 2 — 3/3, 4/4, `[]`, 0 · 3 — 2/2, 2/2, `[]`, 0 · 4 — 2/2, 1/1, `deadlocks ["on"]` 1 step, 0 · 5 — 2/2, 1/1, `deadlocks ["running"]` 1 step, 0 · 6 — 1/0 reachable, 0/0 fired, `suppressed` **true**, rc 0 · **7 — 1 of 2 reachable, `0 of 1 transition(s) fired, dead withheld`, `suppressed true`, one `verification/guard-undetermined`, rc 0** · 8 — 1 of 2 reachable, `0 of 1 fired, 1 dead`, and it raises `verification/unreachable-state` **and** `verification/dead-transition`, both correct · 9 — 2/2, 1/1, nothing absent · **10 — 3/3 reachable, `2 of 2 transition(s) fired` where one of the two is a `first active then done;` SUCCESSION, and one `verification/deadlock` at `done`, which is a genuine, fully-decided sink** · 11 — 2/2, 2/2, nothing absent, its succession closing the cycle. Machines 1 and 2 each emit one `verification/nondeterministic-choice`; machine 6 emits one `verification/behaviour-unsupported-construct`. Every invocation exits 0 except the unparseable L2 input (rc=1).

**How the gate columns were established, since the JSON does not state them directly — and what has changed since the last revision.** `machineAlphabet` puts `after(n)` spellings *into* the alphabet by design, so a dwell written as a trigger would be visible as an alphabet member; `bounds.alphabet` is `[]` on **all eleven** and `grep -c 'after('` is **0** in every source file. The other producer of a dwell — a numeric `attrs.after`, which contributes no label at all — cannot appear in a `.sysml` file by construction: there is no `after` token in the grammar and no `attrs.after` write anywhere in `map-to-model.ts` (correction 22). So **clause (b) remains satisfied vacuously everywhere, in both spellings, and remains unfalsifiable by the corpus.** `grep -c accept` is **0** everywhere and every transition is a completion transition (`event: ""` in the nondeterminism rows confirms it), so **clause (c) is satisfied everywhere and is also unfalsifiable.** **Clause (d) is the one that changed.** `guard-undetermined.sysml` carries three guarded machines — one undecidable, one decided false, one decided true — so the corpus now contains a real instance of the shape, a real control for over-firing in each direction, and a machine on which `walkIsExact` genuinely fails. The claim *"not one transition in this repository carries a guard"*, which earlier revisions of this plan leaned on in five places, is **false at `dc6662c`** and has been removed from all of them. **And the element-set half is exercised too**: `succession-mixed.sysml` walks a `first … then …` edge in the step relation and `succession-only.sysml` pins the *not a machine* reading beside it, so `census.unaccounted === 0` is a live assertion on real corpus files rather than a fixture-only one.

**This survey is not decoration and it is not a pass mark: it is the kill-measurement every feature that reads the gate is retired on, and each census row below cites it by name.** Said plainly, and not implied: **the corpus does not exercise clauses (b), (c) or (d) at all** — no `after(n)`, no `accept`, no guard in any `.sysml` file in the tree — so no shipped model can falsify them, and no run of the shipped examples is evidence that they behave correctly. What follows is what the survey says, and two of the three are uncomfortable.

1. **The gate is free on the shipped corpus, and that is still most of its weakness.** Nine of eleven machines are exact; the two that are not — the unresolved-endpoint fixture and `GuardProbe::Ctrl` — **already report `suppressed: true` today**, one on the unsupported construct and one on the guard clause `c929278` shipped. So `walkIsExact` suppresses nothing the shipped `suppressed` flag does not already suppress, and every increasing claim (A6, A7, A8, A10, A11, A12, A13, W1–W6) publishes on every machine in the tree. That is the same conclusion as before; what has changed is that the sample now contains a machine the gate refuses for a reason other than *nothing was walked*.
2. **The shipped conjunction is doing most of the work, and clause (d) is no longer fixture-only.** `const publishable` in `reachOne` is `walk.exhaustive && alphabetOffered && walk.unsupported.length === 0 && guardsDecided`; on this corpus `alphabetOffered` is vacuously true, and the shipped conjunction agrees with `seenWhole ∧ clause (d)` on all eleven machines. **The new content of `walkIsExact` is clauses (b) and (c), and those two remain unfalsifiable against the corpus** — 0 dwell transitions and 0 named triggers, everywhere, by construction for the first. Their `inconclusive` paths are exercised only by fixtures this plan invents: the latch machine (c), the preempted-dwell machine (b), and the **numeric-`attrs.after` machine** that clause (b) needed after its producer was corrected. Those three are **not optional colour; they are the only coverage those branches will ever get, and a commit that deletes one has deleted a clause** — §7 decision 14 says so to the reader rather than leaving it to be inferred. **Clause (d) is the exception and it is worth naming as a win:** `guard-undetermined.sysml` gives it a corpus witness plus two controls, so this plan's trapguard fixtures extend a real fixture family rather than inventing one. **The element-set half has corpus coverage too** — `succession-mixed.sysml` and `succession-only.sysml` — and it is the only part of exactness that does.
3. **The uncovered residue is real on two of the three flagship machines.** `nondeterministic = 1` on `FlightModes` (at `autonomous`) and on `VehicleStates` (at `idling`): the walk explores a declaration-order tie-break the simulator does not take (*"takes `autonomous -> manual` … and never `autonomous -> failsafe`"*). `walkIsExact` says nothing about it, which is why §2.4(d) prints. Separately, machines 4, 5 and **10** each have a **deadlock sink** (`on`, `running`, `SuccMix::Ctrl::Modes::done`, 1–2 steps) while all three shipped examples have `deadlocks: []` — so the finite-maximal-run class R3-12 found A11 failing to quantify over has **instances in the fixture corpus and none in the example corpus**. An `F p` fixture built from the shipped examples cannot exhibit that defect; commit 18's fourth trio member has to be built from the fixture shape, and §3.5b says so. **`SuccMix::Ctrl` is also the nearest thing the tree has to A0's missing fixture** — a genuine, fully-decided sink, carrying no guard — so the machine A0 needs is that shape with an undecidable guard added in a second region.

**And the census table — what each line owes its own retirement.** `mc-scope`'s standing rule, implemented rather than noted. Every row is a `--json` field inside an existing payload object, **and every row that reads the gate carries §5(d)'s survey as its measured baseline**, so the retirement question is asked against a number that already exists rather than against one the feature will supply later.

| Commit | Recorded, per run | The observation that retires the feature |
|---|---|---|
| 3 | `acyclic` (**three-valued, `null` on `!walkIsExact`**), `openFrontier`, `edges`, **`timedTransitions.size`**, `timedLabels.size`, **`alphabet.length`**, **`undeterminedGuards.length`** and the derived **`walkIsExact` / `failedClause`** per machine | `acyclic === true` stays 0 everywhere ⇒ 5a has no customer; stays true everywhere ⇒ 5b has none. **`walkIsExact` is the row the collapse adds, and §5(d) is its baseline: 5 of 6 machines exact, 0 of 6 refused, with clauses (b), (c) and (d) at 0, 0 and 0 across the whole tree.** Two readings, both actionable: if `failedClause` stays `null` on recorded runs, the gate costs nothing and its four fixtures are the only thing keeping it honest — which is a reason to protect them, not to drop the gate; if `failedClause` reads `'environment'` on most recorded machines, then lanes B, C and G answer only completion-driven designs and the population question is real. **`timedTransitions.size` is re-priced by correction 22 and no longer says what the draft said it says:** on any model a CLI command can load it is **0 by construction**, because `accept after(n)` is a parse error and `attrs.after` has no notation at all, so it cannot measure "how many machines in a user's corpus this plan can make an increasing-polarity claim about" and cannot retire lane C. What it measures is **SDK/API traffic** — machines built through `ModelFactory` or written with `model.create` — and the question it answers is *"does anything outside our own test suite build a timed machine?"*. If that stays 0 across recorded API runs, the time clause is a guard that costs nothing and protects a surface nobody uses; it is still not removable, because the SDK is supported and the hazard is real on it. **`timedLabels.size` is recorded beside it and retires nothing**: it exists to split the environment sentence from the time one, and the gap between the two numbers is itself the measurement — a machine where `timedTransitions` is non-empty and `timedLabels` is empty is the shape the draft's clause (b) could not see |
| 6 | `{atomKind, scope, coverUnreachedBehindUndefinedGuard}` per `cover` row | ≥80 % `state X × globally` ⇒ `reach` already answers them; retire in favour of a witness path in `reach`. **`coverUnreachedBehindUndefinedGuard` is correction 23's exposure as a number**: if most `not covered` answers turn out to be guards over attributes with no declared value, the honest fix is a `verification/unbound-guard-attribute` finding on the model rather than a cover verdict about the design — and post-`c929278` that finding half-exists as `verification/guard-undetermined`, so the census measures how much of the remaining exposure is `cover`-shaped. **Measured baseline from §5(d): 0 on the shipped examples**; `guard-undetermined.sysml` is the one corpus file that would make it non-zero, and it is a fixture rather than a design |
| 7 | `{guaranteed, potential, notDecided, refusedByGate}` | never separates anything ⇒ drop the annotation. **Measured baseline from §5(d): `refusedByGate` is `null` on every machine but `GuardProbe::Ctrl`, where it reads `'store'`**, and both modality values read the whole gate, so on this corpus the annotation costs nothing on any shipped example |
| 8 | `{sccs, bottomSccs, trapsAfterExemptions, exemptedAsEnding, exemptedAsDeadlock, exemptedAsCore, refusedByGate}` | three consecutive real models that are one component or a DAG into final states ⇒ drop it. **`refusedByGate` is the second, sharper measurement §5(d) makes necessary:** the intuitive trap — a mode you leave only by sending a trigger — is exactly the shape clause (c) refuses, and the draft's own second positive fixture (the latch machine) is now a refusal. If `refusedByGate` reads `'environment'` on most machines carrying a trap-shaped component, this feature answers only completion-driven designs and the honest question is whether that population exists. Measured baseline: **0 of 11** refused on `'environment'`, because no machine in the tree names a trigger at all |
| **9** | `{atomKind, targetConfigs, cannotReach, bottomSccOverlap, refusedByGate}` per `recovery` row | `cannotReach` is always 0 or the whole complement of the opening's component ⇒ `recovery` answers what commit 8's trap row already answers; retire the pattern and keep the structural report. Read together with row 8 at Checkpoint A. **`refusedByGate` replaces the draft's `timeSound`** and asks the wider question the collapse makes askable — which clause refuses, not just whether time does; measured baseline `null` on every machine but `GuardProbe::Ctrl`, so today the gate costs `recovery` nothing on the shipped examples and the corpus cannot say what it would cost anyone else |
| 10 | `{scriptAxioms, coreAxioms, footprintAxioms}` per obligation | core equals footprint everywhere ⇒ keep the display, never build commit 11 |
| 11 | `{wholeModelMoved, coreMoved, footprintMembershipMoved, axiomSetMoved, premisesMoved}` **per evidence record, per run** — *not* a stale rate over edits, which is longitudinal and cannot be a field in a payload that sees one model version (`sysml-check.ts`:141) | the five agree in >90 % of recorded runs ⇒ the extra digests earn nothing, and the one-directional schema commitment can be argued back on data instead of on memory. **`premisesMoved` is the third review's addition and it is measurable on the existing sweep before anything is built:** it is the only one of the five that reaches STEP 2, the check that separates `proved` from `vacuous`, and one measured edit (`>= 20.0 [V]` → `>= 200.0 [V]`) moves it while moving none of the other four |
| 12 | contracts inheriting clauses, **by edge family** | stays 0 ⇒ commit 13 never runs |
| 14 | parts declaring boundary ports **and** owning internal parts wired to them | stays 0 or degenerate ⇒ conditions 1 and 2 have no subject |
| **18** | `{strength, fairStates, fairTriggers, domainSize, continuable, safetyVerdictsMoved}` per run | `domainSize` stays 0, or `safetyVerdictsMoved` stays 0 while no liveness verdict is decided ⇒ **the declared assumption carries no information**, which is the second half of `docs/05` candidate 5's kill measurement and the number Checkpoint B is read against. Without this row commit 18 ships a permanent compatibility commitment with nothing to retire it on |
| 19 | state-machine `Refine` / `:>` pairs | stays 0 ⇒ commit 20 waits |
| 21 | `{machinesWithExceptionalStates, machinesWithFailureModeFlags, hazardsUnreachableFromTheContractLane}` — hazards that are a mode rather than a broken contract | stays 0 ⇒ the second vocabulary is not worth the commitment. **Measured baseline: 0 across the corpus** — `grep -rl "exceptional" --include=*.sysml` returns nothing — which is why commit 21's own verdict sentence carries the measured `0` and the `1` spelling lives on a factory fixture |
| **23** | `{failureModeFlags, exceptionalStates, ordersExplored, queriesDecided, queriesUndecided, cutSetsByOrder, singlePointOfFailure, refusedByGate}` per behavioural group | `machinesWithFailureModeFlags` stays 0 on recorded runs ⇒ the `#failureMode` tag is a permanent commitment nobody applied, and the lane retires with it. `queriesUndecided` non-zero on most runs ⇒ `singlePointOfFailure` is `null` on most of them and the report answers nothing an engineer can act on. **`refusedByGate` is the sharper one and §5(d) is its baseline: the injection substrate IS the store, so clause (d) is the clause most likely to fire here — and the corpus now has exactly one machine that fires it, `GuardProbe::Ctrl`, which is a fixture and not a design.** The draft's census table had no row for this commit and §3.8 had no Census subsection, so the last feature in the plan was the only one with nothing to retire it on |

*Measured at `510793c` (2026-09-16), per row: 3 — see §8.2 (nine of eleven exact, two refused; the commit-3 cell above that says "5 of 6" is the one §5(d) corrects); 6 — `{atomKind 'state', scope 'globally', coverUnreached 0, coverUnreachedBehindUndefinedGuard 0}`; 7 — `{value 'potential', failedClause null}`, avoiding cycle `manual → autonomous → manual`; 8 — `{sccs 1, bottomSccs 1, trapsAfterExemptions 0, exemptedAsCore 1, refusedByGate null}` on all three; 9 — `{atomKind 'state', targetConfigs 1, cannotReach 4, bottomSccOverlap 2, refusedByGate null}`; 10 — `{modelAxioms 10, footprintAxioms, scriptAxioms, coreAxioms}` = (4,4,4) (5,5,1) (1,1,1) (6,6,1) (6,6,1) (2,2,1) over six `proved` rows — Σ footprint 24 → Σ core 9; 11 — the five booleans exist in `src/api/evidence.ts` and the sweep values are quoted in `docs/CONFORMANCE.md` §8.2c; 12 — `{contractsWithInheritedClauses 0, byEdgeKind {Subclassification 0, FeatureTyping 0}, namedClausesMasked 0, anonymousClausesInherited 0}`; 14 — `partsWithBoundaryPortsAndInternalParts 0` (`parts 14`, `sameOwnerPortRelations 0`, `directedFeaturesInPortDefs 0`, `partsOwningBehaviour 0`, `userItemFlows 0`, `nonLibraryBindingClasses 0`, `connectorKindsOutsideTheWalk [BindingConnector, ItemFlow]`, `connectionsBetweenCountedPorts 9`, `portGraphAcyclic true`); 21 — `{machines 1, machinesWithExceptionalStates 0, machinesWithFailureModeFlags 0, hazardsUnreachableFromTheContractLane 0}`; 16, 19, 22 and 23 have no census, because they were not built (§8.1).*

Commits 6, 8 and 9 are the three that close a defect an engineer can hit today. **Everything from commit 13 onward is specified in full and gated on a number the tool now records**, which is the difference between a plan and a wish list.

---

## 6. Traps and non-goals

### 6.1 Non-goals, and the trigger for each

| Not built | Trigger that would change it |
|---|---|
| BMC / k-induction | commit 3's census stops reading `boundHit: 'none'` on a model that matters. Note the completeness threshold that would upgrade "no violation within k" to `proved` is as hard as the model-checking problem, which is why `certificate-import`'s rule — a bounded run never imports as proved — is right and stays |
| `guaranteed` on a triggered machine | commit 17's carrier, and only with the assumption printed on the same line |
| **any increasing claim on a triggered machine** — the gate's clause (c) | a carrier for *what the environment can supply*, which this engine does not have. `FairnessAssumption` is not it: fairness constrains which infinite runs count, not which triggers arrive. Until then the honest alphabet to be exact over is the empty one, and §5(d) records that every machine in this tree has one. **The trigger, when it comes, releases clause (c) for A6, A7, A8, A10, A11, A12, A13 and 5b's `fairTriggers` in one edit inside `Exactness`** — which is the property the collapse was built for |
| **any increasing claim over an unbound model parameter** — the gate's clause (d) | a way to say *this attribute is a free parameter and here is its domain*, so the walk can offer the guarded edge under an assumption instead of reading `undefined` as `false`. That is a modelling-language question, not an engine one, and it is where the `verification/unbound-guard-attribute` finding §5's commit-6 row contemplates would go |
| a `StateMap` carrier for candidate 6 | never — both carriers already exist and were measured |
| `verification/inherited-clause-not-read` | never — it fires on 0 of every model in the tree while costing a codes bump |
| an author-written dependency annotation for candidate 7 | never — it is the side of the axis `docs/05` rules out; the feature waits for models with internal structure behind boundary ports |
| `check-behaviour --from-keywords` | never — commit 21 gives the input a lane instead of building a flag to satisfy a message |
| BDDs and symbolic representation | rejected on **measured scale** — *an inference, not a book claim* (`docs/05`:295, and §5 item 3 is a page its author did not open). Revisit when commit 3's census stops reading `boundHit: 'none'` on a model that matters — the same observation the BMC row above names |
| partial-order reduction, CEGAR, nested DFS, symmetry reduction, timed / probabilistic / μ-calculus | `docs/05` §3 and §4, unchanged. (Nested DFS specifically: `docs/05` §3's reason holds — it is the on-the-fly answer to a product you cannot store, and this walk stores four configurations) |
| a per-index atom valuation in `ExploreResult` | it is what would let `recovery` and the modality accept `trigger`, `fires` and `expression` atoms (§3.2b). Revisit when commit 9's census shows users writing those kinds and being refused — the refusal is recorded, so the demand is a number |
| a grammar for `accept after(n)` | not in this plan, and not a hidden prerequisite either. `AcceptClause` takes a `QualifiedName` (`sysml.langium`:214-215) and the spelling is a parse error (correction 22), so a timed transition is API-only. Writing the grammar is a change to the notation with its own round-trip, serializer and conformance cost, and this plan does not spend it. **The time clause ships anyway** — the SDK builds these machines today, in both spellings — and it is exactly the apparatus a future grammar commit would otherwise have to add after the fact, on a corpus that had already been walked without it |
| reactive realizability, and the word | `docs/04` §6 non-goal 5, unchanged |

### 6.2 The traps, every one measured

1. **Recording the retained edge one line late** yields the BFS spanning tree — acyclic on every machine in the repository — and Tarjan over it names `{failsafe}` a bottom component on the flagship example. The two pruned edges on `FlightModes` are precisely the cycle-closing ones.
2. **Recording an edge whose target a bound dropped** creates a successor-free node, which Tarjan reads as a trap.
3. **Configuration hashes carry fresh UUIDs** — 114 characters on `FlightModes`. Intern to integers; never let one reach a report, a digest or a JSON payload.
4. **A bottom component containing the opening configuration is the whole reachable graph.** Without exemption 3, the trap row fires on all three shipped machines and calls the flagship's normal operating region inescapable.
5. **Endings are not traps**, and **a trivial bottom component with no self-loop is already `verification/deadlock`**. Both exemptions reuse `explore.ts`:639-640.
6. **The recovery target is a STATE; the nodes are CONFIGURATIONS.** `configStates[i].includes(p)`, never `leafOf() === p`, and never `walk.reachable`.
7. **`AG EF p` with `p` unreachable is refuted, not vacuous.**
8. **`search` returns at the first violation**, so `found.configs` was never a total and no absence claim may quote it.
9. **Exit 1 is one careless line away:** `absence` produces `fail` + `verification/refuted` + error, and `cover` reuses the identical monitor breach.
10. **A claim word in `PropertyClaim` and not in `counts`** leaves every bucket at zero with rows present, which falls through to exit **0**.
11. **A flag may not re-grade a code** — one severity per catalogue entry, asserted; `--cover-required` emits a second code.
12. **`guaranteed` on a triggered machine** calls `absence(locked)` guaranteed on the `latch` machine, because the walk's environment always offers `latch`.
13. **A modality read off the declaration-order tie-break** prints a claim about the simulator as a claim about the model.
14. **A refutation of `F p` from a truncated walk** is an absence claim wearing a witness's clothes: a bound-dropped configuration is indistinguishable from a terminal one.
15. **A universal liveness pass on a triggered machine** is a claim about an environment; the refutation direction is sound across environments and the pass direction is not.
16. **STEP 0 is global.** A per-proof staleness scope cannot see it, and `docs/05`'s MUST-NEVER list does not name it.
17. **z3's core names an arbitrary sufficient reason** — measured, the weakest of three, with the model's own value absent.
18. **Premises drop out of the core while remaining load-bearing** for the check that separates `proved` from `vacuous`.
19. **A `--why` display filtered to the `axiom:` prefix** drops the `side:` divisor condition, which shares its qualified name with an axiom.
20. **`effectiveFeatures` masks by bare `declaredName`, and the shipped clause idiom is anonymous** — so a specialize check can only ever pass on the syntax every model uses.
21. **`generalizationsOf` follows FeatureTyping too**, so an unqualified reading double-files every applied `requirement r : Def;`.
22. **`obligationDigest` collides on an inherited clause**, and fixing it moves every digest in the tree.
23. **`connectivity`'s port inventory counts constraint parameters as ports** (4 of 6 on `views-tour`), and `unconnectedPortUsages` reports 3 false danglers on `vehicle.sysml` through a definition-vs-instance enumeration defect.
24. **Direction must be read through `portFacets`**, never `attrs.direction` — net conjugation flips it, silently.
25. **`inout` satisfies both signature conditions through itself** unless self-dependency is excluded.
26. **There is no finite-run semantics in the engine.** 5a introduces one; that is a semantic commitment, not an algorithm.
27. **A fairness assumption can move a safety verdict**, and the check that says so is the same SCC pass.
28. **`propertiesOf`'s cell reader is last-wins**; a set-valued carrier copying it drops every constraint but the last.
29. **A fairness set naming transitions is unusable on the flagship model** — both transitions in its nondeterminism row are anonymous and render as the same qualified name.
30. **The two readings of a specialized machine differ** — 3 walked transitions vs 5 from `effectiveFeatures` — because masking is vacuous for anonymous features.
31. **Permanence is not self-enforcing:** guards read the store `assign` effects write.
32. **`reach`'s nominal absence rows contradict the injected walk**; every behavioural cut-set report says which world each claim belongs to.
33. **A keyword resolves only when its package is imported.** Without `import SysproseVerification::*;`, both `#failureMode` and the shipped `#exceptional` report `verification/keyword-names-nothing`.
34. **The guide's hand-pasted `reach` transcript is not machine-checked** — no `docs-counts` claim pins a `reach` number — so it rots silently; commit 8 adds it to the claims list. Find it by grepping `docs/USER-GUIDE.md` for `configuration(s) explored`.
35. **The campaign's exact `reach` diagnostics array is commit 2's trip-wire**, and `semantics.mc.reach.test.ts`'s `it('names the seven codes this engine can raise')` — SEVEN at `dc6662c`, and its title carries the number — is commit 8's, going to eight. Moving either is a deliberate re-record, never a fixup; and the code-set guard is found by its `it(...)` title, not by a line, because an earlier revision pointed one line block too high and would have had an implementer edit the profile-provenance loop instead.
36. **The claims guard is narrower than it looks** (§2.6): today it would not catch *"the machine is safe to enter failsafe"* or `guaranteed`. Commit 4 widens it before anything can print them.
37. **The claims guard cannot reserve a NEGATIVE phrase at all.** `negated()` defuses any match whose span contains `no`/`not`/`never`; executed, `no cut set`, `not covered` and `no simulation relation` each score **0 hits**. Commit 4 changes `negated()` itself, and measures the tree-wide hit count in the same commit.
38. **The walk's edge relation over-approximates time, and no bound sees it.** `machineAlphabet` includes `after(n)` labels, the walk offers them as named events and `matches` tests the dwell only on the `timeout` branch. Sound for A1/A2, which are monotone-decreasing; **unsound for every increasing claim and for every positive witness** — that is the polarity rule of §2.3 and clause (b) of the gate.
39. **The polarity of an absence claim is not a property of the lane, it is a property of the claim.** Reusing A1/A2's condition set for A6/A7 across the flip is the single defect that turns this lane into a liar, and no diagnostic fires when it does — not even `verification/nondeterministic-choice`, because two dwell transitions match different trigger strings.
40. **`openFrontier` is `!exhaustive`, not `boundHit !== 'none'`.** The unsupported-construct early return sets `exhaustive: false` with `boundHit: 'none'`, reachable from ordinary `.sysml` through an unresolved transition endpoint, and the naive spelling publishes `acyclic: true` over an empty relation.
41. **`base` sets `configs: found.configs` for every verdict branch** (`patterns.ts`:1189), so a row whose prose quotes the configuration-graph count publishes two unlabelled numbers unless the sentence names a field of its own.
42. **The severity of an emitted behaviour diagnostic comes from the CLAIM, not the code** (`patterns.ts`:1401), and the guard that is supposed to stop the drift compares two constants to the catalogue and never looks at an emitted diagnostic.
43. **`verification/vacuous` and `verification/vacuous-property` never coexist** — the loop substitutes or omits. Copying the "precedent" literally drops `verification/not-covered` under `--cover-required`.
44. **A `verification/*` code catalogued `error` or `warning` and not added to `VERIFICATION_ERROR_CODES` / `VERIFICATION_WARNING_CODES` turns `diagnostic-codes.test.ts` red on landing** — and a warning raised from `patterns.ts` has no set to join until one is exported.
45. **`SYSPROSE_VERIFICATION_LIBRARY` has THREE sites, not two:** the export, `semantics.keywords.test.ts`'s round-trip, and the verbatim paste in `docs/USER-GUIDE.md` that `user-guide.test.ts` pins with the message *"paste the export, do not retype it"* — grep the guide for `SYSPROSE_VERIFICATION_LIBRARY` to find it.
46. **A repeated same-named cell inside a metadata body is a `validation/duplicate-name` ERROR** (`rules.ts`:181), so a set-valued carrier spelled that way cannot appear in any model that passes `npm run check`. Measured on the draft's `FairnessAssumption`: two errors, rc=1.
47. **A witness at depth *d* needs `--max-configs ≥ d`:** the violation check runs on a successor that is only enqueued past the bound at `patterns.ts`:969, and `seen` starts holding the root. A `--max-configs 1` test written for a 2-step witness fails on landing.
48. **`relevantAxioms` is typed over unexported SMT-encoded types**, so "export it" is not a one-line change — and making it callable from a `ValidationRule` pulls the SMT encoder into the browser bundle through `src/ui/store.ts`.
49. **`check-behaviour` writes no evidence record**, so no flag it takes can be recorded in one without a new record kind through an `additionalProperties: false` schema.
50. **`CommandSpec.question` is rendered twice into the byte-pinned reference and hand-copied into README.md**:137, so a command whose question changes moves four places, not one.
51. **A decided negative with no bucket in its exit-code contract is published under a sentence that means something else** — `refinementExitCode` returns 2 for `refined + notRefined === 0`, and a decided "no simulation relation" lands there.
52. **A semantic profile that admits one run class and a verdict that prints another contradict each other in one output.** 5a's finite maximal run and 5b's lasso are two classes; the profile names both or the 1 row's *"a run this semantics admits"* is false of the lasso.
53. **`accept after(n)` DOES NOT PARSE** (correction 22). `AcceptClause` is `'accept' payload=QualifiedName`; measured, a file carrying it fails with `no-viable-alt` at the `(` and 8 errors, rc=1, and the escaped `accept 'after(5)'` is a *different trigger string* that `afterDuration` does not match. Every dwell fixture is built through the API; a `.sysml` one fails the corpus gate on landing and then asserts a failed time clause over a walk that never ran.
54. **A single publishability boolean cannot express a per-claim `walkRequires`.** One `ok` conjoining the increasing side's conditions turns A1 and A2 — monotone-decreasing, shipped, and sound under the over-approximation — into suppressions on every timed machine, empties a true `verification/unreachable-state` finding, and prints *"a trigger the machine names was never offered"* when every trigger was offered. Two conjunctions, selected by the register's polarity column.
55. **A refutation is a positive claim over the retained relation.** The existence of a `p`-free finite maximal run (5a's `fail`) and of a fair lasso (5b's) are both monotone-**increasing**, and both spend exit 1. The transfer argument that licenses ignoring the environment — any prefix of a `p`-free run is `p`-free — is about a **withheld trigger**; under a preempted dwell the interpreter does not stall, it takes a different edge, and that edge may satisfy the property.
56. **`bounds.alphabet` contains every `after(n)` label by design**, so `alphabet.length > 0` is not *"this machine names triggers"*. A machine whose only labelled transitions are dwells would be told it names triggers and sent to `FairnessAssumption` for a hazard that is not a fairness question — and, in 5b, a dwell counted as a `fairTrigger` would inflate the `domainSize` the carrier is retired on. Split by `alphabet ∖ timedLabels`.
57. **`SEMANTIC_PROFILE` is ONE constant rendered into TWO reports** (`patterns.ts`:1416 and `explore.ts`:916). A field added for liveness changes `reach`'s text and JSON and breaks three exact six-element arrays plus the guide's *"six things"* prose.
58. **Moving a refusal from before the walk to after it flips an already-passing test on an ACYCLIC TRIGGERED machine** — `buildChain()`, `semantics.mc.patterns.test.ts`:410-431. That is the one shape a promise of *"byte-identical on every cyclic machine in the corpus"* does not cover, and `toContain('fairness')` is case-sensitive against a sentence that carries `FairnessAssumption`.
59. **`seedStore` fills the store from declared LITERAL values only**, so a guard over an attribute with no value evaluates `undefined` and its edge is never offered. Until `c929278` that happened on a walk where every publishability condition held; the fifth conjunct now withholds the decreasing lists and raises `verification/guard-undetermined`, and the increasing side is clause (d) of the gate. **Two things follow that are easy to get wrong.** The shipped predicate is *the guard was consulted and decided nothing*, which is WIDER than *no declared value* — `not mode` over a fully valued `mode` is undetermined — so a clause written to the narrow reading goes green on a missing edge. And the parameter that decided the answer is still the one the bounds line does not name; the store clause this plan appends to `boundsSentence` is a **disclosure** of the common case, not a restatement of the predicate.
60. **A diagnostic's published `when` enumerates its causes exhaustively.** `verification/malformed-property`:830 spells six pattern names and closes the list; adding `cover` and `recovery` to the catalogue, or a new refusal cause, publishes a false explanation to the very user who just hit the code — plus a hint telling them to rewrite it as a pattern that is no longer the alternative.
61. **One edit assigned to two commits, where one of them is HELD behind the other's census, ships a false `--help` indefinitely.** And a *removal* where a *replacement* is owed leaves the most common cause of an exit unpublished.
62. **Two sections stating opposite gates for one restriction** — §3.R accepting `expression` while §3.2b, §6.1 and decision 12 refuse it — is not a documentation defect. Whichever is implemented, the other section's verdict table is a lie about the shipped tool.
63. **Two verdict rows whose conditions do not partition** leave the implementer to pick the sentence by taste, with no test that can go red either way. §3.1's two `covered` rows and §3.R's `potential`-vs-`alphabet` overlap were both this shape; the fix is a disjunction in one case and a stated dispatch order in the other.
64. **The walk's edge relation over-approximates the ENVIRONMENT, and no bound and no time condition sees it.** Every trigger in the alphabet is offered wherever the walk takes an event. Measured on a clean-loading `.sysml` file — `transition locked accept unlatch then nominal;` — the walk is exhaustive with an empty `timedLabels`, so every condition the first two reviews produced holds, and the tool publishes *"no component of this walk is inescapable"* and `recoverable` at exit 0 about a mode nothing leaves unless an operator acts.
65. **The walk's edge relation UNDER-approximates through the store**, and that direction manufactures a refutation rather than a pass: on the trapguard file the tool prints a `trap` row and `not recoverable … verification/refuted` at **exit 1** on a design whose model states the escape. A gate written only against over-approximation misses it by construction.
66. **Enumerating one publishability condition per mechanism is the defect, not the fix — and the fifth mechanism arrived on schedule to prove it.** Five mechanisms in five review rounds, each invisible to the condition set built for the last one, and nothing bounds the number. The fifth was an edge METACLASS missing from the step relation, and it falsified both polarities at once. The answer is not a fifth clause: `edgeCensus` counts the element set **without asking the walk** and refuses the machine on anything it cannot account for, so a sixth mechanism of that kind costs nothing at all, and a sixth of the *offering* kind costs one clause inside `Exactness` and no register row, no verdict table and no commit.
67. **A bound condition on a WITNESS row is unsatisfiable against the plan's own tests.** `covered` stands on a partial walk by design (§2.1, §3.1) and measured `--max-configs 3` on a 3-step witness prints `partial under {…}` and still publishes; an **existential** witness row that reads `seenWhole` or a product-search condition makes the reflection test and the bound-frontier test mutually exclusive, and the cheap repair hollows out the reflection test. The converse trap is trap 79: a **maximality** witness row that does *not* read the bound.
68. **One atom kind read through another's observation function flips a verdict and an exit code.** `atomHolds` reads `state` as `stack.includes` and `node` as `leafOf ===`, and `nodesOf` admits composites; measured, `absence p=node degraded` PASSes and `absence p=state degraded` FAILs on one walk. A hand-written predicate for both makes `recovery` and `absence` disagree about one atom inside one command.
69. **`F p` under fairness is refuted by TWO run classes, and a cyclic graph still admits the finite one.** `idle ⇄ busy`, `busy → done`, `idle → parked` with `parked` a dead end: every fair lasso reaches `done`, so *"no fair cycle avoids `state done`"* is true and prints at exit 0, while `idle → parked` reaches it on no continuation. The second class is one reachability query over the same relation.
70. **A digest set that closes STEP 0 and leaves STEP 2 open publishes a green absence over a vacuous proof.** Premises are in no core, in no `relevantAxioms` result and in no axiom-set digest; measured, `>= 20.0 [V]` → `>= 200.0 [V]` turns `proved` into `vacuous` while the three-part staleness scope still reads `current within this proof's scope`.
71. **A lane declared independent whose commits depend on another lane is a re-order licence that breaks the build.** Measured on §4's own dependency lines: commits 9, 16 and 23 depend on lane B and commit 19 on lane E. The same licence makes every absolute catalogue count wrong under some legal ordering, which is why every guard line states a delta.
72. **A held lane whose gate is another held lane's census is dead behind a gate the plan predicts will not open** — and if only its own census is written down, it reads as independently droppable while its guard moves are unreachable. Lane H is the measured case: `--via specialize` exists only if commit 13 ships, and commit 13 is gated on a census commit 12 expects to read 0.
73. **A deleted export takes barrels and campaign cases with it.** `behaviourLaneRefusal` is re-exported from two barrels and imported by three files including a campaign test; deleting it while they still name it fails `npm run typecheck` before `npm test` runs. A standing rule written only for the addition direction does not catch it.
74. **A verdict string quoted with a number no model in the tree produces lands a red test on the input the commit names.** `grep -rl "exceptional" --include=*.sysml` returns nothing, so `1 \`#exceptional\` state` is unwritable from the corpus; the number belongs on a factory fixture and the corpus sentence carries the measured `0`.
75. **A new discharge shape under an unedited exit-code row is the same laundering the plan opened with.** 5b's fair pass matches none of the 0 row's three shapes after commit 16 — it is run-wise, it is not a cover, and it runs only on cyclic graphs — and a byte-identity assertion between neighbouring commits converts the omission into a pinned test.
76. **A gate clause scoped to the producer that happened to be measured is a clause with a hole the shape of the other producer.** `afterDuration` has two — a numeric `attrs.after` and an `after(n)` trigger string — and only the second reaches the alphabet, because a transition carrying only the number is a **completion** transition to `isCompletion` and `triggerLabelOf` is `''`. Measured: three such transitions give `alphabet []`, `timedLabels {}`, `walkIsExact true` on a machine every edge of which is a dwell the walk erased. Clause (b) is over the **transitions**; the `timedLabels ⊆ alphabet` containment is deleted, and the per-step disjunction tests `afterDuration(step.transition)`, never the recorded label, which for such a step is the empty string.
77. **A shipped absence claim that nobody registered stays ungated until somebody notices — and the fifth review's finding was that somebody had.** `verification/deadlock` was emitted with no guard while the neighbouring lists were gated; it is the one claim an undecided guard *inverts* rather than shrinks, because a missing edge invents it; and §3.2a's exemption 1 defers a trivial bottom SCC to it as *"the same defect"*. `c929278` closed it — `deadlocks: guardsDecided ? walk.deadlocks : []`, gated on the guards alone and not on `publishable`, with the reason in a comment above the line — so what register row A0 buys now is (i) the claim being **in** the register at all, with `producedBy` pointing at that gate, and (ii) one strengthening: leaf-wise as well as walk-wise, so an undecided guard in one region does not silence a decided sink in another. **The trap survives in a sharper form:** a measurement taken before a fix and quoted after it sends an implementer to write a fixture that cannot fail, which is what an earlier revision of A0 did.
78. **A `requires` column asked to hold both a walk predicate and every unrelated conjunct cannot be asserted to hold one of two values, and the test written for it is red against the plan's own data.** Nine of fifteen absence rows and six of six witness rows carried extra conjuncts, and `relationIsTheMachines` — what every existential witness reads — was not an admissible value at all, so no witness row could ever have been legal. Split into `walkRequires` (four values, asserted) and `alsoRequires` (free-form, asserted to name no bound).
79. **A maximality claim wearing a witness's clothes needs the bound the existential witnesses must not have.** *"This cycle has no exit"* and *"this run has no successor"* are falsified by a **missing** edge, which a bound and an undecided guard both produce, while *"this run exists"* is falsified only by an invented one. One rule for all six witness rows is wrong in one direction or the other; the `kind` column is what makes it two rules and one test.
80. **A census field computed from the retained relation is a fact about the WALK, not about the machine, and publishing it as the second is how a release gate gets flipped by an artefact.** `acyclic` reads `true` on a two-state machine whose stated cycle is closed by an edge behind an unbound guard. Gate it on `walkIsExact`, not on `openFrontier`.
81. **A deleted sentence is asserted in two kinds of place and a symbol grep finds only one.** `behaviourLaneRefusal` is imported by one campaign file and its *printed string* is asserted by another (`cli.sysprose.test.ts`'s `fault-tree refuses a state machine…` block, two `toContain`s on the exact input the commit names) and pasted verbatim into `docs/USER-GUIDE.md`. `npm run typecheck` passes first, so the barrel tripwire does not fire; only a grep for the **sentence** finds all three.
82. **Deleting a test block for the assertion that no longer applies deletes the assertions beside it that now matter more.** The refusal block's last two lines test `isBehaviouralElement`, which this plan does not delete and which becomes the predicate routing a machine into the new answer; dropping them leaves that routing untested, with `noUnusedLocals: false` and an unbounded lint letting the orphaned import through as well.
83. **A count stated in prose in the conformance record is protected by nothing.** `CONFORMANCE.md` says *"six-field semantic profile"* twice; the three exact arrays and the guide prose that a seventh field breaks are all guarded, and those two sentences are not — so the one document readers treat as measured is the one place the arity goes silently false.
84. **A census that reads all-clear on the shipped corpus is not evidence that a gate is right; it is evidence the corpus cannot falsify it.** Measured (§5(d)) at `dc6662c`: 0 dwell transitions and 0 named triggers across all eleven machines, so clauses (b) and (c) are vacuously satisfied everywhere and their refusal branches are exercised only by fixtures this plan invents — those fixtures are the coverage, and deleting one deletes the clause. **Clause (d) is the counter-example and the lesson runs both ways:** it was fixture-only two commits ago and is not any more, because somebody landed a fixture model with the fix. A corpus that cannot falsify a clause today can falsify it tomorrow, and the census is what notices.
85. **A plan pinned line-by-line to a tree under active change cannot converge, and four revisions proved it.** Roughly sixty percent of the fifth review's findings were line numbers stale against commits that landed while the plan was being written — five of them in one day. Two of the stale citations landed inside a **different construct** rather than merely nearby, which is the difference between a hint that misses and an instruction that is wrong: one pointed at a field declaration where a conjunction used to be, the other at the body of a different function. §0.0 is the rule this trap produced: instructions name a symbol and an anchor, line numbers are dated hints, and a re-record is found by the sentence it moves.
86. **A plan that proposes to BUILD what the tree already has is worse than one that is merely out of date.** At `dc6662c`, `ExploreResult.undeterminedGuards`, the fifth publishability conjunct, the gated `deadlocks` array, the normalised port inventory with `unreconciledPorts`, `Succession` in the step relation and `edgeCensus` all **exist**. A commit list that adds them again lands a duplicate field under a second name (the dangerous case: the re-derived one was *narrower* than the shipped one), a fixture that cannot fail, and a dependency on unassigned work. The rule §0.1 states: where this plan describes a mechanism, it describes it because a claim reasons about it — only a *Files:* line says what is built, and the implementer verifies each one against the tree before writing it.
87. **A measurement quoted from before a fix sends an implementer to write a test that cannot fail.** The trapguard family's `1 dead` / `exhaustive` transcripts, the ungated `deadlocks ['P::Modes::degraded']`, and `connectivity`'s three false danglers were all re-executed at `dc6662c` and none of them reproduces. Each was load-bearing in a *Tests:* line. The discipline is to **date every transcript to the commit it was taken on**, and to re-take it in the commit that asserts it.
88. **A closed enumeration narrower than its own data is a red test written against the plan.** It happened twice: the `requires` column asked to hold one of two values while nine of fifteen absence rows and six of six witness rows carried more, and then the `polarity` column beside it asked for one of two while six rows were `mixed` or not a walk at all. The second was the same defect one column over, introduced in the paragraph that repaired the first. A column is typed from its data, and a rule that cannot be satisfied is repaired by weakening the rule — which is how a mechanism §5 counts becomes a mechanism that covers nothing.

---

## 7. Open decisions, with a recommendation for each

**Decision 15 — `walkRequires` holds a disjunction on four of the six witness rows, and the column is specified as holding one of four literal values.** W1, W2, W5 and W6 read *"`relationIsTheMachines`, or the per-step disjunction in its place"*. That is a real alternative and not sloppy prose — a witness may stand either on the whole relation being the machine's, or on every step of the witness itself being one the machine has — but it cannot be a single literal in a column the reflection test reads. Three shapes are available: widen the union with a fifth member; split the column into `walkRequires` plus a `perStepAlternative: boolean`; or drop the alternative and make every witness read the whole-relation gate, which is sound but refuses witnesses the tool could honestly publish. **Recommendation: the second.** It keeps the reflection test's four literals, states the alternative where a reader sees it, and the per-step check is a different computation rather than a weaker version of the same one. Settle it in commit 1, where a type checker is holding the question.



**1. Does `--cover-required` belong at all, or should a cover over an `#exceptional` state be required by default?**
*Recommendation: ship the flag, default off, and revisit at Checkpoint A with the census.* A cover over a hazard state is the one shape where "the design cannot reach it" is the *desired* answer, so a default-on requirement would invert the intent for exactly the population most likely to write one. The census records the atom shape of every cover; if the field shows covers are overwhelmingly written over non-hazard states, default-on becomes arguable.

**2. Should `recovery` spend the 1, given that `cover` does not?**
*Recommendation: yes, as specified.* The distinction is who made the claim. `cover` asks whether the design *admits* a behaviour and its negative answer is a missing behaviour; `recovery` is a universal assertion the engineer wrote, naming the state, and its exhaustive refutation is a violated requirement with a witness. If the user prefers one rule for both, the honest version is to move `recovery` to `not-covered`/exit 2 as well — **not** to move `cover` to exit 1.

**3. Does the `--why` core belong in the evidence record before commit 11 is gated in?**
*Recommendation: no, and this plan is written that way.* Displaying it costs nothing and is reversible; recording it is a one-directional schema commitment compiled by ajv in two places, and it buys nothing until staleness reads it. If the user wants the record populated early anyway — for external tooling — that is a deliberate choice to spend the commitment ahead of its justification, and it should be taken explicitly rather than as a side effect of commit 10.

**4. Is the two-tier staleness verdict acceptable, or must part (iii) always be enforced?**
*Recommendation: enforce all three, and fall back to the two-tier sentence only if the per-model measurement shows (iii) firing on essentially every edit.* On `uav-isr` all 12 axioms are feature-value bindings, so (iii) will fire on any numeric edit and the survival rate collapses toward today's. The two-tier sentence is strictly weaker than `current` and exactly what the evidence supports; a boolean that says `current` when STEP 0 has moved is not.

**5. Should 5a ship a `pass` on a triggered acyclic machine, with the environment sentence beside it, instead of refusing?**
*Recommendation: refuse, as specified — and after the third review this is no longer a per-lane decision at all, which is the point.* The rider already refused `guaranteed` on a triggered machine for the identical reason, and the draft then made the opposite call in two other lanes without noticing: §3.2a published *"no component of this walk is inescapable"* and §3.2b published `recoverable` at exit 0 on the measured latch machine, with a disclosure sentence beside them. Making the claim in one lane while refusing it in another is the plan contradicting itself, and the draft did it four ways. The collapse removes the possibility: clause (c) is **one** clause read by **every** increasing claim, so the trade can only be taken globally. **If the user would rather have the verdicts with a caveat, the change is now a single edit** — drop clause (c) from `relationIsTheMachines` — and it lands in every lane at once with one sentence, which is exactly the property §7 decision 5 was asking for and could not previously enforce. The cost of taking it is stated plainly: `recoverable`, `no trap`, `guaranteed` and `holds on every maximal run` would then all be claims about a maximally cooperative environment, on machines where the interesting failure is precisely that the environment stops cooperating.

**6. Does the `FairnessAssumption` carrier survive Checkpoint B?**
*Recommendation: build the carrier only after 5a has a real acyclic customer, and be prepared to retire it.* Measured, `alphabet` is `[]` on all three shipped machines, so the only writable assumption is over choice points — which is the case `docs/05` itself flags as possibly carrying no information. A carrier is a permanent compatibility commitment; this is the one place in the plan where the honest answer may be to spend nothing.

**7. Which reading of a specialized machine does candidate 6 compare — the walked one or `effectiveFeatures`?**
*Recommendation: the walked one, and print which.* `reach` walks containment only, so the walked machine is the one every other command in the tool reports on. `effectiveFeatures` returns five transitions where the author wrote three, because masking is vacuous for anonymous features, and comparing a machine nobody wrote would make the verdict unreproducible from any other command's output.

**8. Do lanes F and H get built at all, given their censuses read zero?**
*Recommendation: ship commits 14 and 19 (the censuses and the reader), and hold 15 and 20 indefinitely.* Both censuses are cheap, both surface real defects in shipped inventories (commit 14 alone surfaces three), and both make the build decision a number rather than an argument. Neither gated commit should be written on speculation.

**9. Should `docs/05` §5's unverified items be re-derived before candidate 6 is built, or is declaring the rule as this tool's own enough?**
*Recommendation: declaring it is enough, and re-deriving is not.* The labelling rule decides the verdict on the very example that motivates the feature, so it must be written down and owned regardless of what the book says. Citing a source for it would add a warrant this plan cannot check; declaring it as this tool's choice is both honest and sufficient.

**10. Does the widened claims guard belong in commit 4, ahead of the features, or in the closing pass?**
*Recommendation: commit 4, as specified.* A guard added after the sentences it governs has to be reconciled against strings already shipped, and the measurement that each new form has zero pre-existing hits is only clean before the features land. The closing pass re-asserts; it does not introduce. **And commit 4 now carries a change to the guard's own machinery** (`negated()`, §2.6), which is a second reason it cannot slide: a guard-machinery change measured against a tree that already contains this plan's sentences cannot distinguish a pre-existing hit from one this plan introduced.

**11. Should `check-behaviour` gain an evidence record, so that a flag-raised exit code is durable?**
*Recommendation: no, and §3.1 is written that way.* The draft promised the `--cover-required` flag would be "recorded in the evidence record's `flags`"; measured, this command writes no record and has no `--record` flag, and adding one is a new record kind through `evidence-record.schema.json`'s `additionalProperties: false` — the one-directional commitment §3.3a spends only in commit 11, priced there and nowhere else. The flag is on the summary line and in the `--json` payload, which is where every other behaviour-lane provenance lives. If a durable record is genuinely wanted — for CI archaeology, say — it is a deliberate schema spend with commit 11's cost paragraph as the template, taken explicitly.

**12. Should `ExploreResult` retain a per-index atom valuation, so `recovery` and the modality accept all five atom kinds?**
*Recommendation: no, not in this plan.* `configStates` holds state ids, which is what `state` and `node` atoms need; `trigger` and `fires` hold on a **step** and `expression` needs the store, so all three would require retaining a valuation per configuration — materially more than §3.P's twelve lines and its zero-new-compute claim. The three kinds are **refused with a reason** rather than silently mishandled, **in BOTH sections and in the same wording** (§3.2b's arm and §3.R's row 4): the draft had §3.R accepting `expression` and §3.2b refusing it, two opposite gates for one restriction, and §3.R is the one that moved — because this decision and §6.1 both already said the store is what `expression` needs, so §3.R was the outlier. The refusal is recorded in commit 9's census, and §6.1 carries the revisit trigger: build it when the census shows users writing those kinds and being turned away. Two alternatives must never be taken: the one the draft left open in §3.2b — letting them through to an empty target set and a `verification/refuted` at exit 1 — and its mirror in §3.R, where an `expression` atom marks **no** configuration violating, makes *G* the whole graph, and prints `potential — some run avoids it: the cycle …` on every cyclic machine whatever the model says.

**And the third review found the same class of defect inside the two kinds this plan DOES accept.** `state` and `node` are not one predicate: `atomHolds` reads the first as `stack.includes` and the second as `leafOf ===`, and `nodesOf` admits composites, so measured on one walk `absence p=node degraded` **passes** and `absence p=state degraded` **fails**. The draft mandated `configStates[i].includes(p)` for both, which flips `recovery p = node degraded` from this section's second `fail` (exit 1) to `recoverable` (exit 0) and makes `recovery` and `absence` disagree about one atom inside one command. *Recommendation: retain `configLeaves` — one integer array beside `configStates` — and read `p` through `atomHolds`'s own selection.* It is a strictly smaller change than the per-index valuation this decision rejects, it costs no new compute, and it is the only option that keeps the two commands agreeing. The fallback, if even that array is judged not worth it, is to **refuse `node`** with the reason its own kind earns, in both sections and in the identical wording — what is not available is keeping `node` and reading it as `state`.

**13. Commit 4 scopes the new reserved forms instead of reserving the bare phrases. Is the narrower guard enough?**
*Recommendation: yes, and the measurement is why — but it is a judgement worth overruling explicitly if you disagree.* The draft promised each new form at "0 pre-existing hits"; measured with `negativeIsTheClaim` in place, the bare phrases read `no cut set` **23**, `not covered` **3**, `recoverable` **2**, `no simulation relation` **0**, and two of the 23 are `fault-tree.ts`:859/:861 — the command's own honest bounded verdict. Reserving the bare phrase lands 28 red on arrival; the only allowance that clears those two defuses exactly the sentence the form exists to reserve. So commit 4 reserves the **sentence** — five subject- or shape-scoped forms, each measured at 0 and each asserted to fire on the planted sentence §2.6 quotes. The cost is stated in §5(c): the guard covers the prose a reader would quote and not the verdict strings, which carry no subject and are pinned byte-identically by the fixtures instead. The alternative — land the bare forms with a 28-line allowance list — is available and is *not* recommended: every allowance is a hole nobody re-measures, and the largest of them would have to be `no cut set (was found|up to order)`.

**14. The increasing side is now one gate, `walkIsExact`, whose clause (c) requires an EMPTY ALPHABET. Is that narrowing acceptable, given that it is unfalsifiable on today's corpus?**
*Recommendation: yes, and the two halves of the reason should be weighed separately, because only the first is measured.* The **first half is measured and comfortable**: §5(d) surveys every state machine in the tree and finds 9 of 11 exact, the two exceptions already suppressed today, and 0 dwell transitions / 0 named triggers across the whole tree — so the gate costs this repository nothing and every increasing claim publishes on every model that exists here. The **second half is not measured and should not be pretended otherwise**: that same census means **no model can falsify clause (b) or clause (c)**, and the only evidence those two behave correctly is **three** fixtures this plan invents — the latch machine, the trapguard machine, the preempted-dwell machine, and the numeric-`attrs.after` machine that the fourth review's reading of clause (b) made necessary. Two of the four are ordinary `.sysml` files, which is the best that can be done; the other two cannot be, because `accept after(n)` does not parse and `attrs.after` has no notation at all. **And the fourth is the sharpest evidence in this section for why the gate is a predicate and not a list:** it is not a new mechanism, it is the *first* mechanism reached through the producer nobody instrumented, and a clause scoped to the wrong producer read clean on a machine every edge of which was a dwell. **What follows for the reader:** the fixtures are load-bearing infrastructure, not colour, and a future commit that deletes one has deleted a clause; and the honest summary of what lanes B, C and G answer today is *completion-driven machines*, with the trigger-driven case — measured, the intuitive one for a trap — refused rather than qualified. If the user judges the disclosure better than the refusal, decision 5 is where that trade is taken, and it is now a one-line change rather than four.

---

## 8. What the tree taught — measured at `510793c`, 2026-09-16

This section is dated and additive: §3, §4 and §5 above are the plan as it was
argued, and where the tree contradicted them the contradiction is recorded
here rather than edited away. Every hash is a commit on `main`; every census
value was read from `--json` on the merged tree at the hash in the heading.
Suite totals and the catalogue count are deliberately not repeated here —
`docs/CONFORMANCE.md`'s scorecard carries them and `test/unit/docs-counts.test.ts`
holds them (§0.1, §4).

### 8.1 What landed, what is held, and the number that holds each

| Plan commit | Status | The measurement |
|---|---|---|
| 0 | `96d68be` | — |
| 1 | `e64f0d1` | `ABSENCE_CLAIMS` 16, `WITNESS_CLAIMS` 6 at close |
| 2 | `eb36d71` | `edges` 5 / 4 / 2 on the three shipped machines |
| 3 | `63d228b` | `EXACTNESS_SURVEY` in `semantics.mc.publishable.test.ts`: 11 rows, 9 exact, 2 refused (`unsupported`, `store`) |
| 4 + 10 | `863ac05`, **one hash** | `claims.test.ts` widened beside `--why`; recorded as a deviation from the per-commit list, history not split |
| 5 | `8ea181d` | — |
| 6 | `b97f391` | `cover` census on `cover-reachable`: `{atomKind 'state', scope 'globally', coverUnreached 0, coverUnreachedBehindUndefinedGuard 0}` |
| 7 | `0872666` — landed AFTER 8 | `modality` on `FlightModes` `absence(state failsafe)`: `{value 'potential', failedClause null}`, avoiding cycle `manual → autonomous → manual` |
| 8 | `faf61e1` | `trapCensus` on the three examples: `{sccs 1, bottomSccs 1, trapsAfterExemptions 0, exemptedAsCore 1, refusedByGate null}` on all three; `refusedByGate 'environment'` on `latch.sysml`, `'store'` on `GuardProbe::Ctrl` |
| 9 | `510793c` | eight patterns; `recovery` census on the trap probe: `{atomKind 'state', targetConfigs 1, cannotReach 4, bottomSccOverlap 2, refusedByGate null}` |
| 11 | `3ec6c01` — its gate OPENED | `axiomCensus` over `uav-power-budget`'s six `proved` rows: `{modelAxioms 10, footprintAxioms, scriptAxioms, coreAxioms}` = (4,4,4) (5,5,1) (1,1,1) (6,6,1) (6,6,1) (2,2,1) over six `proved` rows — Σ footprint 24 → Σ core 9 |
| 12 | `c6b46ab` | `clauseInheritance` on `uav-isr`: `{contractsWithInheritedClauses 0, byEdgeKind {Subclassification 0, FeatureTyping 0}, namedClausesMasked 0, anonymousClausesInherited 0}` — 0 on all six examples and the corpus |
| 13 | **HELD** | behind 12's census, which reads 0 |
| 14 | `570d077` | `census.signature` on `uav-isr`: `partsWithBoundaryPortsAndInternalParts 0` (`parts 14`, `sameOwnerPortRelations 0`, `directedFeaturesInPortDefs 0`, `partsOwningBehaviour 0`, `userItemFlows 0`, `nonLibraryBindingClasses 0`, `connectorKindsOutsideTheWalk [BindingConnector, ItemFlow]`, `connectionsBetweenCountedPorts 9`, `portGraphAcyclic true`); the one non-zero in the tree is `Vehicle` on `vehicle.sysml`, degenerate (one `in`, no `out`) |
| 15 | **HELD** | behind 14's census: 0 / degenerate |
| 16 | **HELD** | `exactness.acyclic` `false` on 3 of 3 shipped machines (`edges` 5 / 4 / 2, `walkIsExact true`, `failedClause null`, `alphabet 0`, `timedTransitions 0`, `undeterminedGuards 0`) on the shipped machines; 17 and 18 stand behind 16 |
| 19 | **never built** | it has no census field; the only measurement is §0 row 10's grep — 0 `state def X :> Y`, 1 `refine`, requirement→requirement. Decision 8 said ship 19 as the reader; the reader was not built, and the pair count is a grep, not a recorded number. 20 stands behind 19 and 13 |
| 21 | `2969d38` | `faultTree.behaviouralLane` on `uav-isr`: `{machines 1, machinesWithExceptionalStates 0, machinesWithFailureModeFlags 0, hazardsUnreachableFromTheContractLane 0}`; 0 across the corpus — the machine count is pinned in `test/campaign/verification.test.ts` and restated in the ledger's fault-tree paragraph, not here |
| 22, 23 | **HELD** | behind 21's census: 0 |
| 24 | this commit | see §8.4 |
| — | `fae0b0e` | not a plan commit: site docs |
| — | `aa3dc21` | not a plan commit: D5, a dead z3 module is detected, dropped and re-initialised (`docs/AGENT-AUTHORING-CAMPAIGN.md` carries its own paragraph and two `docs-counts` claims) |

### 8.2 Where §5 contradicted itself, which was right

§5's commit-3 row says *"5 of 6 machines exact, 0 of 6 refused"*; §5(d) says nine
of eleven exact and two refused. **§5(d) was right**, and the suite is the
record: `EXACTNESS_SURVEY` holds eleven rows, nine `walkIsExact: true`, two
refused on `unsupported` and `store`, and the corpus has grown since — the
machine count is pinned in `test/campaign/verification.test.ts` (which also
holds the ledger's spelling of it) and the machines added since the survey (`latch`, `cover-reachable`,
`cover-sealed`, the modality and recovery fixtures) are named outside it, two
of them refused on the environment clause with `suppressed: false`, the shape
the eleven cannot show. No machine count is restated here; the suite's is the
one that moves.

### 8.3 The deviations each lane recorded, folded in

- **M1 / M6 / M7 / M9.** A-rows and W-rows shipped with `producedBy: null` and were
  WIRED rather than re-registered; the pinned producer list in
  `semantics.mc.publishable.test.ts` grew per lane and reads
  `A5, A6, A7, A8, A9, A14, W1, W2, W3` at close.
- **M6.** dev 1 — the tree won over §3.1: a `cover` whose walk met an unset guard is
  `inconclusive` under `guard-undetermined`, never `not covered`. dev 4 / M7 dev 3 /
  M8 D3 — the §2.4 constants had no owning commit; they live once in
  `publishable.ts`. dev 5 — `malformed-property.when` is a hand copy pinned by a
  test. dev 6 — five stale docstrings, not three.
- **M7.** dev 4 — §3.R's row-7 wrong answer is unproducible on `trapguard.sysml`
  (the naive answer there is `guaranteed`). dev 5 — the census shape resolved as
  `value` + `failedClause`. dev 3 — §2.4(d)'s *"or a row was withheld"* arm is
  vacuous under `walkIsExact`.
- **M8.** D4 — W2's per-step alternative has no producer (`successors` carry no
  transition id); `TRAP_ENTRY_WALK_ADMITS` exists and is asserted unprinted. D5 —
  exemption counts are configurations, not rows. D6 — M3 never added its
  re-pasted transcripts to a claims list; M8 did. D7 — `reach`'s README question
  names no traps (trap 50, four sites); left, and recorded.
- **M9.** dev 2 — `4 of 4 reachable` on the composite fixture, so the plan's
  `unreachable-state` pointer holds for `state` atoms only. dev 7 — a scope other
  than `globally` is refused, a narrowing. dev 9 — the inconclusive codes: store →
  `guard-undetermined`, environment / time → `behaviour-unsupported-construct`.
  dev 13 — the `BEHAVIOUR_EXIT_CODES` 1-row moved.
- **M10 / M11.** Core membership is the solver's choice (six labels in a fresh
  process, five in the worker) — the reason no core is recorded; 11's gate opened
  on the power budget's narrowing.
- **M12.** `verification/inherited-clause-not-read` was not added (0 hits); the
  app's Contracts view changed instead (§8.4).
- **M14.** Conditions 1 and 2 unbuilt on measurement; `connectorKindsOutsideTheWalk`
  is the walk's own defect surfaced as a census field.
- **M21.** `1 #exceptional` lives on a factory fixture; the corpus sentence carries `0`.
- **Lane A.** M3's L7 conflict at merge and the `deadlocks` STRENGTHENING; commits 4
  and 10 merged into one hash.
- **rev-M6.** F1 / F2 — the `--cover-required not applied` universal and the
  environment sentence on a dwell-only witness, both fixed at `b97f391`; F3 — the
  scorecard line was left stale for one commit and is now held by the
  cross-document test.
- **Fixture names** collided at the M7 merge (`mission-dag` / `sink` →
  `modality-line` / `modality-self-loop`); every lane prefixes its fixtures with its
  feature name since.
- **D5** landed as `aa3dc21`, before this commit; the campaign file shadows `it` with
  a re-run-once-on-z3-death wrapper and starts every solver block on a fresh module.

### 8.4 Commit 24 against its own entry

- `src/ui/panels/Properties.tsx` and `src/diagram/contracts-table.ts` — the
  inherited chip shipped in 12; the trap chip has no host (no `reach` view, no
  behaviour surface in `src/ui`). No UI edit; `npm run test:e2e` ran for the
  published figure, not for the touch rule. `Properties.tsx`'s `VERIFY_COMMAND`
  and its *"plan §6, non-goal 9"* comment stay true.
- The *"verdict table … now six claim words"* points at the SMT lane's table; the
  behaviour lane's six-word table already stood in the guide from commit 6 and
  gained the `every run?` line.
- `FEATURE-PARITY.md` and `UI-ROADMAP.md`: no verification vocabulary, every number
  guarded — nothing to change.
- **§2.4(a) is a function.** `ENVIRONMENT_SENTENCE` is deleted, not amended (the
  removal-direction rule of §4): `environmentSentence(triggers)` in
  `publishable.ts`, three producers, both barrels, four test imports and one
  campaign assertion. The parity fact for the app: the terminal lists an inherited
  clause's body marked `(inherited)`; the Contracts view shows a count and its
  source (`ContractRow.inheritedFrom`, `inheritedClauses`), and says so in the
  README row and the scorecard.
- Commits 4 and 10 are one hash; 19 was never built; 11 shipped although *"gated on
  10's census"* — the census opened.
- `TEST-SUMMARY.md` is generated and needs a full run — `gen-test-report.ts --from`
  reuses the gate's JSON rather than spawning a second run, and its pure half
  (`summarize`) throws on a red or skipped run, asserted by calling it. What no
  test anchors is the suite TOTAL itself: the documents are held to each other and
  the file count to the tree; the total is honest only because the summary is
  regenerated from the gate's JSON by hand. `TEST-REPORT.md` §3 and §4 remain the
  2026-07-03 run's tables under a dated bracket — history, not a re-measurement.

### 8.5 The chase budget, followed — O1 `behaviour-sound`, 2026-10-14

Review B (C1, H2; `close-open-items.md` §1.1) measured the walk and the product
search parting from the interpreter on its 64-step completion budget, with false
verdicts as the result: `unreachable c` and `dead ac` on a two-state completion
cycle with an exit on an event (the interpreter on `[go, e]` ends in `c`), a
`PASS` of `absence(z)` on a 70-step chain whose 65th state accepts `e`, `COVERED
state c66` on a 70-step chain the interpreter's chase stops at `c65` on — and on
v9, `dead admissionFails` in `PA::SwarmMember::SwarmMemberModes`, which the
interpreter fires on `[peerVerdict]`.

- **The budget is semantics, not a bound.** A configuration where a completion
  transition is due carries its chase position `run ∈ 0..maxCompletion` in the
  key the walk hashes. Below the budget only completion is offered; AT the budget
  the chase stops, as `runStateMachine`'s does, and the alphabet is offered there
  — the completion transitions due are counted enabled (not dead; not a
  deadlock) and none is fired. An event restarts `run` at 0. The `run >
  maxCompletion → boundHit: 'completion'` cut is gone from every walk `reach`
  publishes; `explore.ts`'s note above `exploreMachine` replaces the comment that
  called a completion cycle "not a bound hit".
- **Only where it can decide anything.** The walk runs once without the
  position — every walk this engine published before — and carries it only where
  the budget can stop a chase and something can follow the stopped one: that walk
  had to cut a chain, or the machine names a trigger and its retained completion
  edges hold a cycle or a path of more than `maxCompletion`. Everywhere else the
  walk is the one it was, configuration for configuration: over the 272-model
  behaviour corpus every `reach` and `check-behaviour` output is byte-identical
  except on the four probe shapes that hold such a chase. The product search reads
  the walk's answer (`chaseKeyed`) and hashes the same way.
- **Where a run ends, on a machine that names no trigger.** Such a machine keeps
  the relation it states even where its completion transitions cycle or run
  longer than the budget (`FlightModes`, `views-tour`'s and `vehicle`'s machines,
  eight of v9's): a stopped chase there is followed by nothing, so the walk
  reaches the same states and enables the same transitions either way. But every
  run of it is the one chase from the opening, stopped after 64 steps wherever it
  is, and the relation follows that chase on. The walk names where the budget
  stops it (`budgetStops`: the ends of the 64-step paths from the opening with a
  completion still due), and the two claims read over where a run ends are
  checked against them — A7's `recoverable` only where every such stop holds `p`,
  A8's `guaranteed` only where no 64-step path from the opening stays inside G₀ —
  and withheld under the budget sentences where they part. The rest stands
  because it is true of the interpreter's runs too: a trap row (a set entered
  within the budget that nothing leaves), `not recoverable`, every absence, and
  the value `potential` — but not, as first shipped, every run `potential`
  names. A path inside G₀ to its cycle or sink can be longer than the budget
  where every configuration is within 64 steps of the opening, because a
  shortcut through the violation lowers that depth: the branch review's probe
  (`s0 → p1 … p70 → a ⇄ b` beside `s0 → v → p40`, `absence v`) printed
  `potential — … the cycle a → b → a never enters v`, though every run that
  reaches the cycle goes through `v` and the only run that avoids it is the one
  the budget stops at `p64`. On such a machine the modality now names a cycle
  or a sink only where a path inside G₀ reaches it within the budget, and
  otherwise the run the budget stops inside G₀ (`the run the chase budget stops
  in p64 never enters v`); register row W3 names the conjunct. A review of this
  step found the two false answers this replaces — `every run? guaranteed`
  beside a `fail` whose declaration-order run the budget stops at the 64th
  state of a 70-step chain reached by a shorter branch, and
  `recovery` PASS on a three-state cycle for a state the interpreter's run never
  enters — and asked for the gate's whole budget clause on these machines.
  Measured, that withholds every trap row in the repository (each fixture that
  holds one is a completion cycle), the modality and both directions of
  `recovery` where they are true — 44 unit tests across ten files went red, all
  but the three `recoverable` rows this check now withholds pinning a row that
  holds of the interpreter's runs as well — so the check is per claim instead. On `FlightModes`, `recovery
  standby` is now withheld (the budget stops a run in `autonomous`); on
  `views-tour` it stands (every run stops in `standby`).
- **A refusal no flag decides says so.** A `check-behaviour` refusal at the
  depth bound, or past the chase budget in a search that does not carry the
  position (a counting monitor round a trigger-less cycle), no longer advises
  `--max-configs`, which comes back with the same row at every `N`; only the
  configuration bound keeps that advice (`boundAdvice`). (§8.12 decides both of
  the shapes named here: the counting monitor ends its run where the budget
  stops the chase, and the depth bound counts events.)
- **H2.** In the search without the position, the budget test now comes BEFORE
  the violation test: a configuration reached only by chasing past the budget is
  one no run enters, and a monitor that breaks there breaks on nothing.
- **The replay invariant.** Every `fail` and `covered` witness is replayed
  through `runStateMachine` before the row stands on it — with
  `RunStateOptions.follow` resolving the declaration-order tie-break the
  witness's way, the one choice the profile leaves open, and everything else the
  interpreter's. A witness that does not replay makes the row `inconclusive`
  under `verification/witness-not-replayed` (info, exit 2). Over the corpus none
  does; `semantics.mc.differential.test.ts` replays every witness the corpus
  publishes, independently of the engine's own replay, and drives the
  interpreter over every event sequence up to length three against every
  absence `reach` and `check-behaviour` publish.
- **The U2 fallback was not needed.** The exact model stays far inside the
  default bounds: on v9 the two machines it changes (`PA::SwarmMember`'s Modes
  and States) walk 322 and 315 configurations and search at most 632 product
  states, against `maxConfigs` 10 000, at depth 64 and 73 against 200. Those two
  are v9's whole `reach` diff at this step (§8.8 adds the ten livelock rows):
  `admissionFails` is no longer dead, and the two `absence … between` rows of
  `SwarmMemberStates` that read `bound-exhausted` because no trigger was ever
  offered are `pass` again. The other eight machines
  whose chases never settle name no trigger and keep their walks; one row of
  theirs moves, `LA::SwarmMember::SwarmMemberStates`' `recovery Landed`, from
  `pass` to `inconclusive` — the budget stops a run of that machine in each of
  its seven states.

### 8.6 Nested state definitions — O1 `behaviour-sound`, 2026-10-14

Review B (H1, C3; `close-open-items.md` §1.1) found the change that made a
nested `state def` a machine of its own (`stateMachinesIn`, `regionDescendants`)
had left two ends loose, and the reviews of the fix found three more behind
them.

- **A machine that holds a nested definition could not be named.** A `state def`
  written inside `Outer` is a second machine under `Outer`, so `check-behaviour
  --element Outer` printed *"holds 2 state machines … name one of them"* and
  exited 2 for every way of naming `Outer`, and the app's pick row for it named
  it again. `behaviourMachineFor` now returns the reference itself when it is a
  machine; a reference that only contains machines is still refused with them.
  A state is refused with the machine whose region holds it (`noMachine`), so a
  state of the nested definition names that definition, not `Outer`.
- **What the outer machine is checked against stops where its walk stops.**
  Once `Outer` could be named, its property list and its atoms still read every
  descendant. A `@PropertyPattern` carried by `Inner`, about `Inner::y`, was
  checked against `Outer`'s walk as well, which never stands on `y`: `absence
  state y` printed PASS (exit 0) under `Outer` and FAIL (exit 1) under `Inner`,
  and `Outer`'s pick row counted the property as its own. `propertiesOf` and the
  four atom pools (`statesOf`, `nodesOf`, `namedTransitions`, `triggersOf` in
  `atoms.ts`) now read the machine's region: a property carried inside the
  nested definition is that definition's, and `state y` named on `Outer` is
  `verification/unknown-atom`, as a state of another top-level machine always
  was. On a model without a nested definition the region is every descendant,
  so nothing else moves.
- **A transition across a machine's boundary has no meaning here, and both
  machines it joins are refused.** Each machine steps by its own region's
  transitions only, so an edge joining two regions — written in `Outer` and
  leading to a state of `Inner` or to `Inner` itself, written in `Inner` and
  leading out of it, or written in one top-level machine and leading into
  another's state — was walked by one side as a step into a state none of whose
  own transitions follow, and ignored by the other. On `nest2-into` the outer
  walk published `unreachable b` and `no way out Inner::x`, while `Inner`'s walk
  followed its edge out and published `no way out b … reached in 2 step(s)`: one
  report, two readings of one model, each about a machine split differently from
  the way it was written. Such an edge is now the unsupported construct
  `machine-boundary` (`verification/behaviour-unsupported-construct`,
  `boundaryCrossings` in `explore.ts`), counted `refused` in the edge census of
  BOTH machines: the one whose transitions hold it, and the one whose state it
  names from outside, found off the endpoint index — no absence list, no
  `exhaustive`, and an `inconclusive` property row on either. The first version
  refused only the first machine; a one-way crossing then left the far side
  walked as though the edge were not there (`Inner` published `unreachable z`
  and a PASS for `absence z` beside a run of `Outer` that ends in `Inner::z`, and
  the same between two top-level machines). An end at a machine's ROOT does not
  count for that machine, since entering a machine at its root is starting it,
  but `then Inner` written in `Outer` crosses into `Inner`: the walk cascaded
  into `Inner::x` and published an exhaustive `no way out Inner::x` for `Outer`,
  where a run of `Outer` stays at `Inner` itself. Before the split that made the
  nested definition a machine (`0475db6`) the outer walk folded the
  definition's states into its own and walked such an edge as an ordinary step;
  neither reading is the model's, and the two of them are why this one is
  refused rather than chosen. Over the 857-file survey (the gate corpus, every
  `.sysml` under `test/` and `examples/`, and v9) `nest2-into` is the only model
  that holds such an edge, and the region reading moves the atoms of the seven
  machines that hold a nested definition and the properties of none.
- **How it stands to the simulator.** (§8.14 changed this: the interpreter now
  refuses such a step too; what follows is how it stood when this step landed.)
  The interpreter was unchanged: it reads the
  same relation (`regionTransitions`, and, since review B's M3 was fixed,
  `regionDescendants` for its states and its start), so a run of `Outer` on
  `[e]` takes `ax` into `Inner::x` and stays there whatever follows, a run of
  `Inner` on `[go, back]` takes `yb` out to `Outer::b` and stays there, and a
  run of `Outer` over `then Inner` rests at `Inner`. Those are runs the
  Simulation tab shows, not verdicts: the checkers refuse the machine where the
  simulator steps through it, so no witness of such a machine is published. The
  witness replay of §8.5 now also compares, at every step, the state the run
  comes to rest in (`restingLeaves`, read off the interpreter's own `visited`
  list) with the witness's leaf; it used to accept the transition's target
  anywhere on the witness's stack, which passed the `then Inner` witness that
  ends in `Inner::x` against a run that stays at `Inner`. The interpreter's
  routing to its hierarchical path (`needsHierarchical`) still reads every
  descendant, the nested definition's included: it routes an outer machine
  whose nested definition holds a composite state through the hierarchical
  path; measured on such a probe, its runs visit, fire and end exactly as the
  same machine's do on the flat path without it, and differ only by the two
  fields the hierarchical path adds (`complete`, `clock`). The Simulation tab's
  machines and events read the region since the branch review
  (`isSimulatable`, `discoverTriggers`, and `executeModel`'s
  `discoverMachineTriggers`): read over every descendant, they offered the
  nested definition's triggers as the outer machine's events, which no outer
  transition takes, and made a `state def` whose only content is a nested
  definition the tab's machine — a run with no state at all once `runRegion`
  read the region, where the nested definition, the one `reach` walks, was
  never listed. That definition is now the tab's machine and `executeModel`'s
  trace.
- **A specialisation or a typed usage that adds a step over the states it
  inherits crosses the same boundary** (the branch review's w2): `state def
  Derived :> Base { transition bc first b accept more then c; }` and `exhibit
  state m : Modes { transition … }` write a transition in one machine's region
  that joins another machine's states, so both machines are refused, `Base`
  included — walked whole at `5943654`, where it published `unreachable c` and
  `no way out b`, true of `Base`'s own runs. That is a deliberate scope of this
  step, and it fails closed: no walk here puts the two machines together, and
  an agent reading `Base`'s `unreachable c` could delete a state `Derived` steps
  into. No model in the survey above holds such a step. The refusal names the
  inheritance and gives its own remedy: the nested-definition one, keep the
  transition in the machine whose states it joins, would move `Derived`'s step
  into `Base` and change `Base`.

  *Why the two are not walked together (§8.14).* A joint walk would have to read
  `Derived` as `Base`'s states and transitions plus its own, and the interpreter
  reads no such thing: `regionDescendants` and `regionTransitions` list what a
  machine owns, so a run of `Derived` has no state at all (`visited`, `fired` and
  `finalState` empty on `[go, more]`), a run of `Base` never takes `bc`, and a
  typed usage `exhibit state m : Modes { … }` is the same. A walk of the pair
  would publish runs, and absences, about a machine no simulator runs; changing
  only the walk breaks the invariant that every published witness replays
  through `runStateMachine`. Reading inherited members in both is a feature, not
  a fix: a region that lists inherited states and transitions (with their ids,
  `hierarchyPath`, the atoms and the edge census), what a redefined state or
  transition means, the properties a base carries, and the names a report prints
  for them. So the refusal stands, on both machines, until that feature is
  made.

### 8.7 The method text — O1 `behaviour-sound`, 2026-10-15

Review B's M1 (`close-open-items.md` §1.1): after H1 the text that describes the
walk's environment still said the walk offered every trigger everywhere —
printed beside every witness that consumed a trigger, in the trap and
`recovery` refusals, in the gate's clause sentences, the catalogue and the
guides — while the walk had stopped offering an event wherever a completion
transition is due.

- **What the walk does.** On a walk that finished, it offers the alphabet
  exactly where it can decide that `runStateMachine` takes its next event: at a
  configuration where no completion transition is due, and at one where the
  chase budget is spent with a completion transition still due (§8.5);
  everywhere else it offers completion alone, as the interpreter chases before
  it takes any event. WHERE an event arrives is the interpreter's, so an absence
  the walk publishes is exact over that semantics — the U2 fallback was not
  needed. What stays over-approximated is WHICH trigger arrives (every one, at
  each such place: the cooperative environment, §2.3 reading 2), the dwells
  (taken without waiting them out, reading 1) and the tie-break.
- **The one place the two part, and why the sentences say "can decide".** Where
  nothing is due but a completion transition whose guard is undecided, the
  interpreter reads the guard as false and takes its next event; the walk cannot
  tell whether a run chases there or takes one, so it offers no trigger — it
  fails closed, holds fewer runs than the interpreter makes, and the store
  clause (§2.3 reading 3, `verification/guard-undetermined`) withholds every
  absence on the machine. The review of this step measured it (`undet-env`:
  `s0 -go-> a`, `s0 -h-> z`, `ab first a if x > 0 then b` with `x` unvalued,
  `a -e-> c`): the walk offers nothing at `a`, the interpreter on `[go, e]` ends
  in `c`, `c` is withheld as an absence and the cover of `z` replays. No verdict
  was wrong, but a sentence saying the walk offered every trigger *wherever the
  interpreter takes its next event* would have claimed an offer at `a` the walk
  never made. A walk a bound stopped short decides less still: without the chase
  position it takes no event where the budget would stop a chase its frontier
  hides, and a partial walk publishes no absence either. The store clause of the
  bounds record said *a guard over an attribute with no declared value is read
  as false*, which is the interpreter's reading; at a completion guard the
  walk's is the fail-closed one above. The review of this step left it as
  written, because it is printed in every qualification on every machine, and
  `reporting-residuals` S3 reworded it to what holds at both kinds of guard:
  *is undecided and takes no edge*. The `verification/guard-undetermined` row
  beside it is what a reader acts on.
- **What moved, text only.** The environment sentence (§2.4(a)) now names the
  two places — *wherever the walk could decide that the interpreter takes its
  next event (no completion transition due, or the chase budget spent)* — and
  the gate's `environment` clause, the trap and `recovery` environment refusals
  and the catalogue's `verification/behaviour-unsupported-construct` entry say
  *wherever it can decide that the interpreter takes its next event*. The dwell
  sentence (§2.4(c)) and the `time` clause say a dwell is offered *without
  waiting out its dwell*. A `walked` row of the edge census on `reach --json`
  says *the walk tries it wherever a configuration standing there is offered its
  input* (it said *every configuration standing there offers it*, false at
  livelock-two's `ac` and at v9's `admissionFails`; `MOVED_BY_THE_CENSUS` in
  `semantics.mc.successors.test.ts` quotes both). No verdict, code, exit code,
  count or witness moved; `semantics.mc.publishable.test.ts` pins the two places
  and the "can decide", and refuses the old reading in every producer, the
  engine's comments and the documents.
- **What the count line's "fired" means, left as it reads.** `reach`'s `N of M
  transition(s) fired` counts every transition that is not dead — enabled
  somewhere reachable — so it counts one the priority rule beats, and since §8.5
  one due where the chase budget stops a chase: chain65 prints `66 of 70
  transition(s) fired, 4 dead`, and `t65` is among the 66 though no run fires it
  (`check-behaviour`'s `cover` of `fires t65` says `not covered`). The claim is
  `dead`, which leaves `t65` out correctly; rewording the count moves it on every
  machine, so the review of this step left it for a later change. §8.11 made it:
  the count is now of the transitions a step of some run takes, and chain65
  prints `65 of 70`.
- **A property no walk stands on is reported, not dropped.** §8.6 read a
  machine's properties from its region, so a carrier inside a nested `state def`
  is that definition's. A nested definition that owns no transition is no
  machine, though, and the outer walk still stops at it, so its carriers were
  checked by nothing: `check-behaviour --element Outer` said the machine states
  no property, and `--element Outer::Inner` sent the reader back to `Outer`
  (the review's `q4` probe; before §8.6 they were read on `Outer`). `propertiesOf`
  now reads such a carrier on the machine whose text holds it, marked
  `stranded`, and `checkProperty` refuses it before reading it:
  `INCONCLUSIVE … — not checked`, `verification/behaviour-unsupported-construct`,
  exit 2, naming the definition and what to do. A nested definition that IS a
  machine keeps its carriers. No model of the 857-file survey holds such a
  carrier, so no output there moves. A top-level definition that owns no
  transition has no machine whose text holds it; §8.11 reports its carriers.

### 8.8 The completion livelock — O1 `behaviour-sound`, 2026-10-15

U1 (the user, 2026-10-14; `close-open-items.md` §1.1 and O1 S4): ten of v9's
seventeen machines spend the interpreter's 64-step chase budget on every run,
because their trigger-less transitions go round a cycle and under
run-to-completion the machine never comes to rest. `reach` now says so, as
`verification/completion-livelock` (warning), once per cycle of states, and
`check-behaviour` files the same published rows on the machine it checks.

- **What a row claims, decided precisely.** A set of configurations the walk
  reached where a trigger-less transition is due at every one, and where the
  transition the INTERPRETER fires — the first enabled at the innermost level,
  by declaration order, the one `runStateMachine`'s chase takes — leads to the
  next of them, round and back. A run that gets there goes round until its
  budget is spent, stops with a trigger-less transition still due, and moves on
  only on an event. The producer is `chaseCycles` (`explore.ts`): during the
  walk, at each configuration, the chase's own step and the configuration it
  leads to, recorded per CONFIGURATION (the keyed walk numbers one
  configuration once per chase position, and the chase's step is the same at
  every one); that is a function, so its cycles are disjoint and each is found
  once. Cycles of configurations that go round the same transitions and differ
  only in the store or history they carry are ONE row (`cycles` counts them):
  an event that counts before the chase starts makes one cycle per count, and
  review S5 measured 61 identical rows and warnings for a counter to 60, and a
  reach six times slower for two such counters — the cycles are now indexed in
  one pass and every way in read off one breadth-first pass, and the probe's
  245,586 configurations take about what they took before the livelock
  existed (2.3 s, against 2.0–3.6 s at S4; 29 s before the fix). The
  row names the machine, the states of the cycle's configurations in the order
  the chase goes round them from where the way in arrives (the union of their
  active stacks, as a trap names its set), the transition fired at each, and
  the way in.
- **Over configurations, not states; over the chase, not every branch.** This
  is the line U1's text asked to be drawn and documented. A cycle of STATES whose
  chase leaves on its own is no livelock: a guard that holds somewhere on the way
  round, or an effect that walks the store out of the loop (`a -> b` counting,
  `b -> a` while `n < 3`, `b -> c` once `n >= 3`), is a sequence of distinct
  configurations ending where the chase rests, and nothing is reported. A cycle
  that some OTHER enabled trigger-less transition could leave is still reported
  when declaration order keeps the chase on it — and the row names each state of
  the cycle where that is so (`choices`), so the `verification/nondeterministic-choice`
  row beside it reads as the reason the chase stays. That is the case v9 turns
  on: `PA::SwarmMember::SwarmMemberModes` loops `Nominal ⇄ NavigationDegraded`
  on every run although `Nominal -> Isolated -> Quarantined` is a trigger-less
  way to a configuration that rests. A reading over the walk's relation alone
  (a bottom strongly-connected component of the trigger-less edges, every branch
  taken) misses it — that component is not inescapable — and so publishes nine
  of v9's ten; it would also be a claim about runs the simulator never makes. The
  reading here is a claim about the run the interpreter does make, and the choice
  row says what another tie-break would do.
- **What withholds it, and what does not.** Every step a row stands on is one
  the walk TOOK, from a configuration it dequeued, so neither gate applies: a
  bound elsewhere takes nothing from it (livelock-self under `--max-configs 2`
  publishes the row the whole walk does, on a walk that says it is partial), a
  named trigger is beside the point (the claim is that only an event moves the
  run on), and a cycle the walk did not see whole is not found at all — through
  a configuration whose step a bound refused, or one reached only where the
  budget stops a chase (`go` into a 60-step chain ending in a ten-state cycle:
  the chase stops at the cycle's fifth state, `reach` reports the other five
  unreachable, and the reachable part is a path, not a cycle). In the walk
  without the chase position, which a machine that names no trigger keeps, a
  configuration first reached with the budget already spent records no chase
  step either: review S5's 64-state chain whose last state steps back to the one
  before it (`c0 → … → c64 → c63`) closed a cycle on a step the interpreter
  never fires — its chase lands on `c64` with its 64th step and stops — and one
  state shorter the chase does come back once, and the row stands. It is WITHHELD,
  with a `withheld` line naming the clause in place of the row, where the step
  may not be the interpreter's: a guard the walk could not evaluate among the
  trigger-less transitions out of one of the cycle's configurations (`store` —
  whether the chase fires it and leaves was never decided; `trapguard`'s
  `{degradedA, degradedB}`), or a chase step that is an `after(n)` dwell, which
  the walk takes without waiting it out (`time`). No new exactness clause was
  needed: a machine with either already fails the gate on that clause.
- **The way in, per row.** `entry` is a run the SIMULATOR makes wherever the
  walk holds one (`entryBy: 'simulator'`): every step the transition
  `runStateMachine` takes for its input — the first enabled, never a dwell —
  and the chase still has the budget to go once round when it gets there (the
  node's own chase position in the keyed walk; the number of steps in the walk a
  machine that names no trigger keeps, whose every run is one chase). The walk
  records which of its edges are such steps as it takes them. Where it holds no
  such run, `entry` is its own shortest path (`entryBy: 'walk'`), and the finding
  says so and names the state where the path first parts from the simulator
  (*the way in is a run of the walk, not one `simulate` makes: at `beta` it
  takes a step the simulator does not take there … so `simulate` may never
  enter it*). The hedge used to be printed wherever the machine had a published
  choice row, and review S5 found both halves of that wrong: the walk withholds
  a choice row over an undecided guard strictly inside the choice's level and
  still takes both branches, so a way in only the other branch leads to was
  published unhedged on a machine with no choice row (`wi-hidden-choice`); and
  six of v9's ten rows carried the hedge although every one of the ten is
  entered by the simulator's own run. On v9 none is hedged now; on the trap
  probe `{alpha, beta}` is the simulator's and `{failsafe, failsafeHold}` is
  entered only through `beta -> failsafe`, and says so. The way in is register
  row W7 (`publishable.ts`): an existential witness whose cycle stands per step
  — the per-step alternative, applied always, in place of the relation gate —
  and whose `entry` is the simulator's or worded as the walk's. The trap row's
  re-wording constant (`TRAP_ENTRY_WALK_ADMITS`, printed nowhere) is not used
  for it. While the history map was in the configuration key (T80, §8.9), a
  cycle of substates was first a cycle of CONFIGURATIONS once the composite had
  recorded its history, so `{comp, i1, i2}`, entered at step 1, read `{comp,
  i2, i1}` and `entered in 2 step(s)`; it now reads `{comp, i1, i2}` and
  `entered in 1 step(s)`.
- **What the finding says moves the run on.** On a machine that names a
  trigger, only an event (*moves on only on an event*); on one that names none,
  nothing does, and the finding and the line say the run ends where the budget
  stops it — `FlightModes`, the trap probe and v9's eight machines without a
  trigger. Where declaration order decides at a state of the cycle, the finding
  names the state and says the simulator never takes the other transition; it
  no longer says a run that took it *could leave*, which is false where the
  other branch comes back round (`a -> b` before `a -> c`, and `c -> a`).
- **On `check-behaviour`.** The machine's published rows are filed after every
  property's finding, in `reach`'s words (`livelockFinding`, one composer), and
  move no claim, no count and no exit code: a property that passes over a
  machine that never comes to rest still passes, with the warning beside it. They
  are read off the walk `reach` takes, which as first shipped was one more walk
  of the machine: the branch review measured `check-behaviour` on a generated
  9,641-configuration machine with one property at about 230 ms at `5943654`
  and about 540 ms here. `exploreMachine` now keeps its walk per machine, bounds
  and model revision, so the properties and the rows share one: measured cold
  (a fresh load per run, four runs), one property about 235 → 575 → 290 ms
  (`5943654`, before, after), two properties about 500 → 800 → 280 ms, and a
  property refused before any walk 0 → 290 → 290 ms — that last is the walk the
  rows need, which no property took. `reach` on the same machine is about 240 ms
  at `5943654` and about 290 ms on this branch, the livelock pass's own cost.
  The cost is accepted (§8.16).
  A WITHHELD row is filed there too, since `reporting-residuals` S3, as
  `verification/completion-livelock-withheld` (info, after the published rows,
  one per cycle of states, in the words of `reach`'s `withheld` line); `reach`
  keeps the line, which carries no code. It claims nothing about the machine and
  moves no verdict, count or exit code. This is a scope beyond
  U1's wording (*reach reports it*), taken so a reader of `check-behaviour` is
  not told a property holds over a machine whose chase never rests without
  being told that too; on v9 it is ten more warnings (`check-behaviour
  --element` on each of the ten machines) and no exit code moves.
- **What moved.** On v9, exactly the ten machines of `close-open-items.md` §1.1
  gain one row each — the ten whose interpreter run on no event at all spends
  the budget, and no other: LA `FleetConfiguration {MeshIntact, MeshDegraded}`,
  `SwarmMember::SwarmMemberModes {Nominal, NavigationDegraded}`,
  `SwarmMember::SwarmMemberStates {Landed, Transiting, Watching, Returning}`,
  `GroundStation::GroundStationModes {LinkUp, LinkDown}`,
  `GroundStation::GroundStationStates {Supervising, Recalling}`, and PA's five of
  the same shapes (`GroundStationNode` for `GroundStation`). In the tree, the
  three shipped machines whose trigger-less transitions cycle (`FlightModes
  {manual, autonomous}`, `vehicle`'s `{idling, moving}`, `views-tour`'s
  `{standby, flying}`) and the fixtures with such a cycle gain their rows, and
  the app's Reachability verdict on a machine whose only finding is a livelock
  reads `issues` where it read `holds`. §3.2a's MUST-NEVER *"livelock"* was about
  the trap row and still holds of it: `semantics.mc.traps.test.ts` now asserts
  the word stands on the livelock row, its finding and its withheld line, and on
  no other. The interpreter is the oracle: `semantics.mc.differential.test.ts`
  drives every corpus machine over every event sequence up to length three,
  re-steps each run's last chase through `config.ts`, and requires every chase
  the budget stopped going round a cycle of CONFIGURATIONS to have gone round a
  row's states, and every published row whose way in is the simulator's to be
  one some run goes round — per row, not per machine (it used to skip a machine
  with a choice row, which is the line the hedge was drawn on, in the same wrong
  place).

### 8.9 The history map out of the key — O7 `complex-backlog`, 2026-10-20

TODO T80 (`close-open-items.md` §2.2, O7): `hashConfig` (`config.ts`) put the
history map, each composite's last-active child as `exitTo` records it on every
exit, into the key the walk and the product search visit configurations under.
Only a composite that resumes reads the map (`enterCascade`), and
`exploreMachine` refuses every machine that holds one (`history-state`), so on
every machine it walked the map was state no successor depends on. It split each
configuration by where every composite a run had left was left, and the
configurations multiplied with the composites.

- **What changed.** The map is in the key only where `resumesHistory`
  (`config.ts`) finds a composite that resumes, or a history pseudostate, in the
  machine's region: the test `enterCascade` applies. The walk
  (`walkConfigurations`) and the search (`patterns.ts`) ask once per machine.
  Such a machine is refused before any walk, so no walk keys on the map today;
  the condition keeps the key exact if that refusal is ever lifted.
  `hashConfig`'s default keeps the map, the over-fine key, for a caller that
  does not know the machine.
- **What moved.** Only how many configurations a walk keeps, and what is read
  off that number: `configs`, `depth`, and the length and node order of a way
  in. Five composites of four substates entered and left on events walk 21
  configurations to exhaustion and publish their lists; they stopped at the
  10,000-configuration bound and published nothing
  (`semantics.mc.reach.test.ts`). `composite-trap.sysml`'s trap reads
  `{degraded, sub1, sub2}`, entered in 1 step from `nominal` (it read
  `{degraded, sub2, sub1}`, in 2), and the livelock way in of §8.8 moves the same
  way. Over the 54 state-bearing models of the gate corpus and v9 (`reach`, and
  `check-behaviour --element` on each of their 79 machines, JSON and text),
  `composite-trap.sysml` is the only model whose output moves from `38c8d0b`,
  and only in those figures: no verdict, code or exit code moves.
- **The second multiplier: a step out of a composite stacks.** The TODO's trial
  found that a generated machine whose every substate also leaves for a top state
  still reaches the bound without the map. The cause is the step itself:
  `stepConfig` exits from the leaf down to the SOURCE's level only
  (`exitTo(choice.level)`) and enters the target on top of what is left, as
  `runStateMachine` does. So `first C0_2 then Idle` leaves `C0` on the stack and
  enters `Idle` under it (`[C0, Idle]`), and `first Idle then C1` from there
  gives `[C0, C1, C1_0]`. Each such round trip adds a level: one composite of two
  substates reaches the depth bound (200), five of four the configuration
  bound. At `[C0, Idle]`, `C0`'s own transitions are still enabled, beaten only
  where `Idle`'s accept the same input, and a `state C0` atom holds. The walk is
  faithful to the interpreter here, but the step is a defect of the semantics
  both share, and it gives false verdicts, not only slow walks: on four states
  (`Idle -go-> C0`, `C0 { a -x-> b; b -back-> Idle }`), `check-behaviour
  --pattern 'pattern=absence, scope=after, p=state C0, q=trigger back'` prints
  FAIL (`verification/refuted`, exit 1) with a witness that ends `on back … →
  Idle [holds p, q]`: `state C0` holds at `Idle` only because `C0` was never
  exited, and under UML's reading the property holds. (§8.10: under the step
  that exits `C0`, the `after-until` form that ends the scope at the next `go`
  holds; this `after` form is refuted again, rightly, by `go` entering `C0`
  again.) `reach` on the same machine stops at the depth bound (201
  configurations) and withholds every list. `38c8d0b` does the same. Exiting to
  the least common ancestor of source and target, as UML reads a transition,
  would change what `simulate` does and every verdict on such a machine, so it
  was left open here; §8.10 makes that change. T80 moves no verdict in the gate
  corpus or v9: there only `nest2-into` holds such a step, and that machine is refused
  (`machine-boundary`). A machine T80 brings under the bound now publishes its
  lists, and where it holds such a step, the lists inherit that step's false
  readings. Five composites of four substates entered and left on events,
  where `C0_3` also leaves for a top state (`first C0_3 then Done`), reached the
  configuration bound at `38c8d0b` and withheld every list; they now walk 22
  configurations to the end and print 0 dead and no `no way out` row, because
  `C0`'s own transitions still leave `[C0, Done]` (§8.10: now `no way out …
  Done — reached in 5 step(s)`). With the step leaving `C0`
  itself (`first C0 then Done`), as UML reads it, the same machine prints
  `no way out … Done — reached in 2 step(s), not marked final`
  (`verification/deadlock`). The E2E machine `heavyMachine(6, 4)`
  (`palette-checks.spec.ts`) and the bound fixture of `checks-registry.test.ts`
  reached the bound through it; §8.10 re-makes both.

### 8.10 A step exits to the least common ancestor — O8 `behaviour-lca`, 2026-10-21

TODO "Exit a transition to the least common ancestor of its source and its target"
(`close-open-items.md` §2.4, O8 S1), the second multiplier of §8.9: the step exited
only down to the source's level and entered the target on top, so a step out of a
composite left the composite active, its own transitions enabled and a `state`
atom on it holding, and every round trip stacked one more state.

- **What changed.** `stepConfig` (`config.ts`) exits to the least common ancestor
  of a transition's source and its target, as UML reads a transition. The active
  states that do not also hold the target are exited from the leaf, innermost
  first (`exitTo`, which records each composite's last-active child as before);
  then the effect runs; then the target's enclosing states that are not active
  are entered outermost first (`enterOne`, no cascade into their initial
  substates), and the target with its cascade (`enterCascade`).
  `hierarchyPath` gives the chain of states that holds a target. The
  interpreter's hierarchical path (`runHierRegion`) drives `stepConfig`, so
  `runStateMachine`, `simulate` (the Simulation tab, `SimulationSession`), the
  walk and the property search step one way, and the witness replay of
  `check-behaviour` runs on the same step. The flat path (`runRegion`) enters a
  target alone, so it now takes only a machine with no composite whose every
  target is written directly in its region, or is in no chain of its states.
  For the first the least common ancestor of a step's two ends is the region,
  and its one exit is the same step. The second has no such ancestor, and the
  walk refuses the machine ("What the step cannot read", below), so no verdict
  rests on what the flat path does there: a step into the machine's own root
  stands at the root, where nothing more is offered. A machine
  with no composite whose step targets a node written inside a state (`then
  S::work` into `state S { action work; }`) runs on the hierarchical path
  (`needsHierarchical`): on the flat one it stood at `work` with `S` never
  entered, so `S`'s own transitions were never offered, while the walk stood at
  `[S, work]` — an exhaustive walk then called a state reached that no run of
  the interpreter reached, and passed an absence a run broke. The witness
  replay (`restingLeaves`, `patterns.ts`) reads a fire's entries from the first
  enclosing state it enters, outermost first, down to its target: it read them
  from the target, so every witness through a step into a nested state, from a
  composite to its own substate or from cousin to cousin was withheld as
  `verification/witness-not-replayed` (exit 2), with a reason that said the
  interpreter entered no state.
- **Every transition is external.** The interpreter documented no internal or
  local kind, and the notation has none this tool reads, so the ancestor is a
  proper ancestor of both ends. A self-transition exits its state and enters it
  again, as the old step also did; on a composite it restarts at the initial
  substate. A step to an ancestor exits it and enters it again at its initial
  substate (it stacked it twice: `[C0, C0, a]`). On both, a composite marked
  as a history state resumes instead the child it was just left from (the
  profile's `history` field: `exitTo` records it, `enterCascade` resumes it).
  A step from a composite to its own substate exits the composite and enters
  it again (it dropped the composite: `[b]`); a step into a nested state from
  outside enters its composite first (it entered the state alone), and so does
  a step into a node written inside a state. The semantic profile's six
  fields are unchanged: none of them is how a step exits, and the `history`
  field's reading, "leaving a composite state records its last-active child",
  now holds of every step that leaves one. (§8.13 adds a seventh, `exits`,
  that says how.)
- **What the step cannot read, refused.** A target in no chain of the machine's
  states has no least common ancestor: the machine's own root (`then M` written
  in `state def M`), or a node under an element that is not a state (`then
  act::inner`, under an action). The step reads it as before — exit to the
  source's level, enter the target on top — and the walk refuses the machine:
  `verification/behaviour-unsupported-construct`, construct
  `step-outside-states` (`stepsOutsideStates`, `explore.ts`), with the edge in
  the census's `refused` bucket. Before, `then M` stacked to the depth bound, and
  a step into `act::inner` was walked over the old reading and printed a `no way
  out` row there. A step across a machine's boundary was already refused
  (`machine-boundary`, §8.6) and was read by the interpreter as §8.6 said.
  (§8.12: the interpreter no longer takes a step into the root or under an
  action either; it stops before it and says so. §8.14: nor a step across a
  machine's boundary.)
- **What moved.** On the TODO's machine (`Idle -go-> C0`, `C0 { a -x-> b; b
  -back-> Idle }`) `reach` walks 3 configurations to the end; it stopped at the
  depth bound after 201 and withheld every list. `check-behaviour --pattern
  'pattern=absence, scope=after-until, p=state C0, q=trigger back, r=trigger go'`
  is PASS, exit 0; it was FAIL (`verification/refuted`, exit 1) on a witness that
  ended `on back … → Idle [holds p, q]`. The TODO's own `scope=after` form stays
  FAIL, and rightly: its witness is now four steps, the last of them `go`
  entering `C0` again, and it replays. One composite of two substates and five
  composites of four whose every substate also leaves for `Idle` walk to the end
  (3 and 21 configurations); the second reached the 10,000-configuration bound.
  `first C0_3 then Done` (§8.9) now prints `no way out … Done — reached in 5
  step(s)` (`verification/deadlock`): the old step left `[C0, Done]`, and `C0`'s
  `leave0` left that. In `simulate`, a composite's own transition fires no more
  once a step from one of its substates has left it. On a machine with no
  composite whose step targets a node inside a state, `simulate` enters the
  state first: `then S::work` into `state S { action work; }`, with a
  trigger-less `first S then Idle`, settles back at `Idle` on `go`, so `e` from
  `work` never fires and `Z` is never entered (`aac38fd` stood at `work` and took
  `e` into `Z`); with `first b accept x then c` instead, `[go, x]` ends at `c`
  (it stayed at `b::inner`), timed or not, and the absence of `state b` is FAIL
  (exit 1) on a witness that replays, where `aac38fd`'s walk and interpreter both
  entered `inner` alone and passed it. A witness through a step into a nested
  state, from a composite to its own substate, or between two composites'
  substates replays, so those rows keep the FAIL (exit 1) and COVERED (exit 0)
  they had at `aac38fd`.
- **The fixtures that reached their bound through the old step.** A text-authored
  machine changes its store only through effects the notation does not write, so
  under this step it holds one configuration per state stack, and the
  configuration bound would take ten thousand states. `hierarchical(…,
  sequence)` (`checks-registry.test.ts`) and `heavyMachine`
  (`palette-checks.spec.ts`) are now a procedure of composite stages, entered
  from `Idle` at the first, the last substate of each stepping into the next:
  six stages of 35 substates end 210 steps from the opening, past the depth
  bound, and walk 201 configurations, in one to two seconds in process. In the
  first every substate can also abort to `Idle`; in the second, which the state
  view lays out, every substate but the first can step back to the one before
  instead (two hundred edges into `Idle` cost that layout minutes), and each
  stage can be left for `Idle` from the composite. The E2E test waits for
  the layout before it watches frames, and polls the `running` state every 50 ms:
  the walk in the worker runs for about a second. (§8.13: it now holds the
  walk's answer until the checks made while it runs are done.)
- **No verdict in the gate corpus or v9 moves**, as the TODO said. Against
  `aac38fd`: the verdict differential, 637 of 637 models identical; v9, 25 of 25
  surfaces identical; `reach`, JSON and text, on the 54 state-bearing models and
  v9, 55 of 55 identical; and `check-behaviour --element` on each of their 79
  machines, JSON and text, identical. Among the step edges of every walked machine
  there, and of the repository's fixture and example files, only `nest2-into`'s two
  join a target whose owner is not its source's, and both are refused
  (`machine-boundary`) before and after; no machine there is refused as
  `step-outside-states`. `reach` on v9 takes the same time (54 to 75 ms against 59
  to 71 at `aac38fd`, cold, three runs).

### 8.11 The count line, and a property no machine checks — O8 `behaviour-lca`, 2026-10-21

TODO "Count what fires in reach's N of M transition(s) fired" and "Report a
property no machine checks" (`close-open-items.md` §2.4, O8 S2), both left by
§8.7.

- **What `fired` counts.** `reach`'s count line read one set of the walk, every
  transition enabled at a configuration some explored run reaches — the set
  `dead` is the rest of. So a transition the priority rule beats wherever it is
  enabled, and since §8.5 a completion transition due only where the chase
  budget stops a chase, were counted `fired` though no run takes them: chain65
  printed `66 of 70 transition(s) fired, 4 dead`, `t65` among the 66. The walk
  now keeps two sets. `ExploreResult.enabled` is the old one, and `dead` still
  reads it. `ExploreResult.fired` holds the transitions a step of some explored
  run takes: the innermost level only, and not the completion step one past the
  budget, from a configuration a chase reaches on its last step. The walk
  without the chase position still takes that step on a machine that names no
  trigger, into a configuration it already knows (a 64-step chain whose last
  state steps back, which `recordChase` already kept out of the chase cycles);
  the interpreter never does, and the keyed walk offers no completion there.
  Every other step the walk takes is one some run of the walk takes, the
  tie-break's and the dwells' included, as every figure of the report reads; a
  bound that refuses a step's target refuses where the run goes next, not the
  step. Of the two changes the entry allowed, this is the smaller: the label
  stays `fired` and becomes true, where relabelling it `enabled` would have moved
  the line on every machine. `fired` and `dead` need not add up to the total
  any more: chain65 prints `65 of 70 transition(s) fired, 4 dead`, and the
  70th, `t65`, is neither. `--json`'s `transitions.fired` is the same count.
- **A property on a lone definition.** A `state def` that owns no transition and
  is written inside no machine (`isLoneDefinition`, `patterns.ts`) is no machine,
  and no machine's text holds it, so §8.7's reading, which reports a nested
  definition's carriers on the machine that holds it, never reached what it
  carries: `check-behaviour --element T1::Lone` printed *"`T1::Lone` holds no
  state machine"* (exit 2), or, where machines are written inside it, checked
  the one or listed the several, and never what it carries itself. A reference
  that is such a definition and carries a property now names it
  (`behaviourMachineFor`), as a reference that is a machine names that machine.
  Its carriers are read as §8.7 reads a nested definition's, every one marked
  `stranded`, down to a machine written inside it — a nested definition or a
  composite state that owns a transition, whose carriers are its own.
  `checkProperty` refuses every property about it before reading it, a
  `--pattern` given against it too, which is never walked: `INCONCLUSIVE … — not
  checked`, `verification/behaviour-unsupported-construct`, exit 2, naming the
  definition, with no livelock filed since there is no walk. A machine written
  inside it is checked only by its own name, so the run says nothing of it: the
  review's `top3` probe, a definition carrying `absence` of one of its states
  and holding a machine `Deep` whose own `absence` fails, printed that failure
  under `--element T3::Lone` at `8ecc4fc` (exit 1) and now prints only the
  definition's `not checked` row (exit 2). Each row therefore names the machines
  written inside it (*"The machine written inside it, `T3::Lone::Deep`, is
  checked when it is named itself."*), and `--element T3::Lone::Deep` still
  prints the failure. No verdict is widened: the exit stays non-zero, and each
  row prints the reference that decides the machine inside. A definition like
  this that carries no property resolves as before: refused as holding no
  machine when none is written inside it, and otherwise the one machine inside
  it is checked or the several are listed. The app's Behaviour properties check
  reads the same resolution, so selecting the definition reports the same rows;
  with nothing selected its pick rows list machines only.
- **What moved.** Over the 857-file survey of §8.6 the count moves on one
  machine of 111, the gate corpus's chain65 (`66` to `65`, in the text and in
  `--json`), and no model there holds a lone definition that carries a
  property. Against `aac38fd`: the verdict differential, 637 of 637 models
  identical; v9, 25 of 25 surfaces identical; `reach` and `check-behaviour`,
  JSON and text, on the 54 state-bearing models and v9, 54 of 55 identical,
  chain65's count line the one difference; and `check-behaviour --element` on
  each of their 79 machines, JSON and text, identical.

### 8.12 The searches the walk refused, and a step nothing reads — `behaviour-rest`, 2026-10-21

TODO "Searches the walk still refuses" (O1 S2) and "Read a step into a machine's
own root, or into a node under an action" (O8 S1), `close-open-items.md` §2.5,
wave 2.

- **A run that ends where the budget stops its chase.** A machine that names no
  trigger keeps the relation it states (§8.5), so the property search over it
  does not carry the chase position, and it refused a step one past the budget
  as `boundHit: 'completion'`. That is right where something follows the stopped
  chase and wrong where nothing can: every run of such a machine is the one
  chase from the opening, which the interpreter ends where the budget stops it.
  A monitor that counts round a completion cycle repeats no product state
  inside the budget, so it met the refusal: `bounded-existence` of `b` at most
  40 times round `a ⇄ b` was `inconclusive`, though the run enters `b` 32 times
  in its 64 steps and ends. The search now ends that run there (`budgetEndsRun`,
  `patterns.ts`): the step past the budget is one no run takes, so it is not
  taken and is no bound. That is exact for the INTERPRETER's runs — `reach`'s
  readings and a safety `pass`'s. A liveness row reads the same relation and a
  different run set: the specification's run does not end where the
  interpreter's chase budget stops it, because a completion step is still due
  there and a live environment takes it. The liveness fence layer below
  therefore reads such a state as a CUT and refuses unless the monitor state
  there survives every continuation. On such a machine every step is a
  completion step, so a product node's chase position is its depth, and the
  breadth-first order meets every node first at its smallest: a node is admitted
  exactly when some run of at most `maxCompletion` steps reaches it. The rule
  holds only where nothing follows a stopped chase: no trigger in the alphabet
  and no walkable dwell. A trigger-less transition carrying `attrs.after` (set
  only through the API) is fired by a clock advance where the chase stopped, and
  the chase goes on: on `a ⇄ b` with `a -> b` such a dwell, one advance of 5
  takes the run into `b` 65 times. So there the search still refuses (permanently,
  §8.16), and that is the shape `semantics.mc.patterns.test.ts` now pins the `completion` advice
  on. The H2 order of §8.5 stands: the budget gate is read before the violation
  test. `at most 40` and `at most 32` are `pass`, `at most 31` is `fail` on the
  run itself (a 63-step witness that replays). §8.5's own H2 probe (`absence x
  after a3` under `maxCompletion 5`) goes from `inconclusive` to `pass`, which
  is true of the interpreter's runs: the detour's run stops at `a5`, and the
  other branch never opens the scope.
- **What a dropped step may not decide (the branch review).** The search folded
  each successor's `activated` and `pSeen` into the run's flags before the
  budget gate, so the step it then dropped still counted. Before `budgetEndsRun`
  that was harmless, since the same step set `boundHit` and the row was
  inconclusive; with the drop, the walk stayed exhaustive and a scope only the
  dropped step opened or closed turned a vacuous row into a `pass`, exit 0. The
  review's `cyc65` is a trigger-less cycle of 65 states: the one run is
  `s0 … s64`, the budget stops it there, and `reach` says `t64` (back to `s0`) is
  taken by no run, while `absence of s1 between s64 and s0` printed `PASS …
  exhaustive`, counting the `s0` after `s64` as closing the segment
  (`universality` and `bounded-existence` between, and `precedence` after `s64`
  with `p = s0`, the same). The flags now fold after the gate, only for a node
  the search admits, and all four rows are `vacuous` again. Folding after the
  `seen` test as well loses nothing: both flags are in the monitor, which is in
  the key. The valuation still reads a step the gate drops, and over a walk
  that finished cannot refuse a row there: where `budgetEndsRun`, a node's chase
  position is its depth, and the walk without the position met no configuration
  past the budget that it had not admitted inside it, so that configuration was
  valued first, inside the budget. Over a walk that did not finish it can, and
  that refusal fails closed: no pass or vacuity stands on such a walk.
  `semantics.mc.patterns.test.ts` pins `cyc65` beside the count, and
  the 64-state cycle, whose step back is the 64th and taken, decided on the same
  rows.
- **The depth bound counts events.** On a walk that carries the chase position
  the depth bound counted every step, and a chase the budget stops costs 64 of
  them. So four completion cycles stacked one behind another, each left on an
  event, put `z` 260 steps out, past `maxDepth 200`, though `[e1, e2, e3, e4]`
  takes a run there: `reach` stopped at depth 200 after 201 configurations and
  withheld every list, and `absence z` was refused. The bound now counts the
  events a run takes from the opening (`Frontier.events` in the walk,
  `ProductNode.events` in the search). A completion step is not counted: the
  chase budget bounds those after every event, and the walk without the
  position cuts a longer chase as before. The printed `depth` is still the
  walk's steps, so `reach` on that machine prints `261 configuration(s)
  explored, depth 260` beside `maxDepth 200`, and `absence z` is `fail` on a
  260-step witness that replays. The printed bounds now read `maxDepth 200 events`: the
  value is kept and counts events; where a machine has no completion step, events and steps
  are one count. No verdict can be widened by the measure either: a cut of
  either kind sets `boundHit`, the search order is unchanged, and a walk the
  old measure did not cut admits the same nodes in the same order, so only a
  walk the old measure cut can move, toward finishing. The search still reads a
  step's violation before it gates where the run goes next, so a breach on the
  step that crosses the bound is found, as before.
- **A step nothing reads, refused on both sides.** A step into the machine's
  own root or into a node under an action has no least common ancestor
  (§8.10). The walk refused the machine (`step-outside-states`), and the
  interpreter still took the step the pre-§8.10 way: standing at the root or at
  the node under the action, or, under a composite, restarting at the initial
  state with the composite still stacked (`[C, M, a]`). Neither UML nor this
  profile gives such a step a reading: a UML transition targets a vertex of a
  region, and neither the machine itself nor a node of an action is one, and
  restarting the machine would invent whether the root's own phases run. So,
  as the entry's second way to be done, the simulator refuses it too.
  `runStateMachine` stops where the run stands, before the step, takes no step
  after it whatever it is driven with, and returns `refused` (the transition,
  its source and target, and the label it would have fired under) with
  `complete: false`. Both interpreter paths do, on an event, a clock advance or
  a completion. One predicate decides it, `stepOutsideStates` (`config.ts`),
  read by the walk's `stepsOutsideStates` and by the interpreter; it is the
  walk's old filter (an end outside the region's nodes is a crossing, and a
  crossing is not this). A step across a machine's boundary was not refused
  here: the interpreter still read it as §8.6 said (§8.14 refuses it too). The refusal reaches every
  surface. `SimSample.refused` drives the Simulation tab's Stopped line
  (`sim-refused`), `executionReport`'s `refused` carries the sentence
  (`refusedStepSentence`) that the app's Simulate trace prints on its header,
  and the `step-outside-states` detail and its catalogue entry say the
  simulator does not take such a step either. Probes, pinned in
  `semantics.mc.reach.test.ts`: `Root1` (flat path), `Root2` (under a
  composite, which restarted at `[C, M, a]`), `Root3` (a completion into the
  root) and `Act1` (a node under an action).
- **What the stop is said to be (the step's review).** The sentence is
  composed once, when the sample is captured (`SimSample.refused.sentence`,
  as `executionReport` composes its own): the Stopped line used to be rebuilt
  from the live model on every render, and an edit in place, which does not
  stop the session, made it name the deleted edge by its raw id. Play stops at
  a run at rest (`simulationAtRest`: complete, or stopped), where it ticked on
  to the sample cap. Two runs are worded apart, both reachable only outside
  the walk's machines. On a parallel machine (a state definition or usage
  marked `parallel`, SysML v2 §7.18.2, or `attrs.parallel` from the API; refused
  by the walk as `parallel-regions`) each region is driven on its own
  over the whole script, so the stop is the region's: the other regions fire
  on, and a sentence saying the run "takes no step after it" was contradicted
  by the Fired line of the same sample. The sentence now says the other regions
  run on, and `SimRefusal.stopsRun` is false there, so Play goes on (until every
  region has refused, §8.16). *Superseded 2026-11-20: a parallel machine root is
  performed concurrently like a parallel state, so a refusal stops every region
  and `stopsRun` is true.* And
  `executionReport` runs every element that owns a transition, a composite
  written inside a machine among them: a composite `C` holding `c2 -re-> C`,
  run alone, stops there too, since it has nothing above it to exit to, but
  in the machine that holds it the step exits `C` and enters it again (§8.10,
  and `reach` walks that machine exhaustively), so the sentence names the
  composite and that machine instead of calling `C` "the machine itself".
  Only where a machine holds it: the first cut took the outermost state above
  the composite for its machine, whether or not that state owned a transition,
  and on `state S { state C { … } }` (or a lone `state def` around `C`) said
  that `S` would exit `C` and enter it again, where `S` is no machine, `C` is
  (`stateMachinesIn`), and `reach` refuses the same step as one into `C`, the
  machine itself (the branch review's H1 and H2). The holder is now the
  machine whose region holds the composite (`machineHolding`, `explore.ts`),
  and where none does the sentence is the plain one, in `reach`'s words.
  The parallel machine and the composite, both ways, are pinned in
  `simulate.test.ts`.
  *Superseded 2026-12-27: `executionReport`, `simulate`, the Simulate button
  and the Simulation tab run the machines of `stateMachinesIn` and no state
  inside one alone, which would start from values no run of its machine gives
  it. The sentence is left for a direct call of `runStateMachine`.*
- **What moved.** No output in the gate corpus or v9 moves: no property there is
  a count the search refused past the budget, no walk there reached the depth
  bound on its steps with fewer events, and no machine there holds a step into
  its root or under an action. Against `9202964`: the verdict differential, 637
  of 637 models identical; v9, 25 of 25 surfaces identical; `reach`, JSON and
  text, on the 54 state-bearing models and v9, 55 of 55 identical; and
  `check-behaviour --element` on each of their 79 machines, JSON and text,
  identical. In the tree, two pins of
  `semantics.mc.patterns.test.ts` move toward the interpreter: §8.5's H2 probe
  (`inconclusive` to `pass`), and the advice test, whose `completion` and
  `depth` refusals now stand on the dwell probe and on a run of 202 events. The
  differential test gains a count oracle: on every corpus machine that names no
  trigger and steps on no dwell, `bounded-existence` of each nameable state is
  decided at the run's own count and at one fewer, and never passes below the
  count the declaration-order run makes. The branch review added its scoped
  half: where the walk also meets no choice, so the declaration-order run is
  the only one, `absence of r between q and r` passes exactly where that run
  closes a segment and is vacuous where it does not, and `precedence` after `q`
  with `s = q` passes exactly where an `r` is on the run at or after the first
  `q`, for every `q` on the stack the run ends at and every `r` (and `between`
  the other way round). On `edge-chain62` (`q = c64`, `r = c63`) both rows were `pass`
  before the flags moved behind the gate.
- **A cut is a boundary, not an end (the liveness fence layer, S1 of the
  sm-live wave, 2026-12-10).** The `budgetEndsRun` paragraph above stands for
  the interpreter's runs, and a liveness row reads the same relation over a
  different run set, so the search now records the product states at which the
  budget cut the run (`LiveGraph.cut`, `patterns.ts`): the keyed chase stop,
  and an unkeyed step past the budget marked BEFORE the `seen` test — the
  closing step of a completion ring used to elude the budget gate because the
  `seen` test ran first and the dropped step left no mark at all; the mark is
  placed before `seen`, so that step cannot be dropped unseen, and the lasso no
  longer publishes "nothing is enabled there" about a node with an enabled
  completion (`61+4 ring`, `existence Z`, `maxCompletion 64`: was `fail`
  stutter, now `inconclusive`). A cut is harmless exactly when no
  continuation can still break the property from the monitor state there
  (`monitorSaturated`, an O(1) cell the state's pattern and scope decide):
  `existence` `globally`/`before` need `!pending`, `existence after` needs
  `activated && !pending`, `response before` needs `closed`, and NO other cell
  survives — a later P or Q arms an obligation the specification's run past the
  cut would owe. Any unsaturated cut is `inconclusive` under
  `verification/behaviour-unsupported-construct` with the cut sentence, and a
  decided row on a cut graph says how many states the budget fenced. Two
  further sound refusals, both measured at HEAD as wrong letters: a
  `before`/`between` run that keeps the scope open owing forever is refused
  (`lassoOf` reads only the scopes whose violation is an infinite owed run, so
  HEAD passed it on a pass sentence that claims no run owes forever — the
  `between`/`before` probe on `A ⇄ B`), and a row the cut relation would call
  VACUOUS is refused, because vacuity is a claim about the whole machine and
  the antecedent or P may lie past the cut (`existence before p=s0 r=s69` over
  a 70-state chain was `vacuous` at `maxCompletion 64` and `pass` at 100;
  `response P=s1∨s65 S=s1` was `pass` at 64 where 100 answers `fail`). The
  shipped coarse refusal for a
  completion livelock or a budget cut stays VERBATIM in this step, so the
  layer can only turn a decided row into a refusal, never the other way: of
  the golden fixture's 84 rows, 0 move, and the rows it refuses were
  already-shipped wrong letters.

### 8.13 The exits field, a lone definition where nothing names it, and the count's gap — `behaviour-rest`, 2026-10-21

TODO "Print the exits choice in the semantic profile" (O8 review), "Offer a lone
definition's properties where nothing names it" (O8 S2), and two of the three
optional entries: "Name the transitions reach counts neither fired nor dead" (O8
S2) and "Make the palette's worker E2E independent of a one-second walk" (O8
S1); `close-open-items.md` §2.5, wave 2. The third, "Compare the stack in the
witness replay", is left: the interpreter returns its active leaves, not its
stack, and its `visited` list records what a step enters but not what it exits,
so a stack rebuilt from it cannot catch a state the walk keeps and the
interpreter left — the very shape §8.10 fixed.

- **A seventh profile field, `exits`.** §8.10's reading — a step exits to the
  least common ancestor of its source and its target, and every transition is
  external — moved verdicts that none of the six fields showed: the absence of
  `state b` on nd1 went from PASS to FAIL, and the TODO machine's `after-until`
  from FAIL to PASS, under a profile that printed the same six lines before and
  after. `SEMANTIC_PROFILE` now carries `exits` between `priority` and
  `history`, with its provenance `config.ts — stepConfig, hierarchyPath,
  stepOutsideStates` (symbols, as the provenance test reads them). Its reading
  says what is exited and entered and in which order, that a self-transition,
  a step to an ancestor and a step from a composite into one of its own
  substates exit that state and enter it again, that a step into the machine's
  own root or under an action is taken by neither side (§8.12),
  and that a step across the machine's boundary, which the walk refuses, was
  still taken the old way by the interpreter (§8.6; §8.14 reworded the field:
  neither side takes it). It is one constant
  rendered into both reports (trap 57), so it moves every `reach` and
  `check-behaviour` text and JSON payload by one profile row, and that is the
  re-record: the three field arrays (`semantics.mc.reach.test.ts` and the two
  in `cli.sysprose.test.ts`), the guide's "names seven things" and
  `CONFORMANCE.md`'s "seven-field semantic profile", each held by a
  `docs-counts` claim, and the scorecard row's "seven-field profile", which no
  claim holds (trap 83). `semantics.mc.patterns.test.ts` pins the field against the
  interpreter, as it pins the other six: a step out of a composite leaves it, so
  the composite's own transition is not offered at the target, and a
  self-transition on a composite restarts it at its initial substate; and the
  walk agrees, `absence of state C0` and of `state Z` passing from `back` until
  `go`, both FAIL under the old step. The first wording of the reading ("the
  active states that do not also hold the target are exited") was UML's LOCAL
  reading on the one shape where local and external differ, a composite's step
  into its own substate (`C -jump-> C::b`): `C` holds `b`, so it read `C` as
  kept, where `stepConfig` exits it and enters it again (the step review's
  probe: `performed enterC, leaveC, enterC`). It now names the source and the
  states below it as exited first, and the same test pins that shape: the
  interpreter visits `C` twice and runs `leaveC` before the second `enterC`, and
  the walk FAILs the absence of the store value `leaveC` writes.
- **A lone definition where nothing names it.** §8.11 reported a lone
  definition's carriers when `--element` named the definition itself, and
  nowhere else. The package holding it beside two machines listed the two and
  left it out; the package holding it beside ONE machine was answered with
  that machine, so the definition's properties were passed over in silence and
  the run exited 0 when the machine's own held (the `T5` probe: `--element T5`
  printed `T5::M — 1 property: 1 pass`, exit 0); and a state written in it was
  refused as *"holds no state machine"* with no word of the definition. Such a
  definition now counts beside the machines a reference holds
  (`loneCarriersIn`, `patterns.ts`: the lone definitions at or under the
  reference that carry a property, outermost only, since an outer one's
  `propertiesOf` reads an inner one's carriers): a reference holding it and a
  machine, or two of them, is refused with each listed and the definition's
  line saying what naming it reports; one holding it and no machine names it,
  as one holding a single machine names that. A state written in it is refused
  with the definition named (`behaviourNoMachine`, `report-lines.ts`), saying
  whether it carries a property and naming the machines written inside it;
  where lone definitions nest, the definition named is the outermost that
  carries a property, the one `loneCarriersIn` lists (the first cut named the
  innermost, so a state in an inner definition that carries nothing inside an
  outer one that does was told *"it carries no property"*, with the outer one
  never named: the step review's `D` probe), and the innermost where none
  carries one. The climb stops at a machine: a state of a definition that owns
  no transition, inside a machine written in a lone definition that carries a
  property, named that outer definition, whose run reports its own carriers
  and not the inner definition's, which the machine reports, as not checked
  (the branch review's climb probe). The first owner that owns a machine now
  ends the climb, and the machine whose region holds it is named, in
  `noMachine`'s words (*"… — it is inside `P::Outer::Mach`, which is one"*),
  as for the inner definition itself. `reach` named neither at first, since
  naming the definition reports nothing to it; since `behaviour-small` S2 it
  names the same holder in the same words, bar the property clause (§8.15).
  The `--element` help says all of it. In the app, the
  pick rows with nothing selected list what carries a property, machines and
  such definitions alike, and every machine only when nothing does (the first
  cut fell back to every machine whenever no MACHINE carried one, and listed
  machines that decide nothing beside the one carrier); a refused package's
  rows include such a definition; a state in one that carries a property
  offers it as the pick, and a state in one that carries nothing offers the
  machines written inside it; and the run of the definition itself adds a
  `checks/pick-machine` row for each machine written inside it. The
  catalogue's `checks/pick-machine` entry says so. No
  verdict is widened: every new outcome is a refusal or a `not checked` row,
  exit 2, and the machine a reference used to answer with is still checked by
  its own name.
- **The count's gap, named.** §8.11 left `fired` and `dead` free not to add up
  to the total, and named nothing in the gap. `MachineReach.transitions` now
  carries `enabledNeverFired`: the transitions enabled at a configuration some
  run reaches and taken by no step of any, which over an exhaustive walk is
  true of the interpreter's runs too (the walk takes every step the interpreter
  could, the tie-break's other branch included). It is gated with `dead`, and
  empty whenever `dead` is withheld. The count line names its size where it is
  not zero (`65 of 70 transition(s) fired, 4 dead, 1 enabled and never fired`)
  and a `never fired` row with no code names each, after the `dead` rows: not a
  finding, since the chase budget or the priority rule keeping a run from a step
  is the interpreter as the profile describes it.
- **The worker E2E no longer races the walk.** TODO "Make the palette's worker
  E2E independent of a one-second walk" (O8 S1, optional). `palette-checks.spec.ts`'
  'a state-machine check runs in a worker' polled `running` every 50 ms and made
  its while-it-runs checks (Statistics answered, `reach` still `running`) inside
  the second the walk takes, which load could squeeze. It now holds the check's
  result in the page until it releases it (`holdWorkerReplies(page, 'results')`,
  a wrapper the test installs over `Worker` before the page loads, which lets the
  load's measured texts through and holds only a reply that carries `result`):
  the run goes from `checking the load…` to `running` and stays there, its walk
  done in the worker, until the test is through. No source changed for it; the
  frame comparison with the page's own run is as before.
- **What moved.** Against `9202964`: the verdict differential, 637 of 637
  models identical; v9, 25 of 25 surfaces identical (none of them runs `reach`
  or `check-behaviour`). `reach` and `check-behaviour`, JSON and text, on the 54
  state-bearing models and v9: 55 of 55 differ, every one by the `exits` row
  alone — three JSON leaves and one text row added, the four fields after it
  renumbered — and chain65 also by `t65`, named on its count line, on a `never
  fired` row and under `transitions.enabledNeverFired`. `check-behaviour
  --element` on each of their 79 machines, JSON and text: 49 of the 55 models
  differ, by the `exits` row alone on every machine, and the 6 with no machine
  are identical. No verdict, code, exit status, witness or figure moved; the only
  machine of the corpus and v9 whose count line has a gap is chain65's. No model
  there, in the repository's examples and fixtures, or v9 holds a lone
  definition that carries a property, so the resolution of a reference moves
  nowhere on them.

### 8.14 A step over inherited states, and a step across a machine's boundary — `behaviour-small`, 2026-10-28

TODO "Walk a step written over inherited states" (O1 S3) and "Take a step
across a machine's boundary alike in the walk and the simulator" (behaviour-rest
S1, observation); `wave3-plan.md`, the maintainer's decision on the second:
where the walk refuses a step across a machine's boundary, the simulator
refuses it too, unless this plan and UML make a reading clear.

- **The inherited step stays refused, and §8.6 now says why.** The goal was a
  reading that walks `Base` and `Derived` together. It needs the walk and the
  interpreter to read the pair the same way, and they cannot yet: the
  interpreter reads a machine's own region only (`regionDescendants`,
  `regionTransitions`), so on `state def Base { state a; state b; state c;
  transition ab first a accept go then b; } state def Derived :> Base {
  transition bc first b accept more then c; }` a run of `Base` on `[go, more]`
  fires `ab` and rests in `b`, never taking `bc`, and a run of `Derived` has no
  state (`visited`, `fired` and `finalState` empty); a typed usage `exhibit state
  m : Modes { … }` reads the same. A joint walk would publish `c` reachable, or
  `no way out b` removed, about runs no simulator takes, and walking only one
  side would give up the invariant that every published witness replays through
  `runStateMachine` (§8.5). The reading that closes it puts inherited states and
  transitions in a machine's region for both engines (their ids and
  `hierarchyPath`, the atoms, the edge census, what a redefined state or
  transition means, the properties a base carries, the names a report prints),
  which is a feature and is left as the residual TODO entry. Nothing changes in
  the refusal's text; `semantics.mc.reach.test.ts` ('names the inheritance …')
  now pins the interpreter's side of the argument beside the walk's.
  **Since B-walk (2026-11-10) this is built.** `machineRegion` reads a machine
  through its general: a `state def Derived :> Base`, or a typed `exhibit state m
  : Modes { … }` that owns a step, has Base's region (ids kept, Base's nodes
  first, `inheritedFrom` naming Base, `parentOf` Base's root the machine) plus its
  own, and the walk, the atoms, the edge census and the interpreter all read that
  one view, so a run of `Derived` on `[go, more]` fires `ab` then `bc` and the
  walk publishes `c` reachable and a deadlock there, about a run the simulator
  takes. Base is walked alone and never takes `bc` (a step covered by a
  specialiser's view is no crossing of Base's boundary). Inherited steps come
  first in a state's declaration order (a state with two enabled steps is a
  `nondeterministic-choice` either way). A typed usage with no step of its own is
  no machine and is reported through its definition. The properties a base
  carries are checked on the base, and the specialisation's report says how many
  it does not check. A bare `state :>> b;` redefining a direct state of the
  general is read as that state (a step naming it resolves to `b`); a named
  `state r :>> b { … }` is `r` in its place, over a `b` holding substates and steps merged with its own body (`b`'s first; no name twice); a transition
  redefinition (API only) replaces the inherited step when it states both ends
  and every attribute of it; two general machines are read in declaration order
  when they share no name. Still `machine-boundary`: a redefinition over a state
  holding an entry/do/exit, attribute, start or redefinition, an unnamed or nested one, any other redefinition, two generals
  that share a name, two starts, a cycle or a chain over eight
  (`MachineRegion.refused`); the general is refused with it.
- **The simulator refuses a step across the machine's boundary.** The walk's
  `machine-boundary` (§8.6) is a step edge with an end outside the nodes of the
  machine's region: into a nested `state def` (a machine of its own or a
  definition no walk enters), into another machine, or out of one. The
  interpreter took such a step the old way (exit down to the source's level,
  enter the target on top) and stayed in the far state, and a composite the
  Simulate button runs on its own took a step out of itself to a state of the
  machine that holds it the same way. Neither reading is the model's: UML has no
  transition between regions of different machines, §8.6 found that neither
  reading of a nested definition's edge is the model's, and a composite run
  alone has nothing above it to exit to. So `stepAcrossBoundary`
  (`config.ts`: an end that is not a region node, `isRegionNode`, the test
  `boundaryCrossings` applies) is read by both interpreter paths beside
  `stepOutsideStates`, and a run that comes to such a step stops where it stands
  without taking it, takes no step after it, and is not `complete`
  (`StateRunResult.refused`, §8.12). The refusal reaches the Simulation tab's
  Stopped line, the Simulate trace and the witness replay through
  `refusedStepSentence`, which words this step for what it is (`` `…::ai` leads
  from `…::a` to `…::Inner`, and `…::Inner` lies outside this machine’s region,
  a machine of its own. Each machine steps only by its own transitions … ``).
  The two predicates are disjoint, so a step into the machine's own root keeps
  its §8.12 wording, and a composite that steps into itself keeps the holder
  sentence. A step written outside a machine's region (`foreign` in
  `boundaryCrossings`) is in no interpreter's relation and was never taken.
- **The `exits` field says so.** The semantic profile's `exits` reading no longer
  says the interpreter takes a step across the boundary the old way; it says
  neither side takes it, and its provenance names `stepAcrossBoundary`. The
  field is one constant rendered into both reports, so it moves every `reach`
  and `check-behaviour` payload by that row (below). The row does not carry the
  Simulate-button case (a composite run on its own stepping out into the machine
  that holds it): the explorer takes that step as an ordinary one inside the
  holding machine, so a row printed under "the reading every verdict holds
  under" must not say the walk refuses it; the case stays in this section and
  in the guide. `stepConfig`'s old
  null-path branch (a target with no chain of states) has no caller left and
  stays as the code that would read it.
- **What moved.** Against `b635385`: the verdict differential, 637 of 637 models
  identical; v9, 25 of 25 surfaces identical (neither runs `reach`,
  `check-behaviour` or the simulator); `reach` and `check-behaviour`, JSON and
  text, on the 54 state-bearing models and v9: 55 of 55 differ, every one by the
  `exits` row alone (the reading and the provenance in the JSON, one row in the
  text), and `check-behaviour --element` on each of their 79 machines, JSON and
  text: 49 of the 55 models differ, by the `exits` row alone on every machine,
  and the 6 with no machine are identical. No verdict, code, exit status,
  witness or figure moved. Over the 857-file survey of §8.6 (the gate corpus,
  every `.sysml` under `test/` and `examples/`, and v9), checking every element
  that owns a transition, not only the machines `reach` walks, the only step
  `stepAcrossBoundary` holds is `nest2-into`'s two (`ax` and `yb`), on machines
  both sides refuse; no composite the Simulate button would run on its own steps
  out of itself to a state outside its region. The Simulation tab's Stopped line
  is the one place a user sees the change, and only on a model that writes such
  a step.

### 8.15 Four optional residuals of the behaviour entries — `behaviour-small`, 2026-10-29

- **A state def used as a state's type is not lone: decided, it stays one.**
  `state def Modes { state x; state y; }` typed onto `state m2 : Modes` inside
  machine `M` is still a lone definition (`isLoneDefinition` reads ownership
  only), and its properties are still `inconclusive`, `… — not checked`, exit 2.
  Placing it in `M` would need the reading §8.6 and §8.14 argue against for a
  specialisation: the walk and the interpreter list what a machine OWNS
  (`regionDescendants`, `regionTransitions`), so no run of `M` ever enters
  `Modes::x`. A property over `x` read from `M` would be a claim about a state
  nothing visits: an absence would pass vacuously. Nothing in this plan or in UML makes a typed state's definition
  part of the typed state's runs, so the refusal is the sound reading until
  inherited and typed members have a region (the residual entry of §8.14).
  `semantics.mc.reach.test.ts` pins it: M's walk and the interpreter's visits
  leave `x` and `y` out, and the definition is a lone carrier.
- **`reach` names the holder in its refusal.** `reach --element P::Lone::b` and
  `reach --element P::Outer::Mach::Inner2::x` print the words
  `check-behaviour` prints (`behaviourNoMachine`, `report-lines.ts`), minus
  the clause about properties, which `reach` has no use for: *"… holds no state
  machine — it is inside `P::Lone`, a `state def` that owns no transition and is
  written inside no machine, so no walk stands on its states"*, with the machines
  written inside it named, or *"… — it is inside `P::Outer::Mach`, which is
  one"*. The refusal's `holder` stays a machine or null: naming a definition as
  a pick would offer `reach` something it reports nothing for. Only stderr text
  of a usage error (exit 2) changes; no verdict, count or JSON payload does.
- **The witness replay compares the stack.** `StateFire.stack` is the active
  stack (outermost first) the hierarchical interpreter leaves after each fire;
  `replayWitness` compares it with the trace step's `stack` after the leaf test
  passes, and a run that stands in the witness's leaf under other states is a
  departure (*"at step N the witness stands in `A::c::y` and the interpreter in
  `A::c` > `A::c::y`"*). The flat path keeps no stack and compares the leaf as
  before. The field does not reach `executionReport`, which publishes only the
  count of fires, nor `SimSample.fired`, which copies four fields; the walk and
  the interpreter share `stepConfig`, so on the corpus the two stacks agree and
  no witness is withheld by it. It is a guard for a split the shared relation
  does not have today, as the differential's three flat-path machines were. The field is optional and set on the hierarchical path only; it is
  also on the SDK's `runStateMachine` result (`StateRunResult.fired[i].stack`), absent for a flat machine.
- **Every region's refusal on a parallel machine: closed by §8.16.**
- **What moved.** Against `b635385` (this step on top of §8.14): the verdict
  differential, 637 of 637 models identical; v9, 25 of 25 surfaces identical;
  `reach` and `check-behaviour`, JSON and text, on the 54 state-bearing models
  and v9: 55 of 55 differ by §8.14's `exits` row alone, and none by this step;
  `check-behaviour --element` on each of the 79 machines: byte for byte the
  same on all 55 files as in a capture made before §8.14's commit, and
  against `b635385` the 49 files that differ do so by §8.14's `exits` row alone. No model of the corpus or v9 is
  refused by `reach --element` for a state in a lone definition, so the new
  words reach no capture; the replay's stack test withholds no witness (the
  replay sweep of `semantics.mc.differential.test.ts` is green and no
  `check-behaviour` row on the 55 files changes).

### 8.16 Four open behaviour entries closed — `parser-pass`, 2026-11-02

Three are decisions taken to leave the code as it stands and say so, and one is a
change. The three decisions were delegated to this round by the coordinator under
the standing instruction to continue without asking; each can be reversed by
reopening the entry named.

- **Every region's refusal on a parallel machine (changed; superseded
  2026-11-20 — the regions are performed together and one refusal stops the
  run, `regionCount` is 1).** A parallel
  machine (`parallel` in the notation, or `attrs.parallel` from the API) drives
  each region on its own over the
  whole script, so a step a region does not take stops that region. Until now
  `StateRunResult.refused` named the first region's refusal only, the sentence
  said the machine's other regions run on whatever had happened to them, and
  `SimRefusal.stopsRun` was false for every parallel machine, so Play ticked on
  over a run that nothing advanced. Now `StateRunResult.refusals` lists every
  region's refusal in region order (`refused` stays its first element) and
  `regionCount` says how many regions were driven; both are set exactly when
  `refused` is. `refusedStepSentence` takes the count (`regions`) and words it:
  one region refused and the rest run on (the §8.12 sentence, unchanged);
  several refused and the remaining ones run on; every region refused, *"and so
  does every other region of the machine at a step it does not take, so the run
  stops"*; and a parallel machine with a single region is the whole run, worded
  as a machine that is not parallel (it used to say "the other regions run on"
  with none to run). `refusalStopsRun` reads all the regions, so
  `SimRefusal.stopsRun` is true exactly when the machine is not parallel or every
  region has refused, and `simulationAtRest` stops Play there. `SimRefusal.others`
  and the `executionReport` row's `refused.others` carry the other regions'
  refusals, each with its own sentence, only where a second region refused; the
  Stopped line and the Simulate trace print them all. No verdict stands on it,
  since the walk refuses every parallel machine (`parallel-regions`). A machine
  that is not parallel, and a parallel one where one region refused, read
  exactly as before.
- **A count past the budget where a trigger-less dwell follows: the completion
  refusal is permanent (decided).** The case is a walkable trigger-less
  transition that carries a numeric `attrs.after`, which only the API can set.
  A clock advance fires it where the chase stopped and the chase goes on, so a
  run's chase position is not its depth there, and `budgetEndsRun` (§8.12) does
  not hold. A search on such a machine that comes to a step past the budget
  refuses it (`boundHit: 'completion'`, inconclusive), and that stays. Carrying
  the position and offering the advance where a chase stops would decide rows
  that a refusal now withholds, on a shape no source text can write and no
  corpus, example or v9 model has; a false decision is worse than an
  abstention, and the refusal is sound. It moves no verdict.
- **The Simulate trace of a composite stops at the boundary (decided).** A
  composite state the Simulate button runs on its own, and that steps out to a
  state of the machine that holds it, stops at that step (§8.14, the Stopped
  line), where the explorer and the holding machine's own run take it as an
  ordinary step. That is the intended behaviour: the trace of a composite run on
  its own is the composite's machine, each machine steps only by its own
  transitions, and there is nothing above the composite in that run to exit
  into. To follow the holding machine the trace would have to run the holder,
  which is what selecting the holder does. No corpus, example or v9 model has
  such a step.
- **The livelock pass's cost is accepted (decided).** The pass of §8.8 makes
  `reach` about 20% slower than at `5943654` on a generated
  9,641-configuration machine (about 240 ms against about 290 ms, the figures
  in §8.8). It was not re-measured for this decision, because the machine was
  not idle (other branches were running their gates); the §8.8 measurement,
  taken paired and cold, stands as the last one. A cost of about 50 ms on a
  machine of that size, for the finding of §8.8, is accepted. If it grows with
  the machines, the pass is the place to optimise.

### 8.17 A completion transition out of a composite waits for its final substate — `sm-compcomp`, 2026-11-20

A trigger-less transition out of a composite state used to fire at once on entering it, so a machine such as
`c { then x; state x; state y; transition first x accept e then y; }` with `transition first c then z` ended in
`z` immediately and `c::y` was reported unreachable. SysML v2 Part 1 §9.2.11.2.1 says a transition with no accepter
follows the COMPLETION of its source's performance, after its middle — the do action and the substates. Now
`stateCompleted` (`src/semantics/mc/config.ts`), asked by `stepCandidates` for every completion input, so by the
interpreter and by the walk alike, enables such a transition only when the composite's active leaf is a final
state (`then done`), recursively; a simple state still completes after its entry/do; a parallel state completes
when every region is final (the earlier special case, now the same rule). A composite holding an active parallel
state does not complete until it exits. A machine's own completion transitions are unaffected. Not read: a
composite whose do action is still running and history re-entry are not distinguished (actions are instantaneous).

### 8.18 Liveness decided over the interpreter’s product relation — `sm-live`, 2026-12-10

`existence` and `response` are decided by a **lasso search over the product of the configuration graph
and a scope monitor**. This section is the rule the shipped engine applies, the argument that its
letters are true of both run sets a reader can have in mind, and the record of what moved; it supersedes
§3.5a’s acyclic HELD design and the two exit-contract rows predicted there.

**The rule, in code order (`livenessRow`, `src/semantics/mc/patterns.ts`).** The walk gate first — the
same publishability conjunction a safety `pass` stands on (`decreasingOk`: no bound hit, no undecided
guard, no unsupported construct, every named trigger offered), a `before`/`between` owed run as a run
and not a verdict. Then: gate refusal → unclocked-dwell refusal → the product search → `found.refusal`
→ `!exhaustive` → **the cut fence** → finite violation → lasso → **the `before`/`between` scope fence**
→ **the vacuity fence** → vacuity → pass. `exhaustive`’s own meaning is unchanged — the walk and the
product search both finished inside their bounds — and it stays `true` on a decided cut-graph row; the
licence is the cut count, not `exhaustive` alone. **A consumer may not infer whole-relation exactness
from `exhaustive`:** read `graph.cut`’s saturation, stated in the row’s `detail`/`qualification` (the
`qualification` gains *“N state(s) fenced at the chase budget”* where `cut.size > 0`; no fixture row
has a non-empty cut set, so the fixture moves by the lift alone).

**Two run sets, and why one rule is sound under both.** *S* (the specification’s runs) are maximal runs
of the machine under run-to-completion with `LIVENESS_FAIRNESS` — no fairness, live environment, a
configuration with nothing enabled repeats forever. *I* (the interpreter’s runs) are the same with the
64-step completion-chase budget (`MAX_COMPLETION`): at the stop the interpreter takes the next event,
or ends if none follows. The product graph is *I* truncated at the budget. A cut product state is one
both readings reach — `liveStep` is a function of the observation sequence, so its `Monitor` is the
state *S*’s run is in there — and from which only *S* goes on with the due completion. So a decided
verdict needs the cut *harmless*: **saturated**, a monitor state no continuation can violate, which the
table below decides in O(1) with no SCC and no reachability. Saturation is **absorbing** (the four
non-∅ cells are the ones nothing re-arms), which gives **budget monotonicity**: a `pass` at `k` is a
`pass` at every `k′ > k` (the only new edges leave cut nodes, and a saturated state stays saturated);
a `fail` at `k` is a `fail` or a refusal at `k′` (a witness stays; a newly reached unsaturated cut may
refuse first); a smaller `k` may turn a decided row into a refusal. Measured over the U1–U6 machines ×
`mc ∈ {0,1,2,3,5,63,64,100}` (35 machine/property cases, 280 letters): 0 contradictions; the design
run’s wider probe over 13 properties and 9 budgets also measured 0.

**The saturation table (derived from `liveStep`, cell by cell, and pinned by U4).**

| pattern | scope | saturated monitor states | why no continuation violates | refused otherwise because |
|---|---|---|---|---|
| existence | globally | `!pending` | P has held; no close, no re-arm | the completion tail may never deliver P |
| existence | before | `!pending` | P has held; a later R closes with `owed:false`, and the scope never reopens | R closes while owed |
| existence | after | `activated && !pending` | Q opened, P held; no re-arm and no close | Q opens past the cut and P never comes |
| existence | between | ∅ | — | a later Q re-arms the obligation, a later R closes it |
| existence | after-until | ∅ | — | same |
| response | globally / after / after-until / between | ∅ | — | a later P arms an obligation no continuation is known to answer; `between` can also close owing |
| response | before | `closed` | after the close nothing arms and P owes nothing | P arms and R closes first |

**The two other fences, and why they are separate sentences.** A `before`/`between` run that stays open
**owing forever** is invisible to the lasso (those scopes are read through the closing atom, so
`owedRunOf`’s owed SCC is not a violation for them) but contradicts the pass sentence’s own claim that
no run owes forever — refused with its own sentence, on graphs with no cut at all (the review-1
`betweenprobe` case: HEAD printed a false `pass` there). A row the **cut would make vacuous** is refused
because a vacuity (“no run ever opens the scope”, “P holds on no run”) is a claim about the whole
machine and the run may open the scope past the cut; `--strict-vacuity` would otherwise raise a false
sentence to an error. Vacuity is therefore reachable only on a cut-free graph. A genuine vacuity on a
cut graph is refused too — `inconclusive` is always acceptable; a false claim is not.

**The lift (S2).** The coarse refusal that shipped (`anyOwed && (budgetCut || completionCycle)`, and
`completionCycle` itself) is **deleted**, with `LiveGraph.budgetCut` and its two writes; the cut fence
is the first branch after `!exhaustive`. With it gone the ordinary finite-violation / lasso / vacuity /
pass branches decide the **trigger-less completion livelock**: `A ⇄ B`, `standby ⇄ manual`, the UAV
`FlightModes`, completion self-loops, 3-rings, a prefix into a ring, and the 61+4 ring at a raised
budget. Every published `fail` is a run *I* takes, replayed at the user’s `maxCompletion` (U8 pins both
directions of that: the 61+4 ring at 100 replays at 100 and **not** at 64, and the pre-empted dwelling
lasso is withheld as `verification/witness-not-replayed` rather than published). **What stays
refused:** an owed existence cut (the 70-chain for `s69`; a 66-chain for `s65`), every `response` on a
cut graph outside the `before` scope, a **trigger-bearing** completion livelock whose keyed walk the
budget can stop (`A ⇄ B` plus `A → Out` on `e`), a `before`/`between` owed-forever run, a vacuous-on-cut
row, store-growing completion chains, non-literal dwells, and `maxConfigs`/`maxDepth`. No flag lowers
any of them; there is no closure tier and no fairness. `modality` stays `null` on every liveness row.

**Movement, measured on the branch worktree.** Against HEAD the row set moves in two steps: §8.12 (S1)
turns the already-shipped wrong letters/sentences of seven numbered A.3 rows into refusals (14–17, 19,
21, 24 at `maxCompletion 64` — eight shapes, because row 24 carries `between` and `before` — plus the
probe row X4; the cut, scope and vacuity fences); no fixture row moves (0 of 84 — no fixture row has a
non-empty cut set). S2 decides the trigger-less completion livelock and moves
**exactly one fixture row**: `examples/uav-isr.sysml :: UAVSurveillanceSystem::FlightModes ::
pattern=existence, scope=globally, p=state failsafe` from `inconclusive`
(`verification/behaviour-unsupported-construct`) to `fail` (`verification/refuted`, lasso prefix 1 /
cycle 2, witness `standby, manual, autonomous, manual`, exit 1). The other 83 rows are byte-identical
and the fixture stays 84 rows. The campaign case that pinned “never passes a liveness pattern” becomes
the refutation (exit 1, `↻` cycle) with the `--max-configs 1` refusal kept in the same case.

**The remit line.** `LIVENESS_REMIT` (`patterns.ts`, exported; printed by `report-lines.ts`) replaces
the remit sentence that said liveness is decided *only* over a graph the walk saw whole: a `pass` now
also needs the saturated cut, a `fail` a run the interpreter takes, and a `before`/`between`
owed-forever run, or a row the budget would make vacuous, is left undecided. It is in
`claims.test.ts`’s `shipped` array. The exit contract gains the same shapes (`BEHAVIOUR_EXIT_CODES`: the
0 row names the lasso discharge, the 2 row names the four refusal classes) and the catalogue’s
`verification/behaviour-unsupported-construct` entry names them instead of “a property class this
engine does not decide”; `npm run commands` and `npm run codes` regenerate the two pinned documents.

**Register wiring (S3, not this section’s commit).** A10 (the pass) and W4 (the finite maximal run)
name `livenessRow` as producer; a new **W8** is the shipped lasso; A11/W5 keep their fair-SCC rows and
are annotated HELD with `producedBy: null`. The pinned producer list does not contain W5. Until S3
lands, the register rows still describe the pre-lift design; no letter, count or code changes here.

**Pre-existing drift, recorded and fixed later.** At the design commit `3350cec` — before this wave —
`docs/USER-GUIDE.md` (its remit line at `:4642` and the liveness paragraphs at `:4862`, `:4878`,
`:4940`, `:6254`, `:4163`), `README.md:63`, `docs/AGENT-AUTHORING-CAMPAIGN.md:4284` and `docs/04:179`
still said liveness is not decided here. S4 rewrites them all against `LIVENESS_REMIT`; this commit
touches only the surfaces §F names for S2.

**Cost.** One `Set<string>` per liveness search, one insert per generated past-budget step, one
`O(#cut)` loop and one `O(1)` `monitorSaturated` per row. `owedRunOf` is the same single Tarjan pass
`lassoOf` ran, and S2 removes `completionCycle`’s separate pass, so a liveness row is **cheaper by one
SCC pass** than at S1 (S1 paid one extra pass while `completionCycle` still ran). Measured in this run
on the branch worktree: the golden `it` (84 `check-behaviour` rows through `behaviourCli`) took 19.8 s,
unchanged within noise from S1’s run. New cases use factory machines of at most 70 states.

**Planted bugs (checkpoint).** P7 (keep R5’s `budgetCut` arm) reddens U5, P8 (keep `completionCycle`)
reddens U5 and the campaign case, P9 (move the cut fence after the pass branch) reddens U1/U5, P15
(publish a lasso without the replay) reddens U8, P16 (replay at a fixed budget instead of the user’s)
reddens U5/U8. Each was planted into this tree, run, and reverted; the log is the step report’s, and
the named tests fail on the plant and pass on the reverted tree.

### 8.19 The machine performs its own entry, do and exit — `wt2-runs`, 2026-12-26

The run and the walk opened a machine in its first state and never performed the machine's own `entry`, and nothing said so:
with `entry action { assign y := 5.0; } then a;` both read `y` as 0 and took the other branch. They agreed, and both were wrong.
SysML v2 §7.18.2 gives every state an entry, a do and an exit action, the outermost one included, and the library orders them:
`States::StateAction` redefines the steps of `StatePerformances::StatePerformance`, where `entry[1]`, `do[1]` and `exit[1]` stand
in `succession entry then middle`, `do.startShot then nonDoMiddle.startShot` and `middle then exit`.

- **Entry.** `openRoot` (`src/semantics/mc/config.ts`) performs it once, before the first state is entered. The succession after
  it stays the way to the first state.
- **Exit.** `endRoot` performs it once, when the machine has ended (`machineEnded`): it stands at `done` or a final state of its
  own that nothing leaves, or every region of a parallel machine does. The end of a composite state is not the machine's.
- **Do.** It starts before the states and may overlap them, so the time of a change it makes is not fixed. One that changes no
  value is recorded; one that changes a value refuses the machine (`rootRefusal`), for the run and the walk in the same words.
- **Also refused:** an exit that changes a value on a machine that goes on after its final state, or that a transition leaves
  itself; an entry, do or exit beside another the machine has from its general, where one of them acts and neither redefines the
  other (a state has one of each); and one it has from a machine this reading does not read it with.
- **Conformance** compares what the two machines perform as they open. **`--interfaces`** gives no verdict where the root's
  entry, do or exit sends, now also where it only names the action or has it from its general: such a send was not seen, and the
  connection was called compatible.

What moved: over the six examples and the 252 OMG files, no `reach` or `check-behaviour` row. Four files gain `performed` rows in
the execution report, for a root entry that sends or has a name. Not changed: the `do` of a composite state inside a machine is
still performed at once on entry (§8.17, actions are instantaneous), though its substates may overlap it in the same way.
