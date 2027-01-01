/**
 * THE ACCOUNT of a worklist: which statements of the written model may bear on what is asked, and whether the rows carry each of them.
 *
 * `obligationsOf` makes the rows by one reading of the model. This is a second, cruder one, made of the written model alone: it works
 * out no value and judges nothing. For each relation that is asked it finds
 *  - the PLACES it is asked in: its owner, and each thing that is one of that owner or has one in it;
 *  - in each place the statements that may bear on it: from the features its names mean there, by what is asserted, stated, bound or
 *    redefined of them, and on by the names of these. The names are taken from the words, so a relation no row reads leads on as well.
 * Every such statement is then one of three: ASKED, a row the question reaches states it; NAMED, a refused row the question reaches
 * says that it is not read; or GIVEN WAY, a default that a nearer statement replaces. What is none of these is a {@link Flag}:
 *  - `A1` it has no row at all, or its row does not say that it is about this;
 *  - `A2` the place reads other statements than every place that has a row of the relation;
 *  - `A3` the place has a row, and that reads something else: the statement that gave way, or one of another thing;
 *  - `A4` a requirement was taken out of a set, and no other one of the set says what it says ({@link leftOutOfSets}).
 *
 * `verify` asks the places of `A2` as well (./obligations, `places`), and what `A3` finds is withheld, with the statement named
 * (./withheld). By `A1` every word that says there is such a thing is left open ({@link unsaidOf}, asked by ./bounds and ./there-is).
 * `A4` is told by scripts/account.ts alone, and changes no answer.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { drain, isDefinition, isRelationship, isUsage, refSegments, type Steps } from '@core/index';
import { resolveFullName } from './bind';
import { holdsOne } from './calculation-kinds';
import { restrictedDomainOf, sortOf, type Contract } from './contracts';
import { sameNumber } from './connected-ends';
import { isBindingEdge } from './connectors';
import { bindingEndsOf, constantText, defaultGivesWay, sharedDefinitions } from './defining-equation';
import { after, before, isSign, tokensOf, WORDS, type Token } from './expression-tokens';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import type { Apart } from './asked-back';
import { hasNoBody, idleValues, isInMetadata } from './limits-nothing';
import type { Obligation } from './obligations';
import { AGAIN, referencesFollowed } from './one-thing';
import { STEP_KINDS, writtenContext, writtenModel } from './path-values';

/* ───────────────────────────── the statements ───────────────────────────── */

/** The closed list of what an author can state. What is none of these is `unknown`, and is about everything. */
export type StatementKind =
  | 'relation' | 'value' | 'default' | 'redefinition' | 'typing' | 'link' | 'multiplicity' | 'membership' | 'declaration' | 'behaviour' | 'annotation' | 'unknown';

/** One separable thing the author wrote. An element may hold several: `attribute x : Real [2] = 5.0;` holds four. */
export interface Statement {
  kind: StatementKind;
  /** How it is written, for a count: `satisfy, with a body`. */
  form: string;
  element: ElementRecord;
}

const LINKS = /^(?:Connect|Connection|Interface|Flow|Allocate|Allocation|Binding|SuccessionFlow|ItemFlow|Message)/;
const BEHAVIOUR = /(?:Action|State|Transition|Succession|Accept|Send|Assignment|Control|Fork|Join|Merge|Decision|Event|Exhibit|Perform|Terminate|Loop|Trigger|UseCase|Include|Calculation)/;
const TYPINGS = new Set(['FeatureTyping', 'Subclassification', 'Specialization', 'Subsetting', 'ReferenceSubsetting', 'Conjugation', 'Redefinition', 'Disjoining', 'Unioning', 'Intersecting', 'Differencing', 'FeatureInverting']);
const NOTHING_SAID = new Set(['Package', 'LibraryPackage', 'NamespaceImport', 'MembershipImport', 'Membership', 'Alias', 'Comment', 'Documentation', 'TextualRepresentation']);

const isValue = (e: ElementRecord): boolean => e.attrs.value !== undefined && e.attrs.value !== null;
const isAsserted = (e: ElementRecord): boolean => e.attrs.requirementRole === 'assert';
const isRelation = (e: ElementRecord): boolean => e.eClass === 'ConstraintUsage' && e.attrs.requirementRole !== 'objective';
/** A value that is a number and names nothing. */
const isPlainNumber = (e: ElementRecord): boolean => isValue(e) && /^\s*[-+]?[\d.]+(?:[eE][-+]?\d+)?\s*(?:\[[^\]]*\])?\s*$/.test(String(e.attrs.value));
const bodyOf = (e: ElementRecord): string | undefined => (typeof e.attrs.expression === 'string' && e.attrs.expression.trim() !== '' ? e.attrs.expression : undefined);
const isOfUser = (e: ElementRecord): boolean => e.attrs.isLibrary !== true;
/** A usage, a definition, or an edge that is a thing itself: a flow, an allocation and a `satisfy` have features. */
const isThing = (e: ElementRecord): boolean => !isRelationship(e.eClass) || /^(?:Satisfy|Flow|SuccessionFlow|Allocation|Connector)$/.test(e.eClass);
const isLink = (e: ElementRecord): boolean => (e.source ?? []).length === 1 && (e.target ?? []).length === 1 && e.eClass !== 'Satisfy' && isThing(e);
const SAYS = /^(?:Constraint|Calculation)(?:Usage|Definition)$/;

const STATEMENTS = new WeakMap<Model, { rev: number; statements: Statement[] }>();
/** Every statement of `model`, each filed under its kind: what is in no list is `unknown`. */
export function statementsOf(model: Model): readonly Statement[] {
  const hit = STATEMENTS.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.statements;
  const out: Statement[] = [];
  for (const e of model.userAll()) {
    if (e.attrs.implicit === true || NOTHING_SAID.has(e.eClass)) continue;
    const add = (kind: StatementKind, form: string): void => void out.push({ kind, form, element: e });
    const owner = e.ownerId === null ? undefined : model.get(e.ownerId);
    if (TYPINGS.has(e.eClass)) {
      const f = model.get(e.source?.[0] ?? '') ?? owner;
      if (f?.attrs.implicit === true) continue;
      // `:>> x = 5.0` is one statement: the value that replaces the other.
      if (e.eClass === 'Redefinition') { if (f === undefined || !isValue(f)) add('redefinition', f === undefined || !isUsage(f.eClass) ? 'redefinition' : `redefinition of ${/^(?:Attribute|Reference)/.test(f.eClass) ? 'an attribute' : 'a part'}, no value`); }
      else if (e.eClass === 'Subsetting' || e.eClass === 'ReferenceSubsetting') add('redefinition', e.eClass === 'Subsetting' ? 'subsetting' : 'reference by ::>');
      else add('typing', e.eClass);
      continue;
    }
    if (e.eClass === 'Satisfy') { add('membership', model.children(e.id).length > 0 ? 'satisfy, with a body' : 'satisfy'); continue; }
    if (e.eClass === 'Verify') { add('membership', 'verify'); continue; }
    if (LINKS.test(e.eClass) || isBindingEdge(e)) { if (!isDefinition(e.eClass)) { add('link', isBindingEdge(e) ? 'bind' : e.eClass); continue; } }
    if (e.eClass === 'ConstraintUsage' || e.eClass === 'CalculationUsage') {
      const role = String(e.attrs.requirementRole ?? (e.eClass === 'CalculationUsage' ? 'calculation' : 'plain'));
      if (role === 'objective') add('membership', 'objective');
      else if (e.attrs.refers === true) add(role === 'assert' ? 'relation' : 'membership', `${role}, by a name`);
      else add('relation', bodyOf(e) === undefined ? `${role}, its body elsewhere` : role);
      continue;
    }
    if (e.eClass === 'Dependency' || e.eClass === 'Derive' || e.eClass === 'Refine' || e.eClass === 'Metadata' || /Metadata|Annotation/.test(e.eClass)) { add('annotation', e.eClass); continue; }
    if (e.attrs.requirementRole === 'subject') { add('membership', isValue(e) ? 'subject, with a value' : 'subject'); if (!isValue(e)) continue; }
    if (e.attrs.isVariation === true || e.attrs.isVariant === true || e.attrs.isAbstract === true) add('annotation', e.attrs.isVariation === true ? 'variation' : e.attrs.isVariant === true ? 'variant' : 'abstract');
    if (isValue(e)) add(e.attrs.defaultValue === true ? 'default' : 'value', e.eClass === 'AttributeUsage' ? 'of an attribute' : e.attrs.initialValue === true ? 'initial' : 'of a part, a reference or a parameter');
    if (e.attrs.multiplicity !== undefined) add('multiplicity', 'multiplicity');
    if (e.eClass === 'AssignmentActionUsage' || BEHAVIOUR.test(e.eClass)) { add('behaviour', e.eClass); continue; }
    if (isUsage(e.eClass) || isDefinition(e.eClass)) { if (!isValue(e)) add('declaration', e.eClass); continue; }
    if (!isRelationship(e.eClass)) add('unknown', e.eClass);
  }
  STATEMENTS.set(model, { rev: model.rev, statements: out });
  return out;
}

/* ─────────────────────────────── the things ─────────────────────────────── */

/** A value given by a path: `:>> engine.mass = 5.0;` is of the mass of the engine, wherever it is written. */
interface GivenByPath { way: readonly ElementId[]; f: ElementRecord }

/** What stands at one place: `battery` of `slow`. One that is another by its value or its end is that other one. */
interface Thing {
  readonly key: string;
  readonly up: Thing | undefined;
  /** The feature it is in what is around it, by the first one of its line of redefinitions. */
  readonly line: ElementId;
  /** What it is, the nearest first: each feature that says so, and all these specialise. */
  readonly is: readonly ElementRecord[];
  readonly given: readonly GivenByPath[];
  readonly parts: Map<ElementId, Thing | undefined>;
  facts?: Map<string, Fact[]>;
  other?: Way | 'none' | 'asked';
}

/** Where a name ends, and the statements that make it end there. */
interface Way {
  at: Thing;
  via: readonly ElementId[];
  /** The names on the way, each of which is another by a value or an end. */
  thru?: readonly Thing[];
  /** A step went into this one, which is given as something that is no name, `(left)`: which thing that is, is not told. */
  past?: ElementRecord;
  /** What a condition reads that chose the thing it goes through: what is said of these says which one that is. */
  on?: readonly Way[];
  /** What it was found by was a name alone: it is no feature of the type the name was written for. */
  byName?: true;
}

/** A statement as it holds of one thing, with all it names. */
interface Fact {
  id: ElementId;
  ends: readonly Way[];
  /** The requirement a premise is of. */
  under?: ElementId;
  /** The ends of it are one thing or one value. */
  same: boolean;
  value?: ElementRecord;
  /** It is the value of a parameter of a relation or a calculation, one of these: what says that one says it with it. */
  of?: ReadonlySet<ElementId>;
}

const EMPTY: readonly GivenByPath[] = [];

/** What the things of a package are in. */
const NOWHERE: Thing = { key: '', up: undefined, line: '', is: [], given: EMPTY, parts: new Map() };
/** A thing may have one of its own kind, `part next : Node`: it is followed into two of them. */
function isTooDeep(at: Thing, line: ElementId): boolean {
  let n = 0;
  for (let t: Thing | undefined = at; t !== undefined; t = t.up) if (t.line === line) n++;
  return n > 2;
}

class Things {
  private readonly line = new Map<ElementId, ElementId>();
  private readonly roots = new Map<ElementId, Thing>();
  private readonly generals = new Map<ElementId, readonly ElementRecord[]>();
  private readonly members = new Map<ElementId, ReadonlyMap<ElementId, ElementRecord[]>>();
  private readonly byPath = new Map<ElementId, { f: ElementRecord; chain: string }[]>();
  private readonly names = new Map<ElementId, readonly [ReadonlyMap<string, ElementId>, ReadonlyMap<string, ElementId>]>();
  private readonly subsets = new Map<ElementId, ElementRecord[]>();
  /** The same by `::>`: that one leads on by itself ({@link follow}). */
  private readonly references = new Map<ElementId, ElementRecord[]>();
  private readonly told = new Map<string, readonly Way[]>();
  private everywhere: Map<string, Fact[]> | undefined;
  /** What is one of an element, by any way: a special, a usage, a `satisfy`, a clause that names it. */
  readonly specials = new Map<ElementId, ElementRecord[]>();
  /** Texts with a name that names nothing here. */
  readonly unfollowed = new Set<string>();

