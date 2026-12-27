/**
 * Of what does a promise hold? `satisfy Sub by …;` is of the part of one holder, and holds of the same part of whatever is that
 * holder, is typed by it, specialises it, subsets it or redefines it; of nothing else. Every way to write one, beside every system,
 * by `refine`, `fault-tree` and `compose`. What each answers is worked out here from {@link KINDS} and {@link WRITTEN} alone.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { loadModelText } from '../../src/text/load';

/** Each system asked, by the name a report has for it, how it is named in a `satisfy`, and all that it is. */
const KINDS: Record<string, { by: string; is: string[] }> = {
  S0: { by: 'S0', is: ['S0'] },
  S: { by: 'S', is: ['S', 'S0'] },
  Silent: { by: 'Silent', is: ['Silent', 'S0'] },
  u: { by: 'u', is: ['u', 'S0'] },
  v: { by: 'v', is: ['v', 'u', 'S0'] },
  w: { by: 'w', is: ['w', 'S', 'S0'] },
  'A::p': { by: 'A::p', is: ['A::p', 'S0'] },
  'a::p': { by: 'a.p', is: ['a::p', 'A::p', 'S0'] },
  // Three steps: the p of the m of o.
  'o::m::p': { by: 'o.m.p', is: ['o::m::p', 'A::p', 'S0'] },
  'B::p': { by: 'B::p', is: ['B::p', 'A::p', 'S0'] },
  'b::p': { by: 'b.p', is: ['b::p', 'B::p', 'A::p', 'S0'] },
};
const ASKED = Object.keys(KINDS);

/** Each way to write a promise: where (`in` a body, or in the package), its holder, and what else it names by its letter. */
const WRITTEN: { by: string; in?: string; holder: string; letter?: string }[] = [
  { by: 'S0::c', holder: 'S0' },
  { by: 'S::c', holder: 'S' },
  // Silent states no c: the name denotes S0's.
  { by: 'Silent::c', holder: 'S0' },
  { by: 'u.c', holder: 'u' },
  { by: 'v.c', holder: 'v' },
  { by: 'w.c', holder: 'w' },
  { by: 'a.p.c', holder: 'a::p' },
  { by: 'b.p.c', holder: 'b::p' },
  { by: 'o.m.p.c', holder: 'o::m::p' },
  { by: 'c', in: 'S0', holder: 'S0' },
  { by: 'c', in: 'Silent', holder: 'Silent' },
  { by: 'c', in: 'u', holder: 'u' },
  { by: 'c', in: 'A::p', holder: 'A::p' },
  { by: 'p.c', in: 'A', holder: 'A::p' },
  { by: 'p.c', in: 'B', holder: 'B::p' },
  { by: 'u::c', holder: 'u', letter: 'S0' },
  { by: 'A::p::c', holder: 'A::p', letter: 'S0' },
  { by: 'a::p::c', holder: 'a::p', letter: 'S0' },
  { by: 'o::m::p::c', holder: 'o::m::p', letter: 'S0' },
];

