/**
 * The user guide's sections on formulas and rules written once, on lists, and on the ends of an interface: each example gives the
 * lines quoted under it, and each row of their tables is what the tool says of a model.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import { loadModelText } from '../../src/text/load';

const GUIDE = readFileSync(resolve(process.cwd(), 'docs/USER-GUIDE.md'), 'utf8');
const TITLES = [
  'A formula with a name: calling a calculation',
  'A rule with a name: constraints with parameters',
  'A formula over several parts: `sum` and lists',
  'A value through a connection: the ends of an interface',
];
const sectionOf = (title: string): string => GUIDE.split(`\n### ${title}\n`)[1]!.split('\n### ')[0]!;
const plain = (text: string): string => text.replace(/`/g, '');

/** The first column of the tables, and a part body the tool says it of. */
const SAID_OF: Readonly<Record<string, string>> = {
  '`w` is a LengthValue and `2 [kg]` is a quantity of another kind': 'constraint c { Area(2 [kg], 1 [m]) > 5 [m**2] }',
  'it puts a plain number beside a quantity': 'constraint c { Longer(1 [m]) > 5 [m] }',
  '`h` has no value': 'constraint c { Area(2 [m]) > 5 [m**2] }',
  'its body does not read `z`': 'constraint c { Same(1 [m], 2 [m]) > 5 [m] }',
  'it has steps of its own': 'constraint c { Stepped(1 [m]) > 5 [m] }',
  'it calls itself': 'constraint c { Again(1 [m]) > 5 [m] }',
  '`wheel.hub` has no value': 'constraint c : Fits { in inner = wheel.hub; in outer = wheel.rim; }',
  '`fits.outer` has no value': 'constraint fits : Fits { in inner = wheel.rim; }',
  '`outer` is a LengthValue and `2` is a plain number': 'constraint c : Fits { in inner = wheel.rim; in outer = 2; }',
  "parameter `outer` is its 1st, and KerML binds it to Fits's 1st parameter `inner`": 'constraint c : Fits { in outer = wheel.rim; in inner = disc.diameter; }',
  '`mass` is given by itself': 'constraint c : Heavy { in mass = mass; }',
  'it has two bodies, and both hold': 'constraint c : Fits { in inner = disc.diameter; in outer = wheel.rim; inner > outer }',
  '`wheels` has no fixed count, such as `[4]`': 'part wheels : Wheel[*]; constraint c { sum(wheels.mass) <= 100 [kg] }',
  'there may be no `spare`': 'part spare : Wheel[0..1]; constraint c { sum((wheel.mass, spare.mass)) <= 100 [kg] }',
  '`left` is one of `wheels` and says something of its own, so they need not be alike': 'part wheels : Wheel[2]; part left :> wheels { attribute :>> mass = 12 [kg]; } constraint c { sum(wheels.mass) <= 100 [kg] }',
  '`seats.mass` has no value': 'part seats : Seat[2]; constraint c { sum(seats.mass) <= 100 [kg] }',
  'the name is not imported here': 'part wheels : Wheel[2]; constraint c { wheels->forAll { in w : Wheel; w.mass <= 100 [kg] } }',
  'names 1 of its 2 ends': 'interface p : Plug { end :>> a ::> o; }',
  'its multiplicity leaves open whether there is such a connection': 'interface p : Plug [0..1] connect o to i;',
  'the ends are written in another order than its definition has them': 'interface p : Plug connect b ::> i to a ::> o;',
  'the end states values of its own beside those of what it is connected to': 'interface p : Plug { end :>> a ::> o { attribute :>> v = 1.0; } end :>> b ::> i; }',
  'own values only, never in each instance of it': 'part tank { port x : So { attribute :>> v default = 1.0; } interface p : Plug connect x to i; } part full :> tank { port :>> x { attribute :>> v = 30.0; } }',
  'a variation decides what it is connected to': 'part box { variation port x : So { variant port one { attribute :>> v = 1.0; } variant port two { attribute :>> v = 2.0; } } } interface p : Plug connect box.x to i;',
  'ends are written both beside it and in its body': 'interface p : Plug connect o to i { end :>> a ::> o; }',
};
const DEFINITIONS = `private import ScalarValues::*; private import ISQ::*; private import SI::*; private import NumericalFunctions::sum;
  calc def Area { in w : LengthValue; in h : LengthValue; return a : AreaValue = w * h; }
  calc def Longer { in x : LengthValue; return a : LengthValue = x + 1; }
  calc def Same { in x : LengthValue; in z : LengthValue; return a : LengthValue = x; }
  calc def Stepped { in x : LengthValue; attribute y : LengthValue = 2 * x; return a : LengthValue = y; }
  calc def Again { in x : LengthValue; return a : LengthValue = Again(x); }
  constraint def Fits { in inner : LengthValue; in outer : LengthValue; inner < outer }
  constraint def Heavy { in mass : MassValue; mass <= 100 [kg] }
  part def Disc { attribute diameter : LengthValue = 320 [mm]; }
  part def Wheel { attribute rim : LengthValue = 400 [mm]; attribute hub : LengthValue; attribute mass : MassValue default = 10 [kg]; }
  port def So { attribute v : Real; } interface def Plug { end a : So; end b : So; constraint enough { a.v >= b.v } }
  part def Seat { attribute mass : MassValue; }
  part def Car { part disc : Disc; part wheel : Wheel; attribute mass : MassValue = 90 [kg];
    port o : So { attribute :>> v = 12.0; } port i : So { attribute :>> v = 24.0; } }`;

