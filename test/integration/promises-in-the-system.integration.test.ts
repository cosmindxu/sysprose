/** A promise written in a type of the system, on a part the system has under another name, or again as its own. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Model } from '../../src/core/index';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

const CONTRACTS = `part def C { attribute y : Real; }
  requirement Top { subject s : S; require constraint { s.t >= 0.0 } }
  requirement Sub { subject c : C; require constraint { c.y >= 2.0 } }
  requirement Other { subject c : C; require constraint { c.y <= 100.0 } }
  satisfy Top by S;`;
/** [name, parts and promises, is it refined, the cut sets of order one or two] */
const CASES: [string, string, boolean, string[][]][] = [
  ['Once', 'part def S0 { attribute t : Real; part d : C { satisfy Sub; } } part def S :> S0 { bind t = d.y; }', true, [['Sub']]],
  ['Inherited', 'part def S0 { attribute t : Real; part d : C { satisfy Sub; } bind t = d.y; } part def S :> S0;', true, [['Sub']]],
  ['Restated', 'part def S0 { attribute t : Real; part d : C; } part def S :> S0 { part :>> d; bind t = d.y; } satisfy Sub by S0::d; satisfy Sub by S::d;', true, [['Sub']]],
  ['Renamed', 'part def S0 { attribute t : Real; part c : C; } part def S :> S0 { part c2 :>> c; bind t = c2.y; } satisfy Sub by S0::c;', true, [['Sub']]],
  ['RenamedBesideAnother', 'part def S0 { attribute t : Real; part c : C; } part def S :> S0 { part c2 :>> c; bind t = c2.y; } satisfy Sub by S0::c; satisfy Other by S::c2;', true, [['Sub']]],
  ['RenamedTwice', 'part def S0 { attribute t : Real; part c : C; } part def S1 :> S0 { part c1 :>> c; } part def S :> S1 { part c2 :>> c1; bind t = c2.y; } satisfy Sub by S0::c; satisfy Other by S1::c1;', true, [['Sub']]],
  // Two parts are two promises, and each is needed.
  ['TwoParts', 'part def S0 { attribute t : Real; part d : C { satisfy Sub; } part e : C { satisfy Sub; } } part def S :> S0 { bind t = d.y; }', true, [['Sub']]],
  ['Unpromised', 'part def S0 { attribute t : Real; part c : C; } part def S :> S0 { part c2 :>> c; bind t = c2.y; } satisfy Other by S0::c;', false, []],
];

/** The same for `compose`, where the promise answers an assumption of the part beside it: by the general's name, and by the system's own. */
const BESIDE = (by: string): string => `part def C { attribute y : Real; } part def D { attribute t : Real; }
  part def S0 { part c : C; } part def S :> S0 { part c2 :>> c; part d : D; bind d.t = c2.y; }
  requirement Sub { subject c : C; require constraint { c.y >= 1.0 } } satisfy Sub by ${by};
  requirement Need { subject s : D; assume constraint { s.t >= 0.0 } require constraint { s.t == s.t } } satisfy Need by S::d;`;

/** The general and its heir are both asked: what is promised of S0's part holds of S's, and what is promised of S's own does not hold of S0's. */
const HEIR = `part def C { attribute y : Real; attribute u : Real; }
  requirement Top { subject s : S0; require constraint { s.t >= 2.0 } }
  requirement Sub { subject c : C; require constraint { c.y >= 2.0 } }
  requirement Low { subject c : C; assume constraint { c.y < 3.0 } require constraint { c.u < 1.0 } }
  satisfy Top by S0; satisfy Top by S;`;
