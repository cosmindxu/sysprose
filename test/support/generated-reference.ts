/**
 * What the text of a small model says of one relation or number in it: a reference evaluator for ./generated-models.
 *
 * {@link textOf} prints a model kept as a tree and {@link answerOf} reads it. It shares no line with the product: exact
 * fractions, units as dimension, factor and offset, one instance per part. The meaning read here (KerML §7.4.11, §7.3.4.6):
 *  - `=` binds always, so two of them on one feature must agree; `:=` is what a feature starts with;
 *  - a `default` holds until a redefinition or a binding gives the feature another value; an equation beside a value or a
 *    default is checked against it, and gives a value only to a feature that has neither;
 *  - a value given by a path (`:>> e.w = 5.0`) is a further value of that feature: it replaces nothing, not even a default;
 *  - a name is looked up from where it is written, and stands for that feature as redefined in the part that is read;
 *  - a bare number beside a quantity is read where the quantity is in its coherent SI unit and the relation has no other unit;
 *    beside one in another unit it says nothing, unless it is zero and the scale has no origin of its own.
 * `-` is "no answer": no value, two values, units that do not agree. `?` is a question the text does not settle, or that
 * this evaluator does not: there the surfaces are held to one another only.
 */
import { UNITS, KINDS, add, cmp, div, mul, neg, num, rem, sub, type Dim, type Frac, type Kind, type Unit } from './generated-numbers';

/* ───────────────────────────── the tree ───────────────────────────── */

export type Expr =
  | { t: 'num'; text: string }
  | { t: 'qty'; text: string; unit: string }
  | { t: 'bool'; b: boolean }
  | { t: 'ref'; path: string[] }
  | { t: 'bin'; op: string; l: Expr; r: Expr }
  | { t: 'not' | 'minus'; e: Expr }
  | { t: 'if'; c: Expr; a: Expr; b: Expr };
export type How = '=' | 'default =' | ':=';
/** `as` is the new name a redefinition gives the feature. */
export interface Attr { name: string; kind: Kind; redefines: boolean; as?: string; how?: How; value?: Expr }
/** A part with a type is declared; without one it redefines the inherited part, with `narrowed` typed more closely. */
export interface Part { name: string; type?: string; narrowed?: string; body: Body }
export interface Body {
  attrs: Attr[];
  parts: Part[];
  paths: { path: string[]; value: Expr }[];
  binds: { a: string[]; b: string[] }[];
  equations: { of: string[]; value: Expr; flipped: boolean }[];
  /** Written with the values last, after what reads them. */
  backwards?: boolean;
}
export interface Def { name: string; general?: string; body: Body }
export interface Step { set: string[]; value: Expr; /** Set only where this holds. */ when?: Expr }
export interface Case {
  /** What the package itself has, which every body sees behind its own names. */
  shared?: Body;
  defs: Def[];
  holds: Body;
  /** What a behaviour declares itself, and the values it sets; none where the question is put to the model at rest. */
  run?: { inside: Body; steps: Step[] };
  /** The relation asked; where there is none, the number of the feature `x` that `holds` declares. */
  relation?: Expr;
}

export const emptyBody = (): Body => ({ attrs: [], parts: [], paths: [], binds: [], equations: [] });

/* ───────────────────────────── its text ───────────────────────────── */

const LEVEL: Record<string, number> = { or: 1, and: 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '**': 7 };

/** An expression with the parentheses its operators need and no others, so their precedence is asked too. */
export function exprText(e: Expr, within = 0): string {
  switch (e.t) {
    case 'num': return e.text.startsWith('-') && within > 0 ? `(${e.text})` : e.text;
    case 'qty': return `${e.text} [${e.unit}]`;
    case 'bool': return String(e.b);
    case 'ref': return e.path.join('.');
    case 'not': return `not ${exprText(e.e, 9)}`;
    case 'minus': return within > 5 ? `(-${exprText(e.e, 9)})` : `-${exprText(e.e, 9)}`;
    case 'if': {
      const text = `if ${exprText(e.c, 1)} ? ${exprText(e.a, 1)} else ${exprText(e.b, 1)}`;
      return within > 0 ? `(${text})` : text;
    }
    case 'bin': {
      const at = LEVEL[e.op]!;
      // A comparison beside a comparison is put in parentheses: `a < b == c` reads badly, whatever it means.
      const side = at === 3 || at === 4 ? 5 : at;
      // `2 ** 3 ** 2` is 2 ** 9 (so KerML writes its grammar): a power holds on to the one on its right, every other operator to its left.
      const [l, r] = side !== at ? [side, side] : e.op === '**' ? [at + 1, at] : [at, at + 1];
      const text = `${exprText(e.l, l)} ${e.op} ${exprText(e.r, r)}`;
      return at < within ? `(${text})` : text;
    }
  }
}

