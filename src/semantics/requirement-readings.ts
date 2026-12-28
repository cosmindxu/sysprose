/**
 * WHICH REQUIREMENT A ROW OF THE WORKLIST IS ASKED FOR, for a question about a set of requirements: `consistency` and
 * `bounds --with-requirements`. The worklist files a clause where it is written and reads it again in each context that reads it
 * otherwise ({@link ./obligations}); a set asks each requirement whole ({@link ./requirement-clauses}), and every clause of it once:
 *
 *  - WHAT A REQUIREMENT IN ANOTHER SAYS is the other's, under its assumptions, and that one is no member by itself. It is one still
 *    where the other does not read it (it is of another subject), and the other has a clause that is refused.
 *  - WHAT A DEFINITION WITH NO SUBJECT SAYS, read in a requirement that has one, is that one's: of the definition nothing says what
 *    it is about, and a set of requirements on a part never met it.
 *  - Every other row is of the requirement that writes its clause, which is in the set beside those that specialise it.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import type { Contract } from './contracts';
import type { Obligation } from './obligations';
import { clausesSaidBy, isRequirementElement, type Said } from './requirement-clauses';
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

/** `rows` is the worklist of `model`. */
export function requirementReadings(model: Model, contracts: readonly Contract[], rows: readonly Obligation[]): RequirementReadings {
  const byId = new Map(contracts.map((c) => [c.id, c]));
  const depth = (c: Contract): number => model.ancestors(c.id).length;
  const inside = new Map<ElementId, Said[]>();
  const parts = new Set<ElementId>();
  for (const c of [...contracts].sort((a, b) => depth(a) - depth(b))) {
    const req = model.get(c.id);
    if (req === undefined || parts.has(c.id)) continue;
    // One in it that has a subject where this one names none is read by itself.
    const said = clausesSaidBy(model, req).filter((s) => s.through[0]?.ownerId === c.id && (s.within === c.id || s.refused !== undefined));
    if (said.length > 0) inside.set(c.id, said);
    for (const s of said) if (s.refused === undefined) for (const q of s.through) parts.add(q.id);
  }

  const isTyped = (id: ElementId | undefined): boolean => id !== undefined && byId.get(id)?.subject?.typeId != null;
  const memberOf = (row: Obligation): ElementId | undefined => {
    const through = row.instance?.through?.[0];
    const writer = through === undefined ? (row.instance?.requirementId ?? row.requirement?.id) : (model.get(through)?.ownerId ?? undefined);
    const readIn = requirementReadIn(model, row)?.id;
    if (writer === undefined || parts.has(writer) || (readIn !== undefined && parts.has(readIn))) return undefined;
    return !isTyped(writer) && isTyped(readIn) ? readIn : writer;
  };
  const rowsOf = new Map<ElementId, Obligation[]>();
  const add = (id: ElementId, row: Obligation): void => void (rowsOf.get(id)?.push(row) ?? rowsOf.set(id, [row]));
  // The premises of a reading are those of its goals, wherever each is written: one of the goals says whose it is.
  const home = new Map<ElementId, ElementId | undefined>();
  const asked = rows.filter((r) => r.role !== 'axiom' && r.source !== 'none' && r.requirement !== null);
  for (const r of [...asked.filter((x) => x.role !== 'premise'), ...asked]) if (!home.has(r.requirement!.id)) home.set(r.requirement!.id, memberOf(r));
  for (const r of asked) {
    const id = home.get(r.requirement!.id);
    if (id !== undefined) add(id, r);
  }

  // What the worklist does not read in the requirement around, for it reads there as where it is written, or is not read.
  const memo: DerivationMemo = new Map();
  for (const [id, said] of inside) {
    const has = (s: Said): boolean => (rowsOf.get(id) ?? []).some((r) => r.instance?.baseId === s.clause.id && (r.instance.contextId === id || s.refused !== undefined) && r.instance.through?.join(' ') === s.through.map((q) => q.id).join(' '));
    const missing = said.filter((s) => !has(s));
    if (missing.length === 0) continue;
    const whole = wholeContract(model, byId.get(id)!, memo, missing);
    for (const r of whole?.rows ?? []) add(id, r);
  }
  return { members: contracts.filter((c) => !parts.has(c.id)), rowsOf };
}
