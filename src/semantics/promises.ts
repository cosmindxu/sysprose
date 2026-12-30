/**
 * WHICH PROMISES HOLD OF THE PARTS OF X. One question, asked by `refine`, `fault-tree` and `compose` per system, and never written
 * into the model: a promise copied to an heir could be read from elsewhere, and was.
 *
 * A promise (`satisfy R by …;`) is of the part at a path p of a holder H, a type or a usage of a package. It holds of the part at p
 * of X exactly when X is H, or is typed by, specialises, subsets or redefines H, by any number of steps. Never the other way: what
 * is promised of a usage says nothing of its type, of an heir of that, or of another usage. A step of the path is the same feature,
 * or a redefinition of it (`part c2 :>> c;`).
 *
 * H is the owner of the feature the name denotes: `S::c` of an S that states no c is S0's. A feature chain (`a.p.c`) is of its
 * usage. What is written inside a type or a usage (`part s : S0 { satisfy R by c; }`) is of that one. A part the loader made for a
 * name (`implicit`) holds nothing.
 *
 * `a::c` through a usage has two readings, a's c as `a.c` is and, by the letter, the c of every S0. It holds of what both say, a;
 * what the letter alone reaches is {@link Holding.loose}: where such a promise would change an answer, there is none.
 *
 * `S::c` of an S that has redefined c away (`part c2 :>> c;`) names no part, and least of all every S0's: it cannot be placed.
 *
 * A part has one place, whatever name it is spoken of by: `r` of `ref part r = c1;` is c1 ({@link otherNameOf}).
 *
 * What is promised of several (`part cs : C[2];`) is promised of each of them, and so of a part that is one of them (`part c1 :> cs;`,
 * KerML 7.3.4.4: the values of a subset are values of what it subsets; a variant is one so, SysML 7.6.7). What is promised of that one
 * alone says nothing of the others.
 *
 * What cannot be placed at all is {@link Holding.open} for each system it may be of: nothing is claimed there.
 */
import type { ElementId, ElementRecord } from '@core/index';
import { isDefinition, isUsage, type Model } from '@core/index';
import { refSegments } from '@core/names';
import { resolveFullName } from './bind';
import { conforms } from './conformance';
import { firstNameAmbiguous } from './defining-equation';
import { bodyOf, effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, goneAround, isRedefinedAway, redefinedBy, redefinedClosure, subjectTypeOf, variantGeneral } from './inheritance';
import { otherNameOf } from './other-name';
import { featureNamed, STEP_KINDS } from './path-values';

/** A part, as the type or usage of a package that holds it and the path to it: empty where it is that one itself. */
interface Placed {
  holder: ElementRecord;
  path: readonly ElementRecord[];
}

/** One `satisfy`, placed. */
export interface WrittenPromise extends Placed {
  satisfy: ElementRecord;
  /** What the relationship records as satisfying it. */
  source: ElementRecord;
  /** What `a::c` names by its letter, where that is another part. */
  letter?: Placed;
}

/** A part of a system, and the names that lead to it from there. */
export interface Placement {
  part: ElementRecord;
  place: readonly string[];
}

/** A promise that holds of a part of a system. */
export interface HeldPromise extends Placement {
  promise: WrittenPromise;
  /** The places of those it is one of, of each of whom the same is promised. */
  oneOf: readonly (readonly string[])[];
  /** Whether that alone says it of this one. */
  byThat: boolean;
  /** The others that promise the same of the same part. */
  also: readonly ElementRecord[];
}

export interface Holding {
  held: readonly HeldPromise[];
  /** Those that hold here by the letter of `a::c` alone. */
  loose: readonly HeldPromise[];
  open: readonly ElementRecord[];
  /** And those that can only be of the system itself: a promise beside its own, of none of its parts. */
  openOfItself: readonly ElementRecord[];
}

export interface Promises {
  written: readonly WrittenPromise[];
  /** What holds of `root` and of the parts below it. */
  of(root: ElementRecord): Holding;
  /** The parts of `root` with a name of their own that are each one of those at `place`. */
  onesOf(root: ElementRecord, place: readonly string[]): readonly Placement[];
  /** The places of which the part at `place`, or one it is in, is one: how far `place` leads to that one, and those. */
  severalOf(root: ElementRecord, place: readonly string[]): readonly { upTo: number; of: readonly string[] }[];
}

