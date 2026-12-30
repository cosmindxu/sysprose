/**
 * Designs left open: features with no value under asserted constraints, drawn from a seed, with a search for a design.
 *
 * {@link drawDesign} draws them and {@link World} looks through a grid of values for the open features (quarters from -2 to 6,
 * integers from -3 to 12, both Booleans), each point read by ./requirement-reading. A point found decides: a design that keeps
 * the facts and the assumptions and breaks the clause is a counterexample to a proof, and one that keeps the assumptions says
 * a requirement is not vacuous. No point found decides nothing, for the grid is not every value.
 * Clauses: SysML 7.20 (an `assert constraint` holds of every instance), 7.21 (assumed and required constraints), and those of
 * ./requirement-reading.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import {
  Contradiction, NoSuchName, Ref, Unknown, build, exprText, frac, toNumber,
  type Attr, type Clause, type Def, type Expr, type Inst, type Member, type Node, type Part, type Req, type Subject, type Ty, type Val,
} from './requirement-reading';

const REAL = ['-1.0', '0.0', '1.0', '2.0', '2.5', '3.0', '4.0', '5.0'];
const INT = ['0', '1', '2', '3', '5'];
export const VARS: [string, Ty][] = [['x', 'Real'], ['y', 'Real'], ['z', 'Real'], ['i', 'Integer'], ['b', 'Boolean']];

export interface DrawnDesign {
  members: Member[];
  /** Made so that no design meets its facts, or none was found that does. */
  contradictory: boolean;
  /** The features of `H` with a value a run may release. */
  freeable: string[];
}
export function drawDesign(seed: number): DrawnDesign {
  // a draw whose facts no design meets is drawn again, unless it was meant so
  for (let k = 0; k < 30; k++) {
    const got = drawOnce(seed * 31 + k);
    if (got.contradictory) return got;
    try {
      const w = new World(got.members);
      if (w.readings().every((r) => w.find(r, () => true) !== undefined) && w.typesAdmit()) return got;
    } catch (e) { if (!(e instanceof NoSuchName) && !(e instanceof Contradiction)) throw e; }
  }
  return { ...drawOnce(seed * 31), contradictory: true };
}
function drawOnce(seed: number): DrawnDesign {
  const d = new Draw(seed);
  const num = (ty: Ty): Expr => ({ t: 'num', text: d.of(ty === 'Integer' ? INT : REAL) });
  const attrs = VARS.filter(([n]) => n === 'x' || d.chance(0.6));
  let unvalued = 0;
  const hAttrs: Attr[] = attrs.map(([name, ty]) => {
    // at most two reals without a value, so the search stays small
    const open = d.chance(0.55) && (ty !== 'Real' || unvalued < 2);
    if (open && ty === 'Real') unvalued++;
    return { k: 'attr', name, ty, redef: false, mode: open ? '' : d.of(['=', 'default =', 'default =']), value: open ? undefined : ty === 'Boolean' ? { t: 'bool', b: d.chance(0.5) } : num(ty) } as Attr;
  });
  const reals = attrs.filter(([, ty]) => ty === 'Real').map(([n]) => n);
  const has = (n: string): boolean => attrs.some(([a]) => a === n);
  const rel = (pre: string[], depth = 1): Expr => {
    const ref = (n: string): Expr => ({ t: 'ref', path: [...pre, n] });
    if (depth > 0 && d.chance(0.25)) {
      const op = d.of(['and', 'or', 'implies', 'xor', 'not']);
      return op === 'not' ? { t: 'un', op: 'not', e: rel(pre, depth - 1) } : { t: 'bin', op, l: rel(pre, depth - 1), r: rel(pre, depth - 1) };
    }
    if (has('b') && d.chance(0.12)) return d.chance(0.5) ? ref('b') : { t: 'un', op: 'not', e: ref('b') };
    const cmpOp = d.of(['<', '>', '<=', '>=', '<', '>', '<=', '>=', '==', '!=']);
    if (has('i') && d.chance(0.2)) {
      const l: Expr = d.chance(0.3) ? { t: 'bin', op: d.of(['+', '*']), l: ref('i'), r: { t: 'num', text: d.of(['1', '2']) } } : ref('i');
      return { t: 'bin', op: cmpOp, l, r: d.chance(0.25) ? { t: 'num', text: d.of(['2.5', '0.5', '3.5']) } : num('Integer') };
    }
    const a = d.of(reals); const others = reals.filter((r) => r !== a);
    let l: Expr = ref(a);
    if (d.chance(0.35)) l = others.length > 0 && d.chance(0.6) ? { t: 'bin', op: d.of(['+', '-']), l, r: ref(d.of(others)) } : { t: 'bin', op: d.of(['*', '+', '-']), l, r: { t: 'num', text: d.of(['2.0', '1.0', '0.5']) } };
    const r: Expr = others.length > 0 && d.chance(0.25) ? ref(d.of(others)) : num('Real');
    return { t: 'bin', op: cmpOp, l, r };
  };
  const assert = (): Member => ({ k: 'assert', e: rel([]) });
  let contradictory = false;
  const hMembers: Member[] = [...hAttrs];
  const nAsserts = d.upTo(4);
  for (let a = 0; a < nAsserts; a++) hMembers.push(assert());
  const open = hAttrs.filter((a) => a.value === undefined && a.ty === 'Real').map((a) => a.name);
  if (open.length > 0 && d.chance(0.1)) {
    // two facts no value meets
    const v = d.of(open); const lo = d.of(['3.0', '4.0']);
    hMembers.push({ k: 'assert', e: { t: 'bin', op: d.of(['>', '>=']), l: { t: 'ref', path: [v] }, r: { t: 'num', text: lo } } }, { k: 'assert', e: { t: 'bin', op: '<', l: { t: 'ref', path: [v] }, r: { t: 'num', text: d.of(['3.0', '2.0']) } } });
    contradictory = true;
  }
  const out: Member[] = [{ k: 'def', name: 'H', members: hMembers } as Def];
  const hasH2 = d.chance(0.3);
  if (hasH2) out.push({ k: 'def', name: 'H2', general: 'H', members: [assert(), ...(d.chance(0.5) ? [assert()] : [])] });
  const hasPart = d.chance(0.4);
  const partType = hasH2 && d.chance(0.5) ? 'H2' : 'H';
  if (hasPart) {
    const redefs: Member[] = hAttrs.filter((a) => a.mode !== '=' && d.chance(0.4)).map((a) => ({ k: 'attr', name: a.name, ty: a.ty, redef: true, mode: '=', value: a.ty === 'Boolean' ? { t: 'bool', b: d.chance(0.5) } : num(a.ty) } as Attr));
    out.push({ k: 'part', name: 'h', type: partType, redef: false, members: [...redefs, ...(d.chance(0.4) ? [assert()] : [])] } as Part);
  }
  const nReq = 1 + d.upTo(3);
  for (let r = 1; r <= nReq; r++) {
    const subjectType = hasH2 && d.chance(0.4) ? 'H2' : 'H';
    const members: Member[] = [{ k: 'subject', name: 's', type: subjectType } as Subject];
    if (d.chance(0.35)) members.push({ k: 'clause', role: 'assume', e: rel(['s']) });
    members.push({ k: 'clause', role: 'require', e: rel(['s']) });
    out.push({ k: 'req', isDef: false, name: `r${r}`, members } as Req);
    if (hasPart && (subjectType === 'H' || partType === 'H2') && d.chance(0.5)) out.push({ k: 'satisfy', req: `r${r}`, by: ['h'] });
  }
  return { members: out, contradictory, freeable: hAttrs.filter((a) => a.value !== undefined && a.ty !== 'Boolean').map((a) => a.name) };
}

