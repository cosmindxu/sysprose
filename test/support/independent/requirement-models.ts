/**
 * Requirement models drawn from a seed, and what each of their clauses comes to by ./requirement-reading.
 *
 * {@link drawModel} draws definitions that specialise one another, parts with redefinitions in them, names used twice at two
 * levels, requirements that specialise one another and what satisfies them. {@link contexts} reads every clause in every place
 * it is read: of the requirement on its own, of each that inherits it, and of each part that satisfies it (SysML 8.4.17: a
 * requirement whose assumptions are false is satisfied, with nothing said of its clauses; here `V`, for vacuous).
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import {
  Contradiction, NoSuchName, OVER_NOUGHT, Ref, Unknown, build, exprText, frac, qname, text,
  type Attr, type Clause, type Def, type Expr, type Inst, type Member, type Node, type Part, type Req, type Subject, type Ty, type Val,
} from './requirement-reading';

const LIT: Record<Ty, Expr[]> = {
  Real: ['1.0', '2.0', '3.0', '4.0', '7.0', '0.5', '2.5', '-3.0', '0.0'].map((text) => ({ t: 'num', text })),
  Integer: ['0', '1', '2', '3', '7', '12'].map((text) => ({ t: 'num', text })),
  Boolean: [{ t: 'bool', b: true }, { t: 'bool', b: false }],
  Mass: [['500', 'g'], ['2', 'kg'], ['0.5', 'kg'], ['2000', 'g'], ['1.5', 'kg'], ['1500', 'g']].map(([text, unit]) => ({ t: 'qty', text: text!, unit: unit! })),
  Temp: [['20', "'°C'"], ['293.15', 'K'], ['68', "'°F'"], ['300', 'K'], ['25', "'°C'"], ['77', "'°F'"], ['298.15', 'K']].map(([text, unit]) => ({ t: 'qty', text: text!, unit: unit! })),
};
const HATTRS: [string, Ty][] = [['x', 'Real'], ['v', 'Real'], ['b', 'Boolean'], ['i', 'Integer'], ['m', 'Mass'], ['tt', 'Temp']];
const NATTRS: [string, Ty][] = [['x', 'Real'], ['v', 'Real'], ['i', 'Integer']];

export function drawModel(seed: number): Member[] {
  const d = new Draw(seed);
  const lit = (ty: Ty): Expr => d.of(LIT[ty]);
  const mode = (): Attr['mode'] => (d.chance(0.75) ? 'default =' : d.chance(0.4) ? '=' : '');
  const attr = (name: string, ty: Ty, m: Attr['mode'], redef = false, value?: Expr): Attr => ({ k: 'attr', name, ty, mode: m, redef, value: m === '' ? undefined : (value ?? lit(ty)) });
  const out: Member[] = [];
  // names of the package, the same as those within
  for (const n of ['x', 'v', 'lim']) if (d.chance(0.35)) out.push(attr(n, 'Real', '='));
  const nAttrs = NATTRS.filter(() => d.chance(0.7));
  if (nAttrs.length === 0) nAttrs.push(NATTRS[0]!);
  const N: Def = { k: 'def', name: 'N', members: nAttrs.map(([n, ty]) => attr(n, ty, d.chance(0.8) ? 'default =' : '')) };
  const hAttrs = HATTRS.filter(() => d.chance(0.6));
  if (!hAttrs.some(([n]) => n === 'x')) hAttrs.unshift(HATTRS[0]!);
  const hasN = d.chance(0.5);
  const boundNames = new Set<string>();
  const redefs = (pool: [string, Ty][], p: number, m: () => Attr['mode']): Attr[] => pool.filter(([n]) => d.chance(p) && (!boundNames.has(n) || d.chance(0.04))).map(([n, ty]) => { const mm = m(); return attr(n, ty, mm === '' ? '=' : mm, true); });
  const nRedef = (p: number, m: Attr['mode'] = '='): Member[] => (hasN && d.chance(p) ? [{ k: 'part', name: 'n', redef: true, members: redefs(nAttrs, 0.6, () => m) } as Part] : []);
  const H: Def = { k: 'def', name: 'H', members: [
    ...hAttrs.map(([n, ty]) => {
      const m = mode();
      // now and then a value worked out from a name beside it, or from the package's
      if (ty === 'Real' && m !== '' && n === 'v' && d.chance(0.3)) return attr(n, ty, m, false, { t: 'bin', op: d.of(['*', '+']), l: { t: 'ref', path: ['x'] }, r: lit('Real') });
      if (m === '=') boundNames.add(n);
      return attr(n, ty, m);
    }),
    ...(hasN ? [{ k: 'part', name: 'n', type: 'N', redef: false, mult: d.chance(0.08) ? d.of(['0', '0..1', '2']) : undefined, members: redefs(nAttrs, 0.3, () => 'default =') } as Part] : []),
  ] };
  out.push(N, H);
  const hasH2 = d.chance(0.55);
  if (hasH2) out.push({ k: 'def', name: 'H2', general: 'H', members: [...redefs(hAttrs, 0.45, () => 'default ='), ...nRedef(0.3, 'default =')] });
  const types = hasH2 ? ['H', 'H2'] : ['H'];
  // the parts
  const partBody = (): Member[] => [...redefs(hAttrs, 0.5, () => '='), ...nRedef(0.5), ...(d.chance(0.15) ? [attr('lim', 'Real', '=')] : [])];
  const h: Part = { k: 'part', name: 'h', type: d.of(types), redef: false, members: partBody() };
  const g: Part = { k: 'part', name: 'g', type: d.of(types), redef: false, members: d.chance(0.3) ? partBody() : [] };
  const k: Part = { k: 'part', name: 'k', type: d.of(types), redef: false, members: partBody() };
  const w: Part = { k: 'part', name: 'w', redef: false, members: [k, ...(d.chance(0.3) ? [attr('x', 'Real', '=')] : [])] };
  out.push(h, g, w);
  const hasH5 = d.chance(0.3);
  const h5: Part = { k: 'part', name: 'h5', redef: false, subsets: 'h', members: redefs(hAttrs, 0.3, () => '=') };
  if (hasH5) out.push(h5);
  if (d.chance(0.15)) out.push({ k: 'part', name: 's', type: 'H', redef: false, members: partBody() });
  const partsOf = (subjectType: string): string[][] => subjectType === 'N' ? (hasN ? [['h', 'n'], ['g', 'n'], ['w', 'k', 'n']] : []) : ([[h, ['h']], [g, ['g']], [k, ['w', 'k']], ...(hasH5 ? [[{ ...h5, type: h.type }, ['h5']]] : [])] as [Part, string[]][]).filter(([p]) => subjectType === 'H' || p.type === 'H2' || d.chance(0.05)).map(([, path]) => path);

  // what a clause may read
  let extraSight: Member[] = [];
  const sight = (subjectName: string, subjectType: string, reqAttrs: string[]): { path: string[]; ty: Ty }[] => {
    const s: { path: string[]; ty: Ty }[] = [];
    if (subjectType === 'N') for (const [n, ty] of nAttrs) s.push({ path: [subjectName, n], ty });
    else {
      for (const [n, ty] of hAttrs) s.push({ path: [subjectName, n], ty });
      if (hasN) for (const [n, ty] of nAttrs) s.push({ path: [subjectName, 'n', n], ty });
    }
    for (const n of reqAttrs) s.push({ path: [n], ty: 'Real' });
    for (const m of [...out, ...extraSight]) if (m.k === 'attr' && !reqAttrs.includes(m.name) && !s.some((x) => x.path.length === 1 && x.path[0] === m.name)) s.push({ path: [m.name], ty: 'Real' });
    return s;
  };
  type Sight = ReturnType<typeof sight>;
  const relation = (s: Sight, depth = 1): Expr => {
    if (depth > 0 && d.chance(0.3)) {
      const op = d.of(['and', 'or', 'implies', 'xor', 'not']);
      if (op === 'not') return { t: 'un', op: 'not', e: relation(s, depth - 1) };
      return { t: 'bin', op, l: relation(s, depth - 1), r: relation(s, depth - 1) };
    }
    const pick = d.of(s);
    const ref: Expr = { t: 'ref', path: pick.path };
    if (pick.ty === 'Boolean') return d.chance(0.5) ? ref : { t: 'bin', op: d.of(['==', '!=']), l: ref, r: lit('Boolean') };
    const like = s.filter((x) => x.ty === pick.ty && x.path.join('.') !== pick.path.join('.'));
    let left: Expr = ref;
    if (pick.ty === 'Integer' && d.chance(0.5)) left = { t: 'bin', op: d.of(['/', '%', '+', '*']), l: ref, r: d.of(LIT.Integer.slice(2)) };
    else if (pick.ty === 'Real' && d.chance(0.3)) left = { t: 'bin', op: d.of(['+', '-', '*', '/']), l: ref, r: like.length > 0 && d.chance(0.5) ? { t: 'ref', path: d.of(like).path } : lit('Real') };
    else if (pick.ty === 'Mass' && d.chance(0.25)) left = { t: 'bin', op: d.of(['+', '-']), l: ref, r: lit('Mass') };
    const right: Expr = like.length > 0 && d.chance(0.3) ? { t: 'ref', path: d.of(like).path } : pick.ty === 'Integer' && d.chance(0.3) ? d.of([{ t: 'num', text: '3.5' }, { t: 'num', text: '1.5' }, { t: 'num', text: '0.5' }] as Expr[]) : lit(pick.ty);
    return { t: 'bin', op: d.of(['<', '>', '<=', '>=', '==', '!=']), l: left, r: right };
  };
  const clause = (role: Clause['role'], s: Sight): Clause => ({ k: 'clause', role, e: relation(s) });

  const families = 1 + (d.chance(0.4) ? 1 : 0);
  for (let f = 0; f < families; f++) {
    const sfx = f === 0 ? '' : '2';
    const inQ = f === 1 && d.chance(0.4);
    const sink: Member[] = inQ ? [] : out;
    if (inQ) for (const n of ['x', 'v', 'lim']) if (d.chance(0.4)) sink.push(attr(n, 'Real', '='));
    extraSight = inQ ? sink.slice() : [];
    const isDef = d.chance(0.6);
    const base = isDef ? `A${sfx}` : `r${sfx}`;
    const subjectType = hasN && d.chance(0.2) ? 'N' : d.of(types);
    const reqAttrs = ['lim', 'v', 'x'].filter(() => d.chance(0.3));
    const s0 = sight('s', subjectType, reqAttrs);
    const members: Member[] = [{ k: 'subject', name: 's', type: subjectType } as Subject];
    for (const n of reqAttrs) members.push(d.chance(0.25) && subjectType !== 'N' ? attr(n, 'Real', '=', false, { t: 'bin', op: '*', l: { t: 'ref', path: ['s', 'x'] }, r: lit('Real') }) : attr(n, 'Real', d.of(['=', 'default =', 'default =', 'default ='])));
    if (d.chance(0.3)) members.push(clause('assume', s0));
    members.push(clause('require', s0));
    if (d.chance(0.35)) members.push(clause('require', s0));
    if (d.chance(0.15)) {
      const own = d.chance(0.5);
      members.push({ k: 'req', isDef: false, name: `sub${sfx}`, members: [...(own ? [{ k: 'subject', name: 't', type: subjectType } as Subject] : []), clause('require', own ? sight('t', subjectType, reqAttrs) : s0)] });
    }
    const req: Req = { k: 'req', isDef, name: base, members };
    sink.push(req);
    const names = [base];
    // those that specialise it
    if (d.chance(0.55)) {
      const sub: Member[] = [];
      let sName = 's';
      if (subjectType === 'H' && hasH2 && d.chance(0.35)) { sName = d.chance(0.6) ? 's' : 't'; sub.push({ k: 'subject', name: sName, type: 'H2' } as Subject); }
      for (const n of reqAttrs) if (d.chance(0.5)) sub.push(attr(n, 'Real', '=', true));
      if (d.chance(0.3)) sub.push(clause('require', sight(sName, subjectType, reqAttrs)));
      const name = isDef ? `B${sfx}` : `q${sfx}`;
      sink.push(isDef && d.chance(0.5) ? { k: 'req', isDef: true, name, specializes: base, members: sub } : isDef ? { k: 'req', isDef: false, name: `a${sfx}`, typed: base, members: sub.filter((m) => m.k !== 'subject') } : { k: 'req', isDef: false, name, specializes: base, members: sub.filter((m) => m.k !== 'subject') });
      names.push((sink.at(-1) as Req).name);
      // one more level: a usage of the one that specialises
      if ((sink.at(-1) as Req).isDef && d.chance(0.3)) { sink.push({ k: 'req', isDef: false, name: `c${sfx}`, typed: name, members: reqAttrs.filter(() => d.chance(0.4)).map((n) => attr(n, 'Real', '=', true)) }); names.push(`c${sfx}`); }
    }
    const targets = partsOf(subjectType);
    const applications = targets.length === 0 ? 0 : d.upTo(3);
    const used = new Set<string>();
    for (let a = 0; a < applications; a++) {
      const r = d.of(names); const by = d.of(targets);
      const key = `${r} ${by.join('.')}`;
      if (used.has(key)) continue; used.add(key);
      if (by.length === 1 && d.chance(0.2)) {
        // in the part, with no `by`: the part itself satisfies it
        const part = by[0] === 'h' ? h : g;
        part.members.push({ k: 'satisfy', req: r, by: [] });
      } else if (by.length === 2 && by[0] === 'w' && d.chance(0.3) && !inQ) w.members.push({ k: 'satisfy', req: r, by: ['k'] });
      else sink.push({ k: 'satisfy', req: r, by });
    }
    if (isDef && d.chance(0.15) && subjectType !== 'N' && targets.length > 0) sink.push({ k: 'req', isDef: false, name: `u${sfx}`, typed: base, members: [{ k: 'subject', name: 's', bound: d.of(targets) } as Subject] });
    if (inQ) out.push({ k: 'pkg', name: 'Q', members: sink });
  }
  return out;
}

export const bodyOf = (members: Member[]): string => members.map(text).join('\n');

/* ───────── what the text says ───────── */
export type Truth = 'T' | 'F' | '-' | 'V' | 'X';
/** The redefinitions, by qualified name, that give a feature bound with `=` another value: the text contradicts itself there. */
export function contradictions(members: Member[], pkg = 'P'): Set<string> {
  const ref = new Ref(build({ k: 'pkg', name: pkg, members }));
  return new Set(ref.all((n) => n.ast.k === 'attr' && n.ast.redef).filter((n) => {
    try { ref.value({ node: n, static: true }); return false; } catch (e) { if (e instanceof Contradiction) return true; if (e instanceof Unknown || e instanceof NoSuchName) return false; throw e; }
  }).map(qname));
}

