/**
 * `exchange-allocation` — is an exchange allocated to an exchange that can carry it?
 *
 * WHY. SysML v2 §7.15 makes an allocation a binary connection between any two
 * elements and sets no consistency rule on it, so `allocate repFlow to cmdLink`
 * (a report flowing drone→ground put on a ground→drone command link) passed
 * silently, as did a flow put on a link between the wrong components and a
 * logical link put on a physical link between the wrong nodes. The rules below
 * are Arcadia's (Voirin, *Conception architecturale des systèmes basée sur les
 * modèles avec la méthode Arcadia*, 2018):
 *
 *  - §20.4: a functional exchange between functions allocated to two components
 *    is implemented by ONE AND ONLY ONE behavioural exchange BETWEEN THOSE TWO
 *    components;
 *  - §21.9: the items an exchange carries are consistent with those of the
 *    interfaces on the ports it joins — here, the flow's payload is a directed
 *    feature of the port on each side, `out` where it leaves and `in` where it
 *    arrives (§7.12.1, read through `~`, §7.12.3). A port in a port is a feature
 *    of it, so what it carries counts ({@link portItemsOf});
 *  - §19.10–19.11: a physical link carries behavioural exchanges between the
 *    components hosted on its two ends; a physical port is not oriented, so
 *    either order matches.
 *
 * SHAPE, NOT VOCABULARY. An exchange is any flow or connector; its ends are
 * reached through the owner of each end feature (an action for a flow between
 * parameters, a part for a port). The component an end sits on is the target
 * of an `allocate` from that owner, the part that performs it, or the owner
 * itself when it is a part. Two components match when they are the same, one
 * contains the other, or one subsets the other (a representative member of a
 * fleet). An end whose component is unknown is not judged.
 *
 * DELEGATION. A link ending on a port of an enclosing component whose only other connection, owned by that component, runs
 * one-to-one to a port of a component inside it (SysML v2 §7.12.2) reaches that inner component, so a function on the inner
 * one is carried and a function on a sibling the port does not delegate to is not (Arcadia §20.5). Any other shape reads as before.
 *
 * SEVERITY. Warning: the allocation is legal SysML v2; Arcadia's consistency is
 * a method rule. Findings are anchored on the allocation.
 */

import type { ElementId, ElementRecord, Model } from '@core/index';
import { payloadOf } from '../semantics/connectors';
import { resolveFullName } from '../semantics/bind';
import { generalizationsOf } from '../semantics/inheritance';
import { declaredDefinitions, declaredDirection, conjugationConflict, payloadDefinition, portItemsOf, type PortItem } from '../semantics/port-conformance';
import type { Diagnostic, ValidationRule } from './types';

export const FLOW_KINDS = new Set(['Flow', 'FlowUsage', 'SuccessionFlowUsage', 'ItemFlow', 'SuccessionFlow']);
export const LINK_KINDS = new Set(['ConnectionUsage', 'InterfaceUsage', 'Connector']);
export const ALLOCATION_KINDS = new Set(['Allocation', 'AllocationUsage']);
/** Features an end is reached through before its owner: ports, parameters, items. */
const END_FEATURE_KINDS = new Set(['PortUsage', 'ReferenceUsage', 'ItemUsage', 'AttributeUsage']);

const isExchange = (el: ElementRecord | undefined) =>
  el !== undefined && (FLOW_KINDS.has(el.eClass) || LINK_KINDS.has(el.eClass));

export function label(model: Model, id: ElementId | undefined): string {
  const el = id ? model.get(id) : undefined;
  if (!el) return String(id);
  const parts: string[] = [];
  let cur: ElementRecord | undefined = el;
  const seen = new Set<ElementId>();
  while (cur && !seen.has(cur.id) && parts.length < 3) {
    seen.add(cur.id);
    if (cur.declaredName) parts.unshift(cur.declaredName);
    cur = cur.ownerId ? model.get(cur.ownerId) : undefined;
  }
  return parts.join('::') || el.eClass;
}

/** What a port whose types contradict says of the feature `name`: nothing one can rely on. */
function bothWays(model: Model, port: ElementId, name: string): string {
  const types = conjugationConflict(model, port)?.types ?? ['a definition', 'its conjugate'];
  return `typed by ${types.join(' and by ')}: ${name} is \`in\` by one and \`out\` by the other, so it cannot be said to pass there (§7.12.3)`;
}

