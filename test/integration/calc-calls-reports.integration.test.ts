/**
 * A model with calls of calculations beside the same model with each formula written by hand: runs, instances, evidence, families,
 * designs, budgets, the exports and the command line say the same of the two.
 */
import { describe, expect, it } from 'vitest';
import { buildPlan, defaultPlanConfig } from '../../src/diagram/index';
import { sysmlBlockInstance } from '../../src/interop/fmi/cosim';
import { fmiVariablesOf } from '../../src/interop/fmi/model-description';
import { simulationReport } from '../../src/api/analytics';
import { attachEvidence } from '../../src/api/evidence';
import { clausesUnderTag, composeReport, faultTreeReport, refinementReport, verifyModel } from '../../src/api/verification';
import { reachReport } from '../../src/semantics/mc/explore';
import { pathValuesNested } from '../../src/semantics/path-values';
import { validate } from '../../src/validation';
import { icdLines, icdReport } from '../../src/semantics/icd';
import { modelOf, named } from '../support/calc-calls';
import { askAction, askAfterRun, askBudget, askFamily, askGoals, askInstances, askMachine, commandLine, type Truth } from '../support/one-reading';
import type { RunCase } from '../support/run-cases';

const DBL = 'calc def Dbl { in v : Real; return : Real = v * 2.0; }';
const PLUS = 'calc def Plus { in a : MassValue; in b : MassValue default = 1 [kg]; return : MassValue = a + b; }';
const wrong = (got: Record<string, Truth>, truth: Truth): string[] => Object.entries(got).filter(([, t]) => t !== '-' && t !== truth).map(([s, t]) => `${s} ${t}`);

/** What a run changes, and what is asked of it after. */
const RUNS: { name: string; holds: string; does: string; relation: string; truth: Truth }[] = [
  { name: 'a value held to a call of one that changes', holds: 'attribute n : Real := 1.0; attribute x : Real = Dbl(n);', does: 'assign n := 5.0;', relation: 'x > 3.0', truth: 'T' },
  { name: 'a value started from a call', holds: 'attribute n : Real := 1.0; attribute x : Real := Dbl(n);', does: 'assign n := 5.0;', relation: 'x > 3.0', truth: 'F' },
  { name: 'an assignment of two calls of itself', holds: 'attribute x : Real := 1.0;', does: 'assign x := Dbl(x) + Dbl(x);', relation: 'x == 4.0', truth: 'T' },
  { name: 'a question that calls', holds: 'attribute x : Real := 1.0;', does: 'assign x := 5.0;', relation: 'Dbl(x) > 9.0', truth: 'T' },
  { name: 'an assignment in two units', holds: 'attribute m : MassValue := 100 [g];', does: 'assign m := Plus(m);', relation: 'm > 1050 [g]', truth: 'T' },
  { name: 'a bare number assigned to a mass', holds: 'attribute m : MassValue := 100 [g];', does: 'assign m := Dbl(1.0);', relation: 'm > 1 [g]', truth: '-' },
];

const MACHINES: RunCase[] = [
  { name: 'a derived value of the owner', beside: DBL, holds: 'attribute y : Real := 2.0;', inside: 'attribute x : Real = Dbl(y);', does: 'do assign y := 1.0', relation: 'x > 3.0', truth: 'F' },
  { name: 'an entry that calls', beside: DBL, holds: 'attribute m : Real := 1.0;', state: 'entry assign m := Dbl(m) + 1.0;', relation: 'm > 2.5', truth: 'T' },
  { name: 'an own name the calculation reads of the package', beside: `attribute g : Real = 3.0; calc def Add { in v : Real; return : Real = v + g; }`, holds: 'attribute g : Real := 1.0;', does: 'do assign g := 9.0', relation: 'Add(1.0) == 4.0', truth: 'T' },
];

