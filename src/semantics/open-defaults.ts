/**
 * A default that something may replace is no number to rest on.
 *
 * `attribute k : Real default = 2.0;` is 2.0 where nobody gives k another number, and a binding does. Where this tool names such a one and does
 * not read it, k is 2.0 or the other number: by `part h [0..1] { bind b.k = a.o; }` it is the o of a where there is an h, by one of
 * several variants where that one is chosen, and by `ref part r : B = b { attribute :>> k = 5.0; }` it is 5.0 always. So the default is
 * open, for every word that could rest on it and in every command, as what an unsettled flow is to ({@link ./value-flows}): there is no proof by it and
 * no refutation, no value and no contradiction. A number stated with `=` stays, and a default does where the other has the same number, or
 * none that anybody says anything of. An assertion replaces no default, but for an equality in what need not be there: with that, it is another
 * design.
 */
import { isUsage, unquoteName, type ElementId, type ElementRecord, type Model } from '@core/index';
import { noted } from './calculation-calls';
import { firstNamed, isPackage, namesOf, statedBy } from './connected-ends';
import { isBindingEdge } from './connectors';
import { boundSourceIn, sharedDefinitions, standsForOf } from './defining-equation';
import { partsOf, tokensOf, WORDS } from './expression-tokens';
import { joinedBy } from './family-assertions';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { saidOnlyThere, saidOnlyUpTo, standsInWhatNeedNotBe } from './need-not-be';
import { named } from './one-thing';
import { readingFrom, unreadHere } from './path-values';
import { isWhole, ownAt, pairsOf } from './said-beside';
import { leftOpen, moreSpecial, numberOf } from './value-flows';

interface Place { from: ElementId; path: readonly string[] }
/** What one statement makes the same number, with why it is not read. `alone`: each may be another whatever the others are; `isOpen`: it need not be there;
 * `read`: the one it is read at, which has the number of the others by it. */
interface Said { by: ElementId; places: readonly Place[]; why: string; alone?: boolean; isOpen?: boolean; read?: Place | undefined }

const isUser = (e: ElementRecord): boolean => e.attrs.isLibrary !== true;
const isGiven = (e: ElementRecord): boolean => e.attrs.value !== undefined && e.attrs.value !== null;
const isAsserted = (e: ElementRecord): boolean => e.eClass === 'ConstraintUsage' && e.attrs.requirementRole === 'assert' && typeof e.attrs.expression === 'string';
const isEquality = (e: ElementRecord): boolean => isAsserted(e) && tokensOf(e.attrs.expression as string).some((t) => t.text === '==');
const namesOfText = (e: ElementRecord): string[] => tokensOf(e.attrs.expression as string).flatMap((t) => (t.is === 'name' && !WORDS.has(t.text) ? [t.text] : []));
const nameAt = (model: Model, f: ElementRecord): string => effectiveNameOf(model, f) ?? '';
const placeOf = (model: Model, way: readonly ElementRecord[], more: readonly string[] = []): Place => ({ from: way[0]!.id, path: [...way.slice(1).map((s) => nameAt(model, s)), ...more] });
const spelledAs = (model: Model, { from, path }: Place): string => [nameAt(model, model.require(from)), ...path].join('.');
/** The features on the way to `p`, from the one that a type or a package has, as far as there are any. */
function wayTo(model: Model, { from, path }: Place): ElementRecord[] {
  const way = [model.require(from)];
  for (let up = way[0]!.ownerId; up !== null && isUsage(model.require(up).eClass); up = model.require(up).ownerId) way.unshift(model.require(up));
  for (const name of path) { const next = firstNamed(model, way.at(-1)!.id, name); if (next === undefined) break; way.push(next); }
  return way;
}

