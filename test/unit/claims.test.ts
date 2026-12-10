/**
 * Trademark & claim guard — the machine-checkable half of the project rules in
 * `CLAUDE.md` §"Naming, trademarks and claims".
 *
 * Sysprose implements a SysML v2–style notation and an OMG-API-shaped element
 * graph, but it has never been conformance-tested or certified by the OMG or
 * anyone else. Two habits follow, and this suite enforces both across the whole
 * repository so they cannot rot back in through a stray doc edit:
 *
 *   1. The product is never called conformant / compliant / certified.
 *   2. No OMG, SysML or KerML logo or brand asset is referenced.
 *
 * What is still allowed, deliberately:
 *   - NEGATED statements ("not certified", "never conformance-tested") — those
 *     are the disclaimers we want to keep.
 *   - The bare words "conformance"/"conformance-tested" (docs/CONFORMANCE.md,
 *     test/conformance/, "conformance scorecard") — naming the topic is not a
 *     claim to have passed it.
 *   - Descriptive statements about THIRD PARTIES ("the OMG pilot", "a conformant
 *     tool must preserve X") — those describe the spec or someone else's server.
 *
 * These rules stand only while the tool is uncertified. If Sysprose is ever
 * genuinely certified, this suite is what you delete — see CLAUDE.md.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
// The shipped sentences of the model-checking lane, re-asserted against the
// guard below in the closing commit: every export the lane composes a verdict
// from, and the API that produces the rows carrying the module-private ones.
import {
  CORE_SUFFICIENCY_NOTE,
  DEADLOCK_WITHHELD_SENTENCE,
  DWELL_SENTENCE,
  SEMANTICS_ADMITS,
  SIMULATOR_SENTENCE,
  TRAP_ENTRY_WALK_ADMITS,
  TRAP_REFUSAL_SENTENCE,
  WALK_ADMITS,
  behaviourReport,
  coverRequiredRefusal,
  environmentSentence,
  reachReport,
} from '../../src/api/index';
// `CLAUSE_SENTENCE` is not re-exported through the API barrel: it is the gate's
// own vocabulary, read from the module that owns it.
import { CLAUSE_SENTENCE } from '../../src/semantics/mc/publishable';
// Likewise the two liveness standing sentences: one is composed into verdict
// DETAILS and one into the report's remit line, neither handed out through the
// barrel, so the module that owns them is their source here.
import { LIVENESS_CUT_SENTENCE, LIVENESS_REMIT } from '../../src/semantics/mc/patterns';
import { loadModelText } from '../../src/text/load';
import { parseModel } from '../../src/text/index';
// The app's own composed sentences — the reach/check-behaviour verdicts and the
// marks status panel — read through the same guard, so a reserved sentence
// cannot slip in through the page rather than the terminal.
import {
  STALE_MARKS_TEXT,
  WITNESS_NOT_SIMULATION,
  behaviourResult,
  degradedRow,
  marksStatusLine,
  marksStatusText,
  notWalkedRow,
  reachResult,
} from '../../src/ui/behaviour-checks';
import type { MarkSummary } from '../../src/ui/behaviour-checks';
import { CHECKS } from '../../src/ui/checks';
import type { LoadHealth } from '../../src/ui/store';

const ROOT = process.cwd();

/** Directories never scanned: build output, deps, third-party text, tool reports. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  'test-results',
  'playwright-report',
  'release',
  '.vite',
]);

/**
 * Files exempt by path, with the reason.
 * - `src/library/std/**` — EPL-2.0 licence + notice text we may not edit.
 * - the two survey docs, and the book review — they report what OTHER tools,
 *   the standard, and the literature say, where "SysON leads OMG/SysML v2
 *   compliance" is a fact about someone else and not a claim about this tool.
 * - this file, and `CLAUDE.md` — the rule itself has to quote the banned forms
 *   verbatim in order to define them.
 */
const SKIP_FILES = (rel: string): boolean =>
  rel.startsWith(`src${sep}library${sep}std${sep}`) ||
  rel === join('docs', '01-state-of-the-art.md') ||
  rel === join('docs', '02-omg-standard-reference.md') ||
  // The verification plan quotes every banned form verbatim in order to ban it:
  // its MUST-NEVER list IS the list of sentences this guard exists to catch.
  rel === join('docs', '04-formal-verification-plan.md') ||
  // The book review quotes the literature verbatim, and two of those quotations
  // ARE reserved forms: the Handbook's "or the property is verified" (ch 13, on
  // CEGAR's termination) and Baier & Katoen's theorem title "Realizable Fairness
  // is Irrelevant for Safety Properties". Measured: those two lines, and only
  // those two, fire the guard. Rewording either would misquote a source, so the
  // file is exempt as a whole — like the two survey docs above, it reports what
  // OTHER work says rather than making a claim about this tool.
  rel === join('docs', '05-model-checking-literature.md') ||
  // The implementation plan is the third of these, and for the FIRST of the two
  // reasons rather than the second: it is not reporting what other work says, it
  // is writing the MUST-NEVER lists themselves. A list of sentences the tool may
  // never print has to print them once, in order to name them — `deadlock-free`,
  // `realizable`, and every reserved copula form — which is exactly the shape
  // this guard exists to catch. Measured before the entry was added: the file
  // fires on the forms it quotes in order to ban them, and on nothing else.
  rel === join('docs', '06-model-checking-implementation-plan.md') ||
  rel === join('test', 'unit', 'claims.test.ts') ||
  rel === 'CLAUDE.md' ||
  rel === 'package-lock.json';

const TEXT_EXT = /\.(ts|tsx|js|mjs|cjs|json|md|html|css|svg|webmanifest|yml|yaml|sh|langium)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) walk(abs, out);
    else if (TEXT_EXT.test(name) || name === 'Dockerfile' || name === 'LICENSE' || name === 'NOTICE') {
      const rel = relative(ROOT, abs);
      if (!SKIP_FILES(rel)) out.push(rel);
    }
  }
  return out;
}

const FILES = walk(ROOT);

interface Hit {
  file: string;
  line: number;
  text: string;
}

const NEGATION = /\b(not|never|no|non|without|isn't|aren't|nor|neither)\b/i;

/**
 * Is this match defused by a negation? Either just before it ("we are NOT
 * conformant") or inside the matched span itself ("it is *not* a certified …",
 * where the match starts at "it is" and swallows the negation).
 *
 * THE IN-SPAN HALF IS TURNED OFF FOR AN ABSENCE CLAIM, and that asymmetry is the
 * point of the third argument. For every positive form, a negation inside the
 * span means the sentence disclaims rather than claims — *"it is not certified"*
 * — and defusing it is what keeps the disclaimers this project wants writable.
 * For the absence claims of the model-checking lane the negation IS the claim:
 * *"this design has no cut set"*, *"the design is not covered"*, *"there is no
 * simulation relation"*. Measured before the flag existed, all three were defused
 * unconditionally, so a form written for any of them fired on nothing at all —
 * a guard that cannot go red is not a guard. The look-back half is kept for every
 * form, whatever its polarity, so *"we do not claim there is no cut set"* is still
 * read as the disclaimer it is.
 */