/**
 * The design of `seed` with a special H2 of H that redefines some of H's features, with a value of its own or none, a part of it
 * to measure, and requirements on it. What H asserts of the feature, H2's keeps (SysML 7.6, 7.20). `undefined` where no design
 * meets the facts, the values released or not.
 */
export function drawRedefined(seed: number): DrawnDesign | undefined {
  const { members, contradictory, freeable } = drawDesign(seed);
  if (contradictory) return undefined;
  const d = new Draw(seed * 104729 + 7);
  const h = members[0] as Def;
  const given = h.members.filter((a): a is Attr => a.k === 'attr' && a.mode !== '=');
  if (given.length === 0) return undefined;
  const sure = d.of(given);
  const redefs = given.filter((a) => a === sure || d.chance(0.4)).map((a): Attr => {
    const value: Expr | undefined = d.chance(0.35) ? undefined : a.ty === 'Boolean' ? { t: 'bool', b: d.chance(0.5) } : { t: 'num', text: d.of(a.ty === 'Integer' ? INT : REAL) };
    return { ...a, redef: true, mode: value === undefined ? '' : d.of(['=', 'default =']), value };
  });
  const had = members.find((m): m is Def => m.k === 'def' && m.name === 'H2');
  const h2: Def = { k: 'def', name: 'H2', general: 'H', members: [...redefs, ...(had?.members ?? [])] } as Def;
  const satisfied = new Set(members.flatMap((m) => (m.k === 'satisfy' ? [m.req] : [])));
  const rest = members.slice(1).filter((m) => m !== had).map((m) => (m.k !== 'req' || satisfied.has(m.name) || d.chance(0.3) ? m : { ...m, members: m.members.map((x) => (x.k === 'subject' ? { ...x, type: 'H2' } : x)) } as Req));
  const all: Member[] = [h, h2, ...rest, { k: 'part', name: 'k', type: 'H2', redef: false, members: [] } as Part];
  // often a requirement on H2 that asks against what H asserts of a feature redefined: only where that is lost can it be met
  const own = (e: Expr): Expr => (e.t === 'ref' ? { ...e, path: ['s', ...e.path] } : e.t === 'un' ? { ...e, e: own(e.e) } : e.t === 'bin' ? { ...e, l: own(e.l), r: own(e.r) } : e);
  const names = (e: Expr): string[] => (e.t === 'ref' ? e.path : e.t === 'un' ? names(e.e) : e.t === 'bin' ? [...names(e.l), ...names(e.r)] : []);
  const about = h.members.flatMap((m) => (m.k === 'assert' && names(m.e).some((n) => redefs.some((a) => a.name === n)) ? [m.e] : []));
  if (about.length > 0 && d.chance(0.6)) all.push({ k: 'req', isDef: false, name: 'against', members: [{ k: 'subject', name: 's', type: 'H2' } as Subject, { k: 'clause', role: 'require', e: { t: 'un', op: 'not', e: own(d.of(about)) } } as Clause] } as Req);
  const free = [...new Set([...freeable, ...redefs.filter((a) => a.value !== undefined && a.ty !== 'Boolean').map((a) => a.name)])];
  try {
    if (![[], ...free.map((f) => [f])].every((freed) => new World(all, freed).typesAdmit())) return undefined;
  } catch (e) { if (e instanceof NoSuchName || e instanceof Contradiction) return undefined; throw e; }
  return { members: all, contradictory: false, freeable: free };
}

