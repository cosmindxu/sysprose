/**
 * A value given by a path, read as the nested form the checks know.
 *
 * `part car : Vehicle { attribute :>> engine.mass = 100; }` redefines a feature chain (KerML §7.3.4.6, SysML v2 §7.6.6): the
 * car's engine has that mass, as in `part :>> engine { attribute :>> mass = 100; }`. The checks read values through the
 * features an element has and inherits, and a feature that redefines a chain is on neither line. So a check is handed a
 * READING of the model: a copy in which each such value stands in the nested form. The model itself, its text and the
 * digest a verdict is recorded over ({@link writtenModel}) stay as written, and a model without such a value is its own
 * reading: the same object, at no cost.
 *
 * Only what the two forms say alike is moved:
 *  - every step before the last is a part, an item or a port of multiplicity one, so the chain names one feature;
 *  - the value is a number or a boolean, for a name in it would be looked up from another place;
 *  - no other value is stated for the feature. The nested form overrides one it inherits; a redefinition of a chain does
 *    not (it is on no line of the step's type), so there the two would differ.
 * Any other value given by a path stays where it is, and the feature gets one no check can read ({@link UNREAD_PATH}) in the
 * nested place: read past, the type's own `mass default = 300` would answer for a car whose text says 100.
 *
 * A thing that the text names more than once (a reference, a part that subsets another, a binding) has one value: one that a
 * name does not lead to is unread there ({@link ./one-thing}).
 *
 * A `satisfy r;` with no `by` is read by the part that holds it ({@link satisfyByHolder}), as the text's meaning has it.
 *
 * A subject under another name than the general's (`requirement def B :> A { subject t : H2; }`) redefines it, as a parameter
 * does ({@link subjectsRenamed}); and what a usage of multiplicity 0 would have is unread ({@link withholdAbsent}).
 *
 * A VARIATION is one of its variants (SysML v2 §7.6.7), and its own features say nothing of which: `variation part pt : Q`
 * was read at Q's `q default = 1.0` beside variants with 5 and 6, and `pt.q <= 2.0` proved. So in the reading each feature a
 * variant gives another value than the variation has is unread at the variation ({@link withholdVariations}). One every
 * variant leaves as it is keeps its value, a variant its own, and what a configuration selects ({@link familyReading}) too.
 */
import { unescaped } from '@core/strings';
import type { AttrValue, ElementId, ElementRecord, Steps } from '@core/index';
import { isDefinition, isTypingSpecialization, isUsage, Model } from '@core/index';
import { callsNotedAs, callsPutIn, noted, putInTexts, unreadText, type Need } from './calculation-calls';
import { bodiesPutIn } from './constraint-bodies';
import { assertedWithTheirGenerals } from './constraint-generals';
import { conforms } from './conformance';
import { connectedEndsPutIn, endsReadOtherwise, redefinedInBetween, relationsPutBack, stoodInFor, takeEndBack } from './connected-ends';
import { isBindingEdge } from './connectors';
import { ABSENT, isAbsentValue, UNREAD_PATH } from './expression-tokens';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, inheritedNameClashes, namedByVariant, redefinedBy, redefinedClosure, variantGeneral } from './inheritance';
import { satisfiesPutInPlaces } from './asked-of';
import { AGAIN, plainNamesPutIn, readAsOneThing, referencesPutIn } from './one-thing';
import { withoutSaidOnlyThere } from './need-not-be';
import { defaultsLeftOpen } from './open-defaults';
import { bodiesSaidOfWhatItIs } from './reference-bodies';
import { saidBeside } from './said-beside';
import { askedOf, inStrings, namesBack, namesOfOnePiece } from './reading-names';
import { fileRead } from './file-read';
import { namesPutIn } from './names-put-in';
import { numbersPutIn } from './numbers-put-in';
import { ownUnitsPutIn } from './own-units';
import { withoutUnsettled } from './value-flows';
import { listsPutIn } from './written-lists';

export { isAbsentValue };

export const STEP_KINDS: ReadonlySet<string> = new Set(['PartUsage', 'ItemUsage', 'PortUsage']);
/** What a step may say of itself without the two forms differing. */
const LEAF_ATTRS: ReadonlySet<string> = new Set(['value', 'valueText', 'unit', 'type', 'lineComments', 'visibility', 'keywordless']);
/** `attribute :>> engine.mass = 100;`, and `:>> engine.mass = 100;` with no keyword. */
const isLeaf = (e: ElementRecord): boolean => e.eClass === 'AttributeUsage' || (e.eClass === 'ReferenceUsage' && e.attrs.keywordless === true);

const readings = new WeakMap<Model, { rev: number; reading: Model }>();
const families = new WeakMap<Model, { rev: number; reading: Model }>();
const written = new WeakMap<Model, Model>();

/** What `run` says of the reading of a model with dots in its names, with the dots ({@link ./reading-names}); `asked` is what it is asked. */
export function inItsNames<A extends unknown[], T>(model: Model, run: (reading: Model, ...asked: A) => T, ...asked: A): T {
  const reading = valuesAtStart(model);
  return namesBack(reading, run(reading, ...askedOf(reading, asked)));
}

/** The model `m` is a reading of, or `m` itself. */
export function writtenModel(m: Model): Model {
  return written.get(m) ?? m;
}

/** The element of the written model a finding about `id` in a reading of it stands at: itself, or what holds the step added. */
export function writtenElement(reading: Model, id: ElementId): ElementId {
  const m = writtenModel(reading);
  let at: ElementRecord | undefined = reading.get(id);
  while (at !== undefined && !m.has(stoodInFor(at)) && at.ownerId !== null) at = reading.get(at.ownerId);
  return at === undefined ? id : stoodInFor(at);
}

/**
 * The element of the written model that a row read in `id` stands at, and by which path where that is not `id`: a part that the reading
 * alone writes again in the one that inherits it is no element that anybody can look up.
 */
export function writtenContext(reading: Model, id: ElementId): { contextId: ElementId; path?: string } {
  const contextId = writtenElement(reading, id);
  if (contextId === id || !reading.has(contextId)) return { contextId };
  const names: string[] = [];
  for (let e = reading.get(id); e !== undefined && stoodInFor(e) !== contextId && e.ownerId !== null; e = reading.get(e.ownerId)) names.unshift(effectiveNameOf(reading, e) ?? '');
  return names.length === 0 ? { contextId } : { contextId, path: [effectiveQualifiedName(reading, contextId), ...names].join('::') };
}

