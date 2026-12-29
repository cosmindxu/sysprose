/**
 * Sequence-diagram builder (sequence view).
 *
 * A SysML v2 Sequence view shows **lifelines** — participating occurrences /
 * parts / actions — and the **time-ordered messages** exchanged between them
 * (docs/02 §4.1: "Lifelines and time-ordered message/event occurrences"). This
 * module projects the {@link Model} into the {@link SequenceDiagram} contract in
 * `./types.ts`.
 *
 * Message semantics in the abstract syntax are captured by *transfer* edges —
 * `SuccessionFlow` / `Flow` / `FlowUsage` carry an item from a source to a
 * target feature. When a model has such transfers we use them directly; when it
 * does not (a common early-modelling situation where only control flow exists),
 * we fall back to plain `Succession` control edges between action lifelines so
 * the view is still populated. Endpoints of the chosen edges become lifelines
 * (deduplicated, in first-appearance order); each edge becomes one message with
 * an incrementing `order` ({@link inOrder}) and its element name as the label.
 */

import type { ElementId, ElementRecord } from '@core/index';
import { Model } from '@core/index';
import { isUsage } from '@core/index';
import { isKindOf } from '@semantics/metaclasses';
import type { SequenceDiagram } from './types';

/** Best human label for an element. */
function labelOf(el: ElementRecord): string {
  return el.declaredName ?? el.declaredShortName ?? el.eClass;
}

/** Transfer / message-bearing edge metaclasses (preferred message source). */
const FLOW_KINDS = ['SuccessionFlow', 'Flow', 'FlowUsage'];
/** Control-flow edge metaclasses used as a fallback message source. */
const SUCCESSION_KINDS = ['Succession'];

/** Element ids in scope: the subtree of `rootId` (or the whole model), minus library elements. */
function scopeIds(model: Model, rootId: ElementId | undefined): Set<ElementId> {
  const ids = rootId
    ? new Set<ElementId>([rootId, ...model.descendants(rootId).map((d) => d.id)])
    : new Set<ElementId>(model.all().map((e) => e.id));
  for (const id of ids) {
    if (model.get(id)?.attrs.isLibrary === true) ids.delete(id);
  }
  return ids;
}

/** Edges of the given metaclasses in scope with both endpoints resolvable and in scope, in the order they are written. */
function edgesOf(model: Model, scope: Set<ElementId>, kinds: string[]): ElementRecord[] {
  const kindSet = new Set(kinds);
  return model.all().filter((el) => {
    if (!kindSet.has(el.eClass) || !scope.has(el.id)) return false;
    const [src, tgt] = [el.source?.[0], el.target?.[0]];
    return src !== undefined && tgt !== undefined && scope.has(src) && scope.has(tgt) && model.has(src) && model.has(tgt);
  });
}

/** An event of a part (`event occurrence e1;`, SysML v2 §7.9.5): a message to it is one to the part it is written in. */
const isEvent = (el: ElementRecord | undefined): boolean => el?.attrs.isEvent === true;
function lifelineOf(model: Model, id: ElementId): ElementId {
  const owner = model.get(model.get(id)?.ownerId ?? '');
  return isEvent(model.get(id)) && owner !== undefined && isUsage(owner.eClass) ? owner.id : id;
}

/**
 * The messages in the order the model states between them: by the successions between them and between their events (`first m1 then
 * m2;`, `then message m2 …;`, `event occurrence e1; then event occurrence e2;`), over other occurrences as well. Where nothing puts
 * one before the other they stand as written, and `note` says that this is not an order the model states.
 */
