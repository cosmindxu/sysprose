/**
 * What the text of a small requirement model says: a tree, its printer, and a reader of it over exact fractions.
 *
 * Reads: definitions, parts, attributes with `=`, `default =` or no value, redefinitions, requirements with a subject,
 * assumptions and clauses, `satisfy`, nested packages; Real, Integer, Boolean, mass and temperature.
 * Written from these clauses alone:
 *  - KerML 8.2.3.5: a name is that of the nearest enclosing namespace with a member of the name, own or inherited;
 *  - SysML 7.6: a redefinition stands in the place of what it redefines, in every type that inherits it;
 *  - KerML 7.4.11, SysML 7.13.4: `=` binds for good, so another value beside it is a contradiction; `default =` gives way to a redefinition;
 *  - SysML 7.21.2, 7.21.4: the subject of a requirement is redefined by that of what specialises it, whatever its name, and `satisfy ... by p`
 *    binds it to `p`; without `by` it is the part the `satisfy` stands in;
 *  - the KerML library `IntegerFunctions`: Integer / Integer is a Rational, so `7 / 2` is 3.5.
 * What it does not settle it calls {@link Unknown}: no value, a division by zero, arithmetic on a temperature, a remainder
 * with a sign.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/`: two readers that share a line share its faults
 * (`test/unit/independent-imports.test.ts` checks it).
 */

/* ───────── exact rationals ───────── */
export interface Frac { n: bigint; d: bigint }
const gcd = (a: bigint, b: bigint): bigint => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
export const frac = (n: bigint, d = 1n): Frac => { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d) || 1n; return { n: n / g, d: d / g }; };
export function parseNum(text: string): Frac {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(text);
  if (!m) throw new Error('bad number ' + text);
  const digits = m[2]! + (m[3] ?? '');
  let n = BigInt(digits); let d = 10n ** BigInt((m[3] ?? '').length);
  const e = Number(m[4] ?? 0);
  if (e > 0) n *= 10n ** BigInt(e); else if (e < 0) d *= 10n ** BigInt(-e);
  return frac(m[1] ? -n : n, d);
}
export const add = (a: Frac, b: Frac): Frac => frac(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Frac, b: Frac): Frac => frac(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Frac, b: Frac): Frac => frac(a.n * b.n, a.d * b.d);
export const div = (a: Frac, b: Frac): Frac => frac(a.n * b.d, a.d * b.n);
export const cmp = (a: Frac, b: Frac): number => { const x = a.n * b.d - b.n * a.d; return x < 0n ? -1 : x > 0n ? 1 : 0; };
export const toNumber = (a: Frac): number => Number(a.n) / Number(a.d);

/* ───────── AST ───────── */
export type Ty = 'Real' | 'Integer' | 'Boolean' | 'Mass' | 'Temp';
export type Expr =
  | { t: 'num'; text: string; int?: boolean }
  | { t: 'qty'; text: string; unit: string }
  | { t: 'bool'; b: boolean }
  | { t: 'ref'; path: string[] }
  | { t: 'bin'; op: string; l: Expr; r: Expr }
  | { t: 'un'; op: '-' | 'not'; e: Expr };
export interface Attr { k: 'attr'; name: string; ty: Ty; mode: '=' | 'default =' | ''; value?: Expr; redef: boolean }
export interface Part { k: 'part'; name: string; type?: string; /** `:>` another part. */ subsets?: string; redef: boolean; mult?: string; members: Member[] }
export interface Def { k: 'def'; name: string; general?: string; members: Member[] }
export interface Subject { k: 'subject'; name: string; type?: string; /** `subject :>> s = h;` */ bound?: string[] }
export interface Req { k: 'req'; isDef: boolean; name: string; typed?: string; specializes?: string; members: Member[] }
export interface Clause { k: 'clause'; role: 'assume' | 'require'; e: Expr }
export interface Assert { k: 'assert'; e: Expr }
/** With no `by`, the part it stands in satisfies it. */
export interface Satisfy { k: 'satisfy'; req: string; by: string[] }
export interface Pkg { k: 'pkg'; name: string; members: Member[] }
export type Member = Attr | Part | Def | Subject | Req | Clause | Assert | Satisfy | Pkg;

