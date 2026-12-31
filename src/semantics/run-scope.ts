/**
 * The names a behaviour reads while it runs, as the checks read them.
 *
 * A guard, an `if`, a loop's condition and an assignment are expressions over the features around them and the values
 * the run has set. They were read as bare numbers: `m < c` over 5000 [g] and 10 [kg] was false in a run and satisfied in
 * a check. Here a name has the value and the unit the check gives it ({@link readingsIn}), and a value the run set is in
 * the unit of the feature it was set on.
 */
import { isStringLiteral } from '@core/strings';
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isUsage } from '@core/index';
import { isAsserted, readsContradictedDefinition, sharedDefinitions } from './defining-equation';
import { checkedHolds, checkedRead, scopeFor, unitReadIn, type Scope } from './evaluate-model';
import { isMeantElsewhere } from './bind';
import { bindingClassOf, bindingEquivalenceClasses, propagateValues } from './connectors';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { exprRef, parseExpr } from './expr';
import { isCoherent, mixedUnitsFault, statedByQualifiedName, storedAs, type Stored } from './relations';
import { evaluateHeld, rationalValue, statedRational, withinTolerance, type Rational } from './exact';
import { errOf, exactOf, kept, plainOf, sameHeldValue } from './run-number';
import { unreadHere } from './path-values';
import { declaredFacetsOf, isQualified, isRefusalReason, quantityIn, quantityRefsIn, readText, readingsIn, unitRefsIn, valueDerivation, type DerivationMemo, type Quantity, type Reading } from './units-eval';
import { DIMENSIONLESS, dimEqual, dimensionOf, resolveUnit } from './units';

type Facets = ReturnType<typeof declaredFacetsOf>;

/** A {@link Scope} that also says what a name reads as with its unit, and what its feature declares. */
export interface RunScope extends Scope {
  reading(name: string): Reading | undefined;
  /** The feature the name means here. */
  feature(name: string): ElementRecord | undefined;
  /** The feature the name means where it is written, with what stands around it at any height: `h.x` in the machine of h. */
  around(name: string): ElementRecord | undefined;
  /** That feature as the part the name is of has it: a binding there ends at a copy in the part, and is no binding of the feature itself. */
  denoted(name: string): ElementRecord | undefined;
  /**
   * The name the feature has here, whatever it is called by: with `attribute y :>> x;` in h, `x` and `y` are one feature of h and
   * so one value (KerML §7.3.4.5), and with the machine in h so is `h.x`. The name itself where it has no other.
   */
  known(name: string): string;
  /** May the path lead to the thing the machine is of, or to one that has another name, so that a value set by a bare name is its value? */
  mayMeet(name: string): boolean;
  /** The value the checks give the feature the name means `around`, where neither the machine nor its holder has one of the name. */
  outer(name: string): unknown;
  /** Is the value read for the name the one of a definition, where the walk is of an instance that gives another to what it rests on? */
  stale?(name: string): boolean;
  /** Where it means none here: the feature of a step or a state inside, which a run holds under its bare name. */
  inside(name: string): ElementRecord | undefined;
  facets(name: string): Facets | undefined;
  /** The features the value of `f` rests on ({@link restsOn}). */
  rests(f: ElementRecord): Rests;
  /** The features a binding, or the subsetting of a feature of one value, holds equal to `f` or to one it redefines; none where nothing does. */
  joined(f: ElementRecord): ReadonlySet<ElementId>;
  /** The expression the value of `f` is written as, with the feature each name of it means where it is written. */
  written(f: ElementRecord): Written | undefined;
  /** The same for the one its start value (`:=`) is written as. */
  starting(f: ElementRecord): Written | undefined;
  nameOf(id: ElementId): string | undefined;
  /** Is `f` the feature `id`, or a redefinition of it? */
  isA(f: ElementRecord, id: ElementId): boolean;
  /** Is the feature `id`, or one it redefines, among `on`? */
  among(id: ElementId, on: ReadonlySet<ElementId>): boolean;
  /** Is `f` in no definition, so that every name that means it means one feature of one thing? */
  single(f: ElementRecord): boolean;
  facetsOf(f: ElementRecord): Facets;
  /** The unit the magnitude of `f` is written in ({@link storedAs}, `./relations`). */
  storedOf(f: ElementRecord): Stored | undefined;
  /** The unit the number is written in that the checks read for the name ({@link unitReadIn}, `./evaluate-model`). */
  unitRead(name: string): Stored | undefined;
  /** The names that stand for a loop's item or a parameter here ({@link withNames}). */
  readonly locals?: ReadonlySet<string>;
}

export interface Rests {
  readonly on: ReadonlySet<ElementId>;
  /** Something it rests on was not found, so it may rest on anything. */
  readonly open: boolean;
}

interface Written {
  readonly text: string;
  meant(name: string): ElementRecord | undefined;
  /** Is `g` a feature of the element the expression is written in, and so another one in each instance of it? */
  beside(g: ElementRecord): boolean;
}

export const isRunScope = (s: Scope): s is RunScope => 'reading' in s;

const NO_FACETS: Facets = {};