/** The features that `reading` alone writes again, each that holds another after it. */
function writtenAgain(reading: Model): RegExp | undefined {
  const hit = again.get(reading);
  if (hit !== undefined && hit.rev === reading.rev) return hit.ids;
  const ids = reading.all().flatMap((e) => (e.id.includes(AGAIN) ? [e.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')] : []));
  const found = ids.length === 0 ? undefined : new RegExp(`(@?)(${ids.sort((a, b) => b.length - a.length).join('|')})`, 'g');
  again.set(reading, { rev: reading.rev, ids: found });
  return found;
}
const again = new WeakMap<Model, { rev: number; ids: RegExp | undefined }>();

/**
 * `report`, on `reading`, with elements of the written model only. A part that the reading alone writes again is no element that
 * anybody can look up: after the `@` of a row's id it is given by its path, as an instance is, and elsewhere by the element
 * that holds it ({@link writtenContext}).
 */
export function elementsBack<T>(reading: Model, report: T): T {
  const ids = writtenAgain(reading);
  if (ids === undefined) return report;
  const back = (at: string, id: ElementId): string => (at === '' ? writtenElement(reading, id) : `@${writtenContext(reading, id).path ?? writtenElement(reading, id)}`);
  return inStrings(report, (s) => (s.includes(AGAIN) ? s.replace(ids, (_all, at: string, id: ElementId) => back(at, id)) : s), new Map()) as T;
}

/**
 * `model` as every check reads it: each value given by a path in its nested form, each end of a connection as the feature it
 * is connected to ({@link ./connected-ends}), every call of its calculations put in
 * ({@link ./calculation-calls}), no value at a variation that its variants give otherwise, and nothing that is said only where something
 * is that need not be there ({@link ./need-not-be}), and no value that a flow changes ({@link ./value-flows}); `model` itself where there is none of these. The calls come before the variations, so a call that reads what a variant gives is unread with it.
 */
export function pathValuesNested(model: Model): Model {
  if (written.has(model) && !isFamilyReading(model) && !begins.has(model)) return model;
  const start = valuesAtStart(model);
  const hit = readings.get(start);
  if (hit !== undefined && hit.rev === start.rev) return hit.reading;
  const reading = withoutUnsettled(start);
  readings.set(start, { rev: start.rev, reading });
  return reading;
}

/** {@link pathValuesNested} for what runs a model: each value as it is stated, whatever a flow brings to it later. */
export function valuesAtStart(model: Model): Model {
  if (written.has(model) && !isFamilyReading(model)) return model;
  const from = familyReading(model);
  const hit = starts.get(from);
  if (hit !== undefined && hit.rev === from.rev) return hit.reading;
  const held = defaultsLeftOpen(withoutSaidOnlyThere(withholdVariations(from)));
  const reading = held === from ? from : endsTakenBack(held);
  starts.set(from, { rev: from.rev, reading });
  if (reading !== from) {
    written.set(reading, writtenModel(from));
    callsNotedAs(from, reading);
    begins.add(reading);
  }
  return reading;
}
const starts = new WeakMap<Model, { rev: number; reading: Model }>();
const begins = new WeakSet<Model>();

/**
 * {@link pathValuesNested} for the commands that ask a requirement of who is said to satisfy it ({@link ./asked-of}): what a definition is
 * said to satisfy is asked of each thing that is one, at its own values, and what is said of a part of each such thing, of each such part
 * ({@link satisfiesPutInPlaces}). What a system is made of is read by its types, and not so.
 */
export function satisfiedReading(model: Model): Model {
  const from = pathValuesNested(model);
  const hit = satisfieds.get(from);
  if (hit !== undefined && hit.rev === from.rev) return hit.reading;
  const reading = satisfiesPutInPlaces(readingBeside(from, satisfiesByType(from)));
  satisfieds.set(from, { rev: from.rev, reading });
  if (reading !== from) satisfieds.set(reading, { rev: reading.rev, reading });
  return reading;
}

/** {@link satisfiedReading} in steps: the path values and the satisfy-by-name reading are two steps of their own. */
export function* satisfiedReadingSteps(model: Model): Steps<Model> {
  yield;
  pathValuesNested(model);
  yield;
  return satisfiedReading(model);
}
const satisfieds = new WeakMap<Model, { rev: number; reading: Model }>();

/** {@link pathValuesNested} for a reader that selects the variants itself: a variation keeps what its type says of it. */
export function familyReading(model: Model): Model {
  if (written.has(model)) return model;
  const hit = families.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.reading;
  // First what means what it means where it is written, for a text may be put in elsewhere: the file, a unit the model declares, a
  // number, a name. A unit comes before the names, for a private one may get another there. Then the ends: a list, a call or a body
  // may read through one. A body is put in as it is written, for its lists and calls are those of the place it is put in.
  const named = referencesPutIn(namesPutIn(numbersPutIn(ownUnitsPutIn(namesOfOnePiece(fileRead(model))))));
  const ends = assertedWithTheirGenerals(connectedEndsPutIn(redefinedInBetween(bodiesSaidOfWhatItIs(saidBeside(plainNamesPutIn(read(named)))))));
  if (named !== model && ends !== named) callsNotedAs(named, ends);
  const reading = readAsOneThing(endsTakenBack(bodiesPutIn(callsPutIn(listsPutIn(ends)), ends)));
  families.set(model, { rev: model.rev, reading });
  if (reading !== model) written.set(reading, model);
  return reading;
}

/** {@link familyReading} for a word on the values of each configuration: no default that one of the variants may replace. */
export function familyAsked(model: Model): Model {
  const from = familyReading(model);
  const hit = askedFamilies.get(from);
  if (hit !== undefined && hit.rev === from.rev) return hit.reading;
  const reading = defaultsLeftOpen(from, withoutSaidOnlyThere(from));
  askedFamilies.set(from, { rev: from.rev, reading });
  if (reading !== from) askedFamilies.set(reading, { rev: reading.rev, reading });
  return reading;
}
const askedFamilies = new WeakMap<Model, { rev: number; reading: Model }>();

/**
 * `reading` as it is handed out: an end that something in it has otherwise ({@link endsReadOtherwise}) holds the reason in place of a path,
 * so whoever reads a value through it finds none. Asked of what is put in and withheld by now, for that may change a port as well.
 */
function endsTakenBack(reading: Model): Model {
  const unread = endsReadOtherwise(reading);
  return unread.length === 0 ? reading : readingFrom(reading, (m) => unread.forEach((end) => takeEndBack(m, end)));
}

/** The reading `model` for a report on what its flows and allocations join ({@link relationsPutBack}). */
export function relationReading(model: Model): Model {
  const hit = relationReadings.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.reading;
  const reading = relationsPutBack(model);
  relationReadings.set(model, { rev: model.rev, reading });
  if (reading !== model) {
    written.set(reading, writtenModel(model));
    callsNotedAs(model, reading);
  }
  return reading;
}
const relationReadings = new WeakMap<Model, { rev: number; reading: Model }>();

/**
 * The reading `model` for a question that leaves open the values `gone` holds for, or `model` itself where no text put in needs
 * one: `4 * w.mass` for the sum of four masses is right while the model states the one mass of a wheel ({@link ./written-lists}).
 */
export function readingWithout(model: Model, gone: (id: ElementId, how: Need) => boolean): Model {
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const unread = new Map<ElementId, string[]>();
  for (const { id, field, written: text, needs } of putInTexts(model)) {
    const open = [...(needs ?? [])].find(([of, { how }]) => gone(of, how))?.[1];
    if (open === undefined) continue;
    changes.set(id, { ...changes.get(id), [field]: unreadText(text), ...(field === 'value' ? { valueText: undefined, unit: undefined } : {}), bodyPutIn: undefined, bodyUnread: true });
    const why = open.how === 'alike' ? 'it is the value of several items, which need not be alike where the value the model states is left open' : 'its value is put in here, and is left open';
    unread.set(id, [...(unread.get(id) ?? []), `\`${open.name}\` is not read: ${why}`]);
  }
  if (changes.size === 0) return model;
  const reading = noted(model, changes, unread, []);
  written.set(reading, writtenModel(model));
  return reading;
}

/** The reading `model` for a question asked for every value of its features, as a refinement is. */
export function everyValueReading(model: Model): Model {
  const hit = everyValue.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.reading;
  const reading = readingWithout(model, (_, how) => how === 'alike');
  everyValue.set(model, { rev: model.rev, reading });
  return reading;
}
const everyValue = new WeakMap<Model, { rev: number; reading: Model }>();

/** The reading `model` in which each feature of `bound` has the value of the general it goes with, in place of its own. */
export function boundReading(model: Model, bound: ReadonlyMap<ElementId, ElementRecord>): Model {
  const reading = model.readingWith(new Map([...bound].map(([id, { attrs }]) => [id, { value: attrs.value, valueText: attrs.valueText, unit: attrs.unit }])));
  written.set(reading, writtenModel(model));
  callsNotedAs(model, reading);
  return reading;
}

/** The reading `model` with what `change` adds to a copy of it. */
export function readingFrom(model: Model, change: (copy: Model) => void): Model {
  const reading = model.clone();
  change(reading);
  written.set(reading, writtenModel(model));
  callsNotedAs(model, reading);
  return reading;
}

const releases = new WeakMap<Model, { released: ReadonlySet<ElementId>; from: Model }>();

/** The reading `model` with no value at the features `released` ({@link ./released-values}); each keeps what it was as `released`. */
export function releasedReading(model: Model, released: ReadonlySet<ElementId>): Model {
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  for (const id of released) {
    const el = model.get(id);
    // What a part or a subject is bound to is no value of the design.
    if (el?.attrs.value === undefined || STEP_KINDS.has(el.eClass) || el.attrs.requirementRole !== undefined) continue;
    // Without its own it would have the one it redefines, which nothing released: it keeps it, and no row states it.
    if (redefinedClosure(model, el).some((g) => g.attrs.value !== undefined && !released.has(g.id))) {
      changes.set(id, { released: el.attrs.value, ...(el.attrs.valueText === undefined ? {} : { releasedText: el.attrs.valueText }) });
      continue;
    }
    const { value, valueText } = el.attrs;
    changes.set(id, { value: undefined, valueText: undefined, released: value, ...(valueText === undefined ? {} : { releasedText: valueText }) });
  }
  const reading = model.readingWith(changes);
  written.set(reading, writtenModel(model));
  callsNotedAs(model, reading);
  releases.set(reading, { released, from: model });
  return reading;
}

/**
 * For each of `sets`, the reading `model` in which the subject of each of its `requirements`, a V, is an `of`, a special of V:
 * what a requirement asks of every V, asked of a W. It then reads what a W has, by the name and at the value it has there. A
 * subject a value binds is that part, whatever its type is. Sets that read no subject at two types share one reading, for every
 * reading is a worklist of its own; a set that changes nothing has `model`.
 */
export function readOf(model: Model, sets: readonly { requirements: readonly ElementId[]; of: ElementId | null | undefined }[]): Model[] {
  // The subjects of each set, by their typings, and the type each is read at there.
  const shared: { at: Map<ElementId, ElementId>; targets: Map<ElementId, readonly ElementId[]>; reading?: Model }[] = [];
  const places = sets.map(({ requirements, of }) => {
    const at = new Map<ElementId, ElementId>();
    const targets = new Map<ElementId, readonly ElementId[]>();
    if (of != null && isDefinition(model.get(of)?.eClass ?? '')) {
      for (const subject of requirements.flatMap((r) => [r, ...generalizationsOf(model, r).map((g) => g.id)]).flatMap((r) => model.children(r))) {
        if (subject.attrs.requirementRole !== 'subject' || subject.attrs.value !== undefined) continue;
        const typing = model.edgesFrom(subject.id).find((e) => e.eClass === 'FeatureTyping');
        const type = typing?.target?.[0];
        if (type === undefined) continue;
        const isOf = type !== of && conforms(model, of, type);
        if (isOf) targets.set(typing!.id, [of]);
        at.set(typing!.id, isOf ? of : type);
      }
    }
    if (targets.size === 0) return undefined;
    let place = shared.find((s) => [...at].every(([id, type]) => (s.at.get(id) ?? type) === type));
    if (place === undefined) shared.push((place = { at: new Map(), targets: new Map() }));
    for (const [id, type] of at) place.at.set(id, type);
    for (const [id, to] of targets) place.targets.set(id, to);
    return place;
  });
  for (const s of shared) {
    s.reading = model.readingWith(new Map(), s.targets);
    written.set(s.reading, writtenModel(model));
    callsNotedAs(model, s.reading);
  }
  return places.map((p) => p?.reading ?? model);
}

/** The reading `model` with the elements `more` beside its own, for a question about something the text does not write, and what they take the place of changed. */
export function readingBeside(model: Model, more: readonly ElementRecord[], changes: ReadonlyMap<ElementId, Record<string, AttrValue | undefined>> = new Map(), targets: ReadonlyMap<ElementId, readonly ElementId[]> = new Map()): Model {
  if (more.length + changes.size + targets.size === 0) return model;
  const reading = model.readingWith(changes, targets, more);
  written.set(reading, writtenModel(model));
  callsNotedAs(model, reading);
  return reading;
}

/**
 * The reading `reading` made again of `text`, which is what it is a reading of with something more written in it. What is put into a
 * finished reading is not read as it is where it is written: an end is not followed there, and what is known of a binding of two wholes
 * is not asked. What the reading has beside its own, for who asks ({@link readingBeside}), it has again.
 */
export function readAgain(reading: Model, text: Model): Model {
  const how = !isFamilyReading(reading) ? pathValuesNested : families.get(writtenModel(reading))?.reading === reading ? familyReading : familyAsked;
  const own = how(writtenModel(reading));
  return readingBeside(how(text), own === reading ? [] : reading.all().filter((e) => !own.has(e.id)));
}

/** Is the value of the feature `id` released in the reading `model`? It is then no one value, whatever it redefines says. */
export const isReleasedIn = (model: Model, id: ElementId): boolean => releases.get(model)?.released.has(id) === true;

/** The model whose values the reading `model` released; `undefined` where it is no such reading. */
export const unreleasedOf = (model: Model): Model | undefined => releases.get(model)?.from;

const isFamilyReading = (reading: Model): boolean => families.get(writtenModel(reading))?.reading === reading || askedFamilies.get(reading)?.reading === reading;

/**
 * The feature `owner` has itself that `leaf`, a value by a path in it, redefines in a part of it; `undefined` where it has
 * none. A part e of D with a part f of D in it: `:>> f.u = …` in e redefines D's u, which e has too, and stood there as e's
 * own `u`. What it says is of f's, so in the reading e's is left as it was.
 */
function ownOf(m: Model, leaf: ElementId, owner: ElementId): ElementRecord | undefined {
  const redefined = new Set(redefinedClosure(m, m.require(leaf)).map((g) => g.id));
  const has = generalizationsOf(m, owner).flatMap((g) => m.children(g.id));
  // One of another definition that has the same name is as much what `u` means in e.
  const name = effectiveNameOf(m, m.require(leaf));
  return has.find((f) => redefined.has(f.id)) ?? [...m.children(owner), ...has].find((f) => name !== undefined && f.declaredName === name && isUsage(f.eClass));
}

/** `bind u = z` in e, beside `:>> f.u = 5`, was taken to end at that value: it ends at `own`, the u e has itself. */
function endAtOwn(m: Model, leaf: ElementId, owner: ElementId, own: ElementRecord): void {
  const ends = [...m.all()].filter((e) => isBindingEdge(e) && (e.source?.includes(leaf) === true || e.target?.includes(leaf) === true));
  if (ends.length === 0) return;
  if (own.ownerId === owner) return moveEnds(m, ends, leaf, own.id);
  const id = `${owner}::path::own::${own.id}`;
  if (!m.has(id)) {
    m.create('AttributeUsage', { id, ownerId: owner, attrs: { implicit: true }, ...(own.declaredName === undefined ? {} : { declaredName: own.declaredName }) });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [own.id] });
  }
  moveEnds(m, ends, leaf, id);
}

function moveEnds(m: Model, edges: Iterable<ElementRecord>, from: ElementId, to: ElementId): void {
  const moved = (ids: readonly ElementId[] | undefined): ElementId[] | undefined => ids?.map((id) => (id === from ? to : id));
  for (const e of edges) m.update(e.id, { source: moved(e.source), target: moved(e.target) });
}

interface PathValue {
  leaf: ElementId;
  rel: ElementId;
  steps: string[];
  chain: string;
  /** Whether the leaf says no more than a plain value, so it can stand in the nested place itself. */
  plain: boolean;
}

function read(model: Model): Model {
  const paths = pathValuesOf(model);
  const held = satisfiesHeld(model);
  const renamed = subjectsRenamed(model);
  const absent = [...model.all()].filter(isAbsent);
  if (paths.length === 0 && held.length === 0 && renamed.length === 0 && absent.length === 0) return model;
  const copy = model.clone();
  for (const [own, general] of renamed) copy.create('Redefinition', { id: `${own}::subject::${general}`, ownerId: own, source: [own], target: [general] });
  for (const s of held) copy.update(s.id, { source: [s.ownerId!] });
  for (const s of held) satisfyByHolder(copy, s.id, s.ownerId!);
  const nested: { p: PathValue; owner: ElementId; at: ElementId }[] = [];
  // One that finds no way yet is tried again after the others: `:>> e.w` past an e whose definition still has its own `:>> f.w`,
  // and with it two features w.
  const queue = generalsFirst(copy, paths);
  for (let left = queue.length; queue.length > 0; ) {
    const p = queue.shift()!;
    const owner = copy.require(p.leaf).ownerId!;
    const own = ownOf(copy, p.leaf, owner);
    if (own !== undefined) endAtOwn(copy, p.leaf, owner, own);
    const at = nest(copy, p);
    if (at === null && --left > 0) {
      queue.push(p);
      continue;
    }
    if (at !== null) left = queue.length;
    if (at !== undefined && at !== null) nested.push({ p, owner, at });
    if (at !== p.leaf && own !== undefined) copy.remove(p.rel);
  }
  for (const n of nested) settle(copy, n.p, n.owner, n.at);
  for (const e of absent) withholdAbsent(copy, e);
  return copy;
}

/**
 * Each subject beside the one of a general it stands for without saying so: a subject is a
 * parameter, and redefines that of every general by its place, whatever its name (KerML checkFeatureParameterRedefinition).
 * Read apart, A's `s.x <= 4.0` was asked of no H2 in `B :> A { subject t : H2; }`.
 */
function subjectsRenamed(model: Model): [ElementId, ElementId][] {
  const out: [ElementId, ElementId][] = [];
  const isSubject = (e: ElementRecord): boolean => e.attrs.requirementRole === 'subject' && isUsage(e.eClass) && e.attrs.isLibrary !== true;
  for (const own of model.all()) {
    if (own.ownerId === null || own.declaredName === undefined || !isSubject(own)) continue;
    const over = new Set(redefinedClosure(model, own).map((g) => g.id));
    // The nearest one written; a general's own redefines those above it.
    const near = generalizationsOf(model, own.ownerId).flatMap((g) => model.children(g.id)).find((f) => isSubject(f));
    if (near !== undefined && near.declaredName !== undefined && near.declaredName !== own.declaredName && !over.has(near.id)) out.push([own.id, near.id]);
  }
  return out;
}

/** Each `satisfy r;` with no `by` in a definition or a usage. */
function satisfiesHeld(model: Model): ElementRecord[] {
  return model
    .ofKind('Satisfy')
    .filter((s) => s.attrs.isLibrary !== true && (s.source ?? []).length === 0 && s.attrs.sourceRef === undefined && s.attrs.sourceChain === undefined && (s.target ?? []).length > 0)
    .filter((s) => holdsFeatures(s.ownerId === null ? undefined : model.get(s.ownerId)));
}

/** What each `satisfy r by D;` of a definition D says of each usage of it, as `satisfy r;` in it does. */
function satisfiesByType(model: Model): ElementRecord[] {
  const types = model.ofKind('Satisfy').filter((s) => s.attrs.isLibrary !== true && (s.target ?? []).length > 0 && s.source?.length === 1 && !isUsage(model.get(s.source[0]!)?.eClass ?? 'Usage') && holdsFeatures(model.get(s.source[0]!)));
  if (types.length === 0) return [];
  const of = new Map<ElementId, ElementRecord[]>(types.map((s) => [s.source![0]!, []]));
  for (const u of model.all()) {
    if (!isUsage(u.eClass) || u.attrs.isLibrary === true || u.ownerId === null) continue;
    const its = generalizationsOf(model, u.id).filter((g) => of.has(g.id));
    if (its.length > 0 && !isParameterOfBody(model, u)) for (const g of its) of.get(g.id)!.push(u);
  }
  const said = new Set<string>();
  return types.flatMap((s) => {
    const satisfied = s.target![0]!;
    const already = new Set(model.relationshipsTo(satisfied).flatMap((r) => (r.eClass === 'Satisfy' ? (r.source ?? []) : [])));
    return of.get(s.source![0]!)!.flatMap((u): ElementRecord[] => {
      if (already.has(u.id) || said.has(`${satisfied} ${u.id}`)) return [];
      said.add(`${satisfied} ${u.id}`);
      return [satisfactionOf(s, u)];
    });
  });
}

const holdsFeatures = (e: ElementRecord | undefined): boolean => e !== undefined && (isUsage(e.eClass) || (isDefinition(e.eClass) && !e.eClass.endsWith('Package')));

/**
 * `satisfy r;` in a part is `satisfy r by` that part: "the satisfying feature is considered to be given by the containing
 * definition or usage" (SysML v2 §7.21.4). In a definition it is said of each of its own (the definition's `self`), so each
 * usage of it satisfies r at its own values.
 */
function satisfyByHolder(m: Model, id: ElementId, holderId: ElementId): void {
  const holder = m.require(holderId);
  if (isUsage(holder.eClass) && holder.ownerId !== null) m.reparent(id, holder.ownerId);
  satisfyByUsages(m, id, holderId);
}

/** What the satisfaction `id` says of `holderId`, said of each usage of it, at its own values. */
function satisfyByUsages(m: Model, id: ElementId, holderId: ElementId): void {
  const satisfy = m.require(id);
  const holder = m.require(holderId);
  const said = new Set(m.relationshipsTo(satisfy.target![0]!).flatMap((r) => (r.eClass === 'Satisfy' ? (r.source ?? []) : [])));
  for (const u of [...m.all()]) {
    if (!isUsage(u.eClass) || u.attrs.isLibrary === true || u.ownerId === null || said.has(u.id) || isParameterOfBody(m, u)) continue;
    if (!generalizationsOf(m, u.id).some((g) => g.id === holder.id)) continue;
    const { eClass, ...its } = satisfactionOf(satisfy, u);
    m.create(eClass, its);
  }
}

/** What `satisfy` says of what holds it, or of a type, said of the usage `u`. */
function satisfactionOf({ id, target, attrs: { sourceSpelled: _spelled, sourceChain: _chain, ...attrs } }: ElementRecord, u: ElementRecord): ElementRecord {
  return { id: `${id}::by::${u.id}`, eClass: 'Satisfy', ownerId: u.ownerId, source: [u.id], target: [...target!], attrs: { ...attrs } } as ElementRecord;
}

/** A subject, a parameter, or what stands in a requirement, a constraint or a case: no part of the system. */
const isParameterOfBody = (m: Model, u: ElementRecord): boolean =>
  [u, ...m.ancestors(u.id)].some((e) => e.attrs.requirementRole !== undefined || e.attrs.direction !== undefined || /^(?:Requirement|Concern|Viewpoint|Constraint|Calculation|(?:Analysis|Verification|Use)?Case)(?:Usage|Definition)$/.test(e.eClass));

function pathValuesOf(model: Model): PathValue[] {
  const out: PathValue[] = [];
  for (const rel of model.ofKind('Redefinition')) {
    if (rel.attrs.isLibrary === true) continue;
    const leaf = model.get((rel.source ?? [])[0] ?? '');
    if (leaf === undefined || !isLeaf(leaf) || leaf.ownerId === null || leaf.attrs.value === undefined) continue;
    const steps = typeof rel.attrs.chain === 'string' ? segmentsOf(rel.attrs.chain) : stepsDown(model, leaf.ownerId, rel.target?.[0]);
    if (steps === undefined) continue;
    out.push({ leaf: leaf.id, rel: rel.id, steps, chain: typeof rel.attrs.chain === 'string' ? rel.attrs.chain : steps.join('.'), plain: movable(model, leaf, rel) });
  }
  return out;
}

/**
 * The names from `owner` down to the feature `id` in a part of it, `undefined` where it is in none. A path that ends at a
 * feature the part declares itself (`part e { attribute z; } attribute :>> e.z = 5;`) names one feature of the model, and is
 * kept as a redefinition of that, with no chain. A feature the owner inherits is redefined by its name, wherever its type is
 * declared, in the owner itself too (`part def B :> B::Base { part def Base { attribute m; } attribute :>> m = 9; }`).
 */
function stepsDown(model: Model, owner: ElementId, id: ElementId | undefined): string[] | undefined {
  const steps: string[] = [];
  let at = id === undefined ? undefined : model.get(id);
  if (at !== undefined && generalizationsOf(model, owner).some((g) => g.id === at!.ownerId)) return undefined;
  for (; at !== undefined && at.id !== owner; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    if (!isUsage(at.eClass)) return undefined;
    const name = effectiveNameOf(model, at);
    if (name === undefined) return undefined;
    steps.unshift(name);
  }
  return at !== undefined && steps.length > 1 ? steps : undefined;
}

/** A general's paths before its special's, so the special's step is found on the general's. */
function generalsFirst(m: Model, paths: readonly PathValue[]): PathValue[] {
  const depth = (p: PathValue): number => generalizationsOf(m, m.require(p.leaf).ownerId!).length;
  return paths.map((p) => ({ p, d: depth(p) })).sort((a, b) => a.d - b.d).map((x) => x.p);
}

/** Is `leaf` an unnamed attribute that says no more than a plain value? */
function movable(model: Model, leaf: ElementRecord, rel: ElementRecord): boolean {
  if (leaf.declaredName !== undefined || leaf.declaredShortName !== undefined) return false;
  if (typeof leaf.attrs.value !== 'number' && typeof leaf.attrs.value !== 'boolean') return false;
  if (Object.entries(leaf.attrs).some(([k, v]) => v !== undefined && v !== false && !LEAF_ATTRS.has(k))) return false;
  return model.children(leaf.id).every((c) => c.id === rel.id || c.eClass === 'FeatureTyping');
}

/** `engine.'my mass'` as its names; `undefined` where the text is no plain path. */
export function segmentsOf(chain: string): string[] | undefined {
  const text = chain.trim();
  if (!/^(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)(?:\s*\.\s*(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*))+$/.test(text)) return undefined;
  return (text.match(/'(?:\\.|[^'\\])*'|[A-Za-z_]\w*/g) ?? []).map((s) => (s.startsWith("'") ? unescaped(s.slice(1, -1)) : s));
}

/** That of a feature the variants of `variation` give values of their own. */
const OF_VARIANTS = (path: readonly string[], variation: string): string =>
  quoted(`the value of ${path.length > 0 ? `${path.join('.')} in ` : ''}the variation ${variation}, which its variants give and no configuration selects`);

/**
 * What the reading leaves the value of `f` unread for: a path gives it, the variants of its variation do, there is none of it, or
 * it is of an end that is not read. Its value is then this text, which is no text of the model: a report says it as the reason.
 */
export const unreadHere = (f: ElementRecord): string | undefined => (typeof f.attrs.unread === 'string' && f.attrs.value === `'${f.attrs.unread}'` ? f.attrs.unread : undefined);

/** The attributes of a value that is not read: `text`, quoted, in its place. */
const unread = (text: string): Record<string, AttrValue> => ({ value: text, unread: text.slice(1, -1) });

/**
 * `f` as the text writes it, where the reading leaves a value unread that is stated there ({@link ./connected-ends}'s `holdBack`): what
 * another place says against it is still said against what the model states.
 */
export function asWritten(f: ElementRecord): ElementRecord {
  // A reference as what its condition chooses in one place (./one-thing) says what it says everywhere.
  if (f.attrs.chosenBy !== undefined) return { ...f, attrs: { ...f.attrs, value: f.attrs.chosenBy } };
  const { writtenValue, writtenText, writtenUnit, unread: _, noOne: _n, defaultValue: _d, ...rest } = f.attrs;
  if (writtenValue === undefined) return f;
  return { ...f, attrs: { ...rest, value: writtenValue, ...(writtenText === undefined ? {} : { valueText: writtenText }), ...(writtenUnit === undefined ? {} : { unit: writtenUnit }) } };
}

function setUnread(m: Model, id: ElementId, chain: string): void {
  m.setAttrs(id, { ...unread(UNREAD_PATH(chain)), valueText: undefined, unit: undefined, defaultValue: undefined });
}

/** As a `default`: what a variant states in its place is no second value, nor is it one beside a binding (`noOne`). */
const setNoOne = (m: Model, id: ElementId, value: string): ElementRecord => m.setAttrs(id, { ...unread(value), valueText: undefined, unit: undefined, defaultValue: true, initialValue: undefined, noOne: true });

/** Leave the value of the feature `id` unread, for the reason `why`. */
export const leaveUnread = (m: Model, id: ElementId, why: string): ElementRecord => setNoOne(m, id, quoted(why));

/** The feature `scope` has under `name`, its own or inherited, the most specific; `undefined` where two answer. */
export function featureNamed(m: Model, scope: ElementId, name: string): ElementRecord | undefined {
  // `in most default = 5.0;` of a usage is the parameter its definition declares: the two are one feature.
  const [first, ...others] = inheritedNameClashes(m, scope).get(name) ?? [];
  const above = first === undefined || first.attrs.direction === undefined ? [] : generalizationsOf(m, first.ownerId!).map((g) => g.id);
  if (first !== undefined && !others.every((f) => f.attrs.direction !== undefined && above.includes(f.ownerId!))) return undefined;
  const hits = effectiveFeatures(m, scope).filter((f) => effectiveNameOf(m, f) === name && f.attrs.isLibrary !== true);
  const own = hits.filter((f) => f.ownerId === scope);
  return own.length === 1 ? own[0] : hits.length === 1 ? hits[0] : undefined;
}

/** Give the feature `p` names its value in the nested place; the feature there, `undefined` where that is taken, `null` where a step is not found. */
function nest(m: Model, p: PathValue): ElementId | null | undefined {
  let scope = m.require(p.leaf).ownerId!;
  let one = true;
  const added: ElementId[] = [];
  const giveUp = (): null => {
    for (const id of added.reverse()) m.remove(id);
    return null;
  };
  for (const name of p.steps.slice(0, -1)) {
    const step = featureNamed(m, scope, name);
    if (step === undefined) return giveUp();
    // Through a step of another kind (an action, a requirement) the value is not read, nor is it read past.
    one &&= STEP_KINDS.has(step.eClass) && isOne(m, step);
    if (step.ownerId === scope) {
      // The part a binding's end added on its way (`bind e.w = e.e.w`) is stated here: it holds a value now, which a proof reads.
      if (step.attrs.implicit === true) m.setAttrs(step.id, { implicit: undefined });
      scope = step.id;
      continue;
    }
    const id = `${scope}::path::${step.id}`;
    m.create(STEP_KINDS.has(step.eClass) ? step.eClass : 'ReferenceUsage', { id, ownerId: scope, attrs: step.attrs.isRef === true ? { isRef: true } : {} });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [step.id] });
    land(m, id, step.id, scope);
    added.push(id);
    scope = id;
  }
  let target = featureNamed(m, scope, p.steps[p.steps.length - 1]!);
  if (target === undefined || !(target.eClass === 'AttributeUsage' || isValueParameter(target)) || target.id === p.leaf) return giveUp();
  if (p.plain && one && target.ownerId === scope) target = pastEndCopy(m, target, p.leaf) ?? target;
  if (target.ownerId === scope && p.plain && one && ![target, ...redefinedClosure(m, target)].some((g) => g.attrs.value !== undefined)) {
    // The part has a feature of that name and says nothing of its value (`part e { attribute z; }`): this is it.
    const { value, valueText, unit } = m.require(p.leaf).attrs;
    m.setAttrs(target.id, { value, ...(valueText === undefined ? {} : { valueText }), ...(unit === undefined ? {} : { unit }) });
    m.remove(p.rel);
    return target.id;
  }
  if (target.ownerId === scope) {
    // The place is taken: a second value for it, whichever is written first, and neither is read.
    setUnread(m, target.id, p.chain);
    return undefined;
  }
  if (p.plain && one) {
    m.reparent(p.leaf, scope);
    m.update(p.rel, { target: [target.id] });
    m.setAttrs(p.rel, { chain: undefined });
    land(m, p.leaf, target.id, scope);
    return p.leaf;
  }
  const id = `${scope}::path::${target.id}`;
  m.create('AttributeUsage', { id, ownerId: scope, attrs: unread(UNREAD_PATH(p.chain)) });
  m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [target.id] });
  land(m, id, target.id, scope);
  return id;
}

