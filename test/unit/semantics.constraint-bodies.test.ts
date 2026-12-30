/** A constraint that has its body from elsewhere, read as that body with its values in it ({@link ../../src/semantics/constraint-bodies}). */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { consistencyReport, contractReport } from '../../src/api/verification';
import { checkConstraints } from '../../src/semantics/evaluate-model';
import { pathValuesNested } from '../../src/semantics/path-values';
import { parseModel, serializeModel } from '../../src/text/index';
import { modelOf, readingOf } from '../support/calc-calls';
import { answers } from '../support/forms';

const LIMIT = 'constraint def Limit { in m : Real; in most : Real; m <= most }';
const SUM = 'private import NumericalFunctions::sum;';
const MASS = 'constraint def Heavy { in m : MassValue; in most : MassValue; m <= most }';

describe('answers that were wrong', () => {
  it('a name of another place is not the parameter of the same name', async () => {
    const got = await answers('package Cfg { attribute m : Real = 500.0; } constraint def L { in m : Real; in most : Real; Cfg::m <= most } part v { attribute mass : Real = 50.0; constraint ok : L { in m = mass; in most = 100.0; } }');
    expect(got['v::ok']).toBe('FFFF');
  });

  it('a value given by a path into a constraint counts', async () => {
    const got = await answers(`${LIMIT} part def V { attribute mass : Real = 150.0; constraint ok : Limit { in m = mass; in most default = 100.0; } constraint c { mass <= ok.most } } part v : V { attribute :>> ok.most = 200.0; }`);
    expect(got['V::ok']).toBe('----');
    expect(got['V::c in v']).not.toContain('F');
  });

  it('a plain number beside a quantity is not read in the unit of the feature that came to stand there', async () => {
    const got = await answers('constraint def LimN { in m : MassValue; m <= 5.0 } part v { attribute a : MassValue = 4000 [g]; attribute b : MassValue = 4 [kg]; constraint ca : LimN { in m = a; } constraint cb : LimN { in m = b; } }');
    expect([got['v::ca'], got['v::cb']]).toEqual(['----', '----']);
  });

  it('a clause that names a constraint asks it with its own values', async () => {
    const got = await answers('constraint lim { in m : Real default = 1.0; in most : Real default = 100.0; m <= most } part v { attribute mass : Real = 120.0; assert lim { in m = mass; in most = 100.0; } }');
    expect(got.lim, 'one of the constraints it is has other values').toBe('----');
    expect(got['v::lim'].slice(0, 2)).toBe('FF');
  });

  it('a requirement is judged by the constraint it requires', async () => {
    const text = `${LIMIT} constraint def Least { in m : Real; in least : Real; m >= least } part def V { attribute mass : Real; }
      requirement def R { subject v : V; require constraint a : Limit { in m = v.mass; in most = 100.0; } } requirement def S { subject v : V; require constraint b : Least { in m = v.mass; in least = 200.0; } }
      part v1 : V { attribute :>> mass = 150.0; } satisfy requirement r : R by v1; satisfy requirement s : S by v1;`;
    const got = await answers(text);
    expect([got['R::a in v1'], got['S::b in v1']]).toEqual(['--FF', '--FF']);
    const model = await modelOf(text);
    expect(JSON.stringify(await contractReport(model))).toContain('v.mass <= 100.0');
    expect(JSON.stringify((await consistencyReport(model)).groups.map((g) => g.core))).toContain("v.mass <= 100.0");
  }, 30_000);

  it('a constraint with two bodies is not read by one of them', async () => {
    const def = 'constraint def Both :> Limit { in m : Real; in most : Real; m >= 0.0 }';
    expect((await answers(`${LIMIT} ${def} part v { attribute mass : Real = 50.0; constraint both : Both { in m = mass; in most = 10.0; } }`))['v::both']).toBe('----');
  });

  it.each([
    ['assert lim { mass >= 1.0 }', 'lim', 'unknown'],
    ['assert constraint q :> lim { mass >= 1.0 }', 'q', 'unknown'],
    ['assert lim;', 'lim', 'violated'],
    ['require lim;', 'lim', 'violated'],
  ])('a clause beside the constraint it refers to: %s', async (clause, name, result) => {
    const model = await modelOf(`part v { attribute mass : Real = 50.0; constraint lim { mass <= 10.0 } ${clause} }`);
    const { id } = model.all().find((e) => e.declaredName === name && typeof e.attrs.requirementRole === 'string')!;
    expect(checkConstraints(pathValuesNested(model)).find((c) => c.id === id)?.result).toBe(result);
  });

  it('an instance reads the units of its own values', async () => {
    const got = await answers(`constraint def More { in x : MassValue; in z : MassValue; x > z } part def H { attribute a : MassValue default = 3 [kg]; attribute most : MassValue = 2 [kg]; constraint t : More { in x = a; in z = most; } constraint i { a > most } } part h : H { attribute :>> a = 1500 [g]; }`);
    expect(got['H::t in h']).toBe('FFFF');
    expect(got['H::t in h']).toBe(got['H::i in h']);
  });

  it.each(['a.b#(1)', '(1..2)->forAll {in n; n > 0}'])('a feature with a value this tool does not read is not solved for: %s', async (value) => {
    const got = await answers(`part h { attribute a : Real; attribute b : Real = 2.0; attribute most : Real = 9.0; attribute total : Real = ${value}; constraint c { total == most } }`);
    expect(got['h::c'][1]).toBe('-');
  });

  it('a constraint of which there is none says nothing', async () => {
    const got = await answers(`${LIMIT} part v { attribute mass : Real = 50.0; constraint a [0] : Limit { in m = mass; in most = 10.0; } constraint b [0] { mass <= 10.0 } assert constraint c [0..1] { mass <= 10.0 } constraint d [0..1] { mass <= 10.0 } }`);
    expect([got['v::a'], got['v::b'], got['v::c'], got['v::d'].slice(0, 2)]).toEqual(['----', '----', '----', 'FF']);
  });

  it('a constraint of one part is not asked of another part of the same definition', async () => {
    const got = await answers(`${LIMIT} part def H { attribute a : Real; } part h : H { attribute :>> a = 3.0; } part x : H { constraint k : Limit { in m = a; in most = 5.0; } constraint i { a <= 5.0 } }`);
    expect(got).toEqual({ 'x::k': '----', 'x::i': '----' });
  });

  it('a default stands against an assertion, whether its body is written here or elsewhere', async () => {
    const got = await answers('constraint def Eq { in a : Real; in b : Real; a == b } part q { attribute L : Real default = 9.0; attribute K : Real = 50.0; assert constraint e : Eq { in a = L; in b = K; } constraint c { L <= 10.0 } } part r { attribute L : Real default = 9.0; attribute K : Real = 50.0; assert constraint e { L == K } constraint c { L <= 10.0 } }');
    expect([got['q::e'].slice(0, 2), got['q::c'].slice(0, 2)]).toEqual(['FF', 'TT']);
    expect([got['q::e'], got['q::c']]).toEqual([got['r::e'], got['r::c']]);
  });
});