export function bodyText(b: Body): string {
  const value = (how: How | undefined, e: Expr | undefined): string => (e === undefined ? '' : ` ${how} ${exprText(e)}`);
  const lines = [
    ...b.attrs.map((a) => (a.redefines ? `attribute ${a.as === undefined ? '' : `${a.as} `}:>> ${a.name}${value(a.how, a.value)};` : `attribute ${a.name} : ${KINDS[a.kind].type}${value(a.how, a.value)};`)),
    ...b.parts.map((p) => `part ${p.type === undefined ? `:>> ${p.name}${p.narrowed === undefined ? '' : ` : ${p.narrowed}`}` : `${p.name} : ${p.type}`} { ${bodyText(p.body)} }`),
    ...b.paths.map((p) => `attribute :>> ${p.path.join('.')} = ${exprText(p.value)};`),
    ...b.binds.map((x) => `bind ${x.a.join('.')} = ${x.b.join('.')};`),
    ...b.equations.map((q) => `assert constraint { ${q.flipped ? `${exprText(q.value, 5)} == ${q.of.join('.')}` : `${q.of.join('.')} == ${exprText(q.value, 5)}`} }`),
  ];
  return (b.backwards === true ? lines.reverse() : lines).join(' ');
}

export interface CaseText { beside: string; holds: string; inside: string; steps: string[]; relation: string }

export function textOf(c: Case): CaseText {
  return {
    beside: [bodyText(c.shared ?? emptyBody()), ...c.defs.map((d) => `part def ${d.name}${d.general === undefined ? '' : ` :> ${d.general}`} { ${bodyText(d.body)} }`)].join(' ').trim(),
    holds: bodyText(c.holds),
    inside: c.run === undefined ? '' : bodyText(c.run.inside),
    steps: (c.run?.steps ?? []).map((s) => {
      const set = `assign ${s.set.join('.')} := ${exprText(s.value)};`;
      return s.when === undefined ? set : `if ${exprText(s.when)} { ${set} }`;
    }),
    relation: c.relation === undefined ? 'x' : exprText(c.relation),
  };
}

/* ───────────────────────── what the text says ───────────────────────── */

/** A value, or none: `open` where the text settles nothing this evaluator could hold a surface to. */
type Val = { t: 'num'; v: Frac; dim: Dim } | { t: 'bool'; b: boolean } | { t: 'none'; open?: boolean };
const NONE: Val = { t: 'none' };
const OPEN: Val = { t: 'none', open: true };
const PLAIN = KINDS.Real.dim;
/** Does something hold the feature equal to a value for good? Setting it then says two things of it. */
const isHeld = (s: Slot): boolean => s.group.some((x) => x.paths.length > 0 || x.equations.length > 0 || x.said.some((e) => e.how === '='));
const sameDim = (a: Dim, b: Dim): boolean => a.every((x, i) => x === b[i]);
const same = (a: Val, b: Val): boolean =>
  a.t === 'num' && b.t === 'num' ? sameDim(a.dim, b.dim) && cmp(a.v, b.v) === 0 : a.t === 'bool' && b.t === 'bool' && a.b === b.b;

/** A body as one layer of a part: its definition's from the most general, then the usages' that redefine it. */
interface Layer { body: Body; /** The layer of the part around it that this body is written in; none for a definition's. */ up?: number }
interface Said { how: How; value: Expr; at: Site }
interface Site { inst: Inst; layer: number }
interface Slot { name: string; kind: Kind; said: Said[]; paths: Said[]; equations: Said[]; group: Slot[]; /** Declared again under its name without `:>>`, which KerML does not allow. */ twice?: boolean }
interface Inst { parent?: Inst; /** The package's own features. */ shared?: Inst; layers: Layer[]; slots: Map<string, Slot>; parts: Map<string, Inst> }

/** The tree names something it does not have: no model, and no step of a shrink. */
export class NoSuchName extends Error {}

