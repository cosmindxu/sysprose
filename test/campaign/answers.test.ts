/**
 * Every row of every command that judges says `yes`, `no` or `undecided`, how it was found, and why where it was not; the
 * counts beside the rows are the rows', and the exit code agrees with them.
 */
import Ajv from 'ajv';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../scripts/sysprose';
import { analysisReport, constraintReport } from '../../src/api/analytics';
import { SysmlApiServer } from '../../src/api/rest';
import { loadModelText } from '../../src/text/load';

type Answered = { answer?: unknown; by?: unknown; whyUndecided?: { code: unknown; reason: unknown } };
type Counts = { question: string; yes: number; no: number; undecided: number };
type Payload = Record<string, any>;

let dir = '';
beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), 'answers-'))));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function ask(args: string[], text: string): Promise<{ code: number; body: Payload }> {
  const file = join(dir, `m${Math.random().toString(36).slice(2)}.sysml`);
  const out = `${file}.json`;
  writeFileSync(file, text);
  const real = [process.stdout.write, process.stderr.write] as const;
  process.stdout.write = process.stderr.write = (() => true) as typeof process.stdout.write;
  try {
    const code = await main([args[0]!, file, ...args.slice(1), '--json', '--out', out]);
    return { code, body: JSON.parse(readFileSync(out, 'utf8')) as Payload };
  } finally {
    [process.stdout.write, process.stderr.write] = real;
  }
}

const P = (body: string): string => `package P { private import ScalarValues::*; ${body} }`;
const VALUES = P(`part def T { attribute m : Real = 1.0; attribute u : Real; } part t : T;
  requirement met { subject x : T; require constraint { x.m <= 2.0 } } requirement missed { subject x : T; require constraint { x.m >= 2.0 } }
  requirement open { subject x : T; require constraint { x.u <= 2.0 } } requirement always { subject x : T; require constraint { x.m <= x.m } }
  requirement unasked { subject x : T; assume constraint { x.m >= 5.0 } require constraint { x.m <= 0.5 } } requirement nobody { subject x : T; }
  satisfy met by t; satisfy missed by t; satisfy open by t; satisfy unasked by t; satisfy always by t;
  verification def V { subject x : T; objective { verify met; } } verification def W { subject x : T; objective { verify missed; } }`);
const SETS = P(`part def A { attribute m : Real; } part def B { attribute m : Real; } part def C { attribute m : Real; }
  requirement a1 { subject x : A; require constraint { x.m <= 2.0 } } requirement a2 { subject x : A; require constraint { x.m >= 1.0 } }
  requirement b1 { subject x : B; require constraint { x.m <= 2.0 } } requirement b2 { subject x : B; require constraint { x.m >= 3.0 } }
  requirement c1 { subject x : C; doc /* light */ }`);
const PARTS = P(`part def Unit { attribute p : Real; } requirement def Low { subject u : Unit; require constraint { u.p <= 4.0 } } requirement def Loose { subject u : Unit; require constraint { u.p <= 40.0 } }
  ${['One', 'Two'].map((s) => `part def ${s} { attribute total : Real; part a : Unit; part b : Unit; assert constraint { total == a.p + b.p } } requirement def T${s} { subject s : ${s}; require constraint { s.total <= 10.0 } }`).join(' ')}
  part one : One { part :>> a; part :>> b; } part two : Two { part :>> a; part :>> b; } requirement r1 : TOne; requirement r2 : TTwo; satisfy r1 by one; satisfy r2 by two;
  requirement l1 : Low; requirement l2 : Low; requirement w1 : Loose; requirement w2 : Loose; satisfy l1 by one.a; satisfy l2 by one.b; satisfy w1 by two.a; satisfy w2 by two.b;`);
const GIVEN = P(`part def C { attribute u : Real; attribute y : Real; } requirement def D { subject c : C; require constraint { c.y >= 3.0 } } requirement p : D;
  part def S { part c1 : C; ${['n', 'k'].map((n) => `part ${n} : C; bind ${n}.u = c1.y;`).join(' ')} part o : C; }
  ${[['n', '2.0'], ['k', '9.0'], ['o', '2.0']].map(([n, v]) => `requirement need${n} { subject c : C; assume constraint { c.u >= ${v} } require constraint { c.y == c.y } } satisfy need${n} by S::${n};`).join(' ')} satisfy p by S::c1;`);
