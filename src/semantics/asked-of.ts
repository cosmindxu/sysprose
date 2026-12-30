/**
 * WHO A REQUIREMENT IS ASKED OF. One rule, for `bounds`, `verify` and `consistency`:
 *
 *  1. A requirement that a `satisfy` names something for is asked of what is named, and of nothing else (SysML, SatisfyRequirementUsage:
 *     its subject is bound to the satisfying feature).
 *  2. What is named is the part at the path given, by a reference the part that is given; and the same part of all that is, is typed
 *     by, specialises or redefines what holds it. So a definition named is each of it, a part of a definition that part in each, and
 *     never the other way: what is asked of a part says nothing of another of its type.
 *  3. One that several satisfy is asked of each of them.
 *  4. One that nothing is named for is asked of every one of its subject's type; one that says which its subject is, `subject d = w`, of
 *     that one. What a definition says is asked by the requirements of it; one that has none is asked itself, as a requirement is.
 *  5. Where it is not told, it is undecided, with the reason: what is named is not found, or is not of the subject's type, or is named
 *     `a::c`, which is a's c and by the letter that of every one of a's type.
 *
 * The places are those of {@link ./promises}. A part that is reached by a reference is one of another thing, which no path from the
 * thing that holds the reference leads to: it is promised there as if it had been named ({@link followed}).
 */
import { isRequirement, type ElementId, type ElementRecord, type Model, type Steps } from '@core/index';
import { isPackage, isPlainName, isType, Named, namesIn, pathOf, spelled, stepsOf, subjectOf } from './asked-names';
import { assertedBy, isThing, onTypes, whereNamed } from './asked-thing';
import { resolveFullName } from './bind';
import { conforms } from './conformance';
import { contractsOf, contractsSteps, statedClauses, type Contract } from './contracts';
import { MAX_INSTANCE_GOALS, sharedDefinitions } from './defining-equation';
import { exprRef } from './expr';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure, subjectTypeOf } from './inheritance';
import type { Obligation } from './obligations';
import { readingBeside, readingFrom, satisfiedReading } from './path-values';
import { isOfKind, pathNames, promisesIn, type Promises, type WrittenPromise } from './promises';
import { aboutOneNamed, satisfyNaming } from './requirement-readings';
import { clausesSaidBy } from './requirement-clauses';
import { mayBeAbsent } from './whole-system';

/** A requirement, asked of a part of a thing, or of the thing itself where the place is empty. */
export interface AskedAt {
  requirement: ElementId;
  part: ElementRecord;
  place: readonly string[];
}

/** One that may be asked of a part, the one at `place` or any the subject may be, and of which it is not told. */
export interface AskedOpen {
  requirement: ElementId;
  place?: readonly string[];
  why: string;
}

export interface AskedByName {
  /** What is asked by name of `root` and of the parts in it, and what may be. */
  of(root: ElementRecord): { at: readonly AskedAt[]; open: readonly AskedOpen[] };
  /** Is it found what this requirement names as its subject? */
  isPlaced(requirement: ElementId): boolean;
  /** The things something is asked of, as they are named. */
  places(): readonly { holder: ElementRecord; place: readonly string[] }[];
}

const NONE: AskedByName = { of: () => ({ at: [], open: [] }), isPlaced: () => false, places: () => [] };

const nameOf = (model: Model, id: ElementId): string => effectiveNameOf(model, model.require(id)) ?? 'a requirement with no name';
/** What a `satisfy` names, by the words of the text. */
const wordsOf = (model: Model, s: ElementRecord): string => {
  const written = s.attrs.sourceSpelled ?? s.attrs.sourceChain ?? s.attrs.sourceRef;
  const source = model.get(s.source?.[0] ?? '');
  return typeof written === 'string' ? written : source === undefined ? '' : (effectiveNameOf(model, source) ?? '');
};
const typeOfSubject = (model: Model, requirement: ElementId): ElementRecord | undefined => {
  const subject = subjectOf(model, requirement);
  return subject && subjectTypeOf(model, subject);
};
const reasonNotOfType = (model: Model, requirement: ElementId, part: string, type: ElementRecord): string =>
  `\`${nameOf(model, requirement)}\` is about a \`${type.declaredName ?? ''}\`, and \`${part}\`, which is said to satisfy it, is not declared as one: what it asks of \`${part}\` is not told`;

/** Does it ask something by a constraint, its own, inherited or in a requirement in it? One in words alone is judged by no command. */
const asksByConstraint = (model: Model, requirement: ElementId, seen: Set<ElementId> = new Set()): boolean =>
  !seen.has(requirement) && (seen.add(requirement), statedClauses(model, requirement).some((c) => c.eClass === 'ConstraintUsage' || asksByConstraint(model, c.id, seen)));

/**
 * Each `satisfy` that names something its requirement is not about, `satisfy r by pump;` where r is about a tank, with the sentence on
 * it: where the requirement asks something that is left undecided for it.
 */
export function satisfiedByStrangers(model: Model): { satisfy: ElementRecord; why: string }[] {
  return [...satisfyNaming(model)].flatMap(([requirement, all]) => {
    const type = typeOfSubject(model, requirement);
    return type === undefined || !asksByConstraint(model, requirement) ? [] : all.flatMap((satisfy) => {
      const named = model.get(satisfy.source?.[0] ?? '');
      // A reference is what it is given.
      const at = named?.attrs.value === undefined ? undefined : whereNamed(model, wordsOf(model, satisfy), satisfy.ownerId);
      const part = typeof at !== 'object' ? named : at.path === '' ? at.top : sharedDefinitions(model).denote(at.top.id).get(at.path)?.feature;
      return part === undefined || conforms(model, part.id, type.id) || conforms(model, named!.id, type.id) ? [] : [{ satisfy, why: reasonNotOfType(model, requirement, wordsOf(model, satisfy), type) }];
    });
  });
}