/* ───────── the search ───────── */
const GRID: Val[] = [];
for (let q = -8; q <= 24; q++) GRID.push({ k: 'num', v: frac(BigInt(q), 4n), dim: '1', int: false });
const INTS: Val[] = [];
for (let q = -3; q <= 12; q++) INTS.push({ k: 'num', v: frac(BigInt(q)), dim: '1', int: true });
const BOOLS: Val[] = [{ k: 'bool', b: true }, { k: 'bool', b: false }];

export interface Reading { req: Node; label: string | null; subject: Inst; reqInst: Inst; axioms: { e: Expr; lex: Node }[]; assumes: Expr[]; goal: Expr; goalText: string; open: [string, Ty][] }

export class World {
  readonly root: Node; readonly ref: Ref;
  /** `freed`: the features whose value in `H`, and in its special, is released. */
  constructor(readonly members: Member[], freed: readonly string[] = [], private readonly pkg = 'P') {
    this.root = build({ k: 'pkg', name: pkg, members });
    this.ref = new Ref(this.root);
    this.ref.freed = new Set(this.ref.all((n) => n.ast.k === 'attr' && (n.owner?.name === 'H' || n.owner?.name === 'H2') && freed.includes(n.name)));
  }
  /** The parts that are of `type`, as each of them is. */
  partsOf(type: Node): Inst[] {
    const { ref } = this;
    const isOf = (n: Node): boolean => n === type || ref.generals(n).some(isOf);
    return ref.all((n) => n.ast.k === 'part' && isOf(n)).map((node) => ({ node, static: true }));
  }
  /** `of`: the thing every requirement is read of where no part is named, instead of the type of its own subject. */
  readings(of?: Inst): Reading[] {
    const { ref } = this;
    const out: Reading[] = [];
    const sat = ref.all((n) => n.ast.k === 'satisfy').map((n) => n.ast as Extract<Member, { k: 'satisfy' }>);
    for (const req of ref.all((n) => n.ast.k === 'req')) {
      const clauses = req.children.map((c) => c.ast).filter((c): c is Clause => c.k === 'clause');
      const assumes = clauses.filter((c) => c.role === 'assume').map((c) => c.e);
      for (const goal of clauses.filter((c) => c.role === 'require')) {
        // One that a part is said to satisfy is asked of that part, and any other of whatever is of its type.
        const said = sat.filter((s) => s.req === req.name).map((s) => s.by);
        const apps: (string[] | null)[] = said.length > 0 ? said : [null];
        for (const by of apps) {
          const part = by ? ref.path(by, this.root, undefined) : of;
          const reqInst: Inst = { node: req, bound: part };
          const subject = ref.path(['s'], req, reqInst);
          // the facts of the subject: what its types assert, and what the part itself asserts
          const axioms = this.factsOf(subject.node);
          const open: [string, Ty][] = [];
          for (const [name, node] of ref.members(subject.node)) if (node.ast.k === 'attr' && this.valueless(node)) open.push([name, node.ast.ty]);
          out.push({ req, label: by ? `${this.pkg}::${by.join('::')}` : null, subject, reqInst, axioms, assumes, goal: goal.e, goalText: exprText(goal.e).replace(/\s+/g, ''), open });
        }
      }
    }
    return out;
  }
  /** What an instance of `n` asserts: its own constraints and those of all it specialises. */
  factsOf(n: Node): Reading['axioms'] {
    const out: Reading['axioms'] = [];
    const seen = new Set<Node>();
    const gather = (x: Node): void => { if (seen.has(x)) return; seen.add(x); for (const c of x.children) if (c.ast.k === 'assert') out.push({ e: c.ast.e, lex: x }); this.ref.generals(x).forEach(gather); };
    gather(n);
    return out;
  }
  /** Does each definition and part admit a design, whether or not a requirement reads it? */
  typesAdmit(): boolean {
    const { ref } = this;
    for (const n of ref.all((x) => x.ast.k === 'def' || x.ast.k === 'part')) {
      const subject: Inst = { node: n, static: true };
      const axioms = this.factsOf(n);
      const open: [string, Ty][] = [];
      for (const [name, node] of ref.members(n)) if (node.ast.k === 'attr' && this.valueless(node)) open.push([name, node.ast.ty]);
      if (this.designs(subject, axioms, open).next().done === true) return false;
    }
    return true;
  }
  /** Has it no value, its own or one it inherits? */
  valueless(node: Node): boolean {
    const a = node.ast as Attr;
    if (this.ref.freed.has(node)) return true;
    if (a.value !== undefined) return false;
    if (!a.redef) return true;
    return this.valueless(this.ref.inherited(node.owner!, a.name));
  }
  /** true, false, or undefined where it cannot be told at this point. */
  holds(e: Expr, lex: Node, inst: Inst | undefined): boolean | undefined {
    try { const v = this.ref.eval(e, lex, inst); return v.k === 'bool' ? v.b : undefined; } catch (err) { if (err instanceof Unknown) return undefined; throw err; }
  }
  /** Every point of the grid: the values tried for the open features. */
  *points(open: [string, Ty][]): Generator<Map<string, Val>> {
    const doms = open.map(([, ty]) => (ty === 'Real' ? GRID : ty === 'Integer' ? INTS : BOOLS));
    const idx = open.map(() => 0);
    if (doms.reduce((a, b) => a * b.length, 1) > 40000) return;
    for (;;) {
      yield new Map(open.map(([n], i) => [n, doms[i]![idx[i]!]!]));
      let k = 0;
      while (k < idx.length && ++idx[k]! === doms[k]!.length) { idx[k] = 0; k++; }
      if (k === idx.length) return;
    }
  }
  /** The points where the facts of a subject hold, found as they are asked for and kept. */
  private readonly kept = new Map<Node, { found: Map<string, Val>[]; rest: Generator<Map<string, Val>> }>();
  *designs(subject: Inst, facts: Reading['axioms'], open: [string, Ty][]): Generator<Map<string, Val>> {
    let kept = this.kept.get(subject.node);
    if (!kept) { kept = { found: [], rest: this.points(open) }; this.kept.set(subject.node, kept); }
    for (let i = 0; ; i++) {
      while (i >= kept.found.length) {
        const next = kept.rest.next();
        if (next.done === true) return;
        this.ref.assign = next.value;
        if (facts.every((a) => this.holds(a.e, a.lex, subject) === true)) kept.found.push(next.value);
      }
      yield kept.found[i]!;
    }
  }
  /** The first design that keeps the facts and is as `want` says. */
  find(r: Reading, want: (p: { assumes: boolean | undefined; goal: boolean | undefined }) => boolean): Map<string, Val> | undefined {
    for (const p of this.designs(r.subject, r.axioms, r.open)) {
      this.ref.assign = p;
      let assumes: boolean | undefined = true;
      for (const a of r.assumes) { const v = this.holds(a, r.req, r.reqInst); if (v !== true) { assumes = v; if (v === false) break; } }
      if (want({ assumes, goal: this.holds(r.goal, r.req, r.reqInst) })) return p;
    }
    return undefined;
  }
}
export const showPoint = (p: Map<string, Val>): string => [...p].map(([k, v]) => `${k}=${v.k === 'bool' ? v.b : toNumber(v.v)}`).join(' ');
