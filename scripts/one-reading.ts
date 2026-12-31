/**
 * Does every part of the tool that reads a value read the same one? Over a list of models, the OMG's 252 examples in CI:
 *
 *   git clone --depth 1 https://github.com/Systems-Modeling/SysML-v2-Release   (EPL-2.0, not kept here)
 *   find SysML-v2-Release/sysml/src -name '*.sysml' | sort > files.txt
 *   npx tsx scripts/one-reading.ts files.txt            (PART=0 OF=4 for a quarter of them)
 *
 * Each model is read with the files it imports. The value of every feature is asked of the evaluator the checks use, the
 * tables, the solver, the measures, the unit report, what a run of each behaviour starts from, and the FMI export and
 * co-simulation; every constraint of the sweep, the numeric solver, the evaluations of a whole model and both proof
 * engines. Then one number of the model is written nested (`part :>> a { attribute :>> b = 7; }`) and as a path
 * (`attribute :>> a.b = 7;`), and every answer must be the same for the two.
 *
 * Exit 1 where two readers give two values, two engines answer true and false, or anything throws. That one of them says it
 * cannot tell is no difference: such rows are counted. Nor is a value the solver finds for a feature the model leaves open.
 */
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadModelText } from '../src/text/load';
import { pathValuesNested } from '../src/semantics/path-values';
import { evaluateFeatureValue, checkConstraints } from '../src/semantics/evaluate-model';
import { evaluateModel, executeModel, propagateBindings, runActionFlow, runStateMachine } from '../src/semantics/execute';
import { solve, evaluateMoEs, checkConstraintsNumeric } from '../src/semantics/solver';
import { boundApart, evaluateQuantity, quantityRefsIn, declaredFacetsOf } from '../src/semantics/units-eval';
import { defaultGivesWay, readsContradictedDefinition } from '../src/semantics/defining-equation';
import { unitReport } from '../src/api/analytics';
import { propagatedValue, propagateValues } from '../src/semantics/connectors';
import { effectiveFeatures, effectiveNameOf, redefinedClosure } from '../src/semantics/inheritance';
import { combinedScope, regionScope, seedStore, evalStr, machineRegion } from '../src/semantics/mc/config';
import { fmiVariablesOf } from '../src/interop/fmi/model-description';
import { sysmlBlockInstance } from '../src/interop/fmi/cosim';
import { verifyModel } from '../src/api/verification';
import type { Model, ElementRecord } from '../src/core/index';

const files = readFileSync(process.argv[2]!, 'utf8').trim().split('\n');
const src = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
const N = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`;
const un = (s: string) => s.replace(/^'|'$/g, '');
const quote = (s: string) => (/^[A-Za-z_]\w*$/.test(s) ? s : `'${s.replace(/'/g, "\\'")}'`);
const roots = new Map<string, string[]>();
for (const [f, t] of src) {
  const m = new RegExp(String.raw`^\s*(?:library\s+|standard\s+library\s+)?package\s+(?:<[^>]*>\s*)?(${N})`, 'm').exec(t);
  if (m) roots.set(un(m[1]!), [...(roots.get(un(m[1]!)) ?? []), f]);
}
const deps = (f: string, seen = new Set<string>([f])): Set<string> => {
  for (const m of src.get(f)!.matchAll(new RegExp(String.raw`\bimport\s+(?:all\s+)?(${N})::`, 'g'))) {
    const c = roots.get(un(m[1]!)) ?? [];
    const g = c.find((x) => dirname(x) === dirname(f)) ?? c[0];
    if (g && !seen.has(g)) { seen.add(g); deps(g, seen); }
  }
  return seen;
};
const P = Number(process.env.PART ?? 0), OF = Number(process.env.OF ?? 1);
interface Difference { f: string; n: string; q: string; got: string; ref: string; w: string; skip?: boolean }
const out: Difference[] = [];
const faults: { f: string; n: string; e?: string; slow?: number }[] = [];
let oneSided = 0, found = 0;
const time = new Map<string, number>();
const count = { models: 0, features: 0, valued: 0, compared: new Map<string, number>(), missing: new Map<string, number>(), constraints: 0, verdicts: 0, decided: 0, behaviours: 0, names: 0, blocks: 0, variants: 0, variantRows: 0, pathOpen: 0, variantFiles: new Set<string>() };
const bump = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const same = (a: unknown, b: unknown) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))) || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));
const word = (s: string) => (/^(satisfied|holds|proved|holds-at-values|holds-at-default)$/.test(s) ? 'T' : /^(violated|refuted)$/.test(s) ? 'F' : '-');
const short = (f: string) => f.split('/').slice(-2).join('/');