const cache = new WeakMap<Model, { rev: number; asked: [satisfied?: AskedByName, withBound?: AskedByName] }>();

/** What is asked by name in `model`: by a `satisfy`, and, `withBound`, by a requirement that says which its subject is. */
export function askedByName(model: Model, withBound = false): AskedByName {
  let hit = cache.get(model);
  if (hit === undefined || hit.rev !== model.rev) cache.set(model, (hit = { rev: model.rev, asked: [] }));
  return (hit.asked[withBound ? 1 : 0] ??= read(model, withBound));
}

function read(written: Model, withBound: boolean): AskedByName {
  const bound = !withBound ? [] : written.all().filter((r) => r.eClass === 'RequirementUsage' && r.attrs.isLibrary !== true && aboutOneNamed(written, r.id));
  // `requirement a : R { subject q = pl; }` in a type asks it of the pl of each of it, as `satisfy a by pl;` does there.
  const inTypes = bound.flatMap((r) => saidInType(written, r));
  const model = readingBeside(written, inTypes);
  const satisfies = [...[...satisfyNaming(written)].flatMap(([requirement, all]) => all.map((s) => ({ requirement, s }))), ...inTypes.map((s) => ({ requirement: s.target![0]!, s }))];
  if (satisfies.length + bound.length === 0) return NONE;
  const ids = new Set(satisfies.map(({ s }) => s.id));
  const promised = promisesIn(model).written.filter((p) => ids.has(p.satisfy.id));
  const { more, read: found, adrift } = followed(model, promised, satisfies.filter(({ s }) => !promised.some((p) => p.satisfy.id === s.id)), bound.filter((r) => !inTypes.some((s) => s.target![0] === r.id)));
  const reading = readingBeside(model, more);
  const promises = promisesIn(reading);
  const known = new Map<ElementId, ReturnType<AskedByName['of']>>();
  const of = (root: ElementRecord): ReturnType<AskedByName['of']> => {
    let hit = known.get(root.id);
    if (hit === undefined) known.set(root.id, (hit = askedIn(reading, promises, root, found, adrift, ids)));
    return hit;
  };
  const lost = new Set(adrift.map((x) => x.requirement));
  const placed = new Set(bound.filter((r) => !lost.has(r.id)).map((r) => r.id));
  return { of, isPlaced: (id) => placed.has(id), places: () => [...promised, ...promises.written.filter((p) => p.satisfy.attrs.asked === true)].map((p) => ({ holder: model.require(p.holder.id), place: pathNames(reading, p) })) };
}

/** What the requirement `r` names as its subject, where that is of a type and `r` is said in it: as a satisfaction there. */
function saidInType(model: Model, r: ElementRecord): ElementRecord[] {
  const value = subjectOf(model, r.id)?.attrs.value;
  if (typeof value !== 'string' || !isPlainName(value)) return [];
  const names = new Named(model);
  const steps = namesIn(value);
  const [first, part] = [names.start(steps, r.id), names.follow(steps, r.id)];
  const top = first && names.above(first);
  if (first === undefined || part === undefined || top === undefined || !isType(top) || first.id === top.id || first.ownerId !== r.ownerId) return [];
  const attrs = { asked: true, ...(steps.length === 1 ? {} : { sourceChain: steps.map(spelled).join('.') }) };
  return [{ id: `named::${r.id}::in`, eClass: 'Satisfy', ownerId: r.ownerId, source: [part.id], target: [r.id], attrs } as ElementRecord];
}

/**
 * What is named by a reference: `satisfy r by h.r;` where h's r is w is asked of w, and so it is where the type of h says it of its r.
 * As a satisfaction of its own by what is found; `read` are the promises that are read so, each by the thing it is read in, and `adrift`
 * those that name what this tool does not find.
 */
