/**
 * What the text links to a requirement: what satisfies it, what verifies it, what it is derived from. The reading of the three
 * for the reports that list links or count coverage. Not every reader asks it yet (TODO.md).
 *
 * A link has two ends, and three forms of the standard write one of them only, or neither as an edge:
 *  - `satisfy r;` with no `by`: "the satisfying feature is considered to be given by the containing definition or usage" (SysML
 *    v2 §7.21.4). Which elements that is, is the rule of `./path-values`, by which the checks read it; a definition
 *    that specialises the one it is in has it too.
 *  - `verify r;` in the objective of a verification case (§7.24.2): the case verifies r, and so does each case that has the
 *    objective from it, by its type or by specialising it.
 *  - a derivation connection (§9.6), `#derivation connection { end #original ::> a; end #derive ::> b; }`: b is derived from a.
 *    Where it is not told which end is which ({@link connectedAtPlaces}), it is no link, and {@link derivationsUnread} says why.
 *  - `#refinement dependency from p to a;` (§9.3.2.2.3): p refines a.
 *
 * Any other link is an edge, read as it is: its source is the related element and its target the requirement.
 * `satisfy r by S::c;` of an S that has redefined c away is none: it names no part ({@link goneFrom}).
 */
import { isDefinition, type ElementId, type ElementRecord, type Model } from '@core/index';
import { connectedAtPlaces } from './connected-ends';
import { generalizationsOf, redefinedClosure } from './inheritance';
import { hasKeyword } from './keywords';
import { familyReading } from './path-values';
import { goneFrom } from './promises';

export interface RequirementLink {
  /** What satisfies or verifies the requirement, or what it is derived from. */
  by: ElementId;
  requirement: ElementId;
  /** The element that says so: the `satisfy`, the `verify`, or the connection. */
  statement: ElementId;
}

interface Links {
  all: readonly RequirementLink[];
  to: ReadonlyMap<ElementId, readonly RequirementLink[]>;
}

const memos = new WeakMap<Model, { rev: number; of: Map<string, Links> }>();

function linksOfKind(model: Model, kind: string): Links {
  let memo = memos.get(model);
  if (memo === undefined || memo.rev !== model.rev) memos.set(model, (memo = { rev: model.rev, of: new Map() }));
  let links = memo.of.get(kind);
  if (links === undefined) {
    const said = model.ofKind(kind).flatMap((e) => {
      if ((e.source ?? []).length > 0) return goneFrom(model, e) === undefined ? edgeLinks(e, e.id) : [];
      if (e.attrs.isLibrary === true || (e.target ?? []).length === 0) return [];
      return kind === 'Satisfy' ? satisfiedByHolder(model, e) : kind === 'Verify' ? verifiedByCase(model, e) : [];
    });
    if (kind === 'Derive') said.push(...derivationConnections(model));
    if (kind === 'Refine') said.push(...refinements(model));
    const seen = new Set<string>();
    const all = said.filter((l) => { const key = JSON.stringify([l.by, l.requirement, l.statement]); return !seen.has(key) && seen.add(key); });
    const to = new Map<ElementId, RequirementLink[]>();
    for (const l of all) {
      const list = to.get(l.requirement);
      if (list) list.push(l);
      else to.set(l.requirement, [l]);
    }
    memo.of.set(kind, (links = { all, to }));
  }
  return links;
}

/** Every link the statements of the metaclass `kind` (`Satisfy`, `Verify`, `Derive`, or any other edge) make. */
export function requirementLinks(model: Model, kind: string): readonly RequirementLink[] {
  return linksOfKind(model, kind).all;
}

/** The links of these metaclasses to one requirement. */
export function linksToRequirement(model: Model, requirement: ElementId, kinds: Iterable<string>): RequirementLink[] {
  return [...kinds].flatMap((kind) => linksOfKind(model, kind).to.get(requirement) ?? []);
}

const edgeLinks = (e: ElementRecord, statement: ElementId): RequirementLink[] =>
  (e.source ?? []).flatMap((by) => (e.target ?? []).map((requirement) => ({ by, requirement, statement })));

/** `satisfy r;`, as the reading every check takes has it: said by the holder and each usage of it, and by each definition it is a general of. */
function satisfiedByHolder(model: Model, held: ElementRecord): RequirementLink[] {
  const reading = familyReading(model);
  if (reading === model) return [];
  const said = reading.ofKind('Satisfy')
    .filter((s) => s.id === held.id || s.id.startsWith(`${held.id}::by::`))
    .flatMap((s) => edgeLinks(s, held.id)).filter((l) => model.has(l.by));
  if (said.length === 0) return [];
  const special = model.all().filter((d) => isDefinition(d.eClass) && d.attrs.isLibrary !== true && generalizationsOf(model, d.id).some((g) => g.id === held.ownerId));
  return [...said, ...special.flatMap((d) => edgeLinks({ ...held, source: [d.id] }, held.id))];
}

