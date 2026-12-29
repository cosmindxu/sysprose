/**
 * `links --budget`: which exchanges are on a link in which instance of its owner. `allocate f to n1.l;` puts f on n1's
 * link and not on n2's, and what is written in a usage or a specialisation is there alone; what is allocated to the type's
 * own link is in every one. A demand whose instance the path does not tell is never lost: it is counted where it could
 * matter, or the row says why there is no verdict.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText as loadText } from '../../src/text/load';
import { serializeElement } from '../../src/text/serializer';
import { linkBudgetReport, type LinkBudgetReport } from '../../src/semantics/link-budgets';

/** Without the library, which takes most of a load's time and which nothing here names. */
const loadModelText = (text: string) => loadText(text, { library: 'none' });
const C = '@SysproseVerification::LinkBudget';
const flow = (n: string, d: number | string) => `flow ${n} from a.p1 to b.p2 { ${C} { attribute demand = ${d}; } }`;
const link = (cap: number | string, name = 'l') => `connection ${name} connect a.p1 to b.p2 { ${C} { attribute capacity = ${cap}; attribute unit = "kbit/s"; } }`;
const net = (body = '', cap: number | string = 20) => `part def Net { part a : A; part b : B; ${link(cap)} ${body} }`;
const HEAD = 'part def A { port p1; } part def B { port p2; } part a : A; part b : B;';

async function budget(text: string): Promise<LinkBudgetReport> {
  const { model, report } = await loadModelText(`package P { ${HEAD} ${text} }`);
  expect(report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)).toEqual([]);
  const r = await linkBudgetReport(model!);
  // The saved file says the same.
  const saved = model!.roots().filter((x) => x.attrs.isLibrary !== true).map((x) => serializeElement(model!, x.id, 0)).join('\n');
  const again = await linkBudgetReport((await loadModelText(saved)).model!);
  // It says it by `n1.l` where the text had `n1::l`.
  const said = (d: string): string => d.replace(/; (?:`[^`]*` read as `[^`]*`(?:, )?)+$/, '');
  expect(again.rows.map((x) => [x.link, x.verdict, x.sum, x.detail])).toEqual(r.rows.map((x) => [x.link, x.verdict, x.sum, said(x.detail)]));
  return r;
}
const row = async (text: string, name = 'P::Net::l') => (await budget(text)).rows.find((r) => r.link === name)!;

