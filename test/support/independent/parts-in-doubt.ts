/**
 * Models in which a part need not be there, `part opt : O [0..1];`, and is read by a relation of what it is in; in which one is a
 * variation, and its variants say more than it; and in which what is asked about stands in a package or in none. ./linear decides the
 * ends exactly.
 *
 * Written from the standard alone. A usage of multiplicity `0..1` has one value or none (KerML 7.3.4.2). What a relation of its holder
 * says where it has none is NOT TOLD: that relation may hold of nothing then, or not at all. So an end is right only where it is the
 * same with the part and without it, and is not told otherwise ({@link AskedEnd.untold}; none of them where {@link AskedEnd.is} is empty). Where nobody reads the part, what it
 * says is no matter of the holder. A variation is one of its variants, each a special of it (SysML 7.6.7): its values are those that
 * one of the variants may have, and what is said of the variation is said of the one it is. A usage at the root of a file is a usage
 * as any other (SysML 7.5.1).
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import type { AskedEnd, DrawnThings } from './asked-things';
import { Draw } from './draw';
import { mayHold, rangeOf, type Claim, type Op, type Sum } from './linear';

/** `x <= opt.z` or `x <= 4.0`, by the names it has where it is written. */
interface Said { left: string; op: Op; right: string | number }
type End = AskedEnd['is'][number];

