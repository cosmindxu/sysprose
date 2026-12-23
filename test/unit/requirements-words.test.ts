/**
 * Where a requirement's sentence, its clause and its links can part, and what the reports say of it (TODO.md,
 * "Requirements in words"). Each model here is small enough that the right answer is read off it.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attachEvidence, evidenceStatus, verdictFor } from '@api/evidence';
import { TAGGED_NOT_JUDGED_CODE, TAUTOLOGY_CODE, verifyModel } from '@api/verification';
import type { Model } from '@core/index';
import { requirementForms } from '@semantics/contracts';
import { loadZ3 } from '@semantics/smt/z3-bridge';
import { loadModelText } from '@text/load';
import { main as sysproseMain, modelText } from '../../scripts/sysprose';
import { CHECKS, type CheckContext } from '../../src/ui/checks';

const load = async (text: string): Promise<Model> => (await loadModelText(text, { library: 'none' })).model!;

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sysprose-words-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Run the command line over `text`, in this process. */
async function cli(command: string, text: string, ...flags: string[]): Promise<{ code: number; out: string }> {
  const file = join(dir, 'm.sysml');
  writeFileSync(file, text);
  let out = '';
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((s) => ((out += String(s)), true));
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  try {
    return { code: await sysproseMain([command, file, '--no-library', ...flags]), out };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

const PART = 'part def D { attribute m : ScalarValues::Real = 28.0; } part d : D;';
const HEAVY = 'requirement def Heavy { doc /* at least 20 */ subject d : D; require constraint { d.m >= 20.0 } }';

describe('a statement tagged `#prose` or `#prompt` is named by `verify`, not dropped', () => {
  const TAGGED = `package P { ${PART} ${HEAVY}
    #prose requirement def Light { doc /* no more than 25 */ subject d : D; require constraint { d.m <= 25.0 } }
    #prompt requirement def Linked { doc /* weigh it with the battery in */ subject d : D; }
    #prompt requirement def Hint { doc /* see the wiring note */ }
    #prose constraint note { 1.0 <= 2.0 }
    #prose package Notes { requirement def Old { subject d : D; require constraint { d.m <= 5.0 } } }
    #prompt part guidance { doc /* nothing formal here */ }
    satisfy Light by d; satisfy Linked by d;
    verification def V { objective { verify Heavy; verify Light; } } }`;

  it('lists each one with its clauses and its satisfy links, and leaves a tagged part without a clause out', async () => {
    const r = await verifyModel(await load(TAGGED), { engine: 'literal' });
    expect(r.leftOut?.map((t) => [t.kind, t.statement.qualifiedName, t.clauses.length, t.satisfiedBy.map((s) => s.qualifiedName)])).toEqual([
      ['prose', 'P::Light', 1, ['P::d']],
      ['prompt', 'P::Linked', 0, ['P::d']],
      ['prompt', 'P::Hint', 0, []],
      ['prose', 'P::note', 1, []],
      ['prose', 'P::Notes', 1, []],
    ]);
  });

  it('warns of one with a clause or a satisfy link, and not of one that is text alone', async () => {
    const r = await verifyModel(await load(TAGGED), { engine: 'literal' });
    const warned = r.diagnostics.filter((d) => d.code === TAGGED_NOT_JUDGED_CODE);
    expect(warned.map((d) => d.elementName)).toEqual(['P::Light', 'P::Linked', 'P::note', 'P::Notes']);
    expect(new Set(warned.map((d) => d.severity))).toEqual(new Set(['warning']));
  });

  it('under one case, names the tagged statements that case verifies', async () => {
    const m = await load(TAGGED);
    const caseId = m.all().find((e) => e.declaredName === 'V')!.id;
    const r = await verifyModel(m, { engine: 'literal', caseId });
    expect(r.leftOut?.map((t) => t.statement.qualifiedName)).toEqual(['P::Light']);
  });

  it('says so on the command line, and moves no exit code', async () => {
    const r = await cli(
      'verify',
      `package P { ${PART} ${HEAVY} #prose requirement def Light { subject d : D; require constraint { d.m <= 25.0 } } }`,
      '--engine',
      'literal',
    );
    expect(r.code).toBe(0);
    expect(r.out).toContain('left out: 1 statement(s) tagged `#prose` or `#prompt`, of which nothing was judged');
    expect(r.out).toContain('#prose P::Light — 1 clause(s), 0 satisfy link(s)');
    expect(r.out).toContain(TAGGED_NOT_JUDGED_CODE);
  });

  it('says nothing over a model with no tag, a `doc` included', async () => {
    const r = await verifyModel(await load(`package P { doc /* a note */ ${PART} ${HEAVY} }`), { engine: 'literal' });
    expect(r.leftOut).toBeUndefined();
    expect(r.diagnostics).toEqual([]);
  });
});

describe('a clause true of every model is proved, and is not a discharge', () => {
  const SAME = 'requirement def Same { subject d : D; require constraint { d.m <= d.m } }';

  beforeAll(async () => {
    if ((await loadZ3()).absent) throw new Error('z3 is not installed');
  });

  it('counts it apart, exits 2, and warns of it', async () => {
    const r = await verifyModel(await load(`package P { ${PART} ${HEAVY} ${SAME} }`), { engine: 'smt' });
    expect([r.discharged, r.tautologies, r.inconclusive, r.violated, r.exitCode]).toEqual([1, 1, 0, 0, 2]);
    expect(r.results.map((v) => [v.requirement?.qualifiedName, v.claim, v.tautology])).toEqual([
      ['P::Heavy', 'proved', false],
      ['P::Same', 'proved', true],
    ]);
    expect(r.diagnostics.map((d) => [d.code, d.severity, d.message.split(':')[2]])).toEqual([[TAUTOLOGY_CODE, 'warning', 'Same']]);
  }, 60_000);

  it('is not forgiven by `--allow-inconclusive`, and a refutation beside it is still exit 1', async () => {
    const forgiving = await verifyModel(await load(`package P { ${PART} ${SAME} }`), { engine: 'smt', allowInconclusive: true });
    expect([forgiving.discharged, forgiving.forgiven, forgiving.exitCode]).toEqual([0, 0, 2]);
    const refuted = await verifyModel(
      await load(`package P { ${PART} ${SAME} requirement def Light { subject d : D; require constraint { d.m <= 25.0 } } }`),
      { engine: 'smt' },
    );
    expect([refuted.tautologies, refuted.violated, refuted.exitCode]).toEqual([1, 1, 1]);
  }, 60_000);

  it('a verification case that stands on one alone has not passed', async () => {
    const r = await verifyModel(
      await load(`package P { ${PART} ${SAME} ${HEAVY} verification def V { objective { verify Same; } } verification def W { objective { verify Heavy; } } }`),
      { engine: 'smt' },
    );
    expect(r.cases.cases.map((c) => [c.case.qualifiedName, c.verdict, c.facet])).toEqual([
      ['P::V', 'inconclusive', 'inconclusive'],
      ['P::W', 'pass', 'pass'],
    ]);
  }, 60_000);

  it('leaves a run with none of them as it was', async () => {
    const r = await verifyModel(await load(`package P { ${PART} ${HEAVY} }`), { engine: 'smt' });
    expect([r.discharged, r.tautologies, r.exitCode, r.diagnostics.length]).toEqual([1, 0, 0, 0]);
  }, 60_000);
});

describe('`requirements` counts links, and says that it decided nothing', () => {
  // Light is linked and false at the model's value; Pretty is linked and has no clause.
  const LINKED = `package P { ${PART}
    requirement def Light { doc /* no more than 25 */ subject d : D; require constraint { d.m <= 25.0 } }
    requirement def Pretty { doc /* it looks good */ subject d : D; }
    requirement def Tight :> Light { doc /* no more than 15 */ }
    requirement def Blank;
    #prose requirement def Note { doc /* not counted */ }
    satisfy Light by d; satisfy Pretty by d; }`;

  it('counts text alone, clauses (inherited included) and neither, over the requirements coverage counts', async () => {
    expect(requirementForms(await load(LINKED))).toEqual({ withClause: 2, textOnly: 1, empty: 1 });
  });

  it('never calls a requirement satisfied for having a link', async () => {
    const r = await cli('requirements', LINKED);
    expect(r.code).toBe(0);
    expect(r.out).toContain('2 of 4 requirement(s) have a satisfy link (50%)');
    expect(r.out).toContain('1 text only, 2 with a clause, 1 with neither; none decided here');
    expect(r.out).toContain('Light — satisfy link from d');
    expect(r.out).toContain('Tight — no satisfy link');
    expect(r.out).not.toMatch(/satisfied/);
  });

  it('publishes the same figures, with `decided` null', async () => {
    const r = await cli('requirements', LINKED, '--json');
    expect(JSON.parse(r.out).requirements).toMatchObject({ total: 4, satisfied: 2, withClause: 2, textOnly: 1, empty: 1, decided: null });
  });

  it('the Requirement coverage check in the app says the same', async () => {
    const spec = CHECKS.find((c) => c.id === 'requirements')!;
    const r = await spec.run!({ model: await load(LINKED) } as CheckContext);
    expect(r.summary).toContain('2 of 4 requirements have a satisfy link (50%); 1 text only, 2 with a clause, 1 with neither; none decided here');
  });
});

describe('an attached record is reported as recorded, not as run again', () => {
  const LIGHT = `package P { ${PART} requirement def Light { doc /* no more than 25 */ subject d : D; require constraint { d.m <= 25.0 } } }`;

  it('says so on a record edited from `refuted` to `proved`, which nothing here detects', async () => {
    const m = await load(LIGHT);
    const { records } = await verifyModel(m, { engine: 'literal' });
    expect(records.map((r) => r.claim)).toEqual(['refuted']);
    attachEvidence(m, records.map((r) => ({ ...r, claim: 'proved' as const, verdict: verdictFor('proved') })));
    const [row] = evidenceStatus(m).rows;
    expect([row.status, row.claim]).toEqual(['current', 'proved']);
    expect(row.detail).toMatch(/^current — recorded, not re-run; /);
  });

  it('says so at the head of `evidence-status`', async () => {
    const m = await load(LIGHT);
    attachEvidence(m, (await verifyModel(m, { engine: 'literal' })).records);
    const r = await cli('evidence-status', modelText(m));
    expect(r.code).toBe(0);
    expect(r.out).toContain('1 current');
    expect(r.out).toContain('recorded, not re-run: a record is shown with the claim it was made under, as written in the file');
  });
});