describe('links --budget: an exchange is on the link of the instance it is allocated in', { timeout: 60_000 }, () => {
  const PROVED: [string, string][] = [
    ['two usages, a path to each', `${net()} part n1 : Net; part n2 : Net; ${flow('f', 12)} ${flow('g', 12)} allocate f to n1.l; allocate g to n2.l;`],
    ['written with `::`', `${net()} part n1 : Net; part n2 : Net; ${flow('f', 12)} ${flow('g', 12)} allocate f to n1::l; allocate g to P::n2::l;`],
    ['added in each usage, beside one of the type', `${net(`${flow('f0', 3)} allocate f0 to l;`)} part u0 : Net { ${flow('g', 12)} allocate g to l; } part u1 : Net { ${flow('g', 12)} allocate g to l; }`],
    ['added in two specialisations', `${net(`${flow('f0', 3)} allocate f0 to l;`)} part def D0 :> Net { ${flow('g', 12)} allocate g to l; } part def D1 :> Net { ${flow('h', 12)} allocate h to l; } part u0 : D0; part u1 : D1;`],
    ['one of the two usages adds nothing', `${net(`${flow('f0', 8)} allocate f0 to l;`)} part u0 : Net { ${flow('g', 12)} allocate g to l; } part u1 : Net;`],
    ['usages of a definition that holds both', `${net()} part def Sys { part n1 : Net; part n2 : Net; ${flow('f', 12)} ${flow('g', 12)} allocate f to n1.l; allocate g to n2.l; } part s : Sys;`],
    ['the holding definition has no usage', `${net()} part def Sys { part n1 : Net; part n2 : Net; ${flow('f', 12)} ${flow('g', 12)} allocate f to n1.l; allocate g to n2.l; }`],
    ['a path of two steps, each written in the one before', `${net()} part s { part n1 : Net; part n2 : Net; } ${flow('f', 12)} ${flow('g', 12)} allocate f to s.n1.l; allocate g to s.n2.l;`],
    ['the same exchange to both', `${net()} part n1 : Net; part n2 : Net; ${flow('f', 12)} allocate f to n1.l; allocate f to n2.l;`],
    ['a capacity each redefines, a path to each', `part def Net { part a : A; part b : B; attribute bw default 1; ${link('bw * 1.0')} } part n1 : Net { attribute :>> bw = 12; } part n2 : Net { attribute :>> bw = 13; } ${flow('f', 12)} ${flow('g', 13)} allocate f to n1.l; allocate g to n2.l;`],
    ['a path through an inherited part, all of them together within it', `${net()} part def Sys { part n : Net; } part s1 : Sys; part s2 : Sys; ${flow('f', 10)} ${flow('g', 10)} allocate f to s1.n.l; allocate g to s2.n.l;`],
  ];
  for (const [what, text] of PROVED) {
    it(`${what}: each instance holds its own, proved`, async () => {
      const r = await budget(text);
      expect(r.rows.map((x) => [x.link, x.verdict])).toEqual([['P::Net::l', 'proved']]);
      expect(r.verdict.exitCode).toBe(0);
    });
  }

  const REFUTED: [string, string, number][] = [
    ['two on one usage', `${net()} part n1 : Net; part n2 : Net; ${flow('f', 12)} ${flow('g', 12)} ${flow('h', 1)} allocate f to n1.l; allocate g to n1.l; allocate h to n2.l;`, 24],
    ['the type\'s and the usage\'s', `${net(`${flow('f0', 9)} allocate f0 to l;`)} part u0 : Net { ${flow('g', 12)} allocate g to l; } part u1 : Net;`, 21],
    ['to the type\'s own link, from outside', `${net()} part n1 : Net; ${flow('f', 12)} ${flow('g', 12)} allocate f to Net::l; allocate g to Net::l;`, 24],
    ['to the type\'s own link and to one usage\'s', `${net()} part n1 : Net; part n2 : Net; ${flow('f', 12)} ${flow('g', 12)} allocate f to Net::l; allocate g to n2.l;`, 24],
    ['a specialisation\'s and its usage\'s', `${net()} part def D :> Net { ${flow('f', 12)} allocate f to l; } part u : D { ${flow('g', 12)} allocate g to l; }`, 24],
    ['a usage\'s and those of one that subsets it', `${net()} part n1 : Net; part n2 :> n1; ${flow('f', 12)} ${flow('g', 12)} allocate f to n1.l; allocate g to n2.l;`, 24],
    ['both usages, in a definition with no usage', `${net()} part def Sys { part n1 : Net; ${flow('f', 12)} ${flow('g', 12)} allocate f to n1.l; allocate g to n1.l; }`, 24],
    ['a path through an inherited part, over it alone', `${net()} part def Sys { part n : Net; } part s1 : Sys; part s2 : Sys; ${flow('f', 21)} ${flow('g', 1)} allocate f to s1.n.l; allocate g to s2.n.l;`, 21],
    ['two by one path through an inherited part', `${net()} part def Sys { part n : Net; } part s1 : Sys; part s2 : Sys; ${flow('f', 12)} ${flow('g', 12)} allocate f to s1.n.l; allocate g to s1.n.l;`, 24],
    ['a link of a usage and one that subsets it', `part net { part a : A; part b : B; ${link(20)} ${flow('f', 12)} allocate f to l; } part more :> net { ${flow('g', 12)} allocate g to l; }`, 24],
  ];
  for (const [what, text, sum] of REFUTED) {
    it(`${what}: a real overload is not lost`, async () => {
      const r = await budget(text);
      expect(r.rows.map((x) => [x.verdict, x.sum])).toEqual([['refuted', sum]]);
      expect(r.verdict.exitCode).toBe(1);
    });
  }

  it('an instance nothing is allocated in is named, and takes no other instance\'s verdict away', async () => {
    const one = await budget(`${net()} part n1 : Net; part n2 : Net; ${flow('f', 12)} allocate f to n1.l;`);
    expect(one.rows[0]).toMatchObject({ verdict: 'proved', sum: 12 });
    expect(one.rows[0]!.detail).toMatch(/P::n1.*nothing is allocated to it in P::n2/);
    expect(one.verdict.exitCode).toBe(0);
    const over = await budget(`${net()} part n1 : Net; part n2 : Net; ${flow('f', 21)} allocate f to n1.l;`);
    expect(over.rows[0]).toMatchObject({ verdict: 'refuted', sum: 21 });
    // No demand in any of them: no pass, as a link with no exchange at all.
    const none = await budget(`${net()} part n1 : Net; part n2 : Net;`);
    expect(none.rows[0]!.verdict).toBe('undecided');
    expect(none.rows[0]!.detail).toMatch(/^no-demand/);
    expect(none.verdict.exitCode).toBe(2);
  });

  it('a link that redefines another has what the other carries, in its owner', async () => {
    const text = (cap: number) => `${net(`${flow('f0', 9)} allocate f0 to l;`)} part u : Net { connection :>> l { ${C} { attribute capacity = ${cap}; attribute unit = "kbit/s"; } } ${flow('g', 3)} allocate g to u.l; }`;
    for (const [cap, verdict] of [[11, 'refuted'], [12, 'proved']] as const) {
      const r = (await budget(text(cap))).rows.find((x) => x.link !== 'P::Net::l')!;
      expect([r.verdict, r.sum]).toEqual([verdict, 12]);
    }
  });

  it('what is allocated to a redefinition with no budget of its own is on the link it redefines, there', async () => {
    const text = (d: number) => `${net(`${flow('f0', 9)} allocate f0 to l;`)} part u : Net { connection l :>> Net::l; ${flow('g', d)} allocate g to u.l; } part v : Net;`;
    expect((await row(text(11))).verdict).toBe('proved');
    expect((await row(text(12)))).toMatchObject({ verdict: 'refuted', sum: 21 });
  });

  it('an exchange a variant adds is on the link of that variant alone', async () => {
    const text = (d: number) => `${net(`${flow('f0', 3)} allocate f0 to l;`)} part sys { variation part n : Net { variant part hi : Net { ${flow('g', d)} allocate g to l; } variant part lo : Net { ${flow('h', 12)} allocate h to l; } } part other : Net { ${flow('k', 12)} allocate k to l; } }`;
    expect((await row(text(12))).verdict).toBe('proved');
    expect((await row(text(18))).verdict).toBe('refuted');
  });
});