function instance(defs: ReadonlyMap<string, Def>, layers: Layer[], shared?: Inst, parent?: Inst): Inst {
  const self: Inst = { parent, shared, layers, slots: new Map(), parts: new Map() };
  const inner = new Map<string, Layer[]>();
  layers.forEach(({ body }, layer) => {
    for (const a of body.attrs) {
      const had = self.slots.get(a.name);
      if (had === undefined ? a.redefines : had.kind !== a.kind) throw new NoSuchName(a.name);
      if (had !== undefined && !a.redefines) had.twice = true;
      const slot = had ?? { name: a.name, kind: a.kind, said: [], paths: [], equations: [], group: [] };
      if (had === undefined) slot.group = [slot];
      self.slots.set(a.name, slot);
      if (a.as !== undefined) {
        if (self.slots.has(a.as)) throw new NoSuchName(a.as);
        self.slots.set(a.as, slot);
      }
      if (a.value !== undefined) slot.said.push({ how: a.how!, value: a.value, at: { inst: self, layer } });
    }
    for (const p of body.parts) {
      if (inner.has(p.name) === (p.type !== undefined)) throw new NoSuchName(p.name);
      const under = inner.get(p.name) ?? definitionLayers(defs, p.type!);
      if (p.narrowed !== undefined) narrow(under, definitionLayers(defs, p.narrowed));
      under.push({ body: p.body, up: layer });
      inner.set(p.name, under);
    }
  });
  for (const [name, under] of inner) self.parts.set(name, instance(defs, under, shared, self));
  return self;
}

/** Put the layers of a closer type behind those of the type a part has, before what its usages say. */
function narrow(under: Layer[], closer: Layer[]): void {
  const added = closer.filter((l) => !under.some((u) => u.body === l.body));
  const usages = under.filter((l) => l.up !== undefined);
  if (closer.length - added.length !== under.length - usages.length) throw new NoSuchName('no closer type');
  // What two that specialise neither one another both say of a feature, and a name the closer type puts before one a
  // usage read further out: no model here turns on either.
  const of = (ls: Layer[]): Set<string> => new Set(ls.flatMap(({ body }) => [...body.attrs.flatMap((a) => [a.name, a.as ?? a.name]), ...body.parts.map((p) => p.name)]));
  const used = new Set([...of(usages), ...usages.flatMap(({ body }) => headsIn(body))]);
  if ([...of(added)].some((n) => used.has(n))) throw new NoSuchName('said twice');
  under.splice(under.length - usages.length, 0, ...added);
}

const hasEquation = (b: Body): boolean => b.equations.length > 0 || b.parts.some((p) => hasEquation(p.body));

/** The first name of everything a body and the parts in it name. */
function headsIn(b: Body): string[] {
  return [
    ...b.attrs.flatMap((a) => (a.value === undefined ? [] : namesOf(a.value))), ...b.paths.flatMap((p) => [p.path, ...namesOf(p.value)]),
    ...b.binds.flatMap((x) => [x.a, x.b]), ...b.equations.flatMap((q) => [q.of, ...namesOf(q.value)]),
  ].map((p) => p[0]!).concat(b.parts.flatMap((p) => headsIn(p.body)));
}

function definitionLayers(defs: ReadonlyMap<string, Def>, name: string): Layer[] {
  const d = defs.get(name);
  if (d === undefined) throw new NoSuchName(name);
  return [...(d.general === undefined ? [] : definitionLayers(defs, d.general)), { body: d.body }];
}

/** The part a name written at `site` is looked up in: the innermost body around it that has or inherits the name. */
function homeOf(name: string, { inst, layer }: Site): Inst {
  if (inst.layers.slice(0, layer + 1).some(({ body }) => [...body.attrs, ...body.parts].some((m) => m.name === name || ('as' in m && m.as === name)))) return inst;
  const up = inst.layers[layer]!.up;
  if (up === undefined || inst.parent === undefined) {
    if (inst.shared === undefined || !(inst.shared.slots.has(name) || inst.shared.parts.has(name))) throw new NoSuchName(name);
    return inst.shared;
  }
  return homeOf(name, { inst: inst.parent, layer: up });
}

function slotAt(path: readonly string[], site: Site): Slot {
  let at = homeOf(path[0]!, site);
  for (const step of path.slice(0, -1)) {
    const next = at.parts.get(step);
    if (next === undefined) throw new NoSuchName(step);
    at = next;
  }
  const slot = at.slots.get(path[path.length - 1]!);
  if (slot === undefined) throw new NoSuchName(path.join('.'));
  return slot;
}