const real = (n: number): string => (n < 0 ? `(${n.toFixed(1)})` : n.toFixed(1));
const textOf = ({ left, op, right }: Said, before = ''): string => `${before}${left} ${op} ${typeof right === 'number' ? real(right) : `${before}${right}`}`;
const inside = (some: readonly Said[]): string => some.map((s) => ` assert constraint { ${textOf(s)} }`).join('');
const claimOf = ({ left, op, right }: Said, meant: (name: string) => string = (n) => n): Claim => ({ left: { [meant(left)]: 1 }, op, right: typeof right === 'number' ? { '': right } : ({ [meant(right)]: 1 } as Sum) });
const within = (part: string) => (name: string): string => `${part}.${name}`;
const endsOf = (value: string, claim: Claim): End => (mayHold(claim) ? rangeOf(value, claim)! : 'none');
type Ends = Pick<AskedEnd, 'is' | 'untold' | 'unread'>;
const isAlike = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function drawPartsInDoubt(seed: number): DrawnThings {
  const d = new Draw(seed * 7001 + 13);
  const OPS: readonly Op[] = ['<=', '>=', '<=', '>=', '=='];
  const limit = (): number => d.upTo(17) / 2;
  const said = (name: string): Said => ({ left: name, op: d.of(OPS), right: limit() });
  const some = (p: number, name: string): Said[] => (d.chance(p) ? [said(name)] : []);
  const text: string[] = [];
  const asked: AskedEnd[] = [];
  const ask = (names: readonly string[], ends: (requirements: boolean) => Ends): void => {
    const requirements = d.chance(0.5);
    asked.push({ measure: d.of(names), requirements, free: false, ...ends(requirements) });
  };

  /* A part that need not be there. */
  const isOptional = d.chance(0.8);
  const ofO = [...some(0.8, 'z'), ...some(0.4, 'z')];
  const ofC: Said[] = [said('y'), ...some(0.15, 'opt.z'), ...(d.chance(0.6) ? [{ left: 'x', op: d.of(OPS), right: 'opt.z' }, ...some(0.3, 'x')] : [said('x')]), ...(d.chance(0.3) ? [{ left: 'y', op: d.of(OPS), right: 'x' }] : [])];
  const ofPart = some(0.3, d.of(['x', 'y']));
  const onO = d.chance(0.3) ? said('z') : undefined;
  const onC = d.chance(0.3) ? d.of([said('opt.z'), said('y'), { left: 'y', op: d.of(OPS), right: 'opt.z' }]) : undefined;
  text.push(`part def O { attribute z : Real;${inside(ofO)} }`, `part def C { part opt : O${isOptional ? ' [0..1]' : ''}; attribute x : Real; attribute y : Real;${inside(ofC)} }`, `part c : C {${inside(ofPart)} }`);
  if (onO !== undefined) text.push(`requirement ro { subject o : O; require constraint { ${textOf(onO, 'o.')} } }`);
  if (onC !== undefined) text.push(`requirement rc { subject s : C; require constraint { ${textOf(onC, 's.')} } }`);
  const holder = (isAny: boolean, value: string) => (requirements: boolean): Ends => {
    const own = [...ofC, ...(isAny ? [] : ofPart), ...(requirements && onC !== undefined ? [onC] : [])];
    const reads = (s: Said): boolean => s.left === 'opt.z' || s.right === 'opt.z';
    const part = [...ofO, ...(requirements && onO !== undefined ? [onO] : [])].map((s) => claimOf(s, within('opt')));
    const [with_, without] = [endsOf(value, { all: [...own.map((s) => claimOf(s)), ...part] }), endsOf(value, { all: own.filter((s) => !reads(s)).map((s) => claimOf(s)) })];
    if (!isOptional || value === 'opt.z') return { is: [with_], unread: false };
    if (!own.some(reads)) return { is: [without], unread: false };
    if (with_ === 'none' || without === 'none') return with_ === without ? { is: [with_], unread: false } : { is: [], unread: true };
    // Each end by itself: the least may be one with it and without it where the greatest is not.
    const untold = [...(isAlike(with_.low, without.low) ? [] : ['min' as const]), ...(isAlike(with_.high, without.high) ? [] : ['max' as const])];
    return { is: [with_], untold, unread: untold.length > 0 };
  };
  ask(['c.x', 'c::x'], holder(false, 'x'));
  ask(['c.y', 'c::y'], holder(false, 'y'));
  ask(['C::x'], holder(true, 'x'));
  ask(['C::y'], holder(true, 'y'));
  if (d.chance(0.5)) ask(['c.opt.z', 'c::opt::z'], holder(false, 'opt.z'));

  /* A part that is one of two variants. */
  const ofEng = some(0.6, 'pw');
  const ofCar: Said[] = [...(d.chance(0.6) ? [{ left: 't', op: d.of(OPS), right: 'eng.pw' }, ...some(0.4, 't')] : [said('t')]), ...some(0.15, 'eng.pw')];
  const variants = ['small', 'big'].map((name) => {
    const type = d.chance(0.4) ? `${name === 'small' ? 'S' : 'B'}mall`.replace('Bmall', 'Big') : undefined;
    return { name, type, ofType: type === undefined ? [] : some(0.6, 'pw'), own: some(0.4, 'pw') };
  });
  const onSmall = variants[0]!.type !== undefined && d.chance(0.3) ? said('pw') : undefined;
  const onEng = d.chance(0.2) ? said('pw') : undefined;
  text.push(`part def Eng { attribute pw : Real;${inside(ofEng)} }`);
  for (const { type, ofType } of variants) if (type !== undefined) text.push(`part def ${type} :> Eng {${inside(ofType)} }`);
  const variation = variants.map(({ name, type, own }) => ` variant part ${name}${type === undefined ? '' : ` : ${type}`} {${inside(own)} }`).join('');
  const isByType = d.chance(0.4);
  if (isByType) text.push(`variation part def Choice :> Eng {${variation} }`);
  text.push(`part def Car { attribute t : Real; ${isByType ? 'part eng : Choice;' : `variation part eng : Eng {${variation} }`}${inside(ofCar)} }`, 'part car : Car;');
  if (onSmall !== undefined) text.push(`requirement rs { subject e : Small; require constraint { ${textOf(onSmall, 'e.')} } }`);
  if (onEng !== undefined) text.push(`requirement re { subject e : Eng; require constraint { ${textOf(onEng, 'e.')} } }`);
  const asOne = (v: (typeof variants)[number], requirements: boolean): Claim => ({
    all: [...ofCar.map((s) => claimOf(s)), ...[...ofEng, ...v.ofType, ...v.own, ...(requirements ? [...(onEng === undefined ? [] : [onEng]), ...(v.name === 'small' && onSmall !== undefined ? [onSmall] : [])] : [])].map((s) => claimOf(s, within('eng')))],
  });
  const saysMore = (requirements: boolean): boolean => variants.some((v) => v.own.length + v.ofType.length > 0) || (requirements && onSmall !== undefined);
  const either = (value: string) => (requirements: boolean): Ends => ({ is: [endsOf(value, { any: variants.map((v) => asOne(v, requirements)) })], unread: saysMore(requirements) });
  ask(['car.eng.pw', 'car::eng::pw', 'Car::eng::pw'], either('eng.pw'));
  ask(['car.t', 'car::t', 'Car::t'], either('t'));
  const one = d.of(variants);
  if (!isByType) ask([`car.eng.${one.name}.pw`], (requirements) => ({ is: [endsOf('eng.pw', asOne(one, requirements))], unread: ofCar.some((s) => s.left === 'eng.pw' || s.right === 'eng.pw') }));

  return { text: text.join('\n'), asked, ...(d.chance(0.25) ? { group: 'alone', isBare: true as const } : {}) };
}