/** The scope of `contextId`. Every answer is kept: a scope is of one revision of the model. */
export function runScope(model: Model, contextId: ElementId): RunScope {
  // A text this takes over from a definition elsewhere means by a name what it means there.
  const others = new Map<string, boolean>();
  const isOther = (name: string): boolean => {
    let is = others.get(name);
    if (is === undefined) others.set(name, (is = givenNearer(model, contextId, name)));
    return is;
  };
  const known = <T>(read: (name: string) => T): ((name: string) => T | undefined) => (name) => (isOther(name) ? undefined : read(name));
  const plain = known(scopeFor(model, contextId));
  const memo: DerivationMemo = new Map();
  const readings = known(readingsIn(model, contextId, memo));
  const defined = known(readingsIn(model, contextId, memo, true));
  const names = sharedDefinitions(model).scope(contextId, 'all');
  const ids = new Map<string, ElementId | undefined>();
  const idOf = (name: string): ElementId | undefined => {
    if (!ids.has(name)) {
      const id = featureIn(model, contextId, name);
      // A bare name may also find a feature of a step inside: what the name means around it comes first.
      ids.set(name, heldFurtherIn(model, contextId, name) ? undefined : id);
    }
    return ids.get(name);
  };
  // A qualified name, `P::R::m`, is read as the checks read it, at the `=` number its feature states. A start value (`:=`) is not one: a
  // run gives it others.
  const inFull = new Map<string, ElementRecord | undefined>();
  const statedInFull = (name: string): ElementRecord | undefined => {
    if (!isQualified(name)) return undefined;
    if (!inFull.has(name)) {
      const f = model.get(statedByQualifiedName(model, name, contextId)?.id ?? '');
      inFull.set(name, f?.attrs.initialValue === true ? undefined : f);
    }
    return inFull.get(name);
  };
  let held: Map<string, ElementRecord> | undefined;
  const feature = (name: string): ElementRecord | undefined => {
    const full = statedInFull(name);
    if (full !== undefined) return full;
    const id = idOf(name);
    return id === undefined ? undefined : model.get(id);
  };
  const inside = (name: string): ElementRecord | undefined => {
    if (held === undefined) {
      held = new Map();
      for (const d of model.descendants(contextId)) if (isUsage(d.eClass) && d.eClass !== 'AssignmentActionUsage' && d.declaredName && !held.has(d.declaredName)) held.set(d.declaredName, d);
    }
    return held.get(name);
  };
  // What an item is by `default`, or starts from, is not what the one that arrives is.
  const ofArrival = (name: string): boolean => {
    if (!name.includes('.') || model.get(featureFrom(model, contextId, name.split('.')[0]!) ?? '')?.eClass !== 'AcceptActionUsage') return false;
    const f = around(name);
    const g = f === undefined ? undefined : statedBy(model, f);
    return g === undefined || g.attrs.defaultValue === true || g.attrs.initialValue === true || typeof g.attrs.value === 'string';
  };
  /** What the name is a feature of: the part before its last step, or what the scope is of. */
  const partOf = (name: string): ElementId | undefined => (name.includes('.') ? around(name.slice(0, name.lastIndexOf('.')))?.id : contextId);
  const kept = new Map<string, Reading | undefined>();
  const reading = (name: string): Reading | undefined => {
    if (kept.has(name)) return kept.get(name);
    const full = statedInFull(name);
    if (full !== undefined) {
      const { q } = valueDerivation(model, full.id, memo);
      kept.set(name, q && { q });
      return kept.get(name);
    }
    const id = idOf(name);
    if ((id === undefined && names.has(name)) || ofArrival(name)) return undefined;
    const f = id === undefined ? undefined : model.get(id);
    // Two asserted equations that disagree give no value: the first one written is not chosen.
    const torn = f !== undefined && typeof f.attrs.value !== 'number' && typeof f.attrs.value !== 'boolean' && readsContradictedDefinition(model, f.id);
    // The checks' own reader finds the assignment under the name, where there is one.
    let r = torn ? ({ refused: 'contradiction' } as const) : id !== undefined && id !== names.get(name) ? undefined : readings(name);
    const open = (): boolean => !torn && f !== undefined && (r === undefined || ('refused' in r && !isRefusalReason(r.refused)));
    // One no value is written for may have it from an equation, read in the part the name is of: a binding may give that
    // part's another value (`bind e.u = e.r` beside D's `u == -r`), and then it has none.
    if (open() && id !== undefined && id === names.get(name)) r = defined(name) ?? r;
    // Or from a binding.
    const from = open();
    if (from && f !== undefined) {
      const d = valueDerivation(model, f.id, memo);
      if (d.q !== undefined) r = { q: d.q };
      else if (d.b !== undefined) r = { b: d.b };
      else r = boundReading(model, f) ?? r;
    }
    if (r !== undefined && !('refused' in r) && f !== undefined && subsetElsewise(model, f, partOf(name), r)) r = { refused: 'contradiction' };
    if (r !== undefined && !('refused' in r) && f !== undefined) {
      kept.set(name, r); // where two rest on each other
      const at = partOf(name);
      if (at !== undefined && restsElsewise(model, f, at, at === contextId ? reading : (n) => runScope(model, at).reading(n))) r = { refused: 'contradiction' };
    }
    if (r !== undefined && !('refused' in r) && id !== undefined && id === names.get(name)) {
      const check = checkedRead(model, contextId, name);
      // One taken just above from where the name is declared has the value it has there, and here it may have another: `bind t = w;`
      // of a definition carries its own w, and the part of this run is of a special one with another q. The check knows which.
      if (check.refused) r = { refused: 'contradiction' };
      else if (from) r = asChecked(model, contextId, name, r, check);
      else if (name.includes('.') && !agrees(r, check)) r = { refused: 'contradiction' };
    }
    kept.set(name, r);
    return r;
  };
  const outward = new Map<string, ElementRecord | undefined>();
  const around = (name: string): ElementRecord | undefined => {
    if (!outward.has(name)) outward.set(name, feature(name) ?? model.get(featureFrom(model, contextId, name) ?? ''));
    return outward.get(name);
  };
  const copies = new Map<string, ElementRecord | undefined>();
  const denoted = (name: string): ElementRecord | undefined => {
    if (!copies.has(name)) copies.set(name, model.get(copyFrom(model, contextId, name) ?? '') ?? around(name));
    return copies.get(name);
  };
  const ways = new Map<string, Way>();
  const way = (name: string): Way => {
    let w = ways.get(name);
    if (w === undefined) ways.set(name, (w = wayOf(model, contextId, name, around)));
    return w;
  };
  const facets = (name: string): Facets | undefined => {
    const f = feature(name) ?? inside(name) ?? around(name);
    return f === undefined ? undefined : declaredFacetsOf(model, f.id);
  };
  const stored = new Map<ElementId, Stored | undefined>();
  const storedOf = (f: ElementRecord): Stored | undefined => {
    if (stored.has(f.id)) return stored.get(f.id);
    const of = (id: ElementId): Stored | undefined => storedAs(model, id, effectiveNameOf(model, model.require(id)) ?? id, memo);
    let s = of(f.id);
    // A quantity that declares no unit and is worked out from one not in SI (`a = d` over a d of 70 [cm]) is no plainer beside a bare number than d.
    if (s !== undefined && declaredFacetsOf(model, f.id).unit === undefined) {
      const from = [...restsOn(model, f.id).on].map(of).find((g) => g !== undefined && (g.factor !== 1 || g.offset !== 0));
      if (from !== undefined) s = { ...from, dimension: s.dimension };
    }
    stored.set(f.id, s);
    return s;
  };
  const outer = (name: string): unknown => {
    const f = feature(name) !== undefined || inside(name) !== undefined ? undefined : around(name);
    if (f === undefined || ofArrival(name) || readsContradictedDefinition(model, f.id)) return undefined;
    const at = name.includes('.') ? ownerWith(model, contextId, name.split('.')[0]!) : undefined;
    if (at !== undefined && at !== contextId) return runScope(model, at)(name);
    const d = valueDerivation(model, f.id, memo);
    // A binding further out may give it one, and is read there.
    if (d.q === undefined && d.b === undefined && !name.includes('.')) {
      const its = ownerWith(model, contextId, name);
      return its === undefined || its === contextId ? undefined : runScope(model, its)(name);
    }
    return d.q === undefined ? d.b : quantityIn(d.q, facets(name)?.unit)?.magnitude;
  };
  const value = (name: string): unknown => {
    // A path that starts further out is read there ({@link outer}), in the part it is of: read from here it is no part's,
    // and the 3 of `part e { :>> w = 3; }` stood in a machine though the h around it has `bind e.w = q` over a q of 300.
    if (name.includes('.') && feature(name) === undefined && inside(name) === undefined && around(name) !== undefined) return undefined;
    const r = reading(name);
    if (r === undefined) return (names.has(name) && idOf(name) !== names.get(name)) || ofArrival(name) ? undefined : plain(name);
    if ('b' in r) return r.b;
    if ('refused' in r) return isRefusalReason(r.refused) ? undefined : plain(name);
    return quantityIn(r.q, facets(name)?.unit)?.magnitude;
  };
  return Object.assign(value, {
    reading,
    feature,
    around,
    denoted,
    known: (name: string) => way(name).known,
    mayMeet: (name: string) => way(name).mayMeet,
    outer,
    inside,
    facets,
    rests: (f: ElementRecord) => restsOn(model, f.id),
    joined: (f: ElementRecord) => joinedTo(model, f),
    written: (f: ElementRecord) => writtenOf(model, f),
    starting: (f: ElementRecord) => writtenOf(model, f, true),
    nameOf: (id: ElementId) => effectiveNameOf(model, model.require(id)),
    isA: (f: ElementRecord, id: ElementId) => f.id === id || redefinedClosure(model, f).some((x) => x.id === id),
    among: (id: ElementId, on: ReadonlySet<ElementId>) => on.has(id) || redefinedClosure(model, model.require(id)).some((x) => on.has(x.id)),
    single: (f: ElementRecord) => !model.ancestors(f.id).some((a) => a.eClass.endsWith('Definition')),
    facetsOf: (f: ElementRecord) => declaredFacetsOf(model, f.id),
    storedOf,
    // One that starts further out is read there, as its number is ({@link outer}).
    unitRead: (name: string) => unitReadIn(model, (feature(name) ?? inside(name)) === undefined ? (ownerWith(model, contextId, name.split('.')[0]!) ?? contextId) : contextId, name),
  });
}

