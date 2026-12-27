/**
 * A CONTRACT AS IT BINDS: all that a requirement says ({@link ./requirement-clauses}), as the rows of a promise. {@link contractsOf}
 * files each clause once, on the element that writes it, which is right for a list; a promise of `requirement P : D;` is a promise of
 * what D says.
 */
import type { Model } from '@core/index';
import { readRelation, type Contract, type ContractClause } from './contracts';
import type { Obligation } from './obligations';
import { clausesSaidBy, isRequirementElement, type ClauseRole, type Said } from './requirement-clauses';
import type { DerivationMemo } from './units-eval';

const WHOLE = new WeakSet<Obligation>();
/** Is the row one of {@link wholeContract}'s, read in a requirement and of no one instance? */
export const isWholeRow = (o: Obligation): boolean => WHOLE.has(o);

/**
 * `contract` with all that it says, and the rows of what it does not write itself; `undefined` where it writes all of it. With
 * `said`, those clauses alone are read.
 */
export function wholeContract(model: Model, contract: Contract, memo: DerivationMemo, said?: readonly Said[]): { contract: Contract; rows: Obligation[] } | undefined {
  const req = model.get(contract.id);
  if (req === undefined || !isRequirementElement(req)) return undefined;
  const own = new Set([...contract.assumptions, ...contract.guarantees].map((c) => c.id));
  const more = (said ?? clausesSaidBy(model, req)).filter((s) => !own.has(s.clause.id));
  if (more.length === 0) return undefined;
  const seen = new Map<string, number>();
  const read = more.map((s): { clause: ContractClause; row: Obligation } => {
    // One written once and said twice (two requirements in it of one definition) is two.
    const n = (seen.get(s.clause.id) ?? 0) + 1;
    seen.set(s.clause.id, n);
    const reading = s.refused === undefined ? readRelation(model, { ...s.clause, ownerId: s.within }, s.text, memo) : undefined;
    const encodable = reading?.encodable ?? { reason: 'unread-definition' as const, detail: s.refused! };
    const element = {
      id: `${s.clause.id}@${s.within}${n > 1 ? `#${n}` : ''}`,
      eClass: s.clause.eClass,
      ...(s.clause.declaredName !== undefined ? { declaredName: s.clause.declaredName } : {}),
      qualifiedName: `${model.qualifiedName(s.clause.id)} in ${contract.qualifiedName}`,
    };
    const shared = { expression: reading?.expression ?? (s.text || (s.clause.declaredName ?? '')), node: reading?.node ?? null, sortPerVar: reading?.sortPerVar ?? {}, encodable, nonlinear: reading?.nonlinear ?? false };
    return {
      clause: { ...shared, id: s.clause.id, qualifiedName: element.qualifiedName, role: s.role, via: 'requirement', origin: 'inherited', variables: reading?.variables ?? [], fragment: reading?.fragment ?? 'unsupported' },
      row: {
        ...shared,
        requirement: { id: contract.id, eClass: contract.eClass, qualifiedName: contract.qualifiedName },
        shortId: contract.shortId,
        subject: contract.subject,
        role: s.role === 'assume' ? 'premise' : 'obligation',
        source: s.role,
        element,
        vars: reading?.variables ?? [],
        scaled: reading?.scale !== undefined,
        verifiedBy: [],
        method: null,
        evidence: [],
        status: encodable === true ? 'open' : 'not-encodable',
        instance: { baseId: s.clause.id, contextId: s.within, requirementId: contract.id },
      },
    };
  });
  const of = (role: ClauseRole): ContractClause[] => read.filter((r) => r.clause.role === role).map((r) => r.clause);
  for (const r of read) WHOLE.add(r.row);
  return { contract: { ...contract, assumptions: [...contract.assumptions, ...of('assume')], guarantees: [...contract.guarantees, ...of('require')] }, rows: read.map((r) => r.row) };
}
