/**
 * Models in which something is said of the value of a part from elsewhere: by a reference that is given it, by the name of its type,
 * `E::x <= 4.0`, by a binding of two such names, through a value a requirement works out from it, by what a requirement asserts of
 * its subject, or of a constant it is limited by; and in which it reads a number of another thing, of which something more is said
 * ({@link drawNumberRead}). ./linear decides the ends of a value exactly.
 *
 * Written from the standard alone. A definition's assertions hold of each of its instances and of those of its specials (SysML 7.6.3);
 * a requirement definition says what it does of each subject it is asked of, and of the bound one where its subject is given (7.21.2);
 * an asserted constraint holds whoever writes it (7.20.2). Where a relation names a value by its type from outside, the standard has no
 * instance for it to be read in: with one thing of that type in the model it can be said of no other; with several it is NOT TOLD of
 * which, and an end is right only where it is the same whichever it is ({@link AskedEnd.is} is empty otherwise). Asked of any one of the
 * type, it is said of that one; whether a binding holds of the others of the type as well is NOT TOLD, so that no end is right where one
 * of these cannot be.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import type { AskedEnd, DrawnThings } from './asked-things';
import { Draw } from './draw';
import { mayHold, plus, rangeOf, times, type Claim, type Op, type Sum } from './linear';

/** `x + 2.0 * top <= 4.5` of one thing; `unread`: the greater of the first and 1. */
interface Said { of: readonly (readonly [number, string])[]; op: Op; k: number; unread?: true }
interface Thing { name: string; type: string; said: Said[] }
/** What is said from elsewhere, of each of the values it names: by a thing, by a type, or of a constant. */
interface Statement {
  text: string;
  /** Only where requirements are asked. */
  required?: true;
  unread?: true;
  thing?: string;
  type?: string;
  /** Said of each of `type`, and not of the only one. */
  each?: true;
  said?: Said;
  /** The two types a binding names a value of each; `within`, of the first it is each one's own. */
  joins?: { left: readonly [string, string]; right: readonly [string, string]; within: boolean };
}

const real = (n: number): string => (n < 0 ? `(${n.toFixed(1)})` : n.toFixed(1));
const GENERAL: Readonly<Record<string, string | undefined>> = { F: 'E' };
const isA = (type: string | undefined, of: string): boolean => type !== undefined && (type === of || isA(GENERAL[type], of));
const textOf = (s: Said, before = ''): string => {
  const [head, ...rest] = s.of.map(([c, n]) => `${c === 1 ? '' : `${real(c)} * `}${n === 'top' ? '' : before}${n}`);
  return `${[s.unread ? `NumericalFunctions::max(${head!}, 1.0)` : head!, ...rest].join(' + ')} ${s.op} ${real(s.k)}`;
};
function claimOf({ of, op, k, unread }: Said, thing: string): Claim {
  const sum = (some: Said['of']): Sum => plus(...some.map(([c, n]) => times(c, { [n === 'top' ? n : `${thing}.${n}`]: 1 })));
  if (!unread) return { left: sum(of), op, right: { '': k } };
  const [x, others] = [sum(of.slice(0, 1)), sum(of.slice(1))];
  const above = (a: Sum, b: Sum): Claim => ({ left: a, op: '>=', right: b });
  return { any: [{ all: [above(x, { '': 1 }), { left: plus(x, others), op, right: { '': k } }] }, { all: [above({ '': 1 }, x), { left: plus({ '': 1 }, others), op, right: { '': k } }] }] };
}

/** What is said of a number that is read, or of what that is one value with. */
interface Told {
  claim: Claim;
  /** The values it names. */
  of: readonly string[];
  /** Only where requirements are asked. */
  required?: true;
  unread?: true;
  /** Of another who reads the number too: whether that one can be is its own matter. */
  byReader?: true;
  /** What a value of the package is worked out as. It limits nothing it is worked out from: only who reads that value has to do with it. */
  worksOut?: string;
}

/**
 * A part h that reads a number of a part g, a constant, what is worked out from these, or a value of a part q that has no number of
 * its own, or one an equation in its type gives; and what the package, g, its type and other parts say of that number. It is what h
 * reads only where all of that can hold: a value with two numbers is none.
 */
