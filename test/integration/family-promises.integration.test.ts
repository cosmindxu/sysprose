/**
 * What is promised of a part of a configuration, and what its values say of the limits of the family. A `satisfy` says that the
 * part it names meets the requirement, wherever it is written (SysML v2 7.21); every constraint asserted in a family is one of each
 * configuration. The masses are in the text: `lo` is 40, `hi` is 160, and the limits are 100 unless they are given.
 */
import { describe, expect, it } from 'vitest';
import { variabilityLines, variabilityReport } from '../../src/semantics/variability';
import { loadModelText } from '../../src/text/load';
import { compareFamilies } from '../support/compared/family-answers';
import { holdTo } from '../support/compared/held-to';

const COMP = 'part def Comp { attribute mass : Real; } requirement def Max { subject c : Comp; require constraint { c.mass <= 100.0 } }';
const ENG = 'variation part eng : Comp { variant part lo { attribute :>> mass = 40.0; } variant part hi { attribute :>> mass = 160.0; } }';
const fam = (body = '') => `${COMP} part def Fam { ${ENG} ${body} }`;
const picked = (hi = '', lo = '') => `part fhi : Fam { part :>> eng = eng::hi; ${hi} } part flo : Fam { part :>> eng = eng::lo; ${lo} }`;

const read = async (body: string) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'p.sysml' });
  const report = variabilityReport(model!);
  const status = (name: string) => report.owners.flatMap((o) => o.configurations).find((c) => c.name === `P::${name}`)?.status;
  return { report, status, hi: status('fhi'), lo: status('flo'), text: variabilityLines(report, 'p.sysml').join('\n') };
};

describe('a satisfy of a part of a configuration is asked of that configuration', { timeout: 60_000 }, () => {
  it.each([
    ['written beside it', `${fam()} ${picked()} satisfy requirement a : Max by fhi.eng; satisfy requirement b : Max by flo.eng;`],
    ['written in it', `${fam()} ${picked('satisfy requirement a : Max by eng;', 'satisfy requirement b : Max by eng;')}`],
    ['by the configuration itself', `${fam()} ${picked()} requirement r { subject s : Fam; require constraint { s.eng.mass <= 100.0 } } satisfy r by fhi; satisfy r by flo;`],
    ['by the family', `${fam('satisfy requirement a : Max by eng;')} ${picked()}`],
    ['by a value worked out from it', `${fam('attribute twice : Real = eng.mass * 2.0;')} ${picked()} requirement r { subject s : Fam; require constraint { s.twice <= 100.0 } } satisfy r by fhi; satisfy r by flo;`],
    ['in a requirement in the requirement', `${fam()} ${picked()} requirement r { subject c : Comp; requirement inner { require constraint { c.mass <= 100.0 } } } satisfy r by fhi.eng; satisfy r by flo.eng;`],
    ['in another part', `${fam()} ${picked()} part other { satisfy requirement a : Max by fhi.eng; satisfy requirement b : Max by flo.eng; }`],
  ])('%s', async (_name, body) => {
    const { hi, lo, report, text } = await read(body);
    expect([hi, lo, report.exitCode], text).toEqual(['violated', 'holds', 1]);
  });
  it('and of no other', async () => {
    const { hi, lo, report } = await read(`${fam()} ${picked()} satisfy requirement a : Max by flo.eng;`);
    expect([hi, lo, report.exitCode]).toEqual(['holds', 'holds', 0]);
  });
  it('with an assumption that is false there nothing is required', async () => {
    const r = `requirement r { subject c : Comp; assume constraint { c.mass <= 100.0 } require constraint { c.mass <= 50.0 } }`;
    const { hi, lo } = await read(`${fam()} ${picked()} ${r} satisfy r by fhi.eng; satisfy r by flo.eng;`);
    expect([hi, lo]).toEqual(['holds', 'holds']);
  });
  it('what the body of a satisfy says is not read, and is said', async () => {
    const { hi, text } = await read(`${fam()} ${picked()} requirement def Lim { subject c : Comp; attribute most : Real default 200.0; require constraint { c.mass <= most } } requirement a : Lim; satisfy a by fhi.eng { attribute :>> most = 100.0; }`);
    expect(hi).not.toBe('holds');
    expect(text).toContain('what the body of its `satisfy` says is not read');
  });
  it('but `satisfy requirement a : Lim { … }` declares a, and its body is that of a', async () => {
    const { hi, lo } = await read(`${fam()} ${picked()} requirement def Lim { subject c : Comp; attribute most : Real default 200.0; require constraint { c.mass <= most } } satisfy requirement a : Lim by fhi.eng { attribute :>> most = 100.0; }`);
    expect([hi, lo]).toEqual(['violated', 'holds']);
  });
  it('a requirement in it with a subject of its own that is given nothing is not decided, and is said', async () => {
    const { hi, text } = await read(`${fam()} ${picked()} requirement r { subject c : Comp; requirement inner { subject c : Comp; require constraint { c.mass <= 100.0 } } } satisfy r by fhi.eng;`);
    expect(hi).not.toBe('holds');
    expect(text).toContain('declares a subject of its own');
  });
  it('a requirement nobody is said to satisfy restricts nothing', async () => {
    const { hi, lo, report } = await read(`${fam()} ${picked()} requirement r { subject s : Fam; require constraint { s.eng.mass <= 1.0 } }`);
    expect([hi, lo, report.owners[0]!.displaced]).toEqual(['holds', 'holds', []]);
  });
  it('a selection required of a configuration is not decided, and is said', async () => {
    const { lo, text } = await read(`${fam()} ${picked()} requirement r { subject s : Fam; require constraint { s.eng == Fam::eng::hi } } satisfy r by flo;`);
    expect(lo).toBe('holds-over-read-constraints');
    expect(text).toContain('undecided here: requirement r');
  });
});