function followed(model: Model, written: readonly WrittenPromise[], unplaced: readonly { requirement: ElementId; s: ElementRecord }[], bound: readonly ElementRecord[]): { more: ElementRecord[]; read: ReadonlySet<string>; adrift: AskedOpen[] } {
  const more = new Map<string, ElementRecord>();
  const read = new Set<string>();
  const adrift: AskedOpen[] = [];
  const definitions = sharedDefinitions(model);
  const put = (requirement: ElementId, top: ElementRecord, path: string): void => {
    const id = `named::${requirement}::${top.id}::${path}`;
    const part = path === '' ? top : definitions.denote(top.id).get(path)?.feature;
    if (part === undefined) return void adrift.push({ requirement, why: `which part \`${path}\` of \`${effectiveNameOf(model, top) ?? ''}\` is, is not read` });
    const attrs = { asked: true, ...(path === '' ? {} : { sourceChain: [effectiveNameOf(model, top) ?? '', ...stepsOf(path)].map(spelled).join('.') }) };
    more.set(id, { id, eClass: 'Satisfy', ownerId: top.ownerId, source: [part.id], target: [requirement], attrs } as ElementRecord);
  };
  const notFound = (requirement: ElementId, words: string): void => void adrift.push({ requirement, why: `\`${nameOf(model, requirement)}\` is said to be satisfied by \`${words}\`, and which part that is, is not read` });
  for (const { requirement, s } of unplaced) {
    const at = s.source?.[0] === undefined ? undefined : whereNamed(model, wordsOf(model, s), s.ownerId);
    if (typeof at === 'object') put(requirement, at.top, at.path);
    else notFound(requirement, wordsOf(model, s));
  }
  for (const r of bound) {
    const value = subjectOf(model, r.id)?.attrs.value;
    const at = typeof value === 'string' ? whereNamed(model, value, r.id) : undefined;
    if (typeof at === 'object') put(r.id, at.top, at.path);
    else notFound(r.id, String(value));
  }
  if (written.length === 0) return { more: [...more.values()], read, adrift };
  const tops = model.all().filter((el) => el.attrs.isLibrary !== true && el.attrs.implicit !== true && isThing(el) && isPackage(el.ownerId === null ? undefined : model.get(el.ownerId)));
  const promises = promisesIn(model);
  const bySatisfy = new Map(written.map((p) => [p.satisfy.id, p]));
  for (const top of tops) {
    const name = effectiveNameOf(model, top);
    const { held, open } = promises.of(top);
    if (name === undefined) continue;
    const follow = (p: WrittenPromise, place: readonly string[], isHeld: boolean): void => {
      const requirement = p.satisfy.target![0]!;
      const path = pathOf(place);
      const at = whereNamed(model, [name, ...place].map(spelled).join('.'), top.ownerId);
      if (typeof at === 'object') {
        if (at.top === top && at.path === path) return;
        read.add(`${top.id} ${p.satisfy.id}`);
        put(requirement, at.top, at.path);
      } else if (!isHeld || isGiven(place)) {
        read.add(`${top.id} ${p.satisfy.id}`);
        notFound(requirement, [name, ...place].join('.'));
      }
    };
    /** Is any part on the way given what it is, by a value or from outside? */
    const isGiven = (place: readonly string[]): boolean => {
      const values = definitions.denote(top.id);
      return [top, ...place.map((_, i) => values.get(pathOf(place.slice(0, i + 1)))?.feature)].some((f) => f !== undefined && [f, ...redefinedClosure(model, f)].some((g) => typeof g.attrs.value === 'string'));
    };
    for (const h of held) if (bySatisfy.has(h.promise.satisfy.id)) follow(h.promise, h.place, true);
    for (const s of open) {
      const p = bySatisfy.get(s.id);
      if (p !== undefined && isOfKind(model, top, p.holder.id)) follow(p, pathNames(model, p), false);
      else if (p !== undefined) notFound(p.satisfy.target![0]!, wordsOf(model, s));
    }
  }
  return { more: [...more.values()], read, adrift };
}

function askedIn(model: Model, promises: Promises, root: ElementRecord, read: ReadonlySet<string>, adrift: readonly AskedOpen[], ids: ReadonlySet<ElementId>): ReturnType<AskedByName['of']> {
  const { held, loose, open } = promises.of(model.require(root.id));
  const at: AskedAt[] = [];
  const opens: AskedOpen[] = [...adrift];
  const isOurs = (s: ElementRecord): boolean => (ids.has(s.id) || s.attrs.asked === true) && !read.has(`${root.id} ${s.id}`);
  const seen = new Set<string>();
  for (const { promise, part, place } of held) {
    if (!isOurs(promise.satisfy)) continue;
    for (const requirement of promise.satisfy.target ?? []) {
      const key = JSON.stringify([requirement, ...place]);
      if (seen.has(key)) continue;
      seen.add(key);
      const type = typeOfSubject(model, requirement);
      if (type !== undefined && !conforms(model, part.id, type.id)) opens.push({ requirement, place, why: reasonNotOfType(model, requirement, place.at(-1) ?? effectiveNameOf(model, part) ?? '', type) });
      else at.push({ requirement, part, place });
    }
  }
  for (const { promise, place } of loose) if (isOurs(promise.satisfy)) for (const requirement of promise.satisfy.target ?? []) opens.push({ requirement, place, why: `\`${nameOf(model, requirement)}\` is said to be satisfied by \`${wordsOf(model, promise.satisfy)}\`, which by the letter is this part of every one: whether it is asked of this one is not told` });
  // Placed, and not in this one: it goes by another name of a part that is not read. One that is placed nowhere is among `adrift`.
  const placed = new Set(promises.written.map((p) => p.satisfy));
  for (const s of open) if (isOurs(s) && placed.has(s)) for (const requirement of s.target ?? []) opens.push({ requirement, why: `\`${nameOf(model, requirement)}\` is said to be satisfied by \`${wordsOf(model, s)}\`, and which part that is, is not read` });
  return { at, open: opens };
}

/* ── The rows of a worklist ───────────────────────────────────────────────────────────────────────────────────────── */

/** What each requirement says, by the clause that is written: the requirements that say it. */
function sayers(model: Model, contracts: readonly Contract[]): { of: ReadonlyMap<ElementId, ReadonlySet<ElementId>>; inOthers: ReadonlySet<ElementId> } {
  const of = new Map<ElementId, Set<ElementId>>();
  const inOthers = new Set<ElementId>();
  for (const c of contracts) {
    const req = model.get(c.id);
    if (req === undefined) continue;
    for (const s of clausesSaidBy(model, req)) {
      of.set(s.clause.id, (of.get(s.clause.id) ?? new Set()).add(c.id));
      if (s.refused === undefined && s.within === c.id) for (const q of s.through) inOthers.add(q.id);
    }
  }
  return { of, inOthers };
}

/**
 * `rows`, the worklist of `model`, with what each requirement says asked of who it is asked of. The worklist reads a clause where it is
 * written, of any one of the subject's type, and again at each part that satisfies the requirement and reads it otherwise. The first is
 * asked of nobody where the requirement names who it is about and each of these has a row of its own. And what is said to satisfy a
 * requirement and is not of its subject's type, or is not found, has no row there: it has one here, undecided, with the reason. What a
 * type asserts of others is said by those of the type the model has ({@link assertedBy}).
 */