const ACTIONS: RunCase[] = [
  { name: 'while', beside: DBL, holds: 'attribute x : Real := 1.0;', does: 'while Dbl(x) < 9.0 { assign x := x + 1.0; } then', relation: 'x > 4.5', truth: 'T' },
  { name: 'until', beside: DBL, holds: 'attribute x : Real := 1.0;', does: 'loop { assign x := x + 1.0; } until Dbl(x) > 9.0; then', relation: 'x > 4.5', truth: 'T' },
  { name: 'a list with a call', beside: DBL, holds: 'attribute x : Real := 0.0;', does: 'for i in (1.0, Dbl(2.0)) { assign x := x + i; } then', relation: 'x > 4.5', truth: 'T' },
  { name: 'a range with a call', beside: 'calc def Next { in n : Integer; return : Integer = n + 1; }', holds: 'attribute n : Integer = 2; attribute x : Real := 0.0;', does: 'for i in 1..Next(n) { assign x := x + i; } then', relation: 'x == 6.0', truth: 'T' },
  { name: 'a range that begins with a call', beside: 'calc def Next { in n : Integer; return : Integer = n + 1; }', holds: 'attribute x : Real := 0.0;', does: 'for i in (Next(1)..3) { assign x := x + i; } then', relation: 'x == 5.0', truth: 'T' },
  { name: 'a call of the item of a loop', beside: DBL, holds: 'attribute x : Real := 0.0;', does: 'for i in (1.0, 2.0) { assign x := x + Dbl(i); } then', relation: 'x > 5.5', truth: 'T' },
];

describe('a run with calls', () => {
  it.each(RUNS)('$name', async (run) => {
    const got = await askAfterRun({ ...run, holds: `${DBL} ${PLUS} ${run.holds}` });
    expect(wrong(got, run.truth)).toEqual([]);
    if (run.truth !== '-') expect(got.action).toBe(run.truth);
  }, 60_000);
  it.each(MACHINES)('a machine: $name', async (c) => {
    const got = await askMachine(c);
    expect(wrong(got, c.truth)).toEqual([]);
  }, 60_000);
  it.each(ACTIONS)('an action: $name', async (c) => {
    const got = await askAction(c);
    expect(wrong(got, c.truth)).toEqual([]);
    if (c.name !== 'a call of the item of a loop') expect(got.action).toBe(c.truth);
  }, 60_000);
});