const TYPE: Record<Ty, string> = { Real: 'Real', Integer: 'Integer', Boolean: 'Boolean', Mass: 'MassValue', Temp: 'TemperatureValue' };
const PREC: Record<string, number> = { implies: 1, or: 2, xor: 3, and: 4, '==': 5, '!=': 5, '<': 6, '>': 6, '<=': 6, '>=': 6, '+': 7, '-': 7, '*': 8, '/': 8, '%': 8 };
export function exprText(e: Expr, outer = 0): string {
  switch (e.t) {
    case 'num': return e.text;
    case 'qty': return `${e.text} [${e.unit}]`;
    case 'bool': return String(e.b);
    case 'ref': return e.path.join('.');
    case 'un': return e.op === '-' ? `(-${exprText(e.e, 9)})` : `(not ${exprText(e.e, 9)})`;
    case 'bin': {
      const p = PREC[e.op]!;
      // always parenthesise the right operand and anything of the same level, so the text has one reading
      const s = `${exprText(e.l, p + 1)} ${e.op} ${exprText(e.r, p + 1)}`;
      return outer > 0 ? `(${s})` : s;
    }
  }
}
export function text(m: Member): string {
  switch (m.k) {
    case 'attr': {
      const v = m.value === undefined ? '' : ` ${m.mode} ${exprText(m.value)}`;
      return m.redef ? `attribute :>> ${m.name}${v};` : `attribute ${m.name} : ${TYPE[m.ty]}${v};`;
    }
    case 'part': return `part ${m.redef ? ':>> ' : ''}${m.name}${m.type ? ` : ${m.type}` : ''}${m.subsets ? ` :> ${m.subsets}` : ''}${m.mult ? `[${m.mult}]` : ''} { ${m.members.map(text).join(' ')} }`;
    case 'def': return `part def ${m.name}${m.general ? ` :> ${m.general}` : ''} { ${m.members.map(text).join(' ')} }`;
    case 'subject': return m.bound ? `subject :>> ${m.name} = ${m.bound.join('.')};` : `subject ${m.name}${m.type ? ` : ${m.type}` : ''};`;
    case 'req': {
      const head = m.isDef ? `requirement def ${m.name}${m.specializes ? ` :> ${m.specializes}` : ''}` : `requirement ${m.name}${m.typed ? ` : ${m.typed}` : ''}${m.specializes ? ` :> ${m.specializes}` : ''}`;
      return `${head} { ${m.members.map(text).join(' ')} }`;
    }
    case 'clause': return `${m.role} constraint { ${exprText(m.e)} }`;
    case 'assert': return `assert constraint { ${exprText(m.e)} }`;
    case 'satisfy': return m.by.length === 0 ? `satisfy ${m.req};` : `satisfy ${m.req} by ${m.by.join('.')};`;
    case 'pkg': return `package ${m.name} { ${m.members.map(text).join(' ')} }`;
  }
}

/* ───────── the reference ───────── */
export class NoSuchName extends Error {}
export interface Node { ast: Member; name: string; owner?: Node; children: Node[] }
export interface Inst { node: Node; parent?: Inst; /** What the subject of a requirement is bound to. */ bound?: Inst; static?: boolean }
export type Val = { k: 'num'; v: Frac; dim: '1' | 'M' | 'T'; int: boolean } | { k: 'bool'; b: boolean };
/** A value that cannot be told: a feature with none, a division by zero, a redefinition against a bound value. */
export class Unknown extends Error {
  constructor(message: string, /** Because a feature it reads has none. */ readonly noValue = false) { super(message); }
}
export class Contradiction extends Error {}
/** Why a ratio over nought has no value: no function of the library gives it one. */
export const OVER_NOUGHT = 'division by zero';

const UNIT: Record<string, { f: Frac; o: Frac; dim: 'M' | 'T' }> = {
  kg: { f: frac(1n), o: frac(0n), dim: 'M' }, g: { f: frac(1n, 1000n), o: frac(0n), dim: 'M' }, t: { f: frac(1000n), o: frac(0n), dim: 'M' },
  K: { f: frac(1n), o: frac(0n), dim: 'T' }, "'°C'": { f: frac(1n), o: frac(27315n, 100n), dim: 'T' }, "'°F'": { f: frac(5n, 9n), o: frac(45967n * 5n, 900n), dim: 'T' },
};

