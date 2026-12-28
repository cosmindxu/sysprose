/**
 * Connections written in a definition, drawn from a seed, and what each of their ends is in the things of that definition: one that says
 * nothing more, one that gives a port another value, one of a special definition, one inside another part.
 *
 * An end of a connection is the feature it is connected to (KerML 7.4.6, SysML 7.13.2), and what redefines a feature stands in its place
 * in all that has it (KerML 7.3.4.5): the end connected to `lamp.in1` is, in each thing, the port of the lamp that this thing has. So a
 * value read through it there is the one the thing has at the port, whatever the definition has. Which one that is: a default is the
 * value where nothing more special gives one, and one that is fixed (`=`, a binding) stands against every default (KerML 7.4.11).
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

export interface EndAsk {
  path: string;
  /** The one number the text gives there; absent where the text gives several. */
  is?: number;
  through: 'an end' | 'a value over an end' | 'the port itself';
  /** For an end: the path to the same value at the port it is. */
  port?: string;
  /** For an end: nothing that is one of what wrote the connection there last says more of what the end is connected to, or of the way there. */
  untouched?: true;
  /** For an end: a binding gives the value there, or a feature on the way there has a name of its own. */
  byAnother?: true;
}
export interface EndModel { text: string; asks: EndAsk[] }

/** A value somebody states at a port: fixed, or a default. */
interface Given { n: number; fixed: boolean; bound?: true }
/** One of the two features that are connected, as one thing has it: the names down to it there, and what is stated of its value, the most general first. */
interface Side { names: string[]; given: Given[]; /** One of the several there has another value than the rest. */ several?: boolean }
/** The definition, or what is one of it: which sides it says more of, and whether it writes the connection (again) as one that stands in its place. */
interface One { of?: One; says: ReadonlySet<number>; writes: boolean }
/** Something that has the definition: its name, and the connected features as it has them. */
interface Thing { name: string; sides: [Side, Side]; one: One }

const valueOf = ({ given, several }: Side): number | undefined => (several ? undefined : (given.find((g) => g.fixed) ?? given[given.length - 1])?.n);
const STEP: Record<string, string> = { battery: 'part', lamp: 'part', bay: 'part', out1: 'port', in1: 'port' };