describe('the same model with the formulas written by hand', () => {
  it('has the same answers and the same evidence in each instance', async () => {
    const body = (sum: string, one: string, two: string): string => `${PLUS} part def Engine { attribute mass : MassValue; attribute cap : MassValue default = 200 [kg]; } part def Vehicle { part engine : Engine; attribute total : MassValue = ${sum}; }
      part car : Vehicle { part :>> engine { attribute :>> mass = ${one}; } } part van : Vehicle { part :>> engine { attribute :>> mass = ${two}; } }
      requirement def R { subject v : Vehicle; require constraint { v.total <= v.engine.cap } } requirement r : R; satisfy r by car; satisfy R by van;`;
    const [called, byHand] = await Promise.all(['Plus(engine.mass)', 'engine.mass + (1 [kg])'].map((s) => askInstances(body(s, '100 [kg]', '300000 [g]'), body(s, '101 [kg]', '300000 [g]'))));
    expect(called).toEqual(byHand);
    expect(called!.claims).toEqual(['P::R inconclusive', 'P::R in P::car proved', 'P::R in P::van refuted']);
  }, 60_000);

  it('judges the constraints of a definition whose instances give the values', async () => {
    const body = (c: string): string => `${DBL} part def D { attribute w : Real default = 1.0; constraint k { ${c} } } part a : D { attribute :>> w = 9.0; } part b : D; requirement q { subject d : D; require constraint { ${c.replace(/\bw\b/, 'd.w')} } } satisfy q by a; satisfy q by b;`;
    const [called, byHand] = await Promise.all(['Dbl(w) < 5.0', '(w * 2.0) < 5.0'].map((c) => askGoals(body(c))));
    expect(called).toEqual(byHand);
    expect(called!.smt).toContain('refuted');
  }, 60_000);

  it('judges a constraint typed by a definition that calls', async () => {
    const got = await askGoals(`${DBL} constraint def Big { in v : Real; Dbl(v) > 5.0 } part h { attribute x : Real = 3.0; constraint yes : Big { in v = x; } constraint no : Big { in v = 2.0; } }`);
    expect(got.check).toEqual(['satisfied', 'violated']);
  }, 60_000);

  it('has the same family and configurations', async () => {
    const body = (c: string): string => `${DBL} part def F { attribute lim : Real default = 9.0; variation part eng : Q { variant part va; variant part vb { attribute :>> q = 5.0; } } assert constraint k { ${c} <= lim } } part c : F { part :>> eng = eng::va; attribute :>> lim = 0.5; }`;
    const [called, byHand] = await Promise.all(['Dbl(eng.q)', '(eng.q * 2.0)'].map((c) => askFamily(body(c))));
    expect(called).toEqual(byHand);
    expect(called!.configurations.c).toBe('F');
  });

  it('refines, composes and fails as the formulas do', async () => {
    const one = (limit: string, sum: string): string => `${PLUS} part def C { attribute y : MassValue; } part def S { attribute t : MassValue; part c : C; bind t = c.y; } part s : S;
      requirement Top { subject s : S; require constraint { ${sum} <= 5 [kg] } } requirement Sub { subject c : C; require constraint { c.y <= ${limit} } } satisfy Top by S; satisfy Sub by S::c;`;
    const two = (limit: string, sum: string): string => `${PLUS} part def C { attribute y : MassValue; } part def D { attribute t : MassValue; } part cc : C; part s : D; bind s.t = cc.y;
      requirement Sub { subject c : C; require constraint { c.y <= ${limit} } } requirement Need { subject s : D; assume constraint { ${sum} <= 5 [kg] } require constraint { s.t == s.t } } satisfy Sub by cc; satisfy Need by s;`;
    for (const [limit, holds] of [['3900 [g]', true], ['4100 [g]', false]] as const) {
      for (const sum of ['Plus(s.t)', '(s.t + (1 [kg]))']) {
        const m = await modelOf(one(limit, sum));
        expect((await refinementReport(m)).groups[0]!.outcome, sum).toBe(holds ? 'refined' : 'not-refined');
        expect((await faultTreeReport(m)).groups[0]!.outcome, sum).toBe(holds ? 'cut-sets' : 'top-event-open');
        expect((await composeReport(await modelOf(two(limit, sum)))).result!.rows[0]!.outcome, sum).toBe(holds ? 'discharged' : 'refuted');
      }
    }
  }, 60_000);

  it('gives a link its budget', async () => {
    const got = await askBudget(`${PLUS}`, 'attribute y : MassValue = 4000 [g]; attribute x : MassValue = Plus(y);', ['4000', '6000']);
    expect(got).toEqual({ cap4000: 'T', dem4000: 'T', cap6000: 'F', dem6000: 'F' });
  }, 60_000);

  it('exports and co-simulates the same block', async () => {
    const body = (v: string): string => `${DBL} part def B { in attribute u : Real default = 1.0; out attribute y : Real = ${v}; attribute p : Real = 3.0; }`;
    const [called, byHand] = await Promise.all(['Dbl(u) + p', '(u * 2.0) + p'].map(async (v) => {
      const m = await modelOf(body(v));
      const id = named(m, 'B').id;
      const block = sysmlBlockInstance(m, id);
      const at = (n: string): number => block.variables.find((x) => x.name === n)!.valueReference;
      block.initialize();
      const first = block.getReal(at('y'));
      block.setReal(at('u'), 4);
      block.doStep(0, 1);
      return { variables: fmiVariablesOf(m, id).map(({ featureId: _, ...x }) => x), first, then: block.getReal(at('y')) };
    }));
    expect(called).toEqual(byHand);
    expect(called).toMatchObject({ first: 5, then: 11 });
  });

  it('plans the same work, and lists the same interfaces', async () => {
    const work = (v: string): string => `${DBL} requirement a1 { attribute effort : Real = ${v}; } part h; satisfy a1 by h;`;
    for (const v of ['Dbl(4.0)', '4.0 * 2.0']) expect(buildPlan(await modelOf(work(v)), defaultPlanConfig()).totalWorkload).toBe(8);
    const ports = (v: string): string => `${DBL} item def I { attribute size : Real = ${v}; } port def PP { out item i : I; } part a { port p1 : PP; } part b { port p2 : ~PP; } connection l connect a.p1 to b.p2; flow f of I from a.p1.i to b.p2.i; allocate f to l;`;
    const [called, byHand] = await Promise.all(['Dbl(4.0)', '4.0 * 2.0'].map(async (v) => icdLines(icdReport(await modelOf(ports(v))), 'm')));
    expect(called).toEqual(byHand);
  });

  it('leaves a calculation that is read by its name as it was', async () => {
    const body = (v: string): string => `${DBL} part def H { attribute a : Real = 2.0; calc t { ${v} } } requirement r { subject h : H; require constraint { h.t > 3.0 } } constraint k { H::t > 3.0 }`;
    const [called, byHand] = await Promise.all(['Dbl(a)', '(a * 2.0)'].map((v) => askGoals(body(v))));
    expect(called).toEqual(byHand);
  }, 60_000);
});