type Written = (typeof WRITTEN)[number];
type Ask = 'Top' | 'Need';
/** The model with one promise and the systems `asked`: t of each, or what the d of each assumes. Beside it every c is within 5. */
function text(name: string, p: Written, ask: Ask, asked: readonly string[]): string {
  const within = (body: string): string => {
    const need = ask === 'Need' && asked.includes(body) && ['Silent'].includes(body) ? ` satisfy Need${ASKED.indexOf(body)} by d;` : '';
    return `${p.in === body ? ` satisfy Sub by ${p.by};` : ''}${need}`;
  };
  const top = asked.map((x) => `satisfy Top by ${KINDS[x]!.by};`).join(' ');
  const need = asked
    .map((x) => {
      const { by } = KINDS[x]!;
      const d = `${by}${/^(?:S0|S)$/.test(by) ? '::' : '.'}d`;
      const k = `Need${ASKED.indexOf(x)}`;
      return `requirement ${k} { subject s : D; assume constraint { s.t <= 1.0 } require constraint { s.t == s.t } }${x === 'Silent' ? '' : ` satisfy ${k} by ${d};`}`;
    })
    .join(' ');
  return `package ${name} { private import ScalarValues::*;
    part def C { attribute y : Real; } part def D { attribute t : Real; }
    part def S0 { attribute t : Real; part c : C; part d : D; bind t = c.y; bind d.t = c.y;${within('S0')} }
    part def S :> S0 { part :>> c; part :>> d; } part def Silent :> S0 {${within('Silent')} }
    part u : S0 {${within('u')} } part v :> u; part w : S;
    part def A { part p : S0 {${within('A::p')} }${within('A')} } part a : A; part o { part m : A; }
    part def B :> A { part :>> p;${within('B')} } part b : B;
    requirement Top { subject s : S0; require constraint { s.t <= 1.0 } }
    requirement Sub { subject c : C; require constraint { c.y <= 1.0 } } requirement Weak { subject c : C; require constraint { c.y <= 5.0 } }
    satisfy Weak by S0::c;${p.in === undefined ? ` satisfy Sub by ${p.by};` : ''}
    ${ask === 'Top' ? top : need} }`;
}

/** What the rule says of the system `x`: the promise is of it, of it by the letter alone, or not of it. */
const of = (p: Written, x: string): 'its' | 'spelled' | 'not' => (KINDS[x]!.is.includes(p.holder) ? 'its' : p.letter !== undefined && KINDS[x]!.is.includes(p.letter) ? 'spelled' : 'not');
const REFINE = { its: 'refined', spelled: 'inconclusive', not: 'not-refined' };
const TREE = { its: 'cut-sets', spelled: 'inconclusive', not: 'top-event-open' };
const COMPOSE = { its: 'discharged', spelled: 'undecided', not: 'refuted' };

/** Asked alone too: what is asked of one system changes no other's answer. */
const ALONE = ['A::p', 'a::p', 'o::m::p', 'S', 'u'];