export function drawEnds(seed: number): EndModel {
  const d = new Draw(seed * 6007 + 29);
  let count = 0;
  const out: string[] = [];
  const number = (): number => 1 + d.upTo(40);
  const layout = d.of(['parts', 'parts', 'parts', 'ports of its own', 'in a bay'] as const);
  /** The end is the port, or the part that has it. */
  const byPart = layout !== 'ports of its own' && d.chance(0.2);
  const kind = d.of(['interface', 'interface', 'interface', 'connection', 'flow', 'allocation'] as const);
  const place = d.of(['here', 'here', 'here', 'in a part'] as const);
  const starts = [0, 1].map(() => ({ n: number(), how: d.of(['default', 'default', 'default', 'default', 'default', 'by an attribute', 'by an attribute', 'fixed', 'by a binding'] as const) }));
  const many = layout === 'parts' && d.chance(0.15);

  const paths = (layout === 'parts' ? [['battery', 'out1'], ['lamp', 'in1']] : layout === 'in a bay' ? [['battery', 'out1'], ['bay', 'lamp', 'in1']] : [['out1'], ['in1']]) as [string[], string[]];
  const port = (i: number): string => {
    const { n, how } = starts[i]!;
    const v = how === 'by an attribute' ? `attribute :>> v = u${i};` : how === 'by a binding' ? '' : `attribute :>> v ${how === 'default' ? 'default ' : ''}= ${n};`;
    return `${how === 'by an attribute' ? `attribute u${i} : Real default = ${n}; ` : ''}port ${paths[i]!.at(-1)} : Socket { ${v} }`;
  };
  const other = d.chance(0.3) ? ' port in2 : Socket { attribute :>> v default = 5; } attribute colour : Integer default = 1;' : '';
  out.push('port def Socket { attribute v : Real; }');
  if (layout !== 'ports of its own') out.push(`part def Battery { ${port(0)} } part def Lamp { ${port(1)}${other} }`);
  const ends = byPart ? 'end supply : Battery; end load : Lamp;' : 'end supply : Socket; end load : Socket;';
  const below = byPart ? ['.out1.v', '.in1.v'] : ['.v', '.v'];
  const gap = d.chance(0.4) ? ` attribute gap : Real = load${below[1]} - supply${below[0]};` : '';
  // A relation over both ends says that they hold together, and gives neither another value.
  const tie = d.chance(0.35) ? d.of(['in the interface', 'in the interface', 'an equation', 'in the definition', 'of a part and an end'] as const) : undefined;
  const both = `supply${below[0]} + load${below[1]}`;
  const tied = tie === 'in the interface' ? ` assert constraint { ${both} >= 0 }` : tie === 'an equation' ? ` attribute total : Real; assert constraint { total == ${both} }` : '';
  out.push(`${kind} def Plug { ${ends}${gap}${tied} }`);
  const joins = (name: string, [a, b]: [Side, Side]): string => {
    const [from, to] = [a, b].map((s) => (byPart ? s.names.slice(0, -1) : s.names).join('.'));
    return kind === 'flow' ? `flow ${name} : Plug from ${from} to ${to};` : kind === 'allocation' ? `allocation ${name} : Plug allocate ${from} to ${to};` : `${kind} ${name} : Plug connect ${from} to ${to};`;
  };
  const first: [Side, Side] = [0, 1].map((i) => ({ names: paths[i]!, given: [{ n: starts[i]!.n, fixed: starts[i]!.how === 'fixed' }] })) as [Side, Side];
  const w = place === 'here' ? 'w' : 'harness.w';
  const val = d.chance(0.4);
  const parts = layout === 'parts' ? `part battery : Battery; part lamp : Lamp${many ? '[3]' : ''};` : layout === 'in a bay' ? 'part battery : Battery; part bay { part lamp : Lamp; }' : `${port(0)} ${port(1)}${other}`;
  const bound = [0, 1].map((i) => (starts[i]!.how === 'by a binding' ? ` attribute s${i} : Real default = ${starts[i]!.n}; bind ${paths[i]!.join('.')}.v = s${i};` : '')).join('');
  const body = `${parts}${bound} ${place === 'here' ? joins('w', first) : `part harness { ${joins('w', first)} }`}${val ? ` attribute val : Real = ${w}.load${below[1]};` : ''}${
    tie === 'in the definition' ? ` assert constraint { ${w}.supply${below[0]} + ${w}.load${below[1]} >= 0 }` : tie === 'of a part and an end' ? ` assert constraint { ${paths[0]!.join('.')}.v + ${w}.load${below[1]} >= 0 }` : ''}`;
  /** Now and then the definition is a part that others are one of. */
  const isPart = d.chance(0.08);
  out.push(isPart ? `part boat { ${body} }` : `part def Boat { ${body} }`);

  /** `text` in the part or port at `names` of a thing, each step stated anew; the last ones may get names of their own. */
  const inside = (names: readonly string[], text: string, renamed: string[]): string => {
    const [head, ...rest] = names;
    if (head === undefined) return text;
    const step = STEP[head] ?? (head.startsWith('p') ? 'port' : 'part');
    const name = d.chance(0.07) ? `${step === 'port' ? 'p' : 'q'}${count++}` : undefined;
    renamed.push(name ?? head);
    return `${step} ${name === undefined ? '' : `${name} `}:>> ${head} { ${inside(rest, text, renamed)} }`;
  };
  const root: One = { says: new Set(), writes: true };
  const all = [root];
  /** What a thing, or a definition, says beside the one it is of, and the sides as it has them then. */
  const more = (sides: [Side, Side], of: One): { text: string; sides: [Side, Side]; one: One } => {
    const said: string[] = [];
    const says = new Set<number>();
    const next = sides.map((s) => ({ ...s, given: [...s.given] })) as [Side, Side];
    const changed = d.chance(0.4) ? [] : d.chance(0.8) ? [d.upTo(2)] : [0, 1];
    for (const i of changed) {
      const s = next[i]!;
      const n = number();
      const isFixed = s.given.some((g) => g.fixed);
      // A default over a binding is a question of the port itself.
      if (s.given.some((g) => g.bound)) continue;
      says.add(i);
      const how = starts[i]!.how;
      if (how === 'by an attribute' || how === 'by a binding') {
        // The port has the value of that attribute for good, and another value there is given at the attribute.
        if (isFixed) continue;
        const fixed = d.chance(0.6);
        const owner = how === 'by a binding' ? [] : s.names.slice(0, -1);
        const names: string[] = [];
        said.push(inside(owner, `attribute :>> ${how === 'by a binding' ? 's' : 'u'}${i} ${fixed ? '' : 'default '}= ${n};`, names));
        s.names = [...names, ...s.names.slice(names.length)];
        s.given.push({ n, fixed });
        continue;
      }
      const ways = isFixed ? (['default'] as const) : (['stated', 'stated', 'stated', 'stated', 'default', 'default', 'by a path', 'by a path', 'bound', ...(s.names.length > 1 ? (['of another type', 'of another type', ...(many && i === 1 ? (['one of them'] as const) : [])] as const) : [])] as const);
      const way = d.of(ways);
      if (way === 'one of them') {
        said.push(`part b${count++} :> ${s.names[0]} { port :>> ${s.names[1]} { attribute :>> v = ${n}; } }`);
        if (n !== valueOf(s)) s.several = true;
        s.given.push({ n: valueOf(s) ?? n, fixed: true });
      } else if (way === 'by a path') {
        said.push(`attribute :>> ${s.names.join('.')}.v = ${n};`);
        s.given.push({ n, fixed: true });
      } else if (way === 'bound') {
        said.push(`attribute t${count} : Real = ${n}; bind ${s.names.join('.')}.v = t${count++};`);
        s.given.push({ n, fixed: true, bound: true });
      } else if (way === 'of another type') {
        const type = `Other${count++}`;
        const [part, last] = s.names.slice(-2) as [string, string];
        out.push(`part def ${type} :> ${i === 0 ? 'Battery' : 'Lamp'} { port :>> ${last} { attribute :>> v = ${n}; } }`);
        const names: string[] = [];
        const at = s.names.slice(0, -2);
        said.push(at.length === 0 ? `part :>> ${part} : ${type};` : inside(at, `part :>> ${part} : ${type};`, names));
        s.names = [...names, part, last];
        s.given.push({ n, fixed: true });
      } else {
        const names: string[] = [];
        said.push(inside(s.names, `attribute :>> v ${way === 'default' ? 'default ' : ''}= ${n};`, names));
        s.names = names;
        s.given.push({ n, fixed: way === 'stated' });
      }
    }
    // What is connected as a whole is changed by whatever is said of it.
    const beside = other !== '' && d.chance(0.4);
    if (beside && byPart) says.add(1);
    if (beside) said.push(layout === 'ports of its own' ? 'attribute :>> colour = 3;' : changed.includes(1) ? '' : inside(next[1].names.slice(0, -1), d.chance(0.5) ? 'attribute :>> colour = 3;' : 'port :>> in2 { attribute :>> v = 6; }', []));
    if (d.chance(0.2)) said.push(`attribute z${count++} : Integer = 2;`);
    // The connection is written again, over the features as they are called here.
    const again = d.chance(0.2) && !next.some((s) => s.several);
    if (again) said.push(place === 'here' ? joins(':>> w', next) : `part :>> harness { ${joins(':>> w', next)} }`);
    // A flow and an allocation are no features to every reader: written again, one is a second one beside the first, which `w` still names.
    const one: One = { of, says, writes: again && (kind === 'interface' || kind === 'connection') };
    all.push(one);
    return { text: said.filter((x) => x !== '').join(' '), sides: next, one };
  };
  const things: Thing[] = [];
  const add = (name: string, isOf: string, x: { text: string; sides: [Side, Side]; one: One }): Thing => {
    out.push(`part ${name} ${isOf} { ${x.text} }`);
    const thing = { name, sides: x.sides, one: x.one };
    things.push(thing);
    return thing;
  };
  const isOf = isPart ? ':> boat' : ': Boat';
  if (isPart) things.push({ name: 'boat', sides: first, one: root });
  else { out.push('part cold : Boat;'); things.push({ name: 'cold', sides: first, one: root }); }
  const hot = add('hot', isOf, more(first, root));
  if (d.chance(0.25)) add('hotter', ':> hot', more(hot.sides, hot.one));
  if (!isPart && d.chance(0.35)) {
    const fast = more(first, root);
    out.push(`part def Fast :> Boat { ${fast.text} }`);
    out.push('part f : Fast;');
    things.push({ name: 'f', ...fast });
    if (d.chance(0.5)) add('g', ': Fast', more(fast.sides, fast.one));
  }
  if (!isPart && d.chance(0.25)) {
    const inShip = more(first, root);
    out.push(`part def Ship { part boat : Boat { ${inShip.text} } } part s1 : Ship;`);
    things.push({ name: 's1.boat', ...inShip });
    const s2 = more(inShip.sides, inShip.one);
    out.push(`part s2 : Ship { part :>> boat { ${s2.text} } }`);
    things.push({ name: 's2.boat', ...s2 });
  }
  const writer = (one: One): One => (one.writes || one.of === undefined ? one : writer(one.of));
  const isOneOf = (x: One, y: One): boolean => x.of !== undefined && (x.of === y || isOneOf(x.of, y));
  const untouched = (one: One, i: number): boolean => all.every((x) => !isOneOf(x, writer(one)) || !x.says.has(i));
  const asks = things.flatMap(({ name, sides, one: thing }): EndAsk[] => {
    const [a, b] = sides.map(valueOf);
    const [atA, atB] = sides.map((s) => `${s.names.join('.')}.v`) as [string, string];
    const one = (path: string, is: number | undefined, through: EndAsk['through']): EndAsk => ({ path: `${name}.${path}`, ...(is === undefined ? {} : { is }), through });
    const end = (path: string, is: number | undefined, i: number, port: string): EndAsk => ({
      ...one(path, is, 'an end'), port: `${name}.${port}`, ...(untouched(thing, i) ? { untouched: true } : {}),
      ...(sides[i]!.given.some((g) => g.bound) || sides[i]!.names.join('.') !== paths[i]!.join('.') ? { byAnother: true } : {}),
    });
    const over = (n: (x: number, y: number) => number): number | undefined => (a === undefined || b === undefined ? undefined : n(a, b));
    return [
      end(`${w}.supply${below[0]}`, a, 0, atA),
      end(`${w}.load${below[1]}`, b, 1, atB),
      ...(gap === '' ? [] : [one(`${w}.gap`, over((x, y) => y - x), 'a value over an end')]),
      ...(tie === 'an equation' ? [one(`${w}.total`, over((x, y) => x + y), 'a value over an end')] : []),
      ...(val ? [one('val', b, 'a value over an end')] : []),
      one(atA, a, 'the port itself'),
      // Of several that are not alike it is a question of the list, not of the connection.
      ...(sides[1].several ? [] : [one(atB, b, 'the port itself')]),
    ];
  });
  return { text: out.join('\n'), asks };
}
