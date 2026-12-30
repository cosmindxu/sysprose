/**
 * A FEATURE THE MODEL GIVES TWO VALUES HAS NONE. One rule, asked by every reader and the same for both spellings of a value.
 *
 * What bindings join in one instance is one feature there, through however many levels they are written on: a definition, what it
 * specialises, a usage of it, the part around that, the package. Where the values written for it with `=` differ (one that redefines
 * another among them: it may not), or where none is written with `=` and its defaults differ, it has no value there; nor has what is
 * computed from it. An assert takes no side: it is checked against a value. In another instance the same feature may well have one.
 *
 * Each feature is named here by the instance it is in and by the first feature it redefines, whatever it is called there.
 */
import { isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { isBindingEdge } from './connectors';
import {
  baseIdOf,
  compareWrittenValues,
  enclosedBindingFrame,
  hasUserBindings,
  isAsserted,
  outsideBindingsOf,
  pathBelow,
  relationNamesOf,
  sharedDefinitions,
  spelledIn,
} from './defining-equation';
import { resolveFullName } from './bind';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { isPackage } from './asked-names';
import { quantityRefsIn } from './units-eval';
import { parseRelationBody } from './unit-literals';

/** A relation as it is read: `el` with the element whose names it reads as its owner, in the instance of that one where it has several. */
export interface ReadRelation {
  el: ElementRecord;
  expression: string;
  instance?: string;
}

/** A feature in one instance; `reader` is the element that instance is one of. */
interface Slot {
  key: string;
  feature: ElementRecord;
  reader: ElementId;
  instance: string;
}

/** Of each relation, why what it reads has no value, or `undefined`; `replaced` as for {@link variablesInDispute}. */
export function valuesInDispute(model: Model, relations: readonly ReadRelation[], replaced: ReadonlySet<ElementId> = new Set()): (string | undefined)[] {
  if (relations.length === 0 || !mayDispute(model)) return relations.map(() => undefined);
  const walk = new Joins(model);
  const asked = relations.map(({ el, expression, instance }) => relationNamesOf(expression).flatMap((n) => walk.slotOf(el, n, instance) ?? []));
  const why = walk.disputed(asked.flat(), replaced);
  return asked.map((slots) => slots.map((s) => why.get(s.key)).find((x) => x !== undefined));
}

/**
 * Those of the solver's variables `keys` that have two values: a feature where it is declared, or `feature@instance`. A feature of
 * `replaced` is given another value than the model's (searched, or set by the caller): its own, and any default it meets, give way.
 */
export function variablesInDispute(model: Model, keys: readonly string[], replaced: ReadonlySet<ElementId> = new Set()): string[] {
  if (keys.length === 0 || !mayDispute(model)) return [];
  const walk = new Joins(model);
  const asked = keys.flatMap((key) => {
    const slot = walk.slotOfVariable(key);
    return slot === undefined ? [] : [{ key, slot }];
  });
  const why = walk.disputed(asked.map((a) => a.slot), replaced);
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

const MAY_DISPUTE = new WeakMap<Model, { rev: number; may: boolean }>();

/** Can two values meet through a binding at all, in whatever instance? Asked of the features as declared: most models end here. */
function mayDispute(model: Model): boolean {
  const hit = MAY_DISPUTE.get(model);
  if (hit?.rev === model.rev) return hit.may;
  let may = false;
  if (hasUserBindings(model)) {
    const groups = new Groups();
    const written: ElementRecord[] = [];
    const tie = (f: ElementRecord): void => redefinedClosure(model, f).forEach((g) => groups.join(f.id, g.id));
    for (const el of model.all()) {
      if (el.attrs.isLibrary === true) continue;
      if (isBindingEdge(el)) {
        const [a, b] = [el.source?.[0], el.target?.[0]].map((id) => (id === undefined ? undefined : model.get(id)));
        if (a === undefined || b === undefined) continue;
        tie(a);
        tie(b);
        groups.join(a.id, b.id);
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
    may = [...of.values()].some((all) => [true, false].some((isDefault) => twoThatDiffer(all.filter((g) => (g.attrs.defaultValue === true) === isDefault)) !== undefined));
  }
  MAY_DISPUTE.set(model, { rev: model.rev, may });
  return may;
}

/** The bindings that hold in the instances some features are in, and in all that those lead to. */
class Joins {
  private readonly definitions;
  private readonly groups = new Groups();
  private readonly slots = new Map<string, Slot>();
  /** What a feature is computed from: by its value, or by an assert where it has none. */
  private readonly from: { key: string; reads: string[] }[] = [];
  private readonly queue: { instance: string; reader: ElementId }[] = [];
  private readonly seen = new Set<string>();

  constructor(private readonly model: Model) {
    this.definitions = sharedDefinitions(model);
    // A binding of a package on parts of its own holds once, where it is written.
    for (const el of model.all()) {
      const owner = el.attrs.isLibrary === true || !isBindingEdge(el) || el.ownerId === null ? undefined : model.get(el.ownerId);
      if (owner !== undefined && isPackage(owner)) this.join(el, owner.id, undefined, pathBelow(model, el.source?.[0], owner.id), pathBelow(model, el.target?.[0], owner.id));
    }
  }

  /** The feature `path` names, read by `el` from its owner (or itself) in the instance `instance` of it; one around the owner where that has none of the name. */
  slotOf(el: ElementRecord, path: string, instance?: string): Slot | undefined {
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
      for (const f of this.definitions.framesAbove(instance) ?? []) this.queue.push(f);
    }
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

  private computed(slot: Slot, el: ElementRecord, names: readonly string[], instance: string): void {
    this.from.push({ key: slot.key, reads: names.flatMap((n) => this.slotOf(el, n, instance)?.key ?? []) });
  }

  /** The features of `asked` and all that hangs together with them that have no value, each with the reason. */
  disputed(asked: readonly Slot[], replaced: ReadonlySet<ElementId> = new Set()): Map<string, string> {
    const read = new Map<Slot, string>();
    for (;;) {
      for (let next = this.queue.pop(); next !== undefined; next = this.queue.pop()) this.hold(next.instance, next.reader);
      const open = [...this.slots.values()].filter((s) => read.get(s) !== `${s.feature.id} ${s.reader}`);
      if (open.length === 0) break;
      for (const s of open) {
        read.set(s, `${s.feature.id} ${s.reader}`);
        const text = valuesHeldBy(this.model, s.feature)[0]?.attrs.value;
        if (typeof text === 'string') this.computed(s, { ...s.feature, ownerId: s.reader }, quantityRefsIn(text) ?? [], s.instance);
      }
    }
    const members = new Map<string, Slot[]>();
    for (const s of this.slots.values()) {
      const list = members.get(this.groups.of(s.key));
      if (list === undefined) members.set(this.groups.of(s.key), [s]);
      else list.push(s);
    }
    const why = new Map<string, string>();
    for (const slots of members.values()) {
      const kept = slots.filter((s) => ![s.feature, ...redefinedClosure(this.model, s.feature)].some((g) => replaced.has(g.id)));
      const held = kept.flatMap((s) => valuesHeldBy(this.model, s.feature)).filter((g) => kept.length === slots.length || g.attrs.defaultValue !== true);
      const two = slots.length < 2 ? undefined : twoThatDiffer(held);
      if (two === undefined) continue;
      const reason = `bindings join two values that differ (${two.map((g) => shown(this.model, g)).join(' and ')}), and the model does not say which one is meant`;
      for (const s of slots) why.set(s.key, reason);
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
        if (a !== undefined && b !== undefined) this.groups.join(a.key, b.key);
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

function shown(model: Model, g: ElementRecord): string {
  const { attrs } = g;
  const unit = typeof attrs.unit === 'string' && attrs.unit !== '' ? ` [${attrs.unit}]` : '';
  return `${effectiveQualifiedName(model, g.id)}${attrs.defaultValue === true ? ' default' : ''} = ${String(attrs.valueText ?? attrs.value)}${unit}`;
}