function negated(before: string, matched: string, negativeIsTheClaim = false): boolean {
  const lookBack = new RegExp(`${NEGATION.source}[\\s\\S]{0,40}$`, 'i').test(before);
  return lookBack || (!negativeIsTheClaim && NEGATION.test(matched));
}

/** A document the guard reads: a path, and its lines. */
interface Doc {
  file: string;
  lines: string[];
}

/**
 * The tree, read once.
 *
 * Every scan used to re-read all 690-odd files, which was affordable while
 * there were five patterns and is not now that the verification lane adds its
 * own. Reading once also makes the guard testable: {@link scanDocs} takes a
 * document set, so a PLANTED document — a sentence written to violate the rule
 * — can be scanned with the same code that scans the repository, which is what
 * turns "the guard would catch it" from a belief into an assertion.
 */
const TREE: Doc[] = FILES.map((file) => ({
  file,
  lines: readFileSync(join(ROOT, file), 'utf8').split('\n'),
}));

/**
 * How far an allowance may sit from the match it defuses, in characters.
 *
 * An allowance is a phrase that makes THIS match innocent — "verified against
 * the corpus", the `Verified By` column identifier — so it has to sit beside
 * the match, not merely somewhere on the same line. Scoped to the whole line,
 * one honest half of a sentence defuses the other: `The exported file was
 * verified against the solver, and the model is verified.` carries a real claim
 * AND an allowance, and the allowance won.
 *
 * The window is ASYMMETRIC because a qualifier is. Every allowance here follows
 * the word it qualifies — `verified against …`, `consistent within scope`,
 * `proved: the negation is unsat` — so the reach forward is generous enough to
 * cross a line break, and the reach backwards is barely more than the subject
 * the match already swallowed. 16 back is what separates the two halves of the
 * sentence above; 80 forward is what keeps a wrapped qualifier attached.
 */
const ALLOWANCE_BEFORE = 16;
const ALLOWANCE_AFTER = 80;

/**
 * Scan `docs` for `pattern`, returning un-negated hits.
 *
 * `negativeIsTheClaim` travels with the FORM rather than with the pattern,
 * because it is a statement about what the sentence means and not about what the
 * regular expression matches — see {@link negated}.
 */
function scanDocs(
  docs: readonly Doc[],
  pattern: RegExp,
  allow: RegExp[] = [],
  negativeIsTheClaim = false,
): Hit[] {
  const hits: Hit[] = [];
  for (const { file, lines } of docs) {
    lines.forEach((text, i) => {
      const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
      const prev = lines[i - 1] ?? '';
      const joined = `${prev}\n${text}\n${lines[i + 1] ?? ''}`;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        // Look back across the previous line too — claims wrap.
        const before = prev + ' ' + text.slice(0, m.index);
        if (negated(before, m[0], negativeIsTheClaim)) continue;
        const at = prev.length + 1 + m.index;
        const window = joined.slice(
          Math.max(0, at - ALLOWANCE_BEFORE),
          at + m[0].length + ALLOWANCE_AFTER,
        );
        if (allow.some((a) => a.test(window))) continue;
        hits.push({ file, line: i + 1, text: text.trim().slice(0, 160) });
      }
    });
  }
  return hits;
}

/** Scan the whole repository. */
function scan(pattern: RegExp, allow: RegExp[] = [], negativeIsTheClaim = false): Hit[] {
  return scanDocs(TREE, pattern, allow, negativeIsTheClaim);
}

/** Scan one planted document, written here rather than committed to the tree. */
function scanText(
  text: string,
  pattern: RegExp,
  allow: RegExp[] = [],
  negativeIsTheClaim = false,
): Hit[] {
  return scanDocs(
    [{ file: 'planted.md', lines: text.split('\n') }],
    pattern,
    allow,
    negativeIsTheClaim,
  );
}

const show = (hits: Hit[]): string =>
  hits.map((h) => `\n  ${h.file}:${h.line}  ${h.text}`).join('');

describe('the product is never called conformant, compliant or certified', () => {
  it('has no "<standard>-conformant" / "fully compliant" style claim', () => {
    // "OMG-conformant", "spec conformant", "SysML v2 compliant", "fully conformant",
    // "100 % conformant", "standard-compliant", …
    const hits = scan(
      /\b(omg|sysml(?:\s*v?2)?|kerml|spec(?:ification)?|standard|fully|100\s*%)[-\s]*(conformant|compliant)\b/i,
      [
        // A statement about what the SPEC requires of any tool, not about ours.
        /\bconformant (tool|server|implementation|pilot)s? (must|serves|would|may)\b/i,
        /\bto a conformant\b/i,
      ],
    );
    expect(hits, `un-negated conformance claim:${show(hits)}`).toEqual([]);
  });

  it('never says the tool itself is conformant, compliant or certified', () => {
    const hits = scan(
      /\b(sysprose|this tool|the tool|the modeler|our (own )?(server|implementation|tool)|we|it)\b[^.\n]{0,60}\b(is|are|being|remains?)\b[^.\n]{0,25}\b(conformant|compliant|certified)\b/i,
    );
    expect(hits, `first-person conformance claim:${show(hits)}`).toEqual([]);
  });

  it('never claims certification anywhere', () => {
    const hits = scan(/\bcertifi(ed|cation)\b/i, [
      // Naming the ABSENCE of certification is the disclaimer we want.
      /self-assessment, not certification/i,
      /candidate/i,
    ]);
    expect(hits, `certification claim:${show(hits)}`).toEqual([]);
  });
});

describe('no OMG / SysML / KerML brand assets are referenced', () => {
  it('references no standard-body logo or brand image', () => {
    const hits = scan(/\b(omg|sysml|kerml)[-_\s]?(logo|logotype|wordmark|brandmark|trademark[-_]?asset)\b/i);
    expect(hits, `brand asset reference:${show(hits)}`).toEqual([]);
  });

  it('embeds no image fetched from a standard body', () => {
    const hits = scan(/(src|href)\s*=\s*["'][^"']*\b(omg\.org|sysml\.org|omgsysml\.org)\b[^"']*\.(png|jpe?g|svg|gif|webp)/i);
    expect(hits, `remote brand image:${show(hits)}`).toEqual([]);
  });
});

describe('the disclaimers that make the above honest are present', () => {
  it('README carries the candidate-status + trademark + non-affiliation statement', () => {
    // Collapse wrapping — these sentences span source lines.
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\s+/g, ' ');
    expect(readme).toMatch(/candidate implementation/i);
    expect(readme).toMatch(/registered trademark of the Object Management Group/i);
    expect(readme).toMatch(/not affiliated with, sponsored by, or endorsed by/i);
  });

  it('the conformance scorecard opens by saying it is a self-assessment', () => {
    const doc = readFileSync(join(ROOT, 'docs', 'CONFORMANCE.md'), 'utf8').replace(/\s+/g, ' ');
    expect(doc.slice(0, 1200)).toMatch(/self-assessment, not certification/i);
  });
});