/** [name, parts and promises, the answer of S0, that of S, those of the fault tree where they are not the same: it asks no assumption] */
const HEIRS: [string, string, string, string, string?][] = [
  ['HeirOther', 'part def S0 { attribute t : Real; part c : C; part d : C; bind t = d.y; } part def S :> S0 { part :>> c; } satisfy Sub by S0::c; satisfy Sub by S0::d;', 'refined', 'refined'],
  ['HeirNoPromiseOfItsOwn', 'part def S0 { attribute t : Real; part c : C; part d : C; bind t = d.y; } part def S :> S0 { part :>> c; } satisfy Sub by S0::d;', 'refined', 'refined'],
  // Low assumes of c what Sub does not promise: neither may be called refined.
  ['HeirAssumes', 'part def S0 { attribute t : Real; part c : C; part d : C; bind t = c.y; } part def S :> S0 { part :>> c; } satisfy Sub by S0::c; satisfy Low by S0::d;', 'not-refined', 'not-refined', 'cut-sets'],
  ['HeirPlain', 'part def S0 { attribute t : Real; part c : C; bind t = c.y; } part def S :> S0; satisfy Sub by S0::c;', 'refined', 'refined'],
  ['HeirOwn', 'part def S0 { attribute t : Real; part c : C; part d : C; bind t = c.y; } part def S :> S0 { part :>> c; } satisfy Sub by S0::d; satisfy Sub by S::c;', 'not-refined', 'refined'],
];

/** The promise at the general's part and the assumption at the heir's, and the other way round: [name, S's own part, promise by, assumption by, the answers by part]. */
const ACROSS: [string, string, string, string, string[]][] = [
  ['AcrossDown', 'part :>> s;', 'S0::cc', 'S::s', ['S: discharged']],
  ['AcrossUp', 'part :>> cc;', 'S::cc', 'S0::s', ['S0: open', 'S: discharged']],
];

/**
 * Whose is a promise? S0, a special S of it, a usage of each (u0, u1) and one that subsets each usage (v0, v1), each with what it
 * is a kind of. A promise made of the part of one is of the part of every one that is of its kind, and of no other.
 */
const KINDS: Record<string, string[]> = { S0: ['S0'], S: ['S', 'S0'], u0: ['u0', 'S0'], v0: ['v0', 'u0', 'S0'], u1: ['u1', 'S', 'S0'], v1: ['v1', 'u1', 'S', 'S0'] };
const HOLDERS = Object.keys(KINDS);
const partOf = (holder: string, part: string): string => (holder.startsWith('S') ? `${holder}::${part}` : `${holder}.${part}`);
/**
 * The promise at the part of `holder`, and all six asked: t of each, for `refine` and `fault-tree`, or what the d of each assumes,
 * for `compose`. Not both in one text: what is promised of t is a promise too, and by itself gives what d assumes.
 */
const OF = (holder: string, ask: 'Top' | 'Need'): string => `part def C { attribute y : Real; } part def D { attribute t : Real; }
  part def S0 { attribute t : Real; part c : C; part d : D; bind t = c.y; bind d.t = c.y; } part def S :> S0 { part :>> c; part :>> d; }
  part u0 : S0; part v0 :> u0; part u1 : S; part v1 :> u1;
  requirement Sub { subject c : C; require constraint { c.y >= 2.0 } } satisfy Sub by ${partOf(holder, 'c')};
  ${ask === 'Top'
    ? `requirement Top { subject s : S0; require constraint { s.t >= 2.0 } } ${HOLDERS.map((x) => `satisfy Top by ${x};`).join(' ')}`
    : HOLDERS.map((x) => `requirement Need${x} { subject s : D; assume constraint { s.t >= 0.0 } require constraint { s.t == s.t } } satisfy Need${x} by ${partOf(x, 'd')};`).join(' ')}`;
