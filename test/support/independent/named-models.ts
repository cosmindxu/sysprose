/**
 * Small models full of names, drawn from a seed, and a reader that says of each written name what it means.
 *
 * Every statement has a mark behind it (`// k7`), so it is known again in the text that is saved after an edit, whatever was
 * renamed, moved or left out. The names are few and stand in nested scopes, so many are hidden by a nearer one, inherited over
 * two levels, or taken over by a redefinition. What a name means is worked out here from the text alone (KerML 8.2.3.5):
 *
 *  - it is looked up where it stands and then outwards, in each place first among what is declared there and then among what that
 *    inherits; what a feature redefines is not inherited beside it, and a feature with no name goes by that of what it redefines;
 *  - `$::` starts at the root, `A::b` goes on in A, and `a.b` in what a has;
 *  - the head of a declaration is looked up from around it, where after `:>` it may find the declaration itself, and `:>>` among
 *    what the owner inherits;
 *  - a feature with no name whose `:>>` finds nothing has none, and one whose `:>>` finds one has the name of that;
 *  - `in x = 3` in something with a parameter x is that parameter (SysML 7.19.2).
 *
 * It must NEVER import from `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** A name as it is written: its steps, each with the sign before it. */
export interface Name { steps: { sign: '' | '::' | '.'; word: string }[]; global: boolean }
export interface Node {
  tag: string;
  kind: string;
  name?: string;
  /** `in x` */
  isIn: boolean;
  heads: { op: string; of: Name }[];
  /** Of `assert c2 { … }` and `perform act { … }`, the c2. */
  by?: Name;
  /** The names in its value, its formula or its ends, in order. */
  says: Name[];
  /** The text of those, with `@` for each name. */
  form: string;
  kids: Node[];
  owner?: Node;
}

/* ─────────────────────────────────────────── the text ─────────────────────────────────────────── */

export const textOf = (n: Name): string => (n.global ? '$::' : '') + n.steps.map((s) => s.sign + s.word).join('');
const filled = (n: Node): string => { let i = 0; return n.form.replace(/@/g, () => textOf(n.says[i++]!)); };
export function write(n: Node, pad = ''): string {
  const head = [n.isIn ? 'in' : '', n.kind, n.name ?? '', n.by === undefined ? '' : textOf(n.by), ...n.heads.map((h) => `${h.op} ${textOf(h.of)}`)].filter((x) => x !== '').join(' ');
  const body = n.kids.map((k) => write(k, `${pad}  `)).join('\n');
  const end = ` // ${n.tag}`;
  if (/^constraint/.test(n.kind) && n.form !== '') return `${pad}${head} {${body === '' ? '' : `\n${body}\n${pad} `} ${filled(n)} }${end}`;
  const line = `${pad}${head}${n.form === '' ? '' : ` ${filled(n)}`}`;
  return body === '' ? `${line};${end}` : `${line} {\n${body}\n${pad}}${end}`;
}
export const writeAll = (root: Node): string => `${root.kids.map((k) => write(k)).join('\n')}\n`;

/* ─────────────────────────────────────────── the reading ─────────────────────────────────────────── */

const WORD = /^(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)$/;
const KINDS = ['package', 'attribute', 'part', 'port', 'action', 'constraint', 'connect', 'bind', 'flow', 'assert', 'perform', 'ref', 'connection', 'binding'];
const OPS = [':>>', '::>', ':>', ':'];

