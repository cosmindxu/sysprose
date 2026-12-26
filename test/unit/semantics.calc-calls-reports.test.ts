/** What the reports say of a relation that calls a calculation: the words of the file first, and the formula they are read as. */
import { describe, expect, it } from 'vitest';
import { analysisReport, constraintReport } from '../../src/api/analytics';
import { attachEvidence, evidenceOf, scopedStaleness } from '../../src/api/evidence';
import { propertyCheck, propertyDraft } from '../../src/api/property';
import { ModelApi } from '../../src/api/sdk';
import { consistencyReport, contractReport, obligationsReport, verifyModel } from '../../src/api/verification';
import { validate } from '../../src/validation';
import { modelOf, named } from '../support/calc-calls';

const AREA = 'calc def Area { in w : LengthValue; in h : LengthValue; return a : AreaValue = w * h; }';
const WRITTEN = 'Area(2 [m], 3 [m]) > 7 [m**2]';
const FORMULA = '((2 [m]) * (3 [m])) > 7 [m**2]';
const steps = 'calc def F { in x : Real; attribute t : Real = x; return : Real = t; }';

describe('a report on a call', () => {
  it('quotes what was written, then the formula', async () => {
    const m = await modelOf(`${AREA} part h { constraint k { ${WRITTEN} } }`);
    const [row] = new ModelApi(m).checkConstraints();
    expect(row).toMatchObject({ result: 'violated', expression: FORMULA, written: WRITTEN });
    expect(row!.message).toContain(`Constraint violated: ${WRITTEN}, read as ${FORMULA}`);
    expect(constraintReport(m).constraints[0]).toMatchObject({ expression: FORMULA, written: WRITTEN });
    expect(analysisReport(m).violations[0]).toMatchObject({ expression: FORMULA, written: WRITTEN });
    const [found] = validate(m).filter((d) => d.ruleId === 'constraint-violation');
    expect(found!.message).toContain(`${WRITTEN}, read as ${FORMULA}`);
    expect(found!.elementId).toBe(named(m, 'k').id);
  });

  it('says nothing twice, and nothing of a relation with no call', async () => {
    const m = await modelOf(`${AREA} part h { constraint j { 1.0 > 2.0 } constraint k { ${WRITTEN} } }`);
    const [j, k] = new ModelApi(m).checkConstraints();
    expect(j).not.toHaveProperty('written');
    expect(k!.message.split('read as')).toHaveLength(2);
  });

  it('gives no relation the words of another that is read as the same formula', async () => {
    const m = await modelOf('calc def Dbl { in v : Real; return : Real = v * 2.0; } requirement r { attribute x : Real = 2.0; require constraint j { (x * 2.0) > 5.0 } require constraint k { Dbl(x) > 5.0 } }');
    const [j, k] = new ModelApi(m).checkConstraints();
    expect(j).not.toHaveProperty('written');
    expect(j!.message).not.toContain('Dbl');
    expect(k!.written).toBe('Dbl(x) > 5.0');
    const run = await verifyModel(m, { engine: 'literal' });
    expect(run.results.map((x) => x.written)).toEqual([undefined, 'Dbl(x) > 5.0']);
    expect(run.records.map((x) => x.obligation.written)).toEqual([undefined, 'Dbl(x) > 5.0']);
  });

  it('gives the proof lane, its records and the digests the formula, and a person the words', async () => {
    const goal = (h: string): Promise<Awaited<ReturnType<typeof modelOf>>> => modelOf(`${AREA.replace('w * h', h)} requirement r { attribute a : LengthValue = 2 [m]; require constraint { Area(a, 3 [m]) < 7 [m**2] } }`);
    const m = await goal('w * h');
    const formula = '(a * (3 [m])) < 7 [m**2]';
    const words = 'Area(a, 3 [m]) < 7 [m**2]';
    const run = await verifyModel(m, { engine: 'smt' });
    expect(run.results[0]).toMatchObject({ claim: 'proved', expression: formula, written: words });
    expect(run.records[0]!.obligation).toMatchObject({ expression: formula, written: words });
    expect(contractReport(m).contracts[0]!.guarantees[0]).toMatchObject({ expression: formula, written: words });
    expect(obligationsReport(m).obligations.find((o) => o.role === 'obligation')).toMatchObject({ expression: formula, written: words });
    // A calculation that says another thing makes what was proved of this one stale.
    expect(scopedStaleness(run.records[0]!, await goal('w * h')).stale).toBe(false);
    expect(scopedStaleness(run.records[0]!, await goal('w * h * 2.0')).stale).toBe(true);
    attachEvidence(m, run.records);
    expect(evidenceOf(m, named(m, 'r').id)[0]!.obligation.written).toBe(words);
  });

  it('writes the value of a feature as the file does, beside its equation', async () => {
    const m = await modelOf(`${AREA} part def H { attribute s : AreaValue = Area(2 [m], 3 [m]); } requirement r { subject h : H; require constraint { h.s > 5 [m**2] } }`);
    const axiom = obligationsReport(m).obligations.find((o) => o.role === 'axiom' && o.element.id === named(m, 's').id);
    expect(axiom).toMatchObject({ expression: 's == (2 [m]) * (3 [m])', written: 's == Area(2 [m], 3 [m])' });
    expect(propertyDraft(m, named(m, 'r').id).dictionary.find((d) => d.name === 'h.s')).toMatchObject({ value: 'Area(2 [m], 3 [m])', numeric: true });
  });

  it('names both in a set of requirements that cannot hold together', async () => {
    const m = await modelOf(`${AREA} requirement r { attribute a : LengthValue; require constraint { Area(a, 3 [m]) > 7 [m**2] } require constraint { Area(a, 3 [m]) < 6 [m**2] } }`);
    const core = (await consistencyReport(m)).groups.flatMap((g) => g.core);
    expect(core.map((c) => c.written)).toContain('Area(a, 3 [m]) > 7 [m**2]');
  });
});