  constructor(readonly model: Model) {
    const users = model.userAll();
    for (const e of users) {
      if (e.eClass === 'Redefinition') {
        const f = model.get(e.source?.[0] ?? '');
        if (f === undefined) continue;
        if (typeof e.attrs.chain === 'string' && f.ownerId !== null) push(this.byPath, f.ownerId, { f, chain: e.attrs.chain });
        for (const t of e.target ?? []) if (model.get(t) !== undefined && isOfUser(model.require(t))) this.join(f.id, t);
      } else if (e.eClass === 'Subsetting' || e.eClass === 'ReferenceSubsetting') {
        const f = model.get(e.source?.[0] ?? '');
        if (f !== undefined && isUsage(f.eClass) && f.attrs.isEnd !== true) for (const t of e.target ?? []) push(e.eClass === 'Subsetting' ? this.subsets : this.references, t, f);
      }
    }
    for (const e of users) {
      if (!isThing(e)) continue;
      const above = this.generalsOf(e).slice(1);
      for (const g of above) push(this.specials, g.id, e);
      if (e.ownerId !== null && isUsage(e.eClass)) this.joinByName(e);
    }
  }

  lineOf(id: ElementId): ElementId {
    let r = id;
    for (let up = this.line.get(r); up !== undefined && up !== r; up = this.line.get(r)) r = up;
    if (r !== id) this.line.set(id, r);
    return r;
  }
  private join(a: ElementId, b: ElementId): void {
    const [x, y] = [this.lineOf(a), this.lineOf(b)];
    if (x !== y) this.line.set(x, y);
  }
  /** What takes the place of an inherited feature and says so by no `:>>`: one of its name, and a parameter by its position. */
  private joinByName(f: ElementRecord): void {
    if (redefinedClosure(this.model, f).length > 0) return;
    const owner = this.model.get(f.ownerId!);
    if (owner === undefined || !(isUsage(owner.eClass) || isDefinition(owner.eClass)) || owner.eClass.endsWith('Package')) return;
    const isParameter = f.attrs.direction !== undefined && f.attrs.requirementRole === undefined;
    const at = isParameter ? this.model.children(owner.id).filter((c) => c.attrs.direction !== undefined).indexOf(f) : -1;
    for (const g of this.generalsOf(owner).slice(1)) {
      const kids = this.model.children(g.id).filter((c) => isUsage(c.eClass) && c.id !== f.id);
      const named = f.declaredName === undefined ? undefined : kids.find((c) => effectiveNameOf(this.model, c) === f.declaredName);
      const inPlace = named ?? (isParameter ? kids.filter((c) => c.attrs.direction !== undefined)[at] : f.attrs.requirementRole === 'subject' ? kids.find((c) => c.attrs.requirementRole === 'subject') : undefined);
      if (inPlace !== undefined && isOfUser(inPlace)) this.join(f.id, inPlace.id);
    }
  }

  /** `e` and all it is one of, of the user's own: by its typings, by what a `satisfy` satisfies and what a clause names. */
  generalsOf(e: ElementRecord): readonly ElementRecord[] {
    let hit = this.generals.get(e.id);
    if (hit === undefined) {
      const { model } = this;
      const named = e.eClass === 'Satisfy' ? (e.target ?? []).flatMap((t) => model.get(t) ?? [])
        : e.attrs.refers === true && e.declaredName !== undefined ? [resolveFullName(model, e.declaredName, e.ownerId, { exclude: e.id })].flatMap((x) => x ?? [])
        // The type of a flow or an allocation is a name in the model, and no edge.
        : isRelationship(e.eClass) && typeof e.attrs.definedBy === 'string' ? [resolveFullName(model, e.attrs.definedBy, e.ownerId)].flatMap((x) => x ?? []) : [];
      hit = [...new Map([e, ...generalizationsOf(model, e.id), ...named.flatMap((n) => [n, ...generalizationsOf(model, n.id)])].map((g) => [g.id, g])).values()].filter(isOfUser);
      this.generals.set(e.id, hit);
    }
    return hit;
  }
  private typesOf(els: readonly ElementRecord[]): ElementRecord[] {
    return [...new Map(els.flatMap((e) => this.generalsOf(e)).map((g) => [g.id, g])).values()];
  }

  private membersOf(owner: ElementId): ReadonlyMap<ElementId, ElementRecord[]> {
    let hit = this.members.get(owner);
    if (hit === undefined) {
      const byPath = new Set((this.byPath.get(owner) ?? []).map((g) => g.f.id));
      const lines = new Map<ElementId, ElementRecord[]>();
      for (const c of this.model.children(owner)) if (isOfUser(c) && isThing(c) && !byPath.has(c.id)) push(lines, this.lineOf(c.id), c);
      this.members.set(owner, (hit = lines));
    }
    return hit;
  }