function inOrder(model: Model, scope: Set<ElementId>, edges: readonly ElementRecord[], control: boolean): { ordered: readonly ElementRecord[]; note?: string } {
  // A message is drawn at one height, so it and its events are one point. An event of a definition is one of every part of it, and
  // orders no two messages: they may be of different parts.
  const pointOf = new Map<ElementId, ElementId[]>();
  const add = (at: ElementId, e: ElementRecord): unknown => pointOf.set(at, [...(pointOf.get(at) ?? []), e.id]);
  for (const e of edges) {
    add(e.id, e);
    if (!control) for (const end of [e.source![0]!, e.target![0]!]) if (isEvent(model.get(end)) && lifelineOf(model, end) !== end) add(end, e);
  }
  const next = new Map<ElementId, Set<ElementId>>();
  const before = (a: ElementId, b: ElementId): void => {
    for (const x of pointOf.get(a) ?? [a]) next.set(x, new Set([...(next.get(x) ?? []), ...(pointOf.get(b) ?? [b])]));
  };
  // Where the steps are the lifelines, what leads into one comes before what leads out of it.
  for (const e of edges) if (control || e.eClass === 'SuccessionFlow') for (const f of edges) if (e.target![0] === f.source![0]) before(e.id, f.id);
  if (!control) {
    for (const id of scope) {
      const el = model.get(id);
      if (el === undefined) continue;
      if (el.eClass === 'Succession' && el.source?.[0] !== undefined && el.target?.[0] !== undefined) before(el.source[0], el.target[0]);
      if (el.attrs.succession === 'then' && el.ownerId !== null) {
        const beside = model.children(el.ownerId);
        const prior = beside.slice(0, beside.findIndex((c) => c.id === id)).filter((c) => isEvent(c) || c.attrs.isMessage === true || isKindOf(c.eClass, 'OccurrenceUsage')).at(-1);
        if (prior !== undefined) before(prior.id, id);
      }
    }
  }
  const ids = new Set(edges.map((e) => e.id));
  const later = new Map<ElementId, Set<ElementId>>();
  for (const id of ids) {
    const seen = new Set<ElementId>();
    for (let queue = [...(next.get(id) ?? [])], c = queue.pop(); c !== undefined; c = queue.pop()) if (!seen.has(c)) seen.add(c), queue.push(...(next.get(c) ?? []));
    later.set(id, seen);
  }
  const left = [...edges];
  const ordered: ElementRecord[] = [];
  while (left.length > 0) {
    const at = left.findIndex((e) => !left.some((f) => f !== e && later.get(f.id)!.has(e.id)));
    if (at < 0) return { ordered: edges, note: 'The order the model states between these messages cannot be drawn one message at a time. They stand as they are written.' };
    ordered.push(...left.splice(at, 1));
  }
  const whole = ordered.every((e, i) => i === 0 || later.get(ordered[i - 1]!.id)!.has(e.id));
  return { ordered, ...(whole ? {} : { note: 'The model states no order between some of these messages. Those stand as they are written.' }) };
}

/**
 * Build the sequence diagram for `model`, optionally scoped to the subtree
 * rooted at `rootId`. Prefers transfer (flow) edges for messages and falls back
 * to control-flow successions when the model has no transfers.
 */
export function buildSequence(model: Model, rootId?: ElementId): SequenceDiagram {
  const scope = scopeIds(model, rootId);

  const flows = edgesOf(model, scope, FLOW_KINDS);
  const { ordered: edges, note } = inOrder(model, scope, flows.length > 0 ? flows : edgesOf(model, scope, SUCCESSION_KINDS), flows.length === 0);

  const lifelines: SequenceDiagram['lifelines'] = [];
  const seen = new Set<ElementId>();
  const addLifeline = (id: ElementId): void => {
    if (seen.has(id)) return;
    const el = model.get(id);
    if (!el) return;
    seen.add(id);
    lifelines.push({ id, elementId: id, label: labelOf(el) });
  };

  const messages: SequenceDiagram['messages'] = [];
  let order = 0;
  for (const e of edges) {
    const from = lifelineOf(model, e.source![0]);
    const to = lifelineOf(model, e.target![0]);
    addLifeline(from);
    addLifeline(to);
    order += 1;
    messages.push({
      id: `msg:${e.id}`,
      fromLifeline: from,
      toLifeline: to,
      label: e.declaredName,
      order,
      elementId: e.id,
    });
  }

  return { lifelines, messages, ...(note === undefined ? {} : { note }) };
}