/** A definition that is no package, which {@link isDefinition} counts as one. */
export const isType = (el: ElementRecord): boolean => isDefinition(el.eClass) && !el.eClass.endsWith('Package');
const isPackaged = (model: Model, el: ElementRecord): boolean => el.ownerId === null || model.get(el.ownerId)?.eClass.endsWith('Package') === true;

/** Is `x` the type or usage `h`, or typed by it, or does it specialise, subset or redefine it? */
export const isOfKind = (model: Model, x: ElementRecord, h: ElementId): boolean => x.id === h || generalizationsOf(model, x.id).some((g) => g.id === h);

/** The type nearest around `el`, or the outermost usage where it is in none, and the path from it to `el`. */
function ownPath(model: Model, el: ElementRecord): Placed | undefined {
  const path: ElementRecord[] = [];
  for (let at: ElementRecord | undefined = el; at !== undefined; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    if (isType(at) || (isUsage(at.eClass) && isPackaged(model, at))) return { holder: at, path };
    if (!isUsage(at.eClass)) return undefined;
    path.unshift(at);
  }
  return undefined;
}

/** {@link ownPath}, as named from `ownerId`: a feature of a type, named within what is of that type, is that one's. */
function pathWithin(model: Model, ownerId: ElementId | null, el: ElementRecord): Placed | undefined {
  const own = ownPath(model, el);
  if (own === undefined || own.path.length === 0) return own;
  for (let at = ownerId === null ? undefined : model.get(ownerId); at !== undefined; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    if ((!isType(at) && !isUsage(at.eClass)) || !isOfKind(model, at, own.holder.id)) continue;
    const around = ownPath(model, at);
    return around === undefined ? undefined : { holder: around.holder, path: [...around.path, ...own.path] };
  }
  return own;
}

/** The names of a written path and what stands before each: `P::s.'my c'` is P, `::` s, `.` 'my c'. */
const stepsOf = (written: string): { sep: string; name: string }[] => {
  const parts = written.trim().match(/'(?:[^'\\]|\\.)*'|::|\.|[^\s.:']+/g) ?? [];
  return parts.flatMap((name, i) => (name === '::' || name === '.' ? [] : [{ sep: i === 0 ? '' : parts[i - 1]!, name }]));
};

/** Has a general of `type` a feature called `name` that `type` has redefined away? */
const hasGone = (model: Model, type: ElementRecord, name: string): boolean =>
  generalizationsOf(model, type.id).some((g) => model.children(g.id).some((f) => effectiveNameOf(model, f) === name && isRedefinedAway(model, type, f)));

/**
 * The type a `satisfy` names a part of that it does not have, having redefined it away, and the name: S and c for `satisfy R by S::c;`
 * where S has `part c2 :>> c;`, and for `by c` in the body of S. Such a promise is of nothing.
 */
export function goneFrom(model: Model, s: ElementRecord): { type: ElementRecord; name: string } | undefined {
  // Such a name finds nothing, so it stays as it is written.
  const written = s.attrs.sourceSpelled ?? s.attrs.sourceRef;
  if (typeof written !== 'string') return undefined;
  let so = '';
  let at: ElementRecord | undefined;
  for (const { sep, name } of stepsOf(written)) {
    so += `${sep}${name}`;
    const next = resolveFullName(model, so, s.ownerId);
    if (next === undefined) {
      const types = at !== undefined ? [at] : s.ownerId === null ? [] : [s.ownerId, ...model.ancestors(s.ownerId).map((a) => a.id)].map((id) => model.require(id));
      const type = types.find((t) => hasGone(model, t, refSegments(name)[0] ?? name));
      return type && { type, name };
    }
    const type = at === undefined ? goneAround(model, s.ownerId, next) : isRedefinedAway(model, at, next) ? at : undefined;
    if (type !== undefined) return { type, name };
    if (isUsage(next.eClass)) return undefined;
    at = next;
  }
  return undefined;
}

