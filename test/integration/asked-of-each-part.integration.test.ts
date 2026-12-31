/**
 * What is asked of each part of a type is asked with what that part has, under each assumption that it is asked under there; and that an
 * assumption can be worked out is no fact of the design. Each right word is worked out by hand; what is left out of a list is undecided.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { fmiVariablesOf } from '../../src/interop/fmi/model-description';
import { propagateValues } from '../../src/semantics/connectors';
import { evaluateFeatureValue } from '../../src/semantics/evaluate-model';
import { evaluateModel } from '../../src/semantics/execute';
import { evaluateMoEs, solve } from '../../src/semantics/solver';
import type { Model } from '../../src/core';
import { loadModelText } from '../../src/text/load';

async function modelOf(body: string): Promise<Model> {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; private import ISQ::*; private import SI::*; private import USCustomaryUnits::*; ${body} }`, { fileName: 'm.sysml' });
  return model!;
}
/** Every definite word of `verify` of the clauses of `name`, by both engines. */
async function words(body: string, name: string): Promise<string[]> {
  const model = await modelOf(body);
  const out: string[] = [];
  for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model, { engine })).results) {
    const row = r.clause.qualifiedName.replace(/::«\w+»/g, '').replaceAll('P::', '');
    if ((row === name || row.startsWith(`${name} in `)) && r.claim !== 'inconclusive') out.push(`${engine}: ${r.claim} ${row}`);
  }
  return out;
}

describe('a relation this tool does not put into numbers', () => {
  // An offset scale: 68 °F is 293.15 K. Only h has a temperature.
  const H = `part def H { attribute tt : TemperatureValue; } part h : H { attribute :>> tt = 298.15 [K]; } part w { part k : H; } requirement def Warm { subject s : H; require constraint { s.tt > 68 ['°F'] } }`;
  it('is not known in a part without the value for another part having it', async () => {
    expect(await words(`${H} requirement def Hot :> Warm { require constraint { s.tt >= 300 [K] } }`, 'Warm')).toEqual(['literal: holds-at-values Warm in h']);
  }, 60_000);
  it('nor is its assumption', async () => {
    const asks = `requirement def A { subject s : H; assume constraint { s.tt < 68 ['°F'] } require constraint { s.tt <= 400 [K] } } requirement a : A; satisfy a by h; requirement u : A { subject :>> s = w.k; }`;
    expect((await words(`${H} ${asks}`, 'A')).filter((x) => / in u$/.test(x))).toEqual([]);
  }, 60_000);
});

describe('an assumption that divides by 0', () => {
  const H = (d: string): string => `part def H { attribute d : Real; attribute b : Boolean default = true; attribute i : Integer default = 12; } part k : H { attribute :>> d = ${d}; }`;
  const r = (assumed: string): string => `requirement r { subject s : H; assume constraint { ${assumed} } require constraint { s.i < 0 } } satisfy r by k;`;
  it.each([
    ['is not known to be met by none', H('0.0'), r('((12.0 / s.d) >= 2.5) implies (s.b == true)'), []],
    ['is met by none where it is false', H('6.0'), r('(12.0 / s.d) >= 2.5'), ['smt: vacuous r in k', 'literal: vacuous r in k']],
    ['is asked under where it is true', H('4.0'), r('(12.0 / s.d) >= 2.5'), ['smt: refuted r in k', 'literal: refuted r in k']],
  ])('%s', async (_name, h, requirement, right) => {
    expect((await words(`${h} ${requirement}`, 'r')).filter((x) => / in k$/.test(x))).toEqual(right);
  }, 60_000);
});

describe('a requirement in another one, asked of a part that says nothing itself', () => {
  const H = (m: string): string => `part def H { attribute x : Real default = -3.0; attribute m : Real default = ${m}; } part g : H;`;
  const r = 'requirement r { subject s : H; assume constraint { s.m > 5.0 } require constraint { s.m < 2000.0 } requirement sub { require constraint { s.x * 2.5 < 0.0 } } } requirement q :> r;';
  it.each([
    ['stands under the assumption of that one, which is false there', '2.0', ['smt: vacuous r::sub in g', 'literal: vacuous r::sub in g']],
    ['and is asked where that is true', '9.0', ['smt: proved r::sub in g']],
  ])('%s', async (_name, m, right) => {
    expect((await words(`${H(m)} ${r}`, 'r::sub')).filter((x) => / in g$/.test(x) && !/ in r in /.test(x))).toEqual(right);
  }, 60_000);
});

describe('an end of what a special has again, where a part of it has another name', () => {
  // The lamp of g is q1, and what is connected there has the 7.
  const boat = (again: string, end: string): string => `port def Socket { attribute v : Real; } part def Battery { port out1 : Socket { attribute :>> v = 9; } } part def Lamp { port in1 : Socket { attribute :>> v default = 34; } }
    flow def Carry { end supply : Socket; end load : Socket; } connection def Join { end supply : Socket; end load : Socket; }
    part def Boat { part battery : Battery; part lamp : Lamp; ${again.replace(':>> ', '')} } part def Fast :> Boat { ${again} } part g : Fast { part q1 :>> lamp { port :>> in1 { attribute :>> v = 7; } } } attribute a : Real = g.w.${end}.v;`;
  it.each([
    ['the target of a flow', boat('flow :>> w : Carry from battery.out1 to lamp.in1;', 'load')],
    ['the source of a flow', boat('flow :>> w : Carry from lamp.in1 to battery.out1;', 'supply')],
    ['an end of a connection', boat('connection :>> w : Join connect battery.out1 to lamp.in1;', 'load')],
  ])('has no number that is another one: %s', async (_name, body) => {
    const model = await modelOf(body);
    const a = model.resolveQualifiedName('P::a')!;
    const own = evaluateFeatureValue(model, a.id);
    const measured = model.clone();
    measured.setAttrs(a.id, { isMoe: true });
    const start = fmiVariablesOf(model, a.ownerId!).find((v) => v.featureId === a.id);
    const numbers = {
      value: 'value' in own ? own.value : undefined, table: propagateValues(model).get(a.id), evaluated: evaluateModel(model).values.get(a.id), solved: solve(model).values.get(a.id),
      measure: evaluateMoEs(measured).find((m) => m.id === a.id)?.value ?? undefined, panel: new ModelApi(model).evaluateQuantity(a.id)?.magnitude,
      fmi: start === undefined || start.startDefaulted || start.startWithheld ? undefined : start.start,
    };
    for (const [reader, n] of Object.entries(numbers)) expect([undefined, 7], reader).toContain(n === undefined ? n : Number(n));
  }, 60_000);
});