/** What a port carries, for a sentence. */
const carried = (items: readonly PortItem[]): string => items.map((f) => `${f.direction ?? 'in or out'} ${f.name}`).join(', ');

/** Why it is not said which way the item `name` of a port goes. */
export const openDirection = (name: string): string =>
  `which way ${name} goes there is not decided: a \`~\` stands on a port around it, and SysML v2 §7.12.1 and §7.12.3 can be read as turning it or not`;

/** The element an exchange end hangs on: the first owner of the end feature that is not itself a port, parameter or item. */
export function endOwner(model: Model, endId: ElementId | undefined): ElementRecord | undefined {
  let cur = endId ? model.get(endId) : undefined;
  const seen = new Set<ElementId>();
  while (cur && END_FEATURE_KINDS.has(cur.eClass) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = cur.ownerId ? model.get(cur.ownerId) : undefined;
  }
  return cur;
}

/**
 * Is `a` the same feature as `b`, a container of it, or does one subset the other?
 *
 * Containment is read through typing too: `ctl.sub` resolves to the feature
 * `Ctl::sub` owned by the definition `Ctl`, so a feature owned (at any depth) by
 * a definition of `outer`, or by one it specialises, is inside `outer`. A
 * component and its own sub-component are joined by delegation, never by a
 * component exchange between them (Arcadia §20.4).
 */
export function related(model: Model, a: ElementId, b: ElementId): boolean {
  if (a === b) return true;
  const within = (inner: ElementId, outer: ElementId) => {
    const defs = new Set<ElementId>();
    for (const d of declaredDefinitions(model, outer)) {
      defs.add(d.id);
      for (const g of generalizationsOf(model, d.id)) defs.add(g.id);
    }
    const seen = new Set<ElementId>();
    let cur = model.get(inner)?.ownerId ?? null;
    while (cur !== null && !seen.has(cur)) {
      if (cur === outer || defs.has(cur)) return true;
      seen.add(cur);
      cur = model.get(cur)?.ownerId ?? null;
    }
    return false;
  };
  if (within(a, b) || within(b, a)) return true;
  return generalizationsOf(model, a).some((g) => g.id === b) || generalizationsOf(model, b).some((g) => g.id === a);
}

export interface Index {
  /** Allocation targets by source, for allocations whose source is not an exchange. */
  allocatedTo: Map<ElementId, ElementId[]>;
  /** Parts that `perform` an action, by the action. */
  performedBy: Map<ElementId, ElementId[]>;
}

export function buildIndex(model: Model): Index {
  const allocatedTo = new Map<ElementId, ElementId[]>();
  const performedBy = new Map<ElementId, ElementId[]>();
  const push = (m: Map<ElementId, ElementId[]>, k: ElementId, v: ElementId) => {
    const l = m.get(k);
    if (l) l.push(v);
    else m.set(k, [v]);
  };
  for (const el of model.userAll()) {
    if (el.attrs.isLibrary === true) continue;
    if (ALLOCATION_KINDS.has(el.eClass)) {
      const s = el.source?.[0];
      const t = el.target?.[0];
      if (s !== undefined && t !== undefined && !isExchange(model.get(s))) push(allocatedTo, s, t);
    } else if (el.eClass === 'PerformActionUsage' && el.ownerId) {
      // `perform x;` carries the performed action as a ReferenceSubsetting (SysML v2 §7.17.6).
      for (const r of model.relationshipsFrom(el.id)) {
        if (r.eClass !== 'ReferenceSubsetting' && r.eClass !== 'Subsetting') continue;
        for (const t of r.target ?? []) {
          push(performedBy, t, el.ownerId);
        }
      }
    }
  }
  return { allocatedTo, performedBy };
}

/**
 * The components `owner` sits on: itself when it is not an action-like
 * behaviour, else what it (or an enclosing action) is allocated to or
 * performed by. Empty when unknown.
 */