/**
 * Let what redefines `was` in a part that specialises `scope` redefine `id`, the feature now between the two, as the text
 * would have it: `part e : V` with `bind x = e.f.w` has a copy of f's w that redefined D's, and past the `:>> f.w = 2` of V
 * it read what D says of w.
 */
export function land(m: Model, id: ElementId, was: ElementId, scope: ElementId): void {
  for (const r of m.relationshipsTo(was)) {
    const f = r.eClass === 'Redefinition' ? m.get(r.source?.[0] ?? '') : undefined;
    if (f === undefined || f.id === id || f.ownerId === null || f.ownerId === scope) continue;
    const over = [...generalizationsOf(m, f.ownerId), ...redefinedClosure(m, m.require(f.ownerId))];
    if (over.some((g) => g.id === scope)) m.update(r.id, { target: r.target!.map((t) => (t === was ? id : t)) });
  }
}

/**
 * The feature a binding's end copy stands for, with the copy gone and the binding ending at `leaf`; `undefined` where `f`
 * is no such copy. `bind x = e.w` puts a `w` of its own in e for the binding to end at, which says nothing of e's w: a
 * value there is no second one, and in the nested form the binding ends at the feature that has it.
 */
function pastEndCopy(m: Model, f: ElementRecord, leaf: ElementId): ElementRecord | undefined {
  const general = f.attrs.implicit === true && f.attrs.value === undefined ? redefinedBy(m, f)[0] : undefined;
  if (general === undefined) return undefined;
  moveEnds(m, [...m.all()].filter((e) => e.ownerId !== f.id && (e.source?.includes(f.id) === true || e.target?.includes(f.id) === true)), f.id, leaf);
  m.remove(f.id);
  return general;
}

