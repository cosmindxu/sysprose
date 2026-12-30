/**
 * Models drawn from a seed that give one length (mass, duration) in several units: a value of a definition, another one in an instance or in a
 * part of it, features bound to these or worked out from them, and relations that read them from near and from far. What each relation
 * says is worked out here from what was drawn, in coherent SI, never from the text and never by the tool.
 * Nothing in this folder may import from `src/` (`test/unit/independent-imports.test.ts` checks it).
 *
 * A number with no unit beside a quantity counts only where every value the quantity comes from is written in coherent SI, or where it
 * is 0. Beside any other the relation says no one thing, and the only right answer is that it is undecided. A feature that writes a
 * `default` of its own is read in the unit of that, also where a binding gives it another value; one bound to it is not.
 */
import { Draw } from './draw';

/** `?`: a value it reads is given nowhere. A reading has no answer; only a proof over every value may have one. */
export type Said = 'T' | 'F' | '-' | '?';
type Kind = 'Length' | 'Mass' | 'Duration' | 'Real';
const UNITS: Record<Kind, Record<string, number>> = {
  Length: { m: 1, km: 1000, cm: 0.01, mm: 0.001 },
  Mass: { kg: 1, g: 0.001, t: 1000 },
  Duration: { s: 1, min: 60, h: 3600, ms: 0.001 },
  Real: { '': 1 },
};
const typeOf = (k: Kind): string => (k === 'Real' ? 'Real' : `${k}Value`);

/** An amount: in coherent SI, the number written for it, and whether all it comes from is written in coherent SI. */
interface Amount { si: number; raw: number; coherent: boolean; kind: Kind }
interface Literal { n: number; unit: string }
/** One thing of the model: its values, and the things in it. */
interface Thing { values: Record<string, Amount | undefined>; parts: Record<string, Thing> }
type Given = ReadonlyMap<string, Literal>;

const amountOf = (l: Literal | undefined, kind: Kind): Amount | undefined => l && { si: l.n * UNITS[kind][l.unit]!, raw: l.n, coherent: UNITS[kind][l.unit] === 1, kind };
const numberText = (n: number): string => (/^\d+$/.test(String(n)) ? `${n}.0` : String(n));
const literalText = (l: Literal): string => (l.unit === '' ? numberText(l.n) : `${l.n} [${l.unit}]`);
const scaled = (a: Amount | undefined, k: number): Amount | undefined => a && { ...a, si: a.si * k, raw: a.raw * k };
const added = (a: Amount | undefined, b: Amount | undefined): Amount | undefined => (a && b ? { ...a, si: a.si + b.si, raw: a.raw + b.raw, coherent: a.coherent && b.coherent } : undefined);

interface Term { k: number; path?: string; number?: Literal }
interface Relation { left: Term[]; op: '<' | '<=' | '>' | '>='; right: Term[]; over?: boolean }
export interface Ask {
  /** The name of the constraint, or of the feature. */
  name: string;
  /** What it says for the thing it is read in (`''`: it names things of the package, and says one thing). */
  said: Record<string, Said>;
  text: string;
}
interface Told { name: string; kind: Kind; si: number | undefined; path: string }
export interface UnitModel { text: string; declarations: string; asks: Ask[]; numbers: Told[]; far: { relation: string; said: Said }[] }