function placeOf(model: Model, s: ElementRecord): (Placed & { letter?: Placed }) | undefined {
  let source = model.get(s.source?.[0] ?? '');
  if (source === undefined || (s.source ?? []).length !== 1) return undefined;
  while (source.attrs.implicit === true) {
    const of: ElementRecord | undefined = redefinedBy(model, source)[0];
    if (of === undefined) break;
    source = of;
  }
  const written = s.attrs.sourceSpelled ?? s.attrs.sourceChain;
  if (typeof written !== 'string') return pathWithin(model, s.ownerId, source);
  if (goneFrom(model, s) !== undefined) return undefined;
  const steps = stepsOf(written);
  if (steps[0] === undefined || (s.ownerId !== null && firstNameAmbiguous(model, s.ownerId, refSegments(steps[0].name).join('::')))) return undefined;
  // The first usage on the way: what comes after it is of it.
  let head: ElementRecord | undefined;
  let n = 0;
  for (let so = ''; n < steps.length && (head === undefined || !isUsage(head.eClass)); n += 1) {
    so += `${steps[n]!.sep}${steps[n]!.name}`;
    head = resolveFullName(model, so, s.ownerId);
  }
  const at = head === undefined ? undefined : pathWithin(model, s.ownerId, head);
  if (head === undefined || at === undefined) return undefined;
  const path = [...at.path];
  let scope = head.id;
  for (const { name } of steps.slice(n)) {
    const step = featureNamed(model, scope, refSegments(name)[0] ?? name);
    if (step === undefined) return undefined;
    path.push(step);
    scope = step.id;
  }
  const letter = steps.slice(n).some((x) => x.sep === '::') ? ownPath(model, source) : undefined;
  return { holder: at.holder, path, ...(letter === undefined ? {} : { letter }) };
}

/** The feature `scope` has for `step`, a feature of it or of a general of it: the nearest one that is it or redefines it. */
export function stepIn(model: Model, scope: ElementRecord, step: ElementRecord): ElementRecord | undefined {
  // A step the loader made for a name is the feature it redefines.
  const same = new Set([step.id, ...(step.attrs.implicit === true ? redefinedBy(model, step).map((g) => g.id) : [])]);
  const line = [scope, ...generalizationsOf(model, scope.id)].flatMap((g) => model.children(g.id)).filter((f) => same.has(f.id) || redefinedClosure(model, f).some((g) => same.has(g.id)));
  return line.find((f) => !line.some((o) => o.id !== f.id && redefinedClosure(model, o).some((g) => g.id === f.id)));
}

/**
 * The parts that lead from `scope` along `path`, each the one its scope has, and the part itself where the path goes by another name of
 * it ({@link otherNameOf}); `undefined` where it has no such part, or which it is is not told.
 */
export function partsAlong(model: Model, scope: ElementRecord, path: readonly ElementRecord[], around: ReadonlySet<ElementId> = new Set()): ElementRecord[] | undefined {
  const out: ElementRecord[] = [];
  let at = scope;
  for (const step of path) {
    const next = stepIn(model, at, step);
    if (next === undefined || effectiveNameOf(model, next) === undefined) return undefined;
    const other = otherNameOf(model, at, next);
    const way = other === undefined ? [next] : other === 'unread' || around.has(next.id) ? undefined : partsAlong(model, at, other, new Set([...around, next.id]));
    if (way === undefined) return undefined;
    out.push(...way);
    at = way.at(-1)!;
  }
  return out;
}

/** The variants `el` may be, where it is a variation and none of them itself. */
export function variantsOf(model: Model, el: ElementRecord): ElementRecord[] {
  const kinds = [el, ...generalizationsOf(model, el.id)].filter((g) => g.attrs.isLibrary !== true);
  const chosen = new Set(kinds.flatMap((g) => variantGeneral(model, g.id).map((v) => v.id)));
  return kinds.filter((g) => !chosen.has(g.id)).flatMap((g) => model.children(g.id).filter((v) => STEP_KINDS.has(v.eClass) && variantGeneral(model, v.id).length > 0));
}