/** Bindings, equations and values by a path, each put on the features it names. */
function connect(inst: Inst): void {
  inst.layers.forEach(({ body }, layer) => {
    const at = { inst, layer };
    for (const { a, b } of body.binds) {
      const [x, y] = [slotAt(a, at), slotAt(b, at)];
      if (x.group === y.group) continue;
      const joined = [...x.group, ...y.group];
      for (const s of joined) s.group = joined;
    }
    for (const q of body.equations) slotAt(q.of, at).equations.push({ how: '=', value: q.value, at });
    for (const p of body.paths) {
      // Whether the first name of a redefined chain is looked up in the body it is written in or in what that body
      // specialises is read both ways (KerML §8.2.3.5), so no model here turns on it.
      for (let o = inst.parent; o !== undefined; o = o.parent) if (o.parts.has(p.path[0]!)) throw new NoSuchName(p.path[0]);
      slotAt(p.path, at).paths.push({ how: '=', value: p.value, at });
    }
  });
  for (const p of inst.parts.values()) connect(p);
}

const literalUnit = (e: Expr): string | undefined => (e.t === 'qty' ? e.unit : e.t === 'minus' ? literalUnit(e.e) : undefined);

/** The unit a feature's numbers are in: that of the literal it is given, else the coherent one. */
function unitOf(s: Slot): Unit | undefined {
  const { unit } = KINDS[s.kind];
  if (unit === undefined) return undefined;
  const given = [...s.said, ...s.paths].reverse().map((x) => literalUnit(x.value)).find((u) => u !== undefined);
  return UNITS[given ?? unit]!;
}

/** Is that unit one only a value now replaced was written in (`:>> q = 7.0` over `q default = 5 [km]`)? Then a bare number is in either. */
function isLeftUnit(s: Slot): boolean {
  const all = [...s.said, ...s.paths];
  return all.length > 1 && literalUnit(all.at(-1)!.value) === undefined && unitOf(s) !== UNITS[KINDS[s.kind].unit ?? ''];
}

const ONE = num('1');

/** The units beside a bare number; `undefined` where a product or a quotient makes one nothing names. */
type Units = () => Set<Unit> | undefined;

/** Ways to read a model wrongly, by which {@link answerOf} tells what a model can tell: one all of them read alike tests little. */
export const MISREADINGS = ['units as written', 'a default over a binding', 'an equation over a value', 'the value of the general', 'no bindings', 'no values by a path', 'a sum of numbers as written', 'a bound number as written'] as const;
export type Misreading = (typeof MISREADINGS)[number];

class Reading {
  /** The values set in a run, by the group of features a binding holds equal. */
  readonly set = new Map<Slot[], Val>();
  private known = new Map<Slot, Val | undefined>();
  /** Features the text gives no value, which a proof may still say something of for every value of theirs. */
  readonly without = new Set<Slot>();

  constructor(private readonly sample?: (s: Slot) => Val, private readonly as?: Misreading, /** Takes one of the values the text gives a feature that differ; none is taken without it. */ private readonly among?: (s: Slot, given: Val[]) => Val) {}

  /** Every feature that starts with a value takes it before the first step. */
  start(slots: readonly Slot[]): void {
    const begins = slots.filter((s) => s.said.at(-1)?.how === ':=').map((s) => [s.group, isHeld(s) ? OPEN : this.valueOf(s)] as const);
    for (const [group, v] of begins) this.set.set(group, v);
    this.known.clear();
  }

  /** Set `s`; false where the value set is none, and a run does not get past it. */
  assign(s: Slot, value: Expr, at: Site): boolean {
    const v = this.taken(this.eval(value, at, this.unitsFor(s, value, at)), s);
    this.set.set(s.group, isHeld(s) ? OPEN : v);
    this.known.clear();
    return v.t !== 'none';
  }

  private unitsFor(s: Slot, value: Expr, at: Site): Units {
    return () => {
      const own = unitOf(s);
      const units = this.unitsIn([value], at);
      return own === undefined ? units : units?.add(own);
    };
  }

