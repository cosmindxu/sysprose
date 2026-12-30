/**
 * A FEATURE THE MODEL GIVES TWO VALUES HAS NONE. One rule, asked by every reader and the same for both spellings of a value.
 *
 * What bindings join in one instance is one feature there, through however many levels they are written on: a definition, what it
 * specialises, a usage of it, the part around that, the package. Where the values written for it with `=` differ (one that redefines
 * another among them: it may not), or where none is written with `=` and its defaults differ, it has no value there; nor has what is
 * computed from it. An assert takes no side: it is checked against a value. In another instance the same feature may well have one.
 *
 * And where they agree, that value is the one it has there. A reader that found the relation to hold where it does not at the values
 * written, or the other way round, took another in its place (an assert's, or that of the part beside it), and is not believed.
 *
 * Each feature is named here by the instance it is in and by the first feature it redefines, whatever it is called there; what a
 * reference that says nothing of its own has is named by the thing the reference is ({@link ./one-thing}).
 */
import { isDefinition, isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { isBindingEdge } from './connectors';
import {
  baseIdOf,
  compareWrittenValues,
  type Constant,
  enclosedBindingFrame,
  hasUserBindings,
  isAsserted,
  outsideBindingsOf,
  pathBelow,
  relationAtConstants,
  relationNamesOf,
  sharedDefinitions,
  spelledIn,
  writtenConstant,
} from './defining-equation';
import { resolveFullName } from './bind';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf, isEmptyCopy, redefinedClosure } from './inheritance';
import { isPackage } from './asked-names';
import { namesOf, statedBy } from './connected-ends';
import { quantityRefsIn } from './units-eval';
import { parseRelationBody } from './unit-literals';

/** A relation as it is read: `el` with the element whose names it reads as its owner, in the instance of that one where it has several. */
export interface ReadRelation {
  el: ElementRecord;
  expression: string;
  instance?: string;
  /** What a reader says of it, to be held against the values written. */
  said?: boolean;
}

/** A feature in one instance; `reader` is the element that instance is one of. */
interface Slot {
  key: string;
  feature: ElementRecord;
  reader: ElementId;
  instance: string;
}

/** Of each relation, why it is not judged, or `undefined`; `replaced` as for {@link variablesInDispute}. */
export function valuesInDispute(model: Model, relations: readonly ReadRelation[], replaced: ReadonlySet<ElementId> = new Set()): (string | undefined)[] {
  if (relations.length === 0 || !mayDispute(model)) return relations.map(() => undefined);
  const walk = new Joins(model);
  const asked = relations.map(({ el, expression, instance }) => new Map(relationNamesOf(expression).flatMap((n): [string, Slot][] => {
    const slot = walk.slotOf(el, n, instance);
    return slot === undefined ? [] : [[n, slot]];
  })));
  const why = walk.disputed(asked.flatMap((slots) => [...slots.values()]), replaced);
  return relations.map(({ expression, said }, k) => {
    const slots = asked[k]!;
    const reason = [...slots.values()].map((s) => why.get(s.key)).find((x) => x !== undefined);
    if (reason !== undefined || said === undefined || replaced.size > 0 || ![...slots.values()].some((s) => walk.isJoined(s))) return reason;
    const holds = relationAtConstants(expression, (n) => walk.worthOf(slots.get(n)));
    return holds === undefined || holds === said ? undefined : NOT_AS_WRITTEN;
  });
}

const NOT_AS_WRITTEN = 'the value this was read at is not the one the model writes for it there, and an assert, or the value of another part, does not stand in its place';

/**
 * Those of the solver's variables `keys` that have two values: a feature where it is declared, or `feature@instance`. A feature of
 * `replaced` is given another value than the model's (searched, or set by the caller): its own, and any default it meets, give way.
 * And those that `values` has at another number than the one written, with what is computed from them.
 */