describe('links --budget: one instance by two names (§7.13.3, KerML 7.3.4.4, 7.3.4.5)', { timeout: 60_000 }, () => {
  const TWO = `${flow('f', 12)} ${flow('g', 12)}`;
  const SYS = 'part def Sys { part n : Net; }';
  const SAME: [string, string][] = [
    ['`= n1`', `part n1 : Net; ref part r : Net = n1; ${TWO} allocate f to n1.l; allocate g to r.l;`],
    ['`= n1`, declared before it', `ref part r : Net = n1; part n1 : Net; ${TWO} allocate g to r.l; allocate f to n1.l;`],
    ['a default nothing overrides', `part n1 : Net; ref part r : Net default n1; ${TWO} allocate f to n1.l; allocate g to r.l;`],
    ['`bind`', `part n1 : Net; ref part r : Net; bind r = n1; ${TWO} allocate f to n1.l; allocate g to r.l;`],
    ['`bind`, the other way round', `part n1 : Net; ref part r : Net; bind n1 = r; ${TWO} allocate f to n1.l; allocate g to r.l;`],
    ['`:> n1`', `part n1 : Net; ref part r :> n1; ${TWO} allocate f to n1.l; allocate g to r.l;`],
    ['`::> n1`', `part n1 : Net; ref part r ::> n1; ${TWO} allocate f to n1.l; allocate g to r.l;`],
    ['two references to it', `part n1 : Net; ref part r : Net = n1; ref part q : Net = n1; ${TWO} allocate f to q.l; allocate g to r.l;`],
    ['a reference to a reference', `part n1 : Net; ref part r : Net = n1; ref part q : Net = r; ${TWO} allocate f to q.l; allocate g to n1.l;`],
    ['a reference to a part of a part', `part s { part n1 : Net; } ref part r : Net = s.n1; ${TWO} allocate f to s.n1.l; allocate g to r.l;`],
    ['a reference to an inherited part', `${SYS} part s : Sys; ref part r : Net = s.n; ${TWO} allocate f to s.n.l; allocate g to r.l;`],
    ['a reference to the part around it', `${SYS} part s : Sys; ref part t : Sys = s; ${TWO} allocate f to s.n.l; allocate g to t.n.l;`],
    ['one that subsets the part around it', `${SYS} part s : Sys; ref part t :> s; ${TWO} allocate f to s.n.l; allocate g to t.n.l;`],
    ['all inside a definition', `part def Top { part n1 : Net; ref part r : Net = n1; ${TWO} allocate f to n1.l; allocate g to r.l; } part t : Top;`],
    ['the value given where it is redefined', `part def User { ref part r : Net; } part n1 : Net; part u : User { ref part :>> r = n1; } ${TWO} allocate f to n1.l; allocate g to u.r.l;`],
    ['a redefinition of another name', `${SYS} part def Sub :> Sys { part m :>> n; ${flow('g', 12)} allocate g to m.l; } part s : Sub; ${flow('f', 12)} allocate f to s.m.l;`],
    ['an inherited part, from the type and from the usage', `part def Sys { part n : Net; ${flow('f', 12)} allocate f to n.l; } part s : Sys { ${flow('g', 12)} allocate g to n.l; }`],
    ['a path and its spelling from the package', `${SYS} part s1 : Sys; part s2 : Sys; ${TWO} allocate f to s1.n.l; allocate g to P::s1.n.l;`],
    ['inside the part and by a path to it', `${SYS} part s1 : Sys { ${flow('f', 12)} allocate f to n.l; } part s2 : Sys; ${flow('g', 12)} allocate g to s1.n.l;`],
  ];
  for (const [what, text] of SAME) {
    it(`${what}: what is allocated by either is on it`, async () => {
      expect((await budget(`${net()} ${text}`)).rows.map((x) => [x.verdict, x.sum])).toEqual([['refuted', 24]]);
    });
  }

  const APART: [string, string][] = [
    ['an inherited part of two usages', `${SYS} part s1 : Sys; part s2 : Sys; ${TWO} allocate f to s1.n.l; allocate g to s2.n.l;`],
    ['one path text, written in each usage', `${SYS} part s1 : Sys { ${flow('h', 12)} allocate h to n.l; } part s2 : Sys { ${flow('k', 12)} allocate k to n.l; }`],
    ['one path text, in two definitions', `${SYS} part def X { part s : Sys; ${flow('f', 12)} allocate f to s.n.l; } part def Y { part s : Sys; ${flow('g', 12)} allocate g to s.n.l; } part x : X; part y : Y;`],
    ['three levels', `${SYS} part def Top { part s : Sys; } part t1 : Top; part t2 : Top; ${TWO} allocate f to t1.s.n.l; allocate g to t2.s.n.l;`],
    ['references to two of them', `part n1 : Net; part n2 : Net; ref part r : Net = n1; ref part q : Net = n2; ${TWO} allocate f to r.l; allocate g to q.l;`],
  ];
  for (const [what, text] of APART) {
    it(`${what}: two instances, each with its own`, async () => {
      expect((await budget(`${net()} ${text}`)).rows.map((x) => [x.verdict, x.sum])).toEqual([['proved', 12]]);
    });
  }

  it('a part there are none of carries nothing, and is no overload', async () => {
    expect((await row(`${net()} part n : Net [0]; ${flow('f', 30)} allocate f to n.l;`)).verdict).toBe('undecided');
  });

  const MAY_BE: [string, string][] = [
    ['a reference nothing is said of', 'part n1 : Net; ref part r : Net; F allocate f to n1.l; allocate g to r.l;'],
    ['a reference to a reference nothing is said of', 'part n1 : Net; ref part q : Net; ref part r : Net = q; F allocate f to n1.l; allocate g to r.l;'],
    ['an initial value, which may change', 'part n1 : Net; ref part r : Net := n1; F allocate f to n1.l; allocate g to r.l;'],
    ['one of several', 'part ns : Net [2]; F allocate f to ns.l; allocate g to ns.l;'],
    ['one of several, and one that is among them', 'part ns : Net [2]; part n1 : Net :> ns; F allocate f to ns.l; allocate g to n1.l;'],
  ];
  for (const [what, text] of MAY_BE) {
    it(`${what}: over the capacity only if it is the same one, no verdict; within it with both, proved; alone over it, refuted`, async () => {
      const at = (f: number, g: number) => row(`${net()} ${text.replace(' F ', ` ${flow('f', f)} ${flow('g', g)} `)}`);
      const r = await at(12, 12);
      expect(r.verdict).toBe('undecided');
      expect(r.detail).toMatch(/may be the same|may or may not/);
      expect((await at(10, 10)).verdict).toBe('proved');
      expect((await at(1, 21)).verdict).toBe('refuted');
      expect((await at(21, 1)).verdict).toBe('refuted');
    });
  }
});

