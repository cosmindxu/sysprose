/**
 * Models in which something is said of the value of a part from elsewhere: by a reference that is given it, by the name of its type,
 * `E::x <= 4.0`, by a binding of two such names, through a value a requirement works out from it, by what a requirement asserts of
 * its subject, or of a constant it is limited by. ./linear decides the ends of a value exactly.
 *
 * Written from the standard alone. A definition's assertions hold of each of its instances and of those of its specials (SysML 7.6.3);
 * a requirement definition says what it does of each subject it is asked of, and of the bound one where its subject is given (7.21.2);
 * an asserted constraint holds whoever writes it (7.20.2). Where a relation names a value by its type from outside, the standard has no
 * instance for it to be read in: with one thing of that type in the model it can be said of no other; with several it is NOT TOLD of
 * which, and an end is right only where it is the same whichever it is ({@link AskedEnd.is} is empty otherwise). Asked of any one of the
 * type, it is said of that one.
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
    const each = Array.from({ length: things.length ** 2 }, (_, nth) => endsWith(nth, thing, type, value, requirements));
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
  ].join('\n');
  return { text, asked };
}