export function variablesInDispute(model: Model, keys: readonly string[], replaced: ReadonlySet<ElementId> = new Set(), values: ReadonlyMap<string, number> = new Map()): string[] {
  if (keys.length === 0 || !mayDispute(model)) return [];
  const walk = new Joins(model);
  const asked = keys.flatMap((key) => {
    const slot = walk.slotOfVariable(key);
    return slot === undefined ? [] : [{ key, slot }];
  });
  const why = walk.disputed(asked.map((a) => a.slot), replaced, new Map(asked.flatMap(({ key, slot }) => (values.has(key) ? [[slot.key, values.get(key)!]] : []))));
  return asked.filter((a) => why.has(a.slot.key)).map((a) => a.key);
}

const isWritten = (g: ElementRecord): boolean => g.attrs.isLibrary !== true && g.attrs.value !== undefined && g.attrs.value !== null && g.attrs.initialValue !== true;

/** The values written for the feature `f` that hold there: all with `=`, or else its nearest default. */
function valuesHeldBy(model: Model, f: ElementRecord): ElementRecord[] {
  const written = [f, ...redefinedClosure(model, f)].filter(isWritten);
  const bound = written.filter((g) => g.attrs.defaultValue !== true);
  return bound.length > 0 ? bound : written.slice(0, 1);
}

/** The first two of `held` that differ: with `=`, or, where nothing is written with `=`, two defaults. */
function twoThatDiffer(held: readonly ElementRecord[]): readonly [ElementRecord, ElementRecord] | undefined {
  const bound = held.filter((g) => g.attrs.defaultValue !== true);
  const among = [...new Set(bound.length > 0 ? bound : held)];
  for (const a of among) for (const b of among) if (a !== b && compareWrittenValues(a, b) === 'differs') return [a, b];
  return undefined;
}

/** What is joined, step by step, into groups. */
class Groups {
  private readonly up = new Map<string, string>();
  of(key: string): string {
    let at = key;
    for (let next = this.up.get(at); next !== undefined; next = this.up.get(at)) at = next;
    if (at !== key) this.up.set(key, at);
    return at;
  }
  join(a: string, b: string): void {
    const [x, y] = [this.of(a), this.of(b)];
    if (x !== y) this.up.set(x, y);
  }
}

const MAY_DISPUTE = new WeakMap<Model, { rev: number; may: boolean; /** Is a value written with `=` for a feature this one is joined to in some instance? */ isFixed: (id: ElementId) => boolean }>();

/** Can two values meet through a binding at all, in whatever instance? Asked of the features as declared: most models end here. */
function mayDispute(model: Model): boolean {
  const hit = MAY_DISPUTE.get(model);
  if (hit?.rev === model.rev) return hit.may;
  let may = false;
  let isFixed = (_: ElementId): boolean => false;
  if (hasUserBindings(model)) {
    const groups = new Groups();
    const written: ElementRecord[] = [];
    const asserted: ElementId[] = [];
    const bound: ElementId[] = [];
    const tie = (f: ElementRecord): void => redefinedClosure(model, f).forEach((g) => groups.join(f.id, g.id));
    for (const el of model.all()) {
      if (el.attrs.isLibrary === true) continue;
      if (isBindingEdge(el)) {
        const [a, b] = [el.source?.[0], el.target?.[0]].map((id) => (id === undefined ? undefined : model.get(id)));
        if (a === undefined || b === undefined) continue;
        tie(a);
        tie(b);
        groups.join(a.id, b.id);
        bound.push(a.id);
      } else if (isAsserted(el) && typeof el.attrs.expression === 'string' && el.ownerId !== null) {
        const read = sharedDefinitions(model).denote(el.ownerId);
        for (const n of relationNamesOf(el.attrs.expression)) {
          const f = read.get(n)?.feature;
          if (f === undefined) continue;
          tie(f);
          asserted.push(f.id);
        }
      } else if (isUsage(el.eClass) && isWritten(el)) {
        tie(el);
        written.push(el);
      }
    }
    const of = new Map<string, ElementRecord[]>();
    for (const w of written) {
      const list = of.get(groups.of(w.id));
      if (list === undefined) of.set(groups.of(w.id), [w]);
      else list.push(w);
    }
    // Or can an assert come in the place of a value that a binding brings?
    const joined = new Set(bound.map((id) => groups.of(id)));
    const fixed = new Set(written.filter((w) => w.attrs.defaultValue !== true).map((w) => groups.of(w.id)));
    isFixed = (id) => fixed.has(groups.of(id));
    may = asserted.some((id) => joined.has(groups.of(id)) && of.has(groups.of(id))) || [...of.values()].some((all) => [true, false].some((isDefault) => twoThatDiffer(all.filter((g) => (g.attrs.defaultValue === true) === isDefault)) !== undefined));
  }
  MAY_DISPUTE.set(model, { rev: model.rev, may, isFixed });
  return may;
}

