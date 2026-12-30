/**
 * What a walk may say for certain, and what it may not: a value another machine changes between two steps, a wait that a shorter
 * one always comes before, and a bare number beside a quantity that is not in SI. The right answers are worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { simulationReport } from '../../src/api/analytics';

const load = async (body: string) => {
  const { model } = await loadModelText(`package P { private import SI::*; private import ISQ::*; private import ScalarValues::*; item def E1; item def E2; item def E3; ${body} }`, { fileName: 'm.sysml' });
  return model!;
};
const of = async (body: string, pattern: string) => {
  const model = await load(body);
  const m = reachReport(model).machines.find((x) => x.machine.name === 'M')!;
  const names = (xs: readonly { name: string }[]): string => xs.map((x) => x.name).join(' ');
  return {
    answer: m.answer, why: m.whyUndecided?.reason ?? '', never: names(m.states.unreachable), dead: names(m.transitions.dead), reached: names(m.states.reachable),
    claim: behaviourReport(model, { machineId: m.machine.id, pattern: `scope=globally, ${pattern}` }).properties[0]!.claim,
  };
};

describe('a value that something beside the machine changes by an event between two steps that need none', () => {
  // M opens in s0, and goes on to s3 with no event. Between the two E1 may come and make q 2, and then E2: s2. Or neither may come.
  const m = (q = 'q', first = ''): string => `exhibit state M { entry; then ${first === '' ? 's0' : 'r'}; ${first} state s0; state s2; state s3; transition t0 first s0 then s3; transition t2 first s0 accept E2 if ${q} == 2 then s2; }`;
  const n = 'exhibit state N { entry; then n; state n; state n2 { entry assign q := 2; } transition tn first n accept E1 then n2; }';
  it.each([
    ['in the same part', `part h { attribute q : Integer := 0; ${m()} ${n} }`],
    ['in another part', `part w { attribute q : Integer := 0; ${n} } part h { ref w2 :> w; ${m('w.q')} }`],
    ['in a part of it', `part h { part w { attribute q : Integer := 0; ${n} } ${m('w.q')} }`],
    ['where M rests before', `part h { attribute q : Integer := 0; ${m('q', 'state r; transition tr first r accept E3 then s0;')} ${n} }`],
  ])('is not told: %s', async (_name, body) => {
    expect(await of(body, 'pattern=absence, p=state s2')).toMatchObject({ answer: 'undecided', never: '', dead: '', claim: 'inconclusive' });
  });
  it('and where nothing changes the value, the absence is told', async () => {
    expect(await of(`part h { attribute q : Integer := 0; ${m()} }`, 'pattern=absence, p=state s2')).toMatchObject({ answer: 'no', never: 's2', dead: 't2', claim: 'pass' });
  });
});

describe('a wait beside another', () => {
  const M = (t: string, q = ''): string => `state def M { ${q} entry; then c; state c; state d; state g; ${t} }`;
  it('that is shorter and has no guard is never over', async () => {
    const r = await of(M('transition t1 first c accept after 5 [s] then d; transition t2 first c accept after 6 [s] then g;'), 'pattern=absence, p=state g');
    expect(r).toMatchObject({ answer: 'no', never: 'g', dead: 't2', claim: 'pass' });
  });
  it('counts in the units written: 50 [s] is before 1 [min]', async () => {
    const r = await of(M('transition t1 first c accept after 1 [min] then d; transition t2 first c accept after 50 [s] then g;'), 'pattern=absence, p=state d');
    expect(r).toMatchObject({ answer: 'no', never: 'd', dead: 't1', claim: 'pass' });
  });
  it('out of the state around it is never over where that one is shorter', async () => {
    const r = await of('state def M { entry; then o; state o { entry; then i; state i; state j; transition ti first i accept after 6 [s] then j; } state d; transition tx first o accept after 5 [s] then d; }', 'pattern=absence, p=state d');
    expect(r).toMatchObject({ answer: 'no', never: 'j', dead: 'ti' });
  });
  it.each([
    ['one that may be guarded away', M('transition t1 first c accept after 5 [s] if x == 0 then d; transition t2 first c accept after 6 [s] then g;', 'attribute x : Integer := 0;')],
    ['one without a unit', M('transition t1 first c accept after 5 then d; transition t2 first c accept after 6 [s] then g;')],
    // j is entered after 4 s and left at the sixth, before its own 4 s are over.
    ['a longer one around two that add up', 'state def M { entry; then o; state o { entry; then i; state i; state j; state k; transition ti first i accept after 4 [s] then j; transition tj first j accept after 4 [s] then k; } state d; transition tx first o accept after 6 [s] then d; }'],
  ])('is no reason to say yes: %s', async (_name, body) => {
    const r = await of(body, 'pattern=absence, p=state d');
    expect(r.answer).toBe('undecided');
    expect(r.why).toContain('has no clock');
  });
  it.each([
    ['a chain of waits', M('transition t1 first c accept after 5 [s] then d; transition t2 first d accept after 6 [s] then g;')],
    ['two of one length', M('transition t1 first c accept after 5 [s] then d; transition t2 first c accept after 5 [s] then g;')],
    ['an event beside a wait', M('transition t1 first c accept E1 then d; transition t2 first c accept after 6 [s] then g;')],
  ])('and yes is said where nothing cuts one short: %s', async (_name, body) => {
    expect((await of(body, 'pattern=absence, p=state g')).answer).toBe('yes');
  });
});

describe('a bare number beside a quantity that is not in SI, in a machine', () => {
  const h = (at: string, guard: string, does = ''): string => `part h { ${at} exhibit state M { entry; then a; state a; state z; state y; transition tz first a if ${guard} ${does} then z; transition ty first a if not (${guard}) then y; } }`;
  const X = 'attribute x : LengthValue = 100 [cm];';
  it.each([
    ['its own value', h(X, 'x > 50')],
    ['the value of a part', h(`part p { ${X} }`, 'p.x > 50')],
    ['by its type', `part def H { ${X} } ${h('', 'x > 50').replace('part h', 'part h : H')}`],
    ['worked out from another', h('attribute d : LengthValue = 70 [cm]; attribute x : LengthValue = d;', 'x > 50')],
    ['bound to another', h('attribute d : LengthValue = 70 [cm]; attribute x : LengthValue; bind x = d;', 'x > 50')],
    ['minutes', h('attribute x : TimeValue = 2 [min];', 'x > 1')],
    ['added to it', h(X.replace('=', ':='), 'true', 'do assign x := x + 1')],
    ['given to it', h(X.replace('=', ':='), 'true', 'do assign x := 5')],
  ])('is not told: %s', async (_name, body) => {
    const r = await of(body, `pattern=absence, p=${body.includes('p.x') ? 'p.x' : 'x'} > 50`);
    expect(r).toMatchObject({ answer: 'undecided', claim: 'inconclusive' });
    expect(r.reached).not.toMatch(/[zy]/);
  });
  it.each([
    ['a number with its unit', h(X, 'x > 50 [cm]')],
    ['zero', h(X, 'x > 0')],
    ['another quantity', h(`${X} attribute w : LengthValue = 50 [cm];`, 'x > w')],
    ['a ratio', h(`${X} attribute w : LengthValue = 50 [cm];`, 'x / w > 1')],
    ['metres', h('attribute x : LengthValue = 100 [m];', 'x > 50')],
    ['twice it, a unit of its own', h(X.replace('=', ':='), 'true', 'do assign x := x * 2 + 5 [cm]')],
  ])('and is told where it says one thing: %s', async (_name, body) => {
    expect(await of(body, 'pattern=absence, p=state y')).toMatchObject({ answer: 'no', reached: 'a z', never: 'y' });
  });
});

describe('what a simulation says of its numbers', () => {
  const body = 'part h { attribute big : Integer := 9007199254740992; attribute part3 : Real := 1.0; exhibit state M { entry; then c; state c; state d; transition t1 first c accept after 1 [min] do assign big := big + 1 then d; state e; transition t2 first c accept E1 do assign part3 := part3 / 3 then e; transition t3 first e accept after 50 [s] do assign big := big + 1 then d; } }';
  it('says how long a step of its clock is, and every digit of a number JSON would round', async () => {
    const { trace } = simulationReport(await load(body));
    expect(trace!.clockStep).toBe('10 [s]');
    expect(trace!.samples.at(-1)!.exact).toEqual({ big: '9007199254740993', part3: '1/3' });
    expect(trace!.samples[0]!.exact).toBeUndefined();
  });
  it('and no length where the waits write no unit', async () => {
    const { trace } = simulationReport(await load(body.replace('1 [min]', '6').replace('50 [s]', '5')));
    expect(trace).not.toHaveProperty('clockStep');
  });
});
