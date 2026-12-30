/**
 * Models drawn from a seed in which values, defaults, bindings and asserts of a few parts often disagree: on two definitions and
 * a specialisation of one, in the parts of a holder, and across them. Asked of each is one relation per feature, and one that the
 * definition states of its own feature, in every part that has it. The right answer is that of ./generated-reference.
 */
import { answerOf, answersAmong, emptyBody, NoSuchName, textOf, type Attr, type Body, type Case, type Def, type Expr, type How } from './generated-reference';

export interface Question { /** The constraint asked, or the part in which the definition's own is. */ of: string; right: ReadonlySet<'T' | 'F' | '-'> }

/** The parts that have the constraint `e` of the definition E. */
const PARTS_OF_E = ['a.left', 'a.right', 'b.left', 'b.right', 'w'];
const PATHS = ['a.left.r', 'b.left.r', 'a.right.r', 'b.right.r', 'w.r', 'a.L', 'b.L', 'M'];

const num = (text: string): Expr => ({ t: 'num', text });
const ref = (path: string): Expr => ({ t: 'ref', path: path.split('.') });

function drawn(seed: number, how: How): { c: Case; relations: Expr[] } {
  let s = Math.imul(seed + 7, 0x9e3779b1) >>> 0 || 1;
  const next = (): number => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 5; i++) next();
  const yes = (p: number): boolean => next() < p;
  const of = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
  const value = (): Expr => num(of(['1.0', '5.0', '5.0', '50.0']));
  const at = (name: string, p: number): Attr => ({ name, kind: 'Real', redefines: false, ...(yes(p) ? { how, value: value() } : {}) });
  const again = (name: string): Attr => ({ name, kind: 'Real', redefines: true, how: of([how, '=']), value: value() });
  const equation = (path: string): Body['equations'][number] => ({ of: path.split('.'), value: value(), flipped: yes(0.2) });
  const body = (x: Partial<Body>): Body => ({ ...emptyBody(), ...x });
  const RG = { a: ['r'], b: ['g'] };

  const E = body({ attrs: [at('r', 0.85), at('g', 0.6)], equations: yes(0.2) ? [equation('r')] : [], binds: yes(0.1) ? [RG] : [] });
  const inE = (): Body => body({ attrs: yes(0.2) ? [again(of(['r', 'g']))] : [], equations: yes(0.25) ? [equation(of(['r', 'g']))] : [], binds: yes(0.12) ? [RG] : [] });
  const ofCar = (p: number): Partial<Body> => ({
    equations: yes(p) ? [equation(of(['left.r', 'right.r', 'L']))] : [],
    binds: yes(p) ? [{ a: ['left', 'r'], b: of(['left.g', 'right.r', 'L']).split('.') }] : [],
  });
  const Car = body({ attrs: [at('L', 0.5)], parts: [{ name: 'left', type: 'E', body: inE() }, { name: 'right', type: 'E', body: emptyBody() }], ...ofCar(0.3) });
  const defs: Def[] = [{ name: 'E', body: E }, { name: 'Car', body: Car }];
  if (yes(0.4)) defs.push({ name: 'Van', general: 'Car', body: body({ attrs: yes(0.4) ? [again('L')] : [], ...ofCar(0.4) }) });
  const type = (): string => (defs.length > 2 && yes(0.5) ? 'Van' : 'Car');
  const inCar = (): Body => body({ attrs: yes(0.25) ? [again('L')] : [], parts: yes(0.25) ? [{ name: 'left', body: inE() }] : [], ...ofCar(0.4) });
  const holds = body({
    attrs: [at('M', 0.7)],
    parts: [{ name: 'a', type: type(), body: inCar() }, { name: 'b', type: type(), body: inCar() }, { name: 'w', type: 'E', body: inE() }],
    binds: yes(0.3) ? [{ a: of(['a.left.r', 'w.r', 'b.L']).split('.'), b: ['M'] }] : [],
    equations: yes(0.3) ? [equation(of(['a.left.r', 'b.left.r', 'w.r']))] : [],
  });
  const relations = PATHS.map((path): Expr => ({ t: 'bin', op: of(['<=', '>=']), l: ref(path), r: value() }));
  return { c: { shared: emptyBody(), defs, holds }, relations };
}

/** The model of `seed`, its values written with `how`, and what may be answered; none where it is no model. */
export function drawDispute(seed: number, how: How): { text: string; questions: Question[] } | undefined {
  const { c, relations } = drawn(seed, how);
  const own = { t: 'bin', op: seed % 2 === 1 ? '<=' : '>=', l: ref('r'), r: num(['1.0', '5.0', '50.0'][seed % 3]!) } as const;
  const asked: [string, Expr][] = [...relations.map((r, k): [string, Expr] => [`c${k}`, r]), ...PARTS_OF_E.map((p): [string, Expr] => [p, { ...own, l: ref(`${p}.r`) }])];
  try {
    const questions = asked.map(([of, relation]): Question => {
      const said = answerOf({ ...c, relation });
      return { of, right: said === 'T' || said === 'F' ? new Set([said]) : answersAmong({ ...c, relation }) };
    });
    const t = textOf(c);
    const beside = t.beside.replace('part def E {', `part def E { constraint e { ${textOf({ ...c, relation: own }).relation} }`);
    const constraints = relations.map((relation, k) => `constraint c${k} { ${textOf({ ...c, relation }).relation} }`).join(' ');
    return { text: `package P { private import ScalarValues::*; ${beside} part h { ${t.holds} ${constraints} } }`, questions };
  } catch (e) {
    if (e instanceof NoSuchName) return undefined;
    throw e;
  }
}
