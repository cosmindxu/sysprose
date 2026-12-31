/**
 * One model on the four surfaces (the check, the literal engine, the numeric surface, z3), with what the invariants of
 * "per-instance readings" in `test/integration/verification.differential.test.ts` compare. The table there has hundreds of
 * models, each read apart from the others: run one after another they took twenty minutes of a suite that waited for them,
 * so `surfacesOfAll` shares them among processes (`four-surfaces.child.ts`). Each has a solver of its own.
 */
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import type { ElementId, ElementRecord, Model } from '@core/index';
import { fmiVariablesOf } from '@interop/index';
import { verifyModel, type ObligationVerdict } from '@api/index';
import { anchorFor, checkConstraints, withEveryInstanceJudged, type ConstraintCheck, type SpecialisationInstance } from '@semantics/evaluate-model';
import { contradictedDefinitions, readsContradictedDefinition, sharedDefinitions } from '@semantics/defining-equation';
import { askedChecks, askedReading } from '@semantics/asked-of';
import { effectiveQualifiedName } from '@semantics/inheritance';
import { obligationsOf } from '@semantics/obligations';
import { checkConstraintsNumeric, evaluateMoEs } from '@semantics/solver';
import { resolveUnit } from '@semantics/units';
import { elementsBack, pathValuesNested, writtenContext } from '@semantics/path-values';
import { loadModelText } from '@text/load';

export type Letter = 'T' | 'F' | '?' | 'X' | 'V' | 'U' | 't' | '-';
export type Ref = 'T' | 'F' | '?' | '-' | null;
/** One row as the four surfaces filed it. */
export interface SurfaceRow {
  /** check / literal / numeric / SMT. */
  verdicts: [Letter, Letter, Letter, Letter];
  /** Every element id a surface filed the row under. */
  ids: Set<string>;
  /** Why each abstaining surface abstained, by surface. */
  why: [string, string, string, string];
  /** I6: each printed witness that is not the value compared. */
  witness: string[];
  /** I6: each witness printed with no value (recorded, not compared). */
  unprinted: string[];
}
export const SURFACES = ['check', 'literal', 'numeric', 'smt'] as const;
const POINT: Record<string, Letter> = { satisfied: 'T', violated: 'F', unknown: '?' };
const engineLetter = (r: ObligationVerdict): Letter =>
  r.claim === 'proved' || r.claim === 'holds-at-values' || r.claim === 'holds-at-default'
    ? 'T'
    : r.claim === 'refuted'
      ? 'F'
      : r.claim === 'vacuous'
        ? 'V'
        : r.code === 'verification/inconsistent-axioms'
          ? 'X'
          : r.code === 'verification/unsupported-construct'
            ? 'U'
            : '?';
export const decided = (l: Letter) => l === 'T' || l === 'F';
/** I8: per probe, each verify name an engine filed both proved and refuted (`literal: R in I`). */
const bothWays = new Map<string, string[]>();
/** I9: per probe, each verify name an engine filed more than once, with its letters. */
const twice = new Map<string, string[]>();
/** I10: per probe, each row literal or SMT refutes that `sysml-check --strict` names in no warning. */
const unreported = new Map<string, string[]>();
/** I11: per probe, each check row the shared reading gives otherwise than the instance's own reading. */
const unshared = new Map<string, string[]>();
/** I12: per probe, each row of a relation's verbatim copy that differs from the relation's own. */
const copied = new Map<string, string[]>();
/** I12: the relations each probe's copy run compared, so the invariant is not vacuous. */
let copiedRelationsN = 0;
/** I15: per probe, each exported value of a feature two asserted equations give two values. */
const exported = new Map<string, string[]>();
/** I15: the features whose exported values were read, so the invariant is not vacuous. */
let exportedFeaturesN = 0;

/**
 * I15 (text-order S2): the FMI `start` of a feature two asserted equations give two values, or one tied to such a
 * feature (`readsContradictedDefinition`), is the type's default for a parameter or input and none for a local, and
 * its value as a measure of effectiveness (the feature flagged one, in a copy of the model) is none: the first
 * equation written is no value the model states, and it turned on the order of the text. A value written as a
 * number or a Boolean reads no equation and is not read here.
 */