/** `@` is the constraint `e`: typed by a definition, or its relation written out. */
interface Shape { of: string; model: string; typed: string; written: string }
const EQ = { typed: ': Eq { in a = L; }', written: '{ L == 50.0 }' };
const Q = (features: string, more = ''): string => `part def Q { ${features} } part q : Q;${more}`;
/** The assert contradicts a value: that stands, and nothing is proved of what it touches. */
const AGAINST_A_VALUE: readonly Shape[] = [
  { of: 'a default', model: Q('attribute L : Real default = 1.0; assert constraint e @ constraint k { L <= 10.0 }'), ...EQ },
  { of: 'a default, in a usage', model: 'part def Q { attribute L : Real default = 1.0; constraint k { L <= 10.0 } } part q : Q { assert constraint e @ }', ...EQ },
  { of: 'a feature it inherits', model: `part def P { attribute L : Real default = 1.0; constraint k { L <= 10.0 } } part def Q :> P { assert constraint e @ } part q : Q; part p : P;`, ...EQ },
  { of: 'a value', model: Q('attribute L : Real = 40.0; assert constraint e @ constraint k { L <= 45.0 }'), ...EQ },
];
const WITH_NO_OTHER_VALUE: readonly Shape[] = [
  { of: 'a feature', model: Q('attribute L : Real; assert constraint e @ constraint k { L == 50.0 } constraint j { L <= 10.0 }'), ...EQ },
  { of: 'an inequality', model: 'part def Q { attribute L : Real; assert constraint e @ } part p : Q; constraint k { p.L == 200.0 } constraint j { p.L <= 100.0 }', typed: ': Cd { in x = L; }', written: '{ L >= 0.0 and L <= 100.0 }' },
  { of: 'one of two parts', model: 'part def Q { attribute L : Real; } part p : Q { assert constraint e @ } part r : Q; constraint k { p.L == 200.0 } constraint j { r.L == 200.0 }', typed: ': Cd { in x = L; }', written: '{ L >= 0.0 and L <= 100.0 }' },
  { of: 'a dotted value', model: Q('part p : T; assert constraint e @ constraint k { p.load == 50.0 }', ' constraint j { q.p.load <= 10.0 }'), typed: ': Eq { in a = p.load; }', written: '{ p.load == 50.0 }' },
  { of: 'a binding', model: Q('attribute L : Real; assert constraint e @ constraint k { L == 50.0 }'), typed: ': Eq { in a; bind a = L; }', written: '{ L == 50.0 }' },
  { of: 'a part', model: Q('part p : T; assert constraint e @ constraint k { p.load == 5.0 }', ' constraint j { q.p.load <= 1.0 }'), typed: ': Lo { in x = p; }', written: '{ p.load == 5.0 }' },
  { of: 'another part', model: 'part def Q { attribute L : Real; } part def P { part other : Q; attribute L : Real; assert constraint e @ constraint k { L == 50.0 } constraint j { other.L == 50.0 } } part p : P;', typed: ': Eq { in a = other.L; }', written: '{ other.L == 50.0 }' },
  { of: 'a formula', model: Q('attribute L : Real; attribute M : Real = L * 2.0; assert constraint e @ constraint k { M == 90.0 }'), typed: ': Eq { in a = L + 5.0; }', written: '{ L + 5.0 == 50.0 }' },
  { of: 'a package', model: Q('attribute L : Real; constraint k { L == 50.0 }', ' assert constraint e @ constraint j { q.L == 50.0 }'), typed: ': Eq { in a = q.L; }', written: '{ q.L == 50.0 }' },
  { of: 'a part of a part', model: 'part def W { part q : T; } part p : W; part p2 : W; assert constraint e @ constraint k { p.q.load == 200.0 } constraint j { p2.q.load == 200.0 }', typed: ': Cd { in x = p.q.load; }', written: '{ p.q.load >= 0.0 and p.q.load <= 100.0 }' },
  { of: 'a check alone', model: Q('attribute L : Real = 40.0; constraint e @ constraint k { L <= 45.0 }'), ...EQ },
  { of: 'a check alone, of an open feature', model: 'part def Q { attribute L : Real; constraint e @ constraint k { L <= 45.0 } } part q : Q { attribute :>> L = 50.0; }', ...EQ },
  { of: 'a requirement', model: 'part def Q { attribute L : Real = 40.0; } requirement r { subject s : Q; require constraint e @ } part q : Q; satisfy r by q;', typed: ': Eq { in a = s.L; }', written: '{ s.L == 50.0 }' },
  { of: 'a constraint it specialises', model: Q('attribute L : Real; constraint e0 : Eq { in a = L; } assert constraint e @ constraint k { L == 50.0 }'), typed: ':> e0;', written: '{ L == 50.0 }' },
];
/** What the check, the numeric check and both proof engines say of each constraint, wherever they read it. */
async function saidOf(shapes: readonly Shape[], how: 'typed' | 'written'): Promise<Record<string, string>> {
  const { model } = await loadModelText(`package G { private import ScalarValues::*;
    constraint def Eq { in a : Real; a == 50.0 } constraint def Cd { in x : Real; x >= 0.0 and x <= 100.0 } constraint def Lo { in x : T; x.load == 5.0 } part def T { attribute load : Real; }
    ${shapes.map((s, i) => `package S${i} { ${s.model.replace('@', s[how])} }`).join('\n')} }`);
  const out: Record<string, string> = {};
  const nameOf = (id: string): string => id.split('@').map((x) => model!.qualifiedName(x)).join(' in ');
  const say = (reader: string, name: string, answer: string): void => { if (!/::e0( in |$)/.test(name)) out[`${shapes[Number(/^G::S(\d+)/.exec(name)?.[1] ?? NaN)]?.of}, ${reader}: ${name}`] = answer; };
  for (const c of new ModelApi(model!).checkConstraints()) { say('check', nameOf(c.id), c.result); for (const i of c.instances ?? []) say('check', `${nameOf(c.id)} in ${model!.qualifiedName(i.contextId)}`, i.result); }
  for (const c of checkConstraintsNumeric(model!)) say('numeric', nameOf(c.id), c.result);
  for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model!, { engine })).results) say(engine, r.clause.qualifiedName, r.claim);
  return out;
}