/** [name, what is asked, what makes the promise]: the promise is of another usage or type, and none of what is asked. */
const NOT_ITS: [string, string, string][] = [
  ['AUsageOfTheGeneral', 'S', 'part def S :> S0; part s : S0; satisfy Top by S; satisfy Sub by s.c;'],
  ['AUsageOfTheType', 'S', 'part def S :> S0; part s : S; part s2 : S; satisfy Top by S; satisfy Sub by s.c;'],
  ['AnotherUsage', 's2', 'part s : S0; part s2 : S0; satisfy Top by s2; satisfy Sub by s.c;'],
  ['AUsageOfTheGeneralItself', 'S0', 'part s : S0; satisfy Top by S0; satisfy Sub by s.c;'],
];
/** [name, the usage of Pack and who promises]: its cell has a value in its type, and is one cell by whatever name it is read. */
const ONE_CELL: [string, string][] = [
  ['OfTheType', 'part pack : Pack; satisfy Top by pack; satisfy Sub by Pack::cell;'],
  ['OfTheUsage', 'part pack : Pack; satisfy Top by pack; satisfy Sub by pack.cell;'],
  ['OfTheUsageThatStatesIt', 'part pack : Pack { part :>> cell; } satisfy Top by pack; satisfy Sub by pack.cell;'],
  ['OfAUsageInAType', 'part def V { part pack : Pack; } satisfy Top by V::pack; satisfy Sub by Pack::cell;'],
];

let m: Model;
beforeAll(async () => {
  const bodies: [string, string][] = [...CASES.map(([name, body]): [string, string] => [name, `${CONTRACTS} ${body}`]), ['BesideGeneral', BESIDE('S0::c')], ['BesideOwn', BESIDE('S::c2')],
    ...HEIRS.map(([name, body]): [string, string] => [name, `${HEIR} ${body}`]),
    ...ACROSS.map(([name, own, by, need]): [string, string] => [name, `part def C { attribute y : Real; } part def D { attribute t : Real; }
      part def S0 { part cc : C; part s : D; bind s.t = cc.y; } part def S :> S0 { ${own} }
      requirement Sub { subject c : C; require constraint { c.y >= 1.0 } } satisfy Sub by ${by};
      requirement Need { subject s : D; assume constraint { s.t >= 0.0 } require constraint { s.t == s.t } } satisfy Need by ${need};`]),
    ...HOLDERS.flatMap((x): [string, string][] => [[`Of${x}`, OF(x, 'Top')], [`Needs${x}`, OF(x, 'Need')]]),
    ...ONE_CELL.map(([name, rest]): [string, string] => [name, `part def Cell { attribute charge : Real = 90.0; } part def Pack { part cell : Cell; }
      requirement Top { subject p : Pack; require constraint { p.cell.charge >= 60.0 } } requirement Sub { subject c : Cell; require constraint { c.charge >= 70.0 } } ${rest}`]),
    ['Port', `port def Q { attribute rate : Real; } interface def I { end sender : Q; end receiver : ~Q; } part a { port p : Q; } part b { port q : ~Q; }
      interface l : I connect sender ::> a.p to receiver ::> b.q; requirement SrcOk { subject s : Q; require constraint { s.rate <= 8.0 } } satisfy SrcOk by a.p;
      requirement LinkReq { subject link : I; assume constraint { link.sender.rate <= 10.0 } require constraint { link.receiver.rate <= 10.0 } } satisfy LinkReq by I;`],
    ...NOT_ITS.map(([name, , rest]): [string, string] => [name, `part def C { attribute y : Real; } part def S0 { attribute t : Real; part c : C; bind t = c.y; }
      requirement Top { subject s : S0; require constraint { s.t <= 1.0 } } requirement Sub { subject c : C; require constraint { c.y <= 1.0 } } ${rest}`]),
  ];
  const { model, report } = await loadModelText(bodies.map(([name, body]) => `package ${name} { private import ScalarValues::*; ${body} }`).join('\n'));
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  m = model!;
}, 60_000);

