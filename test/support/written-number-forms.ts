/** Pairs of written numbers (./independent/written-numbers) put into every place a number stands in, and what each reader says of them. */
import { Model } from '../../src/core';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, consistencyReport, refinementReport, verifyModel } from '../../src/api/verification';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import { serializeUserModelSignals } from '../../src/text/health';
import { loadModelText } from '../../src/text/load';
import { holds, order, RELATIONS, type Pair, type Relation } from './independent/written-numbers';
import { askAction, askMachine } from './one-reading';

const truth = (word: string): boolean | undefined => (/^(satisfied|proved|holds-at-values|holds-at-default|consistent|refined)$/.test(word) ? true : /^(violated|refuted|inconsistent|not-refined)$/.test(word) ? false : undefined);

const load = async (body: string): Promise<Model> => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; private import ISQ::*; private import SI::*;\n${body}\n}`, { fileName: 'm.sysml' });
  const errors = (report?.diagnostics ?? []).filter((d) => d.severity === 'error');
  if (!model || errors.length > 0) throw new Error(`does not load: ${errors.map((e) => e.message).join('; ')}\n${body}`);
  return model;
};

/** `n` with its power of ten changed by `by`: 1234.5 [m] is 1234.5e-3 [km]. */
const times = (n: string, by: number): string => {
  const [m, e = '0'] = n.split('e') as [string, string?];
  return `${m}e${Number(e) + by}`;
};

/** Each relation of `a` and `b`, in every place; the constraint `cN` stands for the N-th line. */
function forms({ a, b }: Pair, k: number): { text: string; asks: [relation: string, op: Relation][] } {
  const asks: [string, Relation][] = [];
  const each = (left: string, right: string, ops: readonly Relation[] = RELATIONS): void => ops.forEach((op) => asks.push([`${left} ${op} ${right}`, op]));
  const few = [RELATIONS[k % 6]!, RELATIONS[(k + 3) % 6]!];
  each(`v${k}`, b);
  each(`v${k}`, `w${k}`);
  each(a, b, few);
  each(`d${k}.q`, b, few);
  each(`e${k}.q`, b, few);
  each(`m${k}`, `${b} [m]`);
  each(`m${k}`, `${times(b, -3)} [km]`, few);
  each(`n${k}`, `${b} [m]`, few);
  each(`v${k} - ${b}`, '0.0', few);
  each(`v${k} * 2.0`, `${b} + ${b}`, few);
  each(`x${k}`, b, few);
  each(`l${k}`, b, few);
  each(`L${k}::lo`, b, few);
  each(`(-v${k})`, `-${b}`, ['==', '!=']);
  each(`(if v${k} < ${b} ? -1.0 else if v${k} > ${b} ? 1.0 else 0.0)`, '0.0', few);
  const text = `attribute v${k} : Real = ${a}; attribute w${k} : Real = ${b}; attribute x${k} : Real = v${k} * 1.0;
    part def D${k} { attribute q : Real default = ${a}; } part d${k} : D${k}; part def E${k} { attribute q : Real default = 0.0; } part e${k} : E${k} { attribute :>> q = ${a}; }
    attribute m${k} : LengthValue = ${a} [m]; attribute n${k} : LengthValue = ${times(a, -3)} [km]; enum def L${k} :> Real { lo = ${a}; } attribute l${k} : L${k} = ${a};`;
  return { text, asks };
}

export interface Compared { answers: number; wrong: string[]; undecided: string[] }

export async function compared(pairs: readonly Pair[]): Promise<Compared> {
  const out: Compared = { answers: 0, wrong: [], undecided: [] };
  const say = (what: string, got: boolean | undefined, right: boolean): void => {
    if (got === undefined) out.undecided.push(what);
    else {
      out.answers++;
      if (got !== right) out.wrong.push(`${what}: ${got}`);
    }
  };

  const right = new Map<string, { relation: string; is: boolean }>();
  let text = '';
  pairs.forEach((p, k) => {
    const f = forms(p, k);
    text += `${f.text}\n`;
    f.asks.forEach(([relation, op], i) => {
      right.set(`P::c${k}_${i}`, { relation: `${relation} (${p.a}, ${p.b})`, is: holds(p.a, op, p.b) });
      text += `constraint c${k}_${i} { ${relation} }\n`;
    });
    for (const [i, op] of RELATIONS.entries()) {
      right.set(`P::r${k}_${i}::`, { relation: `require lim ${op} ${p.b} (${p.a})`, is: holds(p.a, op, p.b) });
      text += `requirement r${k}_${i} { attribute lim : Real = ${p.a}; subject s : D${k}; require constraint { ${i % 2 === 0 ? 'lim' : 's.q'} ${op} ${p.b} } } satisfy r${k}_${i} by d${k};\n`;
    }
  });
  const written = await load(text);
  // Saved and opened again, as a text and as the file of the application.
  const saved = (await loadModelText(serializeUserModelSignals(written).text, { fileName: 'm.sysml' })).model!;
  const kept = Model.fromJSON(JSON.parse(JSON.stringify(written.toJSON())));
  const find = (name: string): { relation: string; is: boolean } | undefined => right.get(name) ?? right.get(name.replace(/(::r\d+_\d+::).*$/, '$1'));
  for (const [how, model] of [['', written], [' saved', saved], [' kept', kept]] as const) {
    const seen = new Set<string>();
    const put = (reader: string, name: string, word: string): void => {
      const r = find(name);
      if (r === undefined) return;
      seen.add(`${reader} ${name}`);
      // Of a requirement's own clause at the type the check may say nothing: its rows are those of the parts.
      say(`${reader}${how}: ${r.relation}`, truth(word), r.is);
    };
    for (const c of new ModelApi(model).checkConstraints()) put('check', model.qualifiedName(c.id), c.result);
    for (const c of checkConstraintsNumeric(model)) put('numeric', model.qualifiedName(c.id.split('@')[0]!), c.result);
    // The proofs of the model that was kept are those of the one that was written: the check has asked it for its numbers.
    for (const engine of how === ' kept' ? ([] as const) : (['smt', 'literal'] as const)) for (const r of (await verifyModel(model, { engine })).results) put(engine, r.clause.qualifiedName, r.claim);
    for (const reader of ['check', ...(how === ' kept' ? [] : ['smt', 'literal'])]) for (const name of right.keys()) if (name.startsWith('P::c') && !seen.has(`${reader} ${name}`)) out.wrong.push(`${reader}${how} has no row for ${name}`);
  }

  for (const { a, b } of pairs) {
    const of = `(${a}, ${b})`;
    // Is there a load of at most a and at least b?
    const free = `part def A { attribute load : Real; attribute lim : Real = ${a}; assert constraint { load <= lim } } requirement def R { subject s : A; require constraint { s.load >= ${b} } } part p : A; requirement r : R; satisfy r by p;`;
    const given = `part def A { attribute load : Real; assert constraint { load <= ${a} } } requirement def R { subject s : A; attribute need : Real = ${b}; require constraint { s.load >= need } } part p : A; requirement r : R; satisfy r by p;`;
    for (const [i, body] of [free, given].entries()) {
      const g = (await consistencyReport(await load(body), { withValues: true })).groups;
      say(`consistency ${i} ${of}`, g.length === 0 ? undefined : g.some((x) => x.outcome === 'inconsistent') ? false : g.every((x) => x.outcome === 'consistent') ? true : undefined, holds(a, '>=', b));
    }
    // The least of the two limits is the greatest load, by every digit of it.
    const m = await load(`part def A { attribute load : Real; attribute lim : Real = ${a}; assert constraint { load <= lim } assert constraint { load <= ${b} } assert constraint { load >= 0.0 } }`);
    const top = (await boundsReport(m, { measure: 'P::A::load', sense: 'max' })).bounds[0]!;
    const [num, den = '1'] = top.term.replace(/[()/]/g, ' ').trim().split(/\s+/).map((x) => x.replace(/\.0$/, ''));
    const least = holds(a, '<=', b) ? a : b;
    say(`bounds ${of} ${top.term}`, top.outcome !== 'optimum' || !/^\d+$/.test(num!) ? undefined : order(times(least, 0), fraction(num!, den)) === 0, true);
    // A part that promises at most a is one of at most b where a <= b.
    const parts = `part def C { attribute x : Real; } part def S { part c : C; } requirement def Top { subject s : S; require constraint { s.c.x <= ${b} } } requirement def Low { subject c : C; attribute lim : Real = ${a}; require constraint { c.x <= lim } } satisfy Top by S; satisfy Low by S::c;`;
    say(`refine ${of}`, truth((await refinementReport(await load(parts), {})).groups[0]?.outcome ?? '-'), holds(a, '<=', b));
    // The search keeps to a tolerance, and says so: only two that are further apart are told.
    const o = await load(`attribute z : Real; attribute y : Real = z + ${a}; attribute lim : Real = ${a}; constraint { lim <= ${b} }`);
    const id = (n: string): string => new ModelApi(o).byName(`P::${n}`)!.id;
    const best = new ModelApi(o).optimize(id('y'), [id('z')], { bounds: { [id('z')]: [0, 1] }, constraints: true }).feasible;
    if (order(a, b) !== 0 && Math.abs(Number(a) - Number(b)) <= 1e-6 * Math.max(1, Number(a))) out.answers++;
    else say(`optimize ${of}`, best, holds(a, '<=', b));
    // A run: a guard over a stated value, and over one it was given.
    for (const op of [RELATIONS[out.answers % 6]!, '<='] as const) {
      const is = holds(a, op, b);
      const said = {
        ...(await askAction({ name: '', truth: '-', holds: `attribute t : Real = ${a}; attribute x : Real := 0.0;`, does: `assign x := ${a}; then`, relation: `x ${op} ${b}` })),
        ...(await askMachine({ name: '', truth: '-', holds: `attribute t : Real = ${a}; attribute x : Real := 0.0;`, does: `do assign x := t`, relation: `x ${op} ${b}` })),
      };
      const stated = await askMachine({ name: '', truth: '-', holds: `attribute t : Real = ${a}; attribute lim : Real = ${b};`, relation: `t ${op} lim` });
      for (const [surface, t] of [...Object.entries(said), ...Object.entries(stated).map(([s, x]) => [`${s} stated`, x] as const)]) say(`run ${surface} ${a} ${op} ${b}`, t === '-' ? undefined : t === 'T', is);
    }
  }
  return out;
}

/** `num / den`, a power of two and five below, as a decimal. */
function fraction(num: string, den: string): string {
  const d = BigInt(den);
  let [n, places] = [BigInt(num), 0];
  while (n % d !== 0n && places < 400) [n, places] = [n * 10n, places + 1];
  return n % d === 0n ? `${n / d}e-${places}` : '0';
}
