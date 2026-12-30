/**
 * WHICH REQUIREMENT A ROW OF THE WORKLIST IS ASKED FOR, for a question about a set of requirements: `consistency` and
 * `bounds --with-requirements`. The worklist files a clause where it is written and reads it again in each context that reads it
 * otherwise ({@link ./obligations}); a set asks each requirement whole ({@link ./requirement-clauses}), and every clause of it once:
 *
 *  - WHAT A REQUIREMENT IN ANOTHER SAYS is the other's, under its assumptions, and that one is no member by itself. It is one still
 *    where the other does not read it (it is of another subject), and the other has a clause that is refused.
 *  - WHAT A DEFINITION WITH NO SUBJECT SAYS, read in a requirement that has one, is that one's: of the definition nothing says what
 *    it is about, and a set of requirements on a part never met it.
 *  - WHAT A DEFINITION SAYS that another requirement of the set is of, is asked by that one, with the limits it gives: `top default = 4.0`
 *    holds of what gives no other, and nothing asks the definition by itself. So it is of what a requirement specialises on the same
 *    subject, and an `abstract` definition asks nothing. A definition nobody uses is asked as it is, and one that a `satisfy` names.
 *  - Every other row is of the requirement that writes its clause.
 */
import { isUsage } from '@core/index';
import type { ElementId, ElementRecord, Model } from '@core/index';
import type { Contract } from './contracts';
import type { Obligation } from './obligations';
import { clausesSaidBy, isRequirementElement, type Said } from './requirement-clauses';
import { sharedDefinitions } from './defining-equation';
import { generalizationsOf } from './inheritance';
import type { DerivationMemo } from './units-eval';
import { wholeContract } from './whole-contract';

export interface RequirementReadings {
  /** The requirements a set is made of: without those that are part of another. */
  members: Contract[];
  /** What is asked for each, by its id: the rows with one `requirement.id` are one reading, its goals under its own assumptions. */
  rowsOf: ReadonlyMap<ElementId, readonly Obligation[]>;
}

/** The requirement a row is read in, where it is not the one that writes the clause: the one satisfied, or the one that specialises it. */
export function requirementReadIn(model: Model, row: Obligation): ElementRecord | undefined {
  const at = row.instance === undefined ? undefined : model.get(row.instance.contextId);
  const req = at?.eClass === 'Satisfy' ? at.target?.[0] : at?.attrs.requirementRole === 'subject' ? at.ownerId : at?.id;
  const el = req == null ? undefined : model.get(req);
  return el !== undefined && isRequirementElement(el) ? el : undefined;
}

/** Does the requirement `id` say which thing it is about, by a value of its subject? */
export function aboutOneNamed(model: Model, id: ElementId): boolean {
  return model.children(id).some((c) => c.attrs.requirementRole === 'subject' && c.attrs.value !== undefined);
}

const saidBySatisfy = new WeakMap<Model, { rev: number; of: ReadonlyMap<ElementId, readonly ElementRecord[]> }>();

/**
 * Each requirement that a `satisfy` names something for, with those: it is asked of what they name, and of nothing else ({@link
 * ./asked-of}). `satisfy r;` in a package names nothing.
 */
export function satisfyNaming(model: Model): ReadonlyMap<ElementId, readonly ElementRecord[]> {
  const hit = saidBySatisfy.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.of;
  const of = new Map<ElementId, ElementRecord[]>();
  for (const s of model.ofKind('Satisfy')) {
    if (s.attrs.isLibrary === true || s.attrs.asked === true || s.attrs.ofEvery === true || ((s.source ?? []).length === 0 && s.attrs.sourceRef === undefined && s.attrs.sourceChain === undefined)) continue;
    for (const r of s.target ?? []) of.set(r, [...(of.get(r) ?? []), s]);
  }
  saidBySatisfy.set(model, { rev: model.rev, of });
  return of;
}