/** The bindings that hold in the instances some features are in, and in all that those lead to. */
class Joins {
  private readonly definitions;
  private readonly groups = new Groups();
  private readonly slots = new Map<string, Slot>();
  /** `bind P::m = M` of a package gives M's value to m in every P: a value of one P is none of M's, nor of the next P's. */
  private readonly lent: [to: string, from: string][] = [];
  /** What a feature is computed from: by its value, or by an assert where it has none. */
  private readonly from: { key: string; reads: string[] }[] = [];
  private readonly queue: { instance: string; reader: ElementId }[] = [];
  /** Features of parts that go on without end: what else joins them is not found. */
  private readonly endless = new Set<string>();
  private readonly read = new Map<string, Map<string, string>>();
  private readonly worth = new Map<string, Constant | undefined>();
  private members = new Map<string, Slot[]>();
  private replaced: ReadonlySet<ElementId> = new Set();
  private readonly seen = new Set<string>();
  /** Is there a reference whose value names a thing? */
  private readonly hasThings: boolean;

  constructor(private readonly model: Model) {
    this.definitions = sharedDefinitions(model);
    // A binding of a package on parts of its own holds once, where it is written.
    this.hasThings = model.all().some((f) => f.attrs.isLibrary !== true && typeof f.attrs.value === 'string' && isUsage(f.eClass) && this.thingOf(f) !== undefined);
    const across = new Set<ElementId>();
    for (const el of model.all()) {
      if (this.hasThings && el.attrs.isLibrary !== true && isBindingEdge(el) && el.ownerId !== null && this.bindsAcross(el, el.ownerId)) across.add(el.ownerId);
      const owner = el.attrs.isLibrary === true || !isBindingEdge(el) || el.ownerId === null ? undefined : model.get(el.ownerId);
      const ofDefinition = [el.source?.[0], el.target?.[0]].some((id) => id !== undefined && model.ancestors(id).some((a) => isDefinition(a.eClass) && !isPackage(a)));
      if (owner !== undefined && isPackage(owner) && !ofDefinition) this.join(el, owner.id, undefined, pathBelow(model, el.source?.[0], owner.id), pathBelow(model, el.target?.[0], owner.id));
    }
    // One that a part has on what it only refers to is met from the thing as well, in every part that has it.
    for (const el of across.size === 0 ? [] : model.all()) {
      if (el.attrs.isLibrary === true || isPackage(el) || !isUsage(el.eClass)) continue;
      if (across.has(el.id) || generalizationsOf(model, el.id).some((g) => across.has(g.id))) this.queue.push({ instance: this.definitions.instanceNameOf(el.id), reader: el.id });
    }
  }

  /** Does an end of the binding `edge` of `owner` go through a reference to a thing? */
  private bindsAcross(edge: ElementRecord, owner: ElementId): boolean {
    return [edge.source?.[0], edge.target?.[0]].some((id) => {
      const names = pathBelow(this.model, id, owner)?.split('.') ?? [];
      return names.some((_, k) => k > 0 && this.thingOf(this.definitions.denote(owner).get(names.slice(0, k).join('.'))?.feature) !== undefined);
    });
  }

