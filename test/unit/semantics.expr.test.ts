import { describe, it, expect } from 'vitest';
import { parseExpr, evaluate } from '../../src/semantics/index';
import { exprEqual, exprRef, writtenChains } from '../../src/semantics/expr';
import { evaluateDecided } from '../../src/semantics/exact';

/** Evaluate a source string against an optional variable map. */
function evalStr(src: string, vars: Record<string, unknown> = {}): unknown {
  const r = evaluate(parseExpr(src), (name) => (name in vars ? vars[name] : undefined));
  return 'value' in r ? r.value : Symbol.for('unknown');
}

const UNKNOWN = Symbol.for('unknown');

describe('semantics — expression parser + evaluator', () => {
  it('respects arithmetic precedence: 2 + 3 * 4 === 14', () => {
    expect(evalStr('2 + 3 * 4')).toBe(14);
  });

  it('handles parentheses and scope: (a + b)', () => {
    expect(evalStr('(a + b)', { a: 3, b: 4 })).toBe(7);
    expect(evalStr('(a + b) * 2', { a: 3, b: 4 })).toBe(14);
  });

  it('right-associative exponentiation', () => {
    expect(evalStr('2 ^ 3 ^ 2')).toBe(512); // 2^(3^2)
  });

  it('evaluates boolean logic: true and (1 < 2)', () => {
    expect(evalStr('true and (1 < 2)')).toBe(true);
    expect(evalStr('false or (2 < 1)')).toBe(false);
    expect(evalStr('not (1 == 1)')).toBe(false);
    expect(evalStr('true xor false')).toBe(true);
    expect(evalStr('false implies true')).toBe(true);
    expect(evalStr('true implies false')).toBe(false);
  });

  it('groups connectives by KerML Table 6: `implies` to the left, `xor` above `or` (FP2)', () => {
    // KerML 8.2.5.8.1, Table 6: every binary operator but `^` groups to the
    // left, and `and` > `xor` > `or` > `implies`.
    expect(evalStr('false implies false implies false')).toBe(false); // (F → F) → F; to the right it was T
    expect(evalStr('true or true xor true')).toBe(true); // T or (T xor T); `(T or T) xor T` was F
    expect(evalStr('false xor true or false')).toBe(true);
    for (const [text, twin] of [
      ['a implies b implies c', '(a implies b) implies c'],
      ['a or b implies c implies d', '((a or b) implies c) implies d'],
      ['a or b xor c', 'a or (b xor c)'],
      ['a xor b or c xor d', '(a xor b) or (c xor d)'],
      ['a xor b or c', '(a xor b) or c'],
      ['a and b xor c', '(a and b) xor c'],
      ['a xor b xor c', '(a xor b) xor c'],
    ]) {
      expect(exprEqual(parseExpr(text), parseExpr(twin)), text).toBe(true);
    }
  });

  it('evaluates comparisons', () => {
    expect(evalStr('3 <= 3')).toBe(true);
    expect(evalStr('3 < 3')).toBe(false);
    expect(evalStr('5 >= 2')).toBe(true);
    expect(evalStr('5 != 2')).toBe(true);
  });

  it('lexes a lone `=` as a distinct operator, not silently folded to `==` (finding L3)', () => {
    const node = parseExpr('a = b');
    expect(node.kind).toBe('binary');
    expect((node as { op: string }).op).toBe('='); // was silently rewritten to '=='
    // `==` remains its own distinct operator.
    expect((parseExpr('a == b') as { op: string }).op).toBe('==');
    // Evaluator keeps lenient equality for `=`, so evaluation behaviour is unchanged.
    expect(evalStr('a = b', { a: 1, b: 1 })).toBe(true);
    expect(evalStr('a = b', { a: 1, b: 2 })).toBe(false);
  });

  it('conditional: if 1 < 2 then 10 else 0 === 10', () => {
    expect(evalStr('if 1 < 2 then 10 else 0')).toBe(10);
    expect(evalStr('if 1 > 2 then 10 else 0')).toBe(0);
  });

  it('conditional (S2): `if c ? a else b` is the `then` spelling, one node for either', () => {
    for (const [q, t] of [
      ['if 1 < 2 ? 10 else 0', 'if 1 < 2 then 10 else 0'],
      ['if a > 1 ? p.q else -r', 'if a > 1 then p.q else -r'],
      ['(if a ? b else c) + 1', '(if a then b else c) + 1'],
      // the nested form: an `if` in the else branch, bare or parenthesised, and one in the then branch
      ['if a ? 1 else if b ? 2 else 3', 'if a then 1 else if b then 2 else 3'],
      ['if a ? (if b ? 1 else 2) else 3', 'if a then (if b then 1 else 2) else 3'],
      // the two spellings may be mixed in one expression
      ['if a ? 1 else if b then 2 else 3', 'if a then 1 else if b then 2 else 3'],
    ] as const) {
      expect(exprEqual(parseExpr(q), parseExpr(t)), q).toBe(true);
    }
    expect(evalStr('if 1 < 2 ? 10 else 0')).toBe(10);
    expect(evalStr('if 1 > 2 ? 10 else 0')).toBe(0);
    expect(evalStr('if a ? 1 else if b ? 2 else 3', { a: false, b: true })).toBe(2);
    // the branches are not swapped: the condition's truth picks the first
    expect(parseExpr('if a ? 1 else 2')).toMatchObject({ kind: 'if', then: { value: 1 }, else: { value: 2 } });
  });

  it('conditional (S2): a `?` anywhere but after an `if` condition is not read', () => {
    for (const text of [
      'a ? b',                         // no `if`
      'x ?? 1',                        // null coalescing is not added
      'a.? b',                         // a `?` after a `.`
      'if a ? b',                      // no else
      'if ? b else c',                 // no condition
      'if a ? ? b else c',
      'if a ? b then c else d',        // one separator only
      'if a ? b else c ? d else e',    // a conditional starts with `if`
      'if a then b else c ? d else e',
      'if a ? b else c ?',
      '? == 1',
    ]) {
      expect(() => parseExpr(text), text).toThrow(SyntaxError);
    }
  });

  it('unary minus and mixed expressions', () => {
    expect(evalStr('-5 + 3')).toBe(-2);
    expect(evalStr('10 % 3')).toBe(1);
  });

  it('string literals and concatenation', () => {
    expect(evalStr('"foo" + "bar"')).toBe('foobar');
    expect(evalStr('"n=" + 5')).toBe('n=5');
    expect(evalStr('"a" == "a"')).toBe(true);
  });

  it('a single-quoted unrestricted name is a reference, never a string (a string is double-quoted)', () => {
    // 'max load' and 'ref' are names; the scope answers them unquoted, as `declaredName` holds them.
    expect(evalStr("'max load' <= 10.0", { 'max load': 25 })).toBe(false);
    expect(evalStr("'ref' == a * b", { ref: 6, a: 2, b: 3 })).toBe(true);
    expect(evalStr("'ref' == 5")).toBe(UNKNOWN); // no value in scope: unknown, never the string 'ref' compared with 5
    expect(evalStr('"max load" == "max load"')).toBe(true);
    expect(evalStr('"max load" == 5', { 'max load': 5 })).toBe(false); // a double-quoted string stays a string
    // a keyword-like word is a name once quoted, and a path may mix plain and quoted segments
    expect(evalStr("'true' and 'not'", { true: true, not: true })).toBe(true);
    expect(evalStr("'a b'.'c d' + x.'in'", { 'a b.c d': 40, 'x.in': 2 })).toBe(42);
    expect(parseExpr("'a b'.'c d'")).toEqual({ kind: 'ref', path: ['a b', 'c d'] });
    expect(parseExpr("'it\\'s'")).toEqual({ kind: 'ref', path: ["it's"] });
  });

  it('a quoted name holding `.` or `:` is one name (keyed with its quotes), and an empty one is not read', () => {
    // Since a5 PA5 the quote marks are the key: `'a.b'` is one feature, `a.b` the path a then b.
    expect(parseExpr("'a.b' + 1")).toEqual({
      kind: 'binary',
      op: '+',
      left: { kind: 'ref', path: ['a.b'] },
      right: { kind: 'num', value: 1 },
    });
    expect(parseExpr("'A::b' + 1").kind).toBe('binary');
    expect(() => parseExpr("'' + 1")).toThrow(/quoted name|quoted name holding nothing/);
    expect(() => parseExpr("'open + 1")).toThrow(/Unterminated/);
  });

  it('exprRef spells a name the way an expression reads it back', () => {
    expect(exprRef('x')).toBe('x');
    expect(exprRef('a.b')).toBe('a.b');
    expect(exprRef('max load.in')).toBe("'max load'.in"); // `in` is no keyword of the expression lexers
    expect(exprRef('x.if')).toBe("x.'if'");
    expect(exprRef('true')).toBe("'true'");
    expect(parseExpr(exprRef('max load.c d'))).toEqual({ kind: 'ref', path: ['max load', 'c d'] });
    expect(writtenChains("f('a b'.c, d.e) + 'g h'")).toEqual(['f', "'a b'.c", 'd.e', "'g h'"]);
  });

  it('dotted feature-chain references resolve via scope', () => {
    expect(evalStr('a.b.c + 1', { 'a.b.c': 41 })).toBe(42);
  });

  it('returns unknown when a referenced name has no value', () => {
    expect(evalStr('x + 1')).toBe(UNKNOWN);
    expect(evalStr('missing < 10')).toBe(UNKNOWN);
  });

  it('short-circuits logical operators around unknowns', () => {
    // false and <unknown> === false; true or <unknown> === true
    expect(evalStr('false and x')).toBe(false);
    expect(evalStr('true or x')).toBe(true);
    // but unknown genuinely propagates when it matters
    expect(evalStr('true and x')).toBe(UNKNOWN);
    // a false conjunct decides `and` whichever side it is written on (TODO 249: an asserted conjunction's row is the
    // AND of its conjuncts read apart)
    expect(evalStr('x and false')).toBe(false);
    expect(evalStr('x and (1 > 2)')).toBe(false);
    expect(evalStr('x and true')).toBe(UNKNOWN);
  });

  it('a5 F6: one connective table absorbs only a scope miss, never an ill-typed operand', () => {
    // A name with no value is absorbed on either side (KerML 7.4.9.2), `x or true` included.
    expect(evalStr('x or true')).toBe(true);
    expect(evalStr('x implies true')).toBe(true);
    expect(evalStr('(x > 1 and true) or true')).toBe(true);
    // An ill-typed operand (a number, `not` of a number, a division by zero) has no Boolean: never absorbed,
    // nor where a scope miss beside it is wrapped in a further connective.
    for (const x of ['(a + 1)', 'not a', '(a / 0 > 1)', '(x and a)', '(x + true > 1)']) {
      expect(evalStr(`${x} and false`, { a: 2 })).toBe(UNKNOWN);
      expect(evalStr(`${x} or true`, { a: 2 })).toBe(UNKNOWN);
      expect(evalStr(`${x} implies true`, { a: 2 })).toBe(UNKNOWN);
    }
    // The left operand alone still decides, without the right one; xor never absorbs.
    expect(evalStr('false and (a + 1)', { a: 2 })).toBe(false);
    expect(evalStr('true or (a + 1)', { a: 2 })).toBe(true);
    expect(evalStr('false implies (a + 1)', { a: 2 })).toBe(true);
    expect(evalStr('x xor true')).toBe(UNKNOWN);
    // The exact fold reads the same table (it had no `x and false`).
    const decided = (src: string) => {
      const r = evaluateDecided(parseExpr(src), (n) => (n === 'a' ? 2 : undefined));
      return 'value' in r ? r.value : UNKNOWN;
    };
    expect(decided('x and false')).toBe(false);
    expect(decided('x or true')).toBe(true);
    expect(decided('(a + 1) implies true')).toBe(UNKNOWN);
    expect(decided('(x + true > 1) and false')).toBe(UNKNOWN);
  });

  it('produces a well-formed AST for a compound expression', () => {
    const ast = parseExpr('a + b * 2');
    expect(ast.kind).toBe('binary');
    // top node is '+', right child is '*'
    if (ast.kind === 'binary') {
      expect(ast.op).toBe('+');
      expect(ast.right.kind).toBe('binary');
    }
  });

  it('throws on malformed input', () => {
    expect(() => parseExpr('1 +')).toThrow();
    expect(() => parseExpr('(1 + 2')).toThrow();
  });

  it('reads the global scope of a qualified name, and nothing else that starts with `$`', () => {
    expect(parseExpr('$::P::v > 1.0')).toMatchObject({ left: { kind: 'ref', qualifier: '$::P', path: ['v'] } });
    expect(parseExpr('$ :: v')).toEqual({ kind: 'ref', qualifier: '$', path: ['v'] });
    expect(parseExpr("'$'::P::v")).toEqual({ kind: 'ref', qualifier: "'$'::P", path: ['v'] });
    for (const text of ['$v', '$', '$.v', 'a.$::P::v', '1 + $']) expect(() => parseExpr(text)).toThrow();
  });

  it('exprEqual compares two trees node for node, every numeral as written', () => {
    const same = (a: string, b: string) => exprEqual(parseExpr(a), parseExpr(b));
    expect(same('(x + y) * 2.0', '(x+y)*2.0')).toBe(true);
    expect(same('if a > 1 then p.q else -r', 'if a > 1 then p.q else -r')).toBe(true);
    expect(same('x + y', 'y + x')).toBe(false);
    expect(same('x * 2.0', 'x * 2.5')).toBe(false);
    expect(same('x - y', 'x + y')).toBe(false);
    expect(same('p.q', 'p.r')).toBe(false);
    // Two numerals one double: past fifteen digits the numeral written decides.
    expect(same('0.3', '0.29999999999999999')).toBe(false);
  });
});