function exportedValues(m: Model, pkg: string): void {
  if (contradictedDefinitions(m).sets.length === 0) return;
  const written = (f: ElementRecord) => typeof f.attrs.value === 'number' || typeof f.attrs.value === 'boolean';
  const features = m
    .all()
    .filter(
      (f) =>
        f.eClass === 'AttributeUsage' && f.attrs.isLibrary !== true && f.ownerId != null && !written(f) && readsContradictedDefinition(m, f.id),
    );
  const out: string[] = [];
  for (const owner of new Set(features.map((f) => f.ownerId!))) {
    const kind = m.get(owner)?.eClass;
    if (kind !== 'PartDefinition' && kind !== 'PartUsage') continue;
    for (const v of fmiVariablesOf(m, owner)) {
      if (!features.some((f) => f.id === v.featureId)) continue;
      exportedFeaturesN++;
      const none = v.causality === 'parameter' || v.causality === 'input' ? (v.type === 'Boolean' ? 'false' : v.type === 'String' ? '' : '0') : undefined;
      if (v.start !== none) out.push(`${m.qualifiedName(v.featureId)}: FMI start ${v.start ?? 'none'}, want ${none ?? 'none'}`);
    }
  }
  const flagged = m.clone();
  for (const f of features) flagged.setAttrs(f.id, { isMoe: true });
  for (const r of evaluateMoEs(flagged)) {
    if (r.value !== null && features.some((f) => f.id === r.id)) out.push(`${m.qualifiedName(r.id)}: measure value ${r.value}, want none`);
  }
  if (out.length > 0) exported.set(pkg, out);
}

/**
 * I12: `text` with every one-line relation `constraint c { … }` (not an `assert`, `assume` or `require`)
 * followed by its verbatim copy `constraint c__dup { … }`, checked: each copy's rows must be its
 * relation's — the verdict, the abstention and the values read, per context and instance.
 */
async function copiedRows(text: string, pkg: string): Promise<void> {
  let any = false;
  const copy = text.replace(
    /(^|[^\w])(constraint\s+)([A-Za-z_]\w*)(\s*\{)([^{}\n]*)(\})/g,
    (all, before: string, kw: string, name: string, open: string, body: string, close: string, at: number, whole: string) => {
      if (/\b(?:assert|assume|require)\s+(?:not\s+)?$/.test(whole.slice(Math.max(0, at - 16), at + before.length))) return all;
      // One the model names elsewhere (a redefinition `constraint :>> c2 { … }` in q2) is read otherwise there.
      if ((whole.match(new RegExp(`\\b${name}\\b`, 'g')) ?? []).length > 1) return all;
      any = true;
      return `${all} ${kw}${name}__dup${open}${body}${close}`;
    },
  );
  if (!any) return;
  const { model: m } = await loadModelText(copy, { fileName: `${pkg}-copy.sysml` });
  if (!m) throw new Error(`${pkg}'s copy produced no model`);
  const qn = (id: string) => m.qualifiedName(id as ElementId) || id;
  const checks = checkConstraints(pathValuesNested(m));
  const byName = new Map(checks.map((c) => [qn(c.id), c]));
  const where = (i: SpecialisationInstance) => `${i.generic ? 'own ' : ''}${(i as { instance?: string }).instance ?? qn(i.contextId)}`;
  const sig = (i: SpecialisationInstance) =>
    `${i.result} ${i.abstention ?? ''} ${JSON.stringify((i.reads ?? []).map((r) => [r.path, r.value]))}`;
  const out: string[] = [];
  for (const [name, c] of byName) {
    const d = byName.get(`${name}__dup`);
    if (name.endsWith('__dup') || d === undefined) continue;
    copiedRelationsN++;
    if (c.result !== d.result) out.push(`${name}: ${c.result}, its copy ${d.result}`);
    const theirs = new Map((d.instances ?? []).map((i) => [where(i), i]));
    for (const i of c.instances ?? []) {
      const j = theirs.get(where(i));
      if (j === undefined) out.push(`${name} in ${where(i)}: no row of the copy`);
      else if (sig(i) !== sig(j)) out.push(`${name} in ${where(i)}: ${sig(i)}, its copy ${sig(j)}`);
    }
  }
  if (out.length > 0) copied.set(pkg, out);
}