describe('beside what came with it', () => {
  const MACHINE = `${DBL} part h { attribute x : Real := 1.0; exhibit state st { entry action { assign x := Dbl(x) + 1.0; } constraint c { Dbl(x) > 5.0 } state a; state b; transition first a accept go if Dbl(x) > 5.0 then b; } }`;

  it('simulates an exhibited machine by its name, its own entry first', async () => {
    const r = simulationReport(await modelOf(MACHINE), 'st');
    expect(r.ran).toBe(true);
    const last = r.trace!.samples.at(-1)!;
    expect(last.values.x).toBe(3);
    expect(last.constraints[0]).toMatchObject({ status: 'satisfied', written: 'Dbl(x) > 5.0', expression: '(x * 2.0) > 5.0' });
    expect(reachReport(await modelOf(MACHINE), {}).machines[0]!.states.reachable.map((s) => s.name)).toContain('b');
  });

  it('keeps the digest of the words beside the words of the clause, and finds the one that changed', async () => {
    const body = (doc: string, sum: string): string => `calc def Dbl { in v : Real; return : Real = ${sum}; } requirement r { doc /* ${doc} */ attribute x : Real = 2.0; require constraint { Dbl(x) < 5.0 } }`;
    const m = await modelOf(body('It stays small.', 'v * 2.0'));
    const run = await verifyModel(m, { engine: 'literal' });
    expect(run.records[0]!).toMatchObject({ statementDigest: expect.stringMatching(/^sha256:/), obligation: { written: 'Dbl(x) < 5.0' } });
    const findings = async (doc: string, sum: string): Promise<string[]> => {
      const later = await modelOf(body(doc, sum));
      attachEvidence(later, run.records);
      return validate(later).map((d) => d.ruleId).filter((id) => /^(requirement-reworded|stale-evidence)$/.test(id));
    };
    expect(await findings('It stays small.', 'v * 2.0')).toEqual([]);
    expect(await findings('It stays very small.', 'v * 2.0')).toContain('requirement-reworded');
    expect(await findings('It stays small.', 'v * 2.0 * 1.0')).toEqual(['stale-evidence']);
  });

  it('names a clause a tag leaves out by its words', async () => {
    const m = await modelOf(`${DBL} #prose package Q { requirement r { attribute x : Real = 2.0; require constraint { Dbl(x) < 5.0 } } } private import SysproseStatements::*;`);
    expect([...clausesUnderTag(pathValuesNested(m)).values()].map((t) => t.expressions)).toEqual([['Dbl(x) < 5.0']]);
  });
});

describe('the command line', () => {
  it('prints what the file says, and the formula after it', () => {
    const [verify, json, contracts, obligations, draft] = commandLine(
      `calc def Area { in w : LengthValue; in h : LengthValue; return : AreaValue = w * h; } part def H { attribute w : LengthValue = 2 [m]; attribute s : AreaValue = Area(w, 3 [m]); }
       requirement r1 { subject h : H; require constraint { Area(h.w, 3 [m]) > 7 [m**2] } } requirement r2 { subject h : H; require constraint { Area(h.w) > 7 [m**2] } }`,
      [['verify', '--engine', 'literal'], ['verify', '--engine', 'literal', '--json'], ['contracts'], ['obligations'], ['property-draft', '--element', 'P::r1']],
    );
    const words = 'Area(h.w, 3 [m]) > 7 [m**2] (read as (h.w * (3 [m])) > 7 [m**2])';
    expect(verify!.text).toContain(`P::r1  ${words}`);
    expect(verify!.text).toContain('`Area` is not read: `h` has no value');
    expect(contracts!.text).toContain(words);
    expect(obligations!.text).toContain('s == Area(w, 3 [m]) (read as s == w * (3 [m]))');
    expect(draft!.text).toMatch(/h\.s\s.*= Area\(w, 3 \[m\]\)/);
    expect(json!.text).toContain('"written": "Area(h.w, 3 [m]) > 7 [m**2]"');
    expect(json!.text).toContain('"expression": "(h.w * (3 [m])) > 7 [m**2]"');
    expect(verify!.code).toBe(1);
  }, 120_000);
});