const squashed = (e: Expr): string => exprText(e).replace(/\s+/g, '');
/** The expression with the first name of its paths, where it is `from`, written `to`. */
function renamed(e: Expr, from: string, to: string): Expr {
  if (e.t === 'ref') return e.path[0] === from ? { t: 'ref', path: [to, ...e.path.slice(1)] } : e;
  if (e.t === 'bin') return { ...e, l: renamed(e.l, from, to), r: renamed(e.r, from, to) };
  return e.t === 'un' ? { ...e, e: renamed(e.e, from, to) } : e;
}

/** One clause in one place it is read. */
export interface Ctx {
  owner: string;
  expr: string;
  /** The clause with the subject named as what specialises the requirement names it: `t.x < 2.5` for `s.x < 2.5` of a `subject t : H2`. */
  here: string;
  role: Clause['role'];
  /** The names the place may be given: the part, the requirement read. */
  keys: string[];
  /** Read of the requirement it is written in, on its own. */
  generic: boolean;
  /** Asked there by a definition, which its requirements ask for. */
  mayBeLeftOut?: boolean;
  truth: Truth;
  /** Where that, or an assumption, cannot be told: what it comes to over the values tried for the features that have none. */
  everywhere?: ReadonlySet<Truth>;
  /** What the clause comes to by itself, with no assumption asked. */
  alone: Truth;
  why?: string;
  /** Why it cannot be told by itself, where it cannot. */
  open?: 'no value' | 'other';
}