describe('links --budget: a link that subsets another is one of its values (KerML 7.3.4.5)', { timeout: 60_000 }, () => {
  const two = (cap: number, k: string, l = '', d = 12) => `part def Net { part a : A; part b : B; connection l ${l} connect a.p1 to b.p2 { ${C} { attribute capacity = 20; attribute unit = "kbit/s"; } }
    ${k.replace('#', `{ ${C} { attribute capacity = ${cap}; attribute unit = "kbit/s"; } }`)} } part n1 : Net; ${flow('f', d)} ${flow('g', d)} allocate f to n1.l; allocate g to n1.k;`;
  it('with a budget of its own: both hold what is allocated to either', async () => {
    const at = async (cap: number, d: number) => (await budget(two(cap, 'connection k :> l #', '', d))).rows.map((r) => [r.link, r.verdict, r.sum]);
    expect(await at(30, 12)).toEqual([['P::Net::l', 'refuted', 24], ['P::Net::k', 'proved', 24]]);
    expect(await at(15, 10)).toEqual([['P::Net::l', 'proved', 20], ['P::Net::k', 'refuted', 20]]);
  });
  it('with none, or in a specialisation', async () => {
    expect((await row(two(0, 'connection k :> l;'))).verdict).toBe('refuted');
    expect((await row(`${net()} part def Sub :> Net { connection k :> l; } part n1 : Sub; ${flow('f', 12)} ${flow('g', 12)} allocate f to n1.l; allocate g to n1.k;`))).toMatchObject({ verdict: 'refuted', sum: 24 });
  });
  it('one of several links: over only if both are on it, no verdict', async () => {
    const r = await row(two(20, 'connection k :> l #', '[2]'));
    expect(r.verdict).toBe('undecided');
    expect((await row(two(20, 'connection k :> l #', '[2]', 10))).verdict).toBe('proved');
  });
});

describe('links --budget: a demand that is not one amount to add is not added', { timeout: 60_000 }, () => {
  const at = (flows: string, body: string) => row(`${net()} part n1 : Net; ${flows} ${body}`);
  it('`flow f [3]`: how many exchanges the demand is of is not said', async () => {
    const f = (n: string, d: number) => flow('f', d).replace('flow f', `flow f ${n}`);
    const r = await at(f('[3]', 7), 'allocate f to n1.l;');
    expect(r.verdict).toBe('undecided');
    expect(r.detail).toMatch(/P::f.*\[3\]/);
    expect((await at(f('[*]', 7), 'allocate f to n1.l;')).verdict).toBe('undecided');
    // Over it with one of them, it is over it with three.
    expect((await at(f('[3]', 21), 'allocate f to n1.l;')).verdict).toBe('refuted');
    expect((await at(f('[1]', 7), 'allocate f to n1.l;')).verdict).toBe('proved');
    // There may be none of it: no more than the capacity either way.
    expect((await at(f('[0..1]', 7), 'allocate f to n1.l;')).verdict).toBe('proved');
    expect((await at(f('[0..1]', 21), 'allocate f to n1.l;')).verdict).toBe('undecided');
  });
  it('a negative demand gives no room to another', async () => {
    const r = await at(`${flow('f', 30)} ${flow('g', -15)}`, 'allocate f to n1.l; allocate g to n1.l;');
    expect(r.verdict).toBe('undecided');
    expect(r.detail).toMatch(/P::g.*negative/);
    expect((await at(flow('f', -5), 'allocate f to n1.l;')).verdict).toBe('undecided');
    expect((await at(`${flow('f', 30)} ${flow('g', -5)}`, 'allocate f to n1.l; allocate g to n1.l;')).verdict).toBe('refuted');
    expect((await at(`attribute d = -15; ${flow('f', 30)} ${flow('g', 'd * 1.0')}`, 'allocate f to n1.l; allocate g to n1.l;')).verdict).toBe('undecided');
  });
});

