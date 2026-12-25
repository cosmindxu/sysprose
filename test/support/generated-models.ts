/**
 * Small models drawn from a seed, asked of every surface that reads a value and held to ./generated-reference.
 *
 * {@link drawCase} draws definitions that specialise one another, parts with redefinitions in them, values by a path,
 * defaults, bindings, equations and expressions in mixed units, then one relation or number to ask, of the model or after a
 * behaviour has set some of it. {@link wrongAnswers} asks them and {@link shrink} takes a model that fails apart, down to
 * the smallest that still does. The same seed draws the same model on every machine.
 */
import { askAction, askEverywhere, askMachine, valuesOfX } from './one-reading';
import { KINDS, UNITS, div, mul, num, sub, type Frac, type Kind } from './generated-numbers';
import {
  MISREADINGS, NoSuchName, answerOf, emptyBody, namesOf, numberAt, textOf, misreadAs,
  type Answer, type Attr, type Notes, type Body, type Case, type Def, type Expr, type How, type Part, type Step,
} from './generated-reference';

/* ───────────────────────────── drawing ───────────────────────────── */

export class Draw {
  constructor(private state: number) {}
  /** mulberry32. */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  upTo(n: number): number { return Math.floor(this.next() * n); }
  chance(p: number): boolean { return this.next() < p; }
  of<T>(xs: readonly T[]): T { return xs[this.upTo(xs.length)]!; }
}

const ATTRS = ['u', 'v', 'w', 'q', 'r'];
const PARTS = ['e', 'f'];
const NUMERIC: Kind[] = ['Real', 'Real', 'Real', 'Integer', 'Mass', 'Mass', 'Mass', 'Length', 'Duration', 'Heat', 'Power'];

/** What a body can name: features by path, with whether a value is already given for good. */
interface Known { path: string[]; kind: Kind; given: boolean; fixed: boolean }
/** The members a type or a part has, by name. */
interface Members { type?: string; attrs: Map<string, Known>; parts: Map<string, Members> }

const members = (): Members => ({ attrs: new Map(), parts: new Map() });
const copyOf = (m: Members): Members => ({ type: m.type, attrs: new Map([...m.attrs].map(([k, v]) => [k, { ...v }])), parts: new Map([...m.parts].map(([k, v]) => [k, copyOf(v)])) });

/** The features a name written in `inner[0]` reaches; a body further out only by a name none within has. */
function visible(inner: readonly Members[]): Known[] {
  const out: Known[] = [];
  const taken = new Set<string>();
  const walk = (m: Members, path: string[], depth: number): void => {
    for (const [name, k] of m.attrs) if (depth > 0 || !taken.has(name)) out.push({ ...k, path: [...path, name] });
    for (const [name, p] of m.parts) if (depth < 2 && (depth > 0 || !taken.has(name))) walk(p, [...path, name], depth + 1);
  };
  for (const m of inner) {
    walk(m, [], 0);
    for (const name of [...m.attrs.keys(), ...m.parts.keys()]) taken.add(name);
  }
  return out;
}

const REALS = ['0.0', '1.0', '2.0', '3.0', '0.1', '0.2', '0.3', '2.5', '5.0', '7.0', '12.0', '100.0', '300.0', '1000.0', '-3.0', '1e3', '2.5e-3'];
const INTEGERS = ['0', '1', '2', '3', '5', '7', '12', '100'];
const AMOUNTS = ['1', '2', '3', '5', '0.5', '20', '100', '500', '1000', '5000'];

class Models {
  constructor(private readonly d: Draw, /** How thickly bindings, equations and values by a path are drawn. */ private readonly thick: number) {}

  /** The definitions each specialises. */
  private readonly generals = new Map<string, string[]>();

