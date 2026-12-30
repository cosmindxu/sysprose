/**
 * What bindings join in one part is one feature there. Where the values written for it differ, the model does not say which one is
 * meant, and no reader decides anything that rests on it. Every answer here is worked out by hand from the text.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '@api/sdk';
import { verifyModel } from '@api/verification';
import { resolveFullName } from '@semantics/bind';
import { checkConstraints, checkConstraintsNumeric, evaluateMoEs, optimize, solve, solveFeasible } from '@semantics/index';
import { loadModelText } from '@text/load';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*;\n${body}\n}`, { fileName: 'm.sysml' })).model!;

const DECIDED = /^(satisfied|violated|proved|refuted|holds|holds-at-values)$/;

/** What each reader says of the constraints named c, c1, c2, …: `T`, `F`, or `-` where it leaves it open. */
async function says(body: string, readers: readonly ('check' | 'numeric' | 'literal' | 'smt')[] = ['check', 'numeric']): Promise<Record<string, string>> {
  const m = await load(body);
  const out: Record<string, string> = {};
  const put = (reader: string, name: string | undefined, said: string): void => {
    if (/^c\d*$/.test(name ?? '')) out[`${reader} ${name}`] = !DECIDED.test(said) ? '-' : /^(violated|refuted)$/.test(said) ? 'F' : 'T';
  };
  if (readers.includes('check')) for (const r of new ModelApi(m).checkConstraints()) put('check', m.get(r.id)?.declaredName, r.result);
  if (readers.includes('numeric')) for (const r of checkConstraintsNumeric(m)) if (r.context === undefined) put('numeric', m.get(r.id)?.declaredName, r.result);
  for (const engine of ['literal', 'smt'] as const) {
    if (readers.includes(engine)) for (const r of (await verifyModel(m, { engine })).results) put(engine, r.clause.qualifiedName.split('::').at(-1), r.claim);
  }
  return out;
}

