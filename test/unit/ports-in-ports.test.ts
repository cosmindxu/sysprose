/** `icd`, `exchange-allocation` and `function-port-allocation`: a port carries what the ports in it carry (SysML §7.12.1). */
import { answerCounts } from '@semantics/answer';
import { describe, expect, it } from 'vitest';
import { icdLines, icdReport } from '../../src/semantics/icd';
import { loadModelText } from '../../src/text/load';
import { validate } from '../../src/validation/validate';

const load = async (body: string) => (await loadModelText(`package M { item def F; item def G; ${body} }`)).model!;
/** `f` from `from` to `to`, over a connection of a.p and b.q. */
const joined = async (defs: string, p: string, q: string, from = 'a.p.i.x', to = 'b.q.i.x') => {
  const model = await load(`${defs} part a { port p : ${p}; } part b { port q : ${q}; } connection k connect a.p to b.q; flow f of F from ${from} to ${to}; allocate f to k;`);
  const row = icdReport(model).rows[0]!;
  return { row, items: row.items.map((i) => `${i.item} ${i.direction}`), rules: validate(model).filter((d) => d.ruleId === 'exchange-allocation').map((d) => d.severity) };
};
const OUT = 'port def I { out item x : F; }';
const IN = 'port def I { in item x : F; }';

describe('a flow by a port in a port', () => {
  it('is carried, beside another item of the port around it', async () => {
    const r = await joined(`${OUT} port def O { out item z : G; port i : I; } port def Q { in item z : G; port i : ~I; }`, 'O', 'Q');
    expect(r.row.status).toBe('CONSISTENT');
    expect(r.items).toEqual(['z A->B', 'i.x A->B']);
    expect(r.rules).toEqual([]);
  });
  it('is not where it goes the other way, though the port around has no item', async () => {
    const r = await joined(`${IN} port def O { port i : I; } port def Q { port i : ~I; }`, 'O', 'Q');
    expect(r.row.status).toBe('UNCARRIED');
    expect(r.items).toEqual(['i.x B->A']);
    expect(r.rules).toContain('warning');
  });
  it('is not where no port in the port has the item', async () => {
    const r = await joined('port def I { out item x : G; } port def O { port i : I; } port def Q { port i : ~I; } port def Z { port i : I2; } port def I2 { out item y : F; }', 'O', 'Q', 'a.p', 'b.q');
    expect(r.row.status).toBe('UNCARRIED');
    expect(r.row.findings[0]).toContain('it carries out i.x');
  });
  it('is read two ports down, each `~` on the port turned once', async () => {
    const r = await joined(`${OUT} port def N { port i : ~I; } port def O { port n : N; } port def N2 { port i : I; } port def Q { port n : N2; }`, 'Q', 'O', 'a.p.n.i.x', 'b.q.n.i.x');
    expect(r.items).toEqual(['n.i.x A->B']);
    expect(r.row.status).toBe('CONSISTENT');
  });
  it('is not judged where a `~` stands on the port around, which the standard leaves open', async () => {
    const r = await joined(`${OUT} port def O { port i : I; }`, 'O', '~O');
    expect(r.row.status).toBe('UNJUDGED');
    expect(r.rules).toEqual(['info']);
    expect(r.row.undecided!.join()).toContain('i.x');
    expect(r.items).toEqual(['i.x A->B']);
  });
  it('goes both ways as `inout`, whatever stands around', async () => {
    const r = await joined('port def I { inout item x : F; } port def O { port i : I; }', 'O', '~O');
    expect(r.row.status).toBe('CONSISTENT');
    expect(r.row.undecided).toBeUndefined();
  });
});

it('the lines say what is not decided', async () => {
  const { row } = await joined(`${OUT} port def O { port i : I; }`, 'O', '~O');
  const lines = icdLines({ rows: [row], unallocated: [], answers: answerCounts('icd', [row]), verdict: { uncarried: 0, unallocated: 0, exitCode: 0 } }, 'm');
  expect(lines.filter((l) => l.trimStart().startsWith('?')).length).toBe(2);
});

it('a parameter is carried by a port in the port it is allocated to', async () => {
  const model = await load(`${OUT} port def O { out item z : G; port i : I; } action def A { out item r : F; } part a { port p : O; perform action act : A; } allocate a.act.r to a.p;`);
  expect(validate(model).filter((d) => d.ruleId === 'function-port-allocation')).toEqual([]);
});

it('a port with one of its own definition in it is read to an end', async () => {
  const r = await joined('port def O { out item x : F; port i : O; } port def Q { in item x : F; }', 'O', 'Q', 'a.p.x', 'b.q.x');
  expect(r.row.status).toBe('CONSISTENT');
});

it('`check` and `icd` say the same of the direction of a flow\'s end', async () => {
  const said = async (parts: string, flow = 'from a.p.i.x to b.q.i.x'): Promise<string[]> =>
    validate(await load(`${OUT} port def J { in item x : F; } port def O { port i : I; } port def N { port i : ~I; } port def T { port i : J; } ${parts} flow f of F ${flow};`)).filter((d) => d.ruleId === 'flow-end-compatibility').map((d) => /`(in|out)`/.exec(d.message)![1]!);
  // A `~` around the port that has it: not decided, so no warning.
  expect(await said('part a { port p : O; } part b { port q : ~O; }')).toEqual([]);
  expect(await said('part a { port p : ~O; } part b { port q : N; }')).toEqual([]);
  // None around: as it is written, its own `~` counted.
  expect(await said('part a { port p : O; } part b { port q : O; }')).toEqual(['out']);
  expect(await said('part a { port p : N; } part b { port q : T; }')).toEqual(['in']);
  expect(await said('part a { port p : O; } part b { port q : N; }')).toEqual([]);
  // One level down in a part, and a port of its own.
  expect(await said('part a { port p : O; } part c { part b { port q : ~O; } }', 'from a.p.i.x to c.b.q.i.x')).toEqual([]);
  expect(await said('part a { port p : I; } part b { port q : I; }', 'from a.p.x to b.q.x')).toEqual(['out']);
  expect(await said('part a { port p : I; } part b { port q : ~I; }', 'from a.p.x to b.q.x')).toEqual([]);
});