  literal(kind: Kind): Expr {
    const { units } = KINDS[kind];
    if (kind === 'Boolean') return { t: 'bool', b: this.d.chance(0.5) };
    if (kind === 'Integer') return { t: 'num', text: this.d.of(INTEGERS) };
    if (units.length === 0 || this.d.chance(0.06)) return { t: 'num', text: this.d.of(REALS) };
    return { t: 'qty', text: this.d.of(AMOUNTS), unit: this.d.of(units) };
  }

  /** An expression of the kind, over the features in sight. */
  value(kind: Kind, sight: readonly Known[], depth = 2): Expr {
    const like = sight.filter((k) => k.kind === kind);
    if (depth === 0 || this.d.chance(0.3)) return like.length > 0 && this.d.chance(0.85) ? { t: 'ref', path: this.d.of(like).path } : this.literal(kind);
    if (kind === 'Boolean') return this.relation(sight, depth - 1);
    const of = (k: Kind): Expr => this.value(k, sight, depth - 1);
    if (this.d.chance(0.14)) return { t: 'if', c: this.relation(sight, depth - 1), a: of(kind), b: of(kind) };
    if (kind !== 'Heat' && this.d.chance(0.06)) return { t: 'minus', e: this.value(kind, sight, depth - 1) };
    // An offset scale has no sums, and a wrong one says nothing of the rest.
    if (kind === 'Heat') return this.value(kind, sight, 0);
    const bin = (op: string, l: Expr, r: Expr): Expr => ({ t: 'bin', op, l, r });
    if (kind === 'Integer') return bin(this.d.of(['+', '-', '*', '%']), of(kind), of(kind));
    if (kind === 'Real') {
      const ratio = this.d.of(['Real', 'Real', 'Mass', 'Length', 'Duration', 'Integer'] as Kind[]);
      if (ratio === 'Real' && this.d.chance(0.08)) return bin('**', of(kind), { t: 'num', text: this.d.of(['2', '3']) });
      if (ratio !== 'Real') return bin('/', of(ratio), of(ratio));
      return bin(this.d.of(['+', '-', '*', '/', '+', '*', '%']), of(kind), of(kind));
    }
    if (kind === 'Power' && this.d.chance(0.3)) return bin('/', of('Energy'), of('Duration'));
    if (kind === 'Energy' && this.d.chance(0.5)) return bin('*', of('Power'), of('Duration'));
    if (kind === 'Speed' && this.d.chance(0.5)) return bin('/', of('Length'), of('Duration'));
    if (this.d.chance(0.3)) return bin(this.d.of(['*', '/']), of(kind), of('Real'));
    // Now and then a bare number, or a quantity of another kind.
    const other = this.d.chance(0.1) ? 'Real' : this.d.chance(0.04) ? 'Length' : kind;
    return bin(this.d.of(['+', '-']), of(kind), of(other));
  }

  /**
   * A feature, best one some way off, against a number close to the one it has: where a surface reads another number, in
   * another unit or of another feature, the two fall on different sides of it.
   */
  close(c: Case, sight: readonly Known[]): Expr | undefined {
    const numbers = sight.filter((k) => k.kind !== 'Boolean');
    const far = numbers.filter((k) => k.path.length > 1);
    if (numbers.length === 0) return undefined;
    const k = this.d.of(far.length > 0 && this.d.chance(0.6) ? far : numbers);
    let v: Frac | undefined;
    try {
      v = numberAt(c, k.path);
    } catch {
      return undefined;
    }
    if (v === undefined) return undefined;
    const { units } = KINDS[k.kind];
    const unit = units.length === 0 ? undefined : this.d.of(units);
    const u = unit === undefined ? undefined : UNITS[unit]!;
    const inUnit = u === undefined ? v : div(sub(v, u.offset), u.factor);
    const text = decimal(mul(inUnit, num(this.d.of(['1', '1', '0.9', '1.1', '0.5', '2']))));
    if (text === undefined) return undefined;
    const right: Expr = unit === undefined ? { t: 'num', text } : text.startsWith('-') ? { t: 'minus', e: { t: 'qty', text: text.slice(1), unit } } : { t: 'qty', text, unit };
    return { t: 'bin', op: this.d.of(['<', '>', '<=', '>=', '==', '!=']), l: { t: 'ref', path: k.path }, r: right };
  }