  valueOf(s: Slot): Val {
    // Read back into itself: equations to be solved together, which this evaluator leaves to the ones that do.
    if (this.known.has(s)) return this.known.get(s) ?? OPEN;
    this.known.set(s, undefined);
    const v = this.find(s);
    this.known.set(s, v);
    return v;
  }

  private find(s: Slot): Val {
    if (s.group.some((x) => x.twice === true)) return OPEN;
    const now = this.set.get(s.group);
    if (now !== undefined) return now;
    const { as } = this;
    const binding = (x: Slot): Said[] => [...x.said.filter((e) => e.how !== 'default ='), ...(as === 'no values by a path' ? [] : x.paths)];
    const read = (x: Slot, all: Said[]): Val[] => all.map((e) => {
      const v = this.taken(this.eval(e.value, e.at, this.unitsFor(x, e.value, e.at)), x);
      const [from, to] = [unitOf(x), unitOf(s)];
      return x === s || this.as !== 'a bound number as written' || v.t !== 'num' || from === undefined || to === undefined ? v : { ...v, v: inUnit(asIn(v.v, from), to) };
    });
    const mistaken = as === 'an equation over a value' ? s.equations : as === 'a default over a binding' ? s.said.slice(-1) : as === 'the value of the general' ? s.said.slice(0, 1) : [];
    if (mistaken.length > 0) return read(s, mistaken)[0]!;
    const group = as === 'no bindings' ? [s] : s.group;
    const own = read(s, binding(s));
    const others = group.filter((x) => x !== s).flatMap((x) => read(x, binding(x)));
    if (own.some((v) => v.t === 'none')) return own.find((v) => v.t === 'none')!;
    if (own.length > 0) {
      // A value by a path does not replace a default: the two must agree.
      const all = [...own, ...others, ...(s.paths.length > 0 ? read(s, s.said.slice(-1)) : [])].filter((v) => v.t !== 'none');
      if (all.some((v) => !same(v, own[0]!))) return this.among?.(s, all) ?? NONE;
      return own[0]!;
    }
    // Of what the feature does not say itself, the first kind there is any of: a value another end of its bindings has,
    // a default (an equation beside one is checked against it), what an equation says it equals.
    for (const from of [others, group.flatMap((x) => read(x, x.said.slice(-1))), group.flatMap((x) => read(x, x.equations))]) {
      if (from.length === 0) continue;
      const v = from.find((g) => g.t !== 'none');
      if (v === undefined) return from.some((g) => g.t === 'none' && g.open === true) ? OPEN : NONE;
      if (from.some((g) => g.t !== 'none' && !same(g, v))) return this.among?.(s, from.filter((g) => g.t !== 'none')) ?? NONE;
      return from.every((g) => g.t !== 'none') ? v : OPEN;
    }
    this.without.add(s.group[0]!);
    return this.sample?.(s.group[0]!) ?? NONE;
  }

  /** A value as the feature `s` holds it: a bare number is in the feature's unit, a value of another kind is none. */
  private taken(v: Val, s: Slot): Val {
    if (v.t === 'none') return v;
    const { dim } = KINDS[s.kind];
    if (s.kind === 'Boolean' || v.t === 'bool') return s.kind === 'Boolean' && v.t === 'bool' ? v : NONE;
    if (s.kind === 'Integer' && v.v.d !== 1n) return OPEN;
    if (sameDim(v.dim, dim)) return v;
    const unit = unitOf(s);
    if (unit !== undefined && sameDim(v.dim, PLAIN) && isLeftUnit(s)) return OPEN;
    return unit !== undefined && sameDim(v.dim, PLAIN) ? { t: 'num', v: inUnit(v.v, unit), dim }
      : // A plain number given a quantity is ill typed. The solver keeps the number as written, by a contract of its own
        // (`unitLostAt`), and the others read none: the text gives neither right.
        sameDim(dim, PLAIN) ? OPEN : NONE;
  }