describe('the guide on the forms a relation can be written in', () => {
  it.each(TITLES)('%s: the example gives the lines quoted under it', async (title) => {
    const section = sectionOf(title);
    const example = /```sysml\n([\s\S]*?)```/.exec(section)![1]!;
    const quoted = /\n```\n([\s\S]*?)```/.exec(section.replace(/```sysml\n[\s\S]*?```/, ''))![1]!.trim().split('\n');
    const said = (await loadModelText(example)).report.diagnostics.map((d) => d.message);
    expect(quoted.filter((line) => !said.some((s) => s.includes(line)))).toEqual([]);
  });

  it('each row of their tables is what the tool says of a model', async () => {
    const rows = TITLES.flatMap((t) => [...sectionOf(t).matchAll(/^\| (.+?) \| .+ \|$/gm)].map((m) => m[1]!)).filter((c) => c !== 'The message says');
    expect(rows.filter((r) => SAID_OF[r] === undefined)).toEqual([]);
    const wrong: string[] = [];
    const parts = rows.map((r, i) => `part car${i} : Car { ${SAID_OF[r]} }`);
    const { report, model } = await loadModelText(`package G { ${DEFINITIONS}\n${parts.join('\n')} }`);
    for (const [i, row] of rows.entries()) {
      const said = report.diagnostics.filter((d) => d.elementId !== undefined && model!.qualifiedName(d.elementId).startsWith(`G::car${i}::`)).map((d) => d.message);
      if (!said.some((s) => plain(s).includes(plain(row)))) wrong.push(`${row} | ${said.join(' / ')}`);
    }
    expect(wrong).toEqual([]);
  });

  it.each([['against a value', AGAINST_A_VALUE, 16], ['with no other value', WITH_NO_OTHER_VALUE, 60]] as const)('a constraint typed by a definition is the relation it states, on every surface: %s', async (_, shapes, definite) => {
    const [typed, written] = [await saidOf(shapes, 'typed'), await saidOf(shapes, 'written')];
    expect(typed).toEqual(written);
    expect(Object.values(typed).filter((a) => /^(satisfied|violated|proved|refuted|holds|holds-at-values)$/.test(a)).length).toBeGreaterThanOrEqual(definite);
  }, 60_000);
});