/**
 * Does something that subsets `f`, as the part `at` has it, have another value than `r`? Where `f` has one value, that is the value of
 * both (KerML §7.3.4.4), and a `default` is not: it binds nothing (KerML §8.4.4.11).
 */
function subsetElsewise(model: Model, f: ElementRecord, at: ElementId | undefined, r: Reading): boolean {
  if (at === undefined) return false;
  const above = new Set([f.id, ...redefinedClosure(model, f).map((g) => g.id)]);
  return subsetIn(model, at).some(({ by, place }) => {
    if (![...place].some((x) => above.has(x))) return false;
    const v = valueDerivation(model, by.id, new Map());
    return !('b' in r ? v.b === r.b : 'q' in r && v.q !== undefined && near(quantityIn(v.q, undefined)?.magnitude, quantityIn(r.q, undefined)?.magnitude));
  });
}

/**
 * What subsets a feature of the part `at`, with the features in whose `place` that one stands: itself and all it redefines. A definition
 * in between may have redefined what the part subsets, and a value written above it is still one of the feature in its place.
 */
function subsetIn(model: Model, at: ElementId): { by: ElementRecord; place: ReadonlySet<ElementId> }[] {
  const { subsets } = restsOf(model);
  if (subsets.size === 0) return [];
  const line = new Set([at, ...generalizationsOf(model, at).map((g) => g.id)]);
  return [...subsets].flatMap(([to, all]) => {
    const here = all.filter((s) => line.has(s.of));
    if (here.length === 0) return [];
    const place = new Set([to, ...redefinedClosure(model, model.require(to)).map((g) => g.id)]);
    return here.map(({ by }) => ({ by, place }));
  });
}

/**
 * Does `f` rest on, or start from, another feature that has no one value in `at` for what subsets it there ({@link subsetElsewise})?
 * `attribute g = m;` is not the default of m in `part h : H { attribute c :> m = 2; }`. Nor where that is left unread in `at`.
 */
function restsElsewise(model: Model, f: ElementRecord, at: ElementId, read: (name: string) => Reading | undefined): boolean {
  const subset = subsetIn(model, at);
  // The part may have one whose value is not read there, where the definition has a number.
  const own = model.children(at).filter((g) => isUsage(g.eClass) && (unreadHere(g) !== undefined || g.attrs.leftOpen === true));
  if (subset.length === 0 && own.length === 0) return false;
  const line = new Set([at, ...generalizationsOf(model, at).map((g) => g.id)]);
  for (const id of new Set([...restsOn(model, f.id).on, ...(startsFrom(model, f.id) ?? [])])) {
    const x = model.require(id);
    const name = effectiveNameOf(model, x);
    if (id !== f.id && own.some((g) => redefinedClosure(model, g).includes(x))) return true;
    if (id === f.id || name === undefined || x.ownerId === null || !line.has(x.ownerId) || !subset.some((s) => s.place.has(id))) continue;
    const r = read(name);
    if (r !== undefined && 'refused' in r && r.refused === 'contradiction') return true;
  }
  return false;
}

const near = (a: number | undefined, b: number | undefined): boolean => a !== undefined && b !== undefined && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** A feature with a value that subsets one of one value, and the part whose feature it subsets: the one it is written in, or the one its path leads to. */
export interface ValuedSubset {
  readonly by: ElementRecord;
  readonly of: ElementId;
}

/** The {@link ValuedSubset}s of a feature. */
export function valuedSubsets(model: Model, id: ElementId): readonly ValuedSubset[] {
  return restsOf(model).subsets.get(id) ?? [];
}

/** The asserted constraints that name a feature. */
export function assertsOf(model: Model, id: ElementId): readonly ElementRecord[] {
  return (restsOf(model).equations.get(id) ?? []).flatMap((n) => (n.by === undefined ? [] : [n.by]));
}

/** Does the check read what `r` says? Where it says no number, `r` stands. */
function agrees(r: Reading, check: Checked): boolean {
  if (!('q' in r) || check.si === undefined) return true;
  // The check says it in SI or in the unit the feature declares.
  return near(quantityIn(r.q, undefined)?.magnitude, check.si) || near(r.q.magnitude, check.si);
}

type Checked = ReturnType<typeof checkedRead>;

/**
 * What the check reads under `name` in the part `at`, where `r` is what the name has where it is declared: `r` if that is the same, else
 * the number of the check, or none where it does not say in what unit that is.
 */
function asChecked(model: Model, at: ElementId, name: string, r: Reading, check: Checked): Reading {
  const none = { refused: 'contradiction' } as const;
  if ('b' in r) {
    const b = check.holds?.();
    return b === undefined ? none : { b };
  }
  if (!('q' in r) || agrees(r, check) && check.si !== undefined) return r;
  const { read, si } = check;
  if (read === undefined || si === undefined) {
    // A path may lead into a part of which the check says nothing. For a name of this one it may only not contradict.
    return name.includes('.') || deniedByCheck(model, at, name, r.q) ? none : r;
  }
  const facets = declaredFacetsOf(model, read.featureId);
  const plain = r.q.unit === undefined && dimEqual(r.q.dimension, DIMENSIONLESS) && r.q.convertedFrom === undefined && facets.unit === undefined;
  const unit = read.unit ?? facets.unit;
  if (!plain && (read.si === true || unit === undefined)) return none;
  const held = heldReading(si, plain ? NO_FACETS : { ...facets, unit });
  if (held === undefined || !('q' in held)) return none;
  const [num, den] = (read.exact ?? '').split('/');
  if (num && den) held.q.exact = { num: BigInt(num), den: BigInt(den) };
  else delete held.q.exact;
  return held;
}

/** Does the check find `name` in `at` further from `q` than two readings of one number are? */
function deniedByCheck(model: Model, at: ElementId, name: string, q: Quantity): boolean {
  const by = Math.max(Math.abs(q.magnitude) * 1e-9, Number.MIN_VALUE);
  const unit = q.unit === undefined ? '' : ` [${q.unit}]`;
  return checkedHolds(model, at, `${exprRef(name)} > ${q.magnitude + by}${unit} or ${exprRef(name)} < ${q.magnitude - by}${unit}`);
}

/**
 * The feature `name` means in `holder`, whether the names of a check there have it or not. They leave out what the steps
 * of an action hold (`f.o`), and an x beside an assignment to it: `assign x := 5;` says what x becomes and declares no x.
 */
function featureIn(model: Model, holder: ElementId, name: string): ElementId | undefined {
  const id = sharedDefinitions(model).scope(holder, 'all').get(name);
  if (id !== undefined && model.get(id)?.eClass !== 'AssignmentActionUsage' && !heldFurtherIn(model, holder, name)) return id;
  const dot = name.lastIndexOf('.');
  const at = dot < 0 ? holder : featureIn(model, holder, name.slice(0, dot));
  if (at === undefined) return undefined;
  const last = name.slice(dot + 1);
  const hits = effectiveFeatures(model, at).filter((f) => f.eClass !== 'AssignmentActionUsage' && (f.declaredName ?? effectiveNameOf(model, f)) === last);
  if (hits.length > 0) return hits.length === 1 ? hits[0]!.id : undefined;
  // `alias xa for x;` is another name of x.
  const alias = [at, ...generalizationsOf(model, at).map((g) => g.id)].flatMap((o) => model.children(o)).find((c) => c.eClass === 'Membership' && c.declaredName === last && c.attrs.targetChain === undefined);
  const of = model.get(alias?.target?.[0] ?? '');
  if (of !== undefined && isUsage(of.eClass)) return of.id;
  // The name of a step that another stands in the place of here, under a name of its own: the text it inherits calls it by the first.
  const stand = effectiveFeatures(model, at).filter((f) => f.eClass.endsWith('ActionUsage') && f.eClass !== 'AssignmentActionUsage' && redefinedClosure(model, f).some((g) => g.declaredName === last));
  return stand.length === 1 ? stand[0]!.id : undefined;
}