  /** `units` are those a bare number in the expression stands beside. */
  eval(e: Expr, at: Site, units?: Units): Val {
    switch (e.t) {
      case 'num': return { t: 'num', v: num(e.text), dim: PLAIN };
      case 'qty': {
        const u = UNITS[e.unit]!;
        return { t: 'num', v: this.as === 'units as written' ? num(e.text) : inUnit(num(e.text), u), dim: u.dim };
      }
      case 'bool': return { t: 'bool', b: e.b };
      case 'ref': return this.valueOf(slotAt(e.path, at));
      case 'not': {
        const v = this.eval(e.e, at);
        return v.t === 'bool' ? { t: 'bool', b: !v.b } : v.t === 'none' ? v : NONE;
      }
      case 'minus': {
        const v = this.eval(e.e, at, units);
        // The negative of a point on an offset scale is another matter than that of a difference.
        return v.t !== 'num' ? (v.t === 'none' ? v : NONE) : v.dim[3] !== 0 ? OPEN : { ...v, v: neg(v.v) };
      }
      case 'if': {
        const c = this.eval(e.c, at);
        const [a, b] = [this.eval(e.a, at, units), this.eval(e.b, at, units)];
        if (c.t === 'bool') return c.b ? a : b;
        // Both branches alike: the value is that one whatever the condition, if it is one at all.
        return c.t === 'none' && (c.open === true || same(a, b)) ? OPEN : NONE;
      }
      case 'bin': return this.binary(e.op, e.l, e.r, at, units);
    }
  }

  private binary(op: string, left: Expr, right: Expr, at: Site, around?: Units): Val {
    // A comparison is read by itself; a sum in it, or in a value, with all that stands beside it there.
    const beside = LEVEL[op]! < 5 || around === undefined ? (): Set<Unit> | undefined => this.unitsIn([left, right], at) : around;
    const [l, r] = [this.eval(left, at, beside), this.eval(right, at, beside)];
    if (op === 'and' || op === 'or') {
      const settles = op === 'or';
      if ([l, r].some((v) => v.t === 'bool' && v.b === settles)) return { t: 'bool', b: settles };
      if (l.t === 'bool' && r.t === 'bool') return { t: 'bool', b: !settles };
      return worst(l, r);
    }
    if (l.t === 'none' || r.t === 'none') return worst(l, r);
    const truth = (b: boolean): Val => ({ t: 'bool', b });
    if (l.t === 'bool' || r.t === 'bool') return l.t === r.t && (op === '==' || op === '!=') ? truth(same(l, r) === (op === '==')) : NONE;
    if (op === '*' || op === '/') {
      if (op === '/' && r.v.n === 0n) return NONE;
      return { t: 'num', v: op === '*' ? mul(l.v, r.v) : div(l.v, r.v), dim: l.dim.map((x, i) => (op === '*' ? x + r.dim[i]! : x - r.dim[i]!)) };
    }
    if (op === '**') return sameDim(r.dim, PLAIN) && r.v.d === 1n && r.v.n > 0n && r.v.n < 5n ? { t: 'num', v: { n: l.v.n ** r.v.n, d: l.v.d ** r.v.n }, dim: l.dim.map((x) => x * Number(r.v.n)) } : OPEN;
    let [a, b, dim] = [l.v, r.v, l.dim];
    if (!sameDim(l.dim, r.dim)) {
      const quantity = sameDim(l.dim, PLAIN) ? r : sameDim(r.dim, PLAIN) ? l : undefined;
      if (quantity === undefined) return NONE;
      const units = beside();
      if (units === undefined) return OPEN;
      const [unit] = units;
      if (units.size !== 1 || !sameDim(unit!.dim, quantity.dim)) return NONE;
      const bare = quantity === r ? a : b;
      const isShifted = unit!.offset.n !== 0n;
      if (isShifted || (cmp(unit!.factor, ONE) !== 0 && bare.n !== 0n)) return NONE;
      dim = quantity.dim;
      if (quantity === r) a = inUnit(a, unit!);
      else b = inUnit(b, unit!);
    }
    if ((op === '+' || op === '-') && this.as === 'a sum of numbers as written') [a, b] = [this.written(left, a, at), this.written(right, b, at)];
    if (op === '+' || op === '-') return { t: 'num', v: op === '+' ? add(a, b) : sub(a, b), dim };
    if (op === '%') return b.n === 0n ? NONE : a.n < 0n || b.n < 0n ? OPEN : { t: 'num', v: rem(a, b), dim };
    const d = cmp(a, b);
    return truth(op === '==' ? d === 0 : op === '!=' ? d !== 0 : op === '<' ? d < 0 : op === '<=' ? d <= 0 : op === '>' ? d > 0 : d >= 0);
  }

  /** The number a literal or a feature is written as. */
  private written(e: Expr, v: Frac, at: Site): Frac {
    const u = e.t === 'qty' ? UNITS[e.unit] : e.t === 'ref' ? unitOf(slotAt(e.path, at)) : undefined;
    return u === undefined ? v : asIn(v, u);
  }