/** What the part `one` of `scope` is one of, as the ways to it from there: what it subsets, itself or by one of those, or by the part it redefines. */
function subsettedBy(model: Model, scope: ElementRecord, one: ElementRecord): ElementRecord[][] {
  const out: ElementRecord[][] = [];
  const line = new Set([one]);
  for (const f of line) {
    for (const r of model.relationshipsFrom(f.id)) {
      if (r.eClass !== 'Redefinition' && r.eClass !== 'Subsetting' && r.eClass !== 'ReferenceSubsetting') continue;
      for (const to of (r.target ?? []).flatMap((id) => model.get(id) ?? [])) {
        if (to.attrs.isLibrary === true || !STEP_KINDS.has(to.eClass)) continue;
        const chain = r.eClass === 'Redefinition' ? undefined : r.attrs.chain;
        if (typeof chain !== 'string') line.add(to);
        if (r.eClass === 'Redefinition') continue;
        // `part c1 :> m.cs;` is one of the cs of m.
        const way = typeof chain === 'string' ? chainFrom(model, scope, chain) : stepIn(model, scope, to);
        const steps = Array.isArray(way) ? way : way === undefined ? undefined : [way];
        if (steps !== undefined && steps.at(-1)!.id !== one.id) out.push(steps);
      }
    }
  }
  return out;
}

/** The parts a chain (`m.cs`) leads through from `scope`. */
function chainFrom(model: Model, scope: ElementRecord, chain: string): ElementRecord[] | undefined {
  const out: ElementRecord[] = [];
  for (const { name } of stepsOf(chain)) {
    const next = featureNamed(model, (out.at(-1) ?? scope).id, refSegments(name)[0] ?? name);
    if (next === undefined) return undefined;
    out.push(next);
  }
  return out;
}

/** The names that lead from `scope` along `path`; `undefined` where {@link partsAlong} is. */
const namesAlong = (model: Model, scope: ElementRecord, path: readonly ElementRecord[]): string[] | undefined => partsAlong(model, scope, path)?.map((f) => effectiveNameOf(model, f)!);

const cache = new WeakMap<Model, { rev: number; promises: Promises }>();

export function promisesIn(model: Model): Promises {
  const hit = cache.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.promises;
  const promises = read(model);
  cache.set(model, { rev: model.rev, promises });
  return promises;
}