  relation(sight: readonly Known[], depth = 1): Expr {
    const flags = sight.filter((k) => k.kind === 'Boolean');
    if (flags.length > 0 && this.d.chance(0.15)) {
      const flag: Expr = { t: 'ref', path: this.d.of(flags).path };
      return this.d.chance(0.4) ? { t: 'not', e: flag } : flag;
    }
    if (depth > 0 && this.d.chance(0.2)) return { t: 'bin', op: this.d.of(['and', 'or']), l: this.relation(sight, depth - 1), r: this.relation(sight, depth - 1) };
    const numbers = sight.filter((k) => k.kind !== 'Boolean');
    const kind = numbers.length > 0 ? this.d.of(numbers).kind : this.d.of(NUMERIC);
    const like = numbers.filter((k) => k.kind === kind);
    const left: Expr = like.length > 0 && this.d.chance(0.8) ? { t: 'ref', path: this.d.of(like).path } : this.value(kind, sight, depth);
    const op = this.d.of(['<', '<', '>', '>', '<=', '>=', '==', '!=']);
    const right = this.d.chance(0.55) ? this.literal(this.d.chance(0.1) ? 'Real' : kind) : this.value(kind, sight, depth);
    return { t: 'bin', op, l: left, r: right };
  }

  /** The declarations of a body whose members are `own`; `outer` are the bodies around it, a name in which it may use. */
  body(own: Members, outer: readonly Members[], types: ReadonlyMap<string, Members>, opts: { attrs: number; starts: number; depth: number }): Body {
    const b = emptyBody();
    const sight = (): Known[] => visible([own, ...outer]);
    const how = (): How => (this.d.chance(opts.starts) ? ':=' : this.d.chance(0.3) ? 'default =' : '=');
    if (this.d.chance(0.25)) b.backwards = true;
    for (const [name, k] of [...own.attrs]) {
      if (!this.d.chance(k.given ? 0.35 : 0.5)) continue;
      if (this.d.chance(0.15)) {
        b.attrs.push({ name, kind: k.kind, redefines: true });
        continue;
      }
      if (k.fixed && !this.d.chance(0.08)) continue;
      const said = how();
      b.attrs.push({ name, kind: k.kind, redefines: !this.d.chance(0.03), how: said, value: this.value(k.kind, sight().filter((x) => x.path.join('.') !== name), this.d.upTo(2)) });
      k.given = true;
      k.fixed = said !== 'default =';
      const as = b.attrs.at(-1)!.redefines && this.d.chance(0.08) ? `${name}2` : undefined;
      if (as === undefined || own.attrs.has(as)) continue;
      b.attrs.at(-1)!.as = as;
      own.attrs.delete(name);
      own.attrs.set(as, { ...k, path: [as] });
    }
    for (const [name, p] of own.parts) {
      if (opts.depth === 0 || !this.d.chance(0.45)) continue;
      const closer = this.d.chance(0.3) ? [...types].filter(([t]) => this.isCloser(t, p)) : [];
      const [narrowed, has] = closer.length > 0 ? this.d.of(closer) : [];
      if (has !== undefined) for (const [n, k] of has.attrs) if (!p.attrs.has(n)) p.attrs.set(n, { ...k });
      b.parts.push({ name, ...(narrowed === undefined ? {} : { narrowed }), body: this.body(p, [own, ...outer], types, { ...opts, attrs: this.d.chance(0.2) ? 1 : 0, depth: opts.depth - 1 }) });
    }
    for (let i = 0; i < opts.attrs; i++) {
      const name = this.d.of(ATTRS);
      if (own.attrs.has(name)) continue;
      const kind = this.d.chance(0.08) ? 'Boolean' : this.d.of(NUMERIC);
      const a: Attr = { name, kind, redefines: false };
      if (this.d.chance(0.75)) {
        a.how = how();
        a.value = this.value(kind, sight(), this.d.upTo(3));
      }
      b.attrs.push(a);
      own.attrs.set(name, { path: [name], kind, given: a.value !== undefined, fixed: a.value !== undefined && a.how !== 'default =' });
    }
    for (const name of PARTS) {
      if (types.size === 0 || opts.depth === 0 || own.parts.has(name) || !this.d.chance(name === 'e' ? 0.6 : 0.2)) continue;
      const type = this.d.of([...types.keys()]);
      const inside = copyOf(types.get(type)!);
      own.parts.set(name, inside);
      b.parts.push({ name, type, body: this.d.chance(0.5) ? this.body(inside, [own, ...outer], types, { ...opts, attrs: this.d.chance(0.2) ? 1 : 0, depth: opts.depth - 1 }) : emptyBody() });
    }
    this.connections(b, own, sight);
    return b;
  }

