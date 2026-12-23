/**
 * Where a requirement's sentence, its clause and its links can part, and what the reports say of it (TODO.md,
 * "Requirements in words"). Each model here is small enough that the right answer is read off it.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TAGGED_NOT_JUDGED_CODE, verifyModel } from '@api/verification';
import type { Model } from '@core/index';
import { loadModelText } from '@text/load';
import { main as sysproseMain } from '../../scripts/sysprose';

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