export function build(m: Member, owner?: Node): Node {
  const node: Node = { ast: m, name: 'name' in m ? m.name : '', owner, children: [] };
  if ('members' in m) node.children = m.members.map((c) => build(c, node));
  return node;
}
export const qname = (n: Node): string => (n.owner ? `${qname(n.owner)}::${n.name}` : n.name);

export class Ref {
  constructor(readonly root: Node) {}
  /** Values tried for features that have none, by name. */
  assign?: Map<string, Val>;
  /**
   * Features whose own value is set aside, as the declaration that states it. Not by name: a part that redefines the
   * feature with a value of its own (`part h : H { attribute :>> y = 5.0; }`) states that value itself, and it stands
   * when the one of `H::y` is released (SysML 7.6, 7.13.4). Read by name, the reference called eight right proofs false.
   */
  freed: ReadonlySet<Node> = new Set();
  private memo = new Map<Node, Map<string, Node>>();
  private busy = new Set<Node>();

  /** What a node takes its members from: its types, what it specialises, the feature it redefines. */
  generals(n: Node): Node[] {
    const a = n.ast; const out: Node[] = [];
    const look = (name: string | undefined): void => { if (name !== undefined) out.push(this.lexical(name, n.owner!)); };
    if (a.k === 'def') look(a.general);
    else if (a.k === 'part') { look(a.type); look(a.subsets); if (a.redef) out.push(this.inherited(n.owner!, a.name)); }
    else if (a.k === 'req') { look(a.typed); look(a.specializes); }
    else if (a.k === 'subject') { if (a.type !== undefined) look(a.type); const r = this.redefinedSubject(n); if (r) out.push(r); }
    return out;
  }
  /** The member `name` a namespace inherits, not its own. */
  inherited(ns: Node, name: string): Node {
    for (const g of this.generals(ns)) { const hit = this.members(g).get(name); if (hit) return hit; }
    throw new NoSuchName(`${name} redefines nothing in ${qname(ns)}`);
  }
  redefinedSubject(subject: Node): Node | undefined {
    for (const g of this.generals(subject.owner!)) { const s = this.subjectOf(g); if (s) return s; }
    return undefined;
  }
  subjectOf(req: Node): Node | undefined {
    const own = req.children.find((c) => c.ast.k === 'subject');
    if (own) return own;
    for (const g of this.generals(req)) { const s = this.subjectOf(g); if (s) return s; }
    return undefined;
  }
  members(n: Node): Map<string, Node> {
    const had = this.memo.get(n); if (had) return had;
    if (this.busy.has(n)) return new Map();
    this.busy.add(n);
    const out = new Map<string, Node>();
    // of two inherited members of a name, the one that redefines the other
    for (const g of this.generals(n)) for (const [k, v] of this.members(g)) { const had = out.get(k); if (!had || (v.owner && had.owner && this.isA(v.owner, had.owner))) out.set(k, v); }
    const ownSubject = n.children.find((c) => c.ast.k === 'subject');
    if (ownSubject) for (const [k, v] of [...out]) if (v.ast.k === 'subject') out.delete(k); // a subject redefines the inherited one, whatever its name
    for (const c of n.children) if (c.name !== '') out.set(c.name, c);
    this.busy.delete(n); this.memo.set(n, out);
    return out;
  }
  /** KerML §8.2.3.5: the nearest enclosing namespace with a member of the name, own or inherited. */
  lexicalAt(name: string, from: Node): { node: Node; at: Node } {
    for (let ns: Node | undefined = from; ns; ns = ns.owner) { const hit = this.members(ns).get(name); if (hit) return { node: hit, at: ns }; }
    throw new NoSuchName(name);
  }
  lexical(name: string, from: Node): Node { return this.lexicalAt(name, from).node; }