describe('links --budget: an allocation written twice is of one exchange', { timeout: 60_000 }, () => {
  const TWICE: [string, string][] = [
    ['side by side', `${flow('f', 12)} allocate f to l; allocate f to l;`],
    ['one named', `${flow('f', 12)} allocate f to l; allocation again allocate f to l;`],
    ['three times', `${flow('f', 12)} allocate f to l; allocate f to l; allocate f to l;`],
    ['beside another exchange', `${flow('f', 12)} ${flow('g', 8)} allocate f to l; allocate g to l; allocate f to l;`],
  ];
  for (const [what, body] of TWICE) {
    it(what, async () => {
      expect((await row(`${net(body)} part n : Net;`)).verdict).toBe('proved');
    });
  }
  it('in the type and from outside, by a path to an instance, and in a usage', async () => {
    for (const extra of ['allocate Net::f to Net::l;', 'allocate Net::f to n.l;']) expect((await row(`${net(`${flow('f', 12)} allocate f to l;`)} part n : Net; ${extra}`)).verdict).toBe('proved');
    expect((await row(`${net(`${flow('f', 12)} allocate f to l;`)} part n : Net { allocate f to l; }`)).verdict).toBe('proved');
  });
  it('two exchanges of one demand are two', async () => {
    expect(await row(`${net(`${flow('f', 12)} ${flow('g', 12)} allocate f to l; allocate g to l;`)} part n : Net;`)).toMatchObject({ verdict: 'refuted', sum: 24 });
  });
});

describe('links --budget: a demand equal to the capacity in an instance is within it', { timeout: 60_000 }, () => {
  const at = (cell: string, bw: string, d: number | string, more = '', declared = 'bw default 30') => `part def Net { part a : A; part b : B; attribute ${declared}; ${more} ${link(cell)} ${flow('f', d)} allocate f to l; } part u : Net { attribute :>> bw = ${bw}; }`;
  const EQUAL: [string, string][] = [
    ['`bw * 1.0`', at('bw * 1.0', '6', 6)],
    ['`2 * bw`', at('2 * bw', '3', 6)],
    ['`bw - 3`', at('bw - 3', '9', 6)],
    ['`bw + 0.0`', at('bw + 0.0', '6', 6)],
    ['a decimal', at('bw * 1.0', '0.3', 0.3)],
    ['a tenth and two tenths', at('bw + 0.2', '0.1', 0.3)],
    ['a demand that reads one too', at('bw * 1.0', '6', 'bw * 1.0')],
    ['two capacities read', at('bw + c', '4', 6, 'attribute c default 2;')],
  ];
  for (const [what, text] of EQUAL) {
    it(`${what}: proved`, async () => {
      expect((await row(text)).verdict).toBe('proved');
    });
  }
  it('and a hair over it is not', async () => {
    expect((await row(at('bw * 1.0', '6', 6.001))).verdict).toBe('refuted');
    expect((await row(at('bw + 0.2', '0.1', 0.30001))).verdict).toBe('refuted');
  });
});