/** By a part that is another one by a name it is given, or by a binding of the two that is read, the way to that one. */
function otherNamesOf(model: Model): (q: ElementRecord) => ElementRecord[] | undefined {
  const standsFor = standsForOf(model);
  const by = new Map([...standsFor].filter(([id]) => statedBy(model, model.require(id)) === undefined).flatMap(([id, { path, from }]) => { const thing = named(model, { ...model.require(id), ownerId: from }, path)?.at(-1); return thing === undefined ? [] : [[thing.id, model.require(id)] as const]; }));
  return (q) => {
    if (!isWhole(q)) return undefined;
    const [says, as, other] = [statedBy(model, q), standsFor.get(q.id), by.get(q.id)];
    const text = typeof says?.attrs.value === 'string' ? says.attrs.value.trim() : undefined;
    if (says !== undefined) return text === undefined || namesOf(text) === undefined ? undefined : named(model, { ...says, ownerId: q.ownerId }, text) ?? named(model, says, text);
    return as !== undefined ? named(model, { ...q, ownerId: as.from }, as.path) : other && [other];
  };
}

/** `p` by the part itself, where a step of it is another name of one. */
function byThing(model: Model, thingOf: (q: ElementRecord) => ElementRecord[] | undefined, p: Place): Place {
  let at = p;
  for (const seen = new Set<ElementId>(); ;) {
    const way = wayTo(model, at);
    const k = way.findIndex((f) => !seen.has(f.id) && thingOf(f) !== undefined);
    if (k < 0) return at;
    seen.add(way[k]!.id);
    at = placeOf(model, thingOf(way[k]!)!, way.slice(k + 1).map((f) => nameAt(model, f)));
  }
}

/** What each note says ({@link ./said-beside}, {@link ./need-not-be}). */
function byNotes(model: Model, thingOf: (q: ElementRecord) => ElementRecord[] | undefined): Said[] {
  return model.ofKind('Comment').flatMap((note): Said[] => {
    const { onlyNamed, saidBy, saidOf, about, one, other, why } = note.attrs;
    if (onlyNamed !== true || typeof saidBy !== 'string') return [];
    if (Array.isArray(one) && Array.isArray(other)) return [{ by: saidBy, places: [one, other].map(([from, ...path]) => ({ from: from!, path })), why: String(why), isOpen: standsInWhatNeedNotBe(model, note) }];
    const said = model.get(saidBy);
    if (!Array.isArray(about) || said === undefined || (said.eClass === 'ConstraintUsage' && !(isEquality(said) && typeof saidOf === 'string' && standsInWhatNeedNotBe(model, model.require(saidOf))))) return [];
    // What a number is worked out from has none by that.
    const its = said.eClass === 'AttributeUsage' ? effectiveNameOf(model, said) : undefined;
    const ways = about.flatMap((text) => { const way = named(model, note, text); return way === undefined || (its !== undefined && effectiveNameOf(model, way.at(-1)!) !== its) ? [] : [way]; });
    return [{ by: saidBy, places: ways.map((way) => byThing(model, thingOf, placeOf(model, way))), why: String(why), alone: true }];
  });
}

/** Each equality that is asserted in what need not be there, of what is around it: by itself, or by the type of it, as an interface does of its ends. */
function byEqualities(model: Model, thingOf: (q: ElementRecord) => ElementRecord[] | undefined): Said[] {
  const equalities = model.ofKind('ConstraintUsage').filter((el) => isUser(el) && isEquality(el));
  if (equalities.length === 0) return [];
  return [
    ...equalities.flatMap((el): Said[] => {
      const why = saidOnlyThere(model, el);
      const ways = why === undefined ? [] : namesOfText(el).map((text) => named(model, el, text)).filter((way) => way !== undefined);
      return why === undefined ? [] : [{ by: el.id, places: ways.map((way) => byThing(model, thingOf, placeOf(model, way))), why, alone: true }];
    }),
    ...model.all().filter((u) => isUser(u) && isUsage(u.eClass) && standsInWhatNeedNotBe(model, u)).flatMap((u): Said[] => {
      const its = effectiveFeatures(model, u.id).filter((f) => isUser(f) && isEquality(f));
      const joined = its.length === 0 ? [] : joinedBy(model, u);
      return 'why' in joined ? [] : its.flatMap((c) => joined.flatMap(({ end, from, names }): Said[] => {
        const why = saidOnlyUpTo(model, u, from.id);
        const first = firstNamed(model, from.id, names[0]!);
        if (why === undefined || first === undefined) return [];
        const ofEnd = namesOfText(c).map((text) => namesOf(text)).filter((path) => path !== undefined && end.some((e) => effectiveNameOf(model, e) === path[0]));
        return [{ by: c.id, places: ofEnd.map((path) => byThing(model, thingOf, { from: first.id, path: [...names.slice(1), ...path!.slice(1)] })), why, alone: true }];
      }));
    }),
  ];
}

