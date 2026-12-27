/**
 * THE ROWS A VERIFICATION CASE COUNTS. Each row of the worklist is filed under the requirement that writes its clause, and a requirement
 * says all its clauses, wherever they are written ({@link ./requirement-clauses}). So what is found of a clause R inherits, or of one of a
 * requirement in R, counts for a case that verifies R: where R, or what is one, is asked for; else where a requirement it inherits the
 * clause from reads it; else as the clause stands.
 */
import type { ElementId, Model } from '@core/index';
import { sharedDefinitions } from './defining-equation';
import { generalizationsOf } from './inheritance';
import type { Obligation } from './obligations';
import { isRequirementElement } from './requirement-clauses';
import { verificationCasesOf, verifiedRequirementsOf } from './verify';

/** The requirements the verification cases of the model verify. */
export const verifiedIds = (model: Model): Set<ElementId> => new Set(verificationCasesOf(model).flatMap((c) => verifiedRequirementsOf(model, c).verifies.map((v) => v.requirement.id)));

/** Those of the requirements `ids` each row counts for beside the one it is filed under, by the row's id. `rows` is asked for only where some may. */
export function countedFor(model: Model, rows: () => readonly Obligation[], ids: ReadonlySet<ElementId> = verifiedIds(model)): Map<string, ElementId[]> {
  const out = new Map<string, ElementId[]>();
  const definitions = sharedDefinitions(model);
  let byClause: Map<string, Obligation[]> | undefined;
  for (const id of ids) {
    const requirement = model.get(id);
    if (requirement === undefined || !isRequirementElement(requirement)) continue;
    const elsewhere = definitions.clausesAt(id).filter((c) => c.said.role === 'require' && (c.said.through.length > 0 || c.el.ownerId !== id));
    if (elsewhere.length === 0) continue;
    if (byClause === undefined) {
      byClause = new Map();
      for (const r of rows()) {
        if (r.requirement === null || r.role !== 'obligation' || r.source === 'none') continue;
        const key = [r.instance?.baseId ?? r.element.id, ...(r.instance?.through ?? [])].join('/');
        byClause.set(key, [...(byClause.get(key) ?? []), r]);
      }
    }
    const asks = (contextId: ElementId): boolean => {
      const asked = definitions.askedAt(contextId);
      return asked === id || generalizationsOf(model, asked).some((g) => g.id === id);
    };
    const line = new Set(generalizationsOf(model, id).map((g) => g.id));
    for (const c of elsewhere) {
      const read = byClause.get(c.id) ?? [];
      const there = read.filter((r) => r.instance !== undefined && asks(r.instance.contextId));
      const above = there.length > 0 ? there : read.filter((r) => r.instance !== undefined && line.has(r.instance.contextId));
      const stands = above.length > 0 ? above : (byClause.get(c.said.clause.id) ?? []).filter((r) => r.instance === undefined);
      for (const r of stands) if (r.requirement!.id !== id) out.set(r.element.id, [...(out.get(r.element.id) ?? []), id]);
    }
  }
  return out;
}

/** {@link countedFor}, by the names a record of a row has. */
export function countedByName(model: Model, rows: () => readonly Obligation[], ids?: ReadonlySet<ElementId>): (requirement: string | null, clause: string) => readonly ElementId[] {
  const counted = countedFor(model, rows, ids);
  const out = new Map<string, Set<ElementId>>();
  const nameOf = (requirement: string, clause: string): string => `${requirement}\0${clause}`;
  if (counted.size > 0) {
    for (const o of rows()) {
      for (const id of counted.get(o.element.id) ?? []) {
        const name = nameOf(o.requirement!.qualifiedName, o.element.qualifiedName);
        out.set(name, (out.get(name) ?? new Set()).add(id));
      }
    }
  }
  return (requirement, clause) => (requirement === null ? [] : [...(out.get(nameOf(requirement, clause)) ?? [])]);
}