  /** The line a name means in `is`: what has it as its name, the nearest first, or else what redefines one of that name. */
  lineNamed(is: readonly ElementRecord[], name: string): ElementId | undefined {
    for (const old of [0, 1] as const) for (const t of is) {
      let names = this.names.get(t.id);
      if (names === undefined) {
        const [now, was] = [new Map<string, ElementId>(), new Map<string, ElementId>()];
        const put = (to: Map<string, ElementId>, n: string | undefined, c: ElementRecord): void => { if (n !== undefined && !to.has(n)) to.set(n, this.lineOf(c.id)); };
        for (const [, cs] of this.membersOf(t.id)) for (const c of cs) {
          put(now, effectiveNameOf(this.model, c), c);
          put(now, c.declaredShortName, c);
          for (const g of redefinedClosure(this.model, c)) put(was, g.declaredName, c);
        }
        this.names.set(t.id, (names = [now, was]));
      }
      const hit = names[old].get(name);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }

  private givenBy(is: readonly ElementRecord[]): readonly GivenByPath[] {
    const out: GivenByPath[] = [];
    for (const t of is) for (const { f, chain } of this.byPath.get(t.id) ?? []) {
      const way: ElementId[] = [];
      let at = is;
      for (const seg of refSegments(chain)) {
        const line = this.lineNamed(at, seg);
        if (line === undefined) break;
        way.push(line);
        at = this.typesOf(at.flatMap((x) => this.membersOf(x.id).get(line) ?? []));
      }
      if (way.length === refSegments(chain).length) out.push({ way, f });
    }
    return out.length === 0 ? EMPTY : out;
  }

  private make(key: string, up: Thing | undefined, line: ElementId, found: readonly ElementRecord[], given: readonly GivenByPath[]): Thing {
    const is = this.typesOf(found);
    const own = this.givenBy(is);
    return { key, up, line, is, given: given.length === 0 ? own : [...given, ...own], parts: new Map() };
  }

  /** What `at` has for the feature `line`, as it is written: no value and no end is followed. */
  step(at: Thing, line: ElementId): Thing | undefined {
    if (at.parts.has(line)) return at.parts.get(line);
    if (isTooDeep(at, line)) { this.unfollowed.add(`${line} in itself`); at.parts.set(line, undefined); return undefined; }
    const here = at.given.filter((g) => g.way[0] === line);
    const found = [...here.flatMap((g) => (g.way.length === 1 ? [g.f] : [])), ...at.is.flatMap((t) => this.membersOf(t.id).get(line) ?? [])];
    const part = found.length === 0 ? undefined : this.make(`${at.key}/${line}`, at, line, found, here.flatMap((g) => (g.way.length > 1 ? [{ way: g.way.slice(1), f: g.f }] : [])));
    at.parts.set(line, part);
    return part;
  }

  /** `at`, and all that is in it; nothing where that is more than `most`. */
  allIn(at: Thing, most: number): readonly Thing[] | undefined {
    const out = [at];
    for (const x of out) {
      const lines = new Set([...x.given.map((g) => g.way[0]!), ...x.is.flatMap((t) => [...this.membersOf(t.id).keys()])]);
      for (const line of lines) {
        const part = this.step(x, line);
        if (part === undefined || part.is.some((e) => isRelation(e) || e.eClass === 'Satisfy' || isDefinition(e.eClass))) continue;
        if (out.push(part) > most) return undefined;
      }
    }
    return out;
  }

  /** The thing the element `el` is, in what it is written in. */
  thingOf(el: ElementRecord): Thing | undefined {
    const hit = this.roots.get(el.id);
    if (hit !== undefined) return hit;
    const owner = el.ownerId === null ? undefined : this.model.get(el.ownerId);
    let thing: Thing | undefined;
    if (owner === undefined || owner.eClass.endsWith('Package')) thing = this.make(this.lineOf(el.id), undefined, this.lineOf(el.id), [el], EMPTY);
    else {
      const around = this.thingOf(owner);
      const path = this.byPath.get(owner.id)?.find((g) => g.f.id === el.id);
      const way = path === undefined ? [this.lineOf(el.id)] : around?.given.find((g) => g.f.id === el.id)?.way;
      thing = way === undefined ? undefined : way.reduce<Thing | undefined>((t, l) => (t === undefined ? undefined : this.step(t, l)), around);
    }
    if (thing !== undefined) this.roots.set(el.id, thing);
    return thing;
  }

  /** The element `h`, named by something that stands in `at`: what `at`, or what is around it, has for it. */
  private seenFrom(at: Thing, h: ElementRecord): Way | undefined {
    for (let t: Thing | undefined = at; t !== undefined; t = t.up) {
      const has = new Set(t.is.map((x) => x.id));
      const way: ElementId[] = [];
      for (let x: ElementRecord | undefined = h; x !== undefined; x = x.ownerId === null ? undefined : this.model.get(x.ownerId)) {
        if (!has.has(x.id)) { way.unshift(this.lineOf(x.id)); continue; }
        // What is said in one that is another, by its type or in its body, is said of that other one, where that has it. A subject is asked
        // for by the names it has in the requirement, whatever satisfies that.
        const there = t.is.some((x) => x.attrs.requirementRole === 'subject') ? { at: t, via: [] } : this.follow({ at: t, via: [] });
        return (there.at === t ? undefined : this.go(there, way)) ?? this.go({ at: t, via: [] }, way);
      }
    }
    // From the outermost thing in, through each reference on the way.
    const lines: ElementId[] = [];
    let from = this.thingOf(h);
    for (; from?.up !== undefined; from = from.up) lines.unshift(from.line);
    return from === undefined ? undefined : this.go(this.follow({ at: from, via: [] }), lines);
  }

  private go(from: Way, lines: readonly ElementId[]): Way | undefined {
    let way: Way | undefined = from;
    for (const line of lines) way = way === undefined ? undefined : this.into(way, line);
    return way;
  }
  /** One step on from `way`: into what the thing there is, where it is another. */
  private into(way: Way, line: ElementId): Way | undefined {
    const next = this.step(way.at, line);
    if (next === undefined) return undefined;
    this.follow({ at: way.at, via: [] });
    const past = way.past ?? (way.at.other === 'none' ? unnamedValue(way.at) : undefined);
    return this.follow({ ...way, at: next, ...(past === undefined ? {} : { past }) });
  }
  private byName(way: Way, name: string): Way | undefined {
    const line = this.lineNamed(way.at.is, name);
    return line === undefined ? undefined : this.into(way, line);
  }

  /** `way`, or where the thing it ends at is another: by a plain name as its value, by `::>`, by an end, as the subject of a `satisfy`. */
  private follow(way: Way): Way {
    const { at } = way;
    if (at.other === undefined) {
      at.other = 'asked';
      at.other = this.otherOf(at) ?? 'none';
    }
    if (at.other === 'none' || at.other === 'asked') return way;
    const past = way.past ?? at.other.past;
    const on = [...(way.on ?? []), ...(at.other.on ?? [])];
    return { at: at.other.at, via: [...way.via, ...at.other.via], thru: [...(way.thru ?? []), at, ...(at.other.thru ?? [])], ...(past === undefined ? {} : { past }), ...(on.length === 0 ? {} : { on }), ...(way.byName ?? at.other.byName ? { byName: true } : {}) };
  }

  private otherOf(at: Thing): Way | undefined {
    const up = at.up ?? NOWHERE;
    const as = (id: ElementId, way: Way | undefined): Way | undefined => (way === undefined || way.at === at ? undefined : { ...way, via: [id, ...way.via] });
    const said = at.is.find((f) => isValue(f) && isUsage(f.eClass));
    if (said !== undefined && /^(?:Part|Item|Port|Reference|Occurrence|Individual)Usage$/.test(said.eClass) && typeof said.attrs.value === 'string') {
      const way = this.named(said.attrs.value, said, up);
      // One that a condition chooses, `if amp > 2.0 ? lamp else two`: the condition and the statements with its numbers say which one that is.
      const chosen = Object.entries(said.attrs.chosenOn ?? {});
      const on = [...new Set(chosen.map(([, name]) => String(name)))].map((name) => this.named(name, said, up));
      if (way === undefined || on.includes(undefined)) return undefined;
      return as(said.id, chosen.length === 0 ? way : { ...way, via: [...at.is.filter(isValue).map((f) => f.id), ...chosen.map(([id]) => id).filter((id) => this.model.has(id)), ...way.via], on: [...(way.on ?? []), ...on.filter((w) => w !== undefined)] });
    }
    for (const f of at.is) {
      const edge = this.model.relationshipsFrom(f.id).find((r) => r.eClass === 'ReferenceSubsetting');
      const to = this.model.get(edge?.target?.[0] ?? '');
      if (to !== undefined && isOfUser(to)) return as(edge!.id, typeof edge!.attrs.chain === 'string' ? this.named(edge!.attrs.chain, f, up) : this.seenFrom(up, to));
    }
    // The end of a connection is what it connects.
    const joined = up.is.find(isLink);
    if (joined !== undefined && at.is.some((f) => f.attrs.isEnd === true)) {
      const ends = [...new Set(up.is.flatMap((t) => this.model.children(t.id)).filter((c) => c.attrs.isEnd === true).map((c) => this.lineOf(c.id)))];
      const i = [joined.attrs.sourceEndName, joined.attrs.targetEndName].findIndex((n) => typeof n === 'string' && this.lineNamed(up.is, n) === at.line);
      const side = i >= 0 ? i : ends.indexOf(at.line);
      if (side === 0 || side === 1) return as(joined.id, this.endOf(joined, side, up.up ?? up));
      return undefined;
    }
    // The subject of a requirement is what satisfies it, and of one in another requirement, where it says no more, that one's.
    if (at.is.some((f) => f.attrs.requirementRole === 'subject')) {
      const satisfy = up.is.find((e) => e.eClass === 'Satisfy');
      if (satisfy !== undefined) return as(satisfy.id, (satisfy.source ?? []).length > 0 ? this.endOf(satisfy, 0, up.up) : up.up === undefined ? undefined : { at: up.up, via: [] });
      const around = up.up?.is.flatMap((t) => this.model.children(t.id)).find((c) => c.attrs.requirementRole === 'subject');
      if (around !== undefined && up.up !== undefined && this.lineOf(around.id) !== at.line) return this.into({ at: up.up, via: [] }, this.lineOf(around.id));
    }
    return undefined;
  }

  /** What the end `side` of the edge `e`, which stands in `at`, names. */
  private endOf(e: ElementRecord, side: number, at: Thing | undefined): Way | undefined {
    const chain = side === 0 ? e.attrs.sourceChain : e.attrs.targetChain;
    const from = at ?? this.thingOf(e);
    if (typeof chain === 'string' && from !== undefined) {
      const way = this.named(chain, e, from);
      if (way !== undefined) return way;
    }
    const to = this.model.get((side === 0 ? e.source : e.target)?.[0] ?? '');
    if (to === undefined) return undefined;
    return from === undefined ? this.go({ at: this.thingOf(to)!, via: [] }, []) : this.seenFrom(from, to);
  }

  /** What `name` means in the words of `el`, which stands in `at`. */
  named(name: string, el: ElementRecord, at: Thing): Way | undefined {
    if (!/^[\s\w.:$'\\-]|'/.test(name)) return undefined;
    const tokens = tokensOf(name.trim());
    if (tokens.length !== 1 || tokens[0]!.is !== 'name') return undefined;
    // The qualified name before the first dot, then the steps.
    const dots = name.trim().replace(/'(?:\\.|[^'\\])*'/g, (q) => '_'.repeat(q.length));
    const cut = dots.indexOf('.');
    const head = cut < 0 ? name.trim() : name.trim().slice(0, cut);
    const rest = cut < 0 ? [] : refSegments(name.trim().slice(cut + 1));
    const { model } = this;
    const meant = (scope: ElementId | null): ElementRecord | undefined => resolveFullName(model, head, scope, { exclude: el.id });
    let h = (model.children(el.id).length > 0 ? meant(el.id) : undefined) ?? meant(el.ownerId);
    // `attribute m = m;` in a part of what has an m: the other one.
    if (h !== undefined && this.lineOf(h.id) === this.lineOf(el.id) && isValue(el) && el.ownerId !== null) h = meant(model.get(el.ownerId)?.ownerId ?? null) ?? h;
    if (h === undefined || !isOfUser(h)) return undefined;
    let way = this.seenFrom(at, h);
    // A `satisfy` by what is not of the subject's type: the names are all there is.
    for (const seg of rest) {
      if (way === undefined) return undefined;
      const line = this.lineNamed(way.at.is, seg);
      way = line === undefined ? undefined : this.into(way, line);
    }
    return way;
  }

  /** Each thing `way` ends at: one given as a list of names, `(w1, w2)`, is each of these. */
  private each(way: Way): Way[] {
    const said = way.at.other === 'none' ? unnamedValue(way.at) : undefined;
    const text = String(said?.attrs.value ?? '').trim();
    if (said === undefined || !text.startsWith('(') || !text.endsWith(')')) return [way];
    const ways = text.slice(1, -1).split(',').map((n) => this.named(n, said, way.at.up ?? NOWHERE));
    return ways.every((w) => w !== undefined) ? ways.map((w) => ({ ...w, via: [...way.via, said.id, ...w.via] })) : [way];
  }
  /** What `name` means: more than one, where a step on its way is given as a list. */
  private namedEach(name: string, el: ElementRecord, at: Thing): Way[] {
    const way = this.named(name, el, at);
    if (way?.past === undefined) return way === undefined ? [] : [way];
    const segs = refSegments(name);
    for (let k = segs.length - 1; k > 0 && !name.includes('::') && !name.includes("'"); k--) {
      const list = this.named(segs.slice(0, k).join('.'), el, at);
      if (list === undefined || list.past !== undefined) continue;
      const all = this.each(list).map((w) => this.steps(w, segs.slice(k)));
      return all.every((w) => w !== undefined && w.past === undefined) ? all.filter((w) => w !== undefined) : [way];
    }
    return [way];
  }
  private steps(way: Way, names: readonly string[]): Way | undefined {
    return names.reduce<Way | undefined>((x, n) => (x === undefined ? undefined : this.byName(x, n)), way);
  }

  /** All that the words `text` of `el`, standing in `at`, name; those of a calculation or a constraint that is called with them. */
  private read(text: string, el: ElementRecord, at: Thing, on: ReadonlySet<ElementId>): Way[] {
    const tokens = tokensOf(text);
    const items = new Map<string, readonly Way[]>();
    const out: Way[] = [];
    const listBefore = (i: number): Way[] => {
      const from = before(tokens, before(tokens, i));
      const t: Token | undefined = tokens[from];
      return t?.is === 'name' ? this.namedEach(t.text, el, at).flatMap((w) => this.each(w)) : [];
    };
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.is !== 'name' || WORDS.has(t.text)) continue;
      const next = after(tokens, i);
      const last = before(tokens, i);
      if (tokens[last]?.text === 'in' && tokens[last]?.is === 'name') {
        // `forAll { in w : Wheel; … }`: w is one of the list before it.
        let open = last;
        while (open >= 0 && !isSign(tokens[open], '{')) open--;
        const applied = before(tokens, open);
        items.set(t.text, listBefore(applied));
        continue;
      }
      if (t.text === 'in' || (isSign(tokens[next], '=') && !isSign(tokens[last], '='))) continue;
      const called = isSign(tokens[next], '(') || isSign(tokens[last], '->');
      const segs = refSegments(t.text);
      const item = items.get(segs[0]!);
      if (item !== undefined && !t.text.includes('::')) {
        for (const w of item) { const way = this.steps(w, segs.slice(1)); if (way !== undefined) out.push(way); }
        continue;
      }
      const [way, ...others] = this.namedEach(t.text, el, at);
      if (way === undefined) {
        const h = resolveFullName(this.model, t.text, el.ownerId);
        if (!called && (h === undefined || isOfUser(h)) && tokens[last]?.text !== ':') this.unfollowed.add(`${el.id} ${t.text}`);
        continue;
      }
      out.push(way, ...others);
      if (others.length > 0) continue;
      const body = way.at.is.filter((g) => SAYS.test(g.eClass) && !on.has(g.id));
      if (body.length === 0) continue;
      const said = this.saidBy(way.at, body, new Set([...on, ...body.map((g) => g.id)]));
      const isOwn = (w: Way): boolean => w.at.key.startsWith(`${way.at.key}/`);
      // Its parameters, and what it gives back.
      const given = body.flatMap((g) => this.model.children(g.id)).filter((c) => isUsage(c.eClass) && c.attrs.value !== undefined).map((c) => this.step(way.at, this.lineOf(c.id)));
      out[out.length - 1] = { ...way, thru: [...(way.thru ?? []), ...said.filter(isOwn).map((w) => w.at), ...given.filter((x) => x !== undefined)] };
      out.push(...said.filter((w) => !isOwn(w)));
    }
    return out;
  }
  /** What the bodies `els` of the relation `at` name. */
  private saidBy(at: Thing, els: readonly ElementRecord[], on: ReadonlySet<ElementId>): Way[] {
    return els.flatMap((g) => [
      ...(bodyOf(g) === undefined ? [] : this.read(bodyOf(g)!, g, at, on)),
      ...this.model.children(g.id).filter((c) => isUsage(c.eClass) && typeof c.attrs.value === 'string').flatMap((c) => this.read(String(c.attrs.value), c, at, on)),
    ]);
  }

  /** All that the relation `el`, a constraint or a calculation that stands in `at`, names: in its own words and in those it takes over. */
  namesIn(el: ElementRecord, at: Thing): readonly Way[] {
    const key = `${at.key} ${el.id}`;
    let hit = this.told.get(key);
    if (hit === undefined) {
      const own = this.step(at, this.lineOf(el.id));
      const bodies = (own?.is ?? this.generalsOf(el)).filter((g) => SAYS.test(g.eClass));
      hit = own === undefined ? this.read(bodyOf(el) ?? '', el, at, new Set([el.id])) : this.saidBy(own, bodies, new Set(bodies.map((b) => b.id)));
      this.told.set(key, hit);
    }
    return hit;
  }

  /* ── what holds of a thing ── */

  private factsIn(els: readonly ElementRecord[], at: Thing, out: Fact[], depth: number): void {
    const relation = at.is.some((g) => SAYS.test(g.eClass)) ? new Set(at.is.map((g) => g.id)) : undefined;
    const put = (id: ElementId, ends: readonly Way[], more: Partial<Fact> = {}): void => void (ends.length > 0 && out.push({ id, ends, same: false, ...(relation === undefined ? {} : { of: relation }), ...more }));
    for (const t of els) {
      for (const c of this.model.children(t.id)) {
        if (!isOfUser(c)) continue;
        if (isBindingEdge(c) || isLink(c)) {
          // A link says which thing each of its ends is. That says something of a value only where the ends are values.
          const ends = [0, 1].flatMap((side) => this.endOf(c, side, at) ?? []);
          if (isBindingEdge(c) || ends.some((w) => w.at.is[0]?.eClass === 'AttributeUsage')) put(c.id, ends, { same: isBindingEdge(c) });
          if (isBindingEdge(c)) continue;
        }
        if (!isThing(c) || isDefinition(c.eClass) || c.eClass === 'Satisfy') continue;
        if (isRelation(c)) {
          if (isAsserted(c)) put(c.id, this.namesIn(c, at));
          else if (c.attrs.requirementRole === 'assume' || c.attrs.requirementRole === 'require') put(c.id, this.namesIn(c, at), { under: t.id });
          continue;
        }
        const its = this.byPath.get(t.id)?.some((g) => g.f.id === c.id) === true ? this.thingByWay(at, c) : this.step(at, this.lineOf(c.id));
        if (its === undefined) continue;
        // The row of a calculation is the one of its result.
        if (c.eClass === 'CalculationUsage') { put(c.id, [{ at: its, via: [] }, ...this.namesIn(c, at)], { of: this.partsOf(its) }); continue; }
        const meant = this.follow({ at: its, via: [] });
        // One that is another by its value says which one that is, and nothing more.
        if (isValue(c) && !meant.via.includes(c.id)) {
          const names = typeof c.attrs.value === 'string' ? this.read(c.attrs.value, c, at, new Set([c.id])) : [];
          put(c.id, [{ at: its, via: [] }, ...names], { value: c, same: names.length === 1 && names[0]!.at !== its });
        }
        const isAnother = meant.at !== its || isLink(c);
        // What is in it may be about what is around it: by its own words, or by a reference it gives a value to.
        if (depth < 4 && (isAnother || this.model.children(c.id).length > 0)) this.factsIn(its.is, its, out, depth + 1);
      }
    }
  }
  private partsOf = (at: Thing): ReadonlySet<ElementId> => new Set(at.is.flatMap((g) => [g.id, ...this.model.children(g.id).map((c) => c.id)]));
  private thingByWay(at: Thing, f: ElementRecord): Thing | undefined {
    const way = at.given.find((g) => g.f.id === f.id)?.way;
    return way?.reduce<Thing | undefined>((t, l) => (t === undefined ? undefined : this.step(t, l)), at);
  }

  private factsOf(at: Thing): ReadonlyMap<string, readonly Fact[]> {
    if (at.facts === undefined) {
      const all: Fact[] = [];
      this.factsIn(at.is, at, all, 0);
      at.facts = byEnd(all);
    }
    return at.facts;
  }
  /** Does all that the statement `id` of `at` names stand in `at`? Not where it is not found there, or a name of it leads on to nothing. */
  isWithin(at: Thing, id: ElementId): boolean {
    const its = this.model.get(id);
    // The copy that a binding's end makes of a feature: it stands in `at`, and says nothing.
    if (its !== undefined && its.attrs.implicit === true && isUsage(its.eClass) && its.attrs.value === undefined) return true;
    const ends = [...this.factsOf(at).values()].flat().filter((f) => f.id === id).flatMap((f) => f.ends);
    return ends.length > 0 && ends.every((w) => w.past === undefined && w.at.key.startsWith(`${at.key}/`)) && ![...this.unfollowed].some((x) => x.startsWith(`${id} `));
  }
  /** What is said in a package, or in another thing, by the full name of what it is about. */
  private factsAnywhere(): ReadonlyMap<string, readonly Fact[]> {
    if (this.everywhere === undefined) {
      const all: Fact[] = [];
      for (const e of this.model.userAll()) {
        const owner = e.ownerId === null ? undefined : this.model.get(e.ownerId);
        if (!(owner === undefined || owner.eClass.endsWith('Package'))) continue;
        if (e.eClass.endsWith('Package')) continue;
        if (isBindingEdge(e)) { all.push({ id: e.id, ends: [0, 1].flatMap((side) => this.endOf(e, side, undefined) ?? []), same: true }); continue; }
        if (!isThing(e) || e.eClass === 'Satisfy') continue;
        const its = this.thingOf(e);
        if (its === undefined) continue;
        if (isRelation(e)) { if (isAsserted(e)) all.push({ id: e.id, ends: this.saidBy(its, its.is.filter((g) => bodyOf(g) !== undefined || g.id === e.id), new Set(its.is.map((g) => g.id))), same: false }); continue; }
        if (e.eClass === 'CalculationUsage') { all.push({ id: e.id, ends: [{ at: its, via: [] }, ...this.saidBy(its, its.is, new Set(its.is.map((g) => g.id)))], same: false, of: this.partsOf(its) }); continue; }
        if (isValue(e) && !this.follow({ at: its, via: [] }).via.includes(e.id)) all.push({ id: e.id, ends: [{ at: its, via: [] }, ...(typeof e.attrs.value === 'string' ? this.read(e.attrs.value, e, its, new Set([e.id])) : [])], same: typeof e.attrs.value === 'string', value: e });
        if (isLink(e) || this.follow({ at: its, via: [] }).at !== its) { this.factsIn(its.is, its, all, 0); continue; }
        // And what one part says of another, by a reference to that or by its name. A value is said of what has it alone.
        if (STEP_KINDS.has(e.eClass)) for (const f of new Set([...this.factsOf(its).values()].flat())) if ((f.value === undefined ? f.ends : f.ends.slice(0, 1)).some((w) => w.at !== its && !w.at.key.startsWith(`${its.key}/`))) all.push(f);
      }
      this.everywhere = byEnd(all);
    }
    return this.everywhere;
  }

  /** What is said of `c`: by what it is in, and by what `place` is in, where the question is asked. */
  factsAbout(c: Thing, place: Thing): Fact[] {
    const out = new Map<string, Fact>();
    const add = (f: Fact): void => void out.set([f.id, ...f.ends.map((w) => w.at.key)].join(' '), f);
    this.factsAnywhere().get(c.key)?.forEach(add);
    for (const from of [c.up, place]) for (let t = from; t !== undefined; t = t.up) this.factsOf(t).get(c.key)?.forEach(add);
    return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * The other names of `c` where it is one of another feature, `part b1 :> ba` or `part w1 : W { ref part :>> r :> b; }`, or that one is
   * one of it. `isIt`: what is said of that one is said of `c`; of one of many it is not.
   */
  alsoIs(c: Thing): { at: Thing; isIt: boolean }[] {
    const { up } = c;
    const out: { at: Thing; isIt: boolean }[] = [];
    const isBeside = (f: ElementRecord): boolean => up?.is.some((x) => x.id === f.ownerId) === true;
    const isOne = (t: Thing): boolean => t.is.every((x) => !isUsage(x.eClass) || holdsOne(this.model, x));
    const has = (f: ElementRecord, isIt: (at: Thing) => boolean): void => {
      if (this.lineOf(f.id) === c.line) return;
      const beside = isBeside(f) ? this.step(up!, this.lineOf(f.id)) : undefined;
      for (const at of isBeside(f) ? (beside === undefined ? [] : [beside]) : this.placesOf(f)) out.push({ at, isIt: isIt(at) });
    };
    const one = isOne(c);
    for (const f of c.is) {
      for (const s of this.subsets.get(f.id) ?? []) has(s, () => one);
      for (const s of this.references.get(f.id) ?? []) if (!isBeside(s)) has(s, () => one);
      if (this.lineOf(f.id) !== c.line) continue;
      for (const r of this.model.relationshipsFrom(f.id)) if (r.eClass === 'Subsetting' || r.eClass === 'ReferenceSubsetting') for (const g of r.target ?? []) { const t = this.model.get(g); if (t !== undefined) has(t, (at) => isBeside(t) || isOne(at)); }
    }
    return out;
  }

  /** Where the feature `f` is: in the thing it is written in, and where that is a type in each there is of it. */
  private placesOf(f: ElementRecord): readonly Thing[] {
    const at = this.thingOf(f);
    if (at === undefined) return [];
    const way: ElementId[] = [];
    let root = at;
    for (; root.up !== undefined; root = root.up) way.unshift(root.line);
    const type = root.is.find((x) => x.id === root.line || this.lineOf(x.id) === root.line);
    if (type === undefined || !isDefinition(type.eClass)) return [at];
    return (this.specials.get(type.id) ?? []).filter((e) => isUsage(e.eClass)).flatMap((e) => { const t = this.thingOf(e); const there = t === undefined ? undefined : way.reduce<Thing | undefined>((x, line) => (x === undefined ? undefined : this.step(x, line)), t); return there === undefined ? [] : [there]; });
  }
}