/** Values for the features that have none, by name: a hundred points, the same in every model. */
const TRIED: Map<string, Val>[] = Array.from({ length: 100 }, (_, i) => {
  const d = new Draw(7_000 + i);
  const real = (dim: '1' | 'M' | 'T', from: number, to: number): Val => ({ k: 'num', v: frac(BigInt(from * 4 + d.upTo((to - from) * 4 + 1)), 4n), dim, int: false });
  const whole: Val = { k: 'num', v: frac(BigInt(d.upTo(18) - 3)), dim: '1', int: true };
  return new Map<string, Val>([['x', real('1', -6, 10)], ['v', real('1', -6, 10)], ['lim', real('1', -6, 10)], ['i', whole], ['b', { k: 'bool', b: d.chance(0.5) }], ['m', real('M', 0, 4)], ['tt', real('T', 270, 320)]]);
});

interface Told { truth: Truth; why?: string; noValue?: boolean; /** An assumption could not be told. */ openAssume?: boolean }

export function contexts(members: Member[], pkg = 'P'): Ctx[] {
  const root = build({ k: 'pkg', name: pkg, members });
  const ref = new Ref(root);
  const reqs = ref.all((n) => n.ast.k === 'req');
  // applications: a requirement with the part its subject is
  const apps: { req: Node; part: Inst; keys: string[] }[] = [];
  for (const s of ref.all((n) => n.ast.k === 'satisfy')) {
    const a = s.ast as Extract<Member, { k: 'satisfy' }>;
    const req = ref.lexical(a.req, s.owner!);
    // The subject is bound to what satisfies the requirement, so that has to be of its type: `satisfy B by h;` over `subject t : H2` is no
    // sound model where h is only an H. What it should come to is not said, and such a one is left out, counted neither way.
    const subject = ref.subjectOf(req);
    const fits = (n: Node): boolean => subject === undefined || ref.generals(subject).every((t) => t.ast.k === 'subject' || ref.isA(n, t));
    // A part that is one of those a `satisfy` is written in has it too.
    if (a.by.length === 0) for (const part of [s.owner!, ...ref.all((n) => n !== s.owner && n.ast.k === 'part' && s.owner!.ast.k === 'part' && ref.isA(n, s.owner!))].filter(fits)) apps.push({ req, part: { node: part, static: true }, keys: [qname(part)] });
    else { const part = ref.path(a.by, s.owner!, undefined); if (fits(part.node)) apps.push({ req, part, keys: [qname(part.node), `${pkg}::${a.by.join('::')}`] }); }
  }
  // A requirement says what each one of a type has to meet, unless something names whom it is about: with no `satisfy`, no value for
  // its subject and no requirement around it, it is asked of each part of the model that is one, at the values that part has. What a
  // definition says is asked by the requirements of it, where there are any: that it is asked of others as well is right, and need not be.
  /** The parts that a part of the package has from its type, `h.n`: each a part of its own, with what h says of the things it reads. */
  const places: { part: Inst; keys: string[] }[] = [];
  const inside = (inst: Inst, name: string, depth: number): void => {
    for (const [, n] of ref.members(inst.node)) {
      if (n.ast.k !== 'part' || depth > 4) continue;
      const at: Inst = { node: n, parent: inst };
      if (`${name}::${n.name}` !== qname(n)) places.push({ part: at, keys: [`${name}::${n.name}`] });
      inside(at, `${name}::${n.name}`, depth + 1);
    }
  };
  for (const top of ref.all((n) => n.ast.k === 'part' && n.owner?.ast.k === 'pkg')) inside({ node: top, static: true }, qname(top), 0);
  const each: { req: Node; part: Inst; keys: string[]; must: boolean }[] = [];
  for (const req of reqs) {
    const subject = ref.subjectOf(req);
    if (subject === undefined || req.owner?.ast.k === 'req' || apps.some((a) => a.req === req)) continue;
    const generals = ref.generals(subject);
    if ([subject, ...generals].some((x) => x.ast.k === 'subject' && x.ast.bound !== undefined)) continue;
    const must = !reqs.some((o) => o !== req && ref.isA(o, req));
    const isOne = (n: Node): boolean => n.ast.k === 'part' && generals.every((t) => t.ast.k === 'subject' || ref.isA(n, t));
    const here = places.filter((p) => isOne(p.part.node));
    for (const p of here) each.push({ req, ...p, must });
    // A part that a definition has is asked in each part of that one, and by itself where there is none.
    for (const part of ref.all(isOne)) each.push({ req, part: { node: part, static: true }, keys: [qname(part)], must: must && !here.some((p) => p.part.node === part) });
  }
  const out: Ctx[] = [];
  const truthOf = (c: Clause, owner: Node, inst: Inst, assumes: { c: Clause; owner: Node; inst: Inst }[]): Told => {
    let openAssume = false;
    try {
      if (c.role === 'require') for (const a of assumes) { try { const v = ref.eval(a.c.e, a.owner, a.inst); if (v.k === 'bool' && !v.b) return { truth: 'V' }; } catch (e) { if (!(e instanceof Unknown)) throw e; openAssume = true; } }
      const v = ref.eval(c.e, owner, inst);
      // `result = allTrue(assumptions()) implies allTrue(constraints())` (library Requirements): what holds, holds under an
      // assumption that cannot be told too; what fails is left open by one.
      if (openAssume && !(v.k === 'bool' && v.b)) return { truth: '-', why: 'an assumption cannot be told' };
      return { truth: v.k === 'bool' ? (v.b ? 'T' : 'F') : '-', openAssume };
    } catch (e) {
      if (e instanceof Contradiction) return { truth: 'X', why: e.message };
      if (e instanceof Unknown) return { truth: '-', why: e.message, noValue: e.noValue };
      throw e;
    }
  };
  /** What a clause comes to over values tried for the features that have none: a proof over them says it of every value. */
  const over = (c: Clause, owner: Node, inst: Inst, assumes: { c: Clause; owner: Node; inst: Inst }[]): Set<Truth> => {
    const got = new Set<Truth>();
    for (const point of TRIED) {
      ref.assign = point;
      try {
        let met = true;
        for (const a of assumes) {
          // A ratio over nought has no value, so the assumption that reads it is not met.
          try { const v = ref.eval(a.c.e, a.owner, a.inst); if (v.k === 'bool' && !v.b) met = false; } catch (e) { if (e instanceof Unknown && e.message === OVER_NOUGHT) met = false; else throw e; }
          if (!met) break;
        }
        if (!met) { got.add('V'); continue; }
        const v = ref.eval(c.e, owner, inst);
        got.add(v.k === 'bool' ? (v.b ? 'T' : 'F') : '-');
      } catch (e) {
        if (!(e instanceof Unknown || e instanceof Contradiction)) throw e;
        if (!(e instanceof Unknown && e.message === OVER_NOUGHT)) got.add('-');
      } finally { ref.assign = undefined; }
    }
    return got;
  };
  for (const o of reqs) {
    const clauses = o.children.filter((c) => c.ast.k === 'clause');
    if (clauses.length === 0) continue;
    const nestedIn = o.owner && o.owner.ast.k === 'req' ? o.owner : undefined;
    const readers = nestedIn ? [o] : reqs.filter((r) => ref.isA(r, o));
    for (const cn of clauses) {
      const c = cn.ast as Clause;
      const push = (inst: Inst, keys: string[], generic: boolean, reqNode: Node, around?: Node): void => {
        // the assumptions of the requirement read: its own and those it inherits
        const assumes: { c: Clause; owner: Node; inst: Inst }[] = [];
        const seen = new Set<Node>();
        const gather = (n: Node, at: Inst): void => { if (seen.has(n)) return; seen.add(n); for (const ch of n.children) if (ch.ast.k === 'clause' && ch.ast.role === 'assume') assumes.push({ c: ch.ast, owner: n, inst: at }); ref.generals(n).forEach((g) => gather(g, at)); };
        gather(reqNode, inst);
        // A requirement in another is one of the constraints that have to hold where the assumptions of that do (`subrequirements :>
        // constraints` in the library's RequirementCheck, and its result `allTrue(assumptions()) implies allTrue(constraints())`).
        if (around !== undefined && inst.parent !== undefined) gather(around, inst.parent);
        let t: Told;
        try { t = truthOf(c, o, inst, assumes); } catch (e) { if (e instanceof NoSuchName) t = { truth: '-', why: 'name: ' + e.message }; else throw e; }
        let alone: { truth: Truth; noValue?: boolean };
        try { alone = truthOf(c, o, inst, []); } catch (e) { if (e instanceof NoSuchName) alone = { truth: '-' }; else throw e; }
        const everywhere = (t.truth === '-' || t.openAssume) && !t.why?.startsWith('name: ') ? over(c, o, inst, c.role === 'assume' ? [] : assumes) : undefined;
        // One in another that has no subject of its own names that of the one around it, by the name that has where it is read.
        const [from, to] = [(ref.subjectOf(o) ?? (nestedIn && ref.subjectOf(nestedIn)))?.name, (ref.subjectOf(reqNode) ?? (around && ref.subjectOf(around)))?.name];
        out.push({ owner: qname(o), expr: squashed(c.e), here: squashed(from !== undefined && to !== undefined ? renamed(c.e, from, to) : c.e), role: c.role, keys, generic, truth: t.truth, why: t.why, everywhere, alone: alone.truth, open: alone.truth === '-' ? (alone.noValue ? 'no value' : 'other') : undefined });
      };
      if (nestedIn) {
        // a nested requirement: read on its own, and in what satisfies the one around it
        push({ node: o, parent: { node: nestedIn } }, [], true, o);
        for (const r of reqs.filter((x) => ref.isA(x, nestedIn))) {
          // Of any part the one around it is of: its subject is what that says of it, and the values it has are those of its type.
          push({ node: o, parent: { node: r } }, [qname(r)], false, o, r);
          for (const a of apps.filter((x) => x.req === r)) {
            push({ node: o, parent: { node: r, bound: a.part } }, a.keys, false, o, r);
            // SysML 7.21.2: its subject is bound to that of the one around it "if a subject parameter is not explicitly declared";
            // one it declares itself, with no value, is bound to nothing.
            if (!o.children.some((x) => x.ast.k === 'subject')) push({ node: o, parent: { node: r, bound: a.part }, bound: a.part }, a.keys, false, o, r);
          }
          // Where the one around it is asked of each part, so is this: of the subject of that one.
          if (!o.children.some((x) => x.ast.k === 'subject')) for (const a of each.filter((x) => x.req === r)) {
            push({ node: o, parent: { node: r, bound: a.part }, bound: a.part }, a.keys, false, o, r);
            if (!a.must) out.at(-1)!.mayBeLeftOut = true;
          }
        }
        continue;
      }
      for (const r of readers) {
        push({ node: r }, r === o ? [] : [qname(r)], r === o, r);
        for (const a of apps.filter((x) => x.req === r)) push({ node: r, bound: a.part }, [...a.keys, qname(r)], false, r);
        for (const a of each.filter((x) => x.req === r)) { push({ node: r, bound: a.part }, a.keys, false, r); if (!a.must) out.at(-1)!.mayBeLeftOut = true; }
      }
    }
  }
  return out;
}