describe('links --budget: a flow has instances as a link has', { timeout: 60_000 }, () => {
  const ctl = (d: number | string, more = '') => `part def Ctl { part a : A; part b : B; ${more} ${flow('h', d)} }`;
  const at = async (text: string) => { const r = await row(`${text} part n1 : Net;`); return [r.verdict, r.sum]; };
  const BOTH = 'allocate c1.h to l; allocate c2.h to l;';

  const TWO: [string, string][] = [
    ['two parts, a path to each', `${ctl(12)} ${net(`part c1 : Ctl; part c2 : Ctl; ${BOTH}`)}`],
    ['written with `::`', `${ctl(12)} ${net('part c1 : Ctl; part c2 : Ctl; allocate c1::h to l; allocate c2::h to l;')}`],
    ['a part and one of a specialisation', `${ctl(12)} part def Sub :> Ctl; ${net(`part c1 : Ctl; part c2 : Sub; ${BOTH}`)}`],
    ['allocated from inside each of them', `${net()} part def Ctl { part a : A; part b : B; ref part n : Net; ${flow('h', 12)} allocate h to n.l; } part x1 : Ctl { ref part :>> n = n1; } part x2 : Ctl { ref part :>> n = n1; }`],
    ['by a path of two steps', `${ctl(12)} part def Box { part c : Ctl; } ${net('part b1 : Box; part b2 : Box; allocate b1.c.h to l; allocate b2.c.h to l;')}`],
    ['from the package', `${ctl(12)} ${net()} part c1 : Ctl; part c2 : Ctl; allocate c1.h to n1.l; allocate c2.h to n1.l;`],
    ['a part of two, all of them from inside it', `${net(`part c [2] { part a : A; part b : B; ${flow('h', 12)} allocate h to l; }`)}`],
  ];
  for (const [what, text] of TWO) it(`${what}: two flows, 24`, async () => expect(await at(text)).toEqual(['refuted', 24]));

  const ONE: [string, string][] = [
    ['the same path twice', `${ctl(12)} ${net('part c1 : Ctl; allocate c1.h to l; allocate c1.h to l;')}`],
    ['`= c1`', `${ctl(12)} ${net('part c1 : Ctl; ref part c2 : Ctl = c1; allocate c1.h to l; allocate c2.h to l;')}`],
    ['`bind`', `${ctl(12)} ${net('part c1 : Ctl; ref part c2 : Ctl; bind c2 = c1; allocate c1.h to l; allocate c2.h to l;')}`],
    ['`:> c1`', `${ctl(12)} ${net('part c1 : Ctl; ref part c2 :> c1; allocate c1.h to l; allocate c2.h to l;')}`],
    ['`::> c1`', `${ctl(12)} ${net('part c1 : Ctl; ref part c2 ::> c1; allocate c1.h to l; allocate c2.h to l;')}`],
    ['a redefinition of another name', `${ctl(12)} ${net('part c1 : Ctl; allocate c1.h to l;')} part def More :> Net { part c2 :>> c1; allocate c2.h to l; } part m : More;`],
    ['one flow in each instance of the net', `${net(`${flow('h', 12)} allocate h to l;`)} part n2 : Net [2];`],
    ['one in each of several nets, from inside', `part def Sys { part n [2] : Net { ${flow('h', 12)} allocate h to l; } } ${net()} part s : Sys;`],
    ['a part to a link of each', `${ctl(12)} ${net()} part n2 : Net; part c1 : Ctl; part c2 : Ctl; allocate c1.h to n1.l; allocate c2.h to n2.l;`],
  ];
  for (const [what, text] of ONE) it(`${what}: one flow, 12`, async () => expect(await at(text)).toEqual(['proved', 12]));

  it('a part of a multiplicity: as many flows as there are parts', async () => {
    const c = (m: string, d: number) => at(net(`part c ${m} { part a : A; part b : B; ${flow('h', d)} allocate h to l; }`));
    expect(await c('[3]', 8)).toEqual(['refuted', 24]);
    expect(await c('[2]', 8)).toEqual(['proved', 16]);
    expect(await c('[2..3]', 11)).toEqual(['refuted', 22]);
    expect((await c('[2..3]', 8))[0]).toBe('undecided');
    expect(await c('[2..3]', 6)).toEqual(['proved', 18]);
    expect((await c('[0..1]', 21))[0]).toBe('undecided');
    expect((await c('[*]', 1))[0]).toBe('undecided');
    expect((await c('[1..*]', 21))[0]).toBe('refuted');
    expect((await c('[1000]', 1))[0]).not.toBe('proved');
  });

  it('a path through several parts, or an open reference: over only if they are two, no verdict', async () => {
    for (const parts of [
      `${ctl('D')} ${net('part c [2] : Ctl; allocate c.h to l;')}`,
      `${ctl('D')} ${net('part c1 : Ctl; ref part c2 : Ctl; allocate c1.h to l; allocate c2.h to l;')}`,
      `${ctl('D')} ${net('part cs [2] : Ctl; part c1 : Ctl :> cs; allocate c1.h to l; allocate cs.h to l;')}`,
      `${ctl('D')} ${net('part c1 : Ctl; part c2 : Ctl; allocate Ctl::h to l;')}`,
    ]) {
      expect((await at(parts.replace('= D', '= 12')))[0], parts).toBe('undecided');
      expect((await at(parts.replace('= D', '= 6')))[0], parts).toBe('proved');
      expect((await at(parts.replace('= D', '= 21')))[0], parts).toBe('refuted');
    }
  });

  it('a demand one of the parts redefines is not read as the type gives it', async () => {
    const of = (body: string) => at(`${ctl('rate * 1.0', 'attribute rate default 1;')} ${net(`part c1 : Ctl { ${body} } part c2 : Ctl; ${BOTH}`)}`);
    expect((await of('attribute :>> rate = 30;'))[0]).not.toBe('proved');
    expect((await of(''))[0]).toBe('proved');
    expect((await at(`${ctl(1)} ${net(`part c1 : Ctl { ${flow(':>> h', 30)} } part c2 : Ctl; ${BOTH}`)}`))[0]).not.toBe('proved');
    expect((await at(`${ctl(12)} ${net(`part c1 : Ctl { ${flow(':>> h', 1)} } part c2 : Ctl; ${BOTH}`)}`))[0]).not.toBe('refuted');
  });

  it('a flow redefined in a usage of the net is the one on its link', async () => {
    const u = (d: number) => at(`${net(`${flow('f', 12)} allocate f to l;`)} part u : Net { ${flow(':>> f', d)} }`);
    expect(await u(30)).toEqual(['refuted', 30]);
    expect((await u(13))[0]).toBe('proved');
  });

  it('a part, or a flow, there are none of carries nothing', async () => {
    expect(await at(`${ctl(12)} ${net('part c1 : Ctl; part c2 : Ctl [0]; allocate c1.h to l; allocate c2.h to l;')}`)).toEqual(['proved', 12]);
    expect(await at(net(`${flow('f', 12)} ${flow('g [0]', 12)} allocate f to l; allocate g to l;`))).toEqual(['proved', 12]);
    expect(await at(`${net(`${flow('f', 12)} allocate f to l;`)} part n0 : Net [0]; ${flow('g', 12)} allocate g to n0.l;`)).toEqual(['proved', 12]);
  });
});