function push<K, V>(to: Map<K, V[]>, key: K, x: V): void {
  const list = to.get(key);
  if (list) list.push(x);
  else to.set(key, [x]);
}
function byEnd(facts: readonly Fact[]): Map<string, Fact[]> {
  const out = new Map<string, Fact[]>();
  for (const f of facts) for (const key of new Set(f.ends.map((w) => w.at.key))) push(out, key, f);
  return out;
}
/** What `at` is given as, where that is something no name says. */
function unnamedValue(at: Thing): ElementRecord | undefined {
  const said = at.is.find((f) => isValue(f) && isUsage(f.eClass));
  return said !== undefined && typeof said.attrs.value === 'string' && said.eClass !== 'AttributeUsage' ? said : undefined;
}

/* ────────────────────────── what bears on a question ────────────────────── */

/** One statement about a thing, and the things it leads to. */
interface Said {
  id: ElementId;
  to: readonly string[];
  /** It is said with one of these: the value of a parameter with the relation that has it. */
  of?: ReadonlySet<ElementId>;
  /** The value it gives to the first of them. */
  value?: ElementRecord;
}

/** The statements that may bear on a relation in one place. */
export interface Bearing {
  /** Each as it stands: a fact of the place, or a premise of what is asked. */
  facts: ReadonlySet<ElementId>;
  /** Those that say which thing a name is: a reference, an end, a `satisfy`. A row that lands on the right thing has read them. */
  via: ReadonlySet<ElementId>;
  /** A default in whose place a nearer statement stands, by that one. */
  givenWay: ReadonlyMap<ElementId, ElementId>;
  /** A default beside a binding: either may stand. */
  either: ReadonlySet<ElementId>;
  /** A name goes into something given as no name. */
  past: ReadonlySet<ElementId>;
  /** The assumptions among them. */
  premises: ReadonlySet<ElementId>;
  /** The elements that say what the things are that it is about, and what these are in. */
  about: ReadonlySet<ElementId>;
  /** What the names of the relation are, in their order. */
  names: readonly string[];
  /** What is said of each thing, without the values that only give a name to what nothing else speaks of ({@link withoutNames}). */
  said: ReadonlyMap<string, readonly Said[]>;
}

const isAsking = (e: ElementRecord): boolean => /^(?:Satisfy|(?:Requirement|Concern|Viewpoint)(?:Usage|Definition))$/.test(e.eClass);

/** What bears on the relation `asked` in `place`, or, where `asked` is a list of things in it, on each of these. */
const BEARINGS = new WeakMap<Things, Map<string, Bearing>>();
function bearing(things: Things, asked: ElementRecord | readonly Thing[], place: Thing, set: boolean): Bearing {
  const relation = 'eClass' in asked ? asked : undefined;
  const cacheKey = relation === undefined ? undefined : `${relation.id}\u0000${place.key}\u0000${set ? '1' : '0'}`;
  if (cacheKey !== undefined) {
    let cache = BEARINGS.get(things);
    if (cache === undefined) BEARINGS.set(things, (cache = new Map()));
    const hit = cache.get(cacheKey);
    if (hit !== undefined) return hit;
    const built = bearingUncached(things, asked, place, set);
    cache.set(cacheKey, built);
    return built;
  }
  return bearingUncached(things, asked, place, set);
}