  /** The path to the thing that `f` is, where its value is a plain one and nothing else is said of it. */
  private thingOf(f: ElementRecord | undefined): string | undefined {
    if (f === undefined || !(f.attrs.isRef === true || ['PartUsage', 'ItemUsage', 'PortUsage'].includes(f.eClass))) return undefined;
    const text = statedBy(this.model, f)?.attrs.value;
    if (typeof text !== 'string' || namesOf(text.trim()) === undefined) return undefined;
    const isSaidOf = [f, ...redefinedClosure(this.model, f)].some((g) => g.attrs.isLibrary !== true && this.model.children(g.id).some((c) => isUsage(c.eClass) && !isEmptyCopy(this.model, c)));
    return isSaidOf ? undefined : text.trim();
  }

  /** The feature `path` names, read by `el` from its owner (or itself) in the instance `instance` of it; one around the owner where that has none of the name. */
  slotOf(el: ElementRecord, path: string, instance?: string, deep = 0): Slot | undefined {
    const names = path.split('.');
    for (let k = 1; this.hasThings && k < names.length && deep < 10; k++) {
      const by = this.slotAt(el, names.slice(0, k).join('.'), instance);
      const thing = this.thingOf(by?.feature);
      const slot = by === undefined || thing === undefined ? undefined : this.slotOf({ ...by.feature, ownerId: by.reader }, [thing, ...names.slice(k)].join('.'), by.instance, deep + 1);
      if (slot !== undefined) return slot;
    }
    return this.slotAt(el, path, instance);
  }

  private slotAt(el: ElementRecord, path: string, instance?: string): Slot | undefined {
    const { model, definitions } = this;
    for (const root of [el.ownerId, el.id]) {
      const d = root === null ? undefined : definitions.denote(root).get(path);
      const at = d === undefined ? undefined : definitions.instancesRead(el, [path], instance).get(path);
      if (d === undefined || at === undefined) continue;
      return this.slot(d.feature, d.reader, at);
    }
    const [head, ...rest] = path.split('.');
    const named = el.ownerId === null ? undefined : resolveFullName(model, head!, el.ownerId);
    if (named === undefined || named.ownerId === null || named.attrs.isLibrary === true || !isUsage(named.eClass) || named.ownerId === el.ownerId) return undefined;
    const name = effectiveNameOf(model, named);
    const around = instance === undefined ? undefined : definitions.framesAbove(instance)?.find((f) => f.reader === named.ownerId)?.instance;
    const d = name === undefined ? undefined : definitions.denote(named.ownerId).get([name, ...rest].join('.'));
    if (d === undefined) return undefined;
    const at = definitions.instancesRead({ ...el, ownerId: named.ownerId }, [[name, ...rest].join('.')], around).values().next().value;
    return at === undefined ? undefined : this.slot(d.feature, d.reader, at);
  }

  /** The feature a variable of the solver stands for: a bare id where it is declared, `id@instance::name` in that instance. */
  slotOfVariable(key: string): Slot | undefined {
    const el = this.model.get(baseIdOf(key));
    const name = el === undefined ? undefined : effectiveNameOf(this.model, el);
    if (el === undefined || name === undefined) return undefined;
    if (!key.includes('@')) return this.slotOf(el, name);
    const symbol = key.slice(key.indexOf('@') + 1);
    const frame = this.definitions.framesAbove(symbol)?.find((f) => symbol === `${f.instance}::${name}`);
    return frame === undefined ? undefined : this.slot(this.definitions.denote(frame.reader).get(name)?.feature ?? el, frame.reader, frame.instance);
  }