export function askedRows(model: Model, filed: readonly Obligation[]): readonly Obligation[] {
  const by = assertedBy(model);
  const nobody = new Map(filed.flatMap((r) => { const it = by(r); return it === undefined ? [] : [[r, it] as const]; }));
  const rows = nobody.size === 0 ? filed : filed.flatMap((r) => {
    const it = nobody.get(r);
    return it === undefined ? [r] : it.is === 'none' ? [] : [{ ...r, encodable: { reason: 'unread-definition' as const, detail: `each \`${it.type.declaredName ?? ''}\` of this model need not be there, and without one nobody asserts it` } }];
  });
  const satisfies = satisfyNaming(model);
  const contracts = contractsOf(model);
  const isBound = (id: ElementId): boolean => model.get(id)?.eClass === 'RequirementUsage' && aboutOneNamed(model, id);
  if (satisfies.size === 0 && !contracts.some((c) => isBound(c.id))) return rows;
  const definitions = sharedDefinitions(model);
  const { of: saidBy, inOthers } = sayers(model, contracts);
  const onEvery = new Set(onTypes(model, contracts).map((c) => c.id));
  /** Has it a subject whose type is known? One that has none is asked as it is written. */
  const isOfType = new Set(contracts.filter((c) => c.subject?.typeId != null).map((c) => c.id));

  const clauseOf = (r: Obligation): ElementId => r.instance?.baseId ?? r.element.id;
  /** By clause, the contexts it is read in, and the parts it is read of there. */
  const readIn = new Map<ElementId, Set<string>>();
  for (const r of rows) {
    if (r.instance === undefined || r.instance.path !== undefined || r.role === 'axiom') continue;
    const at = readIn.get(clauseOf(r)) ?? new Set<string>();
    readIn.set(clauseOf(r), at.add(r.instance.contextId));
    const of = model.get(r.instance.contextId)?.eClass === 'Satisfy' ? definitions.subjectInstance(r.instance.contextId)?.instance : undefined;
    if (of !== undefined) at.add(`of ${of}`);
  }
  const isReadIn = (clause: ElementId, context: ElementId): boolean => {
    const at = readIn.get(clause);
    return at !== undefined && (at.has(context) || at.has(`of ${definitions.subjectInstance(context)?.instance ?? ''}`));
  };
  /** Why what `s` names is not asked the clause, where it is none the subject may be, and the clause reads that. */
  const strangers = new Map<string, string | undefined>();
  const notAsked = (requirement: ElementId, s: ElementRecord, clause: ElementId): string | undefined => {
    const key = `${requirement} ${s.id} ${clause}`;
    if (strangers.has(key)) return strangers.get(key);
    const source = model.get(s.source?.[0] ?? '');
    const type = typeOfSubject(model, requirement);
    const why = source === undefined ? `what is said to satisfy \`${nameOf(model, requirement)}\`, \`${wordsOf(model, s)}\`, is not found`
      : type === undefined || definitions.satisfaction(s.id) !== undefined || !readsSubject(model, requirement, clause) ? undefined
      : reasonNotOfType(model, requirement, wordsOf(model, s), type);
    strangers.set(key, why);
    return why;
  };
  /** Does the requirement `id` ask the clause where `r` reads it, for one that reads it so? */
  const isAskedThere = (id: ElementId, r: Obligation): boolean => {
    const clause = clauseOf(r);
    const named = satisfies.get(id);
    if (named !== undefined) return named.some((s) => notAsked(id, s, clause) === undefined && !isReadIn(clause, s.id));
    if (inOthers.has(id)) return false;
    if (isBound(id)) return !isReadIn(clause, id) || r.instance?.contextId === id;
    return !isOfType.has(id) || (onEvery.has(id) && (r.instance?.contextId === id || !isReadIn(clause, id)));
  };
  const namesOne = (id: ElementId): boolean => satisfies.has(id) || isBound(id);
  const isAsked = (r: Obligation): boolean => {
    const context = r.instance === undefined ? undefined : model.get(r.instance.contextId);
    if (r.requirement === null || r.source === 'none' || r.instance?.path !== undefined || (context !== undefined && !/^(?:Requirement|Concern|Viewpoint)/.test(context.eClass))) return true;
    const all = [...(saidBy.get(clauseOf(r)) ?? [])].filter((id) => context === undefined || id === context.id || generalizationsOf(model, id).some((g) => g.id === context.id));
    return !all.some(namesOne) || all.some((id) => isAskedThere(id, r));
  };
  const out: Obligation[] = [];
  const goals = new Map<ElementId, boolean>();
  for (const r of rows) if (r.role === 'obligation' && r.requirement !== null) goals.set(r.requirement.id, isAsked(r) || goals.get(r.requirement.id) === true);
  for (const r of rows) {
    if (r.role === 'axiom' || r.requirement === null || (r.role === 'obligation' ? isAsked(r) : (goals.get(r.requirement.id) ?? true))) out.push(r);
    // Beside what is written, that it is not told of one that is said to satisfy it.
    if (r.role !== 'obligation' || r.instance !== undefined || r.source === 'none' || r.requirement === null) continue;
    for (const id of saidBy.get(r.element.id) ?? []) for (const s of satisfies.get(id) ?? []) {
      const why = notAsked(id, s, r.element.id);
      if (why !== undefined) out.push(undecidedAt(r, s, model.has(s.source?.[0] ?? '') ? effectiveQualifiedName(model, s.source![0]!) : wordsOf(model, s), why));
    }
  }
  const told = assertedOfOthers(out);
  return told.length === rows.length && told.every((r, i) => r === rows[i]) ? rows : told;

  /**
   * What a requirement asserts is a fact of who it is asked of. Read of any one of a type, it is none where something is asked of
   * others of the type over the same numbers: of w alone, it proves nothing of w2.
   */
  function assertedOfOthers(all: Obligation[]): Obligation[] {
    const sayer = (r: Obligation): ElementId | undefined => (r.role !== 'axiom' || r.source !== 'assert' || r.instance !== undefined || r.encodable !== true ? undefined : model.ancestors(r.element.id).find((a) => namesOne(a.id))?.id);
    if (!all.some((r) => sayer(r) !== undefined)) return all;
    const goalsHere = all.filter((r) => r.role === 'obligation' && r.requirement !== null && r.instance?.path === undefined);
    /** Who the requirement is asked of, as they are named; nothing where that is every one. */
    const who = (id: ElementId): ReadonlySet<string> | undefined => (!namesOne(id) ? undefined
      : new Set([...(satisfies.get(id) ?? []).map((s) => `${s.ownerId ?? ''} ${wordsOf(model, s)}`), ...(satisfies.has(id) ? [] : [`${model.get(id)?.ownerId ?? ''} ${String(subjectOf(model, id)?.attrs.value)}`])]));
    return all.map((r) => {
      const by = sayer(r);
      if (by === undefined) return r;
      const near = reachedFrom(all, r);
      const [its, of] = [who(by)!, goalsHere.filter((g) => g.vars.some((v) => near.has(v.qualifiedName)))];
      const other = of.find((g) => { const asked = who(g.requirement!.id); return asked === undefined || [...asked].some((name) => !its.has(name)); });
      return other === undefined ? r : { ...r, encodable: { reason: 'unread-definition' as const, detail: `it is asserted of what \`${nameOf(model, by)}\` is asked of alone, and \`${other.requirement!.qualifiedName}\` is asked of others as well` } };
    });
  }
}