  /** The units the quantities of an expression are in. */
  private unitsIn(es: Expr[], at: Site): Set<Unit> | undefined {
    const out = new Set<Unit>();
    let made = false;
    const walk = (e: Expr): void => {
      if (e.t === 'qty') out.add(UNITS[e.unit]!);
      else if (e.t === 'ref') {
        const u = unitOf(slotAt(e.path, at));
        if (u !== undefined) out.add(u);
      } else if (e.t === 'bin') {
        const of = [e.l, e.r].map((x) => this.eval(x, at));
        if ((e.op === '*' || e.op === '/' || e.op === '**') && of.some((v) => v.t === 'num' && !sameDim(v.dim, PLAIN))) made = true;
        [e.l, e.r].forEach(walk);
      } else if (e.t === 'if') [e.c, e.a, e.b].forEach(walk);
      else if (e.t === 'not' || e.t === 'minus') walk(e.e);
    };
    es.forEach(walk);
    return made ? undefined : out;
  }
}

const inUnit = (v: Frac, u: Unit): Frac => add(mul(v, u.factor), u.offset);
const asIn = (v: Frac, u: Unit): Frac => div(sub(v, u.offset), u.factor);
const worst = (...vs: Val[]): Val => (vs.some((v) => v.t === 'none' && v.open !== true) ? NONE : OPEN);

export type Answer = 'T' | 'F' | '-' | '?' | number;
/** Beside the answer: the number the relation is, where it is one, and whether a step sets a feature to nothing. */
export interface Notes { number?: Frac; stuck?: boolean }

/** What the text says: the truth of the relation, or the number of `x` in the unit it declares. */
export function answerOf(c: Case, notes: Notes = {}, as?: Misreading): Answer {
  const defs = new Map(c.defs.map((d) => [d.name, d]));
  const shared = instance(defs, [{ body: c.shared ?? emptyBody() }]);
  checkNames(shared);
  // Every definition is read once by itself: what no part of the question uses must still be a model.
  for (const d of c.defs) checkNames(instance(defs, definitionLayers(defs, d.name), shared));
  const inner: Part[] = c.run === undefined ? [] : [{ name: RUN, type: RUN, body: c.run.inside }];
  if (c.run !== undefined) defs.set(RUN, { name: RUN, body: emptyBody() });
  const holder = instance(defs, [{ body: { ...c.holds, parts: [...c.holds.parts, ...inner] } }], shared);
  checkNames(holder);
  const site: Site = c.run === undefined ? { inst: holder, layer: 0 } : { inst: holder.parts.get(RUN)!, layer: 1 };
  const relation: Expr = c.relation ?? { t: 'ref', path: ['x'] };
  namesOf(relation).forEach((p) => slotAt(p, site));
  const read = (sample?: (s: Slot) => Val): { v: Val; reading: Reading } => {
    const reading = new Reading(sample, as);
    if (c.run !== undefined) reading.start([...slotsOf(shared), ...slotsOf(holder)]);
    for (const s of c.run?.steps ?? []) {
      const when: Val = s.when === undefined ? { t: 'bool', b: true } : reading.eval(s.when, site);
      if (when.t !== 'bool') return { v: when.t === 'none' ? when : NONE, reading };
      if (when.b && !reading.assign(slotAt(s.set, site), s.value, site)) notes.stuck = true;
    }
    return { v: reading.eval(relation, site), reading };
  };
  for (const s of c.run?.steps ?? []) [...namesOf(s.value), ...(s.when === undefined ? [] : namesOf(s.when)), s.set].forEach((p) => slotAt(p, site));
  const { v, reading } = read();
  if (v.t === 'bool') return v.b ? 'T' : 'F';
  if (v.t === 'num') {
    notes.number = v.v;
    if (c.relation !== undefined) return '-';
    const u = unitOf(slotAt(['x'], site));
    return toNumber(u === undefined || as === 'units as written' ? v.v : asIn(v.v, u));
  }
  if (v.open === true) return '?';
  // An equation may be solved for a feature without a value that it reads some way off, which this evaluator does not do.
  // One of a definition counts too, though no part here be of it: whether it holds then is read both ways.
  if (reading.without.size > 0 && [c.shared ?? emptyBody(), c.holds, ...(c.run === undefined ? [] : [c.run.inside]), ...c.defs.map((d) => d.body)].some(hasEquation)) return '?';
  // Of features without a value a proof may still say what holds for every one: only a relation that can go either way is `-`.
  if (c.relation !== undefined && reading.without.size > 0) {
    const seen = new Set<string>();
    const order = new Map<Slot, number>();
    for (const i of SAMPLES.keys()) {
      const got = read((s) => {
        if (!order.has(s)) order.set(s, order.size);
        const n = SAMPLES[(i * (order.get(s)! + 1) + order.get(s)!) % SAMPLES.length]!;
        return s.kind === 'Boolean' ? { t: 'bool', b: i % 2 === 0 } : { t: 'num', v: num(s.kind === 'Integer' ? n.replace(/\..*/, '') : n), dim: KINDS[s.kind].dim };
      }).v;
      seen.add(got.t === 'bool' ? String(got.b) : got.t);
    }
    if (!(seen.has('true') && seen.has('false'))) return seen.size === 1 && seen.has('none') ? '-' : '?';
  }
  return '-';
}