describe('a value from around, given to the parameter of its name', () => {
  const CAP = 'constraint def Under { in m : Real; in cap : Real; m <= cap }';
  const beside = (from: string): string => `part v { attribute mass : Real = 50.0; constraint a : Under { in m = mass; in cap = ${from}; } constraint b { mass < cap } constraint c { mass > cap } }`;
  it.each([
    ['of the package', `${CAP} attribute cap : Real = 100.0; ${beside('P::cap')}`, 'v'],
    ['of the package, by a binding', `${CAP} attribute cap : Real = 100.0; ${beside('P::cap').replace('cap = P::cap;', 'cap; bind cap = P::cap;')}`, 'v'],
    ['of the package, worked out of another', `${CAP} attribute half : Real = 50.0; attribute cap : Real = half * 2.0; ${beside('P::cap')}`, 'v'],
    ['of the part around it', `${CAP} part def Outer { attribute cap : Real = 100.0; ${beside('Outer::cap')} }`, 'Outer::v'],
  ])('%s, is read there and by the constraints beside it', async (_, text, at) => {
    const got = await answers(text);
    expect(['a', 'b', 'c'].map((n) => got[`${at}::${n}`])).toEqual(['TTTT', 'TTTT', 'FFFF']);
  });
});

describe('a constraint of another part', () => {
  const V = 'part def V { attribute mass : Real; constraint c { mass <= 5.0 } }';
  it.each([
    ['by a path', 'part car : V { part eng : V; assert constraint k :> eng.c; constraint d { mass <= 5.0 } }', 'car::k', '`eng.c` is a constraint of `eng`, and this tool reads one only where it is declared or inherited'],
    ['named after `assert`', 'part car : V { part eng : V; assert eng.c; constraint d { mass <= 5.0 } }', 'car::«ConstraintUsage»', '`eng.c` is a constraint of `eng`, and this tool reads one only where it is declared or inherited'],
    ['of the part around it', 'part car : V { part eng : V { assert constraint k :> car::c; constraint d { mass <= 5.0 } } }', 'car::eng::k', '`car::c` is a constraint of `car`, and this tool reads one only'],
    ['of a part beside it', 'part a : V { attribute :>> mass = 9.0; } part car : V { constraint k :> a.c; constraint d { mass <= 5.0 } }', 'car::k', '`a.c` is a constraint of `a`, and this tool reads one only'],
  ])('says nothing of the part it is named in: %s', async (_, parts, k, why) => {
    const text = `${V} ${parts}`;
    const got = await answers(text);
    expect(got[k], k).toBe('----');
    expect(got[k.replace(/[^:]+$/, 'd')], 'nothing says what the mass of the part itself is').toBe('----');
    const model = await modelOf(text);
    const rows = new ModelApi(model).checkConstraints().filter((c) => model.qualifiedName(c.id) === `P::${k}`);
    expect(rows.map((c) => c.message).join()).toContain(why);
  }, 30_000);

  it.each(['constraint k :> v::c;', 'assert v::c;', 'assert v.c;', 'constraint k :> P::v::c;', 'require v::c;', 'assume P::v::c;'])('is named through its part in the saved text: %s', (clause) => {
    const holder = /^(?:require|assume)/.test(clause) ? 'requirement r' : 'part w';
    const saved = serializeModel(parseModel(`package P { part def V { attribute mass : Real; constraint c { mass <= 5.0 } } part v : V; ${holder} { ${clause} } }`).model!);
    expect(saved).toContain(clause);
    expect(serializeModel(parseModel(saved).model!)).toBe(saved);
  });

  it('is one of the part itself where that has it by its definition', async () => {
    const got = await answers(`${V} part car : V { attribute :>> mass = 9.0; assert constraint k :> c; } part cab : V { attribute :>> mass = 9.0; assert constraint k { mass <= 5.0 } }`);
    expect(got['car::k'].slice(0, 2)).toBe('FF');
    expect(got['car::k']).toBe(got['cab::k']);
  }, 30_000);
});