/**
 * Is what a bare name finds in `holder` the feature of a part or a step inside it? The name does not mean it: with
 * `part e : D; bind e.v = e.q;` in h, the v an action of h assigns is the one around h, and not `e.v`.
 */
function heldFurtherIn(model: Model, holder: ElementId, name: string): boolean {
  const reader = name.includes('.') ? undefined : sharedDefinitions(model).denote(holder).get(name)?.reader;
  return reader !== undefined && reader !== holder && !model.ancestors(holder).some((a) => a.id === reader);
}

/** Does an import or an alias nearer to `owner` give the first name of `name` to something else than the feature of that name further out? Then nothing further out is asked for it. */
export function givenNearer(model: Model, owner: ElementId, name: string): boolean {
  const head = name.split('.')[0]!;
  return ownerWith(model, owner, head) === undefined && [owner, ...model.ancestors(owner).map((a) => a.id)].some((a) => featureIn(model, a, head) !== undefined);
}

/** The feature `name` means where it is written in `owner`: of the nearest element around that has its first name (KerML §8.2.3.5). */
function featureFrom(model: Model, owner: ElementId, name: string): ElementId | undefined {
  const at = ownerWith(model, owner, name.split('.')[0]!);
  return at === undefined ? undefined : featureIn(model, at, name);
}

/**
 * For the feature {@link featureFrom} finds, the one the part it is of has in its place, `undefined` where that is the feature
 * itself: `bind e.q = r` ends at a copy of q in e, and what sets r sets e's q, not D's; `bind y = x` in a part h of H, at h's x.
 */
function copyFrom(model: Model, owner: ElementId, name: string): ElementId | undefined {
  const at = ownerWith(model, owner, name.split('.')[0]!);
  const id = at === undefined ? undefined : featureIn(model, at, name);
  const own = id === undefined ? undefined : sharedDefinitions(model).denote(at!).get(name)?.feature;
  return own !== undefined && own.id !== id && redefinedClosure(model, own).some((g) => g.id === id) ? own.id : undefined;
}

interface Way {
  readonly known: string;
  readonly mayMeet: boolean;
}

/** {@link RunScope.known} and {@link RunScope.mayMeet} for what `name` means in `context`. */
function wayOf(model: Model, context: ElementId, name: string, around: (name: string) => ElementRecord | undefined): Way {
  const f = around(name);
  if (f === undefined) return { known: name, mayMeet: true };
  const own = (n: string): string => {
    const at = ownerWith(model, context, n);
    const called = effectiveNameOf(model, (at === undefined ? undefined : sharedDefinitions(model).denote(at).get(n)?.feature) ?? f);
    return called !== undefined && called !== n && around(called)?.id === f.id ? called : n;
  };
  const steps = name.split('.');
  if (steps.length === 1) return { known: own(name), mayMeet: false };
  // `l2.x` under `alias l2 for lib;` is `lib.x`.
  let plain = '';
  steps.forEach((s, k) => {
    const at = around(steps.slice(0, k + 1).join('.'));
    const called = at === undefined ? undefined : effectiveNameOf(model, at);
    const as = plain === '' ? called : `${plain}.${called}`;
    plain = called !== undefined && called !== s && around(as!)?.id === at!.id ? as! : plain === '' ? s : `${plain}.${s}`;
  });
  const same = plain === name ? undefined : around(plain)?.id;
  if (same !== undefined && [f, ...redefinedClosure(model, f)].some((g) => g.id === same)) return wayOf(model, context, plain, around);
  const line = [context, ...model.ancestors(context).map((a) => a.id)];
  const head = around(steps[0]!);
  const rest = steps.slice(1).join('.');
  if (head !== undefined && line.includes(head.id) && isOne(model, head) && around(rest)?.id === f.id) return rest.includes('.') ? wayOf(model, context, rest, around) : { known: own(rest), mayMeet: false };
  // Each part along the path is one of its own, and none that stands around the machine.
  const apart = steps.slice(0, -1).every((_, k) => {
    const s = around(steps.slice(0, k + 1).join('.'));
    if (s === undefined || !isUsage(s.eClass) || line.includes(s.id)) return false;
    if (s.eClass === 'ReferenceUsage' || s.attrs.isRef === true || s.attrs.direction !== undefined || statedBy(model, s) !== undefined) return false;
    const { bound, near } = restsOf(model);
    if ([s, ...redefinedClosure(model, s)].some((g) => bound.has(g.id) || near.has(g.id))) return false;
    // `h.x` in a machine of H, with h outside H: this may be the H that h is.
    const kinds = new Set(generalizationsOf(model, s.id).map((g) => g.id));
    return !line.slice(0, line.indexOf(ownerWith(model, context, steps[0]!) ?? '')).some((a) => kinds.has(a));
  });
  return { known: name, mayMeet: !apart };
}

/** Has `f` one value at the most, as the text says it: its own multiplicity, else that of one it redefines or subsets, else one (SysML v2 §7.6.3)? */
function isOne(model: Model, f: ElementRecord): boolean {
  const m = [f, ...generalizationsOf(model, f.id)].filter((g) => g.attrs.isLibrary !== true).map((g) => g.attrs.multiplicity).find((x) => typeof x === 'string' && x.trim() !== '');
  return typeof m !== 'string' || /^\[?\s*(?:[01]\s*\.\.\s*)?1\s*\]?$/.test(m.trim());
}

/**
 * The nearest around `owner` that has a feature `head`; none where an import or an alias nearer still gives the name to something else, in
 * `owner` or in what it takes its text from: a guard of `state def M` is written where M is.
 */
function ownerWith(model: Model, owner: ElementId, head: string): ElementId | undefined {
  for (let at: ElementId | null = owner; at !== null; at = model.get(at)?.ownerId ?? null) {
    const found = featureIn(model, at, head);
    if (found === undefined) continue;
    // A general says what it says of the names around itself; one whose text does not say the name has nothing to do with it.
    return isMeantElsewhere(model, owner, head, at, found) !== undefined ? undefined : at;
  }
  return undefined;
}

/** The statement that gives `f` its value: its own, else the nearest one it redefines. */
function statedBy(model: Model, f: ElementRecord): ElementRecord | undefined {
  return [f, ...redefinedClosure(model, f)].find((g) => g.attrs.value !== undefined && g.attrs.value !== null);
}

function writtenOf(model: Model, f: ElementRecord, start = false): Written | undefined {
  const g = statedBy(model, f);
  if (g === undefined || g.ownerId === null || typeof g.attrs.value !== 'string' || (g.attrs.initialValue === true) !== start) return undefined;
  const owner = g.ownerId;
  return {
    text: typeof g.attrs.unit === 'string' ? `(${g.attrs.value}) [${g.attrs.unit}]` : g.attrs.value,
    meant: (name) => model.get(featureFrom(model, owner, name) ?? ''),
    beside: (x) => x.ownerId === owner || generalizationsOf(model, owner).some((o) => o.id === x.ownerId),
  };
}