/** Where another value is stated for the feature `at`, above or below it, the lower one is not read. */
function settle(m: Model, p: PathValue, owner: ElementId, at: ElementId): void {
  const line = (f: ElementRecord): ElementId[] => [f.id, ...redefinedClosure(m, f).map((g) => g.id)];
  const meets = (a: ElementRecord, b: ElementRecord): boolean => {
    const of = new Set(line(a));
    return line(b).some((id) => of.has(id));
  };
  const self = m.require(at);
  if (redefinedClosure(m, self).some((g) => g.attrs.value !== undefined)) setUnread(m, at, p.chain);
  const step = m.require(self.ownerId!);
  const above = new Set(generalizationsOf(m, owner).map((g) => g.id));
  for (const f of m.ofKind('AttributeUsage', 'ReferenceUsage')) {
    if (f.id === at || f.id === p.leaf || f.attrs.value === undefined || f.ownerId === null || f.attrs.isLibrary === true || !meets(self, f)) continue;
    const holder = m.require(f.ownerId);
    if (!meets(step, holder)) continue;
    const homes = m.ancestors(f.id).map((a) => a.id);
    if (homes.some((h) => above.has(h))) setUnread(m, at, p.chain);
    else if (homes.some((h) => h !== owner && generalizationsOf(m, h).some((g) => g.id === owner))) setUnread(m, f.id, p.chain);
  }
}