/** Every row of a model on the four surfaces, by qualified name (`R in C` for a context's reading). */
export async function fourSurfaces(text: string, pkg: string): Promise<Map<string, SurfaceRow>> {
  // The model, and the report `sysml-check --strict` prints for the same text (I10).
  const { model: m, report } = await loadModelText(text, { fileName: `${pkg}.sysml`, strict: true });
  if (!m) throw new Error(`${pkg} produced no model`);
  // A `satisfy` of a type is asked of each part of it: a context the questions alone have, named by that part as `verify` names it.
  const asked = askedReading(m);
  // A part the prepared reading writes again is of no question: it is there whoever asks.
  const reading = pathValuesNested(m);
  const isOfQuestion = (id: string): boolean => !m.has(id as ElementId) && !reading.has(id as ElementId) && asked.has(id as ElementId);
  const qn = (id: string) => (isOfQuestion(id) ? sharedDefinitions(asked).contextName(id as ElementId) : m.qualifiedName(id as ElementId) || id);
  const key = (id: string) => {
    const [base, ctx] = id.split('@');
    return ctx === undefined ? qn(base!) : `${qn(base!)} in ${qn(ctx)}`;
  };
  // A group's generic row is named `{Rel} in {U} ({D}'s own)` on the verify
  // surface; the other surfaces file it `{Rel} in {U}` (its id is `${id}@${U}`).
  // Strip the suffix so one row is one row across all four surfaces.
  const norm = (q: string) => q.replace(/ \([^()]*'s own\)$/, '');
  const rows = new Map<string, SurfaceRow>();
  const put = (k: string, s: number, letter: Letter, id: string, why: string) => {
    let row = rows.get(k);
    if (!row) {
      row = { verdicts: ['-', '-', '-', '-'], ids: new Set(), why: ['', '', '', ''], witness: [], unprinted: [] };
      rows.set(k, row);
    }
    if (row.verdicts[s] !== '-') throw new Error(`${pkg}: two ${SURFACES[s]} rows are both ${k}`);
    row.verdicts[s] = letter;
    row.ids.add(id);
    if (!decided(letter)) row.why[s] = why;
  };
  // I10: each per-instance row the check files, by its id, with the check it belongs to.
  const filedBy = new Map<string, { check: ConstraintCheck; inst: SpecialisationInstance }>();
  const checks = checkConstraints(reading);
  // Where a row stands: an instance by its path, and so a part that the reading alone writes again.
  const placeOf = (i: SpecialisationInstance) => i.instance ?? writtenContext(reading, i.contextId).path ?? qn(i.contextId);
  // I11: every row as each instance's own reading gives it, none taken from another read alike.
  const rowsOf = (list: ConstraintCheck[]) =>
    list.flatMap((c) => [
      `${key(c.id)}: ${c.result} | ${c.message}`,
      ...(c.instances ?? []).map(
        (i) =>
          `${key(c.id)} in ${placeOf(i)}: ${i.result} ${i.abstention ?? ''} ${i.cause ?? ''} | ` +
          `${i.message} | ${JSON.stringify(i.reads ?? null)}`,
      ),
    ]);
  const shared = rowsOf(checks);
  const full = rowsOf(withEveryInstanceJudged(() => checkConstraints(reading)));
  const differ = shared.flatMap((row, k) => (row === full[k] ? [] : [`shared ${row} ≠ own ${full[k] ?? 'no row'}`]));
  if (differ.length > 0 || shared.length !== full.length) unshared.set(pkg, differ.length > 0 ? differ : ['a different number of rows']);
  // I12: the same model with each relation's body copied beside it under another name.
  await copiedRows(text, pkg);
  // I15: what an FMI export and the measures of effectiveness read of a feature its equations contradict.
  exportedValues(m, pkg);
  for (const c of checks) {
    put(c.conflict ? `${key(c.id)}#${c.conflict}` : key(c.id), 0, POINT[c.result]!, c.id, c.message);
    for (const i of c.instances ?? []) {
      // An instance row (plan F7: `instance`, its path as the solver spells it) is keyed and filed by
      // that path, as the other surfaces file it (`${id}@${path}`); a context's reading by the context.
      const id = `${c.id}@${i.instance ?? writtenContext(reading, i.contextId).path ?? i.contextId}`;
      put(`${key(c.id)} in ${placeOf(i)}`, 0, POINT[i.result]!, id, i.message);
      filedBy.set(id, { check: c, inst: elementsBack(reading, i) });
    }
  }
  // `sysml-check` asks there as well: the row of each such part, beside the relation as it is written.
  const askedAnew = new Set<ConstraintCheck>();
  if (asked !== m && asked !== reading)
    for (const c of askedChecks(asked, checkConstraints(asked)))
      for (const i of c.instances ?? []) {
        if (!isOfQuestion(i.contextId) || i.instance !== undefined || asked.get(i.contextId)?.attrs.ofEvery === true) continue;
        put(`${key(c.id)} in ${qn(i.contextId)}`, 0, POINT[i.result]!, `${c.id}@${i.contextId}`, i.message);
        askedAnew.add(c);
        filedBy.set(`${c.id}@${i.contextId}`, { check: c, inst: elementsBack(asked, i) });
      }
  for (const r of checkConstraintsNumeric(m)) {
    const k = r.conflict ? `${key(r.id)}#${r.conflict}` : key(r.id);
    put(k, 2, r.imposed ? 't' : POINT[r.result]!, r.id, r.reason ?? '');
  }
  for (const [s, engine] of [
    [1, 'literal'],
    [3, 'smt'],
  ] as const) {
    const report = await verifyModel(m, { engine, sourceText: text });
    // I8: a name filed twice is two rows (a group's instance row and the row of the element that
    // instance is), keyed by element id as the other surfaces key them; read here as printed.
    const printed = new Map<string, Letter[]>();
    for (const r of report.results) {
      const n = norm(r.clause.qualifiedName);
      printed.set(n, [...(printed.get(n) ?? []), engineLetter(r)]);
    }
    for (const [n, letters] of printed) {
      if (letters.includes('T') && letters.includes('F')) bothWays.set(pkg, [...(bothWays.get(pkg) ?? []), `${engine}: ${n}`]);
      if (letters.length > 1) twice.set(pkg, [...(twice.get(pkg) ?? []), `${engine}: ${n} ${letters.join('/')}`]);
    }
    // A generic row is keyed by its id too (`${id}@${U}`), as the other surfaces key it: for a usage with
    // no name of its own (Q2's `part :>> p : P2`) the verify name spells U's effective name, they its own.
    const rowKey = (r: ObligationVerdict) => {
      const n = norm(r.clause.qualifiedName);
      return printed.get(n)!.length > 1 || n !== r.clause.qualifiedName ? key(r.clause.id) : n;
    };
    for (const r of report.results) {
      put(rowKey(r), s, engineLetter(r), r.clause.id, r.detail);
      // I6: each side of the relation, where it is one bare path the row prints a value for — in the
      // row's bindings and in its evidence record. A value printed with a unit is compared as a quantity
      // (its SI value, as `bound.si` holds the compared sides); one printed with NO value is recorded,
      // not compared. A side that is a literal or an expression has no path of its own and is skipped.
      const si2 = r.bound.si;
      const split = /^(.*?)(?:<=|>=|==|!=|<|>)(.*)$/s.exec(r.expression);
      if (si2 === undefined || split === null) continue;
      const bare = (side: string) => /^\s*([A-Za-z_][\w.]*)\s*$/.exec(side)?.[1];
      const row = rows.get(rowKey(r))!;
      const record = report.records.find(
        (x) => x.obligation.clause === r.clause.qualifiedName && x.obligation.expression === r.expression,
      );
      for (const [path, compared, side] of [
        [bare(split[1]!), si2.lhs, 'lhs'],
        [bare(split[2]!), si2.rhs, 'rhs'],
      ] as const) {
        if (path === undefined) continue;
        for (const [where, b] of [
          ['bindings', r.bindings.find((x) => x.path === path)],
          ['record', record?.witness?.values.find((x) => x.path === path)],
        ] as const) {
          if (!b) continue;
          if (b.value === null || b.value === undefined) {
            row.unprinted.push(`${engine}: ${where}`);
            continue;
          }
          const unit = b.unit == null ? undefined : resolveUnit(b.unit);
          const si =
            typeof b.value !== 'number' || (b.unit != null && !unit)
              ? undefined
              : unit
                ? b.value * unit.factorToSI + (unit.offsetSI ?? 0)
                : b.value;
          const same =
            si !== undefined && (unit ? Math.abs(si - compared) <= 1e-12 * Math.max(1, Math.abs(compared)) : si === compared);
          if (!same)
            row.witness.push(
              `${engine}: ${where} ${side === 'rhs' ? '(rhs) ' : ''}${b.value}${b.unit == null ? '' : ` [${b.unit}]`} vs compared ${compared}`,
            );
        }
      }
    }
  }
  // I10 (check ≡ verify, PI-1): a row literal or SMT refutes fails `sysml-check --strict`, under a
  // warning that names it:
  //  - the relation's own row: a `constraint-violation` anchored at the relation;
  //  - any row read in an instance or a context: a constraint-by-instance finding naming that relation and
  //    that instance or context;
  //  - a group's row (an instance's, or the usage's own generic one) also: the group's roll-up listing
  //    it, or counting it among the violations it lists no path of — one row per such violation;
  //  - a context's row that met no binding also: a target-by-specialisation miss of the relation at the
  //    element that rule anchors that row's finding at — one row per such miss;
  //    or at the part itself, where the check files the row at the `satisfy` that names the part;
  //  - a row of a place that reads what another row reads (`sameAs`) also: the finding of that one.
  // A fold of more than 20 contexts names none, and is matched by nobody: such a probe fails here until
  // it is read.
  const warned = report.diagnostics.filter((d) => d.severity === 'warning' || d.severity === 'error');
  const targetOf = (id: string) => {
    const el = m.get(id as ElementId);
    const owner = el?.ownerId != null ? m.get(el.ownerId) : undefined;
    const ownerName = owner?.declaredName ?? owner?.declaredShortName ?? `«${owner?.eClass}»`;
    const own = el?.declaredName ?? el?.declaredShortName;
    return own ? `${ownerName}::${own}` : `a constraint in ${ownerName}`;
  };
  // Per relation, the violations its roll-ups count and list no path of, not yet taken by a row; per
  // anchor and relation, the misses not yet taken.
  const unlisted = new Map<string, number>();
  for (const d of warned) {
    if (d.code !== 'validation/constraint-by-instance' || d.instances === undefined || d.relation === undefined) continue;
    unlisted.set(d.relation, (unlisted.get(d.relation) ?? 0) + d.instances.violated - d.instances.listed.length);
  }
  const missesTaken = new Map<string, number>();
  const silent: string[] = [];
  for (const [k, row] of rows) {
    if (row.verdicts[1] !== 'F' && row.verdicts[3] !== 'F') continue;
    const [base, at] = [...row.ids][0]!.split('@') as [string, string | undefined];
    if (at === undefined) {
      const own = warned.some(
        (d) => d.code === 'validation/constraint-violation' && d.elementId === base && d.instance === undefined && d.instances === undefined,
      );
      if (!own) silent.push(k);
      continue;
    }
    // Named as the findings name them: an unnamed element by what it redefines (Q2's `part :>> p` is
    // `Q2::p`, its row `… in Q2::«PartUsage»`).
    const rel = effectiveQualifiedName(m, base as ElementId);
    const where = m.get(at as ElementId) ? effectiveQualifiedName(m, at as ElementId) : at;
    const byCode = (code: string) => warned.filter((d) => d.code === code);
    if (byCode('validation/constraint-by-instance').some((d) => d.relation === rel && d.instance === where)) continue;
    if (byCode('validation/target-by-specialisation').some((d) => d.elementId === at && d.message.includes(` misses ${targetOf(base)} (`))) continue;
    const filed = [...row.ids].map((id) => filedBy.get(id)).find((x) => x !== undefined);
    if (filed !== undefined && (filed.inst.instance !== undefined || filed.inst.generic === true)) {
      const rollups = byCode('validation/constraint-by-instance').filter((d) => d.relation === rel && d.instances !== undefined);
      if (rollups.some((d) => d.instances!.listed.includes(where))) continue;
      const left = unlisted.get(rel) ?? 0;
      if (left > 0) {
        unlisted.set(rel, left - 1);
        continue;
      }
    } else if (filed !== undefined && filed.inst.via !== true) {
      // What the reading alone has, a number that a binding of two parts gives, is a number of the part it is written at.
      const anchor = anchorFor(askedAnew.has(filed.check) ? asked : m.get(filed.inst.featureId) === undefined ? reading : m, filed.check, filed.inst);
      const misses = byCode('validation/target-by-specialisation').filter(
        (d) => d.elementId === anchor && d.message.includes(` misses ${targetOf(base)} (`),
      ).length;
      const taken = missesTaken.get(`${anchor} ${base}`) ?? 0;
      if (taken < misses) {
        missesTaken.set(`${anchor} ${base}`, taken + 1);
        continue;
      }
    }
    silent.push(k);
  }
  if (silent.length > 0) {
    const like = new Map(obligationsOf(askedReading(m), { places: true }).flatMap((r) => (r.instance?.sameAs === undefined ? [] : [[r.element.id as string, r.instance.sameAs as string] as const])));
    const isSaid = (id: string | undefined): boolean => id !== undefined && [...rows].some(([k, r]) => r.ids.has(id) && (r.verdicts[1] === 'F' || r.verdicts[3] === 'F') && !silent.includes(k));
    silent.splice(0, silent.length, ...silent.filter((k) => ![...rows.get(k)!.ids].some((id) => isSaid(like.get(id)))));
  }
  const refuted = [...rows.values()].some((r) => r.verdicts[1] === 'F' || r.verdicts[3] === 'F');
  if (refuted && report.ok) silent.push('sysml-check --strict passes (exit 0)');
  if (silent.length > 0) unreported.set(pkg, silent);
  return rows;
}

/** What a share of the models came to: the rows of each, and what each invariant noted. */
export interface Surfaces {
  rows: Map<string, Map<string, SurfaceRow>>;
  notes: Record<'bothWays' | 'twice' | 'unreported' | 'unshared' | 'copied' | 'exported', Map<string, string[]>>;
  copiedRelations: number;
  exportedFeatures: number;
}
/** {@link Surfaces} as a message between processes. */
export type Told = { rows: [string, [string, Omit<SurfaceRow, 'ids'> & { ids: string[] }][]][]; notes: Record<string, [string, string[]][]>; copiedRelations: number; exportedFeatures: number };

/** Every model of `list` in turn, in this process. */
export async function tellSurfaces(list: readonly (readonly [name: string, text: string])[]): Promise<Told> {
  const rows: Told['rows'] = [];
  for (const [name, text] of list) rows.push([name, [...(await fourSurfaces(text, name))].map(([k, r]) => [k, { ...r, ids: [...r.ids] }])]);
  const maps = { bothWays, twice, unreported, unshared, copied, exported };
  return { rows, notes: Object.fromEntries(Object.entries(maps).map(([k, m]) => [k, [...m]])), copiedRelations: copiedRelationsN, exportedFeatures: exportedFeaturesN };
}

/** Every model of `probes`, shared among `processes`; the order of the table is kept. A share that fails fails the run. */
export async function surfacesOfAll(probes: Readonly<Record<string, { text: string }>>, processes = Math.max(2, Math.min(5, Math.floor(availableParallelism() / 3)))): Promise<Surfaces> {
  const all = Object.entries(probes).map(([name, p]) => [name, p.text] as const);
  // Dealt a few at a time, so that a share of heavy models does not hold the rest.
  const deals: (typeof all)[] = [];
  for (let i = 0; i < all.length; i += 6) deals.push(all.slice(i, i + 6));
  const told: Told[] = [];
  const work = (): Promise<void> =>
    new Promise((done, fail) => {
      const child = fork(resolve(process.cwd(), 'test/support/four-surfaces.child.ts'), { execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      let last: Told | undefined;
      /** The next few models; an empty deal asks for what the process has to tell. */
      const next = (): void => { child.send(deals.shift() ?? []); };
      child.on('message', (m: { ready: true } | { told: Told } | { failed: string }) => {
        if ('failed' in m) { child.kill(); fail(new Error(m.failed)); return; }
        if ('told' in m) last = m.told;
        else next();
      });
      child.on('error', fail);
      child.on('exit', (code) => {
        if (last !== undefined && code === 0) { told.push(last); done(); } else fail(new Error(`a process reading the models ended with ${code} and told nothing`));
      });
    });
  await Promise.all(Array.from({ length: Math.max(1, Math.min(processes, deals.length)) }, work));
  const by = new Map(told.flatMap((t) => t.rows).map(([name, rows]) => [name, new Map(rows.map(([k, r]) => [k, { ...r, ids: new Set(r.ids) }]))]));
  const note = (k: keyof Surfaces['notes']): Map<string, string[]> => {
    const m = new Map(told.flatMap((t) => t.notes[k] ?? []));
    return new Map(all.flatMap(([name]) => (m.has(name) ? [[name, m.get(name)!] as [string, string[]]] : [])));
  };
  const missing = all.filter(([name]) => !by.has(name)).map(([name]) => name);
  if (missing.length > 0) throw new Error(`no process read ${missing.slice(0, 5).join(', ')}`);
  return {
    rows: new Map(all.map(([name]) => [name, by.get(name)!])),
    notes: { bothWays: note('bothWays'), twice: note('twice'), unreported: note('unreported'), unshared: note('unshared'), copied: note('copied'), exported: note('exported') },
    copiedRelations: told.reduce((n, t) => n + t.copiedRelations, 0),
    exportedFeatures: told.reduce((n, t) => n + t.exportedFeatures, 0),
  };
}