describe('the constraint a clause names', () => {
  const OUTER = 'constraint lim { in m : Real; in most : Real default = 60.0; m <= most }';
  it('is the inherited one before one further out', async () => {
    const got = await answers(`${OUTER} part def V { attribute mass : Real default = 50.0; constraint lim { in m : Real; m <= 10.0 } } part v : V { assert lim { in m = mass; } constraint loose { mass <= 60.0 } }`);
    expect(got['v::lim'].slice(0, 2)).toBe('FF');
    expect(got['v::loose'].slice(0, 2)).toBe('TT');
  }, 30_000);

  it('lends no proof of the one further out', async () => {
    const got = await answers(`${OUTER} part def V { attribute mass : Real; constraint lim { in m : Real; m <= 70.0 } } part v : V { assert lim { in m = mass; } constraint c { mass <= 60.0 } constraint d { mass <= 70.0 } }`);
    expect([got['v::c'], got['v::d'][2]]).toEqual(['----', 'T']);
  }, 30_000);

  it('is the one further out where nothing nearer has the name, though the clause itself has it', async () => {
    const got = await answers(`${OUTER} part v { attribute mass : Real = 50.0; assert lim { in m = mass; } } requirement r { attribute x : Real = 70.0; require lim { in m = x; } }`);
    expect([got['v::lim'].slice(0, 2), got['r::lim']]).toEqual(['TT', 'FFFF']);
  });
});

// The solver proves nothing over a model with two inherited features of one name.
describe('two generals of which neither specialises the other', () => {
  const L = `constraint def L { in m : Real; in most : Real default = 100.0; m <= most } constraint def B :> L { in m : Real; in most : Real default = 6.0; } constraint def C :> L { in m : Real; in most : Real default = 60.0; }`;
  it.each(['B, C', 'C, B'])('leave the usage unread where they state different values: %s', async (order) => {
    const got = await readingOf(`${L} constraint def D :> ${order}; part v { attribute mass : Real = 50.0; constraint k : D { in m = mass; } }`);
    expect(got.why[0]).toMatch(/`most` has one value from `[BC]` and another from `[BC]`, and neither of them specialises the other/);
  });

  it('leave a constraint that redefines one and is typed by the other unread', async () => {
    const got = await answers(`constraint def L { in m : Real; in most : Real default = 60.0; m <= most } constraint def Tight :> L { in m : Real; in most : Real default = 10.0; } part def V { attribute mass : Real = 50.0; constraint k : L { in m = mass; in most default = 60.0; } } part v : V { constraint kk :>> k : Tight; }`);
    expect(got['v::kk']).toBe('----');
  });

  it('are read where they state the same, or the usage states its own', async () => {
    const got = await answers(`${L.replace('60.0', '6.0')} part v { attribute mass : Real = 50.0; constraint k : B, C { in m = mass; } constraint l : B, C { in m = mass; in most = 50.0; } }`);
    expect([got['v::k'], got['v::l']]).toEqual(['FF-F', 'TT-T']);
  }, 30_000);

  it('give way to one that specialises both', async () => {
    const got = await answers(`${L} constraint def D :> B, C { in m : Real; in most : Real default = 50.0; } part v { attribute mass : Real = 50.0; constraint k : D { in m = mass; } }`);
    expect(got['v::k']).toBe('TT-T');
  });
});