function drawNumberRead(d: Draw): { text: string[]; asked: AskedEnd[] } {
  const half = (): number => d.upTo(17) / 2;
  const OPS: readonly Op[] = ['<=', '>=', '=='];
  const num = (n: number): string => (d.chance(0.25) ? `${real(n * 2)} / 2.0` : real(n));
  const [w, c] = [half(), half()];
  /** Mostly what it is anyway. */
  const like = (n: number): number => (d.chance(0.5) ? n : half());
  const told: Told[] = [];
  const say = (of: readonly string[], left: Sum, op: Op, right: Sum, how: Omit<Told, 'claim' | 'of'> = {}): void => { told.push({ claim: { left, op, right }, of, ...how }); };
  const is = (name: string, n: number): void => say([name], { [name]: 1 }, '==', { '': n });
  const inside: Record<string, string[]> = { N: ['attribute w : Real;', 'attribute m : Real;'], g: [`attribute :>> w = ${num(w)};`], q: [] };
  const lines: string[] = [`attribute c : Real = ${num(c)};`];
  is('g.w', w);
  is('c', c);
  if (d.chance(0.4)) { const n = like(w); inside.q!.push(`attribute :>> w = ${num(n)};`); is('q.w', n); }
  // Of every N.
  if (d.chance(0.35)) {
    const byM = d.chance(0.5);
    const [op, n] = [d.of<Op>(byM ? ['==', ...OPS] : OPS), half()];
    inside.N!.push(byM ? `assert constraint { w == m * 2.0 } assert constraint { m ${op} ${real(n)} }` : `assert constraint { w ${op} ${real(n)} }`);
    for (const t of ['g', 'q']) {
      if (byM) say([`${t}.w`, `${t}.m`], { [`${t}.w`]: 1 }, '==', { [`${t}.m`]: 2 });
      say([byM ? `${t}.m` : `${t}.w`], { [byM ? `${t}.m` : `${t}.w`]: 1 }, op, { '': n });
    }
  }
  const count = 1 + d.upTo(3);
  for (let i = 0; i < count; i++) {
    const [op, n] = [d.of(OPS), half()];
    const one = (a: string, b: string): void => { lines.push(d.chance(0.5) ? `bind ${a} = ${b};` : `assert constraint { ${a} == ${b} }`); say([a, b], { [a]: 1 }, '==', { [b]: 1 }); };
    switch (d.upTo(12)) {
      case 0: case 1: { const z = like(w); lines.push(`attribute z${i} : Real = ${num(z)};`); is(`z${i}`, z); one('g.w', `z${i}`); break; }
      case 2: { const z = like(c); lines.push(`attribute z${i} : Real = ${num(z)};`); is(`z${i}`, z); one('c', `z${i}`); break; }
      case 3: one('g.w', 'q.w'); break;
      case 4: one('c', d.of(['g.w', 'q.w'])); break;
      case 5: {
        const unread = d.chance(0.5);
        lines.push(`assert constraint { ${unread ? 'NumericalFunctions::max(g.w, 1.0)' : 'g.w'} ${op} ${real(n)} }`);
        told.push({ claim: unread ? claimOf({ of: [[1, 'w']], op, k: n, unread }, 'g') : { left: { 'g.w': 1 }, op, right: { '': n } }, of: ['g.w'], ...(unread ? { unread } : {}) });
        break;
      }
      case 8: { const q = d.of(['q.w', 'g.w']); lines.push(`assert constraint { c == ${q} * 2.0 }`); say(['c', q], { c: 1 }, '==', { [q]: 2 }); break; }
      case 9: lines.push(`assert constraint { g.w ${op} q.w * 2.0 }`); say(['g.w', 'q.w'], { 'g.w': 1 }, op, { 'q.w': 2 }); break;
      case 10: { const [q, z] = [d.of(['q.w', 'c']), like(w)]; lines.push(`attribute z${i} : Real = ${num(z)}; bind ${q} = z${i};`); is(`z${i}`, z); say([q, `z${i}`], { [q]: 1 }, '==', { [`z${i}`]: 1 }); break; }
      case 6: lines.push(`requirement ofN${i} { subject s : N; require constraint { s.w ${op} ${real(n)} } }`); for (const t of ['g', 'q']) say([`${t}.w`], { [`${t}.w`]: 1 }, op, { '': n }, { required: true }); break;
      case 7: {
        lines.push(`part k${i} { attribute x : Real; assert constraint { x <= g.w } assert constraint { x >= ${real(n)} } }`);
        say([`k${i}.x`, 'g.w'], { [`k${i}.x`]: 1 }, '<=', { 'g.w': 1 }, { byReader: true });
        say([`k${i}.x`], { [`k${i}.x`]: 1 }, '>=', { '': n }, { byReader: true });
        break;
      }
      default: {
        lines.push(`part k${i} { attribute x : Real; bind x = g.w; assert constraint { x ${op} ${real(n)} } }`);
        say([`k${i}.x`, 'g.w'], { [`k${i}.x`]: 1 }, '==', { 'g.w': 1 });
        say([`k${i}.x`], { [`k${i}.x`]: 1 }, op, { '': n });
      }
    }
  }
  const read = d.of(['g.w', 'g.w', 'c', 'y', 'q.w', 'q.w']);
  if (read === 'y') { lines.push('attribute y : Real = g.w * 2.0 + c;'); say(['y', 'g.w', 'c'], { y: 1 }, '==', { 'g.w': 2, c: 1 }, { worksOut: 'y' }); }
  const op = d.of(OPS);
  const byRequirement = d.chance(0.3);
  if (byRequirement) lines.push(`requirement rh { subject s : H; require constraint { s.v ${op} ${read} } }`);
  // Said of every H, so of each its own.
  for (const h of ['h', 'any H']) say([`${h}.v`, read], { [`${h}.v`]: 1 }, op, { [read]: 1 }, byRequirement ? { required: true } : {});
  const ends = (value: string, requirements: boolean, loose: boolean): { is: AskedEnd['is'][number]; unread: boolean } => {
    const reached = new Set([value]);
    const held = new Set<Told>();
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of told) {
        if (held.has(t) || (t.required && !requirements) || (t.byReader && !loose) || (t.worksOut !== undefined && !reached.has(t.worksOut)) || !t.of.some((name) => reached.has(name))) continue;
        held.add(t);
        for (const name of t.of) reached.add(name);
        grew = true;
      }
    }
    const all: Claim = { all: [...held].map((t) => t.claim) };
    return { is: mayHold(all) ? rangeOf(value, all)! : 'none', unread: [...held].some((t) => t.unread) };
  };
  const asked = ([['h.v', 'h.v'], ['H::v', 'any H.v'], ...(d.chance(0.3) ? [['g.w', 'g.w']] : [])] as [string, string][]).map(([measure, value]): AskedEnd => {
    const requirements = d.chance(0.5);
    const [own, loose] = [ends(value, requirements, false), ends(value, requirements, true)];
    return { measure, requirements, free: false, is: JSON.stringify(own.is) === JSON.stringify(loose.is) ? [own.is] : [own.is, loose.is], unread: own.unread };
  });
  return {
    text: [`part def N { ${inside.N!.join(' ')} }`, `part g : N { ${inside.g!.join(' ')} }`, `part q : N { ${inside.q!.join(' ')} }`, ...lines, `part def H { attribute v : Real;${byRequirement ? '' : ` assert constraint { v ${op} ${read} }`} }`, 'part h : H;'],
    asked,
  };
}