export function hostsOf(model: Model, idx: Index, owner: ElementRecord | undefined): ElementId[] {
  if (!owner) return [];
  const behaviour = (e: ElementRecord) => /Action|State|Calculation|Case/.test(e.eClass);
  let cur: ElementRecord | undefined = owner;
  const seen = new Set<ElementId>();
  while (cur && behaviour(cur) && !seen.has(cur.id)) {
    seen.add(cur.id);
    const hosts = [...(idx.allocatedTo.get(cur.id) ?? []), ...(idx.performedBy.get(cur.id) ?? [])];
    if (hosts.length > 0) return hosts;
    const up: ElementRecord | undefined = cur.ownerId ? model.get(cur.ownerId) : undefined;
    if (up && !behaviour(up) && up.eClass !== 'Package' && up.eClass !== 'Namespace' && !up.eClass.endsWith('Definition')) return [up.id];
    cur = up;
  }
  return cur && !behaviour(cur) ? [cur.id] : [];
}

/** The components a part is deployed on: its allocation targets, else itself (containment counts in `related`). */
function deployedOn(idx: Index, part: ElementRecord): ElementId[] {
  return [part.id, ...(idx.allocatedTo.get(part.id) ?? [])];
}

const matches = (model: Model, as: ElementId[], b: ElementRecord | undefined) =>
  b !== undefined && as.some((a) => related(model, a, b.id));

function conformsTo(model: Model, feature: ElementRecord, def: ElementRecord): boolean {
  return declaredDefinitions(model, feature.id).some(
    (d) =>
      d.id === def.id ||
      generalizationsOf(model, d.id).some((g) => g.id === def.id) ||
      generalizationsOf(model, def.id).some((g) => g.id === d.id),
  );
}

