/**
 * A CONTRACT AS IT BINDS: what a requirement says itself, what it inherits from its definition and from what it specialises, and what
 * the requirements in it say, each of which is a required constraint of it (SysML 7.21.2). {@link contractsOf} files each clause
 * once, on the element that writes it, which is right for a list; a promise of `requirement P : D;` is a promise of what D says.
 *
 * ONE RULE says where a clause is read: in the requirement asked about, for all that it says or inherits, so that `c` in a clause of D
 * is the subject P has; and one of a requirement in it, in that one where it has a subject of its own (which is the same subject,
 * 7.21.2), else in the one around it. A requirement in it that assumes something says no more than `assumed implies required`.
 *
 * What is not read that way is a clause that is REFUSED, with the reason, and never one left out.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { REQUIREMENT_KINDS } from '@core/metamodel';
import { clauseRoleOf, readRelation, refusedClausesOf, type Contract, type ContractClause } from './contracts';
import { effectiveFeatures, effectiveNameOf, generalizationsOf } from './inheritance';
import type { Obligation } from './obligations';
import { isNonNormativeStatement } from './statement-kind';
import type { DerivationMemo } from './units-eval';

type Role = 'assume' | 'require';
/** One clause with the element it is read in, or why it is not read. */
interface Said {
  clause: ElementRecord;
  role: Role;
  text: string;
  within: ElementId;
  refused?: string;
}

const WHOLE = new WeakSet<Obligation>();
/** Is the row one of {@link wholeContract}'s, read in a requirement and of no one instance? */
export const isWholeRow = (o: Obligation): boolean => WHOLE.has(o);

const REQUIREMENTS = new Set<string>(REQUIREMENT_KINDS);
const words = (el: ElementRecord): string => `\`${el.declaredName ?? el.declaredShortName ?? 'a requirement with no name'}\``;
const subjectOf = (features: readonly ElementRecord[]): ElementRecord | undefined => features.find((f) => f.attrs.requirementRole === 'subject' && f.attrs.isLibrary !== true);

/** What `req` says, read in `within`. */
function saidBy(model: Model, req: ElementRecord, within: ElementId, around: ReadonlySet<ElementId>): Said[] {
  const out: Said[] = [];
  const features = effectiveFeatures(model, req.id).filter((f) => f.attrs.isLibrary !== true);
  for (const f of features) {
    const role = clauseRoleOf(f);
    const text = typeof f.attrs.expression === 'string' ? f.attrs.expression.trim() : '';
    if (role !== undefined && f.attrs.negated === true && text === '') continue; // listed below
    if (role !== undefined) {
      out.push({ clause: f, role, text, within, ...(text === '' ? { refused: `what ${words(f)} ${role === 'assume' ? 'assumes' : 'requires'} is written elsewhere, and is not read here` } : {}) });
      continue;
    }
    if (f.attrs.requirementRole === 'frame' && f.declaredName !== undefined) out.push({ clause: f, role: 'require', text: '', within, refused: `the concern ${words(f)} is not read here` });
    if (!REQUIREMENTS.has(f.eClass) || isNonNormativeStatement(model, f.id)) continue;
    out.push(...inIt(model, f, features, within, around));
  }
  for (const g of [req, ...generalizationsOf(model, req.id)]) {
    if (g.attrs.isLibrary === true) continue;
    for (const r of refusedClausesOf(model, g.id)) if (r.role !== 'assert') out.push({ clause: g, role: r.role, text: r.written, within, refused: `\`${r.written}\` is not read` });
  }
  return out;
}

/** What the requirement `q` in one with `features` adds to it: a required constraint of that one. */
function inIt(model: Model, q: ElementRecord, features: readonly ElementRecord[], within: ElementId, around: ReadonlySet<ElementId>): Said[] {
  const not = (why: string): Said[] => [{ clause: q, role: 'require', text: '', within, refused: `the requirement ${words(q)} in it ${why}` }];
  if (around.has(q.id)) return not('holds itself');
  if (q.attrs.isRef === true || q.attrs.isVariant === true) return not('is only referred to, and is not read here');
  if (q.attrs.multiplicity !== undefined && String(q.attrs.multiplicity) !== '1') return not(`is there [${String(q.attrs.multiplicity)}] times, and is not read here`);
  const [mine, theirs] = [subjectOf(effectiveFeatures(model, q.id)), subjectOf(features)];
  const given = mine?.attrs.value;
  if (given !== undefined && String(given).trim() !== (theirs === undefined ? '' : effectiveNameOf(model, theirs))) return not('is of another subject, and is not read here');
  const said = saidBy(model, q, mine === undefined ? within : q.id, new Set([...around, q.id]));
  const [assumed, required] = [said.filter((s) => s.role === 'assume'), said.filter((s) => s.role === 'require')];
  if (assumed.length === 0) return required;
  return required.map((r) => {
    const refused = r.refused ?? assumed.find((a) => a.refused !== undefined)?.refused ?? (assumed.some((a) => a.within !== r.within) ? `what ${words(q)} assumes is not read together with what a requirement in it requires` : undefined);
    return refused !== undefined ? { ...r, refused } : { ...r, text: `(${assumed.map((a) => `(${a.text})`).join(' and ')}) implies (${r.text})` };
  });
}

/** `contract` with all that it says, and the rows of what it does not write itself; `undefined` where it writes all of it. */
export function wholeContract(model: Model, contract: Contract, memo: DerivationMemo): { contract: Contract; rows: Obligation[] } | undefined {
  const req = model.get(contract.id);
  if (req === undefined || !REQUIREMENTS.has(req.eClass)) return undefined;
  const own = new Set([...contract.assumptions, ...contract.guarantees].map((c) => c.id));
  const more = saidBy(model, req, req.id, new Set([req.id])).filter((s) => !own.has(s.clause.id));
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
  const of = (role: Role): ContractClause[] => read.filter((r) => r.clause.role === role).map((r) => r.clause);
  for (const r of read) WHOLE.add(r.row);
  return { contract: { ...contract, assumptions: [...contract.assumptions, ...of('assume')], guarantees: [...contract.guarantees, ...of('require')] }, rows: read.map((r) => r.row) };
}