  private slot(feature: ElementRecord, reader: ElementId, instance: string): Slot {
    const key = `${(redefinedClosure(this.model, feature).at(-1) ?? feature).id}@${instance}`;
    let slot = this.slots.get(key);
    if (slot === undefined) {
      slot = { key, feature, reader, instance };
      this.slots.set(key, slot);
      if (nestsItself(this.model, instance, reader)) this.endless.add(key);
      else for (const f of this.definitions.framesAbove(instance) ?? []) this.queue.push(f);
    }
    if (this.endless.has(key)) return slot;
    // A relation of a definition reads the feature as that has it: what redefines it in the instance is the one that holds there.
    if (this.isBelow(feature, slot.feature)) slot.feature = feature;
    const [now, before] = [reader, slot.reader].map((id) => this.model.get(id));
    if (now !== undefined && before !== undefined && this.isBelow(now, before)) slot.reader = reader;
    this.queue.push({ instance, reader });
    return slot;
  }

  /** Does `a` redefine or specialise `b`? */
  private isBelow(a: ElementRecord, b: ElementRecord): boolean {
    return a.id !== b.id && (redefinedClosure(this.model, a).some((g) => g.id === b.id) || generalizationsOf(this.model, a.id).some((g) => g.id === b.id));
  }

  private computed(slot: Slot, el: ElementRecord, names: readonly string[], instance: string): (string | undefined)[] {
    const keys = names.map((n) => this.slotOf(el, n, instance)?.key);
    this.from.push({ key: slot.key, reads: keys.filter((k) => k !== undefined) });
    return keys;
  }

  /** The features of `asked` and all that hangs together with them that have no value, each with the reason. */
  disputed(asked: readonly Slot[], replaced: ReadonlySet<ElementId> = new Set(), solved: ReadonlyMap<string, number> = new Map()): Map<string, string> {
    this.replaced = replaced;
    const read = new Map<Slot, string>();
    for (;;) {
      for (let next = this.queue.pop(); next !== undefined; next = this.queue.pop()) this.hold(next.instance, next.reader);
      const open = [...this.slots.values()].filter((s) => read.get(s) !== `${s.feature.id} ${s.reader}`);
      if (open.length === 0) break;
      for (const s of open) {
        read.set(s, `${s.feature.id} ${s.reader}`);
        const text = valuesHeldBy(this.model, s.feature)[0]?.attrs.value;
        if (typeof text !== 'string') continue;
        const names = quantityRefsIn(text) ?? [];
        const keys = this.computed(s, { ...s.feature, ownerId: s.reader }, names, s.instance);
        this.read.set(s.key, new Map(names.flatMap((n, k): [string, string][] => (keys[k] === undefined ? [] : [[n, keys[k]]]))));
      }
    }
    const members = this.members;
    for (const s of this.slots.values()) {
      const list = members.get(this.groups.of(s.key));
      if (list === undefined) members.set(this.groups.of(s.key), [s]);
      else list.push(s);
    }
    const why = new Map<string, string>();
    for (const slots of members.values()) {
      const two = this.isAlone(slots) ? undefined : twoThatDiffer(this.heldIn(slots));
      const reason =
        two !== undefined
          ? `bindings join two values that differ (${two.map((g) => shown(this.model, g)).join(' and ')}), and the model does not say which one is meant`
          : slots.some((s) => this.endless.has(s.key))
            ? 'it is bound along parts that contain one another without end'
            : slots.some((s) => solved.has(s.key) && this.isJoined(s) && this.isElsewhere(s, solved.get(s.key)!))
              ? NOT_AS_WRITTEN
              : undefined;
      if (reason !== undefined) for (const s of slots) why.set(s.key, reason);
    }
    for (let grew = why.size > 0 && asked.length > 0; grew; ) {
      grew = false;
      for (const { key, reads } of this.from) {
        const bad = why.has(key) ? undefined : reads.find((r) => why.has(r));
        if (bad === undefined) continue;
        for (const s of members.get(this.groups.of(key)) ?? []) why.set(s.key, why.get(bad)!);
        grew = true;
      }
    }
    return why;
  }

