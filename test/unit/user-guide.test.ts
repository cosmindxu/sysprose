/**
 * The user guide must describe the app that exists.
 *
 * `docs/USER-GUIDE.md` is hand-written — it explains what a view is FOR, which
 * no generator can do — so it cannot be regenerated the way
 * `docs/CLI-REFERENCE.md` and `docs/DIAGNOSTIC-CODES.md` are. What CAN be
 * checked is the part of it that is a claim about the source: the controls it
 * names, the views it covers, the subcommands it points at, and the keyboard
 * shortcuts it lists. Those are exactly the claims that went stale in
 * `docs/FEATURE-PARITY.md` §3 and `docs/TEST-REPORT.md` §6 while the whole gate
 * stayed green, so they are the ones with a test under them here.
 *
 * The guide names a control by its `data-testid`, in a table column called
 * "Test id" — the same id the E2E suite drives it by, which makes the appendix
 * useful to an agent as well as checkable. A renamed or deleted control fails
 * the first case below; a control added to the toolbar and left out of the
 * guide fails the second.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COMMANDS } from '../../scripts/lib/sysprose-spec';
import { checkText } from '../../src/text/check';
import { loadModelText } from '@text/load';
import {
  behaviourReport,
  environmentSentence,
  isUserElement,
  promptsFor,
  reachReport,
  requirementSatisfaction,
} from '@api/index';
import { contractsOf, requirementForms } from '@semantics/index';
import { buildRequirementsTable } from '@diagram/index';
import {
  STATEMENT_KINDS,
  STATEMENT_KIND_KEYWORD,
  STATEMENT_KIND_LIBRARY,
  SYSPROSE_VERIFICATION_LIBRARY,
  statementKindOf,
} from '@semantics/index';
// The scan lives in `test/support` because the README's capability table names
// controls the same way this appendix does, and one weak scan behind two
// documents is one bug behind two green guards.
import { renderedTestIds } from '../support/ui-testids';

const root = (p: string) => resolve(process.cwd(), p);
const read = (p: string) => readFileSync(root(p), 'utf8');

const GUIDE = read('docs/USER-GUIDE.md');

/**
 * The ids the guide names, read out of every table with a "Test id" column.
 *
 * Confining them to that column is what makes the extraction unambiguous: the
 * guide is full of backticked words (`stats`, `where-used`, `part def`) and a
 * scan for "things that look like an id" would either miss ids or invent them.
 */
function guideTestIds(text: string = GUIDE): string[] {
  const ids: string[] = [];
  let inTable = false;
  for (const line of text.split('\n')) {
    if (!line.trimStart().startsWith('|')) {
      inTable = false;
      continue;
    }
    const cells = line.split('|').map((c) => c.trim());
    const last = cells[cells.length - 2] ?? '';
    if (/^Test ids?$/i.test(last)) {
      inTable = true;
      continue;
    }
    if (!inTable || /^-+$/.test(last.replace(/[: ]/g, '-'))) continue;
    for (const m of last.matchAll(/`([a-z0-9-]+)`/g)) ids.push(m[1]);
  }
  return ids;
}

/**
 * Ids from the appendix's non-toolbar tables that must stay documented.
 *
 * The toolbar half checks itself: every `tb-*` id in the source has to appear in
 * the guide, so a new toolbar button cannot be left out. The panel and
 * bottom-panel halves have no such namespace, and without this list the whole
 * "### Panels" table could be deleted and every case here would still pass —
 * which would make the appendix's own promise that it "cannot quietly go stale"
 * false for three quarters of the ids it names. One id per row of those tables,
 * chosen as the row's subject.
 */
const MUST_DOCUMENT = [
  // Panels.
  'explorer-tree',
  'explorer-search',
  'explorer-library-toggle',
  'tree-focus',
  'tree-add',
  'prop-name',
  'prop-statement-kind',
  'prop-req-attrs',
  'req-attr-cell',
  'prop-used-by',
  'prop-impact',
  'breadcrumb',
  'palette',
  'diagram-canvas',
  'diagram-fit',
  'node-ctx-scope',
  'node-ctx-scope-clear',
  'diagram-legend',
  // Bottom panel.
  'tab-problems',
  'tab-text',
  'text-apply',
  'tab-api',
  'tab-simulation',
  'tab-versions',
  'checks-report',
  'behaviour-marks',
  'checks-witness-step',
  'checks-witness-prev',
  'checks-witness-next',
  'checks-witness-close',
];