  private isCloser(type: string, p: Members): boolean {
    return (this.generals.get(type) ?? []).includes(p.type ?? '');
  }

  private connections(b: Body, own: Members, sight: () => Known[]): void {
    const inner = visible([own]);
    const nested = inner.filter((k) => k.path.length > 1);
    if (nested.length > 0 && this.d.chance(0.3 * this.thick)) {
      const k = this.d.of(nested.filter((x) => !x.fixed).concat(nested.slice(0, 1)));
      b.paths.push({ path: k.path, value: this.d.chance(0.75) ? this.literal(k.kind) : this.value(k.kind, sight(), 1) });
    }
    for (let i = 0; i < 2; i++) {
      if (inner.length < 2 || !this.d.chance(0.25 * this.thick)) continue;
      const open = inner.filter((k) => !k.fixed);
      const from = this.d.of(open.length > 0 && this.d.chance(0.85) ? open : inner);
      const to = inner.filter((k) => k.kind === from.kind && k.path.join('.') !== from.path.join('.'));
      if (to.length > 0) b.binds.push({ a: from.path, b: this.d.of(to).path });
    }
    const open = inner.filter((k) => (!k.given || this.d.chance(0.12)) && k.kind !== 'Boolean');
    if (open.length > 0 && this.d.chance(0.35 * this.thick)) {
      const k = this.d.of(open);
      b.equations.push({ of: k.path, value: this.value(k.kind, sight().filter((x) => x.path.join('.') !== k.path.join('.')), 1), flipped: this.d.chance(0.25) });
    }
  }