  /** The values that hold for a feature that `slots` are, where those of `replaced` have none of their own. */
  private heldIn(slots: readonly Slot[]): ElementRecord[] {
    const isKept = (s: Slot): boolean => ![s.feature, ...redefinedClosure(this.model, s.feature)].some((g) => this.replaced.has(g.id));
    const isBound = (g: ElementRecord): boolean => g.attrs.defaultValue !== true;
    const own = slots.filter(isKept).flatMap((s) => valuesHeldBy(this.model, s.feature));
    // A part that has a value of its own keeps it: that the package's binding says another is told of the binding.
    if (own.some(isBound)) return own.filter(isBound);
    const lenders = slots.length === 0 ? [] : this.lendersOf(slots[0]!);
    // Nor is a default lent where some part has a value written with `=` for it, which reaches the others through the package's feature (decision 10).
    const isFixed = MAY_DISPUTE.get(this.model)?.isFixed;
    const held = [...own, ...lenders.filter(isKept).flatMap((s) => valuesHeldBy(this.model, s.feature)).filter((g) => isBound(g) || isFixed?.(g.id) !== true)];
    // A default gives way to a value written with `=`, and to one put in the place of the model's.
    return held.some(isBound) || ![...slots, ...lenders].every(isKept) ? held.filter(isBound) : held;
  }

  /** The features that a package's bindings on a definition give `slot`'s feature the value of, with those they are joined to. */
  private lendersOf(slot: Slot): Slot[] {
    const group = this.groups.of(slot.key);
    return [...new Set(this.lent.flatMap(([to, from]) => (this.groups.of(to) === group ? (this.members.get(this.groups.of(from)) ?? []) : [])))];
  }

  private isAlone(slots: readonly Slot[]): boolean {
    return slots.length === 1 && this.lendersOf(slots[0]!).length === 0;
  }

  /** Is `slot`, or a feature its value is computed from, joined to another by a binding? */
  isJoined(slot: Slot, seen = new Set<string>()): boolean {
    if (seen.has(slot.key)) return false;
    seen.add(slot.key);
    if (!this.isAlone(this.members.get(this.groups.of(slot.key)) ?? [slot])) return true;
    return [...(this.read.get(slot.key)?.values() ?? [])].some((k) => this.slots.has(k) && this.isJoined(this.slots.get(k)!, seen));
  }

  /** The number written for a feature in its instance, exactly, by itself or by those it is joined to; none where the values are not known to agree. */
  worthOf(slot: Slot | undefined): Constant | undefined {
    if (slot === undefined) return undefined;
    const group = this.groups.of(slot.key);
    if (this.worth.has(group)) return this.worth.get(group);
    // One that is computed from itself has none.
    this.worth.set(group, undefined);
    const slots = this.members.get(group) ?? [slot];
    const held = [...new Set(this.heldIn(slots))];
    const [first] = held;
    if (first === undefined || held.some((g) => g !== first && compareWrittenValues(first, g) !== 'same')) return undefined;
    const from = [...slots, ...this.lendersOf(slot)].find((s) => valuesHeldBy(this.model, s.feature).includes(first))!;
    const names = this.read.get(from.key);
    const found = writtenConstant(first, (n) => this.worthOf(this.slots.get(names?.get(n) ?? '')));
    this.worth.set(group, found);
    return found;
  }

  /** Is `solved` another number than the one written for `slot`? Asked of plain numbers only. */
  private isElsewhere(slot: Slot, solved: number): boolean {
    const c = this.worthOf(slot);
    if (c === undefined || c.dimension !== undefined) return false;
    const v = Number(c.si.num) / Number(c.si.den);
    return Number.isFinite(v) && Math.abs(solved - v) > 1e-6 * Math.max(1, Math.abs(v));
  }