interface Row { n: string; key: string; v: unknown; id?: string; ref?: unknown }
type Verdicts = Map<string, [string, string][]>;

/** Every value and verdict of `m`. */
async function collect(m: Model, f: string): Promise<{ values: Row[]; verdicts: Verdicts; at: Map<string, string> }> {
  const rd = pathValuesNested(m);
  const values: Row[] = [];
  const done = (n: string, t: number) => {
    const d = performance.now() - t; bump(time, n, d);
    if (d > 60000) faults.push({ f: short(f), n, slow: Math.round(d) });
  };
  const T = <X,>(n: string, g: () => X, none: X): X => {
    const t = performance.now();
    try { return g(); } catch (e) { faults.push({ f: short(f), n, e: String((e as Error).stack ?? e).slice(0, 400) }); return none; } finally { done(n, t); }
  };
  const mine = (e: ElementRecord) => e.attrs.isLibrary !== true;
  const feats = m.all().filter((e) => mine(e) && e.eClass.endsWith('Usage'));
  const memo = new Map<string, unknown>();
  const ref = (id: string) => {
    if (!memo.has(id)) { const r = evaluateFeatureValue(rd, id); memo.set(id, 'value' in r ? r.value : undefined); }
    return memo.get(id);
  };
  T('reference', () => { for (const e of feats) ref(e.id); }, undefined);
  const has = (id: string) => rd.has(id) || m.has(id);
  const q = (id: string) => (rd.has(id) ? rd : m).qualifiedName(id);
  const readers: [string, () => Iterable<readonly [string, unknown]>][] = [
    ['reference', () => feats.map((e) => [e.id, ref(e.id)] as const).filter(([, v]) => v !== undefined)],
    ['feature-as-written', () => feats.flatMap((e) => { const r = evaluateFeatureValue(m, e.id); return 'value' in r ? [[e.id, r.value] as const] : []; })],
    // Asked before any table of this model is made, or it would answer from that.
    ['propagatedValue', () => feats.map((e) => [e.id, propagatedValue(m, e.id)] as const).filter(([, v]) => v !== undefined)],
    ['evaluateModel', () => evaluateModel(m).values],
    ['executeModel', () => executeModel(m).values],
    ['propagateValues', () => propagateValues(m)],
    ['propagateBindings', () => propagateBindings(m)],
    ['solve', () => solve(m).values],
    ['measures', () => evaluateMoEs(m).filter((x) => x.value !== null).map((x) => [x.id, x.value] as const)],
    ['units', () => unitReport(m).features.flatMap((x) => (x.value === null ? [] : [[x.element.id, x.value] as const]))],
    ['quantity', () => feats.flatMap((e) => { const x = defaultGivesWay(m, e) ? undefined : evaluateQuantity(m, e.id); return x ? [[e.id, x.magnitude] as const] : []; })],
  ];
  for (const [n, g] of readers) for (const [id, v] of T(n, g, [] as Iterable<readonly [string, unknown]>)) {
    const e = m.get(id);
    if (!has(id) || (e && !mine(e))) continue;
    values.push({ n, key: q(id), v, id, ref: ref(id) });
  }
  // A behaviour: what each name reads as at the start of its run, against the feature the name means there.
  const behaviours = m.all().filter((e) => mine(e) && /^(Action|State|ExhibitState|PerformAction|Calculation|UseCase|AnalysisCase|VerificationCase)(Usage|Definition)$/.test(e.eClass));
  count.behaviours += behaviours.length;
  for (const b of behaviours) T('behaviour', () => {
    const el = rd.get(b.id)!;
    const machine = /State/.test(el.eClass);
    const plain = combinedScope(rd, el);
    const scope = machine ? regionScope(rd, el.id) : plain;
    const names = new Set<string>();
    for (const o of [el.id, el.ownerId]) if (o) for (const x of effectiveFeatures(rd, o)) { const k = effectiveNameOf(rd, x); if (k && mine(x)) names.add(k); }
    for (const d of rd.descendants(el.id)) for (const k of ['value', 'expression', 'condition', 'guard', 'until', 'collection', 'from', 'to']) if (typeof d.attrs[k] === 'string') for (const x of quantityRefsIn(d.attrs[k] as string) ?? []) names.add(x);
    const store = new Map<string, unknown>();
    seedStore(rd, el, store, undefined, machine ? machineRegion(rd, el.id) : undefined);
    for (const k of new Set([...names, ...store.keys()])) {
      count.names++;
      for (const [n, s] of [['combinedScope', plain], ['regionScope', scope]] as const) {
        if (n === 'regionScope' && !machine) continue;
        const ft = s.feature(k); const v = s(k);
        if (v !== undefined && ft && mine(ft)) values.push({ n, key: `${q(el.id)} :: ${k}`, v, id: ft.id, ref: ref(ft.id) });
      }
      const ft = scope.feature(k) ?? scope.inside(k);
      if (!ft || !mine(ft)) continue;
      const v = evalStr(quote(k).includes("'") && !k.includes('.') ? quote(k) : k, store, scope, k);
      if (v !== undefined) values.push({ n: 'run-start', key: `${q(el.id)} :: ${k}`, v, id: ft.id, ref: ref(ft.id) });
    }
  }, undefined);
  for (const b of behaviours) {
    if (/State/.test(b.eClass)) T('runStateMachine', () => runStateMachine(m, b.id, []), undefined);
    else T('runActionFlow', () => runActionFlow(m, b.id, { maxSteps: 2000 }), undefined);
  }
  // An FMU of every definition or usage with attributes of its own.
  for (const b of m.all()) {
    if (!mine(b) || !/^(Part|Item|Constraint|Calculation|Port)(Definition|Usage)$/.test(b.eClass) || !effectiveFeatures(m, b.id).some((c) => c.eClass === 'AttributeUsage' && mine(c))) continue;
    count.blocks++;
    // What the block inherits is asked for as it is in the block: in what the block is of, it may be another, or open.
    const there = combinedScope(rd, rd.get(b.id) ?? b);
    const inBlock = (id: string) => {
      const g = m.get(id);
      const k = g === undefined || g.ownerId === b.id ? undefined : effectiveNameOf(m, g);
      return k === undefined ? ref(id) : there(k);
    };
    for (const x of T('fmi', () => fmiVariablesOf(m, b.id), [])) {
      if (x.start === undefined || x.startDefaulted || x.startWithheld) continue;
      const v = x.type === 'String' ? x.start : x.type === 'Boolean' ? x.start === 'true' : Number(x.start);
      values.push({ n: 'fmi', key: q(b.id) + '::' + x.name, v, id: x.featureId, ref: inBlock(x.featureId) });
    }
    T('fmi-cosim', () => {
      const i = sysmlBlockInstance(m, b.id);
      i.initialize();
      if (i.converged?.() === false) return;
      for (const x of i.variables) { const v = i.getReal(x.valueReference); if (!Number.isNaN(v)) values.push({ n: 'fmi-cosim', key: q(b.id) + '::' + x.name, v, id: x.featureId, ref: inBlock(x.featureId) }); }
    }, undefined);
  }
  const rows = (g: () => any[]) => () => g().map((c) => [c.id ?? c.constraintId, word(c.result ?? c.status)] as [string, string]);
  const V: [string, [string, string][]][] = [
    ['sweep', T('sweep', rows(() => checkConstraints(rd)), [])],
    ['numeric', T('numeric', rows(() => checkConstraintsNumeric(m)), [])],
    ['evaluateModel', T('evaluateModel-c', rows(() => evaluateModel(m).constraints), [])],
    ['executeModel', T('executeModel-c', rows(() => executeModel(m).constraints), [])],
  ];
  for (const e of ['smt', 'literal'] as const) {
    const t = performance.now();
    try {
      const res = (await verifyModel(m, { engine: e })).results as any[];
      const many = new Map<string, number>(); for (const r of res) bump(many, r.clause.id);
      const nth = new Map<string, number>();
      V.push(['verify-' + e, res.map((r) => { bump(nth, r.clause.id); if (word(r.claim) === '-') bump(count.missing, 'verify-' + e + ' ' + r.claim + ' ' + (r.code ?? '')); return [r.clause.id + (many.get(r.clause.id)! > 1 ? ` in ${r.requirement?.qualifiedName ?? ''} ${nth.get(r.clause.id)}` : ''), word(r.claim)] as [string, string]; })]);
    } catch (x) { faults.push({ f: short(f), n: 'verify-' + e, e: String((x as Error).stack ?? x).slice(0, 400) }); }
    done('verify-' + e, t);
  }
  // A place that only the reading has is called by those it is made of (`a::at::b::c`), and one of the reading alone by `?`.
  const named = (at: string) => at.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (x) => (has(x) ? q(x) : '?'));
  const verdicts: Verdicts = new Map(); const at = new Map<string, string>();
  for (const [n, rs] of V) for (const [id, v] of rs) {
    const bare = id.split(' in ')[0]!;
    // `clause@context/through/through`: the ids are of this loading, the names are not.
    const inst = /^(.+)@([-\w:/]+)$/.exec(bare);
    const k = (has(bare) ? q(bare) + id.slice(bare.length) : inst && has(inst[1]!) ? q(inst[1]!) + ' @ ' + inst[2]!.split('/').map((at) => (has(at) ? q(at) : named(at))).join('/') : named(id)) + '#' + bare;
    at.set(k, bare); verdicts.set(k, [...(verdicts.get(k) ?? []), [n, v]]);
  }
  return { values, verdicts, at };
}

