/**
 * The interface control document (ICD): one row per connection, read from the
 * same facts the exchange-allocation rules judge — it is a READING, not a new
 * rule, and it reuses their helpers and their findings rather than copying them.
 *
 * SPEC. SysML v2 §7.12.1 (a port's directed features, read through `~` §7.12.3:
 * what leaves one end arrives at the other), §7.13 (connections and interfaces),
 * §7.15 (allocation). Method: Arcadia §20.4 (a functional exchange is implemented
 * by ONE component exchange), §21.9 (the items of an exchange are those of the
 * interfaces on its ports), §19.10–19.11 (a physical link carries component
 * exchanges).
 *
 * STATUS per row, by shape (never by name):
 *  - UNCARRIED   a flow allocated to the row that its ports cannot carry, or
 *                between other components (an `exchange-allocation` finding);
 *  - CONSISTENT  something is allocated to the row and nothing is wrong with it;
 *  - UNUSED      the row carries items, nothing is allocated to it, and its
 *                scope (nearest package) allocates flows elsewhere;
 *  - UNJUDGED    nothing is allocated to it and its scope allocates no flows:
 *                the layer does not model the exchange allocation; or the standard
 *                leaves open which way the item of its flow goes (`undecided`).
 * The items are those of the two ports and of the ports in them (`i.x`).
 * The footer lists crossing flows allocated to no connection
 * (`exchange-unallocated`).
 */

import { hasOtherNames } from './reading-names';
import { pathValuesNested, relationReading, inItsNames } from './path-values';
import { answerCounts, answered, answerOfInterface, answerOfUnallocated, type AnswerCounts, type Answered } from './answer';
import type { ElementId, ElementRecord, Model } from '@core/index';
import { endsInheritedFrom, payloadOf } from './connectors';
import { redefinedClosure } from './inheritance';
import { declaredDefinitions, conjugationConflict, portConjugated, portItemsOf } from './port-conformance';
import {
  ALLOCATION_KINDS,
  buildIndex,
  endOwner,
  hostsOf,
  related,
  exchangeAllocation,
  exchangeUnallocated,
  FLOW_KINDS,
  label,
  LINK_KINDS,
  openDirection,
  scopeOf,
} from '../validation/rules-allocation';

export type IcdStatus = 'CONSISTENT' | 'UNCARRIED' | 'UNUSED' | 'UNJUDGED';

export interface IcdEnd {
  /** The part the end hangs on, qualified. */
  part: string;
  /** The port usage, qualified (undefined when the end is not a port). */
  port?: string;
  portDefinition?: string;
  conjugated: boolean;
  /** The two types that give a feature of the port opposite directions (`D`, `~D`): it is neither the one nor the other. */
  contradicts?: [string, string];
}

export interface IcdItem {
  item: string;
  /** `fromEnd` 0 means A to B, 1 means B to A. */
  direction: 'A->B' | 'B->A';
}

export interface IcdFlow {
  flow: string;
  item?: string;
  sender?: string;
  receiver?: string;
  /** Set when the flow is carried by a path of connections: this connection is hop `index` of `of` (Arcadia §20.5). */
  hop?: { index: number; of: number };
}

export interface IcdRow {
  connection: string;
  kind: string;
  ends: [IcdEnd, IcdEnd];
  items: IcdItem[];
  flows: IcdFlow[];
  /** Connections allocated to this one (a physical link carries them). */
  carries: string[];
  /** The links this connection is allocated to. */
  allocatedTo: string[];
  status: IcdStatus;
  findings: string[];
  /** What cannot be said of the row, and why; absent where there is nothing. */
  undecided?: string[];
}

export interface IcdReport {
  owner?: string;
  rows: (IcdRow & Answered)[];
  unallocated: ({ flow: string; message: string } & Answered)[];
  /** Of the connections and of the exchanges no connection carries. */
  answers: AnswerCounts;
  verdict: { uncarried: number; unallocated: number; exitCode: 0 | 1 | 2 };
}

const q = (model: Model, id: ElementId | undefined) => (id ? model.qualifiedName(id) || label(model, id) : '?');

function within(model: Model, el: ElementRecord, owner: ElementId): boolean {
  const seen = new Set<ElementId>();
  let cur: ElementId | null | undefined = el.id;
  while (cur && !seen.has(cur)) {
    if (cur === owner) return true;
    seen.add(cur);
    cur = model.get(cur)?.ownerId;
  }
  return false;
}

function endOf(model: Model, endId: ElementId | undefined): IcdEnd {
  const owner = endOwner(model, endId);
  const port = endId ? model.get(endId) : undefined;
  const isPort = port?.eClass === 'PortUsage';
  const conflict = isPort ? conjugationConflict(model, port.id) : undefined;
  return {
    part: q(model, owner?.id),
    ...(isPort ? { port: q(model, port.id), conjugated: portConjugated(model, port.id) } : { conjugated: false }),
    ...(isPort ? { portDefinition: declaredDefinitions(model, port.id)[0]?.declaredName } : {}),
    ...(conflict ? { contradicts: conflict.types } : {}),
  } as IcdEnd;
}