function bearingUncached(things: Things, asked: ElementRecord | readonly Thing[], place: Thing, set: boolean): Bearing {
  const relation = 'eClass' in asked ? asked : undefined;
  const facts = new Set<ElementId>();
  const via = new Set<ElementId>();
  const givenWay = new Map<ElementId, ElementId>();
  const either = new Set<ElementId>();
  const past = new Set<ElementId>();
  const premises = new Set<ElementId>();
  const about = new Set<ElementId>(relation === undefined ? [] : [relation.id]);
  const seen = new Set<string>();
  const isAbout = (at: Thing | undefined): void => { for (let t = at; t !== undefined && !seen.has(t.key); t = t.up) { seen.add(t.key); for (const x of t.is) about.add(x.id); } };
  isAbout(place);
  if (relation !== undefined) isAbout(things.step(place, things.lineOf(relation.id)));
  const said = new Map<string, Said[]>();
  const queue: Thing[] = [];
  const reach = (w: Way): string => {
    for (const v of w.via) via.add(v);
    if (w.past !== undefined) past.add(w.past.id);
    isAbout(w.at);
    w.thru?.forEach(isAbout);
    if (!said.has(w.at.key)) { said.set(w.at.key, []); queue.push(w.at); }
    for (const x of w.on ?? []) said.get(w.at.key)!.push({ id: '', to: [reach(x)] });
    return w.at.key;
  };
  // A question is asked under all that is assumed: what is assumed of another thing may be what makes it hold.
  // And so is one in another requirement: under what that one assumes as well.
  const askedBy = [place];
  for (let t = place.up; t !== undefined && askedBy.at(-1)!.is.some(isAsking) && t.is.some(isAsking); t = t.up) askedBy.push(t);
  const assumed = askedBy.flatMap((at) => at.is.flatMap((x) => things.model.children(x.id)).filter((x) => x.attrs.requirementRole === 'assume' && isRelation(x) && x.id !== relation?.id).map((x) => ({ x, at })));
  for (const { x } of assumed) { facts.add(x.id); premises.add(x.id); about.add(x.id); }
  const names = [...('eClass' in asked ? things.namesIn(asked, place) : asked.map((at) => ({ at, via: [] }))), ...assumed.flatMap(({ x, at }) => things.namesIn(x, at))].map(reach);
  const requirements = new Set(askedBy.flatMap((t) => t.is.map((x) => x.id)));
  const holds = (s: Fact): boolean => s.id !== relation?.id && (s.under === undefined || (requirements.has(s.under) && (set || things.model.get(s.id)?.attrs.requirementRole === 'assume')));
  for (let c = queue.shift(); c !== undefined; c = queue.shift()) {
    const here = c;
    const its = said.get(c.key)!;
    const add = (s: Fact, to: readonly string[], ofValue = s.value !== undefined): void => { facts.add(s.id); if (s.under !== undefined) premises.add(s.id); its.push({ id: s.id, to, ...(s.of === undefined ? {} : { of: s.of }), ...(ofValue ? { value: s.value! } : {}) }); };
    const told = things.factsAbout(c, place).filter(holds);
    const ofIt = (s: Fact): boolean => s.value !== undefined && s.ends[0]!.at === here;
    const bound = told.some((s) => s.same && s.value === undefined);
    // What is in it, seen from one of what it is in: `way` is from there to it.
    const inside = (at: Thing, way: readonly ElementId[]): Thing | undefined => way.reduce<Thing | undefined>((x, line) => (x === undefined ? undefined : things.step(x, line)), at);
    const alsoIt = things.alsoIs(c);
    const wholes: { t: Thing; way: ElementId[] }[] = [];
    for (let t = c.up, way: ElementId[] = [c.line]; t !== undefined; way = [t.line, ...way], t = t.up) wholes.push({ t, way });
    for (const { t, way } of wholes) for (const m of things.alsoIs(t)) { const at = inside(m.at, way); if (at !== undefined) alsoIt.push({ ...m, at }); }
    // `bind pp = top;`: the load of top is that of pp.
    for (const { t, way } of wholes) for (const s of things.factsAbout(t, place)) if (s.same && s.value === undefined && holds(s)) for (const w of s.ends) { const at = w.at === t ? undefined : inside(w.at, way); if (at !== undefined) alsoIt.push({ at, isIt: true }); }
    const values = [...told.filter(ofIt), ...alsoIt.flatMap((m) => (m.isIt ? things.factsAbout(m.at, place).filter((s) => holds(s) && s.value !== undefined && s.ends[0]!.at === m.at) : []))];
    for (const s of told) {
      // Two fixed values hold both, and contradict each other: only a default gives way.
      if (ofIt(s) && s.value!.attrs.defaultValue === true) {
        const all = values.filter((o) => o.id !== s.id && isNearer(things, o.value!, s.value!));
        const nearer = all.find((o) => !all.some((x) => x.id !== o.id && isNearer(things, x.value!, o.value!))) ?? all[0];
        if (nearer !== undefined) { givenWay.set(s.id, nearer.id); continue; }
        if (bound) either.add(s.id);
      }
      add(s, s.ends.map(reach));
    }
    for (const m of alsoIt) its.push({ id: '', to: [reach({ at: m.at, via: [] })] });
    // What is said of the whole is said of what is in it: `bind r = q;` makes r.x and q.x one.
    for (const { t, way } of wholes) for (const s of things.factsAbout(t, place).filter(holds)) {
      add(s, s.ends.flatMap((w) => { const at = w.at === t ? undefined : inside(w.at, way); return at === undefined ? [] : [reach({ ...w, at })]; }), false);
    }
  }
  withoutNames(things.model, names, said);
  withoutTheSameNumber(said, either);
  return { facts, via, givenWay, either, past, premises, about, names, said };
}

/** Types whose values are not all numbers: `attribute n : Natural = a - b;` says something of a and b. */
const LIMITED = /^(?:Natural|Positive|Integer)$/;

/**
 * Takes out of `said` each value that is the only thing said of its feature, `attribute t = a + b;` where nothing speaks of t: there is
 * such a t for every a and b, so it says nothing of them. One of a type that limits it, and one the relation names, stay.
 */
function withoutNames(model: Model, names: readonly string[], said: Map<string, Said[]>): void {
  const asked = new Set(names);
  const queue = [...said.keys()];
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    const its = said.get(key)!;
    const only = its[0]?.value;
    if (only === undefined || asked.has(key) || its.length > 1 || its[0]!.to[0] !== key || its[0]!.to.length < 2) continue;
    if ([only, ...redefinedClosure(model, only)].some((f) => model.typesOf(f.id).some((t) => LIMITED.test(t.declaredName ?? '')))) continue;
    said.set(key, []);
    for (const other of new Set(its[0]!.to.slice(1))) if (other !== key) { said.set(other, said.get(other)!.filter((s) => s.id !== only.id || s.to[0] !== key)); queue.push(other); }
  }
  // Two names of one thing, `part b1 :> ba`, where nothing is said by either.
  const mates = new Map<string, Set<string>>();
  for (const [key, its] of said) for (const s of its) if (s.id === '') for (const to of s.to) { const all = new Set([...(mates.get(key) ?? [key]), ...(mates.get(to) ?? [to])]); for (const k of all) mates.set(k, all); }
  for (const [key, all] of mates) if (![...all].some((k) => said.get(k)?.some((s) => s.id !== ''))) said.set(key, []);
}

/** Takes out of `said` what makes two features one, `bind a.v = b.v;`, where each is given as the same number: it says no more. */
function withoutTheSameNumber(said: Map<string, Said[]>, either: ReadonlySet<ElementId>): void {
  const numbers = new Map<string, string>();
  for (const [key, its] of said) for (const { id, value, to } of its) if (value !== undefined && to.length === 1 && isPlainNumber(value) && !either.has(id) && value.attrs.defaultValue !== true && value.attrs.initialValue !== true) numbers.set(key, numberOf(value));
  for (const [key, its] of said) {
    const number = numbers.get(key);
    if (number !== undefined) said.set(key, its.filter((s) => s.id === '' || s.value !== undefined || s.to.length !== 2 || !s.to.every((to) => numbers.get(to) === number)));
  }
}

/** The number the value `v` is: one text for one number, in whatever unit it is written. */
const numberOf = (v: ElementRecord): string => constantText(v) ?? `${String(v.attrs.valueText ?? v.attrs.value)} ${String(v.attrs.unit ?? '')}`;

/** A statement, or, where all it says is a number, that number: `m = 5.0` and another `m = 5.0` in its place say the same. */
function asSaid(s: Said, isEither: boolean): string {
  const { value } = s;
  return value === undefined || s.to.length !== 1 ? s.id : `${isEither ? 'default ' : ''}${numberOf(value)}`;
}

/** What is said in a place, with no name of a thing in it: two places of one form read the same statements of the same things. */
function formOf(b: Bearing): string {
  const at = new Map<string, number>();
  const order: string[] = [];
  const no = (key: string): number => { let n = at.get(key); if (n === undefined) { at.set(key, (n = order.length)); order.push(key); } return n; };
  const out: string[] = [b.names.map(no).join(' '), [...b.past].sort().join(' ')];
  for (let i = 0; i < order.length; i++) out.push((b.said.get(order[i]!) ?? []).map((s) => [asSaid(s, b.either.has(s.id)), s] as const).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([x, s]) => `${x}:${s.to.map(no).join(',')}`).join(' '));
  return out.join('|');
}

const lineOfKey = (key: string): ElementId => key.slice(key.lastIndexOf('/') + 1);

/**
 * The statements between a relation and what it reads that are neither read nor named, the nearest first: what lies behind one is not
 * looked at. A value may be read in the words of what names the feature, `sum(xs)` as `a + b`: the rows then read, by `lines`, what it
 * names, and not the feature. A number that has its value, by `isFixed`, parts what is said on its two sides: a relation over it limits
 * what has none, and that alone.
 */
function notReached(b: Bearing, read: ReadonlySet<ElementId>, named: ReadonlySet<ElementId>, lines: ReadonlySet<ElementId>, isFixed: (key: string) => boolean = () => false): ElementId[] {
  const out = new Set<ElementId>();
  const seen = new Set(b.names);
  const inWords = (s: Said): boolean => s.value !== undefined && s.to.length > 1 && !lines.has(lineOfKey(s.to[0]!)) && s.to.slice(1).every((to) => lines.has(lineOfKey(to)));
  const own = new Set(b.names);
  const isOthers = (key: string, s: Said): boolean => (s.value === undefined || s.to[0] !== key) && isFixed(key) && (!s.to.some((to) => own.has(to)) || (s.to.every((to) => !own.has(to) || isFixed(to)) && s.to.some((to) => !own.has(to) && !isFixed(to))));
  for (const key of seen) for (const s of b.said.get(key) ?? []) {
    const has = (ids: ReadonlySet<ElementId>): boolean => ids.has(s.id) || (s.of !== undefined && [...s.of].some((id) => ids.has(id)));
    if ((s.id !== '' && has(named) && !has(read)) || isOthers(key, s)) continue;
    if (s.id === '' || has(read) || inWords(s) || b.via.has(s.id) || b.either.has(s.id) || b.past.has(s.id)) s.to.forEach((to) => seen.add(to));
    else out.add(s.id);
  }
  return [...out];
}

/** Does the value `v` stand in the place of `d`? It redefines it, or is of something that is one of what `d` is of. */
function isNearer(things: Things, v: ElementRecord, d: ElementRecord): boolean {
  if (redefinedClosure(things.model, v).some((g) => g.id === d.id)) return true;
  const [a, b] = [v, d].map((f) => (f.ownerId === null ? undefined : things.model.get(f.ownerId)));
  return a !== undefined && b !== undefined && a.id !== b.id && things.generalsOf(a).some((g) => g.id === b.id);
}

/* ─────────────────────────────── the account ────────────────────────────── */

export interface Flag {
  rule: 'A1' | 'A2' | 'A3' | 'A4';
  /** The relation that is asked, or, of `A4`, the requirement taken out. */
  goal: ElementId;
  /** The place, as a name. */
  place: string;
  /** What is not accounted for there. */
  statement: ElementId;
  /** Of `A3`: the rows that read something else, by the id of their element. */
  rows?: readonly string[];
  /**
   * `replaces`: it stands in the place of another statement, says which thing a name is, or is read where it does not hold: a proof may
   * be wrong without it. `adds`: it adds a fact, and only an answer about one design may be wrong.
   */
  how: 'replaces' | 'adds';
  why: string;
  /** Of `A3`: it takes the place of nothing here. It is said of another part `alone`, or which thing a reference is, is `open`. */
  asks?: 'alone' | 'open';
}

/**
 * The rows of `rows` that read something else than what stands in their place (A3), each with a sentence that names it. Of what is
 * asked, and, for a check of the values as they stand, of what is asserted too: `asserted`.
 */
export function misread(reading: Model, rows: readonly Obligation[], asserted = false): ReadonlyMap<string, string> {
  return drain(misreadSteps(reading, rows, asserted));
}
/** The same in steps, for a page that goes on meanwhile. */
export function* misreadSteps(reading: Model, rows: readonly Obligation[], asserted = false): Steps<ReadonlyMap<string, string>> {
  return (yield* misreadRowsSteps(reading, rows, asserted)).why;
}