/** `#refinement dependency from p to a;`: p is the more precise one (§9.3.2.2.3). */
const refinements = (model: Model): RequirementLink[] =>
  model.ofKind('Dependency').filter((d) => d.attrs.isLibrary !== true && hasKeyword(model, d.id, 'ModelingMetadata::Refinement')).flatMap((d) => edgeLinks(d, d.id));

const isCase = (e: ElementRecord): boolean => /^VerificationCase(?:Usage|Definition)$/.test(e.eClass) && e.attrs.isLibrary !== true;

function verifiedByCase(model: Model, verify: ElementRecord): RequirementLink[] {
  const holder = model.ancestors(verify.id).find(isCase);
  if (holder === undefined) return [];
  const cases = model.ofKind('VerificationCaseDefinition', 'VerificationCaseUsage')
    .filter((c) => c.id !== holder.id && isCase(c) && generalizationsOf(model, c.id).some((g) => g.id === holder.id));
  return [holder, ...cases].flatMap((c) => edgeLinks({ ...verify, source: [c.id] }, verify.id));
}

const DERIVATION: ReadonlySet<string> = new Set(['DerivationConnections::Derivation', 'DerivationConnections::derivations']);
/** What makes an end the original or a derived requirement: its keyword, or the library's feature it redefines. */
const ROLES = [
  ['original', 'RequirementDerivation::OriginalRequirementMetadata', /^DerivationConnections::(?:Derivation::originalRequirements?|originalRequirements)$/],
  ['derived', 'RequirementDerivation::DerivedRequirementMetadata', /^DerivationConnections::(?:Derivation::derivedRequirements|derivedRequirements)$/],
] as const;

/** The derivation connections that give no link because the text of their ends is not read, and why. */
export const derivationsUnread = (model: Model): { statement: ElementId; why: string }[] => derivationConnectionsRead(model).flatMap((c) => ('why' in c ? [c] : []));
const derivationConnections = (model: Model): RequirementLink[] => derivationConnectionsRead(model).flatMap((c) => ('why' in c ? [] : [c]));

function derivationConnectionsRead(model: Model): (RequirementLink | { statement: ElementId; why: string })[] {
  const roleOf = (end: ElementRecord): 'original' | 'derived' | undefined => {
    const line = [end, ...redefinedClosure(model, end)];
    return ROLES.find(([, keyword, feature]) => line.some((f) => hasKeyword(model, f.id, keyword) || feature.test(model.qualifiedName(f.id))))?.[0];
  };
  const endsOf = (id: ElementId): ElementRecord[] => model.children(id).filter((f) => f.attrs.isEnd === true && f.attrs.implicit !== true);
  const connected = (end: ElementRecord): ElementId[] => {
    const rels = model.relationshipsFrom(end.id);
    return rels.filter((r) => r.eClass === 'ReferenceSubsetting').flatMap((r) => r.target ?? []);
  };
  return model.ofKind('ConnectionUsage').filter((c) => c.attrs.isLibrary !== true).flatMap((c): (RequirementLink | { statement: ElementId; why: string })[] => {
    const line = [c, ...generalizationsOf(model, c.id)];
    if (!line.some((g) => DERIVATION.has(model.qualifiedName(g.id)) || hasKeyword(model, g.id, 'RequirementDerivation::DerivationMetadata'))) return [];
    const links = (ends: readonly { role: string | undefined; of: readonly ElementId[] }[]): RequirementLink[] => {
      const at = (role: string): ElementId[] => ends.filter((e) => e.role === role).flatMap((e) => e.of);
      return at('original').flatMap((by) => at('derived').map((requirement) => ({ by, requirement, statement: c.id })));
    };
    // By the ends a definition of the model declares, each by its name; which is which is told there or not at all.
    if (c.attrs.unparsedText !== undefined || line.slice(1).some((g) => g.attrs.isLibrary !== true && endsOf(g.id).length > 0)) {
      const read = connectedAtPlaces(model, c);
      if ('why' in read) return [{ statement: c.id, why: read.why }];
      return links(read.places.map(({ end, to }) => ({ role: end.map(roleOf).find((r) => r !== undefined), of: to })));
    }
    // The ends it writes, or `connect a to b` by the ends of the library's definition, in their order (KerML §7.4.6.2).
    const own = endsOf(c.id);
    const roles = line.slice(1).map((g) => endsOf(g.id)).find((ends) => ends.length > 0) ?? [];
    const ends = own.length > 0
      ? own.map((e, i) => ({ role: roleOf(e) ?? (roles[i] && roleOf(roles[i]!)), of: connected(e) }))
      : [c.source ?? [], c.target ?? []].map((of, i) => ({ role: roles[i] && roleOf(roles[i]!), of }));
    return links(ends);
  });
}