export function icdReport(model: Model, owner?: ElementId): IcdReport {
  if (hasOtherNames(model)) return inItsNames(model, icdReport, owner);
  model = relationReading(pathValuesNested(model));
  const inScope = (el: ElementRecord) => el.attrs.isLibrary !== true && (owner === undefined || within(model, el, owner));
  const findingsByAlloc = new Map<ElementId, string>();
  const undecidedByAlloc = new Map<ElementId, string>();
  for (const d of exchangeAllocation.run(model)) if (d.elementId) (d.severity === 'info' ? undecidedByAlloc : findingsByAlloc).set(d.elementId, d.message);

  // A flow allocated to several connections: number them along the path, from the source's component.
  const pathFlows = new Map<ElementId, ElementId[]>();
  for (const al of model.all()) {
    const f = al.source?.[0] ? model.get(al.source[0]) : undefined;
    const t = al.target?.[0] ? model.get(al.target[0]) : undefined;
    if (al.attrs.isLibrary === true || !ALLOCATION_KINDS.has(al.eClass) || !f || !t || !FLOW_KINDS.has(f.eClass) || !LINK_KINDS.has(t.eClass)) continue;
    const l = pathFlows.get(f.id) ?? [];
    if (!l.includes(t.id)) l.push(t.id);
    pathFlows.set(f.id, l);
  }
  const hopOf = new Map<string, { index: number; of: number }>();
  const idx = buildIndex(model);
  for (const [fid, conns] of pathFlows) {
    if (conns.length < 2) continue;
    const f = model.get(fid)!;
    const src = hostsOf(model, idx, endOwner(model, f.source?.[0]));
    const ends = (c: ElementId) => [endOwner(model, model.get(c)!.source?.[0]), endOwner(model, model.get(c)!.target?.[0])];
    const todo = [...conns];
    const order: ElementId[] = [];
    let at: ElementRecord | undefined;
    // the first hop touches the source's component; each next one shares the component the last one reached
    while (todo.length > 0) {
      const i = todo.findIndex((c) => ends(c).some((o) => o && (at ? related(model, at.id, o.id) : src.some((h) => related(model, h, o.id)))));
      const pick = i < 0 ? 0 : i;
      const c = todo.splice(pick, 1)[0]!;
      const [x, y] = ends(c);
      at = at ? (x && related(model, at.id, x.id) ? y : x) : x && src.some((h) => related(model, h, x.id)) ? y : x;
      order.push(c);
    }
    order.forEach((c, k) => hopOf.set(`${fid}|${c}`, { index: k + 1, of: order.length }));
  }

  const flowsOf = new Map<ElementId, IcdFlow[]>();
  const carries = new Map<ElementId, string[]>();
  const allocatedTo = new Map<ElementId, string[]>();
  const findings = new Map<ElementId, string[]>();
  const undecided = new Map<ElementId, string[]>();
  const allocScopes = new Set<ElementId | undefined>();
  for (const al of model.all()) {
    if (al.attrs.isLibrary === true || !ALLOCATION_KINDS.has(al.eClass)) continue;
    const from = al.source?.[0] ? model.get(al.source[0]) : undefined;
    const to = al.target?.[0] ? model.get(al.target[0]) : undefined;
    if (!from || !to || !LINK_KINDS.has(to.eClass)) continue;
    const push = <T>(m: Map<ElementId, T[]>, v: T) => m.set(to.id, [...(m.get(to.id) ?? []), v]);
    const msg = findingsByAlloc.get(al.id);
    if (msg) push(findings, msg);
    const open = undecidedByAlloc.get(al.id);
    if (open) push(undecided, open);
    if (FLOW_KINDS.has(from.eClass)) {
      allocScopes.add(scopeOf(model, al));
      const payload = payloadOf(from);
      push(flowsOf, {
        flow: q(model, from.id),
        ...(payload ? { item: payload } : {}),
        ...(hopOf.get(`${from.id}|${to.id}`) ? { hop: hopOf.get(`${from.id}|${to.id}`)! } : {}),
        ...(endOwner(model, from.source?.[0]) ? { sender: q(model, endOwner(model, from.source?.[0])!.id) } : {}),
        ...(endOwner(model, from.target?.[0]) ? { receiver: q(model, endOwner(model, from.target?.[0])!.id) } : {}),
      });
    } else if (LINK_KINDS.has(from.eClass)) {
      push(carries, q(model, from.id));
      allocatedTo.set(from.id, [...(allocatedTo.get(from.id) ?? []), q(model, to.id)]);
    }
  }

  const rows: IcdRow[] = [];
  for (const c of model.all()) {
    if (!LINK_KINDS.has(c.eClass) || !inScope(c)) continue;
    const a = c.source?.[0];
    const b = c.target?.[0];
    if (a === undefined || b === undefined) continue;
    const ends: [IcdEnd, IcdEnd] = [endOf(model, a), endOf(model, b)];
    const items: IcdItem[] = [];
    const openItems = new Set<string>();
    const seen = new Set<string>();
    [a, b].forEach((p, i) => {
      if (model.get(p)?.eClass !== 'PortUsage') return;
      for (const f of portItemsOf(model, p)) {
        if (f.open === 'readings') openItems.add(f.name);
        if (f.direction === undefined) continue; // which way it goes is not known
        const dirs: ('A->B' | 'B->A')[] =
          f.direction === 'inout' ? ['A->B', 'B->A'] : (f.direction === 'out') === (i === 0) ? ['A->B'] : ['B->A'];
        for (const direction of dirs) {
          const key = `${f.name}|${direction}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push({ item: f.name, direction });
          }
        }
      }
    });
    // A connection that redefines another with no ends of its own is that one, in its owner: what is allocated to it is on both.
    // Not one further up, which joined other parts before the one with its ends was written.
    const endsOf = endsInheritedFrom(model, c);
    const same = [c.id, ...(endsOf === undefined ? [] : redefinedClosure(model, c).filter((g) => g.id === endsOf.id || endsInheritedFrom(model, g)?.id === endsOf.id).map((g) => g.id))];
    const onIt = <T>(m: Map<ElementId, T[]>): T[] => same.flatMap((id) => m.get(id) ?? []);
    const flows = onIt(flowsOf);
    const car = onIt(carries);
    const found = onIt(findings);
    const open = onIt(undecided);
    const unsaid = [...open, ...[...openItems].map((name) => `item ${name}: ${openDirection(name)}`)];
    const status: IcdStatus =
      found.length > 0
        ? 'UNCARRIED'
        : open.length > 0
          ? 'UNJUDGED'
          : flows.length > 0 || car.length > 0
            ? 'CONSISTENT'
            : items.length + openItems.size > 0 && allocScopes.has(scopeOf(model, c))
              ? 'UNUSED'
              : 'UNJUDGED';
    rows.push({
      connection: q(model, c.id),
      kind: c.eClass,
      ends,
      items,
      flows,
      carries: car,
      allocatedTo: allocatedTo.get(c.id) ?? [],
      status,
      findings: found,
      ...(unsaid.length > 0 ? { undecided: unsaid } : {}),
    });
  }

  const unallocated = exchangeUnallocated
    .run(model)
    .filter((d) => d.elementId && inScope(model.get(d.elementId)!))
    .map((d) => ({ flow: q(model, d.elementId), message: d.message }));
  const uncarried = rows.filter((r) => r.status === 'UNCARRIED').length;
  const exitCode = rows.length === 0 && unallocated.length === 0 ? 2 : uncarried > 0 || unallocated.length > 0 ? 1 : 0;
  const said = answered(rows, answerOfInterface);
  const uncarriedFlows = answered(unallocated, answerOfUnallocated);
  return { ...(owner ? { owner: q(model, owner) } : {}), rows: said, unallocated: uncarriedFlows, answers: answerCounts('icd', [...said, ...uncarriedFlows]), verdict: { uncarried, unallocated: unallocated.length, exitCode } };
}

/** ` : D`, ` : ~D`, or both types where they contradict. */
export function icdEndType(x: IcdEnd): string {
  if (x.contradicts) return ` : ${x.contradicts.join(' and ')}, which contradict`;
  return x.portDefinition ? ` : ${x.conjugated ? '~' : ''}${x.portDefinition}` : '';
}

export function icdLines(r: IcdReport, name: string): string[] {
  const n = (s: IcdStatus) => r.rows.filter((x) => x.status === s).length;
  const out = [
    `${name}: ${r.rows.length} connection(s) — ${n('CONSISTENT')} CONSISTENT, ${n('UNCARRIED')} UNCARRIED, ${n('UNUSED')} UNUSED, ${n('UNJUDGED')} UNJUDGED; ${r.unallocated.length} crossing flow(s) allocated to no connection`,
  ];
  for (const w of r.rows) {
    const e = (x: IcdEnd) => `${x.port ?? x.part}${icdEndType(x)}`;
    out.push(`  ${w.status.padEnd(10)} ${w.connection}  ${e(w.ends[0])}  <->  ${e(w.ends[1])}`);
    for (const i of w.items) out.push(`      item ${i.item} ${i.direction}`);
    for (const f of w.flows) out.push(`      flow ${f.flow}${f.item ? ` (${f.item})` : ''}${f.hop ? ` (hop ${f.hop.index} of ${f.hop.of})` : ''}: ${f.sender ?? '?'} -> ${f.receiver ?? '?'}`);
    for (const c of w.carries) out.push(`      carries ${c}`);
    for (const m of w.findings) out.push(`      ! ${m}`);
    for (const m of w.undecided ?? []) out.push(`      ? ${m}`);
  }
  for (const u of r.unallocated) out.push(`  UNALLOCATED ${u.flow}: ${u.message}`);
  return out;
}
