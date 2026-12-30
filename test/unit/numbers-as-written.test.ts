/**
 * A number means what its digits say, also where 64 bits do not hold it; where that cannot be, nothing is decided from it.
 * A Real is a real number and an Integer an integer, of any size.
 */
import { describe, expect, it } from 'vitest';
import { asKept } from '../../src/semantics/numbers-put-in';
import { linkBudgetReport } from '../../src/semantics/link-budgets';
import { variabilityReport } from '../../src/semantics/variability';
import { serializeUserModelSignals } from '../../src/text/health';
import { loadModelText } from '../../src/text/load';
import { parseModel } from '../../src/text';
import { validate } from '../../src/validation';
import { held } from '../support/held';

const LONG = `attribute n : Integer = 9007199254740993; attribute m : Integer = 9007199254740992;
    assert constraint a_F { n == 9007199254740992 } assert constraint b_T { n == 9007199254740993 } assert constraint c_F { n == m } assert constraint d_T { n > m }
  attribute v : Real = 3.14159265358979323846264338; assert constraint k_T { v == 3.14159265358979323846264338 } assert constraint l_F { v == 3.14159265358979323846264339 } assert constraint l2_T { v > 3.14 }
  attribute u : Real = 0.1; assert constraint i_T { u == 0.1 } assert constraint j_T { u + 0.2 == 0.3 }
  attribute w : Integer = 9007199254740993 + 0; assert constraint m_F { w == 9007199254740992 }
  attribute x : Real = 9007199254740993.0 * 1.0; assert constraint o_F { x == 9007199254740992.0 }
  attribute big : Integer = 123456789012345678901234567890; assert constraint p_F { big == 123456789012345678901234567891 } assert constraint p_T { big > 5 }
  attribute zz : Real = 0.30000000000000004; assert constraint z_F { zz == 0.3 }
  assert constraint zero_T { 0e-500 == 0.0 }`;
const LONG_ELSEWHERE = `private import ISQ::*; private import SI::*;
  attribute m : MassValue = 9007199254740993 [kg]; assert constraint f_F { m == 9007199254740992 [kg] } assert constraint f_T { m == 9007199254740993 [kg] } assert constraint g_T { m > 9007199254740992000 [g] }
  attribute neg : Integer = -9007199254740993; assert constraint h_F { neg == -9007199254740992 } assert constraint h_T { neg < -9007199254740992 }
  attribute pw : Real = 2.0 ** 60.0; assert constraint i_T { pw == 1152921504606846976 } assert constraint i_F { pw == 1152921504606846977 }
  part def A { attribute n : Integer default = 9007199254740993; } part a : A; part b : A { attribute :>> n = 9007199254740992; } assert constraint j_T { a.n > b.n } assert constraint j_F { a.n == b.n }
  requirement def R { subject u : A; require constraint r_F { u.n <= 9007199254740992 } } requirement r : R; satisfy r by a;
  assert constraint q_T { 9007199254740993 * 2 == 18014398509481986 } assert constraint q_F { 9007199254740993 * 2 == 18014398509481984 }`;

const PAST = `  assert constraint e_T { 1e400 > 1e399 } assert constraint f_T { 1e-400 > 0.0 }
  attribute r : Real = 1e400; attribute q : Real = 1e399; assert constraint g_T { r > q } assert constraint g_F { r == q }
  attribute t : Real = 1e-400; assert constraint h_T { t > 0.0 } assert constraint h_F { t == 0.0 }
  attribute ov : Real = 1e300; assert constraint ov_T { ov * ov > 1e308 } assert constraint ov_F { ov * ov == ov * ov * 2.0 }
  attribute s : Real = 1e-200; attribute z : Real = s * s; assert constraint a_F { z == 0.0 } assert constraint b_T { z > 0.0 } assert constraint c_F { s ** 2.0 == 0.0 } assert constraint c2_T { s * 0.0 == 0.0 } assert constraint c3_T { s - s == 0.0 } assert constraint c4_T { 6.0 % 3.0 == 0.0 }
  attribute l : Real = 1e300; assert constraint d_F { l * l == l * l * 2.0 } assert constraint e2_F { l * l / l == 1.0 }`;