/**
 * What the relation is with each of the values the text gives a feature that differ: two written with `=`, or two defaults, that a
 * binding joins. Such a feature has no value, and {@link answerOf} says `-`; a relation that is the same with every one of them
 * is so whichever of the statements is mended, and an answer that says so is right.
 */
export function answersAmong(c: Case): Set<'T' | 'F' | '-'> {
  const defs = new Map(c.defs.map((d) => [d.name, d]));
  const shared = instance(defs, [{ body: c.shared ?? emptyBody() }]);
  checkNames(shared);
  const holder = instance(defs, [{ body: c.holds }], shared);
  checkNames(holder);
  const out = new Set<'T' | 'F' | '-'>();
  const ask = (taken: ReadonlyMap<Slot[], number>): void => {
    let next: [Slot[], number] | undefined;
    const reading = new Reading(undefined, undefined, (s, given) => {
      const i = taken.get(s.group);
      if (i === undefined) next ??= [s.group, given.length];
      return given[i ?? 0]!;
    });
    const v = reading.eval(c.relation!, { inst: holder, layer: 0 });
    if (next === undefined) out.add(v.t === 'bool' ? (v.b ? 'T' : 'F') : '-');
    else for (let i = 0; i < next[1]; i++) ask(new Map([...taken, [next[0], i]]));
  };
  ask(new Map());
  return out;
}

const RUN = "'the run'";
const SAMPLES = ['0.0', '5.0', '-7.5', '1000000.0', '0.001', '-100000.0', '12.0', '1.0', '300.0', '3.0'];

function slotsOf(inst: Inst): Slot[] {
  return [...new Set(inst.slots.values()), ...[...inst.parts.values()].flatMap(slotsOf)];
}

/** The number a relation of `c` reads the feature at `path` as, in coherent SI; `undefined` where it has none. */
export function numberAt(c: Case, path: string[]): Frac | undefined {
  const notes: Notes = {};
  answerOf({ ...c, relation: { t: 'ref', path } }, notes);
  return notes.number;
}

/** The misreadings that give the question another answer than the text does. */
export function misreadAs(c: Case): Misreading[] {
  const right = answerOf(c);
  if (right === '?' || right === '-') return [];
  return MISREADINGS.filter((as) => ![right, '?', '-'].includes(answerOf(c, {}, as)));
}

export function namesOf(e: Expr): string[][] {
  switch (e.t) {
    case 'ref': return [e.path];
    case 'bin': return [...namesOf(e.l), ...namesOf(e.r)];
    case 'not': case 'minus': return namesOf(e.e);
    case 'if': return [...namesOf(e.c), ...namesOf(e.a), ...namesOf(e.b)];
    default: return [];
  }
}

/** Put the connections of `inst` on its features, and look every name in it up; {@link NoSuchName} where one is not there. */
function checkNames(inst: Inst): void {
  connect(inst);
  for (const s of slotsOf(inst)) for (const e of [...s.said, ...s.paths, ...s.equations]) namesOf(e.value).forEach((p) => slotAt(p, e.at));
}

/** The number nearest a fraction, read from its first digits: dividing two long numbers would round three times. */
function toNumber(v: Frac): number {
  return Number(`${(v.n * 10n ** 30n) / v.d}e-30`);
}