export function drawUnitModel(seed: number): UnitModel {
  const d = new Draw(seed * 7919 + 13);
  const kind = d.of<Kind>(['Length', 'Length', 'Mass', 'Duration']);
  const type = typeOf(kind);
  const units = Object.keys(UNITS[kind]);
  const literal = (coherent = 0.3): Literal => ({ n: d.of([1, 2, 3, 4, 5, 6, 8, 12, 20, 25, 40, 70, 150, 400]), unit: d.chance(coherent) ? units[0]! : d.of(units) });

  // --- the definitions ---
  const len = d.chance(0.9) ? { how: d.of(['default', 'default =', '=']), is: literal(0.5) } : undefined;
  const fixed = len?.how === '='; // what is fixed by the definition is given no other value below
  const wide = d.chance(0.6) ? literal(0.4) : undefined;
  const inRail = d.chance(0.45) ? d.of(['twice', 'copied', 'summed'] as const) : undefined;
  const worked = inRail === 'summed' && wide === undefined ? 'copied' : inRail;
  const workedText = worked === 'twice' ? '2 * len' : worked === 'copied' ? 'len' : 'len + wide';
  const reachOf = d.of(worked === undefined ? ['rail.len'] : ['rail.len', 'rail.len', 'rail.worked']);
  const reachHow = d.of(['bind', 'bind', 'bind back', 'value', 'half', 'bind over'] as const);
  const over = reachHow === 'bind over' && len ? { n: 7, unit: new Draw(seed * 31 + 7).of(units) } : undefined;
  const further = d.chance(0.4);
  const arm = literal(0.4);
  const inRig = !fixed && d.chance(0.25) ? literal(0.3) : undefined;
  const train = d.chance(0.45);
  const tipOf = d.of(['rig.reach', 'rig.rail.len', 'rig.arm']);
  const special = d.chance(0.35);
  const inSpecial = !fixed && special && d.chance(0.7) ? literal(0.2) : undefined;

  const rail = (given: Given, at: string, below?: Literal): Thing => {
    const l = amountOf(given.get(`${at}len`) ?? below ?? len?.is, kind);
    const w = amountOf(given.get(`${at}wide`) ?? wide, kind);
    const x = worked === undefined ? undefined : worked === 'twice' ? scaled(l, 2) : worked === 'copied' ? l : added(l, w);
    return { values: { len: l, ...(wide ? { wide: w } : {}), ...(worked ? { worked: x } : {}) }, parts: {} };
  };
  const rig = (given: Given, at: string, below = inRig): Thing => {
    const r = rail(given, `${at}rail.`, below);
    const from = r.values[reachOf.slice(5)];
    const brought = scaled(from, reachHow === 'half' ? 0.5 : 1);
    const reach = brought && over ? { ...brought, coherent: UNITS[kind][over.unit] === 1 } : brought;
    return { values: { arm: amountOf(given.get(`${at}arm`) ?? arm, kind), reach, ...(further ? { further: brought } : {}) }, parts: { rail: r } };
  };
  const wagon = (given: Given): Thing => {
    const r = rig(given, 'rig.');
    return { values: { tip: tipOf === 'rig.reach' ? r.values.reach : tipOf === 'rig.arm' ? r.values.arm : r.parts.rail!.values.len }, parts: { rig: r } };
  };

  // --- what an instance gives otherwise ---
  const nested = (path: string, l: Literal): string => {
    const [first, ...rest] = path.split('.');
    return rest.length === 0 ? `attribute :>> ${first} = ${literalText(l)};` : `part :>> ${first} { ${nested(rest.join('.'), l)} }`;
  };
  const says = (paths: readonly string[], p: number): { text: string; given: Given } => {
    const given = new Map<string, Literal>();
    const text: string[] = [];
    for (const path of paths) {
      if (!d.chance(p)) continue;
      const l = literal(0.2);
      given.set(path, l);
      text.push(path.includes('.') && d.chance(0.3) ? `attribute :>> ${path} = ${literalText(l)};` : nested(path, l));
    }
    return { text: text.join(' '), given };
  };
  const ofRig = [...(fixed ? [] : ['rail.len']), ...(wide && !fixed ? ['rail.wide'] : []), 'arm'];
  // Two parts of one name in one body would be two parts: at most one of what is in the rail.
  const one = (all: string[]): string[] => {
    const inside = all.filter((x) => x.includes('.'));
    const keep = d.of(inside.length > 0 ? inside : ['']);
    return all.filter((x) => !x.includes('.') || x === keep);
  };
  const big = says(one(ofRig), 0.85);
  const sp = says(one(ofRig), 0.3);
  const wag = says(one(ofRig).filter((x) => x.includes('.')).map((x) => `rig.${x}`), 0.85);

  const things: Record<string, Thing> = {
    big: rig(big.given, ''), two: rig(new Map(), ''), Rig: rig(new Map(), ''),
    ...(special ? { sp: rig(sp.given, '', inSpecial ?? inRig), Special: rig(new Map(), '', inSpecial ?? inRig) } : {}),
    ...(train ? { wag: wagon(wag.given), Wagon: wagon(new Map()) } : {}),
  };
  const lim = literal(0.4);
  const count = d.of([2, 3, 5, 10]);
  const pack: Record<string, Amount | undefined> = { lim: amountOf(lim, kind), count: { si: count, raw: count, coherent: true, kind: 'Real' } };
  const joined = d.chance(0.4) ? d.of(['big.rail.len', 'big.reach', 'big.arm']) : undefined;

  const valueAt = (thing: Thing | undefined, path: string): Amount | undefined => {
    const steps = path.split('.');
    let at = thing;
    for (const s of steps.slice(0, -1)) at = at?.parts[s];
    return at?.values[steps.at(-1)!];
  };
  const far = (path: string): Amount | undefined => (path in pack ? pack[path] : valueAt(things[path.split('.')[0]!], path.split('.').slice(1).join('.')));
  if (joined) pack.joined = far(joined);

  // --- relations ---
  const inRigPaths = ['rail.len', 'reach', 'arm', ...(wide ? ['rail.wide'] : []), ...(worked ? ['rail.worked'] : []), ...(further ? ['further'] : [])];
  const farPaths = ['big', 'big', 'two', ...(special ? ['sp'] : [])].flatMap((x) => inRigPaths.map((p) => `${x}.${p}`)).concat(train ? ['wag.tip', 'wag.rig.reach', 'wag.rig.rail.len', 'wag.rig.arm'] : [], ['lim'], joined ? ['joined'] : []);

  const saidOf = (r: Relation, of: (path: string) => Amount | undefined): Said => {
    let bare = false;
    let coherent = true;
    let quantity = false;
    const side = (terms: Term[]): number | undefined => {
      let sum = 0;
      for (const t of terms) {
        if (t.number !== undefined) {
          if (t.number.unit === '' && t.number.n !== 0) bare = true;
          sum += t.k * t.number.n * (UNITS[kind][t.number.unit] ?? 1);
          continue;
        }
        const a = of(t.path!);
        if (a === undefined) return undefined;
        if (a.kind === 'Real') bare = true;
        else {
          quantity = true;
          if (!a.coherent) coherent = false;
        }
        sum += t.k * a.si;
      }
      return sum;
    };
    let l = side(r.left);
    const x = side(r.right);
    if (r.over && l !== undefined) {
      const [a, b] = r.left.map((t) => of(t.path!)!);
      l = a!.si / b!.si;
      coherent = true;
    }
    if (l === undefined || x === undefined) return '?';
    if (bare && quantity && !coherent) return '-';
    const holds = r.op === '<' ? l < x : r.op === '<=' ? l <= x : r.op === '>' ? l > x : l >= x;
    return holds ? 'T' : 'F';
  };
  const textOf = (r: Relation): string => {
    const term = (t: Term): string => `${t.k === 1 ? '' : `${t.k} * `}${t.path ?? literalText(t.number!).replace(/\.0$/, d.chance(0.5) ? '' : '.0')}`;
    return `${r.left.map(term).join(r.over ? ' / ' : ' + ')} ${r.op} ${r.right.map(term).join(' + ')}`;
  };
  const nice = (n: number): number => Number(n.toPrecision(2));
  /** A relation over `paths`, its number between what is right and what the bare numbers written would say. */
  const relation = (paths: readonly string[], of: (path: string) => Amount | undefined): Relation => {
    const op = d.of(['<', '<=', '>', '>='] as const);
    const path = d.of(paths);
    const a = of(path) ?? { si: 10, raw: 10, coherent: true, kind };
    const k = d.chance(0.25) ? d.of([2, 3, 10]) : 1;
    const form = d.of(['number', 'number', 'number', 'number', 'unit', 'unit', 'two', 'sum', 'zero', 'count', 'ratio', 'turned'] as const);
    const about = (x: Amount): number => d.of([x.si * 0.5, x.si * 2, Math.sqrt(x.si * x.raw), Math.sqrt(x.si * x.raw), x.raw * 2, x.raw * 0.5]);
    const other = d.of(paths);
    const b = of(other) ?? a;
    const n = (x: number, unit: string): Term => ({ k: 1, number: { n: nice(x * 1.0137 / (UNITS[kind][unit] ?? 1)), unit } });
    const left: Term[] = [{ k, path }];
    switch (form) {
      case 'number': return { left, op, right: [n(k * about(a), '')] };
      case 'turned': return { left: [n(k * about(a), '')], op, right: left };
      case 'unit': return { left, op, right: [n(k * about(a), d.of(units))] };
      case 'two': return { left, op, right: [{ k: d.of([1, 1, 7]), path: other }] };
      case 'sum': return { left: [...left, { k: 1, path: other }], op, right: [n(about(added(scaled(a, k), b)!), d.chance(0.6) ? '' : d.of(units))] };
      case 'zero': return { left, op, right: [{ k: 1, number: { n: 0, unit: '' } }] };
      case 'count': return { left, op, right: [{ k: 1, path: 'count' }] };
      default: return { left: [{ k: 1, path }, { k: 1, path: other }], op, right: [{ k: 1, number: { n: nice((a.si / b.si) * d.of([0.5, 2, Math.sqrt((a.raw * b.si) / (b.raw * a.si))]) * 1.0137), unit: '' } }], over: true };
    }
  };

  // --- who asks, and from where ---
  const asks: Ask[] = [];
  const numbers: Told[] = [];
  const place: string[] = [];
  const inDef: string[] = [];
  const inBig: string[] = [];
  const next = (): string => `ask${asks.length}`;
  for (let i = 0; i < 9; i++) {
    const r = relation(farPaths, far);
    const text = textOf(r);
    const name = next();
    const c = `constraint ${name} { ${text} }`;
    asks.push({ name, said: { '': saidOf(r, far) }, text });
    place.push(d.of([
      () => c,
      () => `requirement r${name} { require ${c} }`,
      () => `requirement r${name} { require ${c} }`,
      () => `part x${name} { ${c} }`,
      () => `package Q${name} { ${c} }`,
      () => `package Q${name} { part y { part z { ${c} } } }`,
      () => `use case u${name} { ${c} }`,
      () => `package Q${name} { requirement w { require ${c} } }`,
    ])());
  }
  // A relation under an assumption: what is asked is that it holds where the assumption does.
  {
    const [a, b] = [relation(farPaths, far), relation(farPaths, far)];
    const [x, y] = [saidOf(a, far), saidOf(b, far)];
    const name = next();
    asks.push({ name: `${name}a`, said: { '': x }, text: textOf(a) }, { name: `${name}b`, said: { '': y, assumed: x === 'F' || y === 'T' ? 'T' : x === 'T' ? y : x === '?' ? '?' : '-' }, text: textOf(b) });
    place.push(`requirement r${name} { assume constraint ${name}a { ${asks.at(-2)!.text} } require constraint ${name}b { ${asks.at(-1)!.text} } }`);
  }
  const ofThings = (r: Relation, names: readonly string[]): Record<string, Said> => Object.fromEntries(names.map((n) => [n, saidOf(r, (p) => (p in pack ? pack[p] : valueAt(things[n], p)))]));
  // Of a subject, asked of one part or of two.
  for (let i = 0; i < 4; i++) {
    const by = d.of([['big'], ['big'], ['big', 'two'], ['two'], ...(special ? [['sp'], ['big', 'sp']] : [])]);
    const r = relation(inRigPaths.map((p) => p), (p) => (p in pack ? pack[p] : valueAt(things[by[0]!], p)));
    const bare = textOf(r);
    const name = next();
    const text = bare.replace(/\b(rail\.|reach|arm|further)/g, 'sub.$1');
    asks.push({ name, said: ofThings(r, [...by, 'Rig']), text });
    place.push(`requirement r${name} { subject sub : Rig; require constraint ${name} { ${text} } } ${by.map((b) => `satisfy r${name} by ${b};`).join(' ')}`);
  }
  // Of every rig, and of one.
  for (let i = 0; i < 3; i++) {
    const r = relation(inRigPaths, (p) => (p in pack ? pack[p] : valueAt(things.big, p)));
    const name = next();
    asks.push({ name, said: { ...ofThings(r, Object.keys(things).filter((t) => !/^wag|^Wagon/.test(t))), ...(train ? { 'wag::rig': saidOf(r, (p) => (p in pack ? pack[p] : valueAt(things.wag!.parts.rig, p))), 'Wagon::rig': saidOf(r, (p) => (p in pack ? pack[p] : valueAt(things.Wagon!.parts.rig, p))) } : {}) }, text: textOf(r) });
    (i < 2 ? inDef : inBig).push(`constraint ${name} { ${asks.at(-1)!.text} }`);
    if (i === 2) asks.at(-1)!.said = { '': asks.at(-1)!.said.big! };
  }
  for (let i = 0; i < 3; i++) {
    const path = d.of(farPaths);
    const k = d.of([1, 1, 2, 0.5]);
    numbers.push({ name: `num${i}`, kind, si: scaled(far(path), k)?.si, path });
    place.push(`part n${i} { attribute num${i} : ${type} = ${k === 1 ? '' : `${k} * `}${path}; }`);
  }

  const reachText =
    reachHow === 'value' ? `attribute reach : ${type} = ${reachOf};`
    : reachHow === 'half' ? `attribute reach : ${type} = 0.5 * ${reachOf};`
    : `attribute reach : ${type}${over ? ` default ${literalText(over)}` : ''}; bind ${reachHow === 'bind back' ? `${reachOf} = reach` : `reach = ${reachOf}`};`;
  const declarations = [
    `part def Rail { attribute len : ${type}${len ? ` ${len.how} ${literalText(len.is)}` : ''};${wide ? ` attribute wide : ${type} default ${literalText(wide)};` : ''}${worked ? ` attribute worked : ${type} = ${workedText};` : ''} }`,
    `part def Rig { part rail : Rail${inRig ? ` { attribute :>> len default = ${literalText(inRig)}; }` : ''}; attribute arm : ${type} default ${literalText(arm)}; ${reachText}${further ? ` attribute further : ${type}; bind further = reach;` : ''} DEF }`.replace('};', '}'),
    ...(special ? [`part def Special :> Rig { ${inSpecial ? `part :>> rail { attribute :>> len default = ${literalText(inSpecial)}; }` : ''} } part sp : Special { ${sp.text} }`] : []),
    `part big : Rig { ${big.text} BIG } part two : Rig;`,
    ...(train ? [`part def Wagon { part rig : Rig; attribute tip : ${type}; bind tip = ${tipOf}; } part wag : Wagon { ${wag.text} }`] : []),
    `attribute lim : ${type} = ${literalText(lim)}; attribute count : Real = ${count}.0;`,
    ...(joined ? [`attribute joined : ${type}; bind joined = ${joined};`] : []),
  ].join('\n');
  const farAsks = Array.from({ length: 2 }, () => { const r = relation(farPaths, far); return { relation: textOf(r), said: saidOf(r, far) }; });
  return {
    text: `${declarations.replace('DEF', inDef.join(' ')).replace('BIG', inBig.join(' '))}\n${place.join('\n')}`,
    declarations: declarations.replace('DEF', '').replace('BIG', ''), asks, numbers, far: farAsks,
  };
}