describe('a body with its values in it', () => {
  it.each([
    ['by name', LIMIT, 'constraint k : Limit { in m = mass; in most = 100.0; }', 'mass <= 100.0'],
    ['by redefinition', LIMIT, 'constraint k : Limit { in :>> most = 100.0; in :>> m = mass; }', undefined],
    ['of attributes', 'constraint def Limit { attribute m : Real; attribute most : Real; m <= most }', 'constraint k : Limit { attribute redefines most = 100.0; :>> m = mass; }', 'mass <= 100.0'],
    ['an expression', LIMIT, 'constraint k : Limit { in m = mass + 1.0; in most = 100.0; }', '(mass + 1.0) <= 100.0'],
    ['a name in quotes', "constraint def Limit { in 'my m' : Real; 'my m' <= 1.0 }", "constraint k : Limit { in 'my m' = mass; }", 'mass <= 1.0'],
    ['in a unit', MASS, 'attribute w : MassValue = 3 [kg]; constraint k : Heavy { in m = w; in most = 2000 [g]; }', 'w <= (2000 [g])'],
    ['by a binding', LIMIT, 'constraint k : Limit { in m = mass; in most; } bind k.most = top;', 'mass <= top'],
    ['by a binding inside', LIMIT, 'constraint k : Limit { in m = mass; in most; bind most = top; }', 'mass <= top'],
    ['by a binding over a default', LIMIT, 'constraint k : Limit { in m = mass; in most default = 1.0; } bind k.most = top;', 'mass <= top'],
    ['the owner named', LIMIT, 'constraint k : Limit { in m = v::mass; in most = 100.0; }', 'mass <= 100.0'],
    ['the owner named, beside a parameter of that name', 'constraint def Limit { in mass : Real; in top : Real; mass <= top }', 'constraint k : Limit { in mass = v::mass; in top = v::top; }', 'mass <= top'],
    ['a default of the definition', 'constraint def Limit { in m : Real; in most : Real default = 7.0; m <= most }', 'constraint k : Limit { in m = mass; }', 'mass <= 7.0'],
    ['a default of the definition over another parameter', 'constraint def Limit { in m : Real; in most : Real default = m + 1.0; m <= most }', 'constraint k : Limit { in m = mass; }', 'mass <= (mass + 1.0)'],
    ['a value of the definition that is no parameter', 'constraint def Limit { in m : Real; attribute most : Real = 7.0; m <= most }', 'constraint k : Limit { in m = mass; }', 'mass <= 7.0'],
    ['a path from a parameter', 'part def E { attribute w : Real = 2.0; } constraint def Limit { in e : E; e.w <= 7.0 }', 'part e : E; constraint k : Limit { in e = v::e; }', 'e.w <= 7.0'],
    ['a feature of a package', 'package Cfg { attribute lim : Real = 9.0; constraint def Limit { in m : Real; m <= lim } }', 'constraint k : Cfg::Limit { in m = mass; }', 'mass <= P::Cfg::lim'],
    ['a call in the body', 'calc def Dbl { in x : Real; return : Real = x * 2.0; } constraint def Limit { in m : Real; Dbl(m) <= 7.0 }', 'constraint k : Limit { in m = mass; }', '(mass * 2.0) <= 7.0'],
    ['a call in a value', 'calc def Dbl { in x : Real; return : Real = x * 2.0; } constraint def Limit { in m : Real; m <= 7.0 }', 'constraint k : Limit { in m = Dbl(mass); }', '(mass * 2.0) <= 7.0'],
    ['through another constraint', LIMIT, 'constraint lim : Limit { in m = mass; in most default = 5.0; } assert constraint k :> lim;', 'mass <= 5.0'],
    ['with no value for one', LIMIT, 'constraint k : Limit { in m = mass; in most; }', 'mass <= k.most'],
    ['a value of a package that is imported here', `package Cfg { attribute lim : Real = 9.0; } ${LIMIT}`, 'private import Cfg::*; constraint k : Limit { in m = mass; in most = Cfg::lim; }', 'mass <= Cfg::lim'],
    ['a unit in quotes', 'constraint def Limit { in t : ThermodynamicTemperatureValue; in most : ThermodynamicTemperatureValue; t <= most }', "attribute t : ThermodynamicTemperatureValue = 20 ['°C']; constraint k : Limit { in t = v::t; in most = 25 ['°C']; }", "t <= (25 ['°C'])"],
    ['a sum as a value', `part def W { attribute mass : Real default = 10.0; } ${LIMIT}`, 'part w : W[4]; constraint k : Limit { in m = sum(w.mass); in most = 40.0; }', '(4 * w.mass) <= 40.0'],
    ['a short name in the body', 'constraint def Limit { in <m1> m : Real; in most : Real; m1 <= most }', 'constraint k : Limit { in m = mass; in most = 4.0; }', 'mass <= 4.0'],
    ['no value for a definition that is a special', `${LIMIT} constraint def Tight :> Limit { in m : Real; in most : Real = 10.0; }`, 'constraint k : Tight { in m = mass; }', 'mass <= 10.0'],
  ])('%s', async (what, defs, use, text) => {
    const got = await readingOf(`${SUM} ${defs} part v { attribute mass : Real = 50.0; attribute top : Real = 60.0; ${use} }`);
    // The place of a parameter in the usage is its place in the definition.
    if (what === 'by redefinition') expect(got.why[0]).toContain('the name and the position disagree');
    else expect(got).toEqual({ text, why: [] });
  });

  it.each(['require', 'assume'])('of the constraint `%s` names', async (word) => {
    const model = await modelOf(`constraint lim { in m : Real; in most : Real; m <= most } requirement r { attribute x : Real = 3.0; ${word} lim { in m = x; in most = 2.0; } }`);
    expect((await contractReport(model)).contracts.flatMap((c) => [...c.assumptions, ...c.guarantees]).map((c) => c.expression)).toEqual(['x <= 2.0']);
  });
});