describe('links --budget: a path through usages written with `::` is read as one written with `.`', { timeout: 60_000 }, () => {
  // `w`, with its link and its flow, is written in the part; `n` is of a type.
  const W = `part w { part a : A; part b : B; ${link(20)} ${flow('h', 12)} }`;
  const SYS = `${net()} part def Sys { part n : Net; ${W} } part def Top { part s : Sys; } part s1 : Sys; part s2 : Sys; part t1 : Top; part t2 : Top; ${flow('f', 12)} ${flow('g', 12)}`;
  const PATHS: [string, string, string, string][] = [
    ['s1::n::l', 's2::n::l', 's1.n.l', 'P::Net::l'],
    ['s1::w::l', 's2::w::l', 's1.w.l', 'P::Sys::w::l'],
    ['P::s1::w::l', 'P::s2::w::l', 'P::s1.w.l', 'P::Sys::w::l'],
    ['s1.w::l', 's2::w.l', 's1.w.l', 'P::Sys::w::l'],
    ['t1::s::w::l', 't2::s::w::l', 't1.s.w.l', 'P::Sys::w::l'],
    ['t1::s::n::l', 't2.s::n::l', 't1.s.n.l', 'P::Net::l'],
    ['P::t1.s::n::l', 't2::s.n.l', 'P::t1.s.n.l', 'P::Net::l'],
  ];
  for (const [one, other, read, name] of PATHS) {
    it(`${one}: two parts are two, one is one, and the file has ${read}`, async () => {
      const two = await row(`${SYS} allocate f to ${one}; allocate g to ${other};`, name);
      expect([two.verdict, two.sum]).toEqual(['proved', 12]);
      expect(two.detail).toContain(`\`${one}\` read as \`${read}\``);
      const dotted = await row(`${SYS} allocate f to ${read}; allocate g to ${other.replace(/(?<!^P)::/g, '.')};`, name);
      expect(two.detail.startsWith(`${dotted.detail}; `)).toBe(true);
      expect(dotted.detail).not.toContain('read as');
      expect(await row(`${SYS} allocate f to ${one}; allocate g to ${read};`, name)).toMatchObject({ verdict: 'refuted', sum: 24 });
      const { model, report } = await loadModelText(`package P { ${HEAD} ${SYS} allocate f to ${one}; }`);
      expect(report.diagnostics.filter((d) => d.code === 'mapper/usage-path-spelling').map((d) => d.message)).toEqual([expect.stringContaining(`read as \`${read}\``)]);
      expect(model!.roots().filter((x) => x.attrs.isLibrary !== true).map((x) => serializeElement(model!, x.id, 0)).join('\n')).toContain(`allocate f to ${read};`);
    });
  }
  it('a definition, a package, an alias or an import in a usage is a name still: only a feature of a usage comes after a `.`', async () => {
    const IN = `${net()} part def Sys { part n : Net; alias W for n; part 'n::1' : Net; } part s1 : Sys; part s2 : Sys; package Q { part q : Net; } ${flow('f', 12)} ${flow('g', 12)}
      part sys { part def Inner { part c : Net; } private import Q::*; part c2 : Inner; alias V for c2; }`;
    const NAMES: [string, string, string][] = [
      ['sys::Inner::c::l', 'sys::Inner::c.l', 'sys::Inner::c.l'],
      ['P::sys::Inner::c::l', 'P::sys::Inner::c.l', 'sys::Inner::c.l'],
      ['sys::c2::c::l', 'sys.c2.c.l', 'sys.c2.c.l'],
      ['sys::V::c::l', 'sys::V.c.l', 'sys.c2.c.l'],
      ['s1::W::l', 's1::W.l', 's1.n.l'],
      ["s1::'n::1'::l", "s1.'n::1'.l", "s1.'n::1'.l"],
      ['Q::q::l', 'Q::q.l', 'Q::q.l'],
    ];
    for (const [one, saved, same] of NAMES) {
      const { model } = await loadModelText(`package P { ${HEAD} ${IN} allocate f to ${one}; }`);
      const text = model!.roots().map((x) => serializeElement(model!, x.id, 0)).join('\n');
      expect(text.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('allocate'))).toEqual([`allocate f to ${saved};`]);
      const strip = (r: { verdict: string; sum: number | null; detail: string }) => [r.verdict, r.sum, r.detail.replace(/; `.*$/, '')];
      expect(strip(await row(`${IN} allocate f to ${one};`)), one).toEqual(strip(await row(`${IN} allocate f to ${same};`)));
      expect(await row(`${IN} allocate f to ${one}; allocate g to ${same};`), one).toMatchObject({ verdict: 'refuted', sum: 24 });
      expect((await row(`${IN} allocate f to ${one};`)).verdict, one).toBe('proved');
    }
    expect((await row(`${IN} allocate f to s1::W::l; allocate g to s2::W::l;`)).verdict).toBe('proved');
  });
  it('the exchange named so too', async () => {
    expect(await row(`${SYS} allocate s1::w::h to s1::n::l; allocate s2::w::h to s1.n.l;`)).toMatchObject({ verdict: 'refuted', sum: 24, detail: expect.stringMatching(/`s1::w::h` read as `s1\.w\.h`, `s1::n::l` read as `s1\.n\.l`, `s2::w::h` read as `s2\.w\.h`$/) });
    expect(await row(`${SYS} allocate s1::w::h to s1::n::l; allocate s1.w.h to s1.n.l;`)).toMatchObject({ verdict: 'proved', sum: 12 });
  });
  it('a path through definitions and packages alone is no such path', async () => {
    const r = await row(`${SYS} allocate f to P::Net::l; allocate g to Net::l;`);
    expect(r).toMatchObject({ verdict: 'refuted', sum: 24 });
    expect(r.detail).not.toContain('read as');
  });
});

describe('links --budget: a flow that subsets another is one of its values (KerML 7.3.4.4)', { timeout: 60_000 }, () => {
  const sub = (name: string, how: string, d: number) => flow('X', d).replace('flow X', `flow ${name} ${how}`);
  const CASES: [string, (d: number) => string][] = [
    ['`:>`', (d) => `${net(`${flow('h', d)} ${sub('g', ':> h', d)} allocate h to l; allocate g to l;`)} part n1 : Net;`],
    ['`subsets`', (d) => `${net(`${flow('h', d)} ${sub('g', 'subsets h', d)} allocate h to l; allocate g to l;`)} part n1 : Net;`],
    ['`::>`', (d) => `${net(`${flow('h', d)} ${sub('g', '::> h', d)} allocate h to l; allocate g to l;`)} part n1 : Net;`],
    ['written before it', (d) => `${net(`${sub('g', ':> h', d)} ${flow('h', d)} allocate g to l; allocate h to l;`)} part n1 : Net;`],
    ['two steps', (d) => `${net(`${flow('h', d)} ${sub('m', ':> h', d)} ${sub('g', ':> m', d)} allocate h to l; allocate g to l;`)} part n1 : Net;`],
    ['two that subset the same', (d) => `${net(`${flow('h', d)} ${sub('m', ':> h', d)} ${sub('g', ':> h', d)} allocate m to l; allocate g to l;`)} part n1 : Net;`],
    ['one of several', (d) => `${net(`${flow('h [2]', d)} ${sub('g', ':> h', d)} allocate h to l; allocate g to l;`)} part n1 : Net;`],
    ['in the package', (d) => `${net()} part n1 : Net; ${flow('h', d)} ${sub('g', ':> h', d)} allocate h to n1.l; allocate g to n1.l;`],
    ['in a specialisation', (d) => `${net(`${flow('h', d)} allocate h to l;`)} part def More :> Net { ${sub('g', ':> h', d)} allocate g to l; } part n1 : More;`],
    ['typed', (d) => `item def M; flow def Fd; ${net(`${flow('h', d)} ${sub('g', ': Fd :> h', d)} allocate h to l; allocate g to l;`)} part n1 : Net;`],
    ['by a path', (d) => `part def Ctl { part a : A; part b : B; ${flow('h', d)} } ${net(`part c1 : Ctl; ${sub('g', ':> c1.h', d)} allocate c1.h to l; allocate g to l;`)} part n1 : Net;`],
  ];
  for (const [what, text] of CASES) {
    it(`${what}: over only as two, no verdict; over by itself, refuted; within it as two, proved`, async () => {
      expect((await row(text(12))).verdict).toBe('undecided');
      expect((await row(text(21))).verdict).toBe('refuted');
      if (what !== 'one of several') expect((await row(text(10))).verdict).toBe('proved');
    });
  }
  it('of two parts, they are two', async () => {
    expect(await row(`part def Ctl { part a : A; part b : B; ${flow('h', 12)} ${sub('g', ':> h', 12)} } ${net('part c1 : Ctl; part c2 : Ctl; allocate c1.g to l; allocate c2.h to l;')} part n1 : Net;`)).toMatchObject({ verdict: 'refuted', sum: 24 });
  });
});

describe('links --budget: a number is the one written, though a double does not hold it', { timeout: 60_000 }, () => {
  const MORE = '0.3000000000000000001';
  const one = (cap: string, demand: string, inLink = '', inFlow = ''): string =>
    `connection l connect a.p1 to b.p2 { ${inLink} ${C} { attribute capacity = ${cap}; attribute unit = "kbit/s"; } } flow f from a.p1 to b.p2 { ${inFlow} ${C} { attribute demand = ${demand}; } } allocate f to l;`;
  const judged = async (text: string) => { const r = await row(text, 'P::l'); return [r.verdict, r.detail]; };
  it.each([
    ['both written there', one('0.3', MORE)],
    ['a capacity read through a feature', one('bw', MORE, 'attribute bw = 0.3;')],
    ['both read through one', one('bw', 'dd', 'attribute bw = 0.3;', `attribute dd = ${MORE};`)],
  ])('a demand above the capacity by less than that is above it: %s', async (_name, text) =>
    expect(await judged(text)).toEqual(['refuted', 'demand exceeds capacity, by less than the digits printed here show']));
  it('the same number on both sides is within it, and so is the smaller one', async () => {
    expect((await judged(one('bw', MORE, `attribute bw = ${MORE};`)))[0]).toBe('proved');
    expect((await judged(one(MORE, '0.3')))[0]).toBe('proved');
  });
  it('in a formula it is not decided, and is said', async () => {
    for (const text of [one('bw * 1.0', MORE, 'attribute bw = 0.3;'), one('bw * 1.0', 'dd * 1.0', 'attribute bw = 0.3;', `attribute dd = ${MORE};`)]) {
      const [verdict, detail] = await judged(text);
      expect(verdict).toBe('undecided');
      expect(detail).toContain('more digits than are read in a formula');
    }
    expect((await judged(one('bw * 1.0', '0.29', 'attribute bw = 0.3;')))[0]).toBe('proved');
  });
});