describe('the controls the user guide names', () => {
  it('all exist in the app', () => {
    const rendered = renderedTestIds();
    const named = guideTestIds();
    expect(named.length, 'the guide names no test ids at all — the appendix is gone').toBeGreaterThan(
      30,
    );
    const gone = [...new Set(named)].filter((id) => !rendered.has(id));
    expect(gone, `the guide names controls the app no longer renders:\n${gone.join('\n')}`).toEqual(
      [],
    );
  });

  it('cover every toolbar and view-bar command', () => {
    // `tb-*` is the toolbar's own namespace, so "every tb- id in the source" is
    // "every command on the two toolbar rows" without a second list to keep.
    const toolbar = [...renderedTestIds()].filter((id) => id.startsWith('tb-')).sort();
    const named = new Set(guideTestIds());
    const missing = toolbar.filter((id) => !named.has(id));
    expect(
      missing,
      `toolbar controls the guide does not document:\n${missing.join('\n')}`,
    ).toEqual([]);
  });

  it('include a More ▾ row that names what gives way, in the order it does, and what never does', () => {
    // The row once named New first and Import FMI third, while Import FMI goes
    // first and New last, and left Drive ▾, Collaborate and the theme toggle
    // out of what stays. Both lists are read from the source (importing
    // Toolbar.tsx would load the store), each command named by its own row's
    // label, so a command added to either list fails here until the row names it.
    const toolbar = read('src/ui/panels/Toolbar.tsx');
    const list = (name: string): string[] => {
      const decl = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\]`).exec(toolbar);
      if (!decl) throw new Error(`Toolbar.tsx no longer declares ${name} as an array literal`);
      return [...decl[1].matchAll(/'(tb-[a-z0-9-]+)'/g)].map((m) => m[1]);
    };
    const at = GUIDE.indexOf('\n### Toolbar, row 1\n');
    expect(at, 'the appendix has no "Toolbar, row 1" table').toBeGreaterThan(0);
    const next = GUIDE.indexOf('\n### ', at + 1);
    const rows = GUIDE.slice(at, next < 0 ? undefined : next)
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').map((c) => c.trim()));
    // Each id → its row's label; "Undo / Redo" names `tb-undo`, `tb-redo` in turn.
    const label = new Map<string, string>();
    for (const cells of rows) {
      const ids = [...cells[cells.length - 2].matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]);
      const names = cells[1].replace(/ ▾$/, '').split(' / ');
      ids.forEach((id, i) => label.set(id, names.length === ids.length ? names[i] : names[0]));
    }
    const more = rows.find((cells) => cells[cells.length - 2] === '`tb-more`')?.[2] ?? '';
    const said = /— (.*) give way in that order; (.*) never do$/.exec(more);
    expect(said, 'the More ▾ row no longer reads "— … give way in that order; … never do"').not.toBeNull();
    const names = (s: string): string[] => s.split(/, | and /);
    const labels = (ids: string[]): string[] => ids.map((id) => label.get(id) ?? `${id} (no row of its own)`);
    expect(names(said![1]), 'what gives way, first to last').toEqual(labels(list('COLLAPSE_ORDER')));
    expect(names(said![2]), 'what never leaves the bar').toEqual(labels(list('PINNED_COMMANDS')));
  });

  it('still cover the panels and the bottom panel', () => {
    const named = new Set(guideTestIds());
    const dropped = MUST_DOCUMENT.filter((id) => !named.has(id));
    expect(
      dropped,
      `the appendix stopped documenting controls it is meant to keep:\n${dropped.join('\n')}`,
    ).toEqual([]);
    // And they must be real, which the first case covers for the union — this
    // asserts the list itself has not gone stale against the app.
    const rendered = renderedTestIds();
    const gone = MUST_DOCUMENT.filter((id) => !rendered.has(id));
    expect(gone, `MUST_DOCUMENT names ids the app no longer renders:\n${gone.join('\n')}`).toEqual(
      [],
    );
  });

  it('the view bar really renders the ids its tables declare', () => {
    // viewBarTestIds() trusts two array literals; this is the line that makes
    // trusting them sound. If the toolbar stops rendering `meta.id` as the
    // test id, those ids are fiction and must be scanned some other way.
    const toolbar = read('src/ui/panels/Toolbar.tsx');
    expect(toolbar, 'the view bar no longer renders `data-testid={meta.id}`').toContain(
      'data-testid={meta.id}',
    );
    expect(toolbar, 'the view-button map no longer merges the two tables').toContain(
      '[...VIEW_COMMANDS, ...EXTRA_VIEW_COMMANDS]',
    );
  });

  it('cover every view the app can render', () => {
    const decl = /export type ViewKind =([\s\S]*?);/.exec(read('src/diagram/types.ts'));
    const views = [...decl![1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    const named = new Set(guideTestIds());
    const missing = views.filter((v) => !named.has(`tb-view-${v}`));
    expect(missing, `views the guide does not describe:\n${missing.join('\n')}`).toEqual([]);
  });
});

describe('the Google Drive table', () => {
  /**
   * The Drive panel, strip and link gate are one feature's ~40 controls, and
   * every one of them is optional: a deployment without Google Drive renders
   * none. Nothing else would notice the table drifting from the components —
   * a strip button left out, or a row naming one renamed since — so the
   * table is held to EXACTLY the `drive-*` ids the source spells, both ways.
   */
  it('names exactly the drive-* controls the app renders', () => {
    const at = GUIDE.indexOf('\n### Google Drive panel and strip\n');
    expect(at, 'the appendix has no "Google Drive panel and strip" table').toBeGreaterThan(0);
    const next = GUIDE.indexOf('\n### ', at + 1);
    const named = [...new Set(guideTestIds(GUIDE.slice(at, next < 0 ? undefined : next)))].sort();
    const rendered = [...renderedTestIds()].filter((id) => id.startsWith('drive-')).sort();
    expect(rendered.length, 'the source spells no drive-* test id at all').toBeGreaterThan(30);
    expect(named).toEqual(rendered);
  });
});

describe('the keyboard shortcuts the user guide lists', () => {
  /**
   * Every shortcut LABEL a command declares must be a shortcut the handler
   * actually wires.
   *
   * The New command advertised `Ctrl+N` and `handleShortcut` never handled `n`,
   * so the app's own command table promised a key that did nothing and the
   * guide would have copied the promise. A label is a claim about behaviour and
   * this is the claim's test.
   */
  it('are wired, not just labelled', () => {
    const src = read('src/ui/commands.ts');
    const handler = src.slice(src.indexOf('export function handleShortcut'));
    const unwired: string[] = [];
    for (const m of src.matchAll(/shortcut:\s*'([^']+)'/g)) {
      const key = m[1].split('+').pop()!.toLowerCase();
      if (!handler.includes(`case '${key}':`)) unwired.push(m[1]);
    }
    expect(
      unwired,
      `commands.ts declares a shortcut the handler never receives:\n${unwired.join('\n')}`,
    ).toEqual([]);
  });
});

describe("the notation primer's snippets", () => {
  /**
   * The action snippet must check clean when typed as printed.
   *
   * §3 shows `first … then …` and a bare `then X;`. Abridged from the shipped
   * example, it kept the `then surveilTarget;` line and lost the `action
   * surveilTarget;` that declares it, so a reader who pasted the box got
   * `connector-endpoints` (an error) and `ref/unresolved-reference` — and was
   * taught, wrongly, that `then X;` introduces a step. A primer whose examples
   * do not check is worse than no primer, so this one is checked.
   *
   * `library: 'none'` because the snippet uses no library type; it keeps the
   * case fast and its failure about the snippet.
   */
  it('the action snippet parses and validates clean', async () => {
    const snippet = /```sysml\n(action def FlyMission \{[\s\S]*?)```/.exec(GUIDE);
    expect(snippet, 'the guide no longer shows an `action def FlyMission` snippet').not.toBeNull();
    const report = await checkText(`package Snippet {\n${snippet![1]}}\n`, { library: 'none' });
    expect(
      report.summary,
      `the guide's action snippet does not check clean:\n${report.diagnostics
        .map((d) => `${d.severity} ${d.code} ${d.message}`)
        .join('\n')}`,
    ).toMatchObject({ errors: 0, warnings: 0 });
  });
});

describe('the user guide and the command reference describe one tool', () => {
  it('the guide points at every subcommand the command has', () => {
    const missing = COMMANDS.map((c) => c.name).filter(
      (n) => !GUIDE.includes(`sysprose -- ${n} `),
    );
    expect(missing, `subcommands the guide never shows:\n${missing.join('\n')}`).toEqual([]);
  });

  it('links to the reference documents it defers to', () => {
    for (const doc of ['CLI-REFERENCE.md', 'DIAGNOSTIC-CODES.md']) {
      expect(GUIDE, `the guide links to ${doc}`).toContain(`(${doc})`);
      expect(() => read(`docs/${doc}`), `${doc} exists`).not.toThrow();
    }
  });
});

/**
 * §7 — the section that documents a vocabulary this project invented.
 *
 * Everything else in this guide describes notation somebody else specified, so
 * a reader who is misled by it can go and read the specification. Statement
 * kinds are Sysprose's own, and `docs/USER-GUIDE.md` is the only place a person
 * is told how to write one — which makes the section the definition, and a
 * stale definition worse here than anywhere else in the document.
 *
 * So the section is checked against the three things it can be wrong about: the
 * VOCABULARY (a fourth kind, or a renamed one, leaves the guide teaching three),
 * the SHIPPED TEXT it quotes (the package a reader is told to paste), and the
 * TRANSCRIPTS (two commands run over two snippets printed a few lines above
 * them, which is the guide's own promise that they were run at all).
 *
 * The transcripts are compared against the ANALYSIS FUNCTIONS rather than
 * against a re-run of the command. That splits the claim in two — the figures
 * and the rows are checked here, the rendering of them by
 * `test/campaign/cli.sysprose.test.ts` — and it is the half that goes stale,
 * since a report changes what it says about a model far more often than it
 * changes how it lays a line out. The split used to be forced: `scripts/
 * sysprose.ts` ran the CLI on import. It no longer does (it exports `main` and
 * runs it only when it was RUN as a script), so this is now a division of
 * labour rather than an impossibility — calling `main` here and asserting the
 * whole transcript is available to the commit that wants to own it.
 */
describe('§7 — the three kinds of statement', () => {
  /** The first fenced block of `lang` whose body starts with `prefix`. */
  function fenced(lang: string, prefix: string): string {
    const block = [...GUIDE.matchAll(new RegExp('```' + lang + '\\n([\\s\\S]*?)```', 'g'))]
      .map((m) => m[1])
      .find((body) => body.startsWith(prefix));
    expect(block, `the guide has no \`\`\`${lang} block starting "${prefix}"`).toBeDefined();
    return block!;
  }

  // The block that teaches where the keyword goes is the FIRST thing a reader
  // types, and it was the one block here with nothing under it: `#prose prt
  // note {` would have shipped with the whole gate green. §3's action snippet
  // earned a case for exactly that reason, so this one gets the same.
  const KEYWORD_SNIPPET = () => fenced('sysml', '#prose part note {');
  const KINDS_SNIPPET = () => fenced('sysml', 'package Brakes {');
  const PROMPT_SNIPPET = () => fenced('sysml', 'package Propulsion {');
  const KINDS_TRANSCRIPT = () => fenced('console', '$ npm run sysprose -- requirements brakes.sysml');
  const PROMPT_TRANSCRIPT = () => fenced('console', '$ npm run sysprose -- prompts propulsion.sysml');

  /** One `N of M` style figure out of a transcript, by the words around it. */
  function figure(transcript: string, pattern: RegExp): number {
    const m = pattern.exec(transcript);
    expect(m, `the transcript shows no figure matching ${pattern}`).not.toBeNull();
    return Number(m![1]);
  }

  /**
   * A sentence the CLI prints, read out of the CLI's own source text.
   *
   * The figures in a transcript can be compared with the analysis functions;
   * the WORDING cannot. `reportRequirements` could rename its non-normative
   * note to anything at all and every figure in the guide would still agree,
   * leaving the guide quoting a line the tool no longer produces — which is the
   * half of a transcript a reader trusts most, because it is the half that
   * explains the rest. So the literal is read out of `scripts/sysprose.ts` as
   * TEXT and the guide is required to quote it. A weaker link than running the
   * command, and a far stronger one than nothing: a reword fails here instead
   * of shipping. (It was once the only link available — the file ran the CLI on
   * import. Since it exports `main`, running it here is possible; doing so is a
   * change to this file's design, not to this commit's.)
   */
  const CLI_SOURCE = read('scripts/sysprose.ts');
  function cliLiteral(pattern: RegExp, what: string): string {
    const m = pattern.exec(CLI_SOURCE);
    expect(m, `scripts/sysprose.ts no longer contains ${what} matching ${pattern}`).not.toBeNull();
    return m![1];
  }
  const NON_NORMATIVE_NOTE: Record<'prose' | 'prompt', string> = {
    prose: cliLiteral(/^ {2}prose: '(.+)',$/m, 'the note printed on a prose row'),
    prompt: cliLiteral(/^ {2}prompt: '(.+)',$/m, 'the note printed on a prompt row'),
  };
  const PROMPTS_LEGEND = cliLiteral(
    /\['( {2}nearest first;[^']*)'\]/,
    'the legend printed under an applies-to listing',
  );

  it('names every kind the semantics module declares, spelled as the writer emits it', () => {
    for (const kind of STATEMENT_KINDS) {
      expect(GUIDE, `the guide names the \`${kind}\` kind`).toContain(`\`${kind}\``);
      // The keyword, not just the word: `requirement` is a hard keyword, so the
      // tag a reader has to type is `#'requirement'`, and a guide that printed
      // `#requirement` would teach a line that does not parse.
      expect(GUIDE, `the guide shows how to write the ${kind} keyword`).toContain(
        `#${STATEMENT_KIND_KEYWORD[kind]}`,
      );
    }
    // And nowhere shows the spelling that does NOT parse as though it did.
    // `toContain` alone is satisfied by the one place the guide quotes the
    // shipped package, so a sentence elsewhere teaching a reader to type
    // `#requirement` would pass every case above while teaching a line the
    // parser rejects. Naming the wrong spelling in order to warn a reader off
    // it is the one legitimate use, so a match followed by that warning is
    // allowed — the same shape as the negation window in `claims.test.ts`.
    const bare = [...GUIDE.matchAll(/#([A-Za-z]\w*)/g)]
      .filter((m) => STATEMENT_KINDS.some((k) => k === m[1] && STATEMENT_KIND_KEYWORD[k] !== m[1]))
      .filter((m) => !/^`? does not parse/.test(GUIDE.slice(m.index! + m[0].length, m.index! + m[0].length + 24)));
    expect(
      bare.map((m) => m[0]),
      'the guide writes a keyword unquoted that the notation only accepts quoted',
    ).toEqual([]);
  });

  it('counts the kinds in its own title the way the module counts them', () => {
    // The section is called "Three kinds of statement" and opens by saying
    // three. Those words are a count of `STATEMENT_KINDS`, written out, and a
    // fourth kind would leave the title of the defining section wrong — the one
    // sentence a reader is most likely to take on trust. Spelling the number
    // from the module is how the title fails with the vocabulary rather than
    // after it.
    const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
    const word = WORDS[STATEMENT_KINDS.length];
    expect(word, `there are now ${STATEMENT_KINDS.length} kinds — teach this case the word`).toBeDefined();
    expect(GUIDE, 'the §7 heading no longer counts the kinds the module declares').toContain(
      `## 7. ${word} kinds of statement`,
    );
    expect(GUIDE, 'the contents list and the §7 heading disagree').toContain(
      `[${word} kinds of statement](#7-${word.toLowerCase()}-kinds-of-statement)`,
    );
    // The table under it is the enumeration itself: one row per kind, in the
    // module's order, so a kind cannot be named in the prose and left out of
    // the one place a reader looks for what each is for.
    const table = [...GUIDE.matchAll(/^\| `(\w+)` \| [^|]+\| [^|]+\|$/gm)].map((m) => m[1]);
    expect(table, "the §7 table's rows are not the kinds, in the module's order").toEqual([
      ...STATEMENT_KINDS,
    ]);
  });

  it('quotes the shipped definitions exactly as the module ships them', () => {
    // Byte-for-byte, because the block is there to be pasted into a model: the
    // module's own round-trip test pins that this text saves and reparses
    // unchanged, and a hand-retyped copy in the guide inherits none of that.
    expect(
      GUIDE,
      'the guide no longer quotes STATEMENT_KIND_LIBRARY verbatim — paste the export, do not retype it',
    ).toContain(STATEMENT_KIND_LIBRARY);
  });

  it('the keyword snippet checks clean as printed', async () => {
    const report = await checkText(KEYWORD_SNIPPET(), { library: 'none' });
    expect(
      report.summary,
      `the guide's "where the keyword goes" snippet does not check clean:\n${report.diagnostics
        .map((d) => `${d.severity} ${d.code} ${d.message}`)
        .join('\n')}`,
    ).toMatchObject({ errors: 0, warnings: 0 });
  });

  it('the three-kinds snippet checks clean as printed', async () => {
    const report = await checkText(KINDS_SNIPPET(), { library: 'none' });
    expect(
      report.summary,
      `the guide's statement-kind snippet does not check clean:\n${report.diagnostics
        .map((d) => `${d.severity} ${d.code} ${d.message}`)
        .join('\n')}`,
    ).toMatchObject({ errors: 0, warnings: 0 });
  });

  it('the prompt snippet checks clean as printed', async () => {
    const report = await checkText(PROMPT_SNIPPET(), { library: 'none' });
    expect(
      report.summary,
      `the guide's prompt snippet does not check clean:\n${report.diagnostics
        .map((d) => `${d.severity} ${d.code} ${d.message}`)
        .join('\n')}`,
    ).toMatchObject({ errors: 0, warnings: 0 });
  });

  it('the coverage transcript is the report the snippet above it produces', async () => {
    const loaded = await loadModelText(KINDS_SNIPPET(), { fileName: 'brakes.sysml' });
    const model = loaded.model!;
    const sat = requirementSatisfaction(model);
    const t = KINDS_TRANSCRIPT();
    expect(figure(t, /(\d+) of \d+ requirement\(s\) have a satisfy link/), 'requirements satisfied').toBe(
      sat.satisfied,
    );
    expect(figure(t, /\d+ of (\d+) requirement\(s\) have a satisfy link/), 'requirements counted').toBe(
      sat.total,
    );
    expect(figure(t, /(\d+) bundled library requirement\(s\)/), 'library requirements').toBe(
      sat.libraryExcluded,
    );
    expect(
      figure(t, /(\d+) statement\(s\) tagged prose or prompt/),
      'statements the ratio leaves out',
    ).toBe(sat.nonNormativeExcluded);
    // The other half of the same exclusion line. `docs-counts.test.ts` has a
    // claim for `re-derived copy/copies`, but it `exec`s the WHOLE guide and so
    // binds to the first such line in the document — the §6 walkthrough's — and
    // never reaches this one. Two transcripts quoting the same sentence about
    // two different models is exactly the case a first-match scan cannot cover.
    expect(figure(t, /(\d+) re-derived copy\/copies/), 're-derived requirement copies').toBe(
      sat.implicitExcluded,
    );
    // The PERCENTAGE, computed the way the command computes it — including the
    // `total === 0` guard, so a future snippet with no requirements in it fails
    // on the figure rather than on a division by zero.
    expect(figure(t, /\((\d+)%\)/), 'the coverage percentage').toBe(
      sat.total === 0 ? 0 : Math.round(sat.coverage * 100),
    );
    const forms = requirementForms(model);
    expect(figure(t, /(\d+) text only/), 'requirements of text alone').toBe(forms.textOnly);
    expect(figure(t, /(\d+) with a clause/), 'requirements with a clause').toBe(forms.withClause);
    // The point of the transcript is the MARK on each row: `[-]` is what a
    // reader is promised for a statement that binds nothing, and a figure that
    // matched while every row read `[ ]` would have taught the opposite.
    const marks = [...t.matchAll(/^ {2}\[(x| |-)\] \d+ {2}(\S+)/gm)].map((m) => [m[2], m[1]]);
    // Not vacuous: two empty lists are equal, and a transcript whose rows all
    // stopped matching would otherwise pass this case rather than fail it.
    expect(marks.length, 'the transcript shows no requirement rows at all').toBeGreaterThan(1);
    // The same two populations the command joins: the table builds the rows, the
    // coverage report says which of them anything satisfies. A re-derived copy is
    // not a row a reader can edit, so the command drops it and so does this.
    const satisfied = new Map(sat.requirements.map((r) => [r.requirement.id, r.satisfied]));
    const expected = buildRequirementsTable(model)
      .rows.filter((r) => {
        const el = model.get(r.id);
        return el !== undefined && isUserElement(model, el);
      })
      .map((r) => {
        const kind = statementKindOf(model, r.id);
        const mark = kind === 'prose' || kind === 'prompt' ? '-' : satisfied.get(r.id) ? 'x' : ' ';
        return [r.name, mark];
      });
    expect(marks, 'the rows in the transcript are not the rows the command lists').toEqual(expected);
    // And the NOTE on each `[-]` row, which is the labelling contract itself: a
    // row that is not counted has to say both what it is and that it is not
    // counted, or the reader adds it back to the divisor. The mark comparison
    // above is blind to it — a `[-]` row reading "counted like any other
    // requirement" would satisfy every assertion so far while teaching the
    // opposite of what the tool does.
    const notes = [...t.matchAll(/^ {2}\[-\] \d+ {2}(\S+)[^—]*— (.+)$/gm)].map((m) => [m[1], m[2]]);
    const expectedNotes = buildRequirementsTable(model)
      .rows.filter((r) => {
        const el = model.get(r.id);
        if (el === undefined || !isUserElement(model, el)) return false;
        const kind = statementKindOf(model, r.id);
        return kind === 'prose' || kind === 'prompt';
      })
      .map((r) => [r.name, NON_NORMATIVE_NOTE[statementKindOf(model, r.id) as 'prose' | 'prompt']]);
    expect(expectedNotes.length, 'the snippet has no non-normative statement to label').toBe(
      sat.nonNormativeExcluded,
    );
    expect(
      notes,
      'the `[-]` rows in the transcript do not say what the command says on them',
    ).toEqual(expectedNotes);
  }, 60_000);

  it('the applies-to listing is the walk the tool performs', async () => {
    const loaded = await loadModelText(PROMPT_SNIPPET(), { fileName: 'propulsion.sysml' });
    const model = loaded.model!;
    const t = PROMPT_TRANSCRIPT();
    // The element the transcript asks about, read out of the transcript's own
    // command line: a guide that showed one element and reported another's
    // guidance is exactly the failure this case is for.
    const asked = /--element (\S+)/.exec(t);
    expect(asked, 'the prompts transcript shows no `--element`').not.toBeNull();
    const el = model.all().find((e) => e.declaredName === asked![1]);
    expect(el, `the snippet has no element called ${asked![1]}`).toBeDefined();
    const report = promptsFor(model, el!.id);
    expect(
      figure(t, /— (\d+) prompt\(s\) apply/),
      'the number of prompts the heading claims',
    ).toBe(report.prompts.length);
    const rows = [...t.matchAll(/^ {2}(\d+) {2}(self|type|owner) *(\S+)(?: via (\S+))?$/gm)].map(
      (m) => ({ distance: Number(m[1]), via: m[2], prompt: m[3], attachedTo: m[4] }),
    );
    // Same reason as the coverage case: the point of the transcript is that
    // guidance written nowhere near the element still reaches it, so a listing
    // that matched nothing must fail rather than agree with an empty walk.
    expect(rows.length, 'the transcript shows no applicable prompts at all').toBeGreaterThan(1);
    expect(
      rows,
      'the transcript rows are not the prompts the walk returns, in the order it returns them',
    ).toEqual(
      report.prompts.map((p) => ({
        distance: p.distance,
        via: p.via,
        prompt: p.prompt.qualifiedName,
        // At distance 0 the command prints no `via`, because the prompt hangs
        // on the element in the heading.
        attachedTo: p.distance === 0 ? undefined : p.attachedTo.qualifiedName,
      })),
    );
    // And the words, which are the payload: a listing that found the guidance
    // and printed somebody else's sentence is the one failure `promptText`
    // exists to prevent.
    for (const p of report.prompts) {
      expect(t, `the transcript shows the words of ${p.prompt.qualifiedName}`).toContain(p.text);
    }
    // The three figures under the listing, which say what the walk did NOT
    // report. They are the guide's own evidence for "the bundled library is
    // dropped at every hop and the count is printed", and nothing in this
    // repository read them before: `docs-counts.test.ts` has no claim for
    // any of the sentences, and the strings occur only in `scripts/sysprose.ts`
    // and here. The third is the typings the walk cannot follow; its `0` here
    // is a measurement, and a transcript that kept a stale figure after the
    // snippet gained an ISQ-typed attribute must fail rather than agree.
    expect(figure(t, /(\d+) library element\(s\) dropped/), 'library elements dropped').toBe(
      report.libraryExcluded,
    );
    expect(figure(t, /(\d+) re-derived element\(s\) crossed/), 're-derived elements crossed').toBe(
      report.implicitExcluded,
    );
    expect(
      figure(t, /(\d+) declared type\(s\) this walk cannot follow/),
      'declared types the walk cannot follow',
    ).toBe(report.unresolvedTypings);
    // The legend, verbatim from the CLI. It is the sentence that tells a reader
    // the third path exists — guidance reaching an element from where its TYPE
    // sits — so a reword that dropped that clause would leave the guide
    // promising a walk the tool no longer describes.
    expect(t, 'the transcript no longer quotes the legend the command prints').toContain(
      PROMPTS_LEGEND,
    );
  }, 60_000);

  /**
   * The line ranges the section cites really bracket the rules it names.
   *
   * Every "Source of truth" block in this guide is a pointer a reader follows
   * instead of searching, and a range off by a few lines lands them inside a
   * doc comment or a neighbouring helper — which is what §7 shipped with. The
   * two rules here are the only citation in the guide whose target is a NAMED
   * declaration with a mechanical start and end, so they are the ones that can
   * be checked rather than eyeballed.
   */
  it('the line ranges §7 cites bracket the two rules it names', () => {
    const cited = /`src\/validation\/rules\.ts:(\d+)-(\d+)`, `(\d+)-(\d+)`/.exec(GUIDE);
    expect(cited, '§7 no longer cites two line ranges in src/validation/rules.ts').not.toBeNull();
    const ranges: Array<[number, number]> = [
      [Number(cited![1]), Number(cited![2])],
      [Number(cited![3]), Number(cited![4])],
    ];
    const lines = read('src/validation/rules.ts').split('\n');
    const ids = ranges.map(([from, to]) => {
      expect(
        lines[from - 1],
        `src/validation/rules.ts:${from} is not the first line of a rule`,
      ).toMatch(/^const \w+: ValidationRule = \{$/);
      expect(lines[to - 1], `src/validation/rules.ts:${to} is not the last line of a rule`).toBe(
        '};',
      );
      const id = /^ {2}id: '([\w-]+)',$/m.exec(lines.slice(from - 1, to).join('\n'));
      expect(id, `no rule id inside src/validation/rules.ts:${from}-${to}`).not.toBeNull();
      return id![1];
    });
    // And they are the two rules the section's prose actually discusses, in the
    // order it discusses them — a range that brackets *a* rule correctly while
    // pointing at the wrong one is the same dead end for the reader.
    expect(ids, 'the ranges §7 cites are not the rules §7 names').toEqual([
      'requirement-subject',
      'constraint-violation',
    ]);
    for (const id of ids) {
      expect(GUIDE, `§7 names the \`${id}\` rule it cites`).toContain(`\`${id}\``);
    }
  });

  /**
   * Every OTHER "Source of truth" citation at least points INTO its file.
   *
   * The rules.ts ranges above are the only ones whose target is a named
   * declaration a test can bracket mechanically; the rest point at a region — a
   * recompute cycle, a group of toolbar buttons — and no assertion can say
   * whether a reader lands on the right paragraph of it. What CAN be said, and
   * is worth saying, is that the file still exists and the range is still inside
   * it. That is the failure this guide actually shipped: commit 16 inserted 90
   * lines into `src/ui/store.ts` and left five ranges pointing past what they
   * described, and a range that runs off the end of a shrinking file is the same
   * defect one step further along. A citation nobody can follow is worse than no
   * citation, because a reader spends the search before finding that out.
   */
  it('every cited source range exists and lies inside its file', () => {
    const seen = new Map<string, string[]>();
    const cites = [...GUIDE.matchAll(/`(src\/[\w./-]+\.tsx?):(\d+)(?:-(\d+))?`/g)];
    expect(cites.length, 'the guide cites no source line ranges at all').toBeGreaterThan(5);
    for (const m of cites) {
      const [, file, fromText, toText] = m;
      if (!seen.has(file)) seen.set(file, read(file).split('\n'));
      const lines = seen.get(file)!;
      const from = Number(fromText);
      const to = toText === undefined ? from : Number(toText);
      expect(to, `${file}:${from}-${to} runs backwards`).toBeGreaterThanOrEqual(from);
      expect(
        from,
        `${file}:${from} is past the end of a ${lines.length}-line file`,
      ).toBeLessThanOrEqual(lines.length);
      expect(
        to,
        `${file}:${from}-${to} runs off the end of a ${lines.length}-line file`,
      ).toBeLessThanOrEqual(lines.length);
      // A citation landing on a blank line is one the file moved under.
      expect(lines[from - 1].trim(), `${file}:${from} is a blank line`).not.toBe('');
    }
  });

  /**
   * A citation that names a symbol must land on it.
   *
   * The test above only says a range is inside its file, so every edit to
   * `src/ui/store.ts` moved the 24 ranges the guide cites there off the code
   * they described and the gate stayed green (review 2026-10-14 D-4; D-13 was
   * a range in `analytics.ts` that never held the `feasible` it names). So a
   * "Source of truth" range is written with its symbol: ``1512-1620``
   * (`carryPins`: ...). Each backticked identifier in the parenthesis that
   * follows a range must appear in the lines that range cites, and every range
   * into `src/ui/store.ts` must name one, because that is the file that moves.
   * A shifted range then fails here, and the message says which symbol left.
   * Limit: it catches a symbol leaving its range, not a few lines of drift, and
   * a range that names no symbol outside `src/ui/store.ts` is not pinned.
   */
  it('every cited range holds the symbol its sentence names', () => {
    const seen = new Map<string, string[]>();
    const token =
      /`((?:src|test|scripts)\/[\w./-]+)(?::(\d+(?:-\d+)?))?`|`(\d+(?:-\d+)?)`/g;
    let storeRanges = 0;
    for (const para of GUIDE.split(/\n\s*\n/)) {
      if (!para.startsWith('**Source of truth:**')) continue;
      const text = para.replace(/\s+/g, ' ');
      let file = '';
      for (const m of text.matchAll(token)) {
        if (m[1] !== undefined) file = m[1];
        const range = m[2] ?? m[3];
        if (range === undefined || !/\.tsx?$/.test(file) || !file.startsWith('src/')) continue;
        const named = /^\s*\(([^)]*)\)/.exec(text.slice(m.index! + m[0].length));
        const names = [...(named?.[1] ?? '').matchAll(/`([A-Za-z_]\w*)`/g)].map((n) => n[1]);
        const [from, to = from] = range.split('-').map(Number);
        const where = `${file}:${range}`;
        if (file === 'src/ui/store.ts') {
          storeRanges++;
          expect(names, `${where} names no symbol: write it as \`${range}\` (\`symbol\`: ...)`).not.toEqual([]);
        }
        if (names.length === 0) continue;
        if (!seen.has(file)) seen.set(file, read(file).split('\n'));
        const cited = seen.get(file)!.slice(from - 1, to).join('\n');
        for (const name of names) {
          expect(cited, `${where} does not contain \`${name}\`: the code moved`).toMatch(
            new RegExp(`\\b${name}\\b`),
          );
        }
      }
    }
    expect(storeRanges, 'the guide cites no store.ts ranges, or the scan lost them').toBeGreaterThan(20);
  });
});

/**
 * §"The keywords a file carries" — the second vocabulary this project invented,
 * and the same rule as §7: the guide is the only place a person is told how to
 * write one, so a stale definition costs more here than anywhere else.
 *
 * Three claims are checkable. The PACKAGE the reader is told to paste has to be
 * the package the tool ships, byte for byte. The snippet has to check clean as
 * printed. And the TRANSCRIPT has to be the output the command really produces
 * — which is not re-run here, but held against the L7 case that runs the
 * command over this same vocabulary and asserts those exact strings. A renderer
 * change reddens the campaign case; this one then reddens until the guide is
 * brought with it. (That L7 case calls `main` in process rather than spawning
 * it, as most of that file now does; the bridge case there is what keeps the
 * two the same run.)
 */
describe('the keyword vocabulary section', () => {
  const CAMPAIGN = read('test/campaign/cli.sysprose.test.ts');

  it('quotes the shipped package exactly as the module ships it', () => {
    expect(
      GUIDE,
      'the guide no longer quotes SYSPROSE_VERIFICATION_LIBRARY verbatim — paste the export, do not retype it',
    ).toContain(SYSPROSE_VERIFICATION_LIBRARY);
  });

  it('the shipped package checks clean as printed', async () => {
    const report = await checkText(SYSPROSE_VERIFICATION_LIBRARY, { library: 'full' });
    expect(
      report.summary,
      report.diagnostics.map((d) => `${d.severity} ${d.code} ${d.message}`).join('\n'),
    ).toMatchObject({ errors: 0, warnings: 0 });
  });

  it('shows the two flags the command reference documents', () => {
    expect(GUIDE).toContain('contracts vocabulary.sysml --keywords');
    expect(GUIDE).toContain('obligations --from-keywords');
    for (const flag of ['keywords', 'from-keywords']) {
      const owner = COMMANDS.find((c) => c.flags.some((f) => f.name === flag));
      expect(owner, `no subcommand declares --${flag}`).toBeDefined();
    }
  });

  it('prints the inventory lines the command really prints', () => {
    const lines = [
      'sysprose vocabulary: #exceptional on P::failsafe → SysproseVerification::ExceptionalOutcome',
      'third-party spelling: #Exception read as `SysproseVerification::exceptional` on P::abort — not SysML v2, not a Sysprose keyword',
      'names nothing: #precondtion on P::launch resolves to no metadata definition in scope',
      // The tool's own statement keywords, in a file that declares no Sysprose
      // package — which is how the guide tells people to write them.
      'sysprose vocabulary: #prose on P::Why — read from the spelling; declare or import SysproseStatements to bind it',
    ];
    for (const line of lines) {
      expect(GUIDE, `the guide no longer shows: ${line}`).toContain(line);
      expect(
        CAMPAIGN,
        `nothing asserts the command prints: ${line} — the transcript is unbacked`,
      ).toContain(line);
    }
  });
});

/**
 * §"`--why` names the axioms the solver's own answer stood on" — the same rule
 * as the vocabulary section above, applied to the one console transcript in
 * this guide that a solver produces.
 *
 * WHY IT NEEDS ITS OWN GUARD. The block was hand-typed once and the typing was
 * wrong by one byte: `this model's` with an ASCII apostrophe where the command
 * emits `this model’s`. Nothing caught it, because a transcript is prose to
 * every other check in this file. So the lines are held against the L7 case
 * that runs `verify --engine smt --why` over the same example and asserts those
 * exact strings — a renderer change reddens the campaign case, and this one
 * then reddens until the guide is brought with it.
 *
 * The sufficiency caveat is deliberately NOT in this list: the campaign case
 * asserts it through the exported `CORE_SUFFICIENCY_NOTE` rather than as a
 * literal, which is the stronger check of the two and the reason a literal
 * cross-check of that line would be a check on a copy.
 */
/**
 * §"The two safety lanes stay apart" — the `fault-tree` transcript over a
 * state machine, and the same rule again: it was a hand-pasted REFUSAL once,
 * and when the command stopped refusing nothing reddened, because a transcript
 * is prose to every other check in this file. So the lines are held against
 * the L7 case that runs `fault-tree --element FlightModes` and asserts those
 * exact strings — a renderer change reddens the campaign case, and this one
 * then reddens until the guide is brought with it.
 */
describe('the fault-tree machine transcript', () => {
  const CAMPAIGN = read('test/campaign/cli.sysprose.test.ts');

  it('is the output the command really produces', () => {
    const lines = [
      '`UAVSurveillanceSystem::FlightModes` is a state machine whose failure modes this command found none of: 0 failure-mode flag(s), 0 `#exceptional` state(s) — the behavioural lane has no fault variable to inject here',
      'nothing was enumerated and no absence is claimed',
    ];
    for (const line of lines) {
      expect(GUIDE, `the guide no longer shows: ${line}`).toContain(line);
      expect(
        CAMPAIGN,
        `nothing asserts the command prints: ${line} — the transcript is unbacked`,
      ).toContain(line);
    }
    // And the refusal it replaced is gone from the guide, not kept beside it.
    expect(GUIDE).not.toContain('contract-level fault trees do not cover behaviour');
  });
});

/**
 * The transcripts the closing commit found hand-pasted and unpinned, each held
 * to the run the way the sections above are: FIGURES against the analysis
 * function, WORDING against the L7 case that asserts it through the CLI.
 *
 * Four blocks. The `cover` transcript is the one a reader would quote about
 * the environment sentence, and it is the sentence this commit turned from a
 * constant into a function of the triggers consumed — so the whole detail line
 * is pinned against `behaviourReport` over the probe file, bytes included, and
 * a change to the sentence reddens here until the guide is re-pasted. The
 * `--max-configs 2` block is a run over the shipped example under a bound the
 * guide chose, so its figures are read off the same call. The `contracts`
 * transcript over `spec-inherit.sysml` is not a corpus file, so the model is
 * built inline exactly as the campaign case builds it. The `fault-tree` and
 * `evidence-attach` transcripts are solver- and file-writing runs, so they are
 * held against the campaign like the `--why` block below rather than re-run in
 * a unit test.
 */
describe('the transcripts the closing commit pinned', () => {
  const CAMPAIGN = read('test/campaign/cli.sysprose.test.ts');

  it('the cover transcript is the row `behaviourReport` composes, sentence for sentence', async () => {
    const file = 'test/fixtures/verification/models/cover-reachable.sysml';
    const loaded = await loadModelText(read(file), { fileName: file });
    const machine = loaded.model!.all().find((e) => loaded.model!.qualifiedName(e.id) === 'CoverProbe::Reachable::Modes');
    expect(machine, `${file} no longer declares CoverProbe::Reachable::Modes`).toBeDefined();
    const row = behaviourReport(loaded.model!, {
      machineId: machine!.id,
      pattern: 'pattern=cover, scope=globally, p=state failsafe',
    }).properties[0];
    expect(row.claim).toBe('covered');
    // The witness consumed `abort`, and the sentence names it — this probe
    // really does consume `abort`, which is why the guide's bytes did not move
    // when the constant became a function.
    expect(row.detail).toContain(environmentSentence(['abort']));
    expect(GUIDE, 'the cover transcript no longer quotes the detail line the row composes').toContain(`    ${row.detail}\n`);
    // The `--cover-required` line under the sealed twin, read out of the CLI
    // source as `cliLiteral` reads the requirements notes.
    const flagLine = /'( {2}--cover-required: every not-covered row above[^']*)'/.exec(
      read('src/semantics/mc/report-lines.ts'),
    );
    expect(flagLine, 'src/semantics/mc/report-lines.ts no longer prints the --cover-required line').not.toBeNull();
    expect(GUIDE).toContain(`${flagLine![1]}\n`);
    expect(CAMPAIGN).toContain('--cover-required: every not-covered row above is also an error below and spends the 1');
  }, 60_000);

  it('the `--max-configs 2` block shows the walk the bound produces on the shipped example', async () => {
    const loaded = await loadModelText(read('examples/uav-isr.sysml'), { fileName: 'examples/uav-isr.sysml' });
    const m = reachReport(loaded.model!, { maxConfigs: 2 }).machines[0];
    expect(m.suppressed, 'the bound no longer suppresses the lists').toBe(true);
    const block = /--max-configs 2\n…\n([\s\S]*?)\n```/.exec(GUIDE);
    expect(block, 'the guide no longer shows the --max-configs 2 transcript').not.toBeNull();
    // The guide elides the bounds record to `{maxConfigs 2, …}` on purpose —
    // the full record is printed three transcripts up — so the line is pinned
    // in its two un-elided halves: the head naming the bound the reader set,
    // and the whole sentence after the dash, which is the claim.
    // Split after the record's closing brace, not on the first dash: the store
    // clause inside the record carries a dash of its own.
    const close = m.qualification.indexOf('} — ');
    expect(close, `the qualification no longer carries a bounds record: ${m.qualification}`).toBeGreaterThan(0);
    expect(m.qualification.startsWith('partial under {maxConfigs 2,'), `the qualification no longer opens on the bound: ${m.qualification}`).toBe(true);
    expect(`${block![1]}\n`).toContain(`    partial under {maxConfigs 2, …} — ${m.qualification.slice(close + 4)}\n`);
  }, 60_000);

  it('the spec-inherit transcript is the report the inline model produces', async () => {
    // Not a corpus file: the model is the one the campaign case writes to a
    // temporary directory, built here from the same text.
    const text = `package SpecInherit {
    part def Vehicle {
        attribute mass : ISQ::MassValue;
        attribute topSpeed : ISQ::SpeedValue;
    }
    requirement def MassLimit {
        subject v : Vehicle;
        require constraint { v.mass <= 1500 [kg] }
    }
    requirement def StrictMassLimit :> MassLimit {
        require constraint { v.topSpeed <= 60 [m/s] }
    }
}
`;
    expect(CAMPAIGN, 'the campaign no longer builds the spec-inherit model from this text').toContain(text.trimEnd());
    const loaded = await loadModelText(text, { fileName: 'spec-inherit.sysml' });
    const child = contractsOf(loaded.model!).find((c) => c.qualifiedName === 'SpecInherit::StrictMassLimit');
    expect(child, 'the inline model no longer declares StrictMassLimit').toBeDefined();
    expect(child!.clausesInheritedFrom.map((d) => d.qualifiedName)).toEqual(['SpecInherit::MassLimit']);
    expect(child!.guarantees, 'the child no longer writes exactly one clause of its own').toHaveLength(1);
    expect(GUIDE).toContain(`  ${child!.qualifiedName}  [${child!.eClass}]\n`);
    const lines = [
      '2 guarantee(s): 1 declared, 1 inherited from SpecInherit::MassLimit',
      'require v.mass <= 1500 [kg]  [QF_LRA — linear real arithmetic] (inherited)',
      'variables declared v.topSpeed (parameter)',
    ];
    for (const line of lines) {
      expect(GUIDE, `the guide no longer shows: ${line}`).toContain(line);
      expect(CAMPAIGN, `nothing asserts the command prints: ${line} — the transcript is unbacked`).toContain(line);
    }
  }, 60_000);

  it('the fault-tree and evidence-attach transcripts quote lines the campaign asserts', () => {
    const lines = [
      'a basic event is "sub-contract not honoured"',
      '{BatterySupply}',
      'order bound 2, from the default',
      '2 record(s) attached to 2 element(s)',
    ];
    for (const line of lines) {
      expect(GUIDE, `the guide no longer shows: ${line}`).toContain(line);
      expect(CAMPAIGN, `nothing asserts the command prints: ${line} — the transcript is unbacked`).toContain(line);
    }
  });
});

describe('the `--why` transcript', () => {
  const CAMPAIGN = read('test/campaign/cli.sysprose.test.ts');

  it('the two census figures the campaign ledger quotes are the ones the L7 case pins', () => {
    // "4 core axioms of a 4-axiom footprint" on `uav-isr` and "24 footprint
    // axioms to 9 core axioms" on the power budget are figures a solver
    // produced, quoted in `docs/AGENT-AUTHORING-CAMPAIGN.md`. This file loads
    // no solver, so the figures are held to the case that does: the ledger's
    // sentence and the campaign's assertion must name the same numbers.
    const ledger = read('docs/AGENT-AUTHORING-CAMPAIGN.md');
    const uav = /\((\d+) core axioms of a (\d+)-axiom footprint/.exec(ledger);
    const budget = /(\d+) footprint axioms to (\d+) core axioms across\s+the six obligations/.exec(ledger);
    expect(uav, 'the ledger no longer quotes the uav-isr census').not.toBeNull();
    expect(budget, 'the ledger no longer quotes the power-budget census').not.toBeNull();
    expect(CAMPAIGN).toContain(`footprintAxioms: ${uav![2]},\n      coreAxioms: ${uav![1]},`);
    expect(CAMPAIGN).toContain(`expect(footprint, 'the footprint census moved').toBe(${budget![1]});`);
    expect(CAMPAIGN).toContain(`expect(core, 'the core census moved — the narrowing this lane is gated on').toBe(${budget![2]});`);
  });

  it('is the output the command really produces', () => {
    const lines = [
      'the core names 4 of this model’s 12 axiom(s)',
      'axiom UAVSurveillanceSystem::AirVehicle::cruisePower',
      'axiom UAVSurveillanceSystem::AirVehicle::endurance',
      'axiom UAVSurveillanceSystem::AirVehicle::usableEnergyFraction',
      'axiom UAVSurveillanceSystem::BatteryPack::capacity',
      'goal UAVSurveillanceSystem::EnduranceRequirement::«ConstraintUsage»',
      'side UAVSurveillanceSystem::AirVehicle::endurance',
      'not a fact the model states',
    ];
    for (const line of lines) {
      expect(GUIDE, `the guide no longer shows: ${line}`).toContain(line);
      expect(
        CAMPAIGN,
        `nothing asserts the command prints: ${line} — the transcript is unbacked`,
      ).toContain(line);
    }
  });
});
