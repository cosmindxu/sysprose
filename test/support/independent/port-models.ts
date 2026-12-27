/**
 * Ports with ports in them, two parts joined by one, and a flow across, drawn from a seed: do the two conform, which way does each
 * item go, does the connection carry the flow, and which ports are joined to nothing.
 *
 * A `~` reverses the directed features the port has of its definition (SysML 7.12.3, 8.4.8.1), inherited ones too, and none written
 * beside it (KerML 8.3.3.1.10, directionOf). Two ports conform where each feature of one has a match on the other: of a conforming
 * definition, and both with no direction or with conjugate ones (7.12.1). What this says of a port in a port is an open question of
 * TODO.md, so three readings are worked out ({@link Joined.conform}) and an answer is asked for only where they agree:
 *  - the letter: a port in a port is a feature with no direction, and matches one of its own definition;
 *  - each pair of ports of one name compared in turn, each as its own `~` has it;
 *  - the same, with the `~` of the ports around it.
 *
 * A port is written in place (and is then taken to be of the definition it is written after), by its type, by a type that inherits all it has, or as another name of one (a subset or a
 * redefinition of a port that is one, KerML 7.3.4.4 and 7.3.4.5); so is the part that has it, which may be a value (SysML 7.13.3).
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

type Direction = 'in' | 'out' | 'inout';
interface Feature { name: string; type: string; direction?: Direction }
interface Nested { name: string; type: PortType; conjugated: boolean }
interface PortType { name: string; general?: PortType; features: Feature[]; nested: Nested[] }
/** A port as it is seen: its features turned as they are, by one reading. */
interface Seen { type: PortType; conjugated: boolean; features: Feature[]; nested: { name: string; port: Seen }[] }
type Reading = 'own' | 'all';

const turn = (x: Direction): Direction => (x === 'in' ? 'out' : x === 'out' ? 'in' : 'inout');
const featuresOf = (t: PortType): Feature[] => [...(t.general ? featuresOf(t.general) : []), ...t.features];
const nestedOf = (t: PortType): Nested[] => [...(t.general ? nestedOf(t.general) : []), ...t.nested];
function see(type: PortType, conjugated: boolean, reading: Reading, around = false): Seen {
  const turned = conjugated !== (reading === 'all' && around);
  return {
    type, conjugated,
    features: featuresOf(type).map((f) => (f.direction && turned ? { ...f, direction: turn(f.direction) } : f)),
    nested: nestedOf(type).map((n) => ({ name: n.name, port: see(n.type, n.conjugated, reading, turned) })),
  };
}
const matches = (f: Feature, g: Feature): boolean => f.type === g.type && (f.direction === undefined ? g.direction === undefined : g.direction === turn(f.direction));
const each = (a: Seen, b: Seen, nested: (a: Seen['nested'][number], b: Seen) => boolean): boolean =>
  a.features.every((f) => b.features.some((g) => matches(f, g))) && a.nested.every((n) => nested(n, b));
const inTurn = (a: Seen, b: Seen): boolean => {
  const same = (n: Seen['nested'][number], other: Seen): boolean => other.nested.some((m) => m.name === n.name && inTurn(n.port, m.port));
  return each(a, b, same) && each(b, a, same);
};
const line = (t: PortType): PortType[] => [t, ...(t.general ? line(t.general) : [])];
const byLetter = (a: Seen, b: Seen): boolean => {
  const same = (n: Seen['nested'][number], other: Seen): boolean => other.nested.some((m) => m.port.conjugated === n.port.conjugated && (line(m.port.type).includes(n.port.type) || line(n.port.type).includes(m.port.type)));
  return each(a, b, same) && each(b, a, same);
};
const directed = (s: Seen): boolean => s.features.some((f) => f.direction) || s.nested.some((n) => directed(n.port));
/** Every directed feature of a port, those of the ports in it too, by its path. */
const leaves = (s: Seen, path = ''): (Feature & { path: string })[] => [
  ...s.features.filter((f) => f.direction).map((f) => ({ ...f, path: `${path}.${f.name}` })), ...s.nested.flatMap((n) => leaves(n.port, `${path}.${n.name}`)),
];