/** `in most : Real;` of a constraint or an action: a value like an attribute's, that a path may give. */
const isValueParameter = (f: ElementRecord): boolean => f.eClass === 'ReferenceUsage' && f.attrs.direction !== undefined;

/** Is `step` a part, item or port the model has exactly one of, and says no value for? */
export function isOne(m: Model, step: ElementRecord): boolean {
  if (step.attrs.isEnd === true) return false;
  for (const g of [step, ...redefinedClosure(m, step)]) {
    if (g.attrs.value !== undefined || g.attrs.isVariation === true || g.attrs.isVariant === true || g.attrs.isDerived === true) return false;
    const many = g.attrs.multiplicity;
    if (many !== undefined && !/^\s*\[?\s*1\s*(?:\.\.\s*1\s*)?\]?\s*$/.test(String(many))) return false;
    // A step that subsets another takes its number from there.
    if (redefinedBy(m, g).length === 0 && m.relationshipsFrom(g.id).some((r) => r.eClass === 'Subsetting' || r.eClass === 'ReferenceSubsetting')) return false;
  }
  return true;
}

/* ── A variation read apart from any configuration ─────────────────────────────────────────────────────────────────── */

const isVariation = (e: ElementRecord): boolean => e.attrs.isVariation === true && e.attrs.isLibrary !== true && e.eClass !== 'EnumerationDefinition';
const isVariantOf = (e: ElementRecord, variation: ElementId): boolean => e.attrs.isVariant === true && e.ownerId === variation;
const NAME = '\u0000';