/** Each binding that names a number by another name of the part that has it: `bind y.k = x.o;` in the type of a part whose y is b. */
function byOtherNames(model: Model, thingOf: (q: ElementRecord) => ElementRecord[] | undefined): Said[] {
  const within = new Map<ElementId, ElementRecord[]>();
  for (const b of model.all()) if (isUser(b) && isBindingEdge(b) && b.source?.length === 1 && b.target?.length === 1) for (const a of model.ancestors(b.id)) within.set(a.id, [...(within.get(a.id) ?? []), b]);
  if (within.size === 0) return [];
  const holders = new Set(model.all().filter((q) => isUser(q) && q.ownerId !== null && isWhole(q) && thingOf(q) !== undefined).map((q) => q.ownerId!));
  return [...holders].flatMap((id): Said[] => [model.require(id), ...generalizationsOf(model, id).filter(isUser)].flatMap((kind) => (within.get(kind.id) ?? []).flatMap((b): Said[] => {
    // Each end where the holder has it.
    const [x, y] = [b.source![0]!, b.target![0]!].map((end): Place | undefined => {
      const names: string[] = [];
      let up = model.get(end);
      for (; up !== undefined && up.id !== kind.id; up = up.ownerId === null ? undefined : model.get(up.ownerId)) names.unshift(nameAt(model, up));
      const first = up === undefined || isPackage(kind) ? undefined : firstNamed(model, id, names[0]!);
      return first !== undefined ? { from: first.id, path: names.slice(1) } : model.has(end) ? { from: end, path: [] } : undefined;
    });
    if (x === undefined || y === undefined) return [];
    const [one, other] = [byThing(model, thingOf, x), byThing(model, thingOf, y)];
    const [a, c, p, q] = [one, other, x, y].map((at) => wayTo(model, at).at(-1)!) as [ElementRecord, ElementRecord, ElementRecord, ElementRecord];
    // One that names both by the names they are read at is read; so is the one by which the two are one.
    if ((a.id === p.id && c.id === q.id) || (a.id === q.id && c.id === p.id)) return [];
    const read = a.id === p.id ? 0 : c.id === q.id ? 1 : -1;
    const pairs = isWhole(a) && isWhole(c) ? pairsOf(model, { from: one.from, path: [...one.path], is: a }, { from: other.from, path: [...other.path], is: c }).map((two) => two.map(([from, ...path]) => ({ from: from!, path }))) : [[one, other]];
    return pairs.map((places) => ({ by: b.id, places, read: places[read], why: `a binding by another name says that \`${spelledAs(model, places[0]!)}\` and \`${spelledAs(model, places[1]!)}\` are one` }));
  })));
}