describe('a value the model gives twice', () => {
  // Each: the text, and the two values that meet.
  const TWICE: [string, string][] = [
    ['a value of the definition, and one given through the part around it', 'part def E { attribute r : Real = 50.0; } part def Car { attribute L : Real; part left : E; } part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; constraint c { b.L >= 50.0 } }'],
    ['two values of the definition itself, one redefined to the other', 'part def E { attribute r : Real = 1.0; attribute g : Real = 5.0; } part def Car { part left : E { attribute :>> g = 1.0; } } part def Van :> Car { bind left.r = left.g; } part h { part a : Van; constraint c { a.left.r == 5.0 } }'],
    ['a value redefined by another value', 'part def E { attribute r : Real = 50.0; } part def Car { attribute L : Real = 5.0; part left : E { attribute :>> r = 5.0; } } part h { part a : Car { bind left.r = L; } constraint c { a.L == 5.0 } }'],
    ['a value redefined by another value in the part', 'part def E { attribute r : Real = 5.0; } part def Car { attribute L : Real = 1.0; part left : E; } part h { part b : Car { attribute :>> L = 5.0; bind left.r = L; } constraint c { b.left.r >= 5.0 } }'],
    ['bindings written twice, on two levels', 'part def E { attribute r : Real = 50.0; attribute g : Real; } part def Car { attribute L : Real = 5.0; part left : E { bind r = g; } bind left.r = L; } part h { part a : Car; constraint c { a.left.r == 50.0 } }'],
    ['the part on the other side of a binding', 'part def E { attribute r : Real = 5.0; attribute g : Real = 1.0; } part def Car { part left : E { bind r = g; } part right : E; bind left.r = right.r; } part h { part a : Car; constraint c { a.right.r <= 1.0 } }'],
    ['two defaults', 'part def E { attribute r : Real default = 5.0; attribute g : Real; } part def Car { attribute L : Real default = 1.0; part left : E { assert constraint { 5.0 == g } } bind left.r = left.g; } part h { part b : Car { bind left.r = L; } constraint c { b.L >= 5.0 } }'],
    ['two defaults, and an assert that agrees with one of them', 'part def E { attribute r : Real default = 50.0; } part def Car { attribute L : Real; part left : E { attribute :>> r default = 5.0; } part right : E; bind left.r = L; assert constraint { L == 5.0 } } part h { part a : Car { bind left.r = right.r; } constraint c { a.right.r >= 50.0 } }'],
    ['a binding of the package on a part, against one of the package', 'part def E { attribute r : Real = 50.0; } part a : E; attribute M : Real = 5.0; attribute N : Real; bind a.r = N; bind N = M; constraint c { N >= 50.0 }'],
    ['what is computed from it', 'part def E { attribute r : Real = 50.0; } part def Car { attribute L : Real; attribute z : Real = L * 2.0; part left : E; } part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; constraint c { b.z >= 100.0 } }'],
  ];
  it.each(TWICE)('is not taken by either reader: %s', async (_, body) => {
    expect(await says(body)).toEqual({ 'check c': '-', 'numeric c': '-' });
  }, 60_000);

  it.each(TWICE)('is not taken by a proof either: %s', async (_, body) => {
    expect(Object.values(await says(body, ['literal', 'smt'])).filter((v) => v !== '-')).toEqual([]);
  }, 120_000);

  // b.L is 50 and 5; what asks for it stands somewhere else each time.
  const B = 'part def E { attribute r : Real = 50.0; } part def Car { attribute L : Real; part left : E; }';
  it.each<[string, string]>([
    ['through two values computed from it', 'part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; attribute q : Real = b.L; attribute p : Real = q + 1.0; constraint c { p >= 40.0 } }'],
    ['through a reference to the part', 'part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } ref part x : Car = b; bind b.L = M; constraint c { x.L >= 40.0 } }'],
    ['in the definition around the part', 'part def H { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; constraint c { b.L >= 40.0 } } part h : H;'],
    ['from another part', 'part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; } part z { constraint c { h.b.L >= 40.0 } }'],
    ['as the subject of a requirement', 'part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; } requirement q { subject s : Car = h.b; require constraint c { s.L >= 40.0 } }'],
  ])('is not taken where it is read %s', async (_, body) => {
    expect(Object.values(await says(`${B} ${body}`)).filter((v) => v !== '-')).toEqual([]);
  }, 60_000);

  it('says which two values they are', async () => {
    const m = await load(TWICE[4]![1]);
    const why = checkConstraints(m).find((r) => m.get(r.id)?.declaredName === 'c')?.message;
    expect(why).toMatch(/P::(E|Car::left)::r = 50\b.*P::Car::L = 5\b|P::Car::L = 5\b.*P::(E|Car::left)::r = 50\b/);
  }, 60_000);

  // b.L is 50 and 5, so b.z, twice that, is 100 and 10.
  it('has no solved value, and what is computed from it has none', async () => {
    const m = await load(TWICE[9]![1]);
    expect([...solve(m).values.values()]).toEqual([]);
  }, 60_000);

  // In each, no point meets the model: the constraint that reads the value is not called broken, nor the whole feasible.
  it.each(TWICE)('makes no point feasible, and breaks no constraint: %s', async (_, body) => {
    for (const text of [body, body.replace(/constraint c \{ (\S+) \S+ /, 'constraint c { $1 != ')]) {
      const m = await load(text);
      const said = solveFeasible(m);
      expect(said.feasible && said.decided).toBe(false);
      expect(said.violations.map((v) => m.get(v.id)?.declaredName)).not.toContain('c');
    }
  }, 60_000);

  // z is b.L times q, and b.L is 50 or 5: at q = 1 it is 50 or 5.
  const SEARCH = 'part def E { attribute r : Real = 50.0; } part def Car { attribute L : Real; part left : E; } part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; attribute q : Real; attribute z : Real = b.L * q; attribute y : Real = 3.0 * q; constraint c { z <= 100.0 } }';
  const search = async (text: string, what: string) => {
    const m = await load(text);
    const [aim, q] = [what, 'q'].map((n) => resolveFullName(m, `P::h::${n}`, null)!.id);
    return optimize(m, aim!, [q!], { sense: 'max', bounds: { [q!]: [0, 1] }, constraints: true });
  };
  it('has no best value', async () => {
    const said = await search(SEARCH, 'z');
    expect(said.value).toBeNaN();
    expect(said.feasible).toBeUndefined();
    expect(said.notes.join(' ')).toContain('gives twice');
  }, 60_000);

  it('leaves the best of another feature, and says no limit on it is met', async () => {
    const said = await search(SEARCH, 'y');
    expect(said.value).toBeCloseTo(3, 5);
    expect(said.feasible).toBeUndefined();
  }, 60_000);

  it('is searched where the model gives it once', async () => {
    const said = await search(SEARCH.replace('= 50.0', '= 5.0'), 'z');
    expect(said.value).toBeCloseTo(5, 5);
    expect(said.feasible).toBe(true);
  }, 60_000);

  it('is no measure', async () => {
    const m = await load(SEARCH.replace('attribute q : Real;', '').replace('b.L * q', 'b.L * 2.0').replace('attribute y : Real = 3.0 * q;', ''));
    const z = resolveFullName(m, 'P::h::z', null)!;
    m.setAttrs(z.id, { isMoe: true });
    expect(evaluateMoEs(m).map((r) => r.value)).toEqual([null]);
  }, 60_000);
});

describe('a value the model gives once', () => {
  it.each<[string, string, Record<string, string>]>([
    // a.left.r is 7 and b.left.r is 9, each by its own binding (the default gives way); w has the default.
    ['differs from one part to the next', 'part def E { attribute r : Real default = 5.0; } part def Car { attribute L : Real; part left : E; } part h { part a : Car { attribute :>> L = 7.0; bind left.r = L; } part b : Car { attribute :>> L = 9.0; bind left.r = L; } part w : E; constraint c1 { a.left.r == 7.0 } constraint c2 { b.left.r == 9.0 } constraint c3 { w.r == 5.0 } constraint c4 { b.L <= 8.0 } }', { c1: 'T', c2: 'T', c3: 'T', c4: 'F' }],
    // The same 5 written twice is one value.
    ['is written twice alike', 'part def E { attribute r : Real = 5.0; } part def Car { attribute L : Real; part left : E; } part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; constraint c1 { b.L == 5.0 } constraint c2 { b.L >= 6.0 } }', { c1: 'T', c2: 'F' }],
    // An `=` goes before a default: 5, whatever E says of a part that is not bound.
    ['replaces a default', 'part def E { attribute r : Real default = 50.0; } part def Car { attribute L : Real; part left : E; } part h { attribute M : Real = 5.0; part b : Car { bind left.r = L; } bind b.L = M; constraint c1 { b.left.r == 5.0 } constraint c2 { b.L >= 50.0 } }', { c1: 'T', c2: 'F' }],
  ])('is read as before where it %s', async (_, body, right) => {
    const want = Object.fromEntries(Object.entries(right).flatMap(([c, v]) => [[`check ${c}`, v], [`numeric ${c}`, v]]));
    expect(await says(body)).toEqual(want);
  }, 60_000);

  // a.left.g is 5, so r is, and the two defaults say nothing there. E's own constraint reads g in the same part, as E has it.
  it('is read where the part redefines what its definition reads', async () => {
    const said = await says('part def E { constraint e { r <= 1.0 } attribute r : Real default = 5.0; attribute g : Real; bind r = g; } part def Van { attribute L : Real default = 1.0; part left : E; bind left.r = L; } part h { part a : Van { part :>> left { attribute :>> g = 5.0; } } constraint c1 { a.left.r >= 5.0 } constraint c2 { a.L <= 1.0 } }');
    expect(said['check c1']).toBe('T');
    expect(said['check c2']).toBe('F');
  }, 60_000);

  // In a r is 5 and 7 at once; b has nothing to do with that: 5.
  it('is read in one part where another part of the same definition has two', async () => {
    const said = await says('part def E { attribute r : Real = 5.0; attribute g : Real; } part h { part a : E { attribute :>> g = 7.0; bind r = g; } part b : E { bind r = g; } constraint c1 { a.r <= 6.0 } constraint c2 { b.r <= 6.0 } }');
    expect(said['check c1']).toBe('-');
    expect(said['numeric c1']).toBe('-');
    expect(said['check c2']).toBe('T');
    expect(said['numeric c2']).not.toBe('F');
  }, 60_000);
});

describe('a value the model gives once, and an assert that says another', () => {
  // Each: r is what is written for it (its default stands: no assert replaces it), and the reader once took the other number.
  it.each<[string, string, 'T' | 'F']>([
    ['of a definition inside', 'part def E { attribute r : Real default = 5.0; attribute g : Real; bind r = g; } part def Car { part left : E { bind r = g; assert constraint { g == 50.0 } } bind left.r = left.g; } part h { part a : Car { part :>> left { } } constraint c { a.left.r <= 5.0 } }', 'T'],
    ['of a definition two levels up', 'part def E { attribute r : Real; attribute g : Real default = 1.0; } part def Car { part left : E { bind r = g; assert constraint { r == 5.0 } } part right : E; bind left.r = right.r; } part def Van :> Car { bind left.r = left.g; } part h { part a : Van { part :>> left { } } constraint c { a.left.r >= 5.0 } }', 'F'],
    ['in the part itself', 'part def E { attribute r : Real default = 5.0; attribute g : Real; } part def Car { part left : E { bind r = g; } part right : E; } part h { part a : Car { part :>> left { bind r = g; assert constraint { g == 1.0 } } bind left.r = right.r; } constraint c { a.right.r >= 5.0 } }', 'T'],
    // Not an assert but another part: a.L is 1, and b.left.r still 5.
    ['in the part beside it', 'part def E { attribute r : Real default = 50.0; } part def Car { attribute L : Real; part left : E { attribute :>> r default = 5.0; } bind left.r = L; } part h { part a : Car { attribute :>> L = 1.0; } part b : Car { bind left.r = L; } constraint c { b.left.r <= 5.0 } }', 'T'],
  ])('is not read as the other: %s', async (_, body, right) => {
    const wrong = Object.entries(await says(body, ['check', 'numeric', 'literal', 'smt'])).filter(([, v]) => v !== '-' && v !== right);
    expect(wrong).toEqual([]);
    const m = await load(body);
    expect(solveFeasible(m).violations.map((v) => m.get(v.id)?.declaredName)).not.toContain(right === 'T' ? 'c' : '');
  }, 120_000);

  it('gives each part its own, where the package binds the feature of the definition', async () => {
    const said = await says('part def Q { attribute m : Real; } bind Q::m = M; attribute M : Real; part p1 : Q { attribute :>> m = 7.0; } part p2 : Q { attribute :>> m = 5.0; } constraint c1 { p1.m >= 6.0 } constraint c2 { p2.m >= 6.0 }');
    for (const reader of ['check', 'numeric']) expect([said[`${reader} c1`], said[`${reader} c2`]]).toEqual(['T', 'F']);
  }, 60_000);

  // v.p2.load is 5, so M is, and so is every other load: neither M's default nor p4's stands.
  it('takes no default the package lends where a part fixes the value for all', async () => {
    const said = await says('part def Q { attribute m : Real; } attribute M : Real default = 9.0; bind Q::m = M; part p4 : Q { attribute :>> m default = 7.0; } part def W { attribute L : Real; part p2 : Q; bind p2.m = L; } part v : W { attribute :>> L = 5.0; } part p3 : Q; constraint c1 { p3.m <= 6.0 } constraint c2 { v.p2.m <= 6.0 }', ['numeric']);
    expect(said).toEqual({ 'numeric c1': 'T', 'numeric c2': 'T' });
  }, 60_000);

  it('reads the value an edit gave, not the text it was written with', async () => {
    const m = await load('part def E { attribute r : Real default = 1.0; } part def Car { attribute L : Real = 50.0; part left : E; bind left.r = L; } part h { part b : Car; constraint c { b.left.r <= 6.0 } }');
    const c = () => [checkConstraints(m), checkConstraintsNumeric(m)].map((rows) => rows.find((r) => m.get(r.id)?.declaredName === 'c')?.result);
    expect(c()).toEqual(['violated', 'violated']);
    m.setAttrs(resolveFullName(m, 'P::Car::L', null)!.id, { value: 5.0 });
    expect(c()).toEqual(['satisfied', 'satisfied']);
  }, 60_000);

  // r is the lamp, so what the part binds r's v to is the lamp's v: 28 and 36, or 28 twice.
  it.each([
    ['in a part', 'part b { part two : L { attribute :>> v = 36.0; } ref part r : L = lamp; bind r.v = two.v; }', '-'],
    ['in a usage of a definition', 'part def B { part two : L { attribute :>> v = 36.0; } ref part r : L = lamp; } part b : B { bind r.v = two.v; }', '-'],
    ['in a definition that a usage has', 'part def B { part two : L { attribute :>> v = 36.0; } ref part r : L = lamp; bind r.v = two.v; } part b : B;', '-'],
    ['by a reference to a reference', 'part b { part two : L { attribute :>> v = 36.0; } ref part q : L = lamp; ref part r : L = q; bind r.v = two.v; }', '-'],
    ['to the same value', 'part b { part two : L { attribute :>> v = 28.0; } ref part r : L = lamp; bind r.v = two.v; }', 'T'],
    ['to a default, which gives way', 'part b { part two : L { attribute :>> v default = 36.0; } ref part r : L = lamp; bind r.v = two.v; }', 'T'],
    ['to one of another lamp', 'part lamp2 : L { attribute :>> v = 36.0; } part b { part two : L { attribute :>> v = 36.0; } ref part r : L = lamp2; bind r.v = two.v; }', 'T'],
  ])('a thing bound by a reference to it, %s', async (_, text, right) => {
    const said = await says(`part def L { attribute v : Real; } part lamp : L { attribute :>> v = 28.0; } ${text} constraint c { lamp.v <= 30.0 }`, ['check', 'numeric']);
    expect(said['check c']).toBe(right);
    expect(['-', right]).toContain(said['numeric c']);
  }, 60_000);

  // A holds a B and B holds an A, without end: that is no model of anything, but the check still has to come to its end.
  it('comes to an end where two definitions contain one another', async () => {
    const m = await load('part def A { attribute r : Real; part b1 : B; bind b1.s = r; } part def B { attribute s : Real; part a1 : A; bind a1.r = s; } part x : A; constraint c { x.r >= 2.0 } attribute k : Real = 1.0; attribute n : Real = 2.0; bind k = n;');
    expect(checkConstraints(m).find((r) => m.get(r.id)?.declaredName === 'c')?.result).toBe('unknown');
  }, 30_000);
});