export interface Joined {
  connection: string;
  /** What each reading says of whether the two ports conform; absent where neither has a feature with a direction. */
  conform?: { letter: boolean; own: boolean; all: boolean };
  /** The items of the two ports and of the ports in them, as `i.x A->B`; and those the readings turn differently. */
  items: string[];
  open: string[];
  /** The flow across, where there is one: whether each end of it goes its way, and whether the ports carry it; absent where the readings differ, or where another item of its kind goes its way. */
  flow?: { name: string; leaves?: boolean; arrives?: boolean; carried?: boolean; /** It goes from or to a port in one of the two. */ within: boolean; demand: number };
  /** Whether each port is one its end of the definition asks for; absent where there is no definition. */
  ends?: boolean;
  capacity: number;
  /** Each part with each port it has under every name, joined or not; a port around one that is joined is in neither. */
  wired: { part: string; port: string; joined: boolean; how: string }[];
}
export interface PortModel { text: string; joined: Joined[]; /** Ports of a part, and whether any feature in them has a direction. */ directed: Record<string, boolean> }

export function drawPorts(seed: number): PortModel {
  const d = new Draw(seed * 4099 + 11);
  const types: PortType[] = [];
  const make = (name: string, features: Feature[], nested: Nested[] = [], general?: PortType): PortType => { const t = { name, features, nested, ...(general ? { general } : {}) }; types.push(t); return t; };
  const WAYS: Direction[] = ['in', 'out', 'out', 'inout'];
  let count = 0;
  /** A definition with `deep` levels of ports in it. */
  const draw = (deep: number): PortType => {
    const n = count++;
    // Two ports with features that go both ways, or none, are alike by every reading.
    const still = d.chance(0.4);
    const way = (): Direction => (still ? 'inout' : d.of(WAYS));
    const own: Feature[] = [];
    if (deep === 0 || d.chance(0.45)) own.push({ name: `x${n}`, type: d.of(['F', 'G']), direction: way() });
    if (d.chance(0.25)) own.push({ name: `y${n}`, type: d.of(['F', 'G']), direction: way() });
    if (d.chance(0.15)) own.push({ name: 'r', type: 'Real' });
    if (deep === 0) return make(`I${n}`, own);
    const inner = (name: string): Nested => { const t = draw(deep - 1); return { name, type: d.chance(0.2) ? make(`S${count++}`, [], [], t) : t, conjugated: d.chance(0.25) }; };
    return make(`O${n}`, own, [inner(`i${n}`), ...(d.chance(0.2) ? [inner(`j${n}`)] : [])]);
  };
  /** A definition that faces `t`, save for one thing now and then. */
  const facing = (t: PortType): PortType => {
    const features = featuresOf(t).map((f) => (f.direction ? { ...f, direction: turn(f.direction) } : f));
    if (features.length > 0 && d.chance(0.2)) {
      const i = d.upTo(features.length);
      const f = features[i]!;
      if (f.direction && d.chance(0.6)) features[i] = { ...f, direction: d.of(['in', 'out'] as const) }; else features.splice(i, 1);
    }
    return make(`B${count++}`, features, nestedOf(t).map((n) => {
      const how = d.of(['same', '~', '~', 'facing'] as const);
      return { name: n.name, type: how === 'facing' ? facing(n.type) : n.type, conjugated: how === '~' ? !n.conjugated : n.conjugated };
    }));
  };

  const out: string[] = [];
  const joined: Joined[] = [];
  const isDirected: Record<string, boolean> = {};
  /** The text of what a port written in place has. */
  const written = (t: PortType, deep = 0): string => [
    ...featuresOf(t).map(featureText),
    ...nestedOf(t).map((n) => (n.conjugated || deep > 0 || d.chance(0.5) ? `port ${n.name} : ${n.conjugated ? '~' : ''}${n.type.name};` : `port ${n.name} { ${written(n.type, deep + 1)} }`)),
  ].join(' ');
  const featureText = (f: Feature): string => (f.direction ? `${f.direction} item ${f.name} : ${f.type};` : `attribute ${f.name} : ${f.type};`);

  for (let c = 0; c < 2; c++) {
    const deep = d.of([1, 1, 1, 2, 0]);
    const a = draw(deep);
    const conjugate = d.chance(0.3);
    const [b, turned] = conjugate ? [a, true] : [d.chance(0.1) ? draw(deep) : facing(a), false];
    const nestedEnd = deep > 0 && d.chance(0.45);
    const wired: Joined['wired'] = [];
    /** One of the two may go by another name: the port, or the part. */
    const other = d.chance(0.1) ? d.of(['a', 'b'] as const) : undefined;
    /** The definition each port is given; none where it is written in place. */
    const given: (PortType | undefined)[] = [];
    const side = (s: 'a' | 'b', type: PortType, conjugated: boolean): string => {
      const [part, D, p] = [`${s}${c}`, `${s.toUpperCase()}D${c}`, s === 'a' ? 'p' : 'q'];
      const how = d.of(['by its type', 'by its type', 'inherits', 'in place'] as const);
      const t = how === 'inherits' ? make(`T${count++}`, [], [], type) : type;
      given.push(how === 'in place' && !conjugated ? undefined : t);
      const port = (name: string): string => (how === 'in place' && !conjugated ? `port ${name} { ${written(type)} }` : `port ${name} : ${conjugated ? '~' : ''}${t.name};`);
      let [at, path] = [part, p];
      const spare = d.chance(0.3) ? ' port idle : Idle;' : '';
      const has = (owner: string, name: string, isJoined: boolean, note: string, through = part): void => { wired.push({ part: through, port: `${owner}::${name}`, joined: isJoined, how: note }); };
      const place = d.of(['typed', 'typed', 'in place', 'inherits'] as const);
      // A part written in place has no type another name of it could be given: that one subsets it.
      const alias = other === s ? d.of(['port :>', 'port :>>', 'port redefined in a special', 'part :>', ...(place === 'in place' ? [] : ['part =', 'part bind'] as const)] as const) : undefined;
      const redefined = alias === 'port :>>' || alias === 'port redefined in a special';
      // What a part redefines is a port its type has.
      const owner = place === 'in place' && !redefined ? part : D;
      let body = `${port(p)}${spare}`;
      let special = '';
      if (alias === 'port :>') { body += ` port s :> ${p};`; path = 's'; has(owner, 's', true, 'the name it is joined by'); has(owner, p, true, 'joined by a subset of it'); }
      else has(owner, p, true, alias === undefined || alias.startsWith('part') ? 'the name it is joined by' : 'joined by a redefinition of it');
      if (spare !== '') has(owner, 'idle', false, 'idle');
      if (redefined) {
        const name = alias === 'port :>>' ? 's' : p;
        path = name;
        special = `port ${name} :>> ${p};`;
      }
      const inherits = place === 'inherits' || (special !== '' && place === 'typed');
      if (place === 'in place') {
        if (special !== '') { out.push(`part def ${D} { ${body} } part ${part} : ${D} { ${special} }`); has(part, path, true, 'the name it is joined by'); }
        else out.push(`part ${part} { ${body} }`);
      } else if (inherits) { out.push(`part def ${D} { ${body} } part def ${D}2 :> ${D} { ${special} } part ${part} : ${D}2;`); if (special !== '') has(`${D}2`, path, true, 'the name it is joined by'); }
      else out.push(`part def ${D} { ${body} } part ${part} : ${D};`);
      if (alias?.startsWith('part')) {
        const type_ = ` : ${D}`;
        out.push(alias === 'part bind' ? `ref part z${part}${type_}; bind z${part} = ${part};` : `ref part z${part}${alias === 'part :>' ? '' : type_} ${alias.slice(5)} ${part};`);
        at = `z${part}`;
        for (const w of wired) if (w.part === part && w.joined) w.how = 'joined by another name of the part';
      }
      isDirected[`${owner}::${p}`] = directed(see(type, conjugated, 'own'));
      return `${at}.${path}`;
    };
    const ends = [side('a', a, false), side('b', b, turned)] as const;
    let seen = (['own', 'all'] as const).map((r) => [see(a, false, r), see(b, turned, r)] as const);
    let inner = '';
    if (nestedEnd) {
      // The joined ports are the first ones in the two, down to the last level now and then.
      for (let k = d.of([1, 1, deep]); k > 0; k--) {
        const name = seen[0]![0].nested[0]!.name;
        if (!seen[0]![1].nested.some((n) => n.name === name)) break;
        inner += `.${name}`;
        seen = seen.map(([x, y]) => [x.nested.find((n) => n.name === name)!.port, y.nested.find((n) => n.name === name)!.port] as const);
      }
      if (inner !== '') for (let i = wired.length - 1; i >= 0; i--) if (wired[i]!.joined) wired.splice(i, 1);
    }
    const [[ownA, ownB], [allA, allB]] = seen as [readonly [Seen, Seen], readonly [Seen, Seen]];
    const k = `k${c}`;
    /** Every item of the two and of the ports in them, by the readings that agree on its way, and those on whose way they do not. A port in a
     * port that is itself an end is seen as its own type has it. */
    const ways = ([[ownA, 'out'], [ownB, 'in']] as const).flatMap(([own, sent]) => {
      const other = leaves(see(own.type, own.conjugated, 'all'));
      return leaves(own).map((l, i) => {
        const at = l.path.slice(1);
        if (l.direction !== other[i]!.direction) return { at };
        return { at, goes: l.direction === 'inout' ? ['A->B', 'B->A'] : [l.direction === sent ? 'A->B' : 'B->A'] };
      });
    });
    const items = ways.flatMap((w) => (w.goes ?? []).map((g) => `${w.at} ${g}`));
    const one: Joined = {
      connection: k, items: [...new Set(items)].sort(), open: [...new Set(ways.flatMap((w) => (w.goes ? [] : [w.at])))].sort(),
      capacity: 10, wired,
      ...(directed(ownA) || directed(ownB) ? { conform: { letter: byLetter(ownA, ownB), own: inTurn(ownA, ownB), all: inTurn(allA, allB) } } : {}),
    };
    const word = d.of(['connection', 'connection', 'interface'] as const);
    let typed = '';
    const [defA, defB] = given.map((t, i) => (t === undefined || inner === '' ? t : seen[0]![i]!.type));
    if (word === 'interface' && defA !== undefined && defB !== undefined && d.chance(0.6)) {
      /* A definition whose ends ask for a port of a definition each: the one there, one it inherits from, or another. */
      const end = (t: PortType, x: Seen): { type: PortType; conjugated: boolean } => (d.chance(0.8) ? { type: d.of(line(t)), conjugated: x.conjugated } : d.chance(0.5) ? { type: t, conjugated: !x.conjugated } : { type: d.of(types), conjugated: x.conjugated });
      const asks = [end(defA, ownA), end(defB, ownB)] as const;
      const fits = (t: PortType, x: Seen, e: { type: PortType; conjugated: boolean }): boolean => line(t).includes(e.type) && x.conjugated === e.conjugated;
      out.push(`interface def IF${c} { ${asks.map((e, i) => `end e${i} : ${e.conjugated ? '~' : ''}${e.type.name};`).join(' ')} }`);
      typed = ` : IF${c}`;
      one.ends = fits(defA, ownA, asks[0]) && fits(defB, ownB, asks[1]);
    }
    out.push(`${word} ${k}${typed} connect ${ends[0]}${inner} to ${ends[1]}${inner} { @SysproseVerification::LinkBudget { attribute capacity = 10; attribute unit = "kbit/s"; } }`);

    /* A flow from a feature of one to one of the same kind of the other, mostly the way both go. */
    const forward = d.chance(0.7);
    const [from, to] = forward ? [0, 1] as const : [1, 0] as const;
    const views = seen.map((v) => [leaves(v[from]!), leaves(v[to]!)] as const);
    const pairs = views[0]![0].flatMap((x) => views[0]![1].filter((y) => y.type === x.type).map((y) => [x, y] as const));
    const right = pairs.filter(([x, y]) => x.direction !== 'in' && y.direction !== 'out');
    const pair = d.chance(0.75) && right.length > 0 ? d.of(right) : pairs.length > 0 ? d.of(pairs) : undefined;
    if (pair !== undefined && d.chance(0.7)) {
      const [x, y] = pair;
      const demand = d.of([4, 8, 10, 11, 14]);
      out.push(`flow f${c} of ${x.type} from ${ends[from]}${inner}${x.path} to ${ends[to]}${inner}${y.path} { @SysproseVerification::LinkBudget { attribute demand = ${demand}; } } allocate f${c} to ${k};`);
      const agreed = (of: (v: (typeof views)[number]) => boolean): boolean | undefined => { const [p, q] = views.map(of); return p === q ? p : undefined; };
      const says: [string, boolean | undefined][] = [
        ['leaves', agreed(([xs]) => xs.find((l) => l.path === x.path)!.direction !== 'in')], ['arrives', agreed(([, ys]) => ys.find((l) => l.path === y.path)!.direction !== 'out')],
      ];
      const [leavesIt, arrives] = says.map(([, v]) => v);
      const some = agreed(([xs, ys]) => xs.some((l) => l.type === x.type && l.direction !== 'in') && ys.some((l) => l.type === x.type && l.direction !== 'out'));
      // The ends it names go its way; or none of its kind does. Where another one does, the text does not say which is meant to.
      const carried = leavesIt && arrives ? true : some === false ? false : undefined;
      one.flow = { name: `f${c}`, demand, within: [x, y].some((l) => l.path.lastIndexOf('.') > 0), ...Object.fromEntries([...says, ['carried', carried] as const].filter(([, v]) => v !== undefined)) };
    }
    joined.push(one);
  }
  const typeText = (t: PortType): string => `port def ${t.name}${t.general ? ` :> ${t.general.name}` : ''} { ${[...t.features.map(featureText), ...t.nested.map((n) => `port ${n.name} : ${n.conjugated ? '~' : ''}${n.type.name};`)].join(' ')} }`;
  return { text: ['item def F; item def G; port def Idle { in item w : F; }', ...types.map(typeText), ...out].join('\n'), joined, directed: isDirected };
}