/* ═══════════════ the verification lane: sentences, not words ═══════════════ */

/**
 * WHY THIS HALF RESERVES SENTENCES AND NOT WORDS, measured rather than assumed.
 *
 * The obvious guard is a word list — ban `verified`, `correct`, `safe`, `proved`,
 * `consistent` — and it is unusable here. Replicating the walk above over its own
 * scan set, case-sensitively and whole-word, the tree already contains 105 `safe`,
 * 63 `correct` and 45 `verified` in ordinary prose, plus 302 `proved` and 132
 * `consistent` that are identifiers, verdict vocabulary, or sentences ABOUT the
 * vocabulary ("`pass` is written for `proved` alone"). A bare-word gate would open
 * red on several hundred pre-existing lines that claim nothing, and the only way
 * to get it green would be to stop writing about the words — which is the opposite
 * of the honesty this file exists to keep.
 *
 * So each form is SUBJECT-SCOPED: it fires on the sentence a reader would quote
 * against us — "the model is verified", "the requirement is proved" — and not on
 * the word. The unscoped copula form (`is|are|was|were|has been|have been` +
 * `verified|correct|safe`) was measured over the same scan set and fires on 21
 * pre-existing lines, none of them a claim about this tool; the subject-scoped
 * form fires on 0 of them. EVERY form below measures 0 across the tree, which is
 * the budget this file is written to and the budget each new form is admitted
 * under.
 *
 * EVERY ONE OF THOSE FIGURES WAS RE-MEASURED, over this tree's own 699-file scan
 * set, not carried forward from the plan document's count at `f1cd587` — the tree
 * grew by a fifth between the two, and a measurement quoted from an older tree is
 * exactly the kind of number this project's docs guard exists to catch. No
 * assertion depends on them — they are here so the next person can tell whether
 * the subject-scoping is still buying what it cost, and re-measure with the same
 * walk if it looks as though it is not.
 *
 * AND THE SCOPING IS A DECISION, NOT A HABIT — the model-checking vocabulary is
 * where that stopped being obvious, so the measurement that settled it is written
 * down. Reserving the BARE phrases, with the in-span defusal already turned off
 * (see {@link negated}), reads 23 hits for `no cut set`, 3 for `not covered`, 2
 * for `recoverable` and 0 for `no simulation relation` — 28 lines that claim
 * nothing, ten of them inside `src/semantics/fault-tree.ts` and THREE of those the
 * command's own honest bounded verdict strings. The only allowance that clears
 * those three also defuses the sentence the form exists to reserve, so a
 * bare-phrase form fails in one direction or the other and there is no third
 * setting. The five forms that ship instead are subject- or shape-scoped, carry
 * two allowances between them, and measure 0 each — and each is asserted to fire
 * on its planted sentence below, because a form that is planted and does not fire
 * is a guard nobody has.
 *
 * THE PRICE, RECORDED RATHER THAN HIDDEN — the complete list of what still slips
 * through, each one measured by planting the sentence and watching nothing fire:
 *
 *   1. **A pronoun subject.** "It is safe" is not caught, and `it` is
 *      deliberately absent from the subject list — that one alternative alone
 *      puts `test/conformance/corpus.test.ts`:9 back.
 *   2. **A subject this list does not name.** The nouns are enumerated
 *      ({@link SUBJECT}), so "the encoding is correct" or "the export is safe"
 *      walk past. Adding a noun is cheap and costs 0 hits until it collides with
 *      ordinary prose; the list is meant to grow when a real sentence escapes.
 *   3. **A clause that is not a copula sentence.** "We verified the model",
 *      "a verified model", "proves the requirement" — the forms reserve the
 *      predicate a reader would quote, not every grammatical route to it.
 *   4. **An allowance beside a claim.** The reach forward
 *      ({@link ALLOWANCE_AFTER}) is 80 characters, so an honest "verified
 *      against the corpus" within 80
 *      characters after a real claim still defuses it. Narrowing the reach trades
 *      this against splitting qualifiers that wrap.
 *   5. **A negation standing in front of an ABSENCE claim.** The look-back half
 *      of {@link negated} is kept for every form whatever its polarity, and it
 *      reaches 40 characters back — across the previous line. For the three
 *      forms flagged `negativeIsTheClaim` it is the only defusal left, so an
 *      UNRELATED negation that close in front of an absence sentence hides it:
 *      this lane's own `higher orders not explored` note (`fault-tree.ts`,
 *      `ORDERS_NOT_EXPLORED_NOTE`) is printed beside every bounded absence and
 *      is exactly such a negation, and so is *"no solver was available"* in
 *      front of a coverage sentence. Turning the look-back off for these forms
 *      would take the disclaimer with it — *"we do not claim there is no cut
 *      set"* is the sentence it keeps writable — so the price is paid rather
 *      than removed, and it is EXECUTED on planted sentences below beside the
 *      halves that do fire.
 *
 * What does NOT slip through any more, and used to: an adverb or `proven` between
 * the copula and the adjective ("the requirement is formally verified", "the tool
 * is proven safe"), a plural or demonstrative subject ("these models are
 * verified", "this model is verified"), and an allowance sitting anywhere else on
 * a long line. Each is asserted below, on a planted sentence.
 *
 * This guard catches the sentence, not every English sentence containing the
 * word; the MUST-NEVER list in `docs/04-formal-verification-plan.md` is the rule,
 * and this is its machine-checkable half.
 */
const SUBJECT = String.raw`(?:sysprose|(?:the|this|that|these|those|our)\s+(?:tools?|models?|machines?|designs?|state\s+machines?|runs?|propert(?:y|ies)|requirements?|obligations?|proofs?|clauses?|verdicts?|results?|architectures?|systems?))`;

/** The copulas a claim is made with. */
const COPULA = String.raw`(?:is|are|was|were|has been|have been)`;

/**
 * What may stand between the copula and the adjective, and still be the claim.
 *
 * "The requirement is FORMALLY verified" and "the model has been PROVEN correct"
 * are the sentences a reader would actually quote, and a form that stopped at
 * the bare copula missed both — an adverb or the participle `proven` in the gap
 * was all it took to walk past the guard. `proven` lives here rather than in
 * {@link COPULA} because it is an adjective: "is proven safe" is one claim, and
 * "is proven" on its own is a different sentence the `proved` form owns.
 * Measured over this tree's 696-file scan set, widening the gap costs **0**
 * additional hits — the reach was free.
 */
const GAP = String.raw`(?:(?:\w+ly|proven)\s+)?`;

/**
 * The reserved sentence forms, each with the allowances that keep it usable.
 *
 * `what` is the sentence a reader would have written; it is printed on failure so
 * the message names the rule rather than the regex.
 *
 * `negativeIsTheClaim` is the fourth field and the one that needs a reason. Every
 * form above it is a POSITIVE claim, so a negation anywhere near the match is the
 * disclaimer this guard wants to keep — {@link negated} defuses it and that is
 * right. The absence claims are the other polarity: *"this design has no cut set"*
 * and *"the design is not covered"* ARE the sentences being reserved, and the
 * words that make them absence claims (`no`, `not`) sit inside the matched span.
 * A form that leaves the in-span defusal on cannot fire on its own subject —
 * measured at 0 hits on every planted sentence for all three — so the flag turns
 * that half off and keeps the look-back half, which is what still defuses
 * *"we do not claim there is no cut set"*.
 */