/** {@link restsOn}, and the asserted equations by the features they name, kept for one revision of the model. */
const RESTS = new WeakMap<Model, { rev: number; on: Map<ElementId, Rests>; equations: Map<ElementId, Named[]>; bound: Map<ElementId, ElementId[]>; near: Map<ElementId, Near[]>; joined: Map<ElementId, ReadonlySet<ElementId>>; one: Map<ElementId, ReadonlySet<ElementId>>; subsets: Map<ElementId, ValuedSubset[]> }>();
/** A feature another one subsets, or that subsets it; `same` where the subsetted one has one value, so that both have it (KerML §7.3.4.4). */
interface Near {
  readonly id: ElementId;
  readonly same: boolean;
}
type Named = { ids: ElementId[]; open: boolean; by?: ElementRecord };

/** The features the names of `text` mean in `owner`. */
function namedIn(model: Model, text: string, owner: ElementId): Named {
  const read = quantityRefsIn(text);
  const ids = (read ?? []).map((n) => copyFrom(model, owner, n) ?? featureFrom(model, owner, n));
  return { ids: ids.filter((i) => i !== undefined), open: read === undefined || ids.includes(undefined) };
}

/**
 * The features the value a check gives `id` rests on, itself included: those its expression names, those a binding or an
 * asserted equation holds it to, and what each of them rests on. A start value (`:=`) is worked out once, so what its
 * expression names does not count. The checks read the values the text states; once a run has set one of these, that
 * answer is about a model that is no longer the one at hand.
 */
function restsOn(model: Model, id: ElementId): Rests {
  const kept = restsOf(model);
  const hit = kept.on.get(id);
  if (hit !== undefined) return hit;
  const out = restingOn(model, id, kept);
  kept.on.set(id, out);
  return out;
}

/**
 * What the start value (`:=`) of a feature is worked out from, once, when what has it begins (KerML §7.4.11): the features its
 * expression names, all they rest on, and what those of them started from that have such a value themselves. `undefined` where it has none.
 */
export function startsFrom(model: Model, id: ElementId): ReadonlySet<ElementId> | undefined {
  const started = (f: ElementRecord | undefined): f is ElementRecord & { ownerId: ElementId } => f?.ownerId != null && f.attrs.initialValue === true && typeof f.attrs.value === 'string';
  const f = model.get(id);
  if (!started(f)) return undefined;
  const out = new Set<ElementId>();
  const queue = [f];
  for (const g of queue) {
    for (const n of namedIn(model, g.attrs.value as string, g.ownerId).ids) {
      for (const on of restsOn(model, n).on) {
        if (out.has(on)) continue;
        out.add(on);
        const h = model.get(on);
        if (started(h)) queue.push(h);
      }
    }
  }
  return out;
}

type Kept = NonNullable<ReturnType<typeof RESTS.get>>;

const JOINED_TO_NONE: ReadonlySet<ElementId> = new Set();

function joinedTo(model: Model, f: ElementRecord): ReadonlySet<ElementId> {
  const { bound, near, joined } = restsOf(model);
  if (bound.size === 0 && near.size === 0) return JOINED_TO_NONE;
  let hit = joined.get(f.id);
  if (hit === undefined) {
    const line = [f, ...redefinedClosure(model, f)].map((g) => g.id);
    const out = new Set(line.flatMap((id) => bound.get(id) ?? []));
    const queue = [...line];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      for (const n of near.get(id) ?? []) {
        if (!n.same || out.has(n.id)) continue;
        out.add(n.id);
        queue.push(n.id);
      }
    }
    joined.set(f.id, (hit = out));
  }
  return hit;
}

/**
 * Every feature that has the value `f` has: those it redefines, those a binding or a subsetting of a feature of one value holds equal
 * to one of them, and the one its own value names (`attribute y = x;`), one after the other. What changes `f` changes them.
 */
export function oneWith(model: Model, f: ElementRecord): ReadonlySet<ElementId> {
  const { one, bound, near } = restsOf(model);
  let hit = one.get(f.id);
  if (hit === undefined) {
    const out = new Set<ElementId>();
    const queue = [f.id];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      const g = model.get(id);
      if (g === undefined || out.has(id)) continue;
      out.add(id);
      queue.push(...redefinedClosure(model, g).map((x) => x.id), ...(bound.get(id) ?? []), ...(near.get(id) ?? []).filter((n) => n.same).map((n) => n.id));
      const w = writtenOf(model, g);
      const to = w === undefined || !/^[\w.']+$/.test(w.text.trim()) ? undefined : w.meant(w.text.trim());
      if (to !== undefined) queue.push(to.id);
    }
    one.set(f.id, (hit = out));
  }
  return hit;
}

function restsOf(model: Model): Kept {
  let kept = RESTS.get(model);
  if (kept === undefined || kept.rev !== model.rev) {
    kept = { rev: model.rev, on: new Map(), equations: new Map(), bound: new Map(), near: new Map(), joined: new Map(), one: new Map(), subsets: new Map() };
    for (const members of bindingEquivalenceClasses(model)) for (const m of members) kept.bound.set(m, members);
    for (const kind of ['Subsetting', 'ReferenceSubsetting']) {
      for (const r of model.ofKind(kind)) {
        for (const from of r.source ?? []) {
          for (const to of r.target ?? []) {
            const [a, b] = [model.get(from), model.get(to)];
            if (a === undefined || b === undefined || a.id === b.id || !isUsage(a.eClass) || !isUsage(b.eClass) || a.attrs.isLibrary === true || b.attrs.isLibrary === true) continue;
            const same = isOne(model, b);
            kept.near.set(from, [...(kept.near.get(from) ?? []), { id: to, same }]);
            kept.near.set(to, [...(kept.near.get(to) ?? []), { id: from, same }]);
            if (!same || a.ownerId === null || (statedBy(model, a) === undefined && !kept.bound.has(a.id))) continue;
            const chain = r.attrs.chain;
            const of = typeof chain === 'string' && chain.includes('.') ? featureFrom(model, a.ownerId, chain.slice(0, chain.lastIndexOf('.'))) : a.ownerId;
            kept.subsets.set(to, [...(kept.subsets.get(to) ?? []), { by: a, of: of ?? a.id }]);
          }
        }
      }
    }
    for (const c of model.ofKind('ConstraintUsage')) {
      if (c.attrs.isLibrary === true || c.ownerId === null || typeof c.attrs.expression !== 'string' || !isAsserted(c)) continue;
      const named = { ...namedIn(model, c.attrs.expression, c.ownerId), by: c };
      for (const i of new Set(named.ids)) kept.equations.set(i, [...(kept.equations.get(i) ?? []), named]);
    }
    RESTS.set(model, kept);
  }
  return kept;
}

function restingOn(model: Model, id: ElementId, kept: Kept): Rests {
  const on = new Set<ElementId>();
  // The values of a feature that subsets another are values of that one: what is set on either says something of both.
  const beside = new Set<ElementId>();
  let open = false;
  const queue = [id];
  while (queue.length > 0) {
    const at = queue.pop()!;
    const f = model.get(at);
    if (f === undefined || on.has(at)) continue;
    on.add(at);
    const line = [f, ...redefinedClosure(model, f)];
    for (const g of line) {
      on.add(g.id);
      for (const n of kept.near.get(g.id) ?? []) if (n.same) queue.push(n.id); else beside.add(n.id);
    }
    const from: Named[] = line.flatMap((g) => (kept.bound.has(g.id) ? [{ ids: kept.bound.get(g.id)!, open: false }] : []));
    const g = statedBy(model, f);
    if (g === undefined) from.push(...line.flatMap((x) => kept.equations.get(x.id) ?? []));
    else if (typeof g.attrs.value === 'string' && g.attrs.initialValue !== true && g.ownerId !== null && !isStringLiteral(g.attrs.value)) from.push(namedIn(model, g.attrs.value, g.ownerId));
    // No value written, no binding, no equation: if it has a value all the same, where from is not known here.
    if (g === undefined && from.length === 0) open = true;
    for (const n of from) {
      if (n.open) open = true;
      queue.push(...n.ids);
    }
  }
  for (const b of beside) on.add(b);
  return { on, open };
}