export function drawSaidFromElsewhere(seed: number): DrawnThings {
  const d = new Draw(seed * 7919 + 5);
  const half = (): number => d.upTo(17) / 2;
  const OPS: readonly Op[] = ['<=', '>=', '<=', '>=', '=='];
  const said = (names: readonly string[], unread = 0): Said => {
    const head = d.of(names);
    const other = d.chance(0.25) ? d.of([...names, 'top']) : head;
    return { of: [[1, head], ...(other === head ? [] : [[d.of([1, -1]), other] as const])], op: d.of(OPS), k: half(), ...(d.chance(unread) ? { unread: true as const } : {}) };
  };
  const top = half();
  const types: Record<string, { values: string[]; said: Said[]; binds: string[] }> = {
    D: { values: ['u'], said: d.chance(0.5) ? [said(['u'])] : [], binds: [] },
    E: { values: ['x', 'y'], said: [{ of: [[1, 'x'], ...(d.chance(0.4) ? [[-1, 'top'] as const] : [])], op: d.of(['<=', '>=']), k: half() }, ...(d.chance(0.5) ? [said(['x', 'y'])] : [])], binds: [] },
    F: { values: ['x', 'y'], said: d.chance(0.4) ? [said(['x', 'y'])] : [], binds: [] },
  };
  const things: Thing[] = [{ name: 'p', type: 'E', said: d.chance(0.3) ? [said(['x', 'y'])] : [] }];
  if (d.chance(0.2)) things.push({ name: 'p2', type: 'E', said: [] });
  if (d.chance(0.2)) things.push({ name: 'f', type: 'F', said: [] });
  if (d.chance(0.2)) things.push({ name: 's.e', type: 'E', said: [] });
  if (d.chance(0.7)) things.push({ name: 'w', type: 'D', said: d.chance(0.3) ? [said(['u'])] : [] });
  if (d.chance(0.15)) things.push({ name: 'w2', type: 'D', said: [] });
  const ofType = (type: string): Thing[] => things.filter((t) => isA(t.type, type));

  const statements: Statement[] = [];
  const count = 1 + d.upTo(2);
  for (let n = 0; n < count; n++) {
    const type = d.of(['E', 'E', 'D', 'F']);
    const s = said(types[type]!.values, 0.25);
    const one = d.of(things);
    const v = d.of(types[one.type]!.values);
    // Of a value worked out from one: `a <= 4.0`, where a is `p.x + 1.0`.
    const [more, k, op, unread] = [half(), half() + 2, d.of(OPS), d.chance(0.3)];
    const clause = `require constraint { ${textOf({ of: [[1, 'a']], op, k, ...(unread ? { unread: true as const } : {}) })} }`;
    // max(v + more, 1.0) op k, said of v.
    const through: Statement = { text: '', thing: one.name, required: true, unread: true, said: { of: [[1, v]], op, k } };
    const by = (text: string, plusMore: number): Statement => ({ ...through, text, said: { of: [[1, v]], op, k: k - plusMore, ...(unread ? { unread: true as const } : {}) } });
    switch (d.upTo(9)) {
      case 0: statements.push({ text: `assert constraint { ${textOf(s, `${type}::`)} }`, type, said: s, unread: true }); break;
      case 1: statements.push({ text: `part watcher${n} { assert constraint { ${textOf(s, `${type}::`)} } }`, type, said: s, unread: true }); break;
      case 2: statements.push({ text: `requirement n${n} { require constraint { ${textOf(s, `${type}::`)} } }`, type, said: s, unread: true, required: true }); break;
      case 3: {
        const bound = d.chance(0.3) && ofType(type).length > 0 ? d.of(ofType(type)) : undefined;
        statements.push({ text: `requirement def A${n} { subject q : ${type}; assert constraint { ${textOf(s, 'q.')} } }`, type, each: true, said: s, ...(s.unread ? { unread: true as const } : {}) });
        if (bound !== undefined) statements[statements.length - 1] = { text: `requirement a${n} { subject q : ${type} = ${bound.name}; assert constraint { ${textOf(s, 'q.')} } }`, thing: bound.name, said: s, ...(s.unread ? { unread: true as const } : {}) };
        // The same said by a definition, of which the one that names the thing is: drawn apart, so that the rest stays what it was.
        const apart = new Draw(seed * 3571 + n);
        if (bound !== undefined && apart.chance(0.5)) {
          const isAsked = apart.chance(0.5);
          // And named by what another part has as its reference to it.
          const isThrough = apart.chance(0.4);
          const through = isThrough ? `part via${n} { ref part r : ${type} = ${bound.name}; } ` : '';
          Object.assign(statements[statements.length - 1]!, { text: `${through}requirement def A${n} { subject q : ${type}; ${isAsked ? 'require' : 'assert'} constraint { ${textOf(s, 'q.')} } } requirement a${n} : A${n} { subject ${apart.of([`q : ${type}`, ':>> q'])} = ${isThrough ? `via${n}.r` : bound.name}; }`, ...(isAsked ? { required: true } : {}) });
        }
        break;
      }
      case 4: statements.push(unread ? by(`requirement o${n} { attribute a : Real = ${one.name}.${v}; ${clause} }`, 0) : by(`requirement o${n} { attribute a : Real = ${one.name}.${v} + ${real(more)}; ${clause} }`, more)); break;
      case 5: statements.push(by(`requirement def Lim${n} { in attribute a : Real; ${clause} } requirement low${n} : Lim${n} { in attribute :>> a = ${one.name}.${v}; }`, 0)); break;
      case 6: { const c: Said = { of: [[1, 'top']], op: d.of(OPS), k: half(), ...(d.chance(0.6) ? { unread: true as const } : {}) }; statements.push({ text: `assert constraint { ${textOf(c)} }`, said: c, ...(c.unread ? { unread: true as const } : {}) }); break; }
      case 7: { const c = said(types[one.type]!.values, 0.25); statements.push({ text: `ref part by${n} : ${one.type} = ${one.name}; assert constraint { ${textOf(c, `by${n}.`)} }`, thing: one.name, said: c, ...(c.unread ? { unread: true as const } : {}) }); break; }
      default: {
        const within = d.chance(0.5);
        if (within) types.D!.binds.push('bind u = E::x;');
        statements.push({ text: within ? '' : 'bind D::u = E::x;', joins: { left: ['D', 'u'], right: ['E', 'x'], within } });
      }
    }
  }

  /** The ends of `value` of `thing`, or of any one of a type, where what names one of several by their type names the `nth` of them. */
  const endsWith = (nth: number, thing: string, type: string, value: string, requirements: boolean): { is: AskedEnd['is'][number]; unread: boolean } => {
    // Asked of any one of a type, its name is that one's.
    const isIt = (t: string, name: string): boolean => (oneOf(t)?.name ?? name) === name;
    const oneOf = (t: string): Pick<Thing, 'name' | 'type'> | undefined =>
      thing.startsWith('any ') && isA(type, t) ? { name: thing, type } : ofType(t)[(t === 'D' ? Math.floor(nth / things.length) : nth) % Math.max(1, ofType(t).length)];
    const claims: Claim[] = [{ left: { top: 1 }, op: '==', right: { '': top } }];
    const done = new Map<string, string>();
    const waiting: [string, string][] = [[thing, type]];
    let [unread, readsTop] = [false, false];
    // A binding of the package is said once: of one of each type.
    const joined = new Set<Statement>();
    const say = (s: Said, of: string): void => { claims.push(claimOf(s, of)); readsTop ||= s.of.some(([, n]) => n === 'top'); };
    while (waiting.length > 0) {
      const [name, of] = waiting.pop()!;
      if (done.has(name)) continue;
      done.set(name, of);
      for (const t of Object.keys(types)) if (isA(of, t)) for (const s of types[t]!.said) say(s, name);
      for (const s of things.find((t) => t.name === name)?.said ?? []) say(s, name);
      for (const st of statements) {
        if (st.required && !requirements) continue;
        const { said: s, joins } = st;
        if (joins !== undefined) {
          if (joined.has(st)) continue;
          for (const [mine, other, isEach] of [[joins.left, joins.right, joins.within], [joins.right, joins.left, false]] as const) {
            if (!isA(of, mine[0])) continue;
            if (!joins.within) joined.add(st);
            // Written in the first type it is said of each of these, and of the second it names one.
            const others = isEach || !joins.within ? [oneOf(other[0]) ?? []].flat() : ofType(other[0]);
            if (!isEach && joins.within && others.length === 0) continue;
            if (!isEach && !isIt(mine[0], name)) continue;
            for (const o of others.length > 0 ? others : [{ name: `any ${other[0]}`, type: other[0] }]) {
              claims.push({ left: { [`${name}.${mine[1]}`]: 1 }, op: '==', right: { [`${o.name}.${other[1]}`]: 1 } });
              waiting.push([o.name, o.type]);
            }
          }
          continue;
        }
        if (s === undefined || (st.type === undefined && st.thing === undefined)) continue;
        if (st.thing !== undefined ? st.thing !== name : !isA(of, st.type!)) continue;
        if (st.type !== undefined && !st.each && !isIt(st.type, name)) continue;
        say(s, name);
        if (st.unread) unread = true;
      }
    }
    if (readsTop) for (const st of statements) if (st.said !== undefined && st.type === undefined && st.thing === undefined) { say(st.said, ''); if (st.unread) unread = true; }
    const all: Claim = { all: claims };
    return { is: mayHold(all) ? rangeOf(`${thing}.${value}`, all)! : 'none', unread };
  };
  /** Told where each of several gives the same. */
  const ends = (thing: string, type: string, value: string, requirements: boolean): Pick<AskedEnd, 'is' | 'unread'> => {
    const all = (name: string, of: string, v: string): ReturnType<typeof endsWith>[] => Array.from({ length: things.length ** 2 }, (_, nth) => endsWith(nth, name, of, v, requirements));
    const each = all(thing, type, value);
    // By the types a binding names from outside; the first of one that is written in it is each one's own, and nobody's where there is none.
    const named = statements.flatMap(({ joins }) => (joins === undefined || (joins.within && ofType(joins.left[0]).length === 0) ? [] : [joins.right[0], ...(joins.within ? [] : [joins.left[0]])])).filter((t) => thing.startsWith('any ') && isA(type, t));
    if (each[0]!.is !== 'none' && things.some((t) => named.some((of) => isA(t.type, of)) && all(t.name, t.type, types[t.type]!.values[0]!).some((e) => e.is === 'none'))) return { is: [], unread: true };
    return { is: new Set(each.map((e) => JSON.stringify(e.is))).size === 1 ? [each[0]!.is] : [], unread: each.some((e) => e.unread || JSON.stringify(e.is) !== JSON.stringify(each[0]!.is)) };
  };

  const asked: AskedEnd[] = [];
  const references: string[] = [];
  for (const { name, type } of [...things, { name: 'any E', type: 'E' }, { name: 'any D', type: 'D' }]) {
    const value = d.of(types[type]!.values);
    const requirements = d.chance(0.65);
    const isAny = name.startsWith('any ');
    // By a reference that is given it the value is the same one.
    const by = !isAny && d.chance(0.2) ? `is_${name.replace('.', '_')}` : undefined;
    if (by !== undefined) references.push(`ref part ${by} : ${type} = ${name};`);
    asked.push({ measure: isAny ? `${type}::${value}` : `${by ?? name}.${value}`, requirements, free: false, ...ends(name, type, value, requirements) });
  }
  // By dice of its own, so that what is drawn above stays what it was.
  const numbers = drawNumberRead(new Draw(seed * 6151 + 11));
  const inside = (some: readonly Said[]): string => some.map((s) => ` assert constraint { ${textOf(s)} }`).join('');
  const text = [
    `attribute top : Real = ${real(top)};`,
    `part def D { attribute u : Real;${inside(types.D!.said)} ${types.D!.binds.join(' ')} }`,
    `part def E { attribute x : Real; attribute y : Real;${inside(types.E!.said)} }`,
    `part def F :> E {${inside(types.F!.said)} }`,
    ...(things.some((t) => t.name === 's.e') ? ['part def S { part e : E; } part s : S;'] : []),
    ...things.filter((t) => t.name !== 's.e').map((t) => `part ${t.name} : ${t.type} {${inside(t.said)} }`),
    ...statements.map((s) => s.text),
    ...references,
    ...numbers.text,
  ].join('\n');
  return { text, asked: [...asked, ...numbers.asked] };
}
