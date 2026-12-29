/**
 * What an annotation is `about`: `@LinkBudget about l2 { … }` written in l1 is the budget of l2, not of l1 (SysML v2 7.27.2; with
 * no `about` it is of the element it is written in). The answers are worked out by hand from the sum and the capacity.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText as loadText } from '../../src/text/load';
import { linkBudgetReport } from '../../src/semantics/link-budgets';
import { linkFailureCensus } from '../../src/semantics/link-failures';

const loadModelText = (text: string) => loadText(text, { library: 'none' });
const T = 'SysproseVerification::LinkBudget';
const CAP = '{ attribute capacity = 1.0; attribute unit = "kB/s"; }';
const link = (name: string, body = '') => `connection ${name} connect a to b { ${body} }`;
const flow = (name: string, demand: number, on: string, about = '') =>
  `flow ${name} from a to b { @${T} ${about} { attribute demand = ${demand}; attribute unit = "kB/s"; } } allocate ${name} to ${on};`;

async function verdicts(text: string): Promise<Record<string, [string, string]>> {
  const { model } = await loadModelText(`package P { part a; part b; ${text} }`);
  return Object.fromEntries((await linkBudgetReport(model!)).rows.map((r) => [r.link, [r.verdict, r.detail]]));
}

describe('a budget is of what it is about', { timeout: 60_000 }, () => {
  it('and not of the link it is written in', async () => {
    const r = await verdicts(`${link('l2')} ${link('l1', `@${T} about l2 ${CAP}`)} ${flow('f', 5, 'l1')}`);
    expect(r['P::l1']![0]).toBe('no-budget');
    expect(r['P::l2']![1]).toContain('no-demand');
  });
  it.each([
    ['written in the other link', `${link('l2')} ${link('l1', `@${T} about l2 ${CAP}`)}`],
    ['written beside both', `${link('l2')} ${link('l1')} @${T} about l2 ${CAP}`],
    ['with the keyword', `${link('l2')} ${link('l1')} metadata ${T} about l2 ${CAP}`],
    ['about two links', `${link('l2')} ${link('l1')} @${T} about l1, l2 ${CAP}`],
    ['about the link it is in', `${link('l2', `@${T} about l2 ${CAP}`)}`],
  ])('%s: too much is refuted, enough is proved', async (_, links) => {
    expect((await verdicts(`${links} ${flow('f', 5, 'l2')}`))['P::l2']![0]).toBe('refuted');
    expect((await verdicts(`${links} ${flow('f', 0.5, 'l2')}`))['P::l2']![0]).toBe('proved');
  });
  it('a demand about another flow is not one of the flow it is written in', async () => {
    const r = await verdicts(`flow g from a to b; ${link('l1', `@${T} ${CAP}`)} ${flow('f', 5, 'l1', 'about g')}`);
    expect(r['P::l1']![0]).toBe('undecided');
    expect(r['P::l1']![1]).toContain('no demand carrier');
  });
  it('a name that names nothing is said, and no link is judged by it', async () => {
    const r = await verdicts(`${link('l2')} ${link('l1', `@${T} about nowhere ${CAP}`)} ${flow('f', 5, 'l1')}`);
    for (const l of ['P::l1', 'P::l2']) {
      expect(r[l]![0]).toBe('undecided');
      expect(r[l]![1]).toContain('`about nowhere` is unresolved');
    }
  });
  it('a capacity given by a name is looked up where it is written, which is not read elsewhere', async () => {
    // `bw` is 9 in P, where the annotation stands, and 1 in l2.
    const r = await verdicts(`attribute bw = 9.0; ${link('l2', 'attribute bw = 1.0;')} @${T} about l2 { attribute capacity = bw; attribute unit = "kB/s"; } ${flow('f', 5, 'l2')}`);
    expect(r['P::l2']![0]).toBe('undecided');
    expect(r['P::l2']![1]).toContain('by a name or a formula (`bw`)');
  });
  it('a failure is of the link it is about', async () => {
    const F = '@SysproseVerification::LinkFailure';
    const census = async (body: string) => linkFailureCensus((await loadModelText(`package P { part a; part b; ${body} }`)).model!, []);
    expect((await census(`${link('l2')} ${link('l1', `${F} about l2;`)}`)).events.map((e) => e.link.qualifiedName)).toEqual(['P::l2']);
    const lost = await census(`${link('l2')} ${link('l1', `${F} about nowhere;`)}`);
    expect(lost.events).toEqual([]);
    expect(lost.unread.map((u) => u.reason).join()).toContain('`about nowhere` is unresolved');
  });
});

describe('a `~` turns the directed features of its own port (7.12.3), and none of a port in it', { timeout: 60_000 }, () => {
  const said = async (second: string, ends: string): Promise<string[]> =>
    (await loadModelText(`package P { item def I; port def N { in item x : I; } port def D { port n : N; } port def D2 { port n : ~N; }
      part def A { port p : D; } part def B { port q : ${second}; } part a : A; part b : B; connection c connect ${ends}; }`))
      .report.diagnostics.filter((d) => d.code === 'validation/connection-compatibility').map((d) => d.message);
  it('so two inner ports that both take x in do not conform, and the finding says what the `~` does', async () => {
    const [m, ...more] = await said('~D', 'a.p.n to b.q.n');
    expect(more).toEqual([]);
    expect(m).toContain('`in x : I`');
    expect(m).toContain('The `~` of P::b::q turns its own directed features and not those of a port in it');
  });
  it('and with the `~` on the inner port they do', async () => expect(await said('D2', 'a.p.n to b.q.n')).toEqual([]));
  it('with no `~` around them nothing is said of one', async () => expect((await said('D', 'a.p.n to b.q.n')).join()).not.toContain('turns its own'));
});