/** Is `e` a part, a port, an item or a value of which every owner has none (`part w : W[0];`)? */
const isAbsent = (e: ElementRecord): boolean =>
  (STEP_KINDS.has(e.eClass) || e.eClass === 'AttributeUsage' || e.eClass === 'ReferenceUsage') && e.attrs.isLibrary !== true && e.attrs.isVariation !== true && /^\s*\[?\s*(?:0\s*\.\.\s*)?0\s*\]?\s*$/.test(String(e.attrs.multiplicity ?? ''));

/**
 * A name through a usage of multiplicity 0 reads nothing: `s.w.x <= 4.0` was proved at W's own x of a system that has no w.
 * The usage has a value no check reads, which leaves unread what is read through it, and so has each value it would have.
 */
function withholdAbsent(m: Model, e: ElementRecord): void {
  const name = effectiveNameOf(m, e) ?? '';
  const paths = valuesBelow(m, e, (f) => statedAt(m, f).attrs.value !== undefined);
  withholdBelow(m, e.id, paths, (path) => quoted(`${path.length === 0 ? '' : `the value of ${path.join('.')} in `}${name}, ${ABSENT}`));
  // `ref redefines bar[0];` over a bar with a value: a second one would only contradict it.
  if (redefinedClosure(m, e).every((g) => g.attrs.value === undefined)) setNoOne(m, e.id, quoted(`${name}, ${ABSENT}`));
}