const MACHINES = P(`attribute def Go; attribute def Stop; part def Lamp { attribute k : Real;
  state good { attribute lvl : Real = 3.0; constraint low { lvl <= 5.0 } constraint high { lvl >= 5.0 } constraint open { k <= 5.0 } entry; then off; state off; state on; transition t1 first off accept Go then on; transition t2 first on accept Stop then off; }
  state lost { entry; then off; state off; state on; state never; transition t1 first off accept Go then on; transition t2 first on accept Stop then off; transition t3 first never accept Go then off; }
  state cut { entry; then off; state off; state on; transition t1 first off accept Go if k > 1.0 then on; } }`);
const PORTS = P(`part def Flow; port def O { out item x : Flow; } part a { port p : O; port spare : O; } part b { port q : ~O; } part c { port r : O; } part d { port s : ~O; }
  connection k connect a.p to b.q; flow f of Flow from a.p.x to b.q.x; allocate f to k; connection idle connect c.r to d.s;`);
const LINKS = P(`item def Sig; port def A { out item sig : Sig; } port def B { in item sig : Sig; }
  part sys { ${[['1', '10', '4.0'], ['2', '3', '4.0'], ['3', '', '4.0']].map(([n, cap, d]) => `part u${n} { port p : A; } part v${n} { port q : B; }
    interface l${n} connect u${n}.p to v${n}.q { ${cap === '' ? '' : `@SysproseVerification::LinkBudget { attribute capacity = ${cap}; attribute unit = "bit"; }`} }
    flow f${n} from u${n}.p to v${n}.q { @SysproseVerification::LinkBudget { attribute demand = ${d}; attribute unit = "bit"; } } allocate f${n} to l${n};`).join(' ')} }`);
const FAMILY = P(`part def E; abstract part def Car { variation part engine : E { variant part e4 : E; variant part e6 : E; } variation part gear : E { variant part manual : E; variant part auto : E; }
  assert constraint { engine == engine::e6 implies gear == gear::auto } }
  part good : Car { part :>> engine = engine::e6; part :>> gear = gear::auto; } part bad : Car { part :>> engine = engine::e6; part :>> gear = gear::manual; } part half : Car { part :>> engine = engine::e6; }`);

const prop = (p: string): string[] => ['check-behaviour', '--element', 'P::Lamp::good', '--pattern', p];
/** The command, a model, where its rows are, and which answers it must reach there. */
const ASKED: [string[], string, (b: Payload) => Answered[], string][] = [
  [['verify'], VALUES, (b) => b.verification.results, 'yes no undecided'],
  [['verify', '--engine', 'literal'], VALUES, (b) => b.verification.results, 'yes no undecided'],
  [['consistency'], SETS, (b) => b.consistency.groups, 'yes no undecided'],
  [['refine'], PARTS, (b) => b.refinement.groups, 'yes no'],
  [['bounds', '--measure', 'P::T::u'], VALUES, (b) => b.bounds.bounds, 'yes'],
  [['fault-tree'], PARTS, (b) => b.faultTree.groups, 'no'],
  [['contracts', '--compose'], GIVEN, (b) => b.contracts.compose.result.rows, 'yes no undecided'],
  [['reach'], MACHINES, (b) => [...b.reach.machines, ...b.reach.notWalked], 'yes no undecided'],
  [prop('pattern=absence, scope=globally, p=state on'), MACHINES, (b) => b.behaviour.properties, 'no'],
  [prop('pattern=cover, scope=globally, p=state on'), MACHINES, (b) => b.behaviour.properties, 'yes'],
  [prop('on'), MACHINES, (b) => b.behaviour.properties, 'undecided'],
  [['simulate', '--element', 'P::Lamp::good'], MACHINES, (b) => b.simulation.trace.samples.flatMap((s: Payload) => s.constraints), 'yes no undecided'],
  [['icd'], PORTS, (b) => [...b.icd.rows, ...b.icd.unallocated], 'yes undecided'],
  [['links', '--budget'], LINKS, (b) => b.linkBudgets.rows, 'yes no undecided'],
  [['variability'], FAMILY, (b) => b.variability.owners.flatMap((o: Payload) => [o, ...o.configurations, ...o.evaluations]), 'yes no undecided'],
  [['requirements'], VALUES, (b) => b.requirements.rows, 'yes no'],
  [['connectivity'], PORTS, (b) => b.connectivity.ports, 'yes no'],
];

