/**
 * What a row and a record are about. A file that gives one feature two values answers nothing of it; a record is of the parts its
 * requirement was asked of; a requirement taken in for another subject is not judged for that one. Worked out by hand: a Boat has
 * 12 V, `slow : Boat` 10 V, and at least 9 V are asked; the tank of p holds 5, any other one 10, and at least 9 are asked.
 */
import Ajv from 'ajv';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scopedStaleness, type EvidenceRecord } from '../../src/api/evidence';
import { verifyModel, type VerifyReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

const load = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`);
  expect(report.ok, body).toBe(true);
  return model!;
};
const ENGINES = ['literal', 'smt'] as const;
const run = async (body: string, engine: (typeof ENGINES)[number]): Promise<VerifyReport> => verifyModel(await load(body), { engine });
const nameOf = (q: string): string => q.replace(/^P::/, '').replace(/::«ConstraintUsage»/, '').replace(' in P::', ' in ');
const claims = (r: VerifyReport): Record<string, string> => Object.fromEntries(r.results.map((x) => [nameOf(x.clause.qualifiedName), `${x.claim}${x.code === null ? '' : ` ${x.code.replace('verification/', '')}`}`]));

describe('a value given with `=` and given again', () => {
  const boat = (own: string, again: string): string => `part def Boat { attribute g : Real = 4.0; attribute v : Real = ${own}; } part slow : Boat { attribute :>> v = ${again}; }`;
  const ASK = 'requirement lit { subject b : Boat; require constraint { b.v >= 9.0 } }';
  const VOID = 'inconclusive inconsistent-axioms';

  it.each([
    ['in a constraint of the type', boat('12.0', '10.0').replace('} part slow', 'constraint lit { v >= 9.0 } } part slow')],
    ['in a requirement', `${boat('12.0', '10.0')} ${ASK}`],
  ])('%s: both engines say that the model contradicts itself', async (_name, body) => {
    for (const engine of ENGINES) {
      const r = await run(body, engine);
      const about = Object.entries(claims(r)).filter(([n]) => /lit$/.test(n)).map(([, c]) => c);
      expect(about, engine).toEqual([VOID]);
      expect(r.exitCode, engine).toBe(2);
    }
  });

  it('in a requirement that a part satisfies: it is asked of that part, and neither of its two values is read', async () => {
    for (const engine of ENGINES) {
      const r = await run(`${boat('12.0', '10.0')} ${ASK} satisfy lit by slow;`, engine);
      expect(Object.entries(claims(r)).filter(([n]) => /\blit\b/.test(n)), engine).toEqual([['lit in slow', 'inconclusive not-evaluable']]);
      expect(r.results.find((x) => / in P::slow$/.test(x.clause.qualifiedName))!.detail, engine).toContain('the model states both values and neither is read');
      expect(r.exitCode, engine).toBe(2);
    }
  });

  it('says which two values, and what to write', async () => {
    const [row] = (await run(`${boat('12.0', '10.0')} ${ASK}`, 'literal')).results;
    expect(row!.detail).toContain('default');
    expect(row!.detail).toContain('Boat::v');
  });

  it('where the first is worked out, and may be the same, nothing is said to contradict, and nothing to hold', async () => {
    for (const again of ['10.0', '12.0']) {
      const r = await run(`${boat('3.0 * g', again)} ${ASK}`, 'literal');
      expect(claims(r).lit, again).toMatch(/^inconclusive /);
      expect(r.exitCode).toBe(2);
    }
  });

  it('what reads neither of the two is judged at its values', async () => {
    const r = await run(`${boat('12.0', '10.0')} part def Other { attribute w : Real = 3.0; constraint k { w >= 2.0 } }`, 'literal');
    expect(claims(r)['Other::k']).toBe('holds-at-values');
  });

  it('a default given another value is no contradiction', async () => {
    const r = await run(`part def Boat { attribute v : Real default 12.0; } part slow : Boat { attribute :>> v = 10.0; } ${ASK}`, 'literal');
    expect(claims(r).lit).toBe('holds-at-default');
  });
});

describe('a record is of the parts its requirement was asked of', () => {
  const BOAT = 'part def Boat { attribute v : Real default 12.0; } part slow : Boat { attribute :>> v = 10.0; } requirement lit { subject b : Boat; require constraint { b.v >= 9.0 } }';
  const FAST = `${BOAT} part fast : Boat;`;
  /** The record of `clause` made over the first model, against the second. */
  const later = async (before: string, after: string, clause = 'lit') => {
    const record = (await run(before, 'smt')).records.find((r) => nameOf(r.obligation.clause) === clause)!;
    return { record, now: scopedStaleness(record, await load(after)) };
  };

  it('the `satisfy` it was asked by is gone: stale, and says who was asked', async () => {
    const { record, now } = await later(`${FAST} satisfy lit by fast;`, FAST);
    expect(record.claim).toBe('proved');
    expect(now.stale).toBe(true);
    expect(now.askedByMoved).toBe(true);
    expect(now.sentence).toContain('others now: none, where the record was made with `P::fast`');
  });

  it('one written in the part, with no `by`, is one too', async () => {
    const { now } = await later(`${BOAT} part fast : Boat { satisfy lit; }`, FAST);
    expect(now.stale).toBe(true);
  });

  it('another part is asked: stale', async () => {
    expect((await later(FAST, `${FAST} satisfy lit by fast;`)).now.stale).toBe(true);
    expect((await later(`${FAST} satisfy lit by fast;`, `${FAST} satisfy lit by slow;`)).now.stale).toBe(true);
  });

  it('nobody else is: current, also where a part is added or another requirement is satisfied', async () => {
    const asked = `${FAST} satisfy lit by fast;`;
    expect((await later(asked, asked)).now.stale).toBe(false);
    expect((await later(asked, `${asked} requirement other { subject b : Boat; } satisfy other by slow; part def Lamp;`)).now.stale).toBe(false);
  });

  it('the row in one part does not hang on the `satisfy` of another', async () => {
    const { now } = await later(`${FAST} satisfy lit by slow;`, `${FAST} satisfy lit by slow; satisfy lit by fast;`, 'lit in slow');
    expect(now.stale).toBe(false);
  });

  it('a record that does not say who was asked is compared as before, and the published schema has the field', async () => {
    const { record } = await later(`${FAST} satisfy lit by fast;`, FAST);
    const { askedBy, ...scope } = record.proofScope!;
    expect(askedBy).toEqual(['P::fast']);
    const old: EvidenceRecord = { ...record, proofScope: scope };
    expect(scopedStaleness(old, await load(FAST)).stale).toBe(false);
    const validate = new Ajv({ strict: false, validateFormats: false }).compile(JSON.parse(readFileSync('docs/schemas/evidence-record.schema.json', 'utf8')) as object);
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(old)).toBe(true);
  });
});

describe('a requirement taken in for another subject', () => {
  const TANK = 'part def Tank { attribute l : Real default 10.0; } part def Boat { attribute v : Real = 12.0; part tank : Tank; } part p : Boat { part :>> tank { attribute :>> l = 5.0; } } requirement def G { subject t : Tank; require constraint { t.l >= 9.0 } } requirement g : G;';
  const NOT_FOR = 'it takes in `g` for `p.tank`, and this tool judges `g` where it is written alone, not for `p.tank`';

  it('is not said to be judged, where nothing else is in the requirement', async () => {
    for (const engine of ENGINES) {
      const r = await run(`${TANK} requirement r { subject b : Boat; require g { subject t = p.tank; } }`, engine);
      const row = r.results.find((x) => nameOf(x.clause.qualifiedName) === 'r')!;
      expect(row.claim).toBe('inconclusive');
      expect(row.detail).toContain(NOT_FOR);
    }
  });

  it('beside a clause that holds: that part of the requirement is undecided, and so is the run', async () => {
    for (const engine of ENGINES) {
      const r = await run(`${TANK} requirement r { subject b : Boat; require constraint { b.v >= 9.0 } require g { subject t = p.tank; } }`, engine);
      expect(claims(r)['r::g'], engine).toBe('inconclusive not-evaluable');
      expect(r.results.find((x) => nameOf(x.clause.qualifiedName) === 'r::g')!.detail).toContain(NOT_FOR);
      expect(r.exitCode, engine).toBe(2);
    }
  });

  it('taken in as an assumption: what is required is not called broken, since the assumption may fail', async () => {
    // p's tank holds 5, so `g` is false of it and the 90 V are not asked.
    for (const engine of ENGINES) {
      const r = await run(`${TANK} requirement r { subject b : Boat; assume g { subject t = p.tank; } require constraint { b.v >= 90.0 } }`, engine);
      expect(claims(r).r, engine).toMatch(/^inconclusive/);
    }
  });

  it('for the subject of the requirement itself it adds no row', async () => {
    const r = await run(`${TANK} requirement k { subject b : Boat; require constraint { b.v >= 9.0 } } requirement r { subject b : Boat; require constraint { b.v >= 8.0 } require k { subject x = b; } }`, 'smt');
    expect(claims(r)['r::k']).toBeUndefined();
    expect(claims(r).r).toBe('proved');
  });
});