/** The numbers that hang together with those `from` reads, by the relations of `rows`. */
function reachedFrom(rows: readonly Obligation[], from: Obligation): ReadonlySet<string> {
  const near = new Set(from.vars.map((v) => v.qualifiedName));
  for (let size = -1; size !== near.size;) {
    size = near.size;
    for (const r of rows) if (r.role === 'axiom' && r.vars.some((v) => near.has(v.qualifiedName))) for (const v of r.vars) near.add(v.qualifiedName);
  }
  return near;
}

/** Does what the requirement says in `clause` read its subject, by itself or by a value of the requirement? */
function readsSubject(model: Model, requirement: ElementId, clause: ElementId): boolean {
  const subject = subjectOf(model, requirement);
  const name = subject && effectiveNameOf(model, subject);
  if (name === undefined) return false;
  const texts = [model.require(requirement), ...generalizationsOf(model, requirement)].filter((g) => g.attrs.isLibrary !== true).flatMap((g) => model.descendants(g.id)).map((e) => e.attrs.value);
  return [model.get(clause)?.attrs.expression, ...texts].some((t) => typeof t === 'string' && new RegExp(`(?<![\\w.])${name.replace(/[^\w]/g, '\\$&')}(?!\\w)`).test(t));
}

/** The goal `r`, of what the `satisfy` `s` names, and undecided. */
const undecidedAt = (r: Obligation, s: ElementRecord, name: string, detail: string): Obligation => ({
  ...r,
  requirement: { ...r.requirement!, id: `${r.requirement!.id}@${s.id}`, qualifiedName: `${r.requirement!.qualifiedName} in ${name}` },
  element: { ...r.element, id: `${r.element.id}@${s.id}`, qualifiedName: `${r.element.qualifiedName} in ${name}` },
  node: null,
  vars: [],
  sortPerVar: {},
  scaled: false,
  encodable: { reason: 'unread-definition', detail },
  nonlinear: false,
  evidence: [],
  status: 'not-encodable',
  instance: { baseId: r.element.id, contextId: s.id, requirementId: r.requirement!.id },
});

/* ── A set of requirements ────────────────────────────────────────────────────────────────────────────────────────── */

/** What is asked together: of one part or of several of which the same is asked, or, with no `at`, of any one of a type. */
export interface AskedTogether {
  requirements: ReadonlySet<ElementId>;
  /** The parts, by name; and the contexts in the reading in which each of the requirements is asked of one of these. */
  at?: { names: readonly string[]; contexts: ReadonlySet<ElementId> };
}

export interface AskedSets {
  /** `model`, with each requirement of a set asked of the parts of it. */
  model: Model;
  /** By group: the sets it is asked as; `undefined` where it is one, asked as it is written. */
  of: readonly (readonly AskedTogether[] | undefined)[];
  /** By group, where it is asked as several: all that is asked of a named part, in one. A relation may join two of these parts. */
  joint: readonly (AskedTogether | undefined)[];
  /** By group: is all of it asked of the same named parts, and so as it is written? */
  same: readonly boolean[];
  /** By group, where it is: these parts, by name. */
  whose: readonly (readonly string[] | undefined)[];
  /** Requirements of which it is not told who they are asked of: why. */
  untold: ReadonlyMap<ElementId, string>;
}

/**
 * A set of requirements on one type, as the sets that are asked of one part each. What is asked of any one of the type is asked of each
 * part as well; what is asked of one part, of no other: `a <= 3` of w and `a >= 5` of w2 contradict each other in none.
 */