export const exchangeAllocation: ValidationRule = {
  id: 'exchange-allocation',
  description:
    'An exchange is allocated to an exchange whose ends are on other components, whose ports do not carry its item the same way, or to more than one exchange (Arcadia §19.10–19.11, §20.4, §21.9).',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const mk = (message: string, elementId: ElementId, severity: 'warning' | 'info' = 'warning') =>
      out.push({ id: `exchange-allocation#${n++}`, ruleId: 'exchange-allocation', severity, message, elementId });
    const idx = buildIndex(model);
    const flowTargets = new Map<ElementId, ElementId[]>();
    // Delegation (SysML v2 §7.12.2; Arcadia §20.5): a link that ends on a port of an enclosing component whose only other
    // connection, owned by that component, runs one-to-one to a port of a component inside it reaches THAT inner component.
    const portLinks = new Map<ElementId, ElementId[]>();
    for (const c of model.userAll()) {
      if (c.attrs.isLibrary === true || !LINK_KINDS.has(c.eClass)) continue;
      for (const e of [c.source?.[0], c.target?.[0]]) if (e) portLinks.set(e, [...(portLinks.get(e) ?? []), c.id]);
    }
    const underOf = (id: ElementId, anc: ElementId): boolean => {
      const seen = new Set<ElementId>();
      for (let cur = model.get(id)?.ownerId ?? null; cur !== null && !seen.has(cur); cur = model.get(cur)?.ownerId ?? null) {
        if (cur === anc) return true;
        seen.add(cur);
      }
      return false;
    };
    const linkOwner = (linkId: ElementId, endId: ElementId | undefined): ElementRecord | undefined => {
      let owner = endOwner(model, endId);
      let port = endId ? model.get(endId) : undefined;
      let from = linkId;
      const seen = new Set<ElementId>();
      while (owner && port?.eClass === 'PortUsage' && !seen.has(port.id)) {
        seen.add(port.id);
        const hops = portLinks.get(port.id) ?? [];
        if (hops.length !== 2 || !hops.includes(from)) break;
        const inner = model.get(hops.find((h) => h !== from)!);
        if (!inner || inner.ownerId !== owner.id) break;
        const nextPort = [inner.source?.[0], inner.target?.[0]].find((e) => e !== port!.id);
        const nextOwner = nextPort ? endOwner(model, nextPort) : undefined;
        if (!nextPort || !nextOwner || !underOf(nextOwner.id, owner.id)) break;
        owner = nextOwner;
        port = model.get(nextPort);
        from = inner.id;
      }
      return owner;
    };
    // Items (§21.9): the payload leaves through an `out` feature and arrives through an `in` one.
    const checkItems = (from: ElementRecord, ends: ElementId[], what: string, anchor: ElementId) => {
      const payload = payloadOf(from);
      const pdef = payload ? payloadDefinition(model, from.id, payload) : undefined;
      if (!pdef) return;
      const [sendEnd, recvEnd] = ends as [ElementId, ElementId];
      for (const [port, want] of [
        [sendEnd, 'out'],
        [recvEnd, 'in'],
      ] as const) {
        const feats = portItemsOf(model, port);
        if (feats.length === 0) continue;
        const conforming = feats.filter((f) => conformsTo(model, f.el, pdef));
        const pname = pdef.declaredName ?? payload;
        if (conforming.length === 0) {
          mk(
            `${what}: the flow carries ${pname}, but port ${label(model, port)} has no feature of that kind (it carries ${carried(feats)}); the items of an exchange are those of the interfaces on its ports (Arcadia §21.9, SysML v2 §7.12.1).`,
            anchor,
          );
          break; // the other port says the same thing
        } else if (!conforming.some((f) => f.direction === want || f.direction === 'inout')) {
          const open = conforming.find((f) => f.open === 'readings');
          if (open !== undefined) {
            mk(`${what}: whether the flow's ${pname} passes port ${label(model, port)} is not said; ${openDirection(open.name)}.`, anchor, 'info');
            continue;
          }
          const both = conforming.find((f) => f.open === 'contradicts');
          const shown = conforming[0]!;
          mk(
            both ? `${what}: the flow's ${pname} passes port ${label(model, port)}, ${bothWays(model, port, both.name)}.` :
            `${what}: the flow's ${pname} ${want === 'out' ? 'leaves' : 'arrives'} through port ${label(model, port)}, where ${shown.name} is \`${shown.direction}\`; it must be \`${want}\` there (§7.12.1, read through \`~\`, §7.12.3; Arcadia §21.9).`,
            anchor,
          );
        }
      }
    };

    // A flow allocated to several DIFFERENT connections is judged as a set below (a path, §20.5).
    for (const al of model.userAll()) {
      if (al.attrs.isLibrary === true || !ALLOCATION_KINDS.has(al.eClass)) continue;
      const f = al.source?.[0] ? model.get(al.source[0]) : undefined;
      const t = al.target?.[0] ? model.get(al.target[0]) : undefined;
      if (!f || !t || !FLOW_KINDS.has(f.eClass) || !LINK_KINDS.has(t.eClass)) continue;
      const l = flowTargets.get(f.id);
      if (l) l.push(t.id);
      else flowTargets.set(f.id, [t.id]);
    }
    // A set that holds a connection joining the flow's own components directly is the §20.4 case:
    // the extra ones are judged one by one and counted as "more than one".
    const direct = (id: ElementId): boolean => {
      const f = model.get(id)!;
      const fh = [f.source?.[0], f.target?.[0]].map((e) => hostsOf(model, idx, endOwner(model, e)));
      if (fh.some((h) => h.length === 0)) return true;
      return [...new Set(flowTargets.get(id))].some((t) => {
        const o = [model.get(t)?.source?.[0], model.get(t)?.target?.[0]].map((e) => linkOwner(t, e));
        return (matches(model, fh[0]!, o[0]) && matches(model, fh[1]!, o[1])) || (matches(model, fh[0]!, o[1]) && matches(model, fh[1]!, o[0]));
      });
    };
    const multi = (id: ElementId) => new Set(flowTargets.get(id)).size > 1 && !direct(id);

    for (const al of model.userAll()) {
      if (al.attrs.isLibrary === true || !ALLOCATION_KINDS.has(al.eClass)) continue;
      const from = al.source?.[0] ? model.get(al.source[0]) : undefined;
      const to = al.target?.[0] ? model.get(al.target[0]) : undefined;
      if (!from || !to || !isExchange(from) || !to || !LINK_KINDS.has(to.eClass)) continue;
      const what = `"${label(model, from.id)}" allocated to "${label(model, to.id)}"`;

      // The two ends of each exchange, as the element each hangs on.
      const fEnds = [from.source?.[0], from.target?.[0]];
      const tEnds = [to.source?.[0], to.target?.[0]];
      if (fEnds.some((e) => e === undefined) || tEnds.some((e) => e === undefined)) continue;
      const tOwners = tEnds.map((e) => linkOwner(to.id, e));

      if (FLOW_KINDS.has(from.eClass)) {
        // ── a functional exchange onto a component exchange (§20.4, §21.9)
        if (multi(from.id)) continue;
        const fHosts = fEnds.map((e) => hostsOf(model, idx, endOwner(model, e)));
        if (fHosts.some((h) => h.length === 0)) continue;
        const forward = matches(model, fHosts[0]!, tOwners[0]) && matches(model, fHosts[1]!, tOwners[1]);
        const reverse = matches(model, fHosts[0]!, tOwners[1]) && matches(model, fHosts[1]!, tOwners[0]);
        const on = (h: ElementId[]) => h.map((x) => label(model, x)).join(' or ');
        if (!forward && !reverse) {
          mk(
            `${what}: the flow runs from a function on ${on(fHosts[0]!)} to one on ${on(fHosts[1]!)}, but the link joins ${label(model, tOwners[0]?.id)} and ${label(model, tOwners[1]?.id)}; a functional exchange is implemented by an exchange between the components its functions are allocated to (Arcadia §20.4).`,
            al.id,
          );
          continue;
        }
        checkItems(from, forward ? [tEnds[0]!, tEnds[1]!] : [tEnds[1]!, tEnds[0]!], what, al.id);
      } else {
        // ── a component exchange onto a physical link (§19.10–19.11): unordered ends.
        const fOwners = fEnds.map((e) => endOwner(model, e));
        if (fOwners.some((o) => o === undefined) || tOwners.some((o) => o === undefined)) continue;
        const dep = fOwners.map((o) => deployedOn(idx, o!));
        const forward = matches(model, dep[0]!, tOwners[0]) && matches(model, dep[1]!, tOwners[1]);
        const reverse = matches(model, dep[0]!, tOwners[1]) && matches(model, dep[1]!, tOwners[0]);
        if (!forward && !reverse) {
          mk(
            `${what}: the exchange joins ${label(model, fOwners[0]!.id)} and ${label(model, fOwners[1]!.id)}, but the link joins ${label(model, tOwners[0]!.id)} and ${label(model, tOwners[1]!.id)}, and they are not deployed there; a link carries exchanges between the components hosted on its ends (Arcadia §19.10–19.11).`,
            al.id,
          );
        }
      }
    }

    // One and only one (§20.4), or a PATH of exchanges (§20.5, §19.12).
    for (const [flow, targets] of flowTargets) {
      const distinct = [...new Set(targets)];
      if (distinct.length < 2) continue;
      if (!multi(flow)) {
        mk(`"${label(model, flow)}" is allocated to ${distinct.length} exchanges (${distinct.map((t) => label(model, t)).join(', ')}); a functional exchange is implemented by one and only one exchange (Arcadia §20.4).`, [...model.all()].find((a) => ALLOCATION_KINDS.has(a.eClass) && a.source?.[0] === flow && a.target?.[0] === distinct[1])?.id ?? flow);
        continue;
      }
      const anchor = [...model.all()].find(
        (a) => ALLOCATION_KINDS.has(a.eClass) && a.source?.[0] === flow && a.target?.[0] === distinct[1],
      )?.id ?? flow;
      const f = model.get(flow)!;
      const names = distinct.map((t) => label(model, t)).join(', ');
      const what = `"${label(model, flow)}" allocated to ${distinct.length} exchanges (${names})`;
      const conns = distinct.map((t) => model.get(t)!);
      const ends = conns.map((c) => [linkOwner(c.id, c.source?.[0]), linkOwner(c.id, c.target?.[0])] as const);
      if (ends.some(([x, y]) => !x || !y)) continue;
      // Nodes: the components the connections join, merged when one is the other or contains it.
      const nodes: ElementId[] = [];
      const nodeOf = (o: ElementRecord) => {
        let i = nodes.findIndex((n) => related(model, n, o.id));
        if (i < 0) i = nodes.push(o.id) - 1;
        return i;
      };
      const edges = ends.map(([x, y]) => [nodeOf(x!), nodeOf(y!)] as const);
      const pair = (e: readonly [number, number]) => `${Math.min(...e)}-${Math.max(...e)}`;
      if (new Set(edges.map(pair)).size === 1) {
        mk(`"${label(model, flow)}" is allocated to ${distinct.length} exchanges (${names}); a functional exchange is implemented by one and only one exchange (Arcadia §20.4).`, anchor);
        continue;
      }
      const deg = nodes.map((_, i) => edges.filter((e) => e[0] === i || e[1] === i).length);
      const comp = nodes.map((_, i) => i);
      const find = (i: number): number => (comp[i] === i ? i : (comp[i] = find(comp[i]!)));
      for (const [x, y] of edges) comp[find(x)] = find(y);
      const nameN = (i: number) => label(model, nodes[i]);
      if (new Set(nodes.map((_, i) => find(i))).size > 1) {
        mk(`${what} do not form a path: they leave a gap (${nodes.map((_, i) => i).filter((i) => find(i) !== find(0)).map(nameN).join(', ')} is not joined to ${nameN(0)}); an exchange carried by several component exchanges needs them to join end to end (Arcadia §20.5, §19.12).`, anchor);
        continue;
      }
      const cyc = edges.length >= nodes.length;
      if (deg.some((d) => d > 2) || cyc) {
        const bad = deg.findIndex((d) => d > 2);
        mk(`${what} do not form a path: ${cyc && bad < 0 ? 'they close a cycle' : `${nameN(bad)} is joined by ${deg[bad]} of them, a branch`}; an exchange is carried along a simple path of component exchanges (Arcadia §20.5, §19.12).`, anchor);
        continue;
      }
      const extremes = deg.map((d, i) => (d === 1 ? i : -1)).filter((i) => i >= 0);
      const fHosts = [f.source?.[0], f.target?.[0]].map((e) => hostsOf(model, idx, endOwner(model, e)));
      if (fHosts.some((h) => h.length === 0)) continue;
      const hostsNode = (h: ElementId[], i: number) => h.some((x) => related(model, x, nodes[i]!));
      const start = extremes.find((i) => hostsNode(fHosts[0]!, i) && hostsNode(fHosts[1]!, extremes.find((j) => j !== i)!));
      if (start === undefined) {
        const on = (h: ElementId[]) => h.map((x) => label(model, x)).join(' or ');
        mk(`${what} form the path ${nameN(extremes[0]!)} to ${nameN(extremes[1]!)}, but the flow runs from a function on ${on(fHosts[0]!)} to one on ${on(fHosts[1]!)}; the ends of the path must be the components its functions are allocated to (Arcadia §20.5, §20.4).`, anchor);
        continue;
      }
      // Walk from the source's component, checking the items hop by hop.
      let cur = start;
      const left = new Set(edges.map((_, i) => i));
      while (left.size > 0) {
        const i = [...left].find((k) => edges[k]![0] === cur || edges[k]![1] === cur)!;
        left.delete(i);
        const c = conns[i]!;
        const fwd = edges[i]![0] === cur;
        const [s, t] = [c.source![0]!, c.target![0]!];
        checkItems(f, fwd ? [s, t] : [t, s], `${what}, hop ${distinct.length - left.size} of ${distinct.length} (${label(model, c.id)})`, anchor);
        cur = fwd ? edges[i]![1] : edges[i]![0];
      }
    }
    return out;
  },
};