/** {@link misread}, and which rows can be asked again without what they read of another part ({@link ./asked-back}), by the id of their element. */
export interface Misread {
  why: ReadonlyMap<string, string>;
  apart: ReadonlyMap<string, Apart>;
}
export function misreadRows(reading: Model, rows: readonly Obligation[], asserted = false): Misread {
  return drain(misreadRowsSteps(reading, rows, asserted));
}
export function* misreadRowsSteps(reading: Model, rows: readonly Obligation[], asserted = false): Steps<Misread> {
  const { flags, aside: others } = yield* accountSteps(reading, rows, asserted);
  const of = new Map<string, Flag[]>();
  for (const f of flags) if (f.rule === 'A3') for (const id of f.rows ?? []) push(of, id, f);
  const model = statedIn(reading);
  const apart = new Map<string, Apart>();
  for (const id of new Set([...of.keys(), ...others.keys()])) {
    const its = of.get(id) ?? [];
    if (!its.every((f) => f.asks !== undefined)) continue;
    const [said, open] = (['alone', 'open'] as const).map((k) => new Set(its.filter((f) => f.asks === k).map((f) => f.statement))) as [Set<ElementId>, Set<ElementId>];
    const more = new Set(others.get(id));
    const out = rows.filter((r) => more.has(r) || (r.role === 'axiom' && said.has(writtenAs(model, reading, baseOf(r)))));
    const aside = [...new Set([...said, ...[...more].map((r) => writtenAs(model, reading, baseOf(r)))])].map((x) => (model.has(x) ? spoken(model, x) : x));
    apart.set(id, { rows: out.map((r) => r.element.id), statements: [...new Set(out.map(baseOf))], isHeld: its.length > 0, isOpen: open.size > 0, note: [aside.length === 0 ? '' : `${aside.join(', ')} is said of another part alone, and the answer does not rest on it`, open.size === 0 ? '' : `which thing is meant by ${[...open].map((x) => spoken(model, x)).join(', ')} is not followed, and the answer is the same whichever it is`].filter((x) => x !== '').join('; ') });
  }
  return { why: new Map([...of].map(([id, its]) => [id, (its.filter((f) => f.asks === undefined).at(-1) ?? its.at(-1)!).why])), apart };
}

/** One relation, asked in one place. */
export interface Asked {
  goal: ElementId;
  place: string;
  /** Its rows there; none where nobody asks it. */
  rows: readonly Obligation[];
  bearing: Bearing;
  /** Of a place nobody asks it in: what to ask, and where. */
  unasked?: Unasked;
}

/** A relation to be asked in one more place: a row of the place that is nearest to it, the element that is the place or has it, and the names from there. `says` is a feature it says something of. */
export interface Unasked { row: Obligation; context: ElementId; below: readonly string[]; place: string; says?: string }

export interface Account {
  statements: readonly Statement[];
  /** The ids of the statements some row is of, by its element, its base, its feature or its place. */
  filed: ReadonlySet<ElementId>;
  asked: readonly Asked[];
  flags: readonly Flag[];
  /** Texts with a name this does not follow: `<element> <name>`. */
  unfollowed: readonly string[];
  /** Relations with more places than are looked at. */
  cut: readonly ElementId[];
  /** By the row of a goal: the refused rows it reaches that are of another part, and of nothing it is about. */
  aside: ReadonlyMap<string, readonly Obligation[]>;
}

/** So many places of one relation are looked at. */
const MOST_PLACES = 5000;