describe('a promise written in a type of the system', () => {
  it.each(CASES)('%s', async (name, _body, refined, cuts) => {
    const of = <T extends { [k in K]: { qualifiedName: string } }, K extends string>(groups: readonly T[], by: K): T[] => groups.filter((g) => g[by].qualifiedName.startsWith(`${name}::`));
    expect(of((await refinementReport(m, {})).groups, 'system').map((g) => g.outcome)).toEqual([refined ? 'refined' : 'not-refined']);
    const trees = of((await faultTreeReport(m, {})).groups, 'top');
    expect(trees.map((g) => g.outcome)).toEqual([refined ? 'cut-sets' : 'top-event-open']);
    expect(trees.map((g) => g.cutSets.map((c) => c.shortIds.map((x) => x.replace(/ on .*/, ''))))).toEqual([cuts]);
  }, 60_000);

  it.each(HEIRS)('%s', async (name, _body, general, heir, both) => {
    const by = <T extends { outcome: string; part: { qualifiedName: string } | null }>(groups: readonly T[]): [string, string][] =>
      groups.filter((g) => g.part?.qualifiedName.startsWith(`${name}::`)).map((g): [string, string] => [g.part!.qualifiedName.slice(name.length + 2), g.outcome]).sort();
    expect(by((await refinementReport(m, {})).groups)).toEqual([['S', heir], ['S0', general]]);
    const tree = (o: string): string => both ?? (o === 'refined' ? 'cut-sets' : 'top-event-open');
    expect(by((await faultTreeReport(m, {})).groups)).toEqual([['S', tree(heir)], ['S0', tree(general)]]);
  }, 60_000);

  it.each(HOLDERS)('made of the part of %s is of all that is of its kind, and of nothing else', async (holder) => {
    const [refined, trees, composed] = [(await refinementReport(m, {})).groups, (await faultTreeReport(m, {})).groups, (await composeReport(m)).result!.rows];
    const at = (part: { qualifiedName: string } | null, x: string): boolean => part?.qualifiedName === `Of${holder}::${x}`;
    const got = HOLDERS.map((x) => [
      x,
      refined.some((g) => at(g.part, x) && g.system.qualifiedName.endsWith('::Top') && g.outcome === 'refined'),
      trees.some((g) => at(g.part, x) && g.outcome === 'cut-sets'),
      composed.filter((r) => r.contract.qualifiedName === `Needs${holder}::Need${x}` && r.part?.qualifiedName.startsWith(`Needs${holder}::${x}::`)).map((r) => r.outcome),
    ]);
    expect(got).toEqual(HOLDERS.map((x) => { const its = KINDS[x]!.includes(holder); return [x, its, its, [its ? 'discharged' : 'open']]; }));
  }, 60_000);

  it.each(ONE_CELL)('is of the one part, whatever value its type gives: %s', async (name) => {
    const of = (groups: readonly { system?: unknown; part: { qualifiedName: string } | null; outcome: string }[]) => groups.filter((g) => g.part?.qualifiedName.startsWith(`${name}::`)).map((g) => g.outcome);
    expect(of((await refinementReport(m, {})).groups)).toEqual(['refined']);
    expect(of((await faultTreeReport(m, {})).groups)).toEqual(['cut-sets']);
  }, 60_000);

  it('is read at the port a usage states: `a.p`', async () => {
    expect((await composeReport(m)).result!.rows.filter((r) => r.contract.qualifiedName === 'Port::LinkReq').map((r) => r.outcome)).toEqual(['discharged']);
  }, 60_000);

  it.each(NOT_ITS)('is none of another: %s', async (name, asked) => {
    const of = (groups: readonly { part: { qualifiedName: string } | null; outcome: string }[]) => groups.filter((g) => g.part?.qualifiedName === `${name}::${asked}`).map((g) => g.outcome);
    expect(of((await refinementReport(m, {})).groups)).not.toContain('refined');
    expect(of((await faultTreeReport(m, {})).groups)).not.toContain('cut-sets');
  }, 60_000);

  it.each(ACROSS)('%s', async (name, _own, _by, _need, answer) => {
    const rows = (await composeReport(m)).result!.rows.filter((r) => r.contract.qualifiedName === `${name}::Need`);
    expect(rows.map((r) => `${r.part!.qualifiedName.split('::')[1]}: ${r.outcome}`)).toEqual(answer);
  }, 60_000);

  it('answers what the part beside it assumes', async () => {
    const rows = (await composeReport(m)).result!.rows.filter((r) => /^Beside.*::Need$/.test(r.contract.qualifiedName));
    expect(rows.map((r) => [r.contract.qualifiedName, r.outcome])).toEqual([['BesideGeneral::Need', 'discharged'], ['BesideOwn::Need', 'discharged']]);
  }, 60_000);
});