describe('a number the storage does not hold', () => {
  // The requirement `r` is asked of `a`, which a proof has a row for.
  it('is itself and no other, in a value, a relation, a list of parts and a requirement', async () => {
    for (const [body, rows] of [[LONG, 15], [LONG_ELSEWHERE, 13]] as const) expect(await held(body)).toEqual({ wrong: [], undecided: [], rows });
  }, 60_000);

  it('decides nothing where it is too large or too small, and so with a result', async () => {
    const r = await held(PAST);
    expect(r.wrong).toEqual([]);
    expect(r.undecided).toEqual(expect.arrayContaining(['e_T', 'f_T', 'g_T', 'g_F', 'h_T', 'h_F', 'ov_F', 'a_F', 'd_F']));
    expect(r.undecided.some((x) => /c[234]_T/.test(x))).toBe(false);
  });

  it('is said to be too large, and saved as it is written', async () => {
    const { model } = await loadModelText('package P { private import ScalarValues::*; attribute x : Real = 1e400; attribute n : Integer = 9007199254740993; }', { fileName: 'm.sysml' });
    const said = validate(model!);
    expect(said.map((d) => [d.ruleId, d.severity])).toEqual([['number-not-kept', 'info']]);
    expect(said[0]!.message).toContain('1e400');
    expect(serializeUserModelSignals(model!).text).toMatch(/= 1e400;[^]*= 9007199254740993;/);
  });

  it('is said to be too small with the number, where the model keeps no text of it', () => {
    expect(validate(parseModel('package P { attribute t = 1e-320; }').model).map((d) => d.message)[0]).toContain('The number 1e-320 of P::t is too small');
  });

  it('is written as numbers it does hold, whose sum it is', () => {
    expect(asKept('0.1')).toBeNull();
    expect(asKept('9007199254740992')).toBeNull();
    expect(asKept('0.000')).toBeNull();
    expect(asKept('0e-500')).toBeNull();
    for (const text of ['9007199254740993', '123456789012345678901234567890', '1000000000000000000000000000001', '9999999999999999.5']) {
      const [whole, part = ''] = text.split('.');
      const exact = (t: string): bigint => {
        const [, d, e = '0'] = /^(\d+)(?:e(-?\d+))?$/.exec(t)!;
        return BigInt(d!) * 10n ** BigInt(Number(e) + part.length);
      };
      const kept = asKept(text)!.split(' + ');
      expect(kept.reduce((a, t) => a + exact(t), 0n)).toBe(BigInt(whole! + part));
      for (const t of kept) expect(t.replace(/e.*/, '').length).toBeLessThanOrEqual(15);
    }
    expect(asKept('1e400')).toBeUndefined();
    expect(asKept('1e-400')).toBeUndefined();
    expect(asKept('9'.repeat(200))).toBeUndefined();
  });
});

it('a family and a budget read it so too, through a value that is worked out', async () => {
  const family = async (value: string, relation: string): Promise<string> => {
    const { model } = await loadModelText(`package P { part def Q { attribute q = 1.0; } part def Fam { attribute a = ${value}; attribute b = a + 0.0; variation part pt : Q { variant part va; variant part vb; } assert constraint { ${relation} and pt.q > 0.0 } } }`, { library: 'none' });
    return variabilityReport(model!).owners[0]!.evaluations[0]!.verdict;
  };
  for (const name of ['a', 'b']) {
    expect(await family('0.30000000000000001', `${name} == 0.3`), name).toBe('violated');
    expect(await family('0.30000000000000001', `${name} > 0.3`), name).toBe('holds');
    expect(await family('0.3', `${name} == 0.3`), name).toBe('holds');
    expect(await family('9007199254740993', `${name} == 9007199254740992`), name).toBe('violated');
  }
  const C = '@SysproseVerification::LinkBudget';
  const budget = async (capacity: string, demand: string): Promise<string | undefined> => {
    const { model } = await loadModelText(`package P { part def A { port p1; } part def B { port p2; } part a : A; part b : B; connection l connect a.p1 to b.p2 { ${C} { attribute capacity = ${capacity}; attribute unit = "kbit/s"; } } flow f from a.p1 to b.p2 { ${C} { attribute demand = ${demand}; } } allocate f to l; }`, { library: 'none' });
    return (await linkBudgetReport(model!)).rows.find((r) => r.link === 'P::l')?.verdict;
  };
  expect(await budget('0.3', '0.30000000000000001')).toBe('refuted');
  expect(await budget('0.30000000000000001', '0.30000000000000001')).toBe('proved');
}, 60_000);