export function read(text: string): Node {
  const tokens = text.match(/\/\/[^\n]*|'(?:\\.|[^'\\])*'|[A-Za-z_]\w*|\d+(?:\.\d+)?|:>>|::>|::|:>|<=|>=|==|[^\s]/g) ?? [];
  let i = 0;
  const node = (owner?: Node): Node => ({ tag: '', kind: '', isIn: false, heads: [], says: [], form: '', kids: [], ...(owner === undefined ? {} : { owner }) });
  const isWord = (t: string | undefined): boolean => t !== undefined && WORD.test(t);
  const name = (): Name => {
    const n: Name = { steps: [], global: false };
    if (tokens[i] === '$') { n.global = true; i += 2; }
    n.steps.push({ sign: '', word: tokens[i++]! });
    while ((tokens[i] === '::' || tokens[i] === '.') && isWord(tokens[i + 1])) { n.steps.push({ sign: tokens[i] as '.', word: tokens[i + 1]! }); i += 2; }
    return n;
  };
  const saying = (n: Node, stop: string[]): void => {
    const form: string[] = [];
    while (i < tokens.length && !stop.includes(tokens[i]!)) {
      if ((isWord(tokens[i]) && !['to', 'from'].includes(tokens[i]!)) || tokens[i] === '$') { n.says.push(name()); form.push('@'); } else if (tokens[i]!.startsWith('//')) i++;
      else form.push(tokens[i++]!);
    }
    n.form = form.join(' ').replace(/^from /, '');
  };
  const mark = (n: Node): void => { if (/^\/\/ k\d+$/.test(tokens[i]?.trim() ?? '')) n.tag = tokens[i++]!.slice(2).trim(); };
  const body = (n: Node): void => {
    while (i < tokens.length && tokens[i] !== '}') {
      if (tokens[i]!.startsWith('//')) { i++; continue; }
      const from = i;
      while (i < tokens.length && !['{', '}', ';'].includes(tokens[i]!)) i++;
      const isFormula = n.kind.startsWith('constraint') && tokens[i] === '}';
      i = from;
      if (isFormula) saying(n, ['}']);
      else n.kids.push(statement(n));
    }
  };
  const statement = (owner: Node): Node => {
    const n = node(owner);
    if (tokens[i] === 'in') { n.isIn = true; i++; }
    const kind: string[] = [];
    while (KINDS.includes(tokens[i]!) || (kind.length > 0 && tokens[i] === 'def')) kind.push(tokens[i++]!);
    n.kind = kind.join(' ').replace('assert constraint', 'assert').replace('perform action', 'perform').replace('binding bind', 'bind');
    if (/^(?:assert|perform)$/.test(n.kind)) { if (isWord(tokens[i])) n.by = name(); }
    else if (/^(?:connect|bind|flow)/.test(n.kind)) saying(n, [';', '{']);
    else if (isWord(tokens[i])) n.name = tokens[i++]!;
    while (OPS.includes(tokens[i]!)) {
      const op = tokens[i++]!;
      do n.heads.push({ op, of: name() }); while (tokens[i] === ',' && i++ > 0);
    }
    if (tokens[i] === '=') saying(n, [';', '{']);
    if (tokens[i] === '{') { i++; body(n); }
    if (tokens[i] !== ';' && tokens[i] !== '}') throw new Error(`not read: ${tokens.slice(Math.max(0, i - 12), i + 4).join(' ')}`);
    i++;
    mark(n);
    return n;
  };
  const root = node();
  body(root);
  return root;
}

/* ─────────────────────────────────────────── the meaning ─────────────────────────────────────────── */

const bare = (word: string): string => (word.startsWith("'") ? word.slice(1, -1).replace(/\\(.)/g, '$1') : word);
/** Is it `in x` with no head, in a behavior? It is then a parameter of what that is a special of, where that has an x. */
const isParameter = (n: Node): boolean => n.isIn && n.heads.length === 0 && /^(?:action|constraint|assert|perform)/.test(n.owner!.kind);
/** What each name of one text means. Nothing in the tree may change while one is in use. */
export class Meanings {
  private readonly known = new Map<Node, Node[]>();
  private readonly heads = new Map<object, (Node | undefined)[]>();
  private readonly looking = new Set<object>();
  /** Where the first step of a name was found. */
  private readonly foundIn = new Map<object, Node>();
  constructor(private readonly root: Node) {}