/** `model` with no default that a statement it has not read may replace, by the notes of `told`, a reading of the same; `model` itself where there is none. */
export function defaultsLeftOpen(model: Model, told: Model = model): Model {
  const defaults = model.all().filter((e) => isUser(e) && e.attrs.defaultValue === true && isGiven(e));
  if (defaults.length === 0) return model;
  const lineOf = (m: Model, f: ElementRecord): ElementId[] => [f.id, ...redefinedClosure(m, f).map((g) => g.id)];
  const haveOne = new Set(defaults.flatMap((d) => lineOf(model, d)));
  const all = [...byNotes(told, otherNamesOf(told)), ...byEqualities(told, otherNamesOf(told)), ...byOtherNames(model, otherNamesOf(model))];
  const endOf = (m: Model, { from, path }: Place): ElementRecord | undefined => path.reduce<ElementRecord | undefined>((f, name) => (f === undefined ? undefined : firstNamed(m, f.id, name)), m.get(from));
  const mayHave = all.filter((s) => s.places.some((p) => { const f = endOf(model, p); return f !== undefined && lineOf(model, f).some((id) => haveOne.has(id)); }));
  if (mayHave.length === 0) return model;
  // By a name, what says something of a feature with it: what gives it a number, what does where the statement is there at all, and all that limits it. No question does.
  const [gives, equals, limits] = [new Map<string, Set<ElementId>>(), new Map<string, Set<ElementId>>(), new Map<string, Set<ElementId>>()];
  const says = (how: readonly Map<string, Set<ElementId>>[], name: string | undefined, id: ElementId): void => { if (name !== undefined) for (const by of how) by.set(name, (by.get(name) ?? new Set()).add(id)); };
  for (const e of model.all()) {
    if (!isUser(e) || (e.eClass === 'ConstraintUsage' && !isAsserted(e)) || /^(?:FeatureTyping|Redefinition|Comment)$/.test(e.eClass)) continue;
    for (const a of ['expression', 'value', 'sourceChain', 'targetChain']) if (typeof e.attrs[a] === 'string') for (const t of tokensOf(e.attrs[a])) if (t.is === 'name') for (const n of partsOf(t.text)) says(isEquality(e) ? [equals, limits] : [limits], unquoteName(n) ?? n, e.id);
    for (const id of [e.source?.[0], e.target?.[0]]) if (id !== undefined && model.has(id)) says([gives, equals, limits], effectiveNameOf(model, model.require(id)), e.id);
  }
  for (const s of all) for (const { from, path } of s.places) says([gives, equals, limits], path.at(-1) ?? effectiveNameOf(told, told.require(from)), s.by);
  /** Does a binding that is read give what stands at `place` a number that is stated? The default has given way to that. */
  const isGivenOne = (place: string): boolean => {
    const source = boundSourceIn(model, place);
    if (source === undefined || 'abstain' in source) return false;
    const f = sharedDefinitions(model).denote(source.root).get(source.via.source)?.feature;
    const by = f && statedBy(model, f);
    return by !== undefined && by.attrs.defaultValue !== true;
  };
  const unread = new Map<ElementId, string[]>();
  const reading = readingFrom(model, (m) => {
    const below = moreSpecial(m);
    const kinds = new Map<ElementId, ElementRecord[]>();
    for (const x of m.all()) if (isUser(x) && isUsage(x.eClass) && x.ownerId !== null && !isUsage(m.require(x.ownerId).eClass) && !isPackage(m.require(x.ownerId))) for (const id of lineOf(m, x)) if (id !== x.id) kinds.set(id, [...(kinds.get(id) ?? []), x]);
    const at = new Map<Place, ElementRecord>();
    for (const s of mayHave) for (const p of s.places) { const id = m.has(p.from) ? ownAt(m, p.from, p.path) : undefined; if (id !== undefined) at.set(p, m.require(id)); }
    /** Does something else than `s` and what `its` states say something of `f`, as far as `by` lists what does? */
    const isSaid = (by: ReadonlyMap<string, ReadonlySet<ElementId>>, f: ElementRecord, its: readonly ElementRecord[], s: Said): boolean => [...(by.get(nameAt(m, f)) ?? [])].some((id) => id !== s.by && !its.some((x) => x.id === id));
    /** Is a default among `its` replaced by something else than `s`? */
    const isReplaced = (f: ElementRecord, its: readonly ElementRecord[], s: Said): boolean => its.some((x) => x.attrs.defaultValue === true) && isSaid(s.isOpen === true ? equals : gives, f, its, s);
    const givenAt = (f: ElementRecord): ElementRecord[] => [statedBy(m, f), ...below(f.id).filter(isGiven)].filter((x) => x !== undefined);
    /** What `f` is in each kind of what has it: a special may give the part that type, `part :>> a : A5;`. */
    const inKinds = (f: ElementRecord): ElementRecord[] => [...new Set(lineOf(m, f).flatMap((id) => kinds.get(id) ?? []))].filter((x) => x.id !== f.id && !lineOf(m, f).includes(x.id));
    /** Does something say of `f`, by another name it has in something more special, what `by` lists? */
    const isSaidOtherwise = (by: ReadonlyMap<string, ReadonlySet<ElementId>>, f: ElementRecord, s: Said): boolean =>
      [...below(f.id), ...inKinds(f)].some((x) => nameAt(m, x) !== nameAt(m, f) && isSaid(by, x, [x], s));
    /** Is what stands at `p` the number `own` wherever it has one, and does nobody say another of it but `s`? */
    const isAs = (p: Place, own: string | undefined, s: Said): boolean => {
      const f = at.get(p);
      if (f === undefined) return false;
      const its = givenAt(f);
      if (inKinds(f).some((x) => isGiven(x) && numberOf(x) !== own) || isSaidOtherwise(its.length === 0 ? limits : equals, f, s)) return false;
      return its.every((x) => numberOf(x) === own) && !(its.length === 0 ? isSaid(limits, f, its, s) : isReplaced(f, its, s));
    };
    /** Where every other place has the number `own` but for some kinds or parts of what has them all: what stands at `p` in those. */
    const inThose = (p: Place, own: string | undefined, s: Said): ElementRecord[] | undefined => {
      const kind = m.require(p.from).ownerId;
      if (kind === null || isPackage(m.require(kind))) return undefined;
      const holders = new Set<ElementId>();
      for (const o of s.places) {
        if (o === p) continue;
        const f = at.get(o);
        const its = f === undefined ? [] : givenAt(f);
        if (f === undefined || numberOf(statedBy(m, f)) !== own || own === undefined || m.require(o.from).ownerId !== kind || isReplaced(f, its, s) || isSaidOtherwise(equals, f, s) || inKinds(f).some((x) => isGiven(x) && numberOf(x) !== own)) return undefined;
        for (const x of its) {
          if (numberOf(x) === own) continue;
          let holder: ElementRecord | undefined = x;
          for (let up = 0; up <= o.path.length; up++) holder = holder?.ownerId == null ? undefined : m.get(holder.ownerId);
          if (holder === undefined || !generalizationsOf(m, holder.id).some((g) => g.id === kind)) return undefined;
          holders.add(holder.id);
        }
      }
      const its = [...holders].map((h) => ownAt(m, h, [nameAt(m, m.require(p.from)), ...p.path]));
      return its.length === 0 || its.includes(undefined) ? undefined : its.map((id) => m.require(id!));
    };
    const found = mayHave.flatMap((s) => s.places.flatMap((p) => {
      const f = at.get(p);
      if (f === undefined || p === s.read) return [];
      return [f, ...below(f.id).filter(isGiven)].flatMap((n) => {
        const own = statedBy(m, n);
        // One that is set aside already says why, and is known by its text (`unreadHere`).
        if (own === undefined || own.attrs.defaultValue !== true || unreadHere(own) !== undefined || isGivenOne(model.has(n.id) ? effectiveQualifiedName(model, n.id) : [effectiveQualifiedName(model, p.from), ...p.path].join('::'))) return [];
        const stays = s.alone !== true && s.places.every((o) => o === p || isAs(o, numberOf(own), s));
        return stays ? [] : ((n.id === f.id && s.alone !== true ? inThose(p, numberOf(own), s) : undefined) ?? [n]).map((x) => ({ n: x, own: own.attrs.value, why: s.why }));
      });
    }));
    // What each has is read before any of them is marked: one may have it from another.
    for (const { n, own, why } of found) {
      // It is a default still: a number that a special states replaces it.
      if (!unread.has(n.id)) m.setAttrs(n.id, { ...leftOpen(own), defaultValue: true });
      unread.set(n.id, [...new Set([...(unread.get(n.id) ?? []), `${why}: whether this keeps its default ${String(own)} is not told`])]);
    }
  });
  return unread.size === 0 ? model : noted(reading, new Map(), unread, []);
}