  case(mode: Mode): Case {
    const types = new Map<string, Members>();
    const defs: Def[] = [];
    const starts = mode === 'run' ? 0.45 : 0.04;
    const common = members();
    const shared = this.d.chance(0.25) ? this.body(common, [], types, { attrs: 1 + this.d.upTo(2), starts: 0, depth: 0 }) : emptyBody();
    for (let i = this.d.upTo(4); i > 0; i--) {
      const general = defs.length > 0 && this.d.chance(0.5) ? this.d.of(defs) : undefined;
      const own = general === undefined ? members() : copyOf(types.get(general.name)!);
      const name = `D${defs.length}`;
      const body = this.body(own, [common], types, { attrs: 1 + this.d.upTo(3), starts, depth: 1 });
      defs.push({ name, ...(general === undefined ? {} : { general: general.name }), body });
      own.type = name;
      types.set(name, own);
      this.generals.set(name, general === undefined ? [] : [general.name, ...this.generals.get(general.name)!]);
    }
    if (types.size > 0 && this.d.chance(0.25)) {
      const type = this.d.of([...types.keys()]);
      const inside = copyOf(types.get(type)!);
      common.parts.set('g', inside);
      shared.parts.push({ name: 'g', type, body: this.body(inside, [common], types, { attrs: 0, starts, depth: 0 }) });
      this.connections(shared, common, () => visible([common]));
    }
    const own = members();
    const holds = this.body(own, [common], types, { attrs: 1 + this.d.upTo(4), starts, depth: 2 });
    if (mode === 'number') {
      const kind = this.d.chance(0.05) ? 'Energy' : this.d.chance(0.05) ? 'Speed' : this.d.of(NUMERIC);
      const x: Attr = { name: 'x', kind, redefines: false };
      const like = visible([own, common]).filter((k) => k.kind === kind);
      if (like.length > 0 && this.d.chance(0.25)) holds.binds.push({ a: ['x'], b: this.d.of(like).path });
      if (like.length === 0 || holds.binds.at(-1)?.a[0] !== 'x' || this.d.chance(0.2)) Object.assign(x, { how: this.d.chance(0.2) ? 'default =' : '=', value: this.value(kind, visible([own, common])) });
      holds.attrs.push(x);
      return { shared, defs, holds };
    }
    const asked = (c: Case, sight: readonly Known[]): Case => ({ ...c, relation: (this.d.chance(0.7) ? this.close(c, sight) : undefined) ?? this.relation(sight) });
    if (mode === 'relation') return asked({ shared, defs, holds }, visible([own, common]));
    const within = members();
    const inside = this.d.chance(0.35) ? this.body(within, [own, common], new Map(), { attrs: 1 + this.d.upTo(2), starts, depth: 0 }) : emptyBody();
    const sight = visible([within, own, common]);
    const steps: Step[] = [];
    const settable = sight.filter((k) => !k.fixed || this.isStart(k, defs, holds, inside));
    for (let i = 1 + this.d.upTo(3); i > 0 && settable.length > 0; i--) {
      const k = this.d.of(settable);
      steps.push({ set: k.path, value: this.value(k.kind, sight, this.d.upTo(3)), ...(this.d.chance(0.12) ? { when: this.relation(sight, 0) } : {}) });
    }
    return asked({ shared, defs, holds, run: { inside, steps } }, sight);
  }

  /** Does some statement start a feature of that name? The reference says `?` of a step that sets one held to a value. */
  private isStart(k: Known, defs: readonly Def[], ...bodies: Body[]): boolean {
    const name = k.path[k.path.length - 1];
    const has = (b: Body): boolean => b.attrs.some((a) => a.name === name && a.how === ':=') || b.parts.some((p) => has(p.body));
    return [...defs.map((d) => d.body), ...bodies].some(has);
  }
}

/** A fraction as a decimal of a few places, where it is one. */
function decimal(v: Frac): string | undefined {
  const shifted = v.n * 10n ** 9n;
  if (shifted % v.d !== 0n) return undefined;
  const digits = (shifted / v.d).toString().replace('-', '').padStart(10, '0');
  return `${v.n < 0n ? '-' : ''}${digits.slice(0, -9)}.${digits.slice(-9)}`.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '.0');
}

export type Mode = 'relation' | 'number' | 'run';
export const modeOf = (seed: number): Mode => (['relation', 'number', 'run'] as const)[seed % 3]!;

/** The model of a seed: the first drawn from it whose names all stand for something and that the text answers for. */
export function drawCase(seed: number): Case {
  const d = new Draw(Math.imul(seed + 1, 0x9e3779b1));
  for (;;) {
    const c = new Models(d, d.chance(0.4) ? 2.2 : 1).case(modeOf(seed));
    const notes: Notes = {};
    const told = tryAnswer(c, notes);
    // A run stops at a step it has no value for, and says nothing of what comes after.
    if (notes.stuck === true && !d.chance(0.1)) continue;
    if (told !== undefined && namesOf(c.relation ?? c.holds.attrs.at(-1)?.value ?? { t: 'ref', path: ['x'] }).length > 0 && ((told !== '-' && told !== '?') || d.chance(0.3))) return c;
  }
}