/** What a binding holds `f` to. */
function boundReading(model: Model, f: ElementRecord): Reading | undefined {
  const members = bindingClassOf(model, f.id);
  if (members === undefined) return undefined;
  const v = propagateValues(model, { flows: false }).get(f.id);
  const r = heldReading(v, declaredFacetsOf(model, f.id));
  // The number is a double that may have been computed on the way: it is the decimal it prints as only where one of them is written so.
  if (r !== undefined && 'q' in r && ![...members].some((id) => model.get(id)?.attrs.value === v)) delete r.q.exact;
  return r;
}

/** `first`, then `then` for a name it has nothing for. */
export function scopeOver(first: RunScope, then: RunScope | undefined, elsewhere: (name: string) => boolean = () => false): RunScope {
  if (then === undefined) return first;
  // A name that an import or an alias nearer gives to something else is not asked of `then`.
  const its = (name: string) => (elsewhere(name) ? undefined : then.feature(name));
  const has = (name: string): boolean => elsewhere(name) || first.feature(name) !== undefined || first(name) !== undefined;
  const knowns = new Map<string, string>();
  return Object.assign((name: string) => (has(name) ? first(name) : then(name)), {
    reading: (name: string) => (has(name) ? first.reading(name) : then.reading(name)),
    feature: (name: string) => first.feature(name) ?? its(name),
    around: (name: string) => first.feature(name) ?? its(name) ?? first.around(name),
    denoted: (name: string) => (first.feature(name) === undefined && its(name) !== undefined ? then.denoted(name) : first.denoted(name)),
    known: (name: string) => {
      let k = knowns.get(name);
      if (k === undefined) knowns.set(name, (k = first.feature(name) === undefined && its(name) !== undefined ? then.known(name) : first.known(name)));
      return k;
    },
    mayMeet: (name: string) => (first.feature(name) === undefined && its(name) !== undefined ? then.mayMeet(name) : first.mayMeet(name)),
    outer: (name: string) => (has(name) || its(name) !== undefined || then.inside(name) !== undefined ? undefined : first.outer(name)),
    stale: (name: string) => (has(name) ? first.stale?.(name) : then.stale?.(name)) === true,
    inside: (name: string) => first.inside(name) ?? then.inside(name),
    facets: (name: string) => (first.feature(name) === undefined && its(name) !== undefined ? then.facets(name) : first.facets(name) ?? then.facets(name)),
    rests: first.rests,
    joined: first.joined,
    written: first.written,
    starting: first.starting,
    nameOf: first.nameOf,
    isA: first.isA,
    among: first.among,
    single: first.single,
    facetsOf: first.facetsOf,
    storedOf: first.storedOf,
    unitRead: (name: string) => (first.feature(name) === undefined && its(name) !== undefined ? then.unitRead(name) : first.unitRead(name)),
  });
}

/** `scope`, of an element inside a definition, read in an instance that gives the features `other` values of its own. */
export function readInInstance(scope: RunScope, other: ReadonlySet<ElementId>): RunScope {
  return Object.assign((name: string) => scope(name), {
    ...scope,
    stale: (name: string) => {
      const f = scope.feature(name);
      return f !== undefined && [...scope.rests(f).on].some((id) => other.has(id));
    },
  });
}

/**
 * `scope` with each of `names` standing for the feature given, or for no feature (a loop's item): a value the run holds
 * under one is not the value of the feature the name means around it.
 */
export function withNames(scope: RunScope, names: ReadonlyMap<string, ElementRecord | undefined>): RunScope {
  const own = (name: string): boolean => names.has(name) || names.has(name.split('.')[0]!);
  return Object.assign((name: string) => (own(name) ? undefined : scope(name)), {
    ...scope,
    reading: (name: string) => (own(name) ? undefined : scope.reading(name)),
    feature: (name: string) => (own(name) ? names.get(name) : scope.feature(name)),
    around: (name: string) => (own(name) ? names.get(name) : scope.around(name)),
    denoted: (name: string) => (own(name) ? names.get(name) : scope.denoted(name)),
    known: (name: string) => (own(name) || own(scope.known(name)) ? name : scope.known(name)),
    mayMeet: (name: string) => (own(name) ? true : scope.mayMeet(name)),
    outer: (name: string) => (own(name) ? undefined : scope.outer(name)),
    inside: (name: string) => (own(name) ? names.get(name) : scope.inside(name)),
    facets: (name: string) => {
      if (!own(name)) return scope.facets(name);
      const f = names.get(name);
      return f === undefined ? undefined : scope.facetsOf(f);
    },
    unitRead: (name: string) => (own(name) ? undefined : scope.unitRead(name)),
    locals: new Set([...(scope.locals ?? []), ...names.keys()]),
  });
}

/** Does what a name declares, or reads as, carry a dimension or a unit? */
function dimensioned(facets: Facets | undefined, r: Reading | undefined): boolean {
  if (facets?.unit !== undefined) return true;
  if (facets?.kindDimension !== undefined && !dimEqual(facets.kindDimension, DIMENSIONLESS)) return true;
  return r !== undefined && 'q' in r && (r.q.unit !== undefined || r.q.convertedFrom !== undefined || !dimEqual(r.q.dimension, DIMENSIONLESS));
}

/** Is that no reading, for a name the checks do not find? */
const unread = (r: Reading | undefined): boolean => r === undefined || ('refused' in r && r.refused === 'unresolved');

/** A value the run holds, as the quantity its feature makes of it. */
function heldReading(value: unknown, facets: Facets = NO_FACETS): Reading | undefined {
  if (typeof value === 'boolean') return { b: value };
  const v = plainOf(value);
  if (typeof v !== 'number') return undefined;
  const [exact, err] = [exactOf(value), errOf(value)];
  const unit = facets.unit === undefined ? undefined : resolveUnit(facets.unit);
  const q: Quantity = { magnitude: v, ...(exact === undefined ? {} : { exact }), ...(err === undefined ? {} : { error: err * Math.abs(unit?.factorToSI ?? 1) }), dimension: (facets.unit ? dimensionOf(facets.unit) : undefined) ?? facets.kindDimension ?? DIMENSIONLESS };
  if (facets.unit !== undefined) {
    q.unit = facets.unit;
    if (unit?.offsetSI) q.absolute = true;
  }
  return { q };
}

/** Do two values a run holds say one thing, a number in the unit of its feature? */
function sameHeld(a: unknown, ofA: Facets, b: unknown, ofB: Facets): boolean {
  if (typeof plainOf(a) !== 'number' || typeof plainOf(b) !== 'number') return a === b;
  const [x, y] = [heldReading(a, ofA), heldReading(b, ofB)].map((r) => (r !== undefined && 'q' in r ? quantityIn(r.q, undefined)?.magnitude : undefined));
  return x !== undefined && y !== undefined && Math.abs(x - y) <= 1e-12 * Math.max(Math.abs(x), Math.abs(y));
}

/** How deep a value is followed through the values it is written over. */
const FOLLOW = 32;

/** Is `name` the parameter of a step, which a binding gave the value it had there (`b.i`)? It says nothing new of what it is bound to. */
const taken = (scope: RunScope, name: string, f: ElementRecord): boolean => name.includes('.') && f.attrs.direction === 'in' && scope.joined(f).size > 0;