function read(model: Model): Promises {
  const written: WrittenPromise[] = [];
  const unplaced: ElementRecord[] = [];
  for (const satisfy of model.ofKind('Satisfy')) {
    if (satisfy.attrs.isLibrary === true || (satisfy.target ?? []).length === 0) continue;
    const at = placeOf(model, satisfy);
    if (at === undefined) unplaced.push(satisfy);
    else written.push({ satisfy, source: model.get(satisfy.source![0]!)!, ...at });
  }
  const parts = new Map<ElementId, ElementRecord[]>();
  const partsOf = (el: ElementRecord): ElementRecord[] => {
    let hit = parts.get(el.id);
    if (hit === undefined) parts.set(el.id, (hit = effectiveFeatures(model, el.id).filter((f) => STEP_KINDS.has(f.eClass) && f.attrs.isLibrary !== true)));
    return hit;
  };
  const several = new Map<ElementId, { one: ElementRecord; of: readonly ElementRecord[] }[]>();
  /** The parts of `el` that are each one of others it holds, and the way to those: none where they are the variants it is one of. */
  const onesIn = (el: ElementRecord): readonly { one: ElementRecord; of: readonly ElementRecord[] }[] => {
    let hit = several.get(el.id);
    if (hit === undefined) {
      several.set(el.id, (hit = [...variantsOf(model, el).map((one) => ({ one, of: [] })), ...partsOf(el).flatMap((one) => subsettedBy(model, el, one).map((of) => ({ one, of })))]));
    }
    return hit;
  };
  const is = (f: ElementRecord, step: ElementRecord): boolean => f.id === step.id || redefinedClosure(model, f).some((g) => g.id === step.id);
  /** The ways from `el` to each part that is one of those `path` leads to, that one included. */
  const waysToOnes = (el: ElementRecord, path: readonly ElementRecord[]): ElementRecord[][] => {
    const [first, ...rest] = path;
    const step = first && [...partsOf(el), ...variantsOf(model, el)].find((f) => is(f, first));
    const on = (one: ElementRecord, left: readonly ElementRecord[]): ElementRecord[][] => {
      const to = partsAlong(model, el, [one]) ?? [one];
      return waysToOnes(to.at(-1)!, left).map((way) => [...to, ...way]);
    };
    return [
      ...(first === undefined ? [[]] : step === undefined ? [] : on(step, rest)),
      ...onesIn(el).flatMap(({ one, of }) => (one.id !== step?.id && of.every((f, i) => path[i] !== undefined && is(f, path[i])) ? on(one, path.slice(of.length)) : [])),
    ];
  };
  type At = { promise: WrittenPromise; path: readonly ElementRecord[]; loose: boolean };
  const byHolder = new Map<ElementId, At[]>();
  const file = (holder: ElementRecord, at: At): void => void byHolder.set(holder.id, [...(byHolder.get(holder.id) ?? []), at]);
  for (const promise of written) file(promise.holder, { promise, path: promise.path, loose: false });
  for (const promise of written) if (promise.letter !== undefined) file(promise.letter.holder, { promise, path: promise.letter.path, loose: true });
  const mine = new Map<ElementId, At[]>();
  const promisedOf = (el: ElementRecord): At[] => {
    let hit = mine.get(el.id);
    if (hit === undefined) mine.set(el.id, (hit = [el, ...generalizationsOf(model, el.id)].flatMap((g) => byHolder.get(g.id) ?? [])));
    return hit;
  };
  const asked = new Map<ElementId, Holding>();
  const of = (root: ElementRecord): Holding => {
    const hit = asked.get(root.id);
    if (hit !== undefined) return hit;
    const all = new Set([root]);
    for (const el of all) for (const f of partsOf(el)) all.add(f);
    // The parts that something is promised of, or that lead to one: no other is gone into.
    const leads = new Set([...all].filter((el) => promisedOf(el).length > 0));
    for (let grew = true; grew; ) {
      grew = false;
      for (const el of all) if (!leads.has(el) && partsOf(el).some((f) => leads.has(f))) grew = leads.add(el) !== undefined;
    }
    const open = new Set<ElementRecord>();
    const openOfItself: ElementRecord[] = [];
    for (const s of unplaced) {
      const subject = effectiveFeatures(model, s.target![0]!).find((f) => f.attrs.requirementRole === 'subject');
      const type = subject === undefined ? undefined : subjectTypeOf(model, subject);
      if (type === undefined || [...all].some((el) => el !== root && conforms(model, el.id, type.id))) open.add(s);
      else if (conforms(model, root.id, type.id)) openOfItself.push(s);
    }
    type Found = { promise: WrittenPromise; way: readonly ElementRecord[]; oneOf: (readonly string[])[]; byThat: boolean; also: Set<ElementRecord> };
    const found: { [k in 'held' | 'loose']: Map<string, Found> } = { held: new Map(), loose: new Map() };
    const named = (way: readonly ElementRecord[]): string[] => way.map((f) => effectiveNameOf(model, f)!);
    // Two of one requirement for one part are one promise, unless one of them says more in its body.
    const saysOf = ({ satisfy }: WrittenPromise): ElementId | null => (model.children(bodyOf(model, satisfy.id)).length > 0 ? bodyOf(model, satisfy.id) : null);
    const keyOf = (promise: WrittenPromise, way: readonly ElementRecord[]): string => JSON.stringify([promise.satisfy.target, saysOf(promise), ...named(way)]);
    const walk = (el: ElementRecord, place: readonly ElementRecord[], around: ReadonlySet<ElementId>): void => {
      for (const { promise, path, loose } of promisedOf(el)) {
        const along = partsAlong(model, el, path);
        if (along === undefined) {
          open.add(promise.satisfy);
          continue;
        }
        const into = loose ? found.loose : found.held;
        const way = [...place, ...along];
        const key = keyOf(promise, way);
        const there = into.get(key);
        if (there === undefined) into.set(key, { promise, way, oneOf: [], byThat: false, also: new Set() });
        else if (there.promise.satisfy !== promise.satisfy) there.also.add(promise.satisfy);
      }
      for (const f of partsOf(el)) {
        // What is promised of a type is promised of the part, by whatever name it goes here.
        const way = leads.has(f) && !around.has(f.id) ? (partsAlong(model, el, [f]) ?? [f]) : [];
        if (way.length > 0 && way.every((w) => effectiveNameOf(model, w) !== undefined)) walk(f, [...place, ...way], new Set([...around, f.id]));
      }
    };
    walk(root, [], new Set([root.id]));
    // What is promised of several is promised of each: those this adds are gone through too, for one of them may stand for several.
    for (const into of [found.held, found.loose]) {
      for (const [key, { promise, way }] of into) {
        for (const to of waysToOnes(root, way)) {
          const one = keyOf(promise, to);
          if (one === key || to.some((f) => effectiveNameOf(model, f) === undefined)) continue;
          const there = into.get(one);
          if (there === undefined) into.set(one, { promise, way: to, oneOf: [named(way)], byThat: true, also: new Set() });
          else if (!there.oneOf.some((p) => p.join('::') === named(way).join('::'))) there.oneOf.push(named(way));
        }
      }
    }
    const held = ({ promise, way, oneOf, byThat, also }: Found): HeldPromise => ({ promise, part: way.at(-1) ?? root, place: named(way), oneOf, byThat, also: [...also] });
    const out = { held: [...found.held.values()].map(held), loose: [...found.loose].flatMap(([key, p]) => (found.held.has(key) ? [] : [held(p)])), open: [...open], openOfItself };
    asked.set(root.id, out);
    return out;
  };
  const onesOf = (root: ElementRecord, place: readonly string[]): Placement[] => {
    const way: ElementRecord[] = [];
    for (const name of place) {
      const next = featureNamed(model, (way.at(-1) ?? root).id, name);
      if (next === undefined) return [];
      way.push(next);
    }
    const ones = waysToOnes(root, way).filter((to) => to.at(-1)!.id !== way.at(-1)?.id && to.every((f) => effectiveNameOf(model, f) !== undefined));
    return ones.map((to) => ({ part: to.at(-1)!, place: to.map((f) => effectiveNameOf(model, f)!) }));
  };
  const severalOf = (root: ElementRecord, place: readonly string[]): { upTo: number; of: string[] }[] => {
    const out: { upTo: number; of: string[] }[] = [];
    let at: ElementRecord | undefined = root;
    for (const [i, name] of place.entries()) {
      const next: ElementRecord | undefined = featureNamed(model, at.id, name);
      if (next === undefined) break;
      for (const { one, of } of onesIn(at)) {
        const names = of.map((f) => effectiveNameOf(model, f));
        if (one.id === next.id && !names.includes(undefined)) out.push({ upTo: i + 1, of: [...place.slice(0, i), ...(names as string[])] });
      }
      at = next;
    }
    return out;
  };
  return { written, of, onesOf, severalOf };
}

/** The name of the place `names` lead to from `root`. */
export const placeName = (model: Model, root: ElementRecord, names: readonly string[]): string => [effectiveQualifiedName(model, root.id), ...names].join('::');

/** The names from its holder to the part `p` is of. */
export const pathNames = (model: Model, p: WrittenPromise): readonly string[] => namesAlong(model, p.holder, p.path) ?? p.path.map((s) => effectiveNameOf(model, s) ?? '');

/** What may stand in a body and says nothing of what the body is of. */
const SAYS_NOTHING: ReadonlySet<string> = new Set(['Documentation', 'Comment', 'TextualRepresentation']);

/** Whether the body of a `satisfy` says something of the requirement: its own, or that of the one in a definition which it is of a usage of. */
export const bodySays = (model: Model, satisfy: ElementRecord): boolean =>
  [satisfy.id, satisfy.id.split('::by::')[0]!].some((id) => model.children(id).some((c) => !SAYS_NOTHING.has(c.eClass)));