  /** The feature of an instance that is `f` or redefines it. */
  member(inst: Inst, f: Node): Inst {
    let eff: Node | undefined;
    if (f.ast.k === 'subject') eff = this.subjectOf(inst.node);
    else eff = this.members(inst.node).get(f.name);
    if (!eff) throw new NoSuchName(`${f.name} in ${qname(inst.node)}`);
    if (eff.ast.k === 'subject') {
      if (inst.bound) return inst.bound;
      if (eff.ast.bound) return this.path(eff.ast.bound, eff.owner!.owner!, undefined);
    }
    return { node: eff, parent: inst };
  }
  /** A path written in the namespace `lex`, whose instance is `inst`. */
  path(path: readonly string[], lex: Node, inst: Inst | undefined): Inst {
    let at: Inst | undefined;
    let j = inst;
    for (let ns: Node | undefined = lex; ns; ns = ns.owner) {
      const hit = this.members(ns).get(path[0]!);
      if (hit) { at = j && ns.ast.k !== 'pkg' ? this.member(j, hit) : { node: hit, static: true }; break; }
      j = ns.owner && ns.owner.ast.k !== 'pkg' ? j?.parent : undefined;
    }
    if (!at) throw new NoSuchName(path[0]!);
    for (const name of path.slice(1)) {
      const next = this.members(at.node).get(name);
      if (!next) throw new NoSuchName(`${name} in ${qname(at.node)}`);
      at = this.member(at, next);
    }
    return at;
  }
  /** The instance a statically reached usage has around it: its owner, read as it is written. */
  private around(inst: Inst): Inst | undefined {
    if (inst.parent) return inst.parent;
    const o = inst.node.owner;
    return o && o.ast.k !== 'pkg' ? { node: o, static: true } : undefined;
  }
  value(inst: Inst, depth = 0): Val {
    if (depth > 40) throw new Unknown('cycle');
    const a = inst.node.ast;
    if (a.k !== 'attr') throw new Unknown(`${qname(inst.node)} is no attribute`);
    if (this.freed.has(inst.node)) { const v = this.assign?.get(a.name); if (v) return v; throw new Unknown(`${a.name} is released`, true); }
    // a bound value of the redefined feature stands beside the redefining one
    if (a.redef) {
      const base = this.inherited(inst.node.owner!, a.name);
      const b = base.ast as Attr;
      if (b.mode === '=' && b.value !== undefined && a.value !== undefined && !this.freed.has(base)) {
        let same = false;
        try { const x = this.eval(b.value, base.owner!, this.around(inst), depth + 1); const y = this.eval(a.value, inst.node.owner!, this.around(inst), depth + 1); same = x.k === y.k && (x.k === 'bool' ? x.b === (y as typeof x).b : cmp(x.v, (y as typeof x).v) === 0); } catch { same = false; }
        if (!same) throw new Contradiction(`${qname(inst.node)} against the bound value of ${qname(base)}`);
      }
      if (a.value === undefined) return this.value({ node: base, parent: inst.parent }, depth + 1);
    }
    if (a.value === undefined) { const v = this.assign?.get(a.name); if (v) return v; throw new Unknown(`${qname(inst.node)} has no value`, true); }
    return this.eval(a.value, inst.node.owner!, this.around(inst), depth + 1);
  }
  eval(e: Expr, lex: Node, inst: Inst | undefined, depth = 0): Val {
    const num = (v: Val): Extract<Val, { k: 'num' }> => { if (v.k !== 'num') throw new Unknown('not a number'); return v; };
    const bool = (v: Val): boolean => { if (v.k !== 'bool') throw new Unknown('not a Boolean'); return v.b; };
    switch (e.t) {
      case 'num': return { k: 'num', v: parseNum(e.text), dim: '1', int: !/[.eE]/.test(e.text) };
      case 'qty': { const u = UNIT[e.unit]!; return { k: 'num', v: add(mul(parseNum(e.text), u.f), u.o), dim: u.dim, int: false }; }
      case 'bool': return { k: 'bool', b: e.b };
      case 'ref': return this.value(this.path(e.path, lex, inst), depth + 1);
      case 'un': {
        const v = this.eval(e.e, lex, inst, depth);
        if (e.op === 'not') return { k: 'bool', b: !bool(v) };
        const x = num(v); if (x.dim === 'T') throw new Unknown('minus of a temperature');
        return { ...x, v: sub(frac(0n), x.v) };
      }
      case 'bin': {
        const op = e.op;
        if (op === 'and' || op === 'or' || op === 'implies' || op === 'xor') {
          // Kleene: an operand with no value leaves the whole open unless the other decides it
          let noValue = false;
          let against: Contradiction | undefined;
          const side = (x: Expr): boolean | undefined => {
            try { return bool(this.eval(x, lex, inst, depth)); } catch (err) {
              if (err instanceof Unknown) { noValue ||= err.noValue; return undefined; }
              // Two values for a feature of one side leave that side open, and not one the other side decides: `false and x`
              // is false whatever x is (KerML library `ControlFunctions`).
              if (err instanceof Contradiction) { against = err; return undefined; }
              throw err;
            }
          };
          const l = side(e.l); const r = side(e.r);
          const and3 = (a: boolean | undefined, b: boolean | undefined): boolean | undefined => (a === false || b === false ? false : a === undefined || b === undefined ? undefined : true);
          const not3 = (a: boolean | undefined): boolean | undefined => (a === undefined ? undefined : !a);
          const res = op === 'and' ? and3(l, r) : op === 'or' ? not3(and3(not3(l), not3(r))) : op === 'implies' ? not3(and3(l, not3(r))) : l === undefined || r === undefined ? undefined : l !== r;
          if (res === undefined) throw against ?? new Unknown('an operand cannot be told', noValue);
          return { k: 'bool', b: res };
        }
        const lv = this.eval(e.l, lex, inst, depth); const rv = this.eval(e.r, lex, inst, depth);
        if (op === '==' || op === '!=') {
          if (lv.k === 'bool' || rv.k === 'bool') { const same = bool(lv) === bool(rv); return { k: 'bool', b: op === '==' ? same : !same }; }
          if (lv.dim !== rv.dim) throw new Unknown('dimensions differ');
          const same = cmp(lv.v, rv.v) === 0; return { k: 'bool', b: op === '==' ? same : !same };
        }
        const l = num(lv); const r = num(rv);
        if (op === '<' || op === '>' || op === '<=' || op === '>=') {
          if (l.dim !== r.dim) throw new Unknown('dimensions differ');
          const c = cmp(l.v, r.v);
          return { k: 'bool', b: op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0 };
        }
        if (l.dim === 'T' || r.dim === 'T') throw new Unknown('arithmetic on a temperature');
        if (op === '+' || op === '-') { if (l.dim !== r.dim) throw new Unknown('dimensions differ'); return { k: 'num', v: op === '+' ? add(l.v, r.v) : sub(l.v, r.v), dim: l.dim, int: l.int && r.int }; }
        if (op === '*') { if (l.dim !== '1' && r.dim !== '1') throw new Unknown('product of quantities'); return { k: 'num', v: mul(l.v, r.v), dim: l.dim !== '1' ? l.dim : r.dim, int: l.int && r.int }; }
        if (op === '/') {
          if (r.v.n === 0n) throw new Unknown(OVER_NOUGHT);
          if (r.dim !== '1' && l.dim !== r.dim) throw new Unknown('ratio of quantities');
          // Integer / Integer is a Rational in KerML (IntegerFunctions): 7 / 2 is 3.5
          return { k: 'num', v: div(l.v, r.v), dim: r.dim === '1' ? l.dim : '1', int: false };
        }
        if (op === '%') {
          if (!(l.int && r.int) || l.dim !== '1' || r.dim !== '1') throw new Unknown('remainder of non-integers');
          if (r.v.n <= 0n || l.v.n < 0n) throw new Unknown('remainder with a sign: two conventions');
          return { k: 'num', v: frac(l.v.n % r.v.n), dim: '1', int: true };
        }
        throw new Error('op ' + op);
      }
    }
  }
  all(pred: (n: Node) => boolean, from: Node = this.root): Node[] {
    const out: Node[] = [];
    const walk = (n: Node): void => { if (pred(n)) out.push(n); n.children.forEach(walk); };
    walk(from);
    return out;
  }
  /** Does `n` take members from `g`, at any remove? */
  isA(n: Node, g: Node, seen = new Set<Node>()): boolean {
    if (n === g) return true;
    if (seen.has(n)) return false; seen.add(n);
    return this.generals(n).some((x) => this.isA(x, g, seen));
  }
}