/** The first `each` seeds from `from` on that tell each misreading from the text, none taken twice: few seeds, and none idle. */
export function tellingSeeds(from: number, each: number): number[] {
  const wanted = new Map(MISREADINGS.map((m) => [m, each]));
  const out: number[] = [];
  for (let seed = from; wanted.size > 0; seed++) {
    const tells = misreadAs(drawCase(seed)).find((m) => wanted.has(m));
    if (tells === undefined) continue;
    out.push(seed);
    const left = wanted.get(tells)! - 1;
    if (left === 0) wanted.delete(tells);
    else wanted.set(tells, left);
  }
  return out;
}

/** {@link answerOf}, or `undefined` for a tree that is no model. */
export function tryAnswer(c: Case, notes?: Notes): Answer | undefined {
  try {
    return answerOf(c, notes);
  } catch (e) {
    if (e instanceof NoSuchName) return undefined;
    throw e;
  }
}

/* ───────────────────────────── asking ───────────────────────────── */

export interface Asked { told: Answer; got: Record<string, unknown>; /** The surfaces that answer, and otherwise than the text. */ wrong: string[] }

/** What the surfaces answer, `surface` by `surface`; {@link Asked.wrong} is of a question the text does not settle, those that contradict one another. */
export async function ask(c: Case): Promise<Asked> {
  const told = answerOf(c);
  const { beside, holds, inside, steps, relation } = textOf(c);
  let got: Record<string, unknown>;
  if (c.relation === undefined) got = await valuesOfX({ beside, holds });
  else if (c.run === undefined) got = await askEverywhere({ name: '', beside, holds, relation, truth: '-' });
  else {
    const does = steps.length === 0 ? '' : `do action { first start; ${steps.map((s) => `then ${s}`).join(' ')} }`;
    const run = { name: '', beside, holds, inside, relation, truth: '-' as const };
    const machine = await askMachine({ ...run, does });
    const action = await askAction({ ...run, does: steps.map((s) => `${s} then`).join(' ') });
    got = { ...machine, ...action };
  }
  const right = (v: unknown): boolean =>
    v === undefined || v === '-' || (typeof told === 'number' ? typeof v === 'number' && Math.abs(v - told) <= 1e-9 * Math.max(Math.abs(told), 1e-9) : v === told);
  if (told === '?') return { told, got, wrong: apart(got) };
  return { told, got, wrong: Object.entries(got).filter(([, v]) => !right(v)).map(([s]) => s) };
}

/** Where the text settles nothing, two surfaces still may not give two answers: those that do, if any. */
function apart(got: Record<string, unknown>): string[] {
  const given = Object.entries(got).filter(([, v]) => v !== undefined && v !== '-');
  const first = given[0]?.[1];
  const alike = (v: unknown): boolean => v === first || (typeof v === 'number' && typeof first === 'number' && Math.abs(v - first) <= 1e-9 * Math.max(1, Math.abs(first)));
  return given.every(([, v]) => alike(v)) ? [] : given.map(([s]) => s);
}

/* ───────────────────────────── shrinking ───────────────────────────── */

const without = <T>(xs: readonly T[], i: number): T[] => xs.filter((_, j) => j !== i);
const put = <T>(xs: readonly T[], i: number, x: T): T[] => xs.map((y, j) => (j === i ? x : y));
/** Each way one item of a list is made smaller, or left out. */
const each = <T>(xs: readonly T[], smaller: (x: T) => T[]): T[][] => [...xs.map((_, i) => without(xs, i)), ...xs.flatMap((x, i) => smaller(x).map((y) => put(xs, i, y)))];

function smallerExpr(e: Expr): Expr[] {
  switch (e.t) {
    case 'bin': return [e.l, e.r, ...smallerExpr(e.l).map((l) => ({ ...e, l })), ...smallerExpr(e.r).map((r) => ({ ...e, r }))];
    case 'not': case 'minus': return [e.e, ...smallerExpr(e.e).map((x) => ({ ...e, e: x }))];
    case 'if': return [e.a, e.b, ...smallerExpr(e.c).map((c) => ({ ...e, c })), ...smallerExpr(e.a).map((a) => ({ ...e, a })), ...smallerExpr(e.b).map((b) => ({ ...e, b }))];
    case 'ref': return e.path.length > 1 ? [{ t: 'ref', path: e.path.slice(1) }] : [];
    default: return [];
  }
}