export function askedSets(model: Model, groups: readonly { typeId: ElementId | null | undefined; contracts: readonly Contract[] }[]): AskedSets {
  const byName = askedByName(model, true);
  const satisfies = satisfyNaming(model);
  const none = { model, of: groups.map(() => undefined), joint: [], same: [], whose: [], untold: new Map<ElementId, string>() };
  const places = new Map(byName.places().map((p) => [JSON.stringify([p.holder.id, ...p.place]), p]));
  if (places.size === 0) return none;
  const contracts = contractsOf(model);
  const every = onTypes(model, contracts);
  const isNamed = (id: ElementId): boolean => satisfies.has(id) || (model.get(id)?.eClass === 'RequirementUsage' && aboutOneNamed(model, id));
  const untold = new Map<ElementId, string>();
  type Spot = { holder: ElementRecord; place: readonly string[]; part: ElementRecord; asked: ElementId[] };
  const spots: Spot[] = [];
  for (const [key, { holder, place }] of places) {
    const { at, open } = byName.of(holder);
    for (const { requirement, why } of open) untold.set(requirement, why);
    const here = at.filter((x) => JSON.stringify([holder.id, ...x.place]) === key);
    if (here.length === 0) continue;
    const { part } = here[0]!;
    spots.push({ holder, place, part, asked: [...here.map((x) => x.requirement), ...every.filter((c) => conforms(model, part.id, c.subject!.typeId!)).map((c) => c.id)] });
  }
  const types = groups.map((g) => g.typeId);
  /** The groups a part is asked in: those of its nearest types. */
  const isOf = (s: Spot, type: ElementId | null | undefined): boolean => type != null && conforms(model, s.part.id, type);
  const isNearest = (s: Spot, type: ElementId): boolean => !types.some((t) => t != null && t !== type && isOf(s, t) && conforms(model, t, type));
  const more = new Map<ElementId, ElementRecord>();
  const contextsOf = ({ holder, place, part }: Omit<Spot, 'asked'>, requirement: ElementId): ElementId => {
    const id = `asked::${requirement}::${holder.id}::${pathOf(place)}`;
    const inside = isType(holder) ? place : [effectiveNameOf(model, holder) ?? '', ...place];
    const attrs = { asked: true, ...(place.length === 0 || inside.length === 1 ? {} : { sourceChain: inside.map(spelled).join('.') }) };
    more.set(id, { id, eClass: 'Satisfy', ownerId: isType(holder) && place.length > 0 ? holder.id : holder.ownerId, source: [part.id], target: [requirement], attrs } as ElementRecord);
    return id;
  };
  const joint: (AskedTogether | undefined)[] = groups.map(() => undefined);
  const same = groups.map(() => false);
  const whose: (readonly string[] | undefined)[] = groups.map(() => undefined);
  const nameOfSpot = (s: Spot): string => [effectiveQualifiedName(model, s.holder.id), ...s.place].join('::');
  const of = groups.map(({ typeId, contracts: members }, group): AskedTogether[] | undefined => {
    const ids = new Set(members.map((c) => c.id));
    const named = members.filter((c) => isNamed(c.id));
    if (typeId == null || named.length === 0) return undefined;
    const ofAny = members.filter((c) => every.some((e) => e.id === c.id));
    const mine = spots.filter((s) => isOf(s, typeId) && s.asked.some((id) => ids.has(id) && isNamed(id)));
    const near = mine.filter((s) => isNearest(s, typeId));
    const asked = near.length > 0 || ofAny.length > 0 ? near : mine;
    // One set, asked as it is written: of the same parts, all of it, and of nobody else.
    if (asked.length === 0 && ofAny.length === 0) return undefined;
    if (ofAny.length === 0 && asked.length === mine.length && asked.every((s) => named.every((c) => s.asked.includes(c.id)) && s.asked.every((id) => ids.has(id)))) { same[group] = true; whose[group] = asked.map(nameOfSpot); return undefined; }
    const sets = new Map<string, { requirements: Set<ElementId>; names: string[]; contexts: Set<ElementId> }>();
    for (const s of asked) {
      const requirements = [...new Set(asked === near ? s.asked : s.asked.filter((id) => ids.has(id)))].sort();
      const key = requirements.join(' ');
      const set = sets.get(key) ?? { requirements: new Set(requirements), names: [], contexts: new Set() };
      sets.set(key, set);
      set.names.push(nameOfSpot(s));
      for (const id of requirements) set.contexts.add(contextsOf(s, id));
    }
    if (sets.size > 1) {
      // What is asked of a part in a type is asked of that part in each of it that is named: `satisfy r by S::c` beside `satisfy q by s.d`.
      const also = [...new Set(asked.map((s) => s.holder))].flatMap((holder) => byName.of(holder).at.filter((x) => ids.has(x.requirement)).map((x) => ({ id: x.requirement, context: contextsOf({ holder, ...x }, x.requirement) })));
      const all = [...sets.values()];
      joint[group] = {
        requirements: new Set([...all.flatMap((s) => [...s.requirements]), ...also.map((x) => x.id)]),
        at: { names: all.flatMap((s) => s.names), contexts: new Set([...all.flatMap((s) => [...s.contexts]), ...also.map((x) => x.context)]) },
      };
    }
    return [...(ofAny.length === 0 ? [] : [{ requirements: new Set(ofAny.map((c) => c.id)) }]), ...[...sets.values()].map(({ requirements, names, contexts }) => ({ requirements, at: { names, contexts } }))];
  });
  return { model: readingBeside(model, [...more.values()]), of, joint, same, whose, untold };
}