/** The paths below `e` to each feature `has` names, through its parts, ports and items. */
export function valuesBelow(m: Model, e: ElementRecord, has: (f: ElementRecord) => boolean): string[][] {
  const paths: string[][] = [];
  const gather = (of: ElementRecord, path: string[], on: readonly ElementId[]): void => {
    for (const f of effectiveFeatures(m, of.id)) {
      const n = effectiveNameOf(m, f);
      if (n === undefined || f.attrs.isLibrary === true || path.length > 12) continue;
      if (has(f)) paths.push([...path, n]);
      if (STEP_KINDS.has(f.eClass) && !on.includes(f.id)) gather(f, [...path, n], [...on, f.id]);
    }
  };
  gather(e, [], []);
  return paths;
}

/** Text as a name nothing has. */
const quoted = (text: string): string => `'${text.replace(/['\\]/g, '')}'`;

/** `model` with each value of a variation that a variant of it gives otherwise unread; `model` itself where there is none. */
function withholdVariations(model: Model): Model {
  const variations = [...model.all()].filter(isVariation).map((v) => ({ v, paths: givenByVariants(model, v) })).filter(({ v, paths }) => paths.length > 0 || variantsGiveIt(model, v));
  if (variations.length === 0) return model;
  const copy = model.clone();
  for (const { v, paths } of variations) {
    const name = effectiveNameOf(copy, v) ?? '';
    const text = (path: readonly string[]): string => OF_VARIANTS(path, name);
    if (variantsGiveIt(model, v)) for (const u of [v, ...usagesOf(copy, v.id)]) if (isUsage(u.eClass) && (u.id === v.id || isLiteral(u.attrs.value))) setNoOne(copy, u.id, text([]));
    withholdBelow(copy, v.id, paths, text);
  }
  return copy;
}

/**
 * The usages of `id` but its variants, and what selects one: what they say beside no variant is a value of none of them. Found from `id`
 * down, by what the model lists at each: every usage asked for all it is one of took a minute where eight hundred ends are left unread.
 */
function usagesOf(m: Model, id: ElementId): ElementRecord[] {
  const ones = new Set([id]);
  for (const x of ones) {
    for (const r of m.relationshipsTo(x)) if (isTypingSpecialization(r.eClass)) r.source?.forEach((one) => ones.add(one));
    for (const c of m.children(x)) if (variantGeneral(m, c.id).some((g) => g.id === x)) ones.add(c.id);
  }
  return [...ones].flatMap((x) => m.get(x) ?? []).filter((u) => u.id !== id && isUsage(u.eClass) && u.attrs.isLibrary !== true && isOpen(m, u, id));
}

/** Leave each of `paths` below `id` unread, there and where a usage of it states one. */
export function withholdBelow(m: Model, id: ElementId, paths: readonly string[][], text: (path: readonly string[]) => string): void {
  if (paths.length === 0) return;
  for (const u of usagesOf(m, id)) {
    for (const path of paths) {
      const f = ownAt(m, u.id, path);
      if (f !== undefined && f.attrs.value !== undefined) setNoOne(m, f.id, text(path));
    }
  }
  for (const path of paths) withhold(m, id, path, text(path));
}