const byOthers = new WeakMap<readonly Contract[], { model: Model; rev: number; ids: ReadonlySet<ElementId> }>();
/** The requirements that are asked by those that specialise them, or by none. */
export function askedByOthers(model: Model, contracts: readonly Contract[]): ReadonlySet<ElementId> {
  const hit = byOthers.get(contracts);
  if (hit !== undefined && hit.model === model && hit.rev === model.rev) return hit.ids;
  const ids = findAskedByOthers(model, contracts);
  byOthers.set(contracts, { model, rev: model.rev, ids });
  return ids;
}
function findAskedByOthers(model: Model, contracts: readonly Contract[]): Set<ElementId> {
  const out = new Set<ElementId>();
  const satisfied = new Set([...model.all()].flatMap((e) => (e.eClass === 'Satisfy' ? (e.target ?? []) : [])));
  const subjects = new Map(contracts.map((c) => [c.id, c.subject?.typeId]));
  const isDefinition = (id: ElementId): boolean => model.get(id)?.eClass.endsWith('Definition') === true;
  const above = new Map(contracts.map((c) => [c.id, new Set(model.has(c.id) ? generalizationsOf(model, c.id).map((g) => g.id) : [])]));
  for (const c of contracts) {
    if (isDefinition(c.id) && model.get(c.id)!.attrs.isAbstract === true && !satisfied.has(c.id)) {
      // It asks nothing, of what it specialises neither.
      out.add(c.id);
      continue;
    }
    // One about a thing it names, `subject t = tank;`, asks it of that one, not of any: what it says is said by the definition. One that
    // gives another limit is not the definition's, which is left out; the set is then not told consistent.
    if (aboutOneNamed(model, c.id) && model.children(c.id).every((x) => x.attrs.requirementRole === 'subject' || !isUsage(x.eClass))) continue;
    for (const g of above.get(c.id)!) {
      if (!subjects.has(g) || satisfied.has(g) || above.get(g)!.has(c.id)) continue;
      if (isDefinition(g) || subjects.get(g) === subjects.get(c.id)) out.add(g);
    }
  }
  return out;
}

/** Has the requirement `id` a feature of its own with a value, beside its subject? */
const givesValues = (model: Model, id: ElementId): boolean =>
  model.children(id).some((c) => isUsage(c.eClass) && c.attrs.requirementRole === undefined && c.attrs.value !== undefined);