/** The nearest enclosing package (or namespace) of an element: the scope a layer's allocations are read in. */
export function scopeOf(model: Model, el: ElementRecord): ElementId | undefined {
  const seen = new Set<ElementId>();
  let cur: ElementRecord | undefined = el.ownerId ? model.get(el.ownerId) : undefined;
  while (cur && !seen.has(cur.id)) {
    if (cur.eClass === 'Package' || cur.eClass === 'LibraryPackage') return cur.id;
    seen.add(cur.id);
    cur = cur.ownerId ? model.get(cur.ownerId) : undefined;
  }
  return undefined;
}

/**
 * `exchange-unallocated` — a flow between functions on two components that no
 * connection carries (Arcadia §20.4: a functional exchange between functions on
 * two components is implemented by one and only one component exchange between
 * them; `exchange-allocation` owns "more than one").
 *
 * OPT-IN BY SHAPE. Judged only in a scope (nearest owning package) that already
 * allocates at least one flow to a connection: that is a layer modelling the
 * functional-to-component exchange allocation. A scope with none is silent.
 * A flow whose functions share a host (same, containing or subsetting
 * component), or whose end has no known host, is not judged.
 */
export const exchangeUnallocated: ValidationRule = {
  id: 'exchange-unallocated',
  description:
    'A flow between functions on two different components, in a scope that allocates flows to connections, is allocated to no connection (Arcadia §20.4).',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    const scopes = new Set<ElementId | undefined>();
    const allocated = new Set<ElementId>();
    for (const al of model.userAll()) {
      if (al.attrs.isLibrary === true || !ALLOCATION_KINDS.has(al.eClass)) continue;
      const from = al.source?.[0] ? model.get(al.source[0]) : undefined;
      const to = al.target?.[0] ? model.get(al.target[0]) : undefined;
      if (from && to && FLOW_KINDS.has(from.eClass) && LINK_KINDS.has(to.eClass)) {
        scopes.add(scopeOf(model, al));
        allocated.add(from.id);
      }
    }
    if (scopes.size === 0) return out;
    const idx = buildIndex(model);
    let n = 0;
    for (const f of model.userAll()) {
      if (f.attrs.isLibrary === true || !FLOW_KINDS.has(f.eClass) || allocated.has(f.id)) continue;
      if (!scopes.has(scopeOf(model, f))) continue;
      const a = f.source?.[0];
      const b = f.target?.[0];
      if (a === undefined || b === undefined) continue;
      // "between functions": a flow from a part to a part is the components' own, and nothing carries it.
      if (![a, b].every((e) => /Action|State|Calculation|Case/.test(endOwner(model, e)?.eClass ?? ''))) continue;
      const ha = hostsOf(model, idx, endOwner(model, a));
      const hb = hostsOf(model, idx, endOwner(model, b));
      if (ha.length === 0 || hb.length === 0) continue;
      if (ha.some((x) => hb.some((y) => related(model, x, y)))) continue;
      const on = (h: ElementId[]) => h.map((x) => label(model, x)).join(' or ');
      out.push({
        id: `exchange-unallocated#${n++}`,
        ruleId: 'exchange-unallocated',
        severity: 'warning',
        message: `"${label(model, f.id)}" crosses from ${on(ha)} to ${on(hb)} and no connection carries it; allocate it to the connection between them (Arcadia §20.4).`,
        elementId: f.id,
      });
    }
    return out;
  },
};