const isLiteral = (value: unknown): boolean => typeof value === 'number' || typeof value === 'boolean';

/** Is `u` one of the variation with no variant of it selected? */
function isOpen(m: Model, u: ElementRecord, variation: ElementId): boolean {
  if (!generalizationsOf(m, u.id).some((g) => g.id === variation)) return false;
  return !isVariantOf(u, variation) && !generalizationsOf(m, u.id).some((g) => isVariantOf(g, variation));
}

/** Is the variation itself a value its variants state (`variation attribute w { variant attribute wa = 5.0; }`)? */
function variantsGiveIt(m: Model, v: ElementRecord): boolean {
  return m.children(v.id).some((x) => isVariantOf(x, v.id) && x.attrs.value !== undefined && !sameValue(x, v));
}

const sameValue = (a: ElementRecord, b: ElementRecord): boolean => isLiteral(a.attrs.value) && a.attrs.value === b.attrs.value && a.attrs.unit === b.attrs.unit;

/** The paths below the variation `v` at which a variant states a value the variation does not have. */
function givenByVariants(m: Model, v: ElementRecord): string[][] {
  const found = new Map<string, string[]>();
  const add = (path: string[]): void => void (path.length > 0 && at(m, v.id, path) !== undefined && found.set(path.join(NAME), path));
  // What `own` has beside `base`, and each variant of it where it is a variation in its turn: its own value is one of theirs.
  const compare = (own: ElementRecord, base: ElementRecord, path: string[], on: readonly ElementId[] = []): void => {
    if (path.length > 12 || on.includes(own.id)) return;
    const shared = new Set([base.id, ...generalizationsOf(m, base.id).map((g) => g.id)]);
    for (const s of lineOf(m, own)) {
      if (shared.has(s.id) || s.attrs.isLibrary === true) continue;
      if (isVariation(s) && s.id !== v.id) {
        for (const x of m.children(s.id).filter((c) => isVariantOf(c, s.id))) {
          if (x.attrs.value !== undefined && !sameValue(x, statedAt(m, base))) add(path);
          compare(x, base, path, [...on, own.id]);
        }
      }
      for (const f of m.children(s.id)) {
        if (!isUsage(f.eClass) || f.attrs.isVariant === true) continue;
        const was = standsFor(m, base.id, f);
        if (was === undefined) continue;
        if (f.attrs.value !== undefined && !sameValue(f, statedAt(m, was.feature))) add([...path, was.name]);
        compare(f, was.feature, [...path, was.name], on);
      }
    }
  };
  const variants = m.children(v.id).filter((x) => isVariantOf(x, v.id));
  for (const x of variants) compare(x, v, []);
  // A binding in a variant, or in what it is one of, gives what it ends at a value there, as one written would.
  const shared = new Set([v.id, ...generalizationsOf(m, v.id).map((g) => g.id)]);
  const bodies = new Set(variants.flatMap((x) => lineOf(m, x)).filter((s) => !shared.has(s.id) && s.attrs.isLibrary !== true).map((s) => s.id));
  for (const e of bodies.size === 0 ? [] : m.all()) {
    if (!isBindingEdge(e)) continue;
    const around = m.ancestors(e.id).map((a) => a.id);
    for (const x of bodies) {
      for (const end of [...(e.source ?? []), ...(e.target ?? [])]) {
        const f = m.get(end);
        const path = f === undefined ? [] : (stepsUnder(m, x, end) ?? (around.includes(x) ? [effectiveNameOf(m, f) ?? ''] : []));
        if (path.every((n) => n !== '')) add(path);
      }
    }
  }
  return [...found.values()];
}

/** `e` and all it is one of; for a variant that names a part (`variant xa;`), that part, and all it is one of. */
function lineOf(m: Model, e: ElementRecord): ElementRecord[] {
  return [...new Map([e, ...namedByVariant(m, e)].flatMap((f) => [f, ...generalizationsOf(m, f.id)]).map((f) => [f.id, f] as const)).values()];
}

/** The feature of `scope` that `f` stands for in a special of it, and its name there: the one of its name, or the one it redefines under another. */
function standsFor(m: Model, scope: ElementId, f: ElementRecord): { name: string; feature: ElementRecord } | undefined {
  const own = effectiveNameOf(m, f);
  for (const g of [f, ...redefinedClosure(m, f)]) {
    const name = g === f ? own : effectiveNameOf(m, g);
    const feature = name === undefined ? undefined : featureOf(m, scope, name);
    if (feature !== undefined && (g === f || feature.id === g.id || redefinedClosure(m, feature).some((h) => h.id === g.id))) return { name: name!, feature };
  }
  return undefined;
}

/** The names from `owner` down to `id`, one of them or more; `undefined` where it is not below. */
function stepsUnder(m: Model, owner: ElementId, id: ElementId): string[] | undefined {
  const f = m.get(id);
  if (f?.ownerId === owner) return [effectiveNameOf(m, f) ?? ''];
  return stepsDown(m, owner, id);
}

/** What states the value of `f`: itself, or the nearest it redefines that does. */
const statedAt = (m: Model, f: ElementRecord): ElementRecord => [f, ...redefinedClosure(m, f)].find((g) => g.attrs.value !== undefined) ?? f;

const featureOf = (m: Model, scope: ElementId, name: string): ElementRecord | undefined => effectiveFeatures(m, scope).find((f) => effectiveNameOf(m, f) === name && f.attrs.isLibrary !== true);
const at = (m: Model, scope: ElementId, path: readonly string[]): ElementRecord | undefined => path.reduce<ElementRecord | undefined>((f, n) => (f === undefined ? f : featureOf(m, f.id, n)), m.get(scope));

/** The feature at `path` that `scope` declares itself, step by step. */
const ownAt = (m: Model, scope: ElementId, path: readonly string[]): ElementRecord | undefined =>
  path.reduce<ElementRecord | undefined>((f, n) => (f === undefined ? f : m.children(f.id).find((c) => isUsage(c.eClass) && effectiveNameOf(m, c) === n)), m.get(scope));

/** Leave the feature at `path` of the variation unread, for all but its variants ({@link effectiveFeatures} passes them none of what is added). */
function withhold(m: Model, variation: ElementId, path: readonly string[], text: string): void {
  let scope = variation;
  for (const [i, name] of path.entries()) {
    const f = featureOf(m, scope, name);
    if (f === undefined) return;
    const last = i === path.length - 1;
    if (f.ownerId === scope) {
      // The copy a binding's end made there (`bind t = pt.q`) says nothing of its own, and is stated here as one added is.
      if (f.attrs.implicit === true) m.setAttrs(f.id, { implicit: undefined, ofVariation: variation });
      if (last) setNoOne(m, f.id, text);
      scope = f.id;
      continue;
    }
    const id = `${scope}::variation::${f.id}`;
    m.create(f.eClass, { id, ownerId: scope, attrs: { ofVariation: variation, ...(f.attrs.isRef === true ? { isRef: true } : {}) } });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [f.id] });
    if (last) setNoOne(m, id, text);
    land(m, id, f.id, scope);
    scope = id;
  }
}