/** The names of `store` the run holds at another value than the one the text gives them. */
function changedIn(store: ReadonlyMap<string, unknown>, scope: RunScope): Map<string, ElementRecord> {
  const out = new Map<string, ElementRecord>();
  for (const [name, held] of store) {
    const now = plainOf(held);
    const f = scope.feature(name) ?? (scope.inside(name) === undefined ? scope.around(name) : undefined);
    const g = f ?? scope.inside(name);
    if (g === undefined || taken(scope, name, g) || leftOver(store, scope, name)) continue;
    // A path that starts further out has its value there ({@link RunScope.outer}).
    const was = f !== undefined ? (scope(name) ?? scope.outer(name)) : g.attrs.value;
    if (was !== now && !(typeof was === 'number' && typeof now === 'number' && Math.abs(was - now) <= 1e-12 * Math.max(Math.abs(was), Math.abs(now)))) out.set(name, g);
  }
  return out;
}

/** The key a store holds for every feature of the last name of `name`, where one of them was changed and which is not told; for every one there is without it. */
export const anyOf = (name?: string): string => (name === undefined ? '*' : `*.${name.split(/::|\./).at(-1)!}`);

/** The key a store holds for a feature the run has changed while another hides its name: what rests on it is not told there. */
export const hiddenKey = (id: ElementId): string => `*${id}`;

/** The keys of the features of `names` the run has changed ({@link hiddenKey}). */
export function hiddenChanges(names: readonly string[], store: ReadonlyMap<string, unknown>, scope: RunScope): string[] {
  const changed = names.length === 0 ? undefined : changedIn(store, scope);
  return names.flatMap((n) => (changed?.has(n) === true ? [hiddenKey(changed.get(n)!.id)] : []));
}

const hiddenIn = (keys: Iterable<string>): ElementId[] => [...keys].filter((n) => n.startsWith('*') && n.length > 1 && !n.startsWith('*.')).map((n) => n.slice(1));

/** Is `name` what one step held, while the store has the one it would mean here by its path (`o` of a second step beside `a.o`)? */
function leftOver(store: ReadonlyMap<string, unknown>, scope: RunScope, name: string): boolean {
  const g = name.includes('.') || scope.feature(name) !== undefined ? undefined : scope.inside(name);
  return g !== undefined && [...store.keys()].some((n) => {
    const f = n.includes('.') ? scope.around(n) : undefined;
    return f !== undefined && (scope.isA(g, f.id) || scope.denoted(n)?.id === g.id);
  });
}

/** Has the run changed something the start value of `f` is worked out from? */
export function startMoved(model: Model, f: ElementRecord, store: ReadonlyMap<string, unknown>, scope: RunScope): boolean {
  const from = startsFrom(model, f.id);
  return from !== undefined && ([...changedIn(store, scope).values()].some((g) => [...from].some((id) => scope.isA(g, id))) || hiddenIn(store.keys()).some((id) => scope.among(id, from)));
}

/** The start value of `f`, which is `name` in `scope`, worked out now: over what the run holds as what has it begins (KerML §7.4.11). */
export const startInRun = (name: string, f: ElementRecord, store: ReadonlyMap<string, unknown>, scope: RunScope): unknown => readerOf(store, scope).begun(name, f);

interface Reader {
  /** Is the value of `name` the one the run has for it, and not the one of the text? */
  holds(name: string): boolean;
  held(name: string): unknown;
  /** What `name` starts from, where it begins now. */
  begun(name: string, f: ElementRecord): unknown;
}

/**
 * Reads names over the values a run holds. `attribute x = n * 2;` holds x to n throughout (KerML §8.4.4.11), and so do a
 * binding and an asserted equation: where the run has changed something a value rests on, the value the checks give is
 * of the model before. An expression is then read again over the values of the run, each name of it as the feature it
 * means where it is written; a value that rests on a change in any other way is not known. Nor is one the run holds itself
 * where a binding joins it to another it holds, and the two differ: whichever was set last is the value of both, and the
 * store does not say which that is (`attribute r := 2; attribute w; bind w = r;` after `assign w := 9` still had r at 2).
 */