/** These two end with 0 over what they leave undecided, as they did before there were answers. */
const UNDECIDED_IS_NO_EXIT = new Set(['icd', 'contracts']);
/** These judge nothing by their exit code. */
const REPORTS = new Set(['reach', 'simulate', 'requirements', 'connectivity', 'evidence-status']);

function whole(rows: readonly Answered[]): void {
  for (const r of rows) {
    expect(['yes', 'no', 'undecided'], JSON.stringify(r)).toContain(r.answer);
    if (r.answer === 'undecided') {
      expect(r.by, JSON.stringify(r)).toBeNull();
      expect(String(r.whyUndecided?.reason ?? '').length, JSON.stringify(r)).toBeGreaterThan(5);
    } else {
      expect(['proof', 'calculation', 'default', 'walk', 'structure', 'record'], JSON.stringify(r)).toContain(r.by);
      expect(r.whyUndecided).toBeUndefined();
    }
  }
}
const countsOf = (rows: readonly Answered[]): Omit<Counts, 'question'> => {
  const n = (a: string): number => rows.filter((r) => r.answer === a).length;
  return { yes: n('yes'), no: n('no'), undecided: n('undecided') };
};
/** The report itself: the one key that is not the frame. */
const reportOf = (body: Payload): Payload => body[Object.keys(body).find((k) => !['ok', 'file', 'verdict', 'degraded'].includes(k))!];