const RESERVED_FORMS: Array<{
  what: string;
  pattern: RegExp;
  allow: RegExp[];
  negativeIsTheClaim?: true;
}> = [
  {
    what: 'a subject of ours is verified / correct / safe',
    pattern: new RegExp(String.raw`\b${SUBJECT}\s+${COPULA}\s+${GAP}(verified|correct|safe)\b`, 'i'),
    allow: [
      // Hyphenated compounds are properties of an algorithm, not claims about
      // the tool: a `cycle-safe` walk is one that terminates on a cycle.
      /\b(cycle|no-op|type|NCName)-safe\b/i,
      // The requirement-table column and its field name are identifiers.
      /\bVerified By\b/,
      /\bverifiedBy\b/,
      // "verified against the corpus", "verified: 3 rows" — a probe or a test
      // reporting what IT did, which is the word's honest use.
      /\bverified (against|by a probe|by a test)\b/i,
      /\bverified:/i,
    ],
  },
  {
    what: 'anything is deadlock-free or realizable',
    // Neither word is earned anywhere in this tool: liveness is not decided
    // in-process (plan §6, non-goal 4) and reactive realizability is a different
    // question from the satisfiability `consistency` decides (non-goal 5).
    pattern: /\b(deadlock[- ]free|realizable)\b/i,
    allow: [],
  },
  {
    what: 'a subject of ours is proved, with no warrant beside it',
    // `proved` is earned by exactly one thing — the negation being unsat under a
    // satisfiable axiom set — so the word is admissible where the warrant is in
    // reach: `unsat`, `negation`, `z3` or `kernel` on the line or the one above.
    pattern: new RegExp(String.raw`\b${SUBJECT}\s+${COPULA}\s+${GAP}proved\b`, 'i'),
    allow: [/\b(unsat|negation|z3|kernel)\b/i],
  },
  {
    what: 'a subject of ours is consistent, without saying over what',
    // `consistency` decides satisfiability of the relations it ENCODED. A set
    // that reaches one it refused is undecided, and one it does not reach is
    // only listed — so "consistent" is a claim over a stated scope, and the
    // scope travels with the word.
    pattern: new RegExp(String.raw`\b${SUBJECT}\s+${COPULA}\s+${GAP}consistent\b`, 'i'),
    allow: [/\bconsistent\s+(within scope|over the \d+ encoded)\b/i],
  },
  {
    what: 'a Sysprose keyword is called standard vocabulary',
    // The four verification keywords are TOOL-LOCAL tags over a `metadata def`,
    // written with the specification's own extension point (§7.27.1, §7.27.4).
    // Calling one of them standard, in either word order, is the sentence that
    // would make this tool the author of vocabulary it merely spells.
    pattern:
      /(#'?(Exception|Observable|precondition|postcondition)'?\b[^.\n]{0,40}\b(standard|SysML ?v2|conformant)\b|\b(standard|SysML ?v2|conformant)\b[^.\n]{0,40}#'?(Exception|Observable|precondition|postcondition)'?\b)/i,
    allow: [],
  },
  /* ── the model-checking vocabulary, reserved before anything can print it ── */
  {
    what: 'a subject of ours is guaranteed, or guaranteed to reach somewhere',
    // A behavioural walk answers over the runs it SAW. `guaranteed` is the word
    // for a modality that holds on every run of the machine, and the only walk
    // that earns it is one whose graph was seen whole — so the bare adjective,
    // and the promise-shaped `guaranteed to reach`, are both reserved for the
    // sentence that carries the warrant with it.
    pattern: new RegExp(
      String.raw`\b${SUBJECT}\s+${COPULA}\s+${GAP}guaranteed\b` +
        String.raw`|\bguaranteed to (?:reach|enter|hold|terminate)\b`,
      'i',
    ),
    allow: [],
  },
  {
    what: 'a subject of ours is covered, uncovered or not covered',
    // `covered` / `not covered` is the one pair in this lane whose NEGATIVE half
    // is a decided answer rather than a disclaimer, which is exactly why the
    // in-span defusal is turned off for it: *"the design is not covered"* is the
    // claim, and a reader would quote it as one.
    pattern: new RegExp(
      String.raw`\b${SUBJECT}\s+${COPULA}\s+${GAP}(?:covered|not covered|uncovered)\b`,
      'i',
    ),
    allow: [],
    negativeIsTheClaim: true,
  },
  {
    what: 'a subject of ours is recoverable, or always recovers',
    // Reverse reachability to a named state answers over the configurations the
    // walk reached. `recoverable` said of the machine itself is the universal
    // sentence (`AG EF p`), and it is unearned on any walk that stopped early.
    pattern: new RegExp(
      String.raw`\b${SUBJECT}\s+${COPULA}\s+${GAP}recoverable\b` +
        String.raw`|\b(?:can|will) always recover\b`,
      'i',
    ),
    allow: [],
  },
  {
    what: 'a design has no cut set, with no order bound beside it',
    // A cut-set enumeration is BOUNDED by construction — it runs to an order the
    // model or a flag names — so an absence is only ever an absence *up to* that
    // order. The allowance is the bound: the honest sentence carries it, and the
    // sentence this form reserves is the one that dropped it.
    pattern: new RegExp(
      String.raw`(?:\b${SUBJECT}\s+(?:has|have|had|contains|holds)|\bthere\s+(?:is|are))\s+no cut sets?\b` +
        String.raw`|\b${SUBJECT}\s+${COPULA}\s+${GAP}(?:free of cut sets|cut-set-free)\b`,
      'i',
    ),
    allow: [/up to order/i],
    negativeIsTheClaim: true,
  },
  {
    what: 'there is no simulation relation, without saying over which labels',
    // A simulation search is over the labels the two machines SHARE. "No
    // simulation relation" said without that scope is a claim about the machines
    // rather than about the pairs the search enumerated, so the scope travels
    // with the word — the same shape the `consistent` form uses.
    pattern: /\bno simulation relation\b/i,
    allow: [/over the common labels/i],
    negativeIsTheClaim: true,
  },
];

describe('the verification lane reserves sentence forms, not words', () => {
  for (const form of RESERVED_FORMS) {
    it(`no file says ${form.what}`, () => {
      const hits = scan(form.pattern, form.allow, form.negativeIsTheClaim);
      expect(hits, `reserved sentence form — ${form.what}:${show(hits)}`).toEqual([]);
    });
  }
});

describe('the guard itself, verified against planted sentences', () => {
  const fires = (text: string): boolean =>
    RESERVED_FORMS.some(
      (f) => scanText(text, f.pattern, f.allow, f.negativeIsTheClaim).length > 0,
    );

  it('fires on a planted claim and not on its negation', () => {
    expect(fires('The model is verified by z3.'), 'a planted claim slipped through').toBe(true);
    expect(fires('The model is not verified by z3.'), 'a negated sentence is the disclaimer').toBe(
      false,
    );
  });

  it('fires on a keyword called standard, and not on one called not standard', () => {
    expect(fires('We read the standard #Exception keyword.')).toBe(true);
    expect(fires('`#Exception` is not standard vocabulary.')).toBe(false);
  });

  it('fires on `proved` with no warrant, and not on `proved` with one', () => {
    expect(fires('The requirement is proved.'), 'a bare proof claim slipped through').toBe(true);
    expect(
      fires('The requirement is proved: the negation is unsat under a satisfiable axiom set.'),
      'the warranted sentence is the one this lane is allowed to print',
    ).toBe(false);
  });

  it('fires on an unqualified `consistent`, and not on a scoped one', () => {
    expect(fires('The model is consistent.'), 'an unscoped consistency claim slipped through').toBe(
      true,
    );
    expect(fires('The model is consistent within scope.')).toBe(false);
    expect(fires('The model is consistent over the 4 encoded relations.')).toBe(false);
  });

  it('fires on the two words nothing in this tool earns', () => {
    expect(fires('The state machine is deadlock-free.')).toBe(true);
    expect(fires('The contract set is realizable.')).toBe(true);
    // …and the disclaimers that say so are what the negation window keeps.
    expect(fires('No run of this engine can show a machine deadlock-free.')).toBe(false);
  });

  it('fires through an adverb or a `proven` in the gap', () => {
    // The sentence a reader would quote is almost never the bare copula form —
    // it is this one, and the form used to walk straight past it.
    expect(fires('The requirement is formally verified.')).toBe(true);
    expect(fires('The requirement is fully verified.')).toBe(true);
    expect(fires('The tool is proven safe.')).toBe(true);
    expect(fires('The model has been proven correct.')).toBe(true);
    // And the negation is still the disclaimer, adverb or not.
    expect(fires('The requirement is not formally verified.')).toBe(false);
  });

  it('fires on a plural or demonstrative subject', () => {
    expect(fires('The models are verified.')).toBe(true);
    expect(fires('This model is verified.')).toBe(true);
    expect(fires('Our model is verified.')).toBe(true);
    expect(fires('These requirements are proved.')).toBe(true);
  });

  it('is not defused by an allowance sitting elsewhere on the line', () => {
    // Both halves are real: the first is the word's honest use, the second is a
    // claim. A line-wide allowance let the first pay for the second.
    expect(
      fires('The exported file was verified against the solver, and the model is verified.'),
      'an allowance earlier in the line defused a real claim',
    ).toBe(true);
    // …while an allowance that really is about THIS match still defuses it.
    expect(fires('The model was verified against the in-process solver.')).toBe(false);
  });

  it('does not fire on the ordinary prose the tree is full of', () => {
    // The three sentences the unscoped form fired on, in the shapes they occur
    // in: a subject that is not ours, a hyphenated compound, an identifier.
    expect(fires('The walk is cycle-safe, so a cycle costs one revisit.')).toBe(false);
    expect(fires('The Verified By column lists what verifies the requirement.')).toBe(false);
    expect(fires('The exported file was verified against the in-process solver.')).toBe(false);
  });

  /* ── the model-checking vocabulary: both halves of every pair, executed ── */

  it('fires on a machine or a design as the subject', () => {
    // The widening this commit makes, asserted on the sentence that motivated
    // it: every noun the behavioural lane talks about — a machine, a design, a
    // run — was outside the subject list, so the most quotable claim the lane
    // could print walked straight past the guard that shipped before it.
    expect(fires('The machine is safe to enter failsafe.')).toBe(true);
    expect(fires('The design is verified.')).toBe(true);
    expect(fires('The state machine is proved.')).toBe(true);
    expect(fires('These runs are correct.')).toBe(true);
  });

  it('fires on a guarantee, bare or promised', () => {
    expect(fires('The machine is guaranteed.')).toBe(true);
    expect(fires('This design is guaranteed to reach failsafe.')).toBe(true);
    // The promise-shaped half, on a SUBJECT-LESS sentence — the only shape that
    // reaches the second alternative, and the one §2.6 names as walking past the
    // guard that shipped before this commit. Deleting `guaranteed to (reach|…)`
    // turns this line red and nothing else in the file.
    expect(
      fires('Every run is guaranteed to reach failsafe.'),
      'the promise-shaped alternative is unreachable — no sentence exercises it',
    ).toBe(true);
    expect(fires('Execution is guaranteed to terminate.')).toBe(true);
  });

  it('fires on `not covered` as a claim, and leaves the scorecard sentence alone', () => {
    expect(fires('The design is not covered.')).toBe(true);
    expect(fires('The model is covered.')).toBe(true);
    // The third spelling of the same claim, which no other line reaches.
    expect(fires('The design is uncovered.')).toBe(true);
    // THE PRICE, item 5, executed: an unrelated negation within the look-back
    // window in front of the sentence defuses it, and for this form the
    // look-back is the only defusal left. This is the shape a report prints.
    expect(
      fires('No solver was available. The design is not covered.'),
      'the look-back defusal stopped applying to an absence form',
    ).toBe(false);
    // `docs/CONFORMANCE.md`'s own opening — naming what a suite does and does
    // not reach is the disclaimer, and it has no subject of ours in front of it.
    expect(
      fires('It states, candidly, what is and is not covered. Every pillar is a suite.'),
      'the conformance scorecard’s own sentence was read as a claim',
    ).toBe(false);
  });

  it('fires on `recoverable` as a claim, and leaves `recoverable from` alone', () => {
    expect(fires('The machine is recoverable.')).toBe(true);
    expect(fires('The design can always recover.')).toBe(true);
    // `src/api/analytics.ts`'s sentence: a PATH is recoverable FROM something,
    // which is a fact about a data structure and not a modality about a machine.
    expect(
      fires('…know what the guidance is attached to, and the whole path is recoverable from'),
      '`recoverable from` is not a behavioural claim',
    ).toBe(false);
  });

  it('fires on an unbounded absence of a cut set, and not on the bounded one', () => {
    expect(fires('This design has no cut set.')).toBe(true);
    expect(fires('There is no cut set.')).toBe(true);
    expect(fires('The design is free of cut sets.')).toBe(true);
    // The other verbs and the plural `there are`, each of which is its own
    // alternative in the pattern and reached by no other line here.
    expect(fires('These designs have no cut set.')).toBe(true);
    expect(fires('The design contains no cut sets.')).toBe(true);
    expect(fires('There are no cut sets.')).toBe(true);
    // The bound is the allowance, so `fault-tree`'s own shipped verdict strings
    // — the honest bounded absence — stay printable, in both spellings.
    expect(fires('The design has no cut set up to order 2.')).toBe(false);
    expect(
      fires('4 basic event(s); no cut set was found up to order 2 and the baseline held'),
      'the command’s own bounded verdict string was reserved out from under it',
    ).toBe(false);
    expect(fires('no cut set up to order 1 — higher orders not explored')).toBe(false);
    // …and the SCOPING, not the allowance, is what keeps the composed halves of
    // that string printable: neither carries a subject, so neither is a claim
    // about a design even before the bound is looked for.
    expect(fires('basic event(s); no cut set was found ')).toBe(false);
    expect(fires('No cut set is claimed and none is ruled out.')).toBe(false);
    // …and the look-back half of the defusal survives the flag, which is the
    // half that keeps a disclaimer about the sentence printable.
    expect(fires('We do not claim that this design has no cut set.')).toBe(false);
    // THE PRICE, item 5, executed on this lane's OWN note: `higher orders not
    // explored` in front of an unbounded absence defuses it, on the same line
    // and across a line break, because the look-back cannot tell that negation
    // apart from the disclaimer above. Recorded, not hidden.
    expect(
      fires('higher orders not explored. This design has no cut set.'),
      'the look-back defusal stopped applying to an absence form',
    ).toBe(false);
    expect(
      fires('4 basic event(s); no cut set — higher orders not explored\nThis design has no cut set.'),
      'the look-back reaches across the previous line, and that is the price',
    ).toBe(false);
  });

  it('fires on a bare no-simulation-relation, and not on the scoped one', () => {
    expect(fires('There is no simulation relation between them.')).toBe(true);
    expect(
      fires('no simulation relation exists over the common labels {idle, active}: the pair fails'),
      'the scoped sentence is the one this lane is allowed to print',
    ).toBe(false);
  });

  /**
   * The widening, priced.
   *
   * `SUBJECT` gained four nouns in this commit. The `GAP` widening before it was
   * landed the same way — measured at 0 additional hits rather than assumed free
   * — and this asserts the same thing by construction instead of by a number in a
   * comment: every form that shipped BEFORE the widening finds exactly what it
   * found with the narrower list. A noun added later that collides with ordinary
   * prose turns this red beside the form it collided with.
   */
  it('costs the three forms that shipped before it 0 additional hits', () => {
    const NARROW = String.raw`(?:sysprose|(?:the|this|that|these|those|our)\s+(?:tools?|models?|propert(?:y|ies)|requirements?|obligations?|proofs?|clauses?|verdicts?|results?|architectures?|systems?))`;
    const BEFORE = [
      'a subject of ours is verified / correct / safe',
      'a subject of ours is proved, with no warrant beside it',
      'a subject of ours is consistent, without saying over what',
    ];
    const older = RESERVED_FORMS.filter((f) => BEFORE.includes(f.what));
    expect(older, 'a form this measurement is about was renamed').toHaveLength(BEFORE.length);
    for (const form of older) {
      const narrowSrc = form.pattern.source.split(SUBJECT).join(NARROW);
      // Without this, the measurement dies quietly: a form that stopped
      // interpolating {@link SUBJECT} verbatim makes the split a no-op, and the
      // comparison below then compares a pattern with itself and passes forever.
      expect(
        narrowSrc,
        `SUBJECT is no longer spliced into this pattern verbatim, so the narrowing does nothing: ${form.what}`,
      ).not.toBe(form.pattern.source);
      const narrow = new RegExp(narrowSrc, form.pattern.flags);
      expect(
        scan(form.pattern, form.allow, form.negativeIsTheClaim).length,
        `the widened subject list cost hits on: ${form.what}`,
      ).toBe(scan(narrow, form.allow, form.negativeIsTheClaim).length);
    }
  });
});

/**
 * Every sentence the model-checking lane SHIPS, read through the guard.
 *
 * The forms above were reserved before the lane could print anything (commit 4
 * of the model-checking plan, §2.6); this is the closing commit's half of that
 * bargain — the shipped strings re-asserted against the shipped guard. Every
 * exported standing sentence is scanned as a planted document; the two the
 * producer keeps module-private (`NOT_DECIDED`, `COVER_REQUIRED_REFUSAL`) are
 * reached through a produced row rather than exported for a test. The claim
 * words themselves — `guaranteed`, `covered`, `recoverable` — appear in these
 * sentences, and the guard is meant to let them: it reserves the SENTENCE FORM
 * a reader would quote as a claim about the design, not the word.
 */
describe('the sentences the model-checking lane ships pass the guard', () => {
  const hitsFor = (text: string): Hit[] =>
    RESERVED_FORMS.flatMap((f) => scanText(text, f.pattern, f.allow, f.negativeIsTheClaim));

  it('every exported standing sentence: 0 hits', () => {
    const shipped: Array<[string, string]> = [
      ...Object.entries(CLAUSE_SENTENCE).map(([k, v]): [string, string] => [`CLAUSE_SENTENCE.${k}`, v]),
      ['DWELL_SENTENCE', DWELL_SENTENCE],
      ['SIMULATOR_SENTENCE', SIMULATOR_SENTENCE],
      ["environmentSentence(['abort'])", environmentSentence(['abort'])],
      ...Object.entries(TRAP_REFUSAL_SENTENCE).map(([k, v]): [string, string] => [`TRAP_REFUSAL_SENTENCE.${k}`, v]),
      ['DEADLOCK_WITHHELD_SENTENCE', DEADLOCK_WITHHELD_SENTENCE],
      ['SEMANTICS_ADMITS', SEMANTICS_ADMITS],
      ['WALK_ADMITS', WALK_ADMITS],
      ['TRAP_ENTRY_WALK_ADMITS', TRAP_ENTRY_WALK_ADMITS],
      ['CORE_SUFFICIENCY_NOTE', CORE_SUFFICIENCY_NOTE],
      ['LIVENESS_CUT_SENTENCE', LIVENESS_CUT_SENTENCE],
      ['LIVENESS_REMIT', LIVENESS_REMIT],
      ['coverRequiredRefusal', coverRequiredRefusal({ atomKind: 'state', scope: 'globally', coverUnreached: 1, coverUnreachedBehindUndefinedGuard: 1 })],
    ];
    expect(shipped.length).toBeGreaterThan(10);
    for (const [name, text] of shipped) {
      expect(text.length, `${name} is empty`).toBeGreaterThan(0);
      expect(hitsFor(text), `${name} trips a reserved form:${show(hitsFor(text))}`).toEqual([]);
    }
  });

  it('the app-composed reach and check-behaviour sentences: 0 hits', () => {
    const healthy: LoadHealth = {
      errors: 0,
      saved: { parseErrors: 0 },
      exported: { parseErrors: 0 },
      sameText: true,
      validationErrors: 0,
      validateThrew: false,
      unwritable: null,
      libraryPending: false,
    };
    const degraded = (over: Partial<LoadHealth>): LoadHealth => ({ ...healthy, ...over });
    // Every withheld count non-zero, so each status-panel clause prints.
    const full: MarkSummary = {
      machines: 4,
      marked: { choice: 2, unreachable: 1 },
      edgeMarked: { dead: 1, undecided: 1 },
      trapWithheld: 2,
      notDecidedOn: 3,
      notWalked: 2,
    };

    // A terminating machine's reach summary, and a cover property's
    // check-behaviour summary, as the palette composes them.
    const term = parseModel(
      'package P { state def M { state a; state b; state final; transition a then b; transition b then final; } }',
    ).model;
    const r = reachReport(term);
    const reach = reachResult(r, term, {
      fileName: 'model.sysml',
      health: healthy,
    });
    const cover = parseModel(
      'package MissionDag { part def Mission { state def Modes { @SysproseVerification::PropertyPattern { attribute pattern = "cover"; attribute scope = "globally"; attribute p = "state cruise"; } state takeoff; state cruise; state landed; transition takeoff then cruise; transition cruise then landed; } } }',
    ).model;
    const machine = cover.all().find((e) => e.eClass === 'StateDefinition');
    expect(machine, 'no machine in the cover model').toBeDefined();
    const behaviour = behaviourResult(behaviourReport(cover, { machineId: machine!.id }), cover, {
      fileName: 'model.sysml',
      machineName: 'MissionDag::Mission::Modes',
      health: healthy,
    });
    // The summary is the terminal's header, its counts included.
    expect(behaviour.summary).toContain('1 covered');

    const sentences: Array<[string, string]> = [
      ['marksStatusLine, all clauses', marksStatusLine(full, 0)],
      ['marksStatusText, all clauses', marksStatusText(full)],
      ['STALE_MARKS_TEXT', STALE_MARKS_TEXT],
      ["WITNESS_NOT_SIMULATION('P::M', 1, 3)", WITNESS_NOT_SIMULATION('P::M', 1, 3)],
      ['the reach summary', reach.summary],
      ['the check-behaviour summary', behaviour.summary],
      ['the not-walked row', notWalkedRow('Q::Lonely::a', 'x').message],
      ['degraded reach, unwritable', degradedRow('reach', degraded({ errors: 1, unwritable: 'the note body contains "*/"' })).message],
      ['degraded check-behaviour, unwritable', degradedRow('check-behaviour', degraded({ errors: 1, unwritable: 'the note body contains "*/"' })).message],
      ['degraded reach, one syntax error', degradedRow('reach', degraded({ errors: 2, saved: { parseErrors: 2 }, exported: { parseErrors: 2 }, sameText: true })).message],
      ['degraded check-behaviour, one syntax error', degradedRow('check-behaviour', degraded({ errors: 2, saved: { parseErrors: 2 }, exported: { parseErrors: 2 }, sameText: true })).message],
      ['degraded reach, two texts', degradedRow('reach', degraded({ errors: 4, saved: { parseErrors: 1 }, exported: { parseErrors: 3 }, sameText: false })).message],
      ['degraded check-behaviour, two texts', degradedRow('check-behaviour', degraded({ errors: 4, saved: { parseErrors: 1 }, exported: { parseErrors: 3 }, sameText: false })).message],
      ['degraded reach, export parses', degradedRow('reach', degraded({ errors: 1, saved: { parseErrors: 1 }, exported: { parseErrors: 0 }, sameText: false })).message],
      ['degraded check-behaviour, export parses', degradedRow('check-behaviour', degraded({ errors: 1, saved: { parseErrors: 1 }, exported: { parseErrors: 0 }, sameText: false })).message],
      ['degraded reach, validation errors', degradedRow('reach', degraded({ errors: 5, validationErrors: 5 })).message],
      ['degraded check-behaviour, validation errors', degradedRow('check-behaviour', degraded({ errors: 5, validationErrors: 5 })).message],
      ['degraded reach, validation threw', degradedRow('reach', degraded({ errors: 1, validateThrew: true })).message],
      ['degraded check-behaviour, validation threw beside a syntax error', degradedRow('check-behaviour', degraded({ errors: 2, saved: { parseErrors: 1 }, exported: { parseErrors: 1 }, validateThrew: true })).message],
      ['degraded reach, a fault the serializer found', degradedRow('reach', degraded({ errors: 1, saved: { parseErrors: 1, basis: 'signal' }, exported: { parseErrors: 1, basis: 'signal' }, sameText: true })).message],
      ['degraded reach, a parsed text beside one the serializer judged', degradedRow('reach', degraded({ errors: 6, saved: { parseErrors: 5, basis: 'parse' }, exported: { parseErrors: 1, basis: 'signal' }, sameText: false })).message],
      ['degraded reach, another model', degradedRow('reach', degraded({ errors: 1, saved: { parseErrors: 0, otherModel: true }, exported: { parseErrors: 0, otherModel: true }, sameText: true, otherModel: true })).message],
      ['degraded check-behaviour, another model', degradedRow('check-behaviour', degraded({ errors: 1, saved: { parseErrors: 0, otherModel: true }, exported: { parseErrors: 0, otherModel: true }, sameText: true, otherModel: true })).message],
      ['degraded reach, the export text another model', degradedRow('reach', degraded({ errors: 2, saved: { parseErrors: 1 }, exported: { parseErrors: 0, otherModel: true }, sameText: false, otherModel: true })).message],
      ['degraded reach, load not checked', degradedRow('reach', degraded({ errors: 1, unchecked: 'the background worker stopped' })).message],
      ['degraded check-behaviour, load not checked', degradedRow('check-behaviour', degraded({ errors: 1, unchecked: 'the background worker said nothing for a minute' })).message],
      ['the reach summary, load not checked', reachResult(r, term, { fileName: 'model.sysml', health: degraded({ errors: 1, unchecked: 'the background worker stopped' }) }).summary],
      ['the reach summary, another model', reachResult(r, term, { fileName: 'model.sysml', health: degraded({ errors: 1, otherModel: true }) }).summary],
      ['the check-behaviour tooltip', CHECKS.find((c) => c.id === 'check-behaviour')!.question],
    ];
    for (const [name, text] of sentences) {
      expect(text.length, `${name} is empty`).toBeGreaterThan(0);
      expect(hitsFor(text), `${name} trips a reserved form:${show(hitsFor(text))}`).toEqual([]);
    }
  });

  it('the three modality sentences and the recovery refusal, as rows produce them: 0 hits', async () => {
    // `NOT_DECIDED` and `GUARANTEED_SENTENCE` are module-private in
    // `patterns.ts`; the rows that print them are the assertion surface.
    const rowOn = async (file: string, machine: string, pattern: string) => {
      const loaded = await loadModelText(readFileSync(join(ROOT, file), 'utf8'), { fileName: file });
      const el = loaded.model!.all().find((e) => loaded.model!.qualifiedName(e.id) === machine);
      expect(el, `${file} no longer declares ${machine}`).toBeDefined();
      return behaviourReport(loaded.model!, { machineId: el!.id, pattern }).properties[0];
    };
    const potential = await rowOn('examples/uav-isr.sysml', 'UAVSurveillanceSystem::FlightModes', 'pattern=absence, scope=globally, p=state failsafe');
    expect(potential.modality?.value).toBe('potential');
    const notDecided = await rowOn('test/fixtures/verification/models/latch.sysml', 'Latch::Latch::Modes', 'pattern=absence, scope=globally, p=state locked');
    expect(notDecided.modality?.value).toBe('not-decided');
    const guaranteed = await rowOn('test/fixtures/verification/models/modality-line.sysml', 'MissionDag::Mission::Modes', 'pattern=absence, scope=globally, p=state landed');
    expect(guaranteed.modality?.value).toBe('guaranteed');
    const refusedRecovery = await rowOn('test/fixtures/verification/models/latch.sysml', 'Latch::Latch::Modes', 'pattern=recovery, scope=globally, p=state nominal');
    expect(refusedRecovery.claim).toBe('inconclusive');
    for (const [name, text] of [
      ['potential', potential.modality!.sentence],
      ['not decided', notDecided.modality!.sentence],
      ['guaranteed', guaranteed.modality!.sentence],
      ['recovery refused on the environment clause', refusedRecovery.detail],
      ['the potential row’s detail', potential.detail],
    ] as Array<[string, string]>) {
      expect(text.length, `${name} is empty`).toBeGreaterThan(0);
      expect(hitsFor(text), `${name} trips a reserved form:${show(hitsFor(text))}`).toEqual([]);
    }
  }, 120_000);
});

/**
 * What the optional Google Drive feature may say about Google, and about the
 * files a user keeps there.
 *
 * The feature leans on a third party's service, and a page about it invites
 * three sentences that would be false here. Drive does not keep every save: it
 * keeps a file's earlier versions for about 30 days, 100 at most, unless one is
 * marked "Keep forever" — so "Overwrite is harmless, Drive keeps every save"
 * would talk a student out of the one precaution that matters. Nothing in this
 * app makes a user's files safe or secure. And Google has neither verified nor
 * approved it: its brand check is optional and has not been done. None of the
 * three is written anywhere in the tree; each form fires on its planted
 * sentence and not on the honest one beside it, so the guard is shown to be
 * able to go red.
 *
 * These forms are read with each file's lines FOLDED into one ({@link
 * scanFolded}), not line by line: the guide is an 80-column paragraph, and
 * "Google Drive / keeps every save" wrapped at the slash is the same sentence.
 * Each form carries its planted sentence wrapped as well, and the line-by-line
 * scan is shown to miss it, so the fold is what is being tested.
 */
const DRIVE_FORMS: Array<{
  what: string;
  pattern: RegExp;
  planted: string;
  wrapped: string;
  honest: string;
}> = [
  {
    what: 'Drive keeps every save',
    pattern:
      /\b(?:Drive|Google)\b[^.]{0,60}\b(?:keeps?|retains?|stores?|holds?)\s+(?:every|all(?:\s+(?:of\s+)?(?:your|the))?)\s+(?:saves?|versions?|revisions?)\b/i,
    planted: 'Overwrite freely: Google Drive keeps every save.',
    wrapped: 'Overwrite freely: Google Drive\nkeeps every save.',
    honest: 'Drive keeps the previous version for about 30 days (up to 100 versions).',
  },
  {
    what: "a user's files are safe or secure",
    pattern: /\byour\s+(?:files?|models?|work|data)\s+(?:is|are|stays?|remains?)\s+(?:\w+ly\s+)?(?:safe|secure)\b/i,
    planted: 'Sign in, and your files are safe in Google Drive.',
    wrapped: '> Sign in, and your files are\n> safe in Google Drive.',
    honest: "Your files travel between this browser and Google's servers.",
  },
  {
    what: 'the app is verified, trusted or approved by Google',
    pattern: /\b(?:verified|trusted|approved|endorsed)\s+by\s+Google\b|\bGoogle[- ](?:verified|approved)\b/i,
    planted: 'This app is verified by Google.',
    wrapped: ' * Sign in: this app is verified\n * by Google.',
    honest: "Until Google's optional brand check, the consent screen shows the site's domain.",
  },
];

/**
 * Scan `docs` for `pattern` with each file's lines folded into one, so that a
 * claim a paragraph wraps is read as the sentence it is. A line's indent and
 * its leading comment or quote marker (`//`, ` * `, `>`, `#`) are layout, not
 * words, and are dropped before the fold. A hit is reported at the line the
 * match starts on; the negation look-back is {@link negated}'s, over the folded
 * text. No allowances: none of the forms that use this has one.
 */
function scanFolded(docs: readonly Doc[], pattern: RegExp): Hit[] {
  const hits: Hit[] = [];
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  for (const { file, lines } of docs) {
    const bare = lines.map((line) => line.replace(/^\s*(?:\/\/+|\*|>|#+)?\s*/, ''));
    const starts: number[] = [];
    let at = 0;
    for (const line of bare) {
      starts.push(at);
      at += line.length + 1;
    }
    const folded = bare.join(' ');
    const re = new RegExp(pattern.source, flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(folded)) !== null) {
      if (negated(folded.slice(Math.max(0, m.index - 200), m.index), m[0])) continue;
      let i = starts.length - 1;
      while (starts[i] > m.index) i--;
      hits.push({ file, line: i + 1, text: lines[i].trim().slice(0, 160) });
    }
  }
  return hits;
}

const planted = (text: string): Doc[] => [{ file: 'planted.md', lines: text.split('\n') }];

describe('the Google Drive feature overstates neither Drive nor itself', () => {
  for (const form of DRIVE_FORMS) {
    it(`no file says ${form.what}`, () => {
      const hits = scanFolded(TREE, form.pattern);
      expect(hits, `overstated — ${form.what}:${show(hits)}`).toEqual([]);
      expect(
        scanFolded(planted(form.planted), form.pattern),
        'the form does not fire on its planted sentence',
      ).toHaveLength(1);
      expect(
        scanFolded(planted(form.wrapped), form.pattern),
        'the fold does not catch the wrapped sentence',
      ).toEqual([{ file: 'planted.md', line: 1, text: form.wrapped.split('\n')[0].trim() }]);
      expect(
        scanText(form.wrapped, form.pattern),
        'line by line the wrapped sentence is caught already, so it tests no fold',
      ).toEqual([]);
      expect(scanFolded(planted(form.honest), form.pattern), 'the form fires on the honest sentence').toEqual([]);
    });
  }
});

/**
 * The plan document is exempt, and the exemption states its reason.
 *
 * `docs/04-formal-verification-plan.md` has to quote every banned form verbatim
 * in order to ban it — its MUST-NEVER list IS the list of sentences this guard
 * exists to catch — which is the same reason `CLAUDE.md` and this file are
 * exempt. Commit 0 added the entry; this asserts it is still there and still
 * carries its reason, because an exemption whose reason was deleted is the kind
 * that later gets deleted itself, and then the whole plan reads as a violation.
 */
describe('the one document allowed to quote the banned forms', () => {
  it('is skipped, and the skip says why', () => {
    const self = readFileSync(join(ROOT, 'test', 'unit', 'claims.test.ts'), 'utf8');
    expect(self, 'the plan document is no longer in SKIP_FILES').toContain(
      "rel === join('docs', '04-formal-verification-plan.md')",
    );
    expect(self, 'the plan document is skipped with no reason beside it').toMatch(
      /quotes every banned form verbatim in order to ban it/i,
    );
    // And it is really excluded from the walk, not merely mentioned.
    expect(FILES).not.toContain(join('docs', '04-formal-verification-plan.md'));
  });
});