describe('the limits of a family are read with the values of each configuration', { timeout: 60_000 }, () => {
  it('two of them: one that is broken is an error though there is a second', async () => {
    const { hi, lo, report } = await read(`${fam('assert constraint most { eng.mass <= 100.0 } assert constraint least { eng.mass >= 1.0 }')} ${picked()}`);
    expect([hi, lo, report.exitCode]).toEqual(['violated', 'holds', 1]);
  });
  it.each([
    ['', 'attribute total : Real = eng.mass + base; assert constraint k { total <= 150.0 }'],
    [' through a second total', 'attribute sub : Real = eng.mass + base; attribute total : Real = sub * 1.0; assert constraint k { total <= 150.0 }'],
    [' of a package', 'assert constraint k { eng.mass + base <= cap }'],
  ])('a limit on a total worked out from a variation%s', async (_name, body) => {
    const { hi, lo, report, text } = await read(`attribute cap : Real = 150.0; ${fam(`attribute base : Real = 20.0; ${body}`)} ${picked()}`);
    expect([hi, lo, report.exitCode], text).toEqual(['violated', 'holds', 1]);
  });
  it('with a value of its own', async () => {
    const { hi } = await read(`${fam('attribute base : Real default 20.0; attribute total : Real = eng.mass + base; assert constraint k { total <= 170.0 }')} ${picked('attribute :>> base = 5.0;')}`);
    expect(hi).toBe('holds');
  });
  it('two families whose points have one name are each judged by their own', async () => {
    const two = `part def E; part def Car { variation part engine : E { variant part e4 : E; variant part e6 : E; } assert constraint c { engine == engine::e6 } }
      part def Truck { variation part engine : E { variant part d8 : E; variant part d12 : E; } assert constraint t { engine == engine::d12 } }`;
    const good = await read(`${two} part a : Car { part :>> engine = engine::e6; } part b : Truck { part :>> engine = engine::d12; }`);
    expect([good.status('a'), good.status('b'), good.report.exitCode]).toEqual(['holds', 'holds', 0]);
    const bad = await read(`${two} part a : Car { part :>> engine = engine::e4; } part b : Truck { part :>> engine = engine::d12; }`);
    expect([bad.status('a'), bad.status('b')]).toEqual(['violated', 'holds']);
  });
});

it('a configuration that HOLDS breaks nothing said of it, and one VIOLATED breaks something', async () => {
  const { tally } = await holdTo('families', 60, compareFamilies, { comparisons: 110, definite: 105 });
  for (const said of ['holds', 'violated']) expect(tally[said] ?? 0, said).toBeGreaterThan(20);
}, 180_000);
