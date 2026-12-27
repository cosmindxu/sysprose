/**
 * A value read through the end of an interface or another connection, by every surface that reads a value: each gives the
 * answer of the feature that is connected, or says it cannot tell. The answers are worked out by hand from the text.
 */
import { describe, expect, it } from 'vitest';
import { serializeModel } from '../../src/text/serializer';
import { loadModelText } from '../../src/text/load';
import { ModelApi } from '../../src/api/sdk';
import type { Model } from '../../src/core';
import { boundsReport, consistencyReport, obligationsReport, verifyModel } from '../../src/api/verification';
import { icdReport } from '../../src/semantics/icd';
import { linkBudgetReport } from '../../src/semantics/link-budgets';
import { pathValuesNested } from '../../src/semantics/path-values';
import { variabilityReport } from '../../src/semantics/variability';
import { validate } from '../../src/validation/validate';
import { askBudget, askEverywhere, askInstances, askReports, reportedX, valuesOfX, type Truth, type Way } from '../support/one-reading';

const BESIDE = `port def NP { attribute dia : Real default = 1.0; attribute m : MassValue default = 1 [kg]; }
  interface def F { end a : NP; end b : NP; attribute gap : Real = a.dia - b.dia; attribute both : MassValue = a.m + b.m; }
  interface def G :> F { end p :>> a; end q :>> b; } connection def T { end a : NP; end b : NP; end c : NP; } allocation def L { end a : NP; end b : NP; }`;
const PORTS = 'port n : NP { attribute :>> dia = 14.0; attribute :>> m = 5000 [g]; } port s : NP { attribute :>> dia = 12.0; } port t : NP;';

const WAYS: Way[] = [
  { name: 'an end', holds: 'interface i : F connect n to s;', relation: 'i.a.dia > 13.0', truth: 'T' },
  { name: 'an end, false', holds: 'interface i : F connect n to s;', relation: 'i.a.dia < 5.0', truth: 'F' },
  { name: 'an attribute over the ends', holds: 'interface i : F connect n to s;', relation: 'i.gap > 1.0', truth: 'T' },
  { name: 'an attribute that reads that one', holds: 'interface i : F connect n to s; attribute x : Real = i.gap;', relation: 'x > 3.0', truth: 'F' },
  { name: 'in units', holds: 'interface i : F connect n to s;', relation: 'i.both < 5.5 [kg]', truth: 'F' },
  { name: 'an end with a name of its own', holds: 'interface i : G connect n to s;', relation: 'i.p.dia > 13.0', truth: 'T' },
  { name: 'one of three', holds: 'connection i : T connect (n, s, t);', relation: 'i.c.dia < 13.0', truth: 'T' },
  { name: 'of an allocation', holds: 'allocation i : L allocate n to s;', relation: 'i.b.dia < 13.0', truth: 'T' },
  { name: 'connected to nothing', holds: 'interface i : F;', relation: 'i.a.dia > 13.0', truth: '-' },
  { name: 'of what there may be none of', holds: 'interface i : F[0..1] connect n to s;', relation: 'i.a.dia > 13.0', truth: '-' },
].map((w) => ({ ...w, beside: BESIDE, holds: `${PORTS} ${w.holds}`, truth: w.truth as Truth }));

const wrong = (got: Record<string, Truth>, truth: Truth): string[] => Object.entries(got).filter(([, said]) => said !== '-' && said !== truth).map(([where, said]) => `${where} says ${said}`);