/**
 * `function-port-allocation` — a function's parameter allocated to a port
 * (Arcadia §20.3: each functional port is carried by a component port).
 * Judged only where `allocate fn.p to comp.q;` is written, with `q` a port:
 *  - the port belongs to a host of the function (or a part it contains, or that
 *    subsets it);
 *  - the port carries the parameter's item in the parameter's direction
 *    (`out` by `out`, `in` by `in`, `inout` either), read through conjugation;
 *  - the item conforms (as for `exchange-allocation`, §21.9).
 */
export const functionPortAllocation: ValidationRule = {
  id: 'function-port-allocation',
  description:
    'A function parameter is allocated to a port that is not on a component hosting the function, or that does not carry its item in its direction (Arcadia §20.3, §21.9).',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    let idx: Index | undefined;
    let typed: Map<ElementId, ElementRecord[]> | undefined;
    const usagesOf = (def: ElementRecord): ElementRecord[] | undefined => {
      if (!typed) {
        typed = new Map();
        for (const e of model.userAll()) {
          if (e.attrs.isLibrary === true || !e.eClass.endsWith('Usage')) continue;
          for (const d of declaredDefinitions(model, e.id)) typed.set(d.id, [...(typed.get(d.id) ?? []), e]);
        }
      }
      return typed.get(def.id);
    };
    let n = 0;
    const mk = (message: string, elementId: ElementId, severity: 'warning' | 'info' = 'warning') =>
      out.push({ id: `function-port-allocation#${n++}`, ruleId: 'function-port-allocation', severity, message, elementId });
    for (const al of model.userAll()) {
      if (al.attrs.isLibrary === true || !ALLOCATION_KINDS.has(al.eClass)) continue;
      const p = al.source?.[0] ? model.get(al.source[0]) : undefined;
      const q = al.target?.[0] ? model.get(al.target[0]) : undefined;
      if (!p || !q || q.eClass !== 'PortUsage' || isExchange(p)) continue;
      // A parameter is a directed feature of the function, whatever kind it is written with (`out x : I`, `out item x : I`).
      if (p.eClass !== 'ReferenceUsage' && p.eClass !== 'PortUsage' && !(END_FEATURE_KINDS.has(p.eClass) || p.eClass === 'PartUsage' ? declaredDirection(model, p.id) !== undefined : false)) continue;
      const fn = p.ownerId ? model.get(p.ownerId) : undefined;
      if (!fn || !/Action|Calculation/.test(fn.eClass)) continue;
      const what = `"${label(model, p.id)}" allocated to port "${label(model, q.id)}"`;
      idx ??= buildIndex(model);
      // `allocate ex.cmd to d.cmdIn` resolves to the features of the DEFINITIONS the
      // usages are typed by, so a definition stands for the usages typed by it.
      // The path as written says which usage: `f0.p` is f0's, though the feature is its definition's.
      const usageOf = (chain: unknown): ElementRecord | undefined => {
        const head = typeof chain === 'string' ? /^(.+)\.(?:'(?:\\.|[^'\\])*'|[^.'\s]+)$/.exec(chain.trim())?.[1] : undefined;
        return head === undefined ? undefined : resolveFullName(model, head, al.ownerId, { exclude: al.id });
      };
      const fnUsage = usageOf(al.attrs.sourceChain);
      const isDef = fnUsage === undefined && fn.eClass.endsWith('Definition');
      const hosts = isDef ? (usagesOf(fn) ?? []).flatMap((u) => hostsOf(model, idx!, u)) : hostsOf(model, idx, fnUsage ?? fn);
      const owner = usageOf(al.attrs.targetChain) ?? (q.ownerId ? model.get(q.ownerId) : undefined);
      const onOwner = (h: ElementId) =>
        owner !== undefined &&
        (related(model, h, owner.id) ||
          (owner.eClass.endsWith('Definition') &&
            declaredDefinitions(model, h).some((d) => d.id === owner.id || generalizationsOf(model, d.id).some((g) => g.id === owner.id))));
      if (hosts.length > 0 && owner && !hosts.some(onOwner)) {
        mk(`${what}: the port is on ${label(model, owner.id)}, but the function runs on ${[...new Set(hosts)].map((h) => label(model, h)).join(' or ')}; a functional port is carried by a port of the component that hosts the function (Arcadia §20.3).`, al.id);
        continue;
      }
      const feats = portItemsOf(model, q.id);
      const dir = declaredDirection(model, p.id);
      const def = declaredDefinitions(model, p.id)[0];
      if (feats.length === 0 || !def || dir === undefined) continue;
      const conforming = feats.filter((f) => conformsTo(model, f.el, def));
      if (conforming.length === 0) {
        mk(`${what}: the parameter carries ${def.declaredName}, but the port has no feature of that kind (it carries ${carried(feats)}); a functional port is carried by a port carrying the same item (Arcadia §20.3, §21.9).`, al.id);
      } else if (conforming.every((f) => f.open === 'contradicts')) {
        mk(`${what}: the parameter is \`${dir}\`, and the port is one ${bothWays(model, q.id, conforming[0]!.name)}.`, al.id);
      } else if (dir !== 'inout' && !conforming.some((f) => f.direction === dir || f.direction === 'inout')) {
        const open = conforming.find((f) => f.open === 'readings');
        if (open !== undefined) {
          mk(`${what}: whether the port carries the \`${dir}\` parameter is not said; ${openDirection(open.name)}.`, al.id, 'info');
          continue;
        }
        mk(`${what}: the parameter is \`${dir}\` but ${conforming[0]!.name} is \`${conforming[0]!.direction}\` on the port; an \`${dir}\` parameter is carried by a port that carries the item ${dir === 'out' ? 'out' : 'in'} (Arcadia §20.3, SysML v2 §7.12.1).`, al.id);
      }
    }
    return out;
  },
};