/** `rows` is the worklist of `model`. */
export function requirementReadings(model: Model, contracts: readonly Contract[], rows: readonly Obligation[]): RequirementReadings {
  const byId = new Map(contracts.map((c) => [c.id, c]));
  const depth = (c: Contract): number => model.ancestors(c.id).length;
  const inside = new Map<ElementId, Said[]>();
  const parts = new Set<ElementId>();
  const general = askedByOthers(model, contracts);
  /** Who writes what is said: the requirement itself, or the one the outermost requirement in it is written in. */
  const writerOf = (s: Said): ElementId | null => s.through[0]?.ownerId ?? s.clause.ownerId;
  for (const c of [...contracts].sort((a, b) => depth(a) - depth(b))) {
    const req = model.get(c.id);
    if (req === undefined || parts.has(c.id)) continue;
    // One in it that has a subject where this one names none is read by itself.
    const said = clausesSaidBy(model, req).filter((s) => (s.within === c.id || s.refused !== undefined) && ((s.through.length > 0 && writerOf(s) === c.id) || general.has(writerOf(s) ?? '')));
    if (said.length > 0) inside.set(c.id, said);
    for (const s of said) if (s.refused === undefined) for (const q of s.through) parts.add(q.id);
  }

  const isTyped = (id: ElementId | undefined): boolean => id !== undefined && byId.get(id)?.subject?.typeId != null;
  const writes = (row: Obligation): ElementId | undefined => {
    const through = row.instance?.through?.[0];
    return through === undefined ? (row.instance?.requirementId ?? row.requirement?.id) : (model.get(through)?.ownerId ?? undefined);
  };
  const memberOf = (row: Obligation): ElementId | undefined => {
    const writer = writes(row);
    const readIn = requirementReadIn(model, row)?.id;
    if (writer === undefined || parts.has(writer) || (readIn !== undefined && parts.has(readIn))) return undefined;
    if (general.has(writer)) return readIn;
    return !isTyped(writer) && isTyped(readIn) ? readIn : writer;
  };
  const rowsOf = new Map<ElementId, Obligation[]>();
  const add = (id: ElementId, row: Obligation): void => void (rowsOf.get(id)?.push(row) ?? rowsOf.set(id, [row]));
  // The premises of a reading are those of its goals, wherever each is written: one of the goals says whose it is.
  const home = new Map<ElementId, ElementId | undefined>();
  const asked = rows.filter((r) => r.role !== 'axiom' && r.source !== 'none' && r.requirement !== null);
  // What a general says is filed for those of it that read it otherwise; the others say it as the nearest that does, or as it is written.
  const readings = new Map<ElementId, Map<ElementId, Obligation[]>>();
  const sets = new Map<ElementId, Obligation[]>();
  for (const r of asked) void (sets.get(r.requirement!.id)?.push(r) ?? sets.set(r.requirement!.id, [r]));
  for (const r of [...asked.filter((x) => x.role !== 'premise'), ...asked]) {
    const of = r.requirement!.id;
    if (home.has(of)) continue;
    home.set(of, memberOf(r));
    const writer = writes(r);
    if (writer === undefined || !general.has(writer) || model.get(r.instance?.contextId ?? '')?.eClass === 'Satisfy') continue;
    const at = requirementReadIn(model, r)?.id ?? writer;
    const its = readings.get(writer) ?? new Map<ElementId, Obligation[]>();
    readings.set(writer, its.set(at, [...(its.get(at) ?? []), ...sets.get(of)!]));
  }
  for (const r of asked) {
    const id = home.get(r.requirement!.id);
    if (id !== undefined && !general.has(id)) add(id, r);
  }
  for (const c of contracts) {
    if (general.has(c.id) || parts.has(c.id)) continue;
    const above = generalizationsOf(model, c.id).map((g) => g.id);
    const says = new Set((inside.get(c.id) ?? []).map((s) => s.clause.id));
    for (const g of above) {
      const its = readings.get(g);
      if (its === undefined || its.has(c.id)) continue;
      const line = [...above, g];
      const at = line.find((x) => its.has(x));
      // One that gives a value itself says it as no other does: `top = 5.0` under a definition that made the 5.0 of its general a 2.0 is
      // read as where it is written, and so filed there alone. It is worked out by itself below.
      if (at !== undefined && at !== g && [c.id, ...line.slice(0, line.indexOf(at))].some((x) => givesValues(model, x))) continue;
      for (const r of its.get(at ?? '') ?? []) if (says.has(r.instance?.baseId ?? r.element.id)) add(c.id, r);
    }
  }

  // What the worklist does not read in the requirement around, for it reads there as where it is written, or is not read.
  const memo: DerivationMemo = new Map();
  const satisfies = satisfyNaming(model);
  const definitions = sharedDefinitions(model);
  /** Is `id` asked of parts that are named alone, and has the clause a row at each of these ({@link ./asked-of})? */
  const isReadAtEach = (id: ElementId, clause: ElementId): boolean => {
    const at = new Set((rowsOf.get(id) ?? []).flatMap((r) => (r.instance?.baseId === clause && model.get(r.instance.contextId)?.eClass === 'Satisfy' ? [definitions.subjectInstance(r.instance.contextId)?.instance] : [])));
    return satisfies.get(id)?.every((x) => at.has(definitions.subjectInstance(x.id)?.instance)) === true;
  };
  for (const [id, said] of inside) {
    if (general.has(id)) continue;
    const heir = (r: Obligation): boolean => r.instance === undefined || [id, ...generalizationsOf(model, id).map((g) => g.id)].includes(requirementReadIn(model, r)?.id ?? '');
    const has = (s: Said): boolean =>
      (rowsOf.get(id) ?? []).some((r) => (r.instance?.baseId ?? r.element.id) === s.clause.id && (s.refused !== undefined || (heir(r) && model.get(r.instance?.contextId ?? '')?.eClass !== 'Satisfy')) && (r.instance?.through ?? []).join(' ') === s.through.map((q) => q.id).join(' '));
    const missing = said.filter((s) => !has(s) && !isReadAtEach(id, s.clause.id));
    if (missing.length === 0) continue;
    const whole = wholeContract(model, byId.get(id)!, memo, missing);
    for (const r of whole?.rows ?? []) add(id, r);
  }
  return { members: contracts.filter((c) => !parts.has(c.id) && !general.has(c.id)), rowsOf };
}
