/**
 * Physical link failure as a fault-tree basic event.
 *
 * A link declares its failure in the model with `@SysproseVerification::LinkFailure { }`
 * (a SysML v2 §7.27 metadata annotation on a connection or interface usage; the paths are read from the model's
 * allocation usages, `allocate flow to link` and `allocate link to link`, in the orientation `link-budgets` reads). The event is BINARY — "this link does not
 * carry its traffic" — and nothing more: no modes, probabilities, rates or ordering, and a refuted `LinkBudget`
 * never creates one (capacity adequacy is a design-time fact, a credible fault is an assumption).
 *
 * WHAT THE EVENT DOES. It withholds the γ equalities whose CARRIER PATHS are all failed; it is not a free-standing
 * boolean, because a leaf that withdrew nothing from obligation (3) would be decorative.
 *  - `allocate flow f to link L` makes `[L]` a carrier path of the equality for `f`;
 *  - `allocate link A to link B` extends a path ending at `A` by `B` (B carries A);
 *  - several paths are redundant delivery: the equality is withheld only when EVERY path holds a failed link;
 *  - an equality with no carrier path (a plain `bind`, an unallocated flow) is never withheld;
 *  - a `connection` γ edge (opt-in) is carried by the connection itself.
 *
 * Pure: no solver, no mutation. γ itself stays in `./refinement`, so the tree asks the same seam as `refine`.
 */

import type { ElementId, ElementRecord, Model } from '@core/index';
import { ALLOCATION_KINDS, LINK_KINDS } from '../validation/rules-allocation';
import type { ContractRef } from './contracts';
import { carriersOn, unfollowedAbout } from './keywords';
import type { GammaEdge } from './refinement';
import { LINK_FAILURE_DEFINITION, LINK_FAILURE_QUALIFIED_NAME } from './verification-vocabulary';

/** One declared link failure and the encoded equalities it can affect. */
export interface LinkFailureEvent {
  link: ContractRef;
  /** The encoded γ edges, by qualified name, whose delivery runs over this link. */
  carried: string[];
}

/** A `LinkFailure` carrier no link read: on something that is not a link. */
export interface UnreadLinkFailure {
  carrierId: ElementId;
  /** The element the carrier is written on. */
  holder: string;
  reason: string;
}

/** The census of carriers a model states, with the carrier paths of every encoded edge. */
export interface LinkFailureCensus {
  events: LinkFailureEvent[];
  unread: UnreadLinkFailure[];
  /** Per encoded γ edge id: the carrier paths, each a list of link ids. Absent when the edge has none. */
  paths: Map<ElementId, ElementId[][]>;
}

function isLinkFailureCarrier(el: ElementRecord): boolean {
  if (el.eClass !== 'MetadataUsage' || el.attrs.annotation !== true) return false;
  const type = el.attrs.type;
  return type === LINK_FAILURE_QUALIFIED_NAME || type === LINK_FAILURE_DEFINITION;
}

function refOf(model: Model, el: ElementRecord): ContractRef {
  return {
    id: el.id,
    eClass: el.eClass,
    ...(el.declaredName !== undefined ? { declaredName: el.declaredName } : {}),
    qualifiedName: model.qualifiedName(el.id),
  };
}

/** The carrier paths of every encoded edge: flow→link, extended through link→link allocations. */
function carrierPaths(model: Model, gamma: readonly GammaEdge[]): Map<ElementId, ElementId[][]> {
  const allocations = model.all().filter((el) => ALLOCATION_KINDS.has(el.eClass) && el.attrs.isLibrary !== true);
  const links = (id: ElementId | undefined): ElementRecord | undefined => {
    const el = id === undefined ? undefined : model.get(id);
    return el !== undefined && LINK_KINDS.has(el.eClass) ? el : undefined;
  };
  const targetsOf = (sourceId: ElementId): ElementId[] =>
    allocations
      .filter((al) => al.source?.[0] === sourceId && links(al.target?.[0]) !== undefined)
      .map((al) => al.target![0]!);
  const extend = (path: ElementId[], out: ElementId[][]): void => {
    const next = targetsOf(path[path.length - 1]!).filter((t) => !path.includes(t));
    if (next.length === 0) out.push(path);
    else for (const t of next) extend([...path, t], out);
  };
  const result = new Map<ElementId, ElementId[][]>();
  for (const edge of gamma) {
    const out: ElementId[][] = [];
    if (edge.kind === 'flow') for (const first of targetsOf(edge.id)) extend([first], out);
    else if (edge.kind === 'connection' && links(edge.id) !== undefined) extend([edge.id], out);
    if (out.length > 0) result.set(edge.id, out);
  }
  return result;
}

/** Read every `LinkFailure` carrier and the paths the encoded γ edges are carried over. Pure. */
export function linkFailureCensus(model: Model, gamma: readonly GammaEdge[]): LinkFailureCensus {
  const paths = carrierPaths(model, gamma);
  const events: LinkFailureEvent[] = [];
  const unread: UnreadLinkFailure[] = unfollowedAbout(model, isLinkFailureCarrier).map((u) => ({
    carrierId: u.carrier.id,
    holder: model.qualifiedName(u.carrier.ownerId ?? '') || u.carrier.id,
    reason: `what the \`${LINK_FAILURE_QUALIFIED_NAME}\` carrier written here annotates is not known (${u.sentence}), so no failure event was created for it`,
  }));
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    const carriers = carriersOn(model, el.id, isLinkFailureCarrier);
    if (carriers.length === 0) continue;
    if (!LINK_KINDS.has(el.eClass)) {
      for (const c of carriers) {
        unread.push({
          carrierId: c.id,
          holder: model.qualifiedName(el.id) || el.id,
          reason: `a \`${LINK_FAILURE_QUALIFIED_NAME}\` carrier is written on a ${el.eClass}, which is not a link (connection or interface usage), so no failure event was created`,
        });
      }
      continue;
    }
    // One event per link, however many carrier annotations it holds.
    const carried = gamma
      .filter((g) => (paths.get(g.id) ?? []).some((p) => p.includes(el.id)))
      .map((g) => g.qualifiedName);
    events.push({ link: refOf(model, el), carried });
  }
  return { events, unread, paths };
}

/**
 * The γ edge ids a set of failed links withholds: an edge with carrier paths is withheld when EVERY path holds a
 * failed link. An edge with no path is never withheld.
 */
export function withheldEdges(
  paths: ReadonlyMap<ElementId, ElementId[][]>,
  failed: ReadonlySet<ElementId>,
): Set<ElementId> {
  const out = new Set<ElementId>();
  if (failed.size === 0) return out;
  for (const [edge, ps] of paths) {
    if (ps.length > 0 && ps.every((p) => p.some((l) => failed.has(l)))) out.add(edge);
  }
  return out;
}