function smallerBody(b: Body): Body[] {
  const literal = (kind: Kind): Expr => (kind === 'Boolean' ? { t: 'bool', b: true } : UNITS[KINDS[kind].units[0] ?? ''] === undefined ? { t: 'num', text: kind === 'Integer' ? '7' : '7.0' } : { t: 'qty', text: '7', unit: KINDS[kind].units[0]! });
  const attr = (a: Attr): Attr[] =>
    a.value === undefined ? [] : [
      { name: a.name, kind: a.kind, redefines: a.redefines },
      ...(a.redefines ? [] : [{ ...a, redefines: true }]),
      ...(a.as === undefined ? [] : [{ ...a, as: undefined }]),
      ...(a.how === '=' ? [] : [{ ...a, how: '=' as const }]),
      ...(['num', 'qty', 'bool'].includes(a.value.t) ? [] : [{ ...a, value: literal(a.kind) }]),
      ...smallerExpr(a.value).map((value) => ({ ...a, value })),
    ];
  const valued = <T extends { value: Expr }>(x: T): T[] => smallerExpr(x.value).map((value) => ({ ...x, value }));
  return [
    ...(b.backwards === true ? [{ ...b, backwards: false }] : []),
    ...each(b.parts, (p: Part) => [...(p.narrowed === undefined ? [] : [{ ...p, narrowed: undefined }]), ...smallerBody(p.body).map((body) => ({ ...p, body }))]).map((parts) => ({ ...b, parts })),
    ...each(b.binds, () => []).map((binds) => ({ ...b, binds })),
    ...each(b.equations, valued).map((equations) => ({ ...b, equations })),
    ...each(b.paths, valued).map((paths) => ({ ...b, paths })),
    ...each(b.attrs, attr).map((attrs) => ({ ...b, attrs })),
  ];
}

function smaller(c: Case): Case[] {
  return [
    ...smallerBody(c.shared ?? emptyBody()).map((shared) => ({ ...c, shared })),
    ...each(c.defs, (d) => [...(d.general === undefined ? [] : [{ name: d.name, body: d.body }]), ...smallerBody(d.body).map((body) => ({ ...d, body }))]).map((defs) => ({ ...c, defs })),
    ...smallerBody(c.holds).map((holds) => ({ ...c, holds })),
    ...(c.run === undefined ? [] : [
      ...each(c.run.steps, (s) => [...(s.when === undefined ? [] : [{ ...s, when: undefined }]), ...smallerExpr(s.value).map((value) => ({ ...s, value }))]).map((steps) => ({ ...c, run: { ...c.run!, steps } })),
      ...smallerBody(c.run.inside).map((inside) => ({ ...c, run: { ...c.run!, inside } })),
    ]),
    ...(c.relation === undefined ? [] : smallerExpr(c.relation).map((relation) => ({ ...c, relation }))),
  ];
}

/** The smallest model reached from `c`, one step at a time, for which `fails` still holds. */
export async function shrink(c: Case, fails: (c: Case) => Promise<boolean>): Promise<Case> {
  for (;;) {
    let found: Case | undefined;
    for (const next of smaller(c)) {
      const told = tryAnswer(next);
      if (told === undefined || !(await fails(next).catch(() => false))) continue;
      found = next;
      break;
    }
    if (found === undefined) return c;
    c = found;
  }
}

/** A case as the lines a report shows. */
export function show(c: Case): string {
  const t = textOf(c);
  return [t.beside, `part h { ${t.holds} }`, ...(c.run === undefined ? [] : [`run { ${t.inside} ${t.steps.join(' ')} }`]), `asked: ${t.relation}`].filter((x) => x !== '').join('\n');
}