describe('what is not put in, and why', () => {
  it.each([
    ['itself', LIMIT.replace(/\bm\b/g, 'mass'), 'constraint k : Limit { in mass = mass; in most = 1.0; }', '`v::mass` is the feature beside it'],
    ['bound twice', LIMIT, 'constraint k : Limit { in m = mass; in most; } bind k.most = top; bind k.most = mass;', '`most` is bound more than once'],
    ['given and bound', LIMIT, 'constraint k : Limit { in m = mass; in most = 5.0; } bind k.most = top;', '`most` is given a value and is bound as well'],
    ['given twice', LIMIT.replace('most : Real', 'most : Real = 3.0'), 'constraint k : Limit { in m = mass; in most = 5.0; }', '`most` is given two values'],
    ['an unread call', 'constraint def Limit { in m : Real; Odd(m) <= 1.0 } calc def Odd { in x : Real; }', 'constraint k : Limit { in m = mass; }', '`Odd` is not read: it states no result'],
    ['a parameter more', LIMIT, 'constraint k : Limit { in m = mass; in most = 1.0; in more = 2.0; }', '`more` is no parameter of `Limit`'],
    ['another kind', LIMIT, 'attribute w : MassValue = 1 [kg]; constraint k : Limit { in m = w; in most = 1.0; }', '`m` is a Real and `w` is a quantity'],
    ['a name that means something else', 'part def H { attribute z : Real = 1.0; constraint def Limit { in m : Real; m <= z } }', 'attribute z : Real = 2.0; constraint k : H::Limit { in m = mass; }', '`z` means something else where `k` stands'],
  ])('%s', async (_, defs, use, why) => {
    const got = await readingOf(`${defs} part v { attribute mass : Real = 50.0; attribute top : Real = 60.0; ${use} }`);
    expect(got.why[0]).toContain(why);
  });

  it.each([
    ['a redefinition', 'part w : V { constraint :>> k { in :>> m; in :>> most = 9.0; } }'],
    ['a path', 'part w : V { attribute :>> k.most = 9.0; }'],
    ['a binding', 'part w : V { attribute t : Real = 9.0; bind k.most = t; }'],
  ])('a default that a special replaces by %s', async (_, special) => {
    const got = await readingOf(`${LIMIT} part def V { attribute mass : Real = 50.0; constraint k : Limit { in m = mass; in most default = 100.0; } } ${special}`);
    expect(got.why[0]).toContain('`most` is given another value in `w`');
  });

  it('names what has no value', async () => {
    const got = await readingOf(`constraint def Odd { in m : Real; in n : Real; m#(1) <= n } part v { attribute mass : Real; constraint k : Odd { in m = mass; in n; } }`);
    expect(got.why[0]).toMatch(/`mass` and `n` have no value$/);
  });
});