describe('a promise holds of its holder and of what is that', () => {
  let tops: Model;
  let needs: Model;
  beforeAll(async () => {
    const load = async (texts: string[]): Promise<Model> => {
      const { model, report } = await loadModelText(texts.join('\n'));
      expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      return model!;
    };
    tops = await load(WRITTEN.flatMap((p, i) => [text(`T${i}`, p, 'Top', ASKED), ...ALONE.map((x, k) => text(`T${i}x${k}`, p, 'Top', [x]))]));
    needs = await load(WRITTEN.map((p, i) => text(`N${i}`, p, 'Need', ASKED)));
  }, 120_000);

  // One run of each command answers every row.
  const once = <T,>(ask: () => Promise<T>): (() => Promise<T>) => { let run: Promise<T> | undefined; return () => (run ??= ask()); };
  const refined = once(async () => (await refinementReport(tops)).groups);
  const trees = once(async () => (await faultTreeReport(tops)).groups);
  const composed = once(async () => (await composeReport(needs)).result!.rows);

  type Group = { part: { qualifiedName: string } | null; outcome: string; detail: string };
  const answers = (groups: readonly Group[], i: number, asked: readonly string[], pack = `T${i}`): Record<string, string> =>
    Object.fromEntries(asked.map((x) => [x, groups.filter((g) => g.part?.qualifiedName === `${pack}::${x}` || (x === 'B::p' && g.part?.qualifiedName === `${pack}::B::«PartUsage»`)).map((g) => g.outcome).join()]));
  const rows = WRITTEN.map((p, i): [string, number, Written] => [`${p.by}${p.in === undefined ? '' : ` in ${p.in}`}`, i, p]);
  const expected = (p: Written, by: Record<'its' | 'spelled' | 'not', string>, asked: readonly string[]) => Object.fromEntries(asked.map((x) => [x, by[of(p, x)]]));

  it.each(rows)('by refine: %s', async (_, i, p) => {
    const groups = await refined();
    expect(answers(groups, i, ASKED)).toEqual(expected(p, REFINE, ASKED));
    for (const [k, x] of ALONE.entries()) expect(answers(groups, i, [x], `T${i}x${k}`), 'alone').toEqual(expected(p, REFINE, [x]));
    for (const g of groups.filter((g) => g.part?.qualifiedName.startsWith(`T${i}::`) && g.outcome === 'inconclusive')) {
      expect(g.detail).toContain(`by ${p.by}\``);
      expect(g.detail).toMatch(/write `S0::c` for every one, or `\w+(?:\.\w+)+` for this one/);
    }
  }, 240_000);

  it.each([
    ['alone', 'satisfy Top by a.p;', 'Named'],
    ['beside the part of its type', 'satisfy Top by A::p; satisfy Top by a.p;', 'NamedBeside'],
  ])('is said of the part asked, %s, by every command', async (_, top, pack) => {
    const load = async (tops: string): Promise<Model> => (await loadModelText(`package ${pack} { private import ScalarValues::*; part def C { attribute y : Real; } part def D { attribute t : Real; }
      part def S0 { attribute t : Real; part c : C; part d : D; bind t = c.y; bind d.t = c.y; } part def A { part p : S0; } part a : A; part a2 : A;
      requirement Top { subject s : S0; require constraint { s.t <= 1.0 } } requirement Sub { subject c : C; require constraint { c.y <= 2.0 } }
      requirement Need { subject s : D; assume constraint { s.t <= 1.0 } require constraint { s.t == s.t } } ${tops} satisfy Sub by a.p.c; satisfy Need by a.p.d; }`)).model!;
    const model = await load(top);
    const r = (await refinementReport(model)).groups.find((g) => g.part?.qualifiedName === `${pack}::a::p`)!;
    const t = (await faultTreeReport(model)).groups.find((g) => g.part?.qualifiedName === `${pack}::a::p`)!;
    // Without Top, which promises of a.p what Need assumes.
    const [c] = (await composeReport(await load(''))).result!.rows;
    expect([r.outcome, t.outcome, c!.outcome, c!.part!.qualifiedName]).toEqual(['not-refined', 'top-event-open', 'refuted', `${pack}::a::p::d`]);
    expect(r.components.map((x) => x.part!.qualifiedName)).toEqual([`${pack}::a::p::c`, `${pack}::a::p::d`]);
    expect(t.events.map((x) => x.part!.qualifiedName)).toEqual([`${pack}::a::p::c`, `${pack}::a::p::d`]);
    expect(c!.providers.map((x) => x.part!.qualifiedName)).toEqual([`${pack}::a::p::c`]);
    // The equalities and the witness are of it too: nothing is said of A's p, of S0 or of a2.
    const names = [...r.gamma.flatMap((g) => [...g.expression.split(' == '), g.left, g.right]), ...r.obligations.flatMap((o) => o.witness.map((w) => w.symbol)), ...c!.witness.map((w) => w.symbol)];
    expect(names.length).toBeGreaterThan(4);
    expect(names.filter((n) => !n.startsWith(`${pack}::a::p::`))).toEqual([]);
  }, 60_000);

  // A name S only uses is S0's c; one it cannot be told whose it is may be of any.
  it.each([
    ['a type that only binds the part', 'part def S :> S0 { attribute w : Real; bind w = c.y; } satisfy Sub by S::c;', ['refined', 'cut-sets', 'discharged']],
    ['a type that redefines the part', 'part def S :> S0 { part c2 :>> c; } satisfy Sub by S::c2;', ['not-refined', 'top-event-open', 'refuted']],
    ['a holder that is not there', 'satisfy Sub by nope.c;', ['inconclusive', 'inconclusive', 'undecided']],
    ['a part that is not there', 'part q : S0; satisfy Sub by q.zz;', ['inconclusive', 'inconclusive', 'undecided']],
  ])('of %s', async (_, by, want) => {
    const load = async (owed: string): Promise<Model> => (await loadModelText(`package Held { private import ScalarValues::*; part def C { attribute y : Real; } part def D { attribute t : Real; }
      part def S0 { attribute t : Real; part c : C; part d : D; bind t = c.y; bind d.t = c.y; } part a : S0; ${by}
      requirement Sub { subject c : C; require constraint { c.y <= 1.0 } } requirement Weak { subject c : C; require constraint { c.y <= 5.0 } } satisfy Weak by S0::c; ${owed} }`)).model!;
    const top = await load('requirement Top { subject s : S0; require constraint { s.t <= 1.0 } } satisfy Top by a;');
    const need = await load('requirement Need { subject s : D; assume constraint { s.t <= 1.0 } require constraint { s.t == s.t } } satisfy Need by a.d;');
    const rows = (await composeReport(need)).result!.rows.filter((r) => r.contract.qualifiedName === 'Held::Need' && r.part?.qualifiedName === 'Held::a::d');
    expect([...(await refinementReport(top)).groups.map((g) => g.outcome), ...(await faultTreeReport(top)).groups.map((g) => g.outcome), ...rows.map((r) => r.outcome)]).toEqual(want);
  }, 60_000);

  it('is undecided for what an unplaced one could change, which is named as written', async () => {
    const ask = async (by: string) => {
      const { model } = await loadModelText(`package Open { private import ScalarValues::*; part def C { attribute y : Real; } part def S0 { attribute t : Real; part c : C; bind t = c.y; }
        part def T0 { attribute t : Real; part s : S0; bind t = s.t; } requirement Whole { subject x : T0; require constraint { x.t <= 1.0 } } requirement Top { subject x : S0; require constraint { x.t <= 1.0 } }
        requirement Sub { subject c : C; require constraint { c.y <= 1.0 } } satisfy Whole by T0; satisfy Top by S0; satisfy Top by T0::s; satisfy Sub by S0::c; ${by} }`);
      return [...(await refinementReport(model!)).groups, ...(await faultTreeReport(model!)).groups];
    };
    const outcomes = (groups: readonly Group[]): string[] => groups.map((g) => `${g.part?.qualifiedName.slice(6)}: ${g.outcome}`);
    const decided = ['T0: refined', 'S0: refined', 'T0::s: refined', 'T0: cut-sets', 'S0: cut-sets', 'T0::s: cut-sets'];
    expect(outcomes(await ask(''))).toEqual(decided);
    // A Top of another part is no promise to those Top is asked of; of T0, whose s is an S0, it may be one.
    for (const [by, said] of [['satisfy Top by nope.m.s;', '`satisfy Top by nope.m.s` names a part'], ['satisfy Top by out.m.s;', 'a `satisfy Top` has no part that could be read']] as const) {
      const groups = await ask(by);
      expect(outcomes(groups)).toEqual(decided.map((x) => (x.startsWith('T0: ') ? 'T0: inconclusive' : x)));
      for (const g of groups.filter((x) => x.outcome === 'inconclusive')) expect(g.detail).toContain(said);
    }
    // One of a C could change every one of them that has a C.
    expect(outcomes(await ask('satisfy Sub by nope.c;')).every((x) => x.endsWith(': inconclusive'))).toBe(true);
  }, 60_000);

  it.each(rows)('by fault-tree: %s', async (_, i, p) => {
    const groups = await trees();
    expect(answers(groups, i, ASKED)).toEqual(expected(p, TREE, ASKED));
  }, 240_000);

  it.each(rows)('by compose: %s', async (_, i, p) => {
    const all = await composed();
    const got = Object.fromEntries(ASKED.map((x, k) => {
      const at = x === 'B::p' ? /^N\d+::B::(?:p|«PartUsage»)::/ : new RegExp(`^N\\d+::${x}::`);
      return [x, all.filter((r) => r.contract.qualifiedName === `N${i}::Need${k}` && at.test(r.part?.qualifiedName ?? '')).map((r) => r.outcome).join()];
    }));
    expect(got).toEqual(expected(p, COMPOSE, ASKED));
  }, 240_000);
});