/** Where a definition's part has an attribute without a value, those an expression names first. */
function places(m: Model, limit: number): { host: string; step: string; leaf: string; unit?: string; score: number; kw: string }[] {
  const texts = m.all().filter((e) => e.attrs.isLibrary !== true).flatMap((e) => ['value', 'expression', 'condition', 'guard'].map((k) => e.attrs[k]).filter((x): x is string => typeof x === 'string')).join('\n');
  const found = new Map<string, { host: string; step: string; leaf: string; unit?: string; score: number; kw: string }>();
  for (const d of m.all()) {
    if (d.attrs.isLibrary === true || !/^(Part|Item)Definition$/.test(d.eClass) || !d.declaredName || /[«»]/.test(m.qualifiedName(d.id))) continue;
    const host = [d, ...m.ancestors(d.id)].reverse().filter((x) => x.declaredName).map((x) => quote(x.declaredName!)).join('::');
    for (const p of effectiveFeatures(m, d.id)) {
      const pn = effectiveNameOf(m, p);
      if (!pn || !/^(Part|Item|Port)Usage$/.test(p.eClass) || p.attrs.isLibrary === true) continue;
      for (const b of effectiveFeatures(m, p.id)) {
        const bn = effectiveNameOf(m, b);
        if (!bn || b.eClass !== 'AttributeUsage' || b.attrs.isLibrary === true || [b, ...redefinedClosure(m, b)].some((g) => g.attrs.value !== undefined || g.attrs.expression !== undefined) || /String|Boolean/.test(String(b.attrs.type ?? ''))) continue;
        const unit = declaredFacetsOf(m, b.id).unit;
        const score = (texts.includes(`${pn}.${bn}`) ? 4 : 0) + (new RegExp(`\\b${bn.replace(/\W/g, '.')}\\b`).test(texts) ? 2 : 0) + (/^\[?1\]?$|^$/.test(String(p.attrs.multiplicity ?? '')) ? 1 : 0);
        const k = `${pn}.${bn}`;
        if ((found.get(k)?.score ?? -1) < score) found.set(k, { host, step: quote(pn), leaf: quote(bn), unit, score, kw: p.eClass.replace('Usage', '').toLowerCase() });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

/** `text` with one nested redefinition of a number it already has written as a path instead. */
function* rewritten(text: string): Generator<[string, string]> {
  const re = new RegExp(String.raw`\b(part|item|port)\s+(?::>>|redefines)\s+(${N})\s*\{([^{}]*)\}`, 'g');
  const lf = new RegExp(String.raw`(?:attribute\s+)?(?::>>|redefines)\s*(${N})\s*=\s*(-?[\d.]+(?:[eE][-+]?\d+)?\s*(?:\[[^\]]*\])?)\s*;`);
  for (const m of text.matchAll(re)) {
    const leaf = lf.exec(m[3]!);
    if (!leaf) continue;
    yield [text, `${text.slice(0, m.index)}${m[1]} :>> ${m[2]} {${m[3]!.replace(leaf[0], '')}}\n attribute :>> ${m[2]}.${leaf[1]} = ${leaf[2]};${text.slice(m.index! + m[0].length)}`];
  }
}

const LEAFISH = /«(?:\w*)»$/;
async function compareForms(f: string, a: string, b: string, what: string, leaf: string): Promise<void> {
  const ma = (await loadModelText(a)).model!, mb = (await loadModelText(b)).model!;
  count.variants++; count.variantFiles.add(f);
  const x = await collect(ma, f + ' nested'), y = await collect(mb, f + ' path');
  if (pathValuesNested(mb) === mb) faults.push({ f: short(f), n: 'variant', e: `the path form was not read as one: ${what}` });
  // The step and the leaf have no place of their own in the path form as written: differences there are kept apart (`skip`).
  // The path stands where it was written, and redefines nothing in the reading: it was not followed.
  const readB = pathValuesNested(mb);
  const isOpen = mb.all().some((r) => r.eClass === 'Redefinition' && typeof r.attrs.chain === 'string' && r.source?.[0] !== undefined && readB.get(r.source[0])?.ownerId === mb.get(r.source[0])?.ownerId && !readB.relationshipsFrom(r.source[0]).some((x) => x.eClass === 'Redefinition'));
  const anon = (k: string) => k.replace(/«\w+»/g, '«»');
  const bag = (r: Row[]) => { const o = new Map<string, string[]>(); for (const i of r) { const k = i.n + '|' + anon(i.key); o.set(k, [...(o.get(k) ?? []), typeof i.v === 'number' ? i.v.toPrecision(9) : String(i.v)]); } return o; };
  const p = bag(x.values), r = bag(y.values);
  for (const k of new Set([...p.keys(), ...r.keys()])) {
    count.variantRows++;
    const u = (p.get(k) ?? []).sort().join(','), v = (r.get(k) ?? []).sort().join(',');
    // A path this tool does not follow leaves the value open: the block then states less than in the nested form, and nothing else.
    const less = /^fmi/.test(k) && (() => { const left = [...(p.get(k) ?? [])]; return (r.get(k) ?? []).every((z) => { const at = left.indexOf(z); if (at >= 0) left.splice(at, 1); return at >= 0; }); })();
    if (u !== v && less && isOpen) { count.pathOpen++; continue; }
    if (u !== v) out.push({ f: short(f), n: 'FORMS ' + k.split('|')[0], q: k.split('|')[1], got: 'path ' + (v || '-'), ref: 'nested ' + (u || '-'), w: what, skip: LEAFISH.test(k) || (leaf !== '' && k.endsWith('::' + leaf)) });
  }
  const vb = (vs: Verdicts) => { const o = new Map<string, string[]>(); for (const [k, w] of vs) { const kk = anon(k.split('#')[0]!); o.set(kk, [...(o.get(kk) ?? []), w.map((z) => z.join('=')).join(' ')].sort()); } return o; };
  const s = vb(x.verdicts), t = vb(y.verdicts);
  for (const k of new Set([...s.keys(), ...t.keys()])) {
    count.variantRows++;
    const u = (s.get(k) ?? []).join(' ; '), v = (t.get(k) ?? []).join(' ; ');
    if (u !== v) out.push({ f: short(f), n: 'FORMS VERDICT', q: k, got: 'path ' + v, ref: 'nested ' + u, w: what });
  }
}

/** Does the model say something of `id` that leaves it without a value (units that disagree, two values for it)? Else it is open. */
function refused(m: Model, id: string): boolean {
  const f = m.get(id);
  return f !== undefined && ((f.attrs.value !== undefined && !defaultGivesWay(m, f)) || readsContradictedDefinition(m, id) || boundApart(m, id, new Map()));
}

// The first load of the solver, on a busy machine, is not a model's time.
await verifyModel((await loadModelText('package P { attribute x = 1; requirement r { require constraint { x > 0 } } }')).model!, { engine: 'smt' });
for (const [i, f] of files.entries()) {
  if (i % OF !== P) continue;
  const order = [...deps(f)].reverse();
  const text = order.map((x) => src.get(x)!).join('\n');
  let m: Model;
  try { m = (await loadModelText(text)).model!; if (!m) throw new Error('no model'); } catch (e) { faults.push({ f: short(f), n: 'load', e: String(e).slice(0, 200) }); continue; }
  count.models++;
  const { values, verdicts, at } = await collect(m, f);
  count.features += m.all().filter((e) => e.attrs.isLibrary !== true && e.eClass.endsWith('Usage')).length;
  count.valued += values.filter((r) => r.n === 'reference').length;
  const read = pathValuesNested(m);
  for (const r of values) {
    bump(count.compared, r.n);
    if (same(r.ref, r.v)) continue;
    if (r.ref === undefined && r.n === 'solve' && !refused(read, r.id!)) { found++; continue; }
    const e = read.get(r.id!) ?? m.get(r.id!)!;
    out.push({ f: short(f), n: r.n, q: r.key, got: String(r.v).slice(0, 60), ref: r.ref === undefined ? 'none' : String(r.ref).slice(0, 60), w: String(e.attrs.value ?? e.attrs.expression ?? '').slice(0, 80) });
  }
  count.constraints += verdicts.size;
  for (const [k, row] of verdicts) {
    count.verdicts += row.length;
    const d = new Set(row.map(([, v]) => v).filter((v) => v !== '-'));
    if (d.size) count.decided++;
    if (d.size === 1 && row.some(([, v]) => v === '-')) oneSided++;
    if (d.size > 1) out.push({ f: short(f), n: 'verdict', q: k.split('#')[0]!, got: row.map((x) => x.join('=')).join(' '), ref: '', w: String(m.get(at.get(k)!)?.attrs.expression ?? '') });
  }
  const rest = order.filter((x) => x !== f).map((x) => src.get(x)!).join('\n');
  let k = 0;
  for (const [a, b] of rewritten(src.get(f)!)) { if (k++ >= 3) break; await compareForms(f, rest + '\n' + a, rest + '\n' + b, 'rewritten #' + k, ''); }
  for (const p of places(m, 2)) {
    const v = `7${p.unit ? ` [${p.unit}]` : ''}`;
    const w = (body: string) => `${text}\npackage VariantOfForms { part v0 : ${p.host} { ${body} } }`;
    await compareForms(f, w(`${p.kw} :>> ${p.step} { attribute :>> ${p.leaf} = ${v}; }`), w(`attribute :>> ${p.step}.${p.leaf} = ${v};`), `${p.host} { ${p.step}.${p.leaf} = ${v} }`, un(p.leaf));
  }
}
const wrong = out.filter((d) => d.skip !== true);
console.log(`${count.models} models, ${count.features} features (${count.valued} with a value), ${count.behaviours} behaviours, ${count.blocks} FMI blocks, ${count.constraints} constraints (${count.decided} decided)`);
console.log(`values compared: ${[...count.compared].filter(([n]) => n !== 'reference').map(([n, c]) => `${n} ${c}`).join(', ')}`);
console.log(`nested against path: ${count.variants} pairs of ${count.variantFiles.size} models, ${count.variantRows} answers, ${count.pathOpen} given only in the nested form`);
console.log(`one engine decides and another cannot: ${oneSided}; values the solver finds for open features: ${found}`);
for (const d of wrong) console.log(`DIFFERS ${d.f} | ${d.q} | ${d.n} ${d.got} | ${d.ref} | ${d.w}`);
for (const f of faults) console.log(`FAULT ${f.f} | ${f.n} | ${f.e ?? `${f.slow} ms`}`);
console.log(`${wrong.length} differences, ${faults.length} faults`);
// How long a model takes is said, not failed: it is the machine's too.
process.exit(wrong.length > 0 || faults.some((f) => f.e !== undefined) ? 1 : 0);