describe('one answer in every row', () => {
  it.each(ASKED.map((a) => [a[0].join(' '), a] as const))('%s', async (_name, [args, text, rowsOf, reached]) => {
    const { code, body } = await ask(args, text);
    const rows = rowsOf(new Proxy(body, { get: (t, k) => (k in t ? t[k as string] : reportOf(t)) }));
    expect(rows.length).toBeGreaterThan(0);
    whole(rows);
    const counts = countsOf(rows);
    expect(['yes', 'no', 'undecided'].filter((a) => counts[a as 'yes'] > 0).join(' ')).toBe(reached);
    const name = args[0]!;
    const said = (name === 'contracts' ? reportOf(body).compose : reportOf(body)).answers as Counts;
    expect(said).toMatchObject(counts);
    expect(said.question.endsWith('?') || said.question.endsWith(')')).toBe(true);
    if (REPORTS.has(name)) return void expect(body.verdict).toBeUndefined();
    expect(body.verdict.answers).toEqual(said);
    expect(body.verdict.exitCode).toBe(code);
    expect(code).toBe(counts.no > 0 ? 1 : counts.undecided > 0 && !UNDECIDED_IS_NO_EXIT.has(name) ? 2 : 0);
  }, 60_000);

  it('`reach` leaves a machine undecided of which a state is reached only while steps without an event go round for ever', async () => {
    const machine = (more: string): string => P(`attribute def go; attribute def e; state def M { state s0; state a; state b; state c; ${more} transition t0 first s0 accept go then a; transition ab first a then b; transition ba first b then a; transition ac first a accept e then c; }`);
    const [m] = (await ask(['reach'], machine(''))).body.reach.machines;
    expect(m.states.undecided.map((s: Payload) => s.name)).toEqual(['c']);
    expect(m.answer).toBe('undecided');
    expect(m.whyUndecided.reason).toContain('`P::M::c`: reached only by an event taken while steps without one go round for ever');
    // One that nothing leads to is not reached, whatever is open beside it.
    const [n] = (await ask(['reach'], machine('state d;'))).body.reach.machines;
    expect([n.states.unreachable.map((s: Payload) => s.name), n.answer]).toEqual([['d'], 'no']);
  }, 60_000);

  // The small engine has 50, the big one 150: the constraint is over values, so the selections leave both configurations.
  it.each([
    ['holds in each configuration', 'assert constraint { eng.p >= 10.0 }', 'yes'],
    ['takes one configuration out', 'assert constraint { eng.p >= 100.0 }', 'yes'],
    ['fails in each configuration', 'assert constraint { eng.p >= 200.0 }', 'no'],
    ['takes one out, and a second one the other', 'assert constraint { eng.p >= 100.0 } assert constraint { eng.p <= 60.0 }', 'no'],
  ])('`variability`: a constraint over the values of the variants that %s', async (_name, asserted, answer) => {
    const { body } = await ask(['variability'], P(`part def E { attribute p : Real; } abstract part car { variation part eng : E { variant part small : E { :>> p = 50.0; } variant part big : E { :>> p = 150.0; } } ${asserted} }`));
    expect(body.variability.owners.map((o: Payload) => o.answer)).toEqual([answer]);
  }, 60_000);

  it('a verification case has one too, and what `--allow-inconclusive` forgives stays undecided', async () => {
    const { body } = await ask(['verify'], VALUES);
    whole(reportOf(body).cases.cases);
    expect(body.verdict.caseAnswers).toMatchObject({ yes: 1, no: 1, undecided: 0 });
    const prose = await ask(['verify', '--allow-inconclusive'], P('part def T { attribute m : Real = 1.0; } requirement a { subject x : T; require constraint { x.m <= 2.0 } } requirement b { subject x : T; doc /* light */ }'));
    expect([prose.code, prose.body.verdict.answers]).toEqual([0, expect.objectContaining({ yes: 1, no: 0, undecided: 1 })]);
  }, 60_000);

  it('the published schema of `verify` has every field, on a row at a default too', async () => {
    const validate = new Ajv({ allErrors: true, allowUnionTypes: true }).compile(JSON.parse(readFileSync('docs/schemas/verify-report.schema.json', 'utf8')) as object);
    const slow = P('part def T { attribute m : Real default 1.0; } part t : T { attribute :>> m = 1.5; } requirement a { subject x : T; require constraint { x.m <= 2.0 } } verification def V { subject x : T; objective { verify a; } }');
    for (const text of [VALUES, slow]) for (const engine of ['smt', 'literal']) {
      const { body } = await ask(['verify', '--engine', engine], text);
      validate(body);
      expect(validate.errors, engine).toBeNull();
      if (text === slow) expect(body.verify.results[0]).toMatchObject({ claim: 'holds-at-default', answer: 'yes', by: 'default' });
    }
  }, 60_000);

  it('nothing is answered over a file that did not load as it is written', async () => {
    const { code, body } = await ask(['verify'], VALUES.replace('part t : T;', 'part t : T; assert not met;'));
    expect(code).toBe(2);
    whole(reportOf(body).results);
    expect(body.verdict.answers).toMatchObject({ yes: 0, no: 0, undecided: 6 });
  }, 60_000);

  it('without the solver nothing is answered', async () => {
    const before = process.env.SYSPROSE_NO_Z3;
    process.env.SYSPROSE_NO_Z3 = '1';
    try {
      for (const [args, text] of [[['verify'], VALUES], [['consistency'], SETS], [['refine'], PARTS], [['bounds', '--measure', 'P::T::u'], VALUES], [['fault-tree'], PARTS]] as const) {
        const { code, body } = await ask([...args], text);
        expect([code, body.verdict.answers.yes, body.verdict.answers.no], args[0]).toEqual([2, 0, 0]);
        expect(body.verdict.answers.undecided, args[0]).toBeGreaterThan(0);
      }
    } finally {
      if (before === undefined) delete process.env.SYSPROSE_NO_Z3;
      else process.env.SYSPROSE_NO_Z3 = before;
    }
  }, 60_000);

  it('the functions and the REST route give the same as the command', async () => {
    const { model } = await loadModelText(VALUES);
    const report = constraintReport(model!);
    whole(report.constraints);
    expect(report.answers).toMatchObject(countsOf(report.constraints));
    const served = new SysmlApiServer(model!).apiFetch('GET', '/analytics/constraints');
    expect(served.body).toEqual(JSON.parse(JSON.stringify(report)));
  }, 60_000);
});