function readerOf(store: ReadonlyMap<string, unknown>, scope: RunScope): Reader {
  const followed = new Map<string, unknown>();
  const settled = new Set<string>();
  let changed: Map<string, ElementRecord> | undefined;
  const moved = (name: string, f: ElementRecord): boolean => {
    const { on, open } = scope.rests(scope.denoted(name) ?? f);
    const meets = scope.mayMeet(name);
    if (on.size === 1 && !open && !meets) return false;
    changed ??= changedIn(store, scope);
    if (meets && [...changed.values()].some((g) => scope.isA(f, g.id) || scope.isA(g, f.id))) return true;
    if (open && changed.size > 0) return true;
    // `e.w` of a definition is the feature `w` means beside it, and another value: the change of one is not of the other.
    return [...changed.values()].some((g) => !scope.isA(f, g.id) && [...on].some((id) => scope.isA(g, id)));
  };
  // One reader for the whole of a reading: what each name comes to is worked out once, however many read it, and a name
  // met again on its own way (`q = if v > q ? …` beside `v = if q > 1.0 ? …`) has no value.
  const following = new Set<string>();
  const again = (name: string, f: ElementRecord): unknown => {
    // What a binding joins to a value the run changed is not what its text says any more (`r default = a / b; bind r = w;`, w set).
    const joined = scope.joined(scope.denoted(name) ?? f);
    if ([...(changed ?? [])].some(([, g]) => [...joined].some((id) => scope.isA(g, id)))) return undefined;
    return follow(name, scope.written(f));
  };
  const follow = (name: string, w: Written | undefined): unknown => {
    if (w === undefined || following.size >= FOLLOW || following.has(name)) return undefined;
    const dot = name.lastIndexOf('.');
    const here = new Map<string, string>();
    for (const n of quantityRefsIn(w.text) ?? []) {
      const meant = w.meant(n);
      // The item of the loop it is written in.
      if (meant === undefined && scope.locals?.has(n) === true && store.has(n)) {
        here.set(n, n);
        continue;
      }
      const inIt = dot < 0 ? undefined : `${name.slice(0, dot)}.${n}`;
      const as = [inIt, dot >= 0 && meant !== undefined && w.beside(meant) ? undefined : n].find((c) => {
        const g = c === undefined ? undefined : scope.around(c);
        return g !== undefined && meant !== undefined && scope.isA(g, meant.id);
      });
      if (as === undefined) return undefined;
      here.set(n, as);
    }
    following.add(name);
    try {
      return valueInRun(w.text, store, scope, name, reader, (n) => here.get(n) ?? n);
    } finally {
      following.delete(name);
    }
  };
  const parted = (name: string): boolean => {
    const f = scope.feature(name) === undefined && scope.inside(name) !== undefined ? scope.inside(name) : scope.denoted(name);
    const joined = f === undefined ? undefined : scope.joined(f);
    if (f === undefined || joined === undefined || joined.size === 0) return false;
    return [...store].some(([n, v]) => {
      const g = n === name || leftOver(store, scope, n) ? undefined : (scope.feature(n) ?? scope.inside(n) ?? scope.around(n));
      if (g === undefined || taken(scope, n, g) || scope.isA(f, g.id) || ![...joined].some((id) => scope.isA(g, id))) return false;
      return !sameHeld(v, scope.facetsOf(g), store.get(name), scope.facetsOf(f));
    });
  };
  let wild: string[] | undefined;
  /** The names of the store that are not the one their feature is known by: none, as a rule. */
  let spare: string[] | undefined;
  /** The other names the run holds the feature under. */
  const calledElse = (name: string): string[] => {
    const known = scope.known(name);
    if (spare === undefined) {
      spare = [];
      for (const n of store.keys()) if (scope.known(n) !== n) spare.push(n);
    }
    if (known === name && spare.length === 0) return spare;
    const out = spare.filter((n) => n !== name && scope.known(n) === known);
    return known !== name && store.has(known) ? [known, ...out] : out;
  };
  /** May `name` be, or rest on, one of the features a step changed that could not be told apart ({@link anyOf})? */
  const untold = (name: string, f: ElementRecord | undefined): boolean => {
    wild ??= [...store.keys()].filter((n) => n.startsWith('*'));
    if (wild.length === 0) return false;
    const rests = f === undefined ? undefined : scope.rests(scope.denoted(name) ?? f);
    const hidden = hiddenIn(wild);
    if (rests !== undefined && hidden.some((id) => rests.open || scope.among(id, rests.on))) return true;
    if (hidden.length === wild.length) return false;
    return wild.includes(anyOf()) || wild.includes(anyOf(name)) || rests === undefined || rests.open || [...rests.on].some((id) => wild!.includes(anyOf(scope.nameOf(id) ?? '')));
  };
  const holds = (name: string): boolean => {
    if (followed.has(name)) return true;
    if (settled.has(name)) return store.has(name);
    const others = calledElse(name);
    if (!store.has(name) && others.length > 0) {
      followed.set(name, others.every((n) => !holds(n) || sameHeldValue(reader.held(n), reader.held(others[0]!))) ? reader.held(others[0]!) : undefined);
      return true;
    }
    if (store.has(name)) {
      if (parted(name) || others.some((n) => !sameHeldValue(store.get(n), store.get(name)))) followed.set(name, undefined);
      else settled.add(name);
      return true;
    }
    const f = scope.around(name);
    if (untold(name, f)) {
      followed.set(name, undefined);
      return true;
    }
    // The x of a type, read in a step of it, may be the x of the part of that type that is not told.
    if (f !== undefined && !name.includes('.') && !scope.single(f) && [...store].some(([n, v]) => v === undefined && n.includes('.') && scope.around(n)?.id === f.id)) {
      followed.set(name, undefined);
      return true;
    }
    // `h.x` beside the `x` of h the run holds is that `x`.
    const same = f !== undefined && name.includes('.') && scope.single(f) ? [...store.keys()].find((n) => scope.around(n)?.id === f.id) : undefined;
    if (same !== undefined) followed.set(name, store.get(same));
    else if (f !== undefined && (scope.stale?.(name) === true || moved(name, f))) followed.set(name, again(name, f));
    else if (f !== undefined && scope(name) === undefined && scope.feature(name) === undefined) followed.set(name, scope.outer(name));
    // `in i : Integer = la.x;` under `alias la for a;` is that x, which the checks do not follow.
    else if (f !== undefined && scope(name) === undefined && unread(scope.reading(name)) && /^[\w.']+$/.test(scope.written(f)?.text.trim() ?? '')) followed.set(name, again(name, f));
    else settled.add(name);
    return followed.has(name);
  };
  const reader: Reader = { holds, held: (name) => (followed.has(name) ? followed.get(name) : store.get(name)), begun: (name, f) => follow(name, scope.starting(f)) };
  return reader;
}

/** The exact value the checks give the number the name has in `scope`, in the unit that number is in. */
function statedIn(scope: RunScope, name: string): Rational | undefined {
  const v = scope(name);
  if (typeof v !== 'number') return undefined;
  const r = scope.reading(name);
  const q = r !== undefined && 'q' in r ? r.q.exact : undefined;
  if (q !== undefined) return withinTolerance(rationalValue(q), v) ? q : undefined;
  const f = scope.feature(name);
  return f?.attrs.value === v ? statedRational(v, f.attrs.valueText) : undefined;
}

/**
 * Why the bare number of `text`, or of `into := text`, says no one thing: the rule of every check for one beside a quantity that is not in
 * SI ({@link mixedUnitsFault}), an assignment read as the relation it makes true. `undefined` where there is nothing of it, and for a
 * text that writes a `[unit]`, which is read in amounts and never in bare numbers.
 */
export function bareNumberFault(text: string, scope: RunScope, into?: string, as: (name: string) => string = (n) => n): string | undefined {
  if (unitRefsIn(text).length > 0) return undefined;
  const INTO = ' into';
  const node = parseExpr(text);
  return mixedUnitsFault(into === undefined ? node : { kind: 'binary', op: '==', left: { kind: 'ref', path: [INTO] }, right: node }, (written) => {
    const name = into !== undefined && written === INTO ? into : as(written);
    const f = scope.feature(name) ?? scope.inside(name) ?? scope.around(name);
    if (f === undefined) return undefined;
    // What the feature is written in, and where that is SI or nothing, what the number it is read from here is.
    const own = scope.storedOf(f);
    const s = own === undefined || isCoherent(own) ? (scope.unitRead(name) ?? own) : own;
    return s === undefined ? undefined : { ...s, name };
  });
}

/**
 * The value of `text` over the values a run holds, then the scope's; `undefined` where it has none. A number is in the
 * unit of `into`, the name it is assigned to, and one with a dimension and no such name has no value here. `as` gives
 * the name of this scope for one of the text, where it is written elsewhere.
 */
export function valueInRun(text: string, store: ReadonlyMap<string, unknown>, scope: RunScope, into?: string, reader: Reader = readerOf(store, scope), as: (name: string) => string = (n) => n): unknown {
  const names = quantityRefsIn(text, true)?.map(as);
  const { holds, held } = reader;
  const plainly = (): unknown => {
    const value = (name: string): unknown => (holds(name) ? held(name) : scope(name));
    const r = evaluateHeld(parseExpr(text), (name) => plainOf(value(as(name))), (name) => (holds(as(name)) ? exactOf(held(as(name))) : statedIn(scope, as(name))), {
      errs: (name) => errOf(value(as(name))),
    });
    return !('value' in r) ? undefined : typeof r.value === 'number' ? kept(r.value, r.exact, r.error) : r.value;
  };
  const target = into === undefined ? undefined : scope.facets(into);
  const units = unitRefsIn(text).length > 0;
  // First of all: a name that declares no unit and no kind of its own (`:>> stop = u;`) is no plainer beside a bare number than what it is read from.
  if (bareNumberFault(text, scope, into, as) !== undefined) return undefined;
  const withUnits = (names ?? []).filter((n) => dimensioned(scope.facets(n), holds(n) ? undefined : scope.reading(n)));
  if (!units && withUnits.length === 0 && !dimensioned(target, undefined)) return plainly();
  if (!units && withUnits.length === 0) return plainly();
  const r = readText(text, (name) => (holds(as(name)) ? heldReading(held(as(name)), scope.facets(as(name))) : scope.reading(as(name))));
  if (r !== undefined && 'b' in r) return r.b;
  if (r !== undefined && 'q' in r) {
    const wanted = (target?.unit ? dimensionOf(target.unit) : undefined) ?? target?.kindDimension ?? DIMENSIONLESS;
    const q = dimEqual(r.q.dimension, wanted) ? quantityIn(r.q, target?.unit) : undefined;
    return q && kept(q.magnitude, q.exact, r.q.error === undefined ? undefined : r.q.error / (target?.unit === undefined ? 1 : Math.abs(resolveUnit(target.unit)!.factorToSI)));
  }
  // A bare number beside quantities in SI is in that unit, as a check reads `mtow <= 25.0`.
  const one = new Set([...withUnits, ...(into !== undefined && dimensioned(target, undefined) ? [into] : [])].map((n) => scope.facets(n)?.unit ?? ''));
  return !units && one.size === 1 && !/[*/^]/.test(text) ? plainly() : undefined;
}