const baseOf = (r: Obligation): ElementId => (r.instance?.baseId ?? r.element.id).replace(/[#@].*$/, '');
const symbolOf = (v: Obligation['vars'][number]): string => v.symbol ?? v.qualifiedName;
/** An engine takes the row whole. One whose words hold a text no engine reads, `max(a, 1.0) < 4.0`, is refused by the engine, and tells by its `unreadDeps` what it is about. */
export const isRead = (r: Obligation): boolean => r.encodable === true && r.readsAnything !== true && (r.unread !== undefined || (r.unreadDeps ?? []).length === 0);

/** The rows a goal reaches by the symbols they share, and the refused ones it reaches by what they are about. */
class Reached {
  private readonly bySymbol = new Map<string, Obligation[]>();
  private readonly byFeature = new Map<ElementId, Obligation[]>();
  private readonly anything: Obligation[] = [];
  private readonly parts = new Map<string, ReadonlySet<Obligation>>();

  /** The values that numbers alone tell, by symbol: what else is said of one joins no two statements. */
  private readonly told = new Map<string, Obligation[]>();

  constructor(rows: readonly Obligation[]) {
    this.tell(rows.filter((r) => r.role === 'axiom' && r.source === 'feature-value' && isRead(r)));
    for (const r of rows) {
      if (r.role !== 'axiom') continue;
      for (const s of new Set(r.vars.map(symbolOf))) push(this.bySymbol, s, r);
      if (r.readsAnything === true) this.anything.push(r);
      const own = r.source === 'feature-value' ? [r.instance?.featureId ?? baseOf(r)] : [];
      for (const f of new Set([...(r.unreadDeps ?? []), ...(isRead(r) ? [] : [...own, ...r.vars.map((v) => v.featureId)])])) push(this.byFeature, f, r);
    }
  }

  private tell(values: readonly Obligation[]): void {
    const waiting = new Map<string, Obligation[]>();
    const ownOf = (r: Obligation): string | undefined => { const v = r.vars.find((x) => x.featureId === (r.instance?.featureId ?? baseOf(r))); return r.instance?.symbol ?? (v === undefined ? undefined : symbolOf(v)); };
    const queue = [...values];
    for (let r = queue.pop(); r !== undefined; r = queue.pop()) {
      const own = ownOf(r);
      if (own === undefined || this.told.get(own)?.includes(r) === true) continue;
      const open = r.vars.map(symbolOf).find((s) => s !== own && !this.told.has(s));
      if (open !== undefined) { push(waiting, open, r); continue; }
      push(this.told, own, r);
      queue.push(...(waiting.get(own) ?? []));
      waiting.delete(own);
    }
  }

  /** The rows a symbol is joined to; if `open`, by no value that numbers tell. */
  private from(symbol: string, open: boolean): ReadonlySet<Obligation> {
    const its = open ? this.told.get(symbol) : undefined;
    if (its !== undefined) return new Set(its);
    const hit = this.parts.get(`${open} ${symbol}`);
    if (hit !== undefined) return hit;
    const found = new Set<Obligation>();
    const symbols = new Set([symbol]);
    for (const s of symbols) for (const r of (open ? this.told.get(s) : undefined) ?? this.bySymbol.get(s) ?? []) {
      if (found.has(r)) continue;
      found.add(r);
      if (isRead(r)) for (const v of r.vars) symbols.add(symbolOf(v));
    }
    for (const s of symbols) if (!open || !this.told.has(s)) this.parts.set(`${open} ${s}`, found);
    return found;
  }

  /** The rows `goal` reaches under `premises`. */
  private rowsFrom(goal: Obligation, premises: readonly Obligation[], open: boolean): Set<Obligation> {
    const found = new Set<Obligation>();
    const symbols = new Set<string>();
    const take = (r: Obligation): void => {
      if (found.has(r)) return;
      found.add(r);
      if (isRead(r)) for (const v of r.vars) symbols.add(symbolOf(v));
    };
    for (const v of goal.vars) symbols.add(symbolOf(v));
    premises.forEach(take);
    for (const s of symbols) this.from(s, open).forEach(take);
    return found;
  }

  /** What the rows `all` read, and what the refused ones they reach are about. */
  private foundIn(all: ReadonlySet<Obligation>, more: readonly Obligation[]): { read: Set<ElementId>; named: Set<ElementId>; features: Set<ElementId>; refused: Set<Obligation> } {
    const read = new Set([...all].filter(isRead).map(baseOf));
    const refused = new Set([...all, ...this.anything].filter((r) => !isRead(r)));
    const features = new Set([...more, ...all].flatMap((r) => r.vars.map((v) => v.featureId)));
    for (const f of features) for (const r of this.byFeature.get(f) ?? []) refused.add(r);
    return { read, named: new Set([...refused, ...this.anything].map(baseOf)), features, refused };
  }
  of(goal: Obligation, premises: readonly Obligation[]): { read: Set<ElementId>; named: Set<ElementId>; rests: Set<ElementId>; features: Set<ElementId>; refused: Set<Obligation> } {
    return { ...this.foundIn(this.rowsFrom(goal, premises, false), [goal]), rests: new Set([...this.rowsFrom(goal, premises, true)].filter(isRead).map(baseOf)) };
  }
  /** The same of the values `symbols`. */
  ofSymbols(symbols: ReadonlySet<string>): { read: Set<ElementId>; named: Set<ElementId>; features: Set<ElementId> } {
    return this.foundIn(new Set([...symbols].flatMap((s) => [...this.from(s, false)])), []);
  }
}

const everyThing = new WeakMap<Model, { rev: number; things: Things }>();
function thingsOf(model: Model): Things {
  const hit = everyThing.get(model);
  if (hit?.rev === model.rev) return hit.things;
  const things = new Things(model);
  everyThing.set(model, { rev: model.rev, things });
  return things;
}

const stated = new WeakMap<Model, { rev: number; model: Model }>();
/**
 * What is written in the model of `reading`, and beside it what the reading asks of each part of a type or of a holder ({@link
 * ./asked-of}): that is a `satisfy` nobody wrote, and a place like one that is. A reference that the reading follows by more than a
 * name has that name here ({@link referencesFollowed}): which thing it is, is not worked out twice, and what is said of that one is.
 */
function statedIn(reading: Model): Model {
  const hit = stated.get(reading);
  if (hit?.rev === reading.rev) return hit.model;
  const written = writtenModel(reading);
  // A reading has what stands at the root of a file in an element for the file; as it is written, it is in none.
  const owner = (s: ElementRecord): ElementId | null => (s.ownerId !== null && reading.get(s.ownerId)?.attrs.isFile === true ? null : s.ownerId);
  const asked = reading.ofKind('Satisfy').filter((s) => !written.has(s.id) && [owner(s), ...(s.source ?? []), ...(s.target ?? [])].every((id) => id === null || written.has(id)))
    .map((s) => (owner(s) === s.ownerId ? s : { ...s, ownerId: owner(s) }));
  const { changes, more } = referencesFollowed(reading, written);
  const model = asked.length + changes.size + more.length === 0 ? written : written.readingWith(changes, new Map(), [...asked, ...more]);
  stated.set(reading, { rev: reading.rev, model });
  return model;
}

/** The account of `rows`, the worklist of a reading of a model. `asserted`: what is asserted is asked as well. */
export function accountOf(reading: Model, rows: readonly Obligation[], asserted = false, placesOnly = false): Account {
  return drain(accountSteps(reading, rows, asserted, placesOnly));
}
function* accountSteps(reading: Model, rows: readonly Obligation[], asserted: boolean, placesOnly = false): Steps<Account> {
  const model = statedIn(reading);
  const things = thingsOf(model);
  const statements = placesOnly ? [] : statementsOf(model);
  const written = (id: ElementId): ElementId => writtenAs(model, reading, id);
  const filed = new Set<ElementId>();
  if (!placesOnly) for (const r of rows) for (const id of [baseOf(r), r.instance?.featureId, r.instance?.contextId, ...(r.instance?.through ?? [])]) if (id !== undefined) filed.add(written(id));
  const name = (id: ElementId): string => model.qualifiedName(id) || id;

  const reached = new Reached(placesOnly ? [] : rows);
  const premises = new Map<ElementId, Obligation[]>();
  if (!placesOnly) for (const r of rows) if (r.role === 'premise' && r.requirement !== null) push(premises, r.requirement.id, r);
  const byGoal = new Map<ElementId, Obligation[]>();
  const isAsked = (r: Obligation): boolean => (r.role === 'obligation' && r.source !== 'none') || (asserted && r.role === 'axiom' && r.source === 'assert');
  for (const r of rows) if (isAsked(r) && r.expression !== '') push(byGoal, written(baseOf(r)), r);

  const asked: Asked[] = [];
  const flags: Flag[] = [];
  const cut: ElementId[] = [];
  const aside = new Map<string, Obligation[]>();
  for (const [goal, its] of byGoal) {
    yield;
    const el = model.get(goal);
    const owner = el?.ownerId == null ? undefined : model.get(el.ownerId);
    if (el === undefined) continue;
    // What stands at the root of a file is of the file, as of a package.
    const isOfPackage = owner === undefined || owner.eClass.endsWith('Package');
    // A relation written in a package has none of the places rule A2 finds: its one place is the package itself.
    if (placesOnly && isOfPackage) continue;
    const home = isOfPackage ? things.thingOf(el) : things.thingOf(owner);
    if (home === undefined) continue;
    const say = (rule: Flag['rule'], place: string, statement: ElementId, how: Flag['how'], why: string, row?: Obligation, asks?: Flag['asks']): void => {
      const hit = flags.find((f) => f.rule === rule && f.goal === goal && f.place === place && f.statement === statement);
      if (hit === undefined) flags.push({ rule, goal, place, statement, how, why, ...(asks === undefined ? {} : { asks }), ...(row === undefined ? {} : { rows: [row.element.id] }) });
      else if (row !== undefined) hit.rows = [...(hit.rows ?? []), row.element.id];
    };

    // The places with a row, each with what bears on the relation there.
    const has = new Map<string, Asked>();
    for (const r of its) {
      const at = isOfPackage ? home : placeOfRow(things, reading, r) ?? home;
      const hit = has.get(at.key);
      if (hit !== undefined) (hit.rows as Obligation[]).push(r);
      else has.set(at.key, { goal, place: spelled(model, at), rows: [r], bearing: bearing(things, el, isOfPackage ? inPackage(at) : at, false) });
    }
    asked.push(...has.values());

    // A2: the places without one.
    if (!isOfPackage) {
      const known = new Set([...has.values()].map((a) => formOf(a.bearing)));
      const { places, more } = placesOf(things, home, el, has);
      if (more) cut.push(goal);
      for (const at of places) {
        const bears = bearing(things, el, at, false);
        const sign = formOf(bears);
        if (known.has(sign)) continue;
        known.add(sign);
        const place = spelled(model, at);
        const general = nearestAsked(at, has, things) ?? has.get(home.key) ?? [...has.values()][0]!;
        const row = general.rows.find((r) => isRead(r));
        const entry: Asked = { goal, place, rows: [], bearing: bears };
        asked.push(entry);
        // Where that one is refused the relation is undecided, and says why.
        if (row === undefined) continue;
        const [here, there] = [bears, general.bearing].map((b) => new Set([...b.said.values()].flatMap((its) => its.map((x) => x.id)).filter((id) => id !== '').concat(...b.past))) as [Set<ElementId>, Set<ElementId>];
        const isNew = (id: ElementId): boolean => !there.has(id) && !general.bearing.via.has(id);
        const own = [...here].filter(isNew);
        const names = [...bears.via].filter((id) => isNew(id) && !here.has(id) && (own.length === 0 || model.get(id)?.eClass !== 'Satisfy'));
        const gone = [...there].filter((id) => !here.has(id));
        const how = gone.length > 0 || names.length > 0 || own.some((id) => bears.past.has(id)) ? 'replaces' : 'adds';
        const differs = own.length + names.length > 0 ? [...own, ...names] : gone;
        const where = standsAt(things, at);
        if (where !== undefined && differs.length > 0) entry.unasked = { row, ...where, place, says: effectiveQualifiedName(model, differs[0]!) };
        for (const id of differs) say('A2', place, id, how, `it is not asked in ${place}, where ${name(id)} ${differs === gone ? 'gives way' : 'is stated'}`);
      }
    }

    if (placesOnly) continue;
    // A1 and A3: what the rows read, against what bears on them.
    for (const a of has.values()) for (const r of a.rows) {
      if (!isRead(r)) continue;
      const got = reached.of(r, premises.get(r.requirement?.id ?? '') ?? []);
      const [read, named, rests] = [got.read, got.named, got.rests].map((s) => new Set([...s].map(written))) as [Set<ElementId>, Set<ElementId>, Set<ElementId>];
      // What a requirement in the one asked assumes is in the words of its clause: `assumed implies required`.
      if (r.instance?.through !== undefined) for (const p of a.bearing.premises) read.add(p);
      for (const id of a.bearing.past) if (!named.has(id)) say('A3', a.place, id, 'replaces', `it is read through ${spoken(model, id)}, and what that is given as is no name this tool follows`, r, 'open');
      read.add(goal);
      // The same number of the same feature, said once more: a row that reads either has read both.
      const told = new Set([...read].flatMap((id) => { const v = model.get(id); return v !== undefined && isPlainNumber(v) && (a.bearing.facts.has(id) || a.bearing.givenWay.has(id)) ? [`${things.lineOf(id)} ${numberOf(v)}`] : []; }));
      const isTold = (id: ElementId): boolean => { const v = model.get(id); return v !== undefined && isPlainNumber(v) && told.has(`${things.lineOf(id)} ${numberOf(v)}`); };
      for (const id of a.bearing.facts) if (isTold(id)) read.add(id);
      for (const id of notReached(a.bearing, read, named, new Set([...got.features].map((f) => things.lineOf(written(f)))))) {
        const stands = [...a.bearing.givenWay].find(([of, by]) => by === id && read.has(of));
        if (!filed.has(id)) say('A1', a.place, id, 'adds', `${name(id)} has no row`);
        else if (stands !== undefined) say('A3', a.place, id, 'replaces', inPlaceOf(model, stands[0], id), r);
        else say('A1', a.place, id, model.get(id) !== undefined && isBindingEdge(model.require(id)) ? 'replaces' : 'adds', `no row the question reaches says ${name(id)}`);
      }
      for (const id of read) {
        if (a.bearing.facts.has(id) || a.bearing.via.has(id) || id === goal || !model.has(id)) continue;
        const nearer = a.bearing.givenWay.get(id);
        if (nearer !== undefined && isTold(nearer) && isTold(id) && numberOf(model.require(nearer)) === numberOf(model.require(id))) continue;
        if (nearer !== undefined) { if (rests.has(id) && (!a.bearing.facts.has(nearer) || read.has(nearer))) say('A3', a.place, id, 'replaces', inPlaceOf(model, id, nearer), r); continue; }
        const its = model.require(id);
        const by = its.ownerId === null ? undefined : model.get(its.ownerId);
        // An assertion of one thing, read by a symbol of every thing of the type. A check takes no value of one that gives none.
        if (asserted && !/(?<![<>!=])==(?!=)/.test(String(its.attrs.expression ?? ''))) continue;
        if (rests.has(id) && isAsserted(its) && by !== undefined && isUsage(by.eClass) && things.generalsOf(by).length > 1) say('A3', a.place, id, 'replaces', `it rests on ${spoken(model, id)}, which is said of ${effectiveQualifiedName(model, by.id)} alone`, r, 'alone');
      }
      const others = [...got.refused].filter((q) => isOfAnother(model, things, a.bearing, q, written));
      if (others.length > 0) aside.set(r.element.id, others);
    }
  }
  return { statements, filed, asked, flags, unfollowed: [...things.unfollowed], cut, aside };
}

/** `id` in the written `model` of `reading`. */
const writtenAs = (model: Model, reading: Model, id: ElementId): ElementId => (model.has(id) ? id : originOf(reading, id));

/**
 * Does the refused row `r` say something of another part than those a relation is about, and nothing that `bears` on it? Not where it
 * names anything outside that part, or where it may be about anything.
 */
function isOfAnother(model: Model, things: Things, bears: Bearing, r: Obligation, written: (id: ElementId) => ElementId): boolean {
  if (r.role !== 'axiom' || r.readsAnything === true) return false;
  const id = written(baseOf(r));
  const of = model.get(r.instance === undefined ? (model.get(id)?.ownerId ?? '') : written(r.instance.contextId));
  if (!model.has(id) || of === undefined || !isUsage(of.eClass) || bears.about.has(of.id)) return false;
  if (bears.facts.has(id) || bears.via.has(id) || bears.past.has(id) || bears.givenWay.has(id) || bears.either.has(id)) return false;
  const at = things.thingOf(of);
  return at !== undefined && things.isWithin(at, id);
}

/** A statement as a sentence names it: `lim = 3` of P::R. */
function spoken(model: Model, id: ElementId): string {
  const e = model.require(id);
  const text = String(e.attrs.valueText ?? e.attrs.value ?? e.attrs.expression ?? '').trim();
  const says = isValue(e) ? `${effectiveNameOf(model, e) ?? `«${e.eClass}»`} = ${text}${e.attrs.unit === undefined ? '' : ` [${String(e.attrs.unit)}]`}` : text;
  return `${says === '' ? effectiveQualifiedName(model, id) : `\`${says}\``}${says === '' || e.ownerId === null ? '' : ` of ${effectiveQualifiedName(model, e.ownerId)}`}`;
}
const inPlaceOf = (model: Model, was: ElementId, by: ElementId): string => `it is read with ${spoken(model, was)}, and ${spoken(model, by)} takes the place of that here`;

function unique(flags: readonly Flag[]): Flag[] {
  return [...new Map(flags.map((f) => [[f.rule, f.goal, f.place, f.statement].join(' '), f])).values()];
}
/** A relation of a package is asked once; what it names is found from the relation itself. */
const inPackage = (at: Thing): Thing => at.up ?? { key: '', up: undefined, line: '', is: [], given: EMPTY, parts: new Map([[at.line, at]]) };

/** The element of the written model a reading made `id` of. */
function originOf(reading: Model, id: ElementId): ElementId {
  // What the reading writes again in a part that inherits it is the statement it is written as.
  if (id.includes(AGAIN)) return originOf(reading, id.slice(id.lastIndexOf(AGAIN) + AGAIN.length));
  const e = reading.get(id);
  const of = e?.attrs.relationOf ?? e?.attrs.addedForEnds;
  return typeof of === 'string' ? of.replace(/::end::\d+$/, '') : id;
}

function placeOfRow(things: Things, reading: Model, r: Obligation): Thing | undefined {
  const { model } = things;
  if (r.instance === undefined) return undefined;
  const { contextId, through } = r.instance;
  // A part that the reading alone writes again is told by its path, as a report tells it.
  const path = r.instance.path ?? (contextId.includes(AGAIN) ? writtenContext(reading, contextId).path : undefined);
  let at: Thing | undefined;
  const file = path === undefined ? undefined : reading.roots().find((e) => e.attrs.isFile === true)?.declaredName;
  if (path !== undefined) at = thingAt(things, file !== undefined && path.startsWith(`${file}::`) ? path.slice(file.length + 2) : path);
  if (at === undefined) { const id = model.has(contextId) ? contextId : originOf(reading, contextId); const e = model.get(id); at = e === undefined ? undefined : things.thingOf(e); }
  for (const id of through ?? []) { const next: Thing | undefined = at === undefined ? undefined : things.step(at, things.lineOf(id)); at = next ?? at; }
  return at;
}

/** The thing the instance path `path` names, `P::boat::battery`. */
function thingAt(things: Things, path: string): Thing | undefined {
  const { model } = things;
  let scope: ElementRecord | undefined;
  let at: Thing | undefined;
  for (const seg of refSegments(path)) {
    if (at !== undefined) { const line = things.lineNamed(at.is, seg); at = line === undefined ? undefined : things.step(at, line); if (at === undefined) return undefined; continue; }
    const kids: readonly ElementRecord[] = scope === undefined ? model.roots() : model.children(scope.id);
    const next: ElementRecord | undefined = kids.find((c) => c.declaredName === seg && isOfUser(c));
    if (next === undefined) return undefined;
    if (next.eClass.endsWith('Package')) scope = next;
    else at = things.thingOf(next);
  }
  return at;
}

const spelled = (model: Model, at: Thing): string => {
  const own = at.is[0];
  const n = own === undefined ? '' : effectiveNameOf(model, own) ?? `«${own.eClass}»`;
  if (at.up !== undefined) return `${spelled(model, at.up)}::${n}`;
  return own === undefined ? '' : model.qualifiedName(own.id);
};

/** The places of the relation `el` of `home` that may read it otherwise: each thing that is one of `home`, or has one in it. */
function placesOf(things: Things, home: Thing, el: ElementRecord, has: ReadonlyMap<string, Asked>): { places: Thing[]; more: boolean } {
  const seen = new Map<string, Thing>([[home.key, home]]);
  const queue: Thing[] = [home];
  const add = (t: Thing | undefined): void => { if (t !== undefined && !seen.has(t.key)) { seen.set(t.key, t); queue.push(t); } };
  const top = things.model.get(el.ownerId ?? '');
  // The subject of a requirement is any such thing, and no thing of the design: what is asked of it holds in its type.
  const specials = (id: ElementId): ElementRecord[] => (things.specials.get(id) ?? []).filter((e) => e.attrs.requirementRole !== 'subject');
  for (const e of top === undefined ? [] : specials(top.id)) add(things.thingOf(e));
  while (queue.length > 0 && seen.size < MOST_PLACES) {
    const at = queue.pop()!;
    // What has it may be something more special, which has it too.
    const way: ElementId[] = [];
    for (let t: Thing | undefined = at; t !== undefined; t = t.up) {
      const own = t.is[0];
      if (own !== undefined && t !== home) for (const e of specials(own.id)) {
        const there = things.thingOf(e);
        add(way.reduce<Thing | undefined>((x, l) => (x === undefined ? undefined : things.step(x, l)), there));
      }
      way.unshift(t.line);
    }
  }
  return { places: [...seen.values()].filter((t) => !has.has(t.key)), more: queue.length > 0 };
}

/** The element that is `at`, or that of the nearest thing it is in, with the names from there. */
function standsAt(things: Things, at: Thing): { context: ElementId; below: string[] } | undefined {
  const below: string[] = [];
  for (let t: Thing | undefined = at; t !== undefined; t = t.up) {
    const own = t.is[0];
    if (own === undefined) return undefined;
    if (things.thingOf(own)?.key === t.key) return { context: own.id, below };
    const n = effectiveNameOf(things.model, own);
    if (n === undefined) return undefined;
    below.unshift(n);
  }
  return undefined;
}

/** So many things in one are looked at. */
const MOST_PARTS = 2000;

export interface Unsaid {
  statement: ElementRecord;
  /** The features it names, as they are written. */
  of: readonly ElementId[];
  /** A row of it is refused, of these or of others. */
  isRefused: boolean;
  why: string;
}
/**
 * What is said of the things `of` of `reading`, and of all that is in them, and is read by no row of `rows`: nobody who asks these rows
 * whether there can be such a thing knows of it. The statements `released` are left out by who asks. `null`: there is more in them than is
 * looked at.
 */
export function unsaidOf(reading: Model, rows: readonly Obligation[], of: readonly ElementId[], released: ReadonlySet<ElementId> = new Set()): readonly Unsaid[] | null {
  const model = statedIn(reading);
  const things = thingsOf(model);
  const definitions = sharedDefinitions(reading);
  const written = (id: ElementId): ElementId => writtenAs(model, reading, id);
  const reached = new Reached(rows);
  const filed = new Set(rows.flatMap((r) => [baseOf(r), r.instance?.featureId, r.instance?.contextId, ...(r.instance?.through ?? [])].flatMap((id) => (id === undefined ? [] : [written(id)]))));
  const out = new Map<ElementId, Unsaid>();
  const symbolsIn = (id: ElementId): string[] => [reading.qualifiedName(id), ...[...definitions.denote(id).values()].map((d) => definitions.symbolOf(d))];
  // A number that every one of a type has is said once, by its name in the type, where nobody has another.
  const ofType = new Set(rows.filter((r) => r.source === 'feature-value' && r.instance === undefined && isRead(r)).map((r) => written(r.element.id)));
  for (const id of of) {
    // The one more of a type that a question puts there is written nowhere: the type says what is said of it.
    const el = model.get(id) ?? model.get(reading.typesOf(id)[0]?.id ?? '');
    const at = el === undefined ? undefined : things.thingOf(el);
    if (at === undefined) continue;
    const all = things.allIn(at, MOST_PARTS);
    if (all === undefined) return null;
    const bears = bearing(things, all, at, false);
    // A value of a package is one itself, and has none in it. And with a part goes the one that is this one by a binding.
    const got = reached.ofSymbols(new Set([id, ...of.filter((o) => o !== id && bears.about.has(o))].flatMap(symbolsIn)));
    const [read, named] = [got.read, got.named].map((s) => new Set([...s].map(written))) as [Set<ElementId>, Set<ElementId>];
    // Of a value that is released the row says what a general gives it.
    for (const x of [...read].filter((x) => released.has(x) && model.has(x))) { const by = redefinedClosure(model, model.require(x)).find((g) => g.attrs.value !== undefined); if (by !== undefined) read.add(by.id); }
    const has = new Set([...definitions.denote(id).values()].flatMap((d) => [d.feature.id, ...redefinedClosure(reading, d.feature).map((g) => g.id)]).map(written));
    for (const x of ofType) if (!has.has(x)) read.add(x);
    /** Has it a value that is read, no default, and of nothing but such numbers? */
    const isFixed = (key: string, on: readonly string[] = []): boolean => {
      const values = (bears.said.get(key) ?? []).filter((s) => s.value !== undefined && s.to[0] === key && !bears.givenWay.has(s.id));
      return !on.includes(key) && values.length > 0 && values.every((s) => read.has(s.id) && !released.has(s.id) && s.value!.attrs.defaultValue !== true && s.to.slice(1).every((to) => isFixed(to, [...on, key])));
    };
    for (const id of released) read.add(id);
    for (const x of notReached(bears, read, new Set(), new Set([...got.features].map((f) => things.lineOf(written(f)))), isFixed)) {
      const statement = model.get(x);
      // What a step assigns is no value of the design, which is asked at the values it starts with.
      if (statement === undefined || out.has(x) || statement.eClass === 'AssignmentActionUsage' || hasNoBody(model, statement) || isInMetadata(model, statement)) continue;
      // A default that gives way to a binding is said of nothing.
      if (statement.attrs.defaultValue === true && bindingEndsOf(reading).has(x) && defaultGivesWay(reading, reading.require(x))) continue;
      // The same number said of it twice is read once.
      if ([...bears.said.values()].some((said) => said.some((s) => s.id === x && s.value !== undefined && said.some((o) => o.value !== undefined && o.to[0] === s.to[0] && read.has(o.id) && sameNumber(o.value, s.value!))))) continue;
      const ends = [...bears.said.values()].flat().filter((s) => s.id === x).flatMap((s) => s.to);
      out.set(x, { statement, of: [...new Set(ends.map(lineOfKey))], isRefused: named.has(x), why: `${model.qualifiedName(x) || x} ${filed.has(x) ? 'is not read there' : 'has no row'}` });
    }
    const dropped = new Set<ElementId>();
    const drop = (x: ElementId): void => { dropped.add(x); out.delete(x); };
    // Nor does a text, `mode : String = "auto"`, that nothing else gives a value to: what reads it is told of by itself.
    const gives = [...bears.said.values()].flat().filter((s) => s.value !== undefined || (model.has(s.id) && (isBindingEdge(model.require(s.id)) || LINKS.test(model.require(s.id).eClass))));
    for (const [x, { statement }] of out) if (isText(statement) && !gives.some((s) => s.id !== x && s.to.some((to) => lineOfKey(to) === things.lineOf(x)))) drop(x);
    // A value that is worked out, or a default, and that nothing else reads limits nothing: `attribute ok : Boolean = levelOk;` with no word on `ok`.
    const readers = new Map<string, ElementId[]>();
    for (const said of bears.said.values()) for (const s of said) if (s.id !== '') for (const to of s.value === undefined ? s.to : s.to.slice(1)) push(readers, lineOfKey(to), s.id);
    // A flow that only gives it another at some time does not limit it either.
    const limits = (id: ElementId): boolean => !/Flow/.test(model.get(id)?.eClass ?? '');
    for (const [x, { statement }] of out) if ((isWorkedOut(model, statement) || statement.attrs.defaultValue === true) && !(readers.get(things.lineOf(x)) ?? []).some(limits)) drop(x);
    // And a value whose type takes any, where all who read it are such ones again. What a requirement reads is no fact, and reads it.
    for (const r of rows) for (const v of r.vars) push(readers, things.lineOf(written(v.featureId)), written(baseOf(r)));
    const line = (f: ElementRecord): string => things.lineOf(f.id);
    for (const x of idleValues(model, [...out.values()].map((u) => u.statement), {
      of: (f) => readers.get(line(f)) ?? [],
      isGivenElse: (f) => gives.some((s) => s.id !== f.id && (s.value === undefined ? s.to : s.to.slice(0, 1)).some((to) => lineOfKey(to) === line(f))),
    }, dropped)) out.delete(x);
  }
  return [...out.values()];
}

/** Is it given a text? */
export const isText = (el: ElementRecord): boolean => typeof el.attrs.value === 'string' && /^"[^"]*"$/.test(el.attrs.value);

/** Is `f` an attribute with a value for each value of what it reads? A function may have none for some, a quotient too, and `Natural` takes not every one. */
function isWorkedOut(model: Model, f: ElementRecord): boolean {
  return f.eClass === 'AttributeUsage' && restrictedDomainOf(model, f.id) === undefined && sortOf(model, f.id) !== 'Int' && typeof f.attrs.value === 'string' && !/[(/%^[]|\*\*/.test(f.attrs.value);
}

/** The nearest place with a row that `at` is one of. */
function nearestAsked(at: Thing, has: ReadonlyMap<string, Asked>, things: Things): Asked | undefined {
  for (const e of at.is) { const t = things.thingOf(e); const hit = t === undefined ? undefined : has.get(t.key); if (hit !== undefined) return hit; }
  return undefined;
}

/** What may bear on the relation `el` in each place it is asked in; in a set of requirements, what each of them asks holds as well. */
export function bearingsOf(reading: Model, relations: readonly ElementId[], set: boolean): { goal: ElementId; place: string; bearing: Bearing }[] {
  const model = writtenModel(reading);
  const things = thingsOf(model);
  return relations.flatMap((goal) => {
    const el = model.get(goal);
    const owner = el?.ownerId == null ? undefined : model.get(el.ownerId);
    if (el === undefined) return [];
    const isOfPackage = owner === undefined || owner.eClass.endsWith('Package');
    const home = isOfPackage ? things.thingOf(el) : things.thingOf(owner);
    if (home === undefined) return [];
    const places = isOfPackage ? [inPackage(home)] : [home, ...placesOf(things, home, el, new Map()).places];
    return places.map((at) => ({ goal, place: spelled(model, at), bearing: bearing(things, el, at, set) }));
  });
}

/* ───────────────────────── a requirement taken out ──────────────────────── */

/**
 * A4: of `contracts`, those no set has among its `members`, where no member of the set of the same subject says the clauses: a set
 * called consistent is then so without them. One that an author marked `abstract` and nobody satisfies asks nothing.
 */
export function leftOutOfSets(reading: Model, contracts: readonly Contract[], members: readonly Contract[], rowsOf: ReadonlyMap<ElementId, readonly Obligation[]>): Flag[] {
  const model = writtenModel(reading);
  const things = thingsOf(model);
  const inSet = new Set(members.map((m) => m.id));
  const satisfied = new Set(model.all().flatMap((e) => (e.eClass === 'Satisfy' ? (e.target ?? []) : [])));
  const out: Flag[] = [];
  for (const c of contracts) {
    const el = model.get(c.id);
    if (el === undefined || inSet.has(c.id) || (el.attrs.isAbstract === true && !satisfied.has(c.id))) continue;
    const type = c.subject?.typeId ?? undefined;
    // One of no subject is asked of what it is used for: any set may say it.
    const isOf = (t: ElementId | null | undefined): boolean => type === undefined || (t != null && (t === type || things.generalsOf(model.require(type)).some((g) => g.id === t)));
    const said = new Set(members.filter((m) => isOf(m.subject?.typeId)).flatMap((m) => (rowsOf.get(m.id) ?? []).map(baseOf)));
    const clauses = things.generalsOf(el).flatMap((g) => model.children(g.id)).filter((x) => x.attrs.requirementRole === 'require' && isRelation(x) && bodyOf(x) !== undefined);
    for (const x of clauses) if (!said.has(x.id)) out.push({ rule: 'A4', goal: c.id, place: type === undefined ? 'the set without a subject' : `the set of ${model.qualifiedName(type)}`, statement: x.id, how: 'adds', why: `${model.qualifiedName(c.id)} was taken out, and nothing left in the set says ${model.qualifiedName(x.id)}` });
  }
  return unique(out);
}