describe('`check` says what the constraints came to', () => {
  const verdictOf = async (body: string) => (await loadModelText(P(body))).report;
  it('in its JSON, with the counts of its last line', async () => {
    const report = await verdictOf('part def T { attribute m : Real = 1.0; attribute u : Real; constraint a { m <= 2.0 } constraint b { m >= 2.0 } constraint c { u >= 2.0 } }');
    expect(report.ok).toBe(true);
    expect(report.verdict).toMatchObject({ violated: 1, notJudged: 1, notAsked: 0, onlyWhereGiven: 0, answers: { yes: 1, no: 1, undecided: 1 } });
    expect(report.diagnostics.map((d) => d.answer)).toEqual(['no', 'undecided']);
    whole(report.diagnostics);
  }, 60_000);

  it('a false relation the model does not ask for is no violation', async () => {
    const special = 'abstract part def Base { attribute m : Real default 0.0; constraint pos { m >= 1.0 } } part def A :> Base { attribute :>> m = 5.0; }';
    const apart = await verdictOf(`${special} part def B :> A; part b : B;`);
    expect(apart.verdict).toMatchObject({ violated: 0, onlyWhereGiven: 1, answers: { yes: 1, no: 0, undecided: 0 } });
    expect(apart.summary.warnings).toBe(0);
    // A special that keeps the default breaks it.
    expect((await verdictOf(`${special} part def B :> Base;`)).verdict).toMatchObject({ violated: 1 });
    // So does a special of a special's general that is concrete.
    expect((await verdictOf(special.replace('abstract ', ''))).verdict).toMatchObject({ violated: 1 });
    // And one whose own value breaks it.
    expect((await verdictOf(`${special} part def B :> Base { attribute :>> m = 0.5; }`)).verdict).toMatchObject({ violated: 1 });
    const tank = (hot: string): string => `part def Tank { attribute level : Real = 95.0; attribute hot : Real ${hot}; } part tank : Tank; requirement r { subject t : Tank; assume constraint { t.hot >= 5.0 } require constraint { t.level <= 90.0 } } satisfy r by tank;`;
    expect((await verdictOf(tank('= 1.0'))).verdict).toMatchObject({ violated: 0, notAsked: 1, answers: { no: 0, undecided: 1 } });
    expect((await verdictOf(tank('= 6.0'))).verdict).toMatchObject({ violated: 1, notAsked: 0 });
    expect((await verdictOf(tank(''))).verdict).toMatchObject({ violated: 0, answers: { yes: 0, no: 0 } });
    // In one part alone the assumption holds, and there it is broken.
    expect((await verdictOf(`${tank('default 1.0')} part warm : Tank { attribute :>> hot = 6.0; } satisfy r by warm;`)).verdict).toMatchObject({ violated: 1 });
  }, 60_000);

  it('and the analysis calls no design infeasible for one', async () => {
    const BASE = 'abstract part def Base { attribute m : Real default 0.0; constraint pos { m >= 1.0 } } part def A :> Base { attribute :>> m = 5.0; }';
    const of = async (body: string) => analysisReport((await loadModelText(P(body))).model!);
    const sound = await of(BASE);
    expect([sound.feasible, sound.violations.map((v) => v.answer)]).toEqual([true, ['undecided']]);
    const broken = await of(`${BASE} part def B :> Base;`);
    expect([broken.feasible, broken.violations.some((v) => v.answer === 'no')]).toEqual([false, true]);
  }, 60_000);

  it('what is not read at all is not judged', async () => {
    const TANK = 'part def Tank { attribute level : Real default 95.0; }';
    const unread = [
      'part def T { attribute level : Real = 95.0; constraint bad { level >= 90.0 } assert not bad; }',
      `${TANK} part tank : Tank; requirement r { subject t : Tank; require constraint { t.level >= 90.0 } } not satisfy r by tank;`,
      `${TANK} part def Plant { part tank : Tank { attribute :>> level = 5.0; } } part p : Plant; requirement def G { subject t : Tank; require constraint { t.level >= 90.0 } } requirement g : G;
       requirement whole { subject p : Plant; require g { subject t = p.tank; } } satisfy whole by p;`,
    ];
    for (const body of unread) {
      const { verdict, diagnostics } = await verdictOf(body);
      expect(verdict, body).toMatchObject({ violated: 0, notJudged: 1, answers: { no: 0, undecided: 1 } });
      expect(diagnostics.some((d) => d.answer === 'undecided'), body).toBe(true);
    }
  }, 60_000);

  it('nothing is answered over a file with errors', async () => {
    const report = await verdictOf('part def T { attribute m : Real = 1.0; constraint a { m >= 2.0 } } part x : ;');
    expect(report.ok).toBe(false);
    expect(report.verdict.answers).toMatchObject({ yes: 0, no: 0 });
  }, 60_000);
});