/**
 * The reading `model` with the requirements of the `sets` asked of any one of their subject's type, as if no `satisfy` named a part for them.
 * What can be met by none of a type, or is proved of each, is so of each part of it: a part adds to what its type says. `of` has the sets
 * that can be asked so. None where an assertion is written that takes the place of another one, for then the part may say less; and not one
 * of which a requirement is said to be satisfied by something that is not of that type, or names its subject itself, or that no `satisfy` names.
 */
export function askedOfAny(model: Model, sets: readonly ReadonlySet<ElementId>[]): { reading: Model; of: readonly ReadonlySet<ElementId>[] } | undefined {
  const isAsserted = (e: ElementRecord | undefined): boolean => e !== undefined && e.attrs.isLibrary !== true && /^(?:Assert)?ConstraintUsage$/.test(e.eClass);
  if (model.ofKind('Redefinition').some((r) => isAsserted(model.get(r.source?.[0] ?? r.ownerId ?? '')))) return undefined;
  const satisfies = model.ofKind('Satisfy').filter((s) => s.attrs.isLibrary !== true);
  const isOfType = (s: ElementRecord, ids: ReadonlySet<ElementId>): boolean => (s.target ?? []).every((id) => {
    const [part, type] = [model.get(s.source?.[0] ?? ''), typeOfSubject(model, id)];
    return !ids.has(id) || (part !== undefined && type !== undefined && conforms(model, part.id, type.id));
  });
  const names = (s: ElementRecord, ids: ReadonlySet<ElementId>): boolean => (s.target ?? []).some((id) => ids.has(id));
  const of = sets.filter((ids) => {
    const named = satisfies.filter((s) => names(s, ids));
    return named.length > 0 && named.every((s) => isOfType(s, ids)) && ![...ids].some((id) => model.get(id)?.eClass === 'RequirementUsage' && aboutOneNamed(model, id));
  });
  if (of.length === 0) return undefined;
  return { of, reading: readingFrom(model, (m) => { for (const s of satisfies) if (of.some((ids) => names(s, ids))) m.remove(s.id); }) };
}

/**
 * What each `assert not satisfy r by p;` names, by requirement: p, or nothing where that is not found. No check reads such a statement, and
 * none judges r for p (`mapper/negated-assert-unread`).
 */
function deniedIn(model: Model): ReadonlyMap<ElementId, ReadonlySet<ElementId | undefined>> {
  const out = new Map<ElementId, Set<ElementId | undefined>>();
  for (const e of model.ofKind('ConstraintUsage')) {
    if (e.attrs.negated !== true || typeof e.attrs.unparsedText !== 'string') continue;
    const [, r, p] = /\bsatisfy\s+(?:requirement\s+)?((?:'(?:\\.|[^'\\])*'|[\w$.:])+)\s+by\s+((?:'(?:\\.|[^'\\])*'|[\w$.:])+)/.exec(e.attrs.unparsedText) ?? [];
    const requirement = r === undefined ? undefined : resolveFullName(model, r, e.ownerId);
    if (requirement !== undefined) out.set(requirement.id, (out.get(requirement.id) ?? new Set()).add(resolveFullName(model, p!, e.ownerId)?.id));
  }
  return out;
}

/**
 * Has there to be one of the part or type `x`: is it no variant and not `[0..1]`, nor in one, nor of a type of which each is? A type that
 * nothing is of is asked as it is written.
 */
function hasToBe(model: Model, x: ElementRecord, seen: ReadonlySet<ElementId> = new Set()): boolean {
  if (seen.has(x.id)) return false;
  const on = new Set([...seen, x.id]);
  if (isType(x)) {
    const its = model.all().filter((u) => u.attrs.isLibrary !== true && isThing(u) && u.attrs.asked !== true && conforms(model, u.id, x.id));
    return its.length === 0 || its.some((u) => hasToBe(model, u, on));
  }
  if (!isThing(x)) return true;
  const holder = x.ownerId === null ? undefined : model.get(x.ownerId);
  return x.attrs.isVariant !== true && !mayBeAbsent(model, x) && (holder === undefined || hasToBe(model, holder, on));
}

/** The part of which there need be none that the row `id` of {@link askedOfEach} is asked of. */
export function askedOfSpare(model: Model, id: ElementId): ElementRecord | undefined {
  const asked = model.get(id.slice(id.indexOf('@') + 1));
  const part = asked?.attrs.ofEvery === true ? model.get(asked.source?.[0] ?? '') : undefined;
  return part === undefined || hasToBe(model, part) ? undefined : part;
}

/**
 * The reading `model` with what is asked of every one of a type asked of each part that has a value of its own ({@link askedRows} files
 * no other); with `needed`, of those only of which there has to be one.
 */