  /** Every binding and assert of the types of `readerId`, read for its instance `instance`. */
  private hold(instance: string, readerId: ElementId): void {
    const { model } = this;
    const reader = model.get(readerId);
    if (reader === undefined || isPackage(reader) || this.seen.has(`${readerId} ${instance}`)) return;
    this.seen.add(`${readerId} ${instance}`);
    for (const holder of [reader, ...generalizationsOf(model, readerId).filter((g) => g.attrs.isLibrary !== true)]) {
      for (const c of model.children(holder.id)) {
        if (isBindingEdge(c)) {
          const [a, b] = [pathBelow(model, c.source?.[0], holder.id), pathBelow(model, c.target?.[0], holder.id)];
          const up = (a === undefined) === (b === undefined) ? undefined : enclosedBindingFrame(model, c, holder, instance);
          if (up === undefined) this.join(c, readerId, instance, a, b);
          else this.join(c, up.reader, up.instance, up.ends[0], up.ends[1]);
        } else if (isAsserted(c) && typeof c.attrs.expression === 'string') this.asserted({ ...c, ownerId: readerId }, c.attrs.expression, instance);
      }
      for (const { binding, ends } of outsideBindingsOf(model, holder.id)) {
        const [a, b] = ends.map((path, k) => (path !== undefined ? this.end(binding, readerId, instance, path) : this.own([binding.source, binding.target][k]?.[0])));
        if (a === undefined || b === undefined) continue;
        if (ends[0] !== undefined && ends[1] !== undefined) this.groups.join(a.key, b.key);
        else this.lent.push(ends[0] !== undefined ? [a.key, b.key] : [b.key, a.key]);
      }
    }
  }

  /** An asserted equation gives a value to a feature that has none. */
  private asserted(el: ElementRecord, expression: string, instance: string): void {
    const node = parseRelationBody(expression)?.node;
    if (node?.kind !== 'binary' || (node.op !== '==' && node.op !== '=')) return;
    for (const side of [node.left, node.right]) {
      if (side.kind !== 'ref') continue;
      const name = side.path.join('.');
      const slot = this.slotOf(el, name, instance);
      if (slot !== undefined && valuesHeldBy(this.model, slot.feature).length === 0) this.computed(slot, el, relationNamesOf(expression).filter((n) => n !== name), instance);
    }
  }

  private end(edge: ElementRecord, reader: ElementId, instance: string | undefined, path: string): Slot | undefined {
    return this.slotOf({ ...edge, ownerId: reader }, spelledIn(this.definitions, reader, path), instance);
  }

  /** A feature of a package: one, wherever it is read. */
  private own(id: ElementId | undefined): Slot | undefined {
    const el = id === undefined ? undefined : this.model.get(id);
    const name = el === undefined ? undefined : effectiveNameOf(this.model, el);
    return el === undefined || name === undefined ? undefined : this.slotOf(el, name);
  }

  private join(edge: ElementRecord, reader: ElementId, instance: string | undefined, a: string | undefined, b: string | undefined): void {
    if (a === undefined || b === undefined) return;
    const [x, y] = [a, b].map((path) => this.end(edge, reader, instance, path));
    if (x !== undefined && y !== undefined) this.groups.join(x.key, y.key);
  }
}

/** Does an instance stand in parts of one definition three deep, `x::a::a::a` of `part def A { part a : A; }`? Such parts have no end. */
export function nestsItself(model: Model, instance: string, reader: ElementId): boolean {
  const often = new Map<ElementId, number>();
  for (const f of [...(sharedDefinitions(model).framesAbove(instance) ?? []), { instance, reader }]) {
    const el = model.get(f.reader);
    for (const t of new Set(el === undefined ? [] : isUsage(el.eClass) ? model.typesOf(el.id).map((x) => x.id) : [el.id])) {
      often.set(t, (often.get(t) ?? 0) + 1);
      if (often.get(t)! > 3) return true;
    }
  }
  return false;
}

function shown(model: Model, g: ElementRecord): string {
  const { attrs } = g;
  const unit = typeof attrs.unit === 'string' && attrs.unit !== '' ? ` [${attrs.unit}]` : '';
  return `${effectiveQualifiedName(model, g.id)}${attrs.defaultValue === true ? ' default' : ''} = ${String(attrs.valueText ?? attrs.value)}${unit}`;
}