describe('a call that is not read', () => {
  it.each([
    ['with no unit', steps, 'F(5.0) > 1.0', '`F` is not read: it has steps of its own'],
    ['with a unit', AREA, 'Area(2 [m]) > 5 [m**2]', '`Area` is not read: `h` has no value'],
    ['with an untyped number', `${AREA} attribute v = 4;`, 'Area(v, 3 [m]) > 5 [m**2]', '`Area` is not read: `w` is a LengthValue and `v` is a plain number'],
  ])('%s says why in the check, the solver, the proof and the findings', async (_, def, relation, why) => {
    const m = await modelOf(`${def} requirement r { require constraint k { ${relation} } }`);
    const [row] = new ModelApi(m).checkConstraints();
    expect(row).toMatchObject({ result: 'unknown', message: `Could not evaluate: ${why}`, expression: relation });
    expect(analysisReport(m).unknowns[0]!.reason).toBe(why);
    expect((await verifyModel(m, { engine: 'smt' })).results[0]!.detail).toContain(why);
    expect((await verifyModel(m, { engine: 'literal' })).results[0]!.detail).toContain(why);
    expect(validate(m).find((d) => d.ruleId === 'constraint-violation')!.message).toContain(why);
  });
});

describe('what reads the text itself', () => {
  it('a value of another dimension is found through a call', async () => {
    const m = await modelOf(`${AREA} part h { attribute x : MassValue = Area(2 [m], 3 [m]); }`);
    expect(validate(m).filter((d) => d.ruleId === 'derived-dimension-mismatch').map((d) => d.elementId)).toEqual([named(m, 'x').id]);
  });

  it('a guard that gives a number is found through a call, in the words of the file', async () => {
    const m = await modelOf('calc def Dbl { in v : Real; return : Real = v * 2.0; } part h { attribute x : Real = 1.0; state s { state a; state b; transition first a accept go if Dbl(x) then b; transition first a accept on if Dbl(x) > 1.0 then b; } }');
    const found = validate(m).filter((d) => d.ruleId === 'guard-not-boolean');
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain('The guard `Dbl(x)`');
  });

  it('a clause that calls a calculation is checked, and one that calls it wrongly is refused with the reason', async () => {
    const m = await modelOf(`${AREA} part def H { attribute w : LengthValue = 2 [m]; } requirement r { subject h : H; }`);
    const ask = (clause: string): ReturnType<typeof propertyCheck> => propertyCheck(m, named(m, 'r').id, clause);
    expect(await ask('Area(h.w, 3 [m]) > 5 [m**2]')).toMatchObject({ outcome: 'accepted', reads: [{ qualifiedName: 'P::H::w' }] });
    expect(await ask('Area(h.w) > 5 [m**2]')).toMatchObject({ outcome: 'refused', refusedAt: 1, detail: 'refused at gate 1: `Area` is not read: `h` has no value' });
  });
});