export function askedOfEach(model: Model, needed = false): Model {
  const more: ElementRecord[] = [];
  // What a reference is given is a part of its own, and is asked as that.
  const isGiven = (u: ElementRecord): boolean => u.attrs.isRef === true && u.attrs.value !== undefined;
  const parts = model.all().filter((u) => u.attrs.isLibrary !== true && u.attrs.implicit !== true && isThing(u) && !isGiven(u) && u.ownerId !== null && !model.ancestors(u.id).some((a) => a.attrs.requirementRole !== undefined || /^(?:Requirement|Constraint|Calculation|Concern)|Case/.test(a.eClass)) && (!needed || hasToBe(model, u)));
  const contracts = contractsOf(model);
  // One that another holds or takes in is asked of what that one is asked of.
  const { inOthers } = sayers(model, contracts);
  const isHeld = (id: ElementId): boolean => inOthers.has(id) || model.ancestors(id).some((a) => isRequirement(a.eClass));
  // Nor does a definition ask anything where the model has requirements of it: these do. And one that another names, `require g;`, or
  // `require g { subject t = p.spare; }`, is asked as that one says.
  const byIts = new Set([
    ...contracts.filter((c) => model.get(c.id)?.eClass === 'RequirementUsage').flatMap((c) => generalizationsOf(model, c.id).filter(isType).map((g) => g.id)),
    ...requiredIn(model).map((r) => r.requirement),
  ]);
  const denied = deniedIn(model);
  for (const c of onTypes(model, contracts)) {
    const not = denied.get(c.id);
    if (isHeld(c.id) || byIts.has(c.id) || not?.has(undefined)) continue;
    for (const u of parts) if (!not?.has(u.id) && conforms(model, u.id, c.subject!.typeId!) && !model.has(`every::${c.id}::${u.id}`)) more.push({ id: `every::${c.id}::${u.id}`, eClass: 'Satisfy', ownerId: u.ownerId, source: [u.id], target: [c.id], attrs: { ofEvery: true } } as ElementRecord);
  }
  return readingBeside(model, more);
}

/**
 * Each requirement another one requires or assumes by its name, `require g;` or `require g { subject t = p.spare; }`, with the words that
 * say so and, where that is not what the other one is about itself, what it is about there.
 */
export function requiredIn(model: Model): { requirement: ElementId; by: ElementRecord; subject?: string }[] {
  return model.ofKind('ConstraintUsage').flatMap((e) => {
    if (e.attrs.isLibrary === true || e.ownerId === null || (e.attrs.requirementRole !== 'require' && e.attrs.requirementRole !== 'assume')) return [];
    const names = model.relationshipsFrom(e.id).flatMap((r) => (r.eClass === 'ReferenceSubsetting' ? (r.target ?? []) : []));
    const named = e.attrs.refers !== true || e.declaredName === undefined ? undefined : resolveFullName(model, exprRef(e.declaredName), e.ownerId, { exclude: e.id });
    const subject = model.children(e.id).find((c) => c.attrs.requirementRole === 'subject' && typeof c.attrs.value === 'string')?.attrs.value as string | undefined;
    const by = model.require(e.ownerId);
    const own = subjectOf(model, by.id);
    const isOther = subject !== undefined && subject.trim() !== (own === undefined ? undefined : effectiveNameOf(model, own));
    return [...new Set([...names, ...(named === undefined ? [] : [named.id])])].map((requirement) => ({ requirement, by, ...(isOther ? { subject } : {}) }));
  });
}

/** {@link askedReading} in steps, for a page that goes on meanwhile: what its relations read is told one requirement after another. */
export function* askedReadingSteps(model: Model): Steps<Model> {
  const from = satisfiedReading(model);
  if (asked.get(from)?.rev !== from.rev) {
    yield;
    yield* contractsSteps(from);
    yield;
  }
  return askedReading(model);
}

/** So many places are asked for being of a type, in one run; what is past them is one row for each relation, which says how many. */
export function withinBudget(model: Model, rows: readonly Obligation[], max = MAX_INSTANCE_GOALS): readonly Obligation[] {
  const isOfEvery = (r: Obligation): boolean => r.role === 'obligation' && r.instance !== undefined && model.get(r.instance.contextId)?.attrs.ofEvery === true;
  if (rows.length <= max) return rows;
  const past = new Map<ElementId, Obligation[]>();
  let left = max;
  const kept = rows.filter((r) => {
    if (!isOfEvery(r) || left-- > 0) return true;
    past.set(r.instance!.baseId, [...(past.get(r.instance!.baseId) ?? []), r]);
    return false;
  });
  if (past.size === 0) return rows;
  const placeOf = (r: Obligation): string => effectiveQualifiedName(model, model.require(r.instance!.contextId).source![0]!);
  return [...kept, ...[...past].map(([base, its]): Obligation => {
    const [r, n] = [its[0]!, its.length];
    const where = `${n} more place${n > 1 ? 's' : ''}`;
    const detail = `${n} place${n > 1 ? 's' : ''} not asked: ${its.slice(0, 5).map(placeOf).join(', ')}${n > 5 ? ', …' : ''}. Something may be given otherwise there, and one run asks in ${max} such places`;
    const named = (name: string): string => `${name.slice(0, name.lastIndexOf(' in '))} in ${where}`;
    return {
      ...r, node: null, vars: [], sortPerVar: {}, scaled: false, nonlinear: false, evidence: [], encodable: { reason: 'unread-definition', detail }, status: 'not-encodable',
      requirement: r.requirement === null ? null : { ...r.requirement, qualifiedName: named(r.requirement.qualifiedName) },
      element: { ...r.element, id: `${base}@places past the budget`, qualifiedName: named(r.element.qualifiedName) },
      instance: { baseId: base, contextId: base },
    };
  })];
}

const asked = new WeakMap<Model, { rev: number; reading: Model }>();

/**
 * `model` as `verify` and its records ask it: as every check reads it, and what is said of every one of a type asked of each part that
 * has a value of its own ({@link askedOfEach}).
 */
export function askedReading(model: Model): Model {
  const made = asked.get(model);
  if (made !== undefined && made.rev === model.rev) return made.reading;
  const from = satisfiedReading(model);
  const hit = asked.get(from);
  if (hit !== undefined && hit.rev === from.rev) return hit.reading;
  const reading = askedOfEach(from);
  asked.set(from, { rev: from.rev, reading });
  // One that is handed in is this reading already.
  asked.set(reading, { rev: reading.rev, reading });
  return reading;
}