describe('a value read through an end', () => {
  it.each(WAYS)('every reader: $name', async (way) => {
    const got = await askEverywhere(way);
    expect(wrong(got, way.truth)).toEqual([]);
    if (way.truth !== '-') expect(Object.values(got)).not.toContain('-');
  }, 60_000);

  it.each(WAYS)('every report: $name', async (way) => {
    expect(wrong(await askReports(way), way.truth)).toEqual([]);
  }, 60_000);

  it('the number of it, and a budget over it', async () => {
    const x = { beside: BESIDE, holds: `${PORTS} interface i : F connect n to s; attribute x : MassValue = i.both;` };
    const values = await valuesOfX(x);
    expect(values).toEqual(Object.fromEntries(Object.keys(values).map((k) => [k, 6])));
    expect((await reportedX(x)).witness).toBe(6);
    expect(await askBudget(x.beside, x.holds, ['5500', '6500'])).toMatchObject({ cap5500: 'T', dem5500: 'T', cap6500: 'F', dem6500: 'F' });
  }, 60_000);

  it('the evidence of two interfaces that differ in what they connect is of each, and a changed port makes it stale', async () => {
    const body = (n: string): string => `${BESIDE} part one { port n : NP { attribute :>> dia = ${n}; } port s : NP { attribute :>> dia = 12.0; } interface i : F connect n to s; interface j : F connect s to n; }
      requirement def R { subject i : F; require constraint { i.a.dia >= 13.0 } } requirement r1 : R; requirement r2 : R; satisfy r1 by one.i; satisfy r2 by one.j;`;
    const got = await askInstances(body('14.0'), body('15.0'));
    expect(got.claims.slice(1)).toEqual(['P::R in P::one::i proved', 'P::R in P::one::j refuted']);
    expect(got.carried.slice(1)).toEqual(['P::r1 in P::one::i', 'P::r2 in P::one::j']);
    expect(got.status).toEqual(['P::R fail', 'P::r1 pass', 'P::r2 fail']);
    expect(got.same).toEqual([false, false, false]);
    expect(got.after).toEqual([true, true, true]);
  }, 60_000);

  it('a flow and an allocation with ends of a definition join what they join, in the reports on links', async () => {
    const text = (asks: string): string => `package P { private import ScalarValues::*; item def Sig; port def A { out item sig : Sig; attribute rate : Real default = 1.0; } port def B { in item sig : Sig; attribute rate : Real default = 1.0; }
      interface def I { end a : A; end b : B; } flow def FF { end a : A; end b : B; ${asks} } allocation def L { end x; end y; ${asks.replace('a.', 'x.')} }
      part sys { part u { port p : A { attribute :>> rate = 14.0; } } part v { port q : B; }
        interface link : I connect u.p to v.q { @SysproseVerification::LinkBudget { attribute capacity = 10; attribute unit = "bit"; } }
        flow ex : FF from u.p to v.q { attribute d : Real = 4.0; @SysproseVerification::LinkBudget { attribute demand = d; attribute unit = "bit"; } }
        allocation al : L allocate ex to link; } }`;
    const reports = async (asks: string): Promise<unknown[]> => {
      const { model } = await loadModelText(text(asks));
      return [icdReport(model!), (await linkBudgetReport(model!)).rows.map((r) => [r.link, r.verdict, r.demands])];
    };
    const asked = await reports('constraint c { a.rate <= 5.0 }');
    expect(asked).toEqual(await reports(''));
    expect(asked[0]).toMatchObject({ rows: [{ connection: 'P::sys::link', flows: [{ flow: 'P::sys::ex' }] }] });
    expect(asked[1]).toMatchObject([['P::sys::link', 'proved', [{ exchange: 'P::sys::ex', value: 4 }]]]);
  }, 60_000);

  // It said that no check reads the definition and that no verdict rests on it, beside the verdict on its constraint.
  it('what is said of an allocation definition agrees with the checks', async () => {
    const { model, report } = await loadModelText(`package P { private import ScalarValues::*; part def Q { attribute dia : Real default = 1.0; } allocation def L { end part x : Q; end part y : Q; constraint c { x.dia == y.dia } }
      part sys { part u : Q { attribute :>> dia = 2.0; } part v : Q; allocation al : L allocate u to v; } }`);
    expect(new ModelApi(model!).checkConstraints().flatMap((r) => (r.instances ?? []).map((i) => i.result))).toEqual(['violated']);
    const said = report.diagnostics.find((d) => d.code === 'mapper/kept-as-written')!;
    expect(said.message).toContain('a constraint in its definition is read in each allocation of this kind');
    expect(said.hint).toContain('A constraint written in it is checked for each allocation typed by it');
  });

  // Each hint said that no verdict rests on it, and to read the results as if it were not there; the first message, that it has no ends.
  it.each([
    ['allocation al : L { end x ::> u; end y ::> v; }', 'names its ends in its body'],
    ['allocation al : L allocate (u, v, w);', 'more than two ends'],
    ['allocation al : L;', 'no ends of its own'],
  ])('what is said of an allocation that is kept as written agrees with the checks: %s', async (written, why) => {
    const { model, report } = await loadModelText(`package P { private import ScalarValues::*; part def Q { attribute dia : Real default = 1.0; } allocation def L { end part x : Q; end part y : Q; constraint c { x.dia == y.dia } }
      part sys { part u : Q { attribute :>> dia = 2.0; } part v : Q; part w : Q; ${written} } }`);
    expect(new ModelApi(model!).checkConstraints().map((r) => r.result)).toEqual(['unknown']);
    const said = report.diagnostics.find((d) => d.code === 'mapper/kept-as-written' && d.message.includes('allocation al'))!;
    expect(said.message).toContain(why);
    expect(said.hint).toContain('a constraint that its definition states over its ends is left undecided');
  });

  // Read at the default of the port's type, 1.0, the constraint was VIOLATED in both configurations; it holds in both.
  it('a family says that it does not read one', async () => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; port def NP { attribute dia : Real default = 1.0; } interface def F { end a : NP; end b : NP; } part def Q { attribute q : Real = 1.0; }
      part def Fam { port n : NP { attribute :>> dia = 14.0; } port s : NP; interface i : F connect n to s; variation part pt : Q { variant part va; variant part vb; } assert constraint k { i.a.dia > 13.0 and pt.q > 0.0 } } }`);
    const [said] = variabilityReport(model!).owners[0]!.evaluations;
    expect(said).toMatchObject({ verdict: 'undecided', violated: 0, undecided: 2 });
    expect(said!.items[0]!.reason).toContain('`i.a` is `n`, and this reading does not look there for what it has');
  });

  it('the text a model is saved as, and what its connections are checked for, are of the model as written', async () => {
    const text = `package P { private import ScalarValues::*; private import ISQ::*; private import SI::*; ${BESIDE}
      constraint def C { in x : Real; x <= 5.0 } part h { ${PORTS} interface i : F connect n to s; connection j : T connect (n, s, t); allocation k : L allocate n to s; constraint c { i.gap + j.a.dia + k.a.dia > 0.0 } } }`;
    const { model } = await loadModelText(text);
    const [saved, found] = [serializeModel(model!), validate(model!).map((d) => `${d.ruleId} ${d.elementId}`)];
    expect(pathValuesNested(model!)).not.toBe(model);
    expect(serializeModel(model!)).toBe(saved);
    // The author's package alone: the library stands after it.
    expect(saved.slice(0, saved.indexOf('\n}'))).not.toMatch(/\bref\b|::end|::relation|redefines/);
    expect(saved).toMatch(/interface i : F\s+connect n to s/);
    expect(found.every((f) => !f.includes('::end::') && !f.includes('::relation'))).toBe(true);
  });
});

describe('what this tool says in place of a value it does not read', () => {
  const load = async (body: string): Promise<Model> => (await loadModelText(`package P { private import ScalarValues::*; port def NP { attribute dia : Real default = 2.0; } ${body} }`)).model!;
  const F = 'interface def F { end a : NP; end b : NP; constraint k { a.dia <= b.dia } }';
  const PT = 'part def Q { attribute q : Real default = 1.0; } variation part pt : Q { variant part va { attribute :>> q = 5.0; } variant part vb { attribute :>> q = 6.0; } }';
  const WHY = /connected to it|another order|in place of the default|the variation pt|multiplicity 0/;

  it.each([
    ['of an end nothing is connected to', `${F} part s { interface i : F; }`, ['dia == 2']],
    ['of ends in another order', `${F} part s { port n : NP; port m : NP; interface i : F connect b ::> n to a ::> m; }`, ['dia == 2']],
    ['of a port an interface gives a value', `interface def F { end a : NP; end b : NP { attribute :>> dia = 7.0; } } part s { port n : NP; port m : NP; interface i : F connect n to m; }`, ['dia == 2', 'dia == 7']],
    ['of a variation', `part s { ${PT} }`, ['dia == 2', 'q == 1', 'q == 5', 'q == 6', 'q']],
    ['of a part there is none of', `part def Q { attribute q : Real default = 1.0; } part s { part w : Q[0]; constraint k { w.q <= 2.0 } }`, ['dia == 2', 'q == 1', 'w', 'q']],
  ])('is no axiom %s: it is the reason why there is none', async (_name, body, axioms) => {
    const model = await load(body);
    const { obligations } = obligationsReport(model);
    const values = obligations.filter((o) => o.source === 'feature-value');
    expect(values.map((o) => o.expression)).toEqual(axioms);
    // One without a value stands with its name alone, and is counted among those refused.
    for (const o of values) if (!o.expression.includes('==')) expect(o.encodable).toMatchObject({ reason: 'unread-definition', detail: expect.stringMatching(WHY) as string });
    for (const report of [obligationsReport(model), await consistencyReport(model, { withValues: true })]) {
      expect(JSON.stringify(report)).not.toMatch(/"(?:expression|name|value|text)":"[^"]*(?:connected to it|another order|in place of the default|the variation pt|multiplicity 0)/);
    }
  });

  it('nor is a word of it a name of the model', async () => {
    // `none` was read out of "the multiplicity 0 leaves none", so what is written in the part of that name was undecided for w.
    const model = await load(`${F} part def Q { attribute q : Real; } part none { interface i : F; attribute g : Real = i.a.dia; constraint c { g <= 5.0 } } part s { part w : Q[0]; }`);
    const row = new ModelApi(model).checkConstraints().find((r) => r.expression === 'g <= 5.0')!;
    expect(row).toMatchObject({ result: 'unknown', message: expect.stringContaining('the end `a` of P::none::i is not read: nothing is connected to it') as string });
  });

  it('nor a bound', async () => {
    const model = await load(`${F} part s { interface i : F; attribute g : Real = i.a.dia; }`);
    const { bounds } = await boundsReport(model, { measure: 'P::s::g', sense: 'both' });
    expect(bounds.map((b) => [b.value, b.outcome])).toEqual([[null, 'inconclusive'], [null, 'inconclusive']]);
    for (const b of bounds) expect(b.detail).toContain('nothing is connected to it');
  });

  // `check` said that `a.dia` has no value this tool can work out, where `verify` named the connection and why.
  it.each([
    ['nothing is connected', 'interface i : F;', 'the end `a` of P::s::i is not read: nothing is connected to it'],
    ['the order is another', 'interface i : F connect b ::> n to a ::> m;', 'the end `a` of P::s::i is not read: the ends are written in another order than its definition has them'],
  ])('and it is the same sentence in the check and in `verify` where %s', async (_name, i, why) => {
    const model = await load(`${F} part s { port n : NP; port m : NP; ${i} constraint c { i.a.dia <= 5.0 } }`);
    const checked = new ModelApi(model).checkConstraints().flatMap((r) => [...(r.expression.includes('i.a') ? [r.message] : []), ...(r.instances ?? []).map((x) => x.message)]);
    const verified = (await verifyModel(model, { engine: 'literal' })).results.filter((r) => r.claim === 'inconclusive').map((r) => r.detail);
    expect(checked).toHaveLength(2);
    expect(verified).toHaveLength(2);
    for (const said of [...checked, ...verified]) expect(said).toContain(why);
  });
});