  /** What was found while something else was looked for may lack what that brings: it is found again when it is asked for. */
  private keep<K, V>(map: Map<K, V>, key: K, value: V): void {
    if (this.looking.size === 0) map.set(key, value);
    else map.delete(key);
  }
  /** What `n` is a special of, nearest first. */
  generals(n: Node): Node[] {
    const hit = this.known.get(n);
    if (hit !== undefined) return hit;
    this.known.set(n, []);
    const out = n.heads.map((h) => this.head(n, h).at(-1));
    if (n.by !== undefined) out.push(this.steps(n.by, n.owner!, n).at(-1));
    if (isParameter(n)) out.push(this.toRedefine(n.owner!, bare(n.name!)));
    const all = out.filter((x): x is Node => x !== undefined);
    this.keep(this.known, n, all);
    return all;
  }
  /** The name `n` goes by: its own, or that of what it redefines; where that is just being looked for, the last word of `:>> A::m`. */
  nameOf(n: Node, seen: readonly Node[] = []): string | undefined {
    if (n.name !== undefined) return bare(n.name);
    const h = n.heads.find((x) => x.op === ':>>');
    if (h === undefined) return undefined;
    if (this.looking.has(h)) return bare(h.of.steps.at(-1)!.word);
    const of = this.head(n, h).at(-1);
    return of === undefined || of === n || seen.includes(of) ? undefined : this.nameOf(of, [...seen, n]);
  }
  /** What `n` stands in place of. */
  private replaces(n: Node, seen = new Set<Node>()): Node[] {
    if (seen.has(n)) return [];
    seen.add(n);
    const direct = [...n.heads.filter((h) => h.op === ':>>').map((h) => this.head(n, h).at(-1)), ...(isParameter(n) ? this.generals(n) : [])].filter((x): x is Node => x !== undefined && x !== n);
    return direct.flatMap((d) => [d, ...this.replaces(d, seen)]);
  }
  private inherited(n: Node, name: string, seen: Set<Node>): Node | undefined {
    for (const g of this.generals(n)) {
      const hit = this.member(g, name, seen);
      // Of all that `n` has, and of all its general has, one that another there stands in place of is none of its features.
      if (hit !== undefined && ![...n.kids, ...g.kids].some((k) => this.nameOf(k) !== name && this.replaces(k).includes(hit))) return hit;
    }
    return undefined;
  }
  /** The feature `name` that `n` has from its generals, whether or not something in `n` stands in place of it. */
  toRedefine(n: Node, name: string, seen = new Set<Node>()): Node | undefined {
    if (seen.has(n)) return undefined;
    seen.add(n);
    for (const g of this.generals(n)) {
      const hit = this.member(g, name) ?? this.replacedIn(g, name, seen);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  /** What stands in `n`, by another name, in place of a feature `name`: `:>> x` below `anew :>> x` is one of anew. */
  private replacedIn(n: Node, name: string, seen: Set<Node>): Node | undefined {
    return n.kids.find((k) => this.nameOf(k) !== name && this.replaces(k).some((x) => x.name !== undefined && bare(x.name) === name)) ?? this.toRedefine(n, name, seen);
  }
  /** Is a definition a special of itself, over others? What it has is then no question of names. */
  isCyclic(): boolean {
    const reaches = (n: Node, to: Node, seen: Set<Node>): boolean => this.generals(n).some((g) => g === to || (!seen.has(g) && (seen.add(g), reaches(g, to, seen))));
    return all(this.root).some((n) => reaches(n, n, new Set()));
  }
  member(n: Node, name: string, seen = new Set<Node>()): Node | undefined {
    if (seen.has(n)) return undefined;
    seen.add(n);
    return n.kids.find((k) => k.name !== undefined && bare(k.name) === name) ?? n.kids.find((k) => this.nameOf(k) === name) ?? this.inherited(n, name, seen);
  }
  /**
   * What the steps of `name` mean, looked up from `at` outwards; the last is not `but`, which says the name of
   * another. The standard stops at the first place that has the first step; the tool goes on where the rest is not there, and so does this.
   */
  steps(name: Name, at: Node, but?: Node): (Node | undefined)[] {
    const within = (n: Node, i: number): Node | undefined => {
      const word = bare(name.steps[i]!.word);
      const hit = this.member(n, word);
      return hit !== undefined && hit === but && i === name.steps.length - 1 ? this.toRedefine(n, word) : hit;
    };
    let out: (Node | undefined)[] = [];
    for (let s: Node | undefined = name.global ? this.root : at; s !== undefined; s = s.owner) {
      let now = within(s, 0);
      const way = [now];
      for (let i = 1; i < name.steps.length; i++) way.push((now = now === undefined ? undefined : within(now, i)));
      if (now !== undefined) {
        this.foundIn.set(way, s);
        return way;
      }
      if (out[0] === undefined) out = way;
    }
    return out;
  }
  head(n: Node, h: { op: string; of: Name }): (Node | undefined)[] {
    const hit = this.heads.get(h);
    if (hit !== undefined) return hit;
    this.heads.set(h, h.of.steps.map(() => undefined)); // while it is looked up it says nothing
    this.looking.add(h);
    const at = this.headOf(n, h);
    this.looking.delete(h);
    this.keep(this.heads, h, at);
    return at;
  }
  private headOf(n: Node, { op, of }: { op: string; of: Name }): (Node | undefined)[] {
    if (op === ':>') return this.steps(of, n.owner!);
    if (op !== ':>>' || of.steps.length > 1 || of.global) return this.steps(of, n.owner!, n);
    return [this.toRedefine(n.owner!, bare(of.steps[0]!.word)) ?? this.steps(of, n.owner!, n)[0]];
  }
  /**
   * What each name of `n` means, by the marks of the features on its way: of `P::a.p` those of a and p, and so of a p that is found
   * in a, for how a path starts, and whether it goes on with a point or not, is a matter of spelling (`line` is the first of the features that
   * redefine one another up to the one of a `:>>`; `plain` has the marks of what is written alone, and in a head of no owner before a `::`). A name for a parameter is one
   * that `n` says by its own.
   */
  of(n: Node): { slot: string; name: string; means: string; plain: string; line?: string }[] {
    const around = (x: Node | undefined): Node[] => (x === undefined ? [] : [...around(x.owner), x]);
    const marks = (at: (Node | undefined)[]): string => at.filter((x, i) => i === at.length - 1 || !/^(?:package|.* def)$/.test(x?.kind ?? '')).map((x) => x?.tag ?? '–').join('.');
    const path = (at: (Node | undefined)[], name?: Name): { means: string; plain: string } => ({ means: marks([...around(this.foundIn.get(at)).filter((x) => x !== this.root), ...at]), plain: marks(name === undefined ? at : at.filter((_, i) => name.steps[i + 1]?.sign !== '::')) });
    return [
      ...n.heads.map((h, i) => ({ slot: `${h.op} ${i}`, name: textOf(h.of), ...path(this.head(n, h), h.of), ...(h.op === ':>>' && this.head(n, h).at(-1) !== undefined ? { line: [this.head(n, h).at(-1)!, ...this.replaces(this.head(n, h).at(-1)!)].at(-1)!.tag } : {}) })),
      ...(n.by === undefined ? [] : [{ slot: 'by', name: textOf(n.by), ...path(this.steps(n.by, n.owner!, n)) }]),
      ...(isParameter(n) && this.generals(n).length > 0 ? [{ slot: 'in', name: n.name!, means: this.generals(n)[0]!.tag, plain: this.generals(n)[0]!.tag }] : []),
      ...n.says.map((s, i) => ({ slot: `says ${i}`, name: textOf(s), ...path(this.steps(s, n)) })),
    ];
  }
}
export const all = (n: Node): Node[] => [n, ...n.kids.flatMap(all)];

/* ─────────────────────────────────────────── the drawing ─────────────────────────────────────────── */

const FEATURES = ['a', 'b', 'm', 'n', 'p', 'x'];
const DEFS = ['A', 'B', 'C', 'D'];
const isKind = (n: Node | undefined, kinds: readonly string[]): boolean => n !== undefined && kinds.includes(n.kind);

/** A model with a dozen or two of statements, each of whose names means something. */
export function drawNamed(seed: number): Node {
  const d = new Draw(seed);
  let count = 0;
  const add = (owner: Node, kind: string, more: Partial<Node> = {}): Node => {
    const n: Node = { tag: `k${count++}`, kind, isIn: false, heads: [], says: [], form: '', kids: [], owner, ...more };
    owner.kids.push(n);
    return n;
  };
  const drop = (n: Node): void => void n.owner!.kids.splice(n.owner!.kids.indexOf(n), 1);
  const root: Node = { tag: 'root', kind: '', isIn: false, heads: [], says: [], form: '', kids: [] };
  const free = (owner: Node, from: readonly string[]): string | undefined => {
    const left = from.filter((w) => !owner.kids.some((k) => k.name === w) && new Meanings(root).nameOf(owner) !== w);
    return left.length === 0 ? undefined : d.of(left);
  };
  const fresh = (): Meanings => new Meanings(root);
  const drawName = (words: readonly string[]): Name => {
    const long = d.upTo(3);
    const global = d.chance(0.15);
    const steps: Name['steps'] = [{ sign: '', word: d.of(global || (long > 0 && d.chance(0.4)) ? ['P', 'Q', ...DEFS, ...FEATURES] : words) }];
    for (let i = 0; i < long; i++) steps.push({ sign: /^[A-Z]/.test(steps.at(-1)!.word) ? '::' : '.', word: d.of(i === long - 1 ? words : [...DEFS, ...FEATURES]) });
    return { steps, global };
  };
  /** A name that means one of `kinds` there, in one of forty drawn. */
  const nameOf = (kinds: readonly string[], means: (name: Name, m: Meanings) => (Node | undefined)[], words: readonly string[] = FEATURES): Name | undefined => {
    const m = fresh();
    for (let i = 0; i < 40; i++) {
      const name = drawName(words);
      const at = means(name, m);
      if (at.every((x) => x !== undefined) && isKind(at.at(-1), kinds) && at.every((x, k) => k === at.length - 1 || (name.steps[k + 1]!.sign === '.') === isKind(x, ['part', 'port', 'attribute', 'ref part']))) return name;
    }
    return undefined;
  };
  /** Give `n` the head `op` with a name for one of `kinds`, or take `n` away. */
  const headed = (n: Node, op: string, kinds: readonly string[], words?: readonly string[], but?: (of: Node) => boolean): boolean => {
    const of = nameOf(kinds, (name, m) => { const at = m.head(n, { op, of: name }); return but !== undefined && at.at(-1) !== undefined && but(at.at(-1)!) ? [undefined] : at; }, words);
    if (of !== undefined) n.heads.push({ op, of });
    return of !== undefined;
  };
  const around = (n: Node): Node[] => (n.owner === undefined ? [] : [n.owner, ...around(n.owner)]);
  /** Features of a definition or a part. */
  const features = (owner: Node, depth: number): void => {
    for (let i = 1 + d.upTo(4); i > 0; i--) {
      const kind = d.of(['attribute', 'attribute', 'port', 'part', 'part', 'attribute']);
      if (d.chance(0.35)) {
        const anew = add(owner, kind);
        const m = fresh();
        const taken = new Set(owner.kids.filter((k) => k !== anew).flatMap((k) => k.heads.filter((h) => h.op === ':>>').map((h) => m.head(k, h).at(-1))));
        if (!headed(anew, ':>>', [kind], undefined, (of) => taken.has(of) || m.toRedefine(owner, m.nameOf(of) ?? '') !== of)) { drop(anew); continue; }
        if (owner.kids.some((k) => k !== anew && fresh().nameOf(k) === fresh().nameOf(anew))) { drop(anew); continue; }
        if (d.chance(0.2)) { const name = free(owner, FEATURES); if (name !== undefined) anew.name = name; }
        if (kind === 'part' && depth > 0) features(anew, depth - 1);
        continue;
      }
      const name = free(owner, FEATURES);
      if (name === undefined || fresh().member(owner, name) !== undefined) continue;
      const n = add(owner, kind, { name });
      if (kind !== 'part') continue;
      const special = d.chance(0.35);
      if (!headed(n, special ? ':>' : ':', [special ? 'part' : 'part def'], special ? FEATURES : DEFS, (of) => of === n || around(n).includes(of) || all(of).includes(n) || around(n).some((a) => fresh().generals(a).includes(of)))) { if (d.chance(0.5)) drop(n); continue; }
      if (depth > 0 && d.chance(0.6)) features(n, depth - 1);
    }
  };
  const space = (owner: Node, depth: number): void => {
    for (let i = 2 + d.upTo(3); i > 0; i--) {
      const what = d.upTo(6);
      if (what === 0 && depth > 0) { space(add(owner, 'package', { name: free(owner, ['Q', 'R']) ?? `S${count}` }), depth - 1); continue; }
      if (what <= 3) {
        const name = free(owner, DEFS);
        if (name === undefined) continue;
        const n = add(owner, 'part def', { name });
        if (d.chance(0.5)) headed(n, ':>', ['part def'], DEFS, (of) => of === n || around(n).includes(of));
        features(n, 1);
      } else if (what === 4) {
        const n = add(owner, d.of(['constraint def', 'action def']), { name: `${d.of(['L', 'M'])}${count}` });
        for (const x of ['x', 'm'].slice(0, 1 + d.upTo(2))) add(n, '', { isIn: true, name: x });
        if (n.kind === 'constraint def') { n.says = [{ steps: [{ sign: '', word: n.kids[0]!.name! }], global: false }]; n.form = '@ <= 3.0'; }
        const use = add(owner, n.kind.slice(0, -4), { name: `u${count}`, heads: [{ op: ':', of: { steps: [{ sign: '', word: n.name! }], global: false } }] });
        const by = d.chance(0.6) ? add(owner, n.kind === 'constraint def' ? 'assert' : 'perform', { by: { steps: [{ sign: '', word: use.name! }], global: false } }) : use;
        for (const k of n.kids) if (d.chance(0.8)) add(by, '', { isIn: true, name: k.name!, form: '= 2.0' });
      } else features(owner, 1);
    }
  };
  if (d.chance(0.6)) add(root, 'attribute', { name: d.of(FEATURES), form: '= 5.0' });
  space(add(root, 'package', { name: 'P' }), 1);

  // The names in values, formulas and ends, now that all there is to name is there.
  for (const n of all(root).slice(1)) {
    const isPlace = isKind(n, ['part def', 'part', 'package']);
    if ((n.kind === 'attribute' || n.isIn) && (n.form === '' || n.form === '= 2.0') && d.chance(0.6)) {
      const name = nameOf(['attribute'], (x, m) => { const at = m.steps(x, n); return at.at(-1) === n ? [undefined] : at; });
      if (name !== undefined) { n.says = [name]; n.form = d.of(['= @', '= @ + 1.0', '= 2.0 * @']); }
    }
    if (n.kind === 'attribute' && n.form === '' && d.chance(0.5)) n.form = '= 1.0';
    if (!isPlace) continue;
    for (let i = d.upTo(4); i > 0; i--) {
      const what = d.of(['constraint', 'connect', 'connect', 'bind', 'flow']);
      const s = add(n, what, what === 'constraint' ? { name: `c${count}` } : {});
      const kinds = what === 'constraint' ? ['attribute'] : what === 'bind' ? d.of([['attribute'], ['port']]) : ['port'];
      const [one, two] = [0, 1].map(() => nameOf(kinds, (x, m) => m.steps(x, s)));
      if (one === undefined || two === undefined || (what !== 'constraint' && textOf(one) === textOf(two))) { drop(s); continue; }
      s.says = [one, two];
      s.form = { constraint: '@ <= @', connect: '@ to @', bind: '@ = @', flow: '@ to @' }[what]!;
    }
  }
  return root;
}
