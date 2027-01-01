/**
 * WHICH THING a question about one value is asked of, and what holds of that thing.
 *
 * `bounds` asks for the least and the greatest value of `P::p::b`. That is a value of one thing: of the part p, and of the whole that p
 * stands in. Asked for `P::E::b` it is the value of any one E, of which the model says no more than what it says of every E.
 *
 *  - THE THING is the usage written in a package, or in none, that the name begins with, with all that is in it: for `P::s::e::b` the
 *    part s. A name that begins with one is never answered with what its type says. For the name of a type it is one more of that type,
 *    put beside the model's own for the question ({@link askedReadings}): nothing else is said of it, and whatever is found of it holds of
 *    every one of which no more is said. `P::f::r::v` and `f.r.v` are two spellings of one name, and where `part f = g;` they are those
 *    of `g.r.v`, as they are by `bind f = g;` where f says nothing of its own. A value whose place is not read has no end.
 *  - WHAT HOLDS OF IT is read for it, in its own context and with its own values where they override the type's: what its types and it
 *    itself assert and bind, the same of each part in it, and, where requirements are asked, each requirement on any H asked of it and
 *    of each part in it that is an H. What a requirement asserts of its subject is a fact of each it is asked of, requirements asked or
 *    not. The worklist reads all of it ({@link ./obligations}, `whole`); none is read a second way here.
 *  - WHAT IS SAID OF IT ELSEWHERE counts as well: a relation of a package, or of another part, over a value of it. The other thing
 *    that relation names, and each it refers to, has to exist beside it then, so all that holds of that one counts too ({@link
 *    factsOf}). But what another part says of its own by a number of this one, `y <= p.w` in k, is said of k; and so it is where a
 *    requirement asks it of k.
 *    A value worked out elsewhere from one of it (`c = p.b + 1`), by a package, a requirement or another part, says nothing of p by
 *    itself. Once something limits c, that is said of p, though p.b is a number: it is what the relation over `p.b + 1` would say.
 *    What is said in a type is said by each thing that is one or has one, and by nobody where there is none ({@link assertedBy}).
 *  - A REFERENCE THAT IS GIVEN A THING, and a connected end, are names of what is elsewhere: what is said through one is said of that
 *    thing. Where it is not found which one that is, what it refers to may say anything, and no end is given ({@link Facts.silent}).
 *  - A SECOND NAME of something it has, by which more is said of it than is read (`ref part r : Low = p`, `attribute g :> f`), leaves its
 *    ends open ({@link ./asked-names}).
 *  - WHAT NAMES A TYPE'S VALUE from outside, `bind Bus::v = Pack::v;`, holds of the one thing of that type; of several it does not say
 *    of which, and is not read ({@link readByType}). Asked of one more of the type it holds of that one, and whether of the others as
 *    well is not told: no end is given where one of these cannot be then ({@link Facts.alongside}).
 *  - WHAT IS NOT READ is about this thing where it is said in it, in its types or in a requirement asked of it, or where it names it
 *    ({@link Facts.concerns}). Then no end is given, unless one value of this thing that nothing else reads can meet it whatever the
 *    others are. A constant or a value of another thing is not for this one to choose.
 *  - A NUMBER IT READS OF ANOTHER, `x <= g.w` in h where g gives w one, is that number only where g has it. All that has to do with
 *    that number counts: what g, its types and what is asked of it say of it, with the values it is worked out from or limited with
 *    there; what anybody says of it and of numbers alone; and all that is one value with it, `bind g.w = z` or `g.w == z`, z being
 *    5.0. So on through each of these: a number that cannot be is none that h may read, and one of which something is not read leaves
 *    h open. The rest of g gives h no end and no contradiction ({@link factsOf}, the second round), and neither does who else reads that
 *    number. But a g there can be none of has no number to read: h is open then, and where that is not known ({@link Facts.lenders}).
 *  - A CONSTANT, a number of a package itself or of a requirement, is no thing's. What is said of constants alone, read or not, is said
 *    of all who read one of them; so is that it is one value with another, `bind c = g.w`, and what a package says it is, `c == g.w *
 *    2.0`. Nothing else said of it is.
 *  - NOTHING ELSE counts: what two parts share is their type, which says the same of each. A part that cannot be made takes no answer
 *    from one it has nothing to do with.
 *  - A PART THERE NEED NOT BE, `part opt : O [0..1]`, is there where the value asked for is in it. Else what it says is no matter of the
 *    thing, unless a relation of anyone else reads what it has, `x <= opt.z`: what holds without such a part is not told, so an end is
 *    given only where it is the same with it and without it ({@link Facts.readAbsent}).
 *  - A VARIATION is one of its variants, each of which is a part there need not be. Where one of them says more than the variation does,
 *    a relation or by its type, the thing is left open ({@link ./asked-names}, `variantsOfOne`), but for a value in that variant.
 *  - A VALUE IT BEGINS WITH, `attribute x : Real := 4.0;`, is not one it keeps: what is worked out from it or limited with it is open.
 */
import { isUsage, type AttrValue, type ElementId, type ElementRecord, type Model } from '@core/index';
import { resolveFullName } from './bind';
import { conforms } from './conformance';
import { sortOf, type Contract } from './contracts';
import { clashSentence, isAsserted, hasStructuredType, sharedDefinitions, type Denotation } from './defining-equation';
import { refText, type ExprNode } from './expr';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf, subjectTypeOf } from './inheritance';
import { featureOfValue, isGivenElsewhere, reachesAnything, redefinedLine, type Obligation, type RefusalReach } from './obligations';
import { readingBeside, STEP_KINDS } from './path-values';
import { defaultsBound, elementOf, endByType, isPackage, isPlainName, isType, Named, namesIn, pathOf, secondNames, spelled, stepsOf, subjectOf, variantsOfOne } from './asked-names';
import { namesReadIn } from './relations';
import { OF_WHICH } from './released-values';
import { withBody, type AskedByName } from './asked-of';
import { aboutOneNamed, askedByOthers, satisfyNaming } from './requirement-readings';
import { statesValue } from './states-value';
import { noValueOf } from './values-of-none';
import { featureAt, mayBeAbsent } from './whole-system';

/** Where the value asked for is: in `root`, by `path` from it; at `root` itself where that is empty. */
export interface Place {
  /** A usage of a package, or a type: the thing is then any one of it. */
  root: ElementRecord;
  path: string;
  /** What is there. */
  feature: ElementRecord;
}

const isWritten = (el: ElementRecord): boolean => el.attrs.isLibrary !== true && el.attrs.implicit !== true;

/** What `root` has at `path`: a value of a part in it is not also one of its own (`s.p.b` is no `s.b`). */
function at(definitions: ReturnType<typeof sharedDefinitions>, root: ElementId, path: string): Denotation | undefined {
  const values = definitions.denote(root);
  const [first] = /^(?:'(?:\\.|[^'\\])*'|[^.]+)/.exec(path) ?? [''];
  return values.get(first)?.instance === definitions.instanceNameOf(root) ? values.get(path) : undefined;
}

/** The place a name gives, however it is spelled: `P::h2::x`, `P::h2.x` and `h2.x`, or `P::H2::x` for that of any H2. */
export function placeNamed(model: Model, spelling: string, within = 8): Place | undefined {
  const definitions = sharedDefinitions(model);
  const place = placeBy(model, spelling, (root, steps) => at(definitions, root.id, pathOf(steps))?.feature);
  // What `part pp : T = top.a;` has is what top's a has, and so it is where `bind pp = top.a;` says no more of pp.
  const of = place === undefined || place.path === '' ? undefined : (definitions.equatedPart(place.root, place.root.ownerId!)?.path ?? place.root.attrs.value);
  if (place === undefined || typeof of !== 'string' || !isUsage(place.root.eClass) || !isPlainName(of)) return place;
  const steps = namesIn(of);
  const from = new Named(model).begin(steps, place.root.ownerId);
  if (within === 0 || from === undefined || !isPackage(from.el.ownerId === null ? undefined : model.get(from.el.ownerId))) return undefined;
  return placeNamed(model, [effectiveQualifiedName(model, from.el.id), ...from.rest.map(spelled)].join('::') + `.${place.path}`, within - 1);
}

/** The value a name is of by the types on the way, where what it is there is not read ({@link placeNamed} gives none). */
export const valueNamed = (model: Model, spelling: string): ElementRecord | undefined =>
  placeBy(model, spelling, (root, steps) => {
    const hit = featureAt(model, root, steps);
    return hit !== undefined && (hit.eClass === 'ReferenceUsage' || statesValue(model, hit)) ? hit : undefined;
  })?.feature;

/** What a text may start in: the elements of no owner, the packages, and these and the types by the last name each has. */
const holdersOfModel = new WeakMap<Model, { rev: number; top: ElementRecord[]; packages: ElementRecord[]; byName: ReadonlyMap<string, ElementRecord[]> }>();
const lastOf = (name: string): string => name.split('::').at(-1)!;
function holdersIn(model: Model): { top: ElementRecord[]; packages: ElementRecord[]; byName: ReadonlyMap<string, ElementRecord[]> } {
  let hit = holdersOfModel.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    const written = model.all().filter(isWritten);
    const byName = new Map<string, ElementRecord[]>();
    for (const el of written) if (isPackage(el) || isType(el)) { const name = lastOf(`::${model.qualifiedName(el.id)}`); byName.set(name, [...(byName.get(name) ?? []), el]); }
    holdersOfModel.set(model, (hit = { rev: model.rev, top: written.filter((c) => c.ownerId === null), packages: written.filter(isPackage), byName }));
  }
  return hit;
}

function placeBy(model: Model, spelling: string, featureOf: (root: ElementRecord, steps: readonly string[]) => ElementRecord | undefined): Place | undefined {
  const steps = namesIn(spelling);
  const { top, packages, byName } = holdersIn(model);
  const held = (el: ElementRecord | undefined, name: string): ElementRecord | undefined =>
    (el === undefined ? top : model.children(el.id)).find((c) => isUsage(c.eClass) && effectiveNameOf(model, c) === name);
  for (let i = 0; i < steps.length; i++) {
    const within = steps.slice(0, i).join('::');
    // What is in no package is in one that has no name.
    for (const el of i === 0 ? [undefined, ...packages] : (byName.get(lastOf(within)) ?? [])) {
      // A name alone is one of a package: `x` says of no type whose x it is, `H2::x` does.
      if (i > 0 && (el === undefined || !`::${model.qualifiedName(el.id)}`.endsWith(`::${within}`))) continue;
      const root = isPackage(el) ? held(el, steps[i]!) : el;
      if (root === undefined) continue;
      const inside = steps.slice(root === el ? i : i + 1);
      const feature = inside.length === 0 ? (root === el ? undefined : root) : featureOf(root, inside);
      if (feature !== undefined) return { root, path: pathOf(inside), feature };
    }
  }
  // `Q::lamp.w`, where Q has the lamp of another package by a public import, or by an alias.
  const { el: root, rest } = new Named(model).begin(steps, null) ?? { el: undefined, rest: [] };
  if (root === undefined || !isWritten(root) || !(isType(root) || (isUsage(root.eClass) && isPackage(root.ownerId === null ? undefined : model.get(root.ownerId))))) return undefined;
  const feature = rest.length === 0 ? (isType(root) ? undefined : root) : featureOf(root, rest);
  return feature && { root, path: pathOf(rest), feature };
}

/** The thing of a package, and the path in it, that `text` names where it is said in `scope`: `sys.r` is w where that r is given as w. */
export function whereNamed(model: Model, written: string, scope: ElementId | null, within = 8): { top: ElementRecord; path: string } | 'in a type' | undefined {
  // `(w)` is w: of one, a list is that one.
  const text = /^\s*\((.*)\)\s*$/s.exec(written)?.[1]!.trim() ?? written;
  if (within === 0 || !isPlainName(text)) return undefined;
  const definitions = sharedDefinitions(model);
  const names = new Named(model);
  const steps = namesIn(text);
  const { el: first, rest } = names.begin(steps, scope) ?? { el: undefined, rest: [] };
  const top = first && names.above(first);
  if (first === undefined || top === undefined) return undefined;
  // A part of a type is that of each of it, and of no other thing; what a reference of it is may be given anywhere.
  if (isType(top)) return first.id !== top.id && first.eClass !== 'ReferenceUsage' && first.attrs.isRef !== true && first.attrs.value === undefined && steps.length === 1 ? 'in a type' : undefined;
  const line = [first, ...model.ancestors(first.id)];
  const to = line.slice(0, line.indexOf(top)).reverse().map((el) => effectiveNameOf(model, el));
  if (to.includes(undefined)) return undefined;
  const path = [...(to as string[]), ...rest];
  // Only a step below `top` asks what its scope denotes; a promise placed at the top itself does not walk it.
  const values = path.length === 0 ? undefined : definitions.denote(top.id);
  for (let i = 0; i <= path.length; i++) {
    const here = i === 0 ? top : values!.get(pathOf(path.slice(0, i)))?.feature;
    if (here === undefined || here.attrs.initialValue === true) return undefined;
    const equated = here.ownerId === null ? undefined : definitions.equatedPart(here, here.ownerId);
    const given = equated?.path ?? here.attrs.value;
    if (given === undefined) {
      if (i > 0 && isGivenElsewhere(model, values!, pathOf(path.slice(0, i)))) return undefined;
      continue;
    }
    return typeof given !== 'string' ? undefined : whereNamed(model, [given, ...path.slice(i).map(spelled)].join('.'), equated?.from ?? here.ownerId, within - 1);
  }
  return { top, path: pathOf(path) };
}

/** What one more of a type is written as. One of another kind (a requirement, an action, a connection) is not read by itself. */
const USAGE_OF: Readonly<Record<string, string>> = { PartDefinition: 'PartUsage', ItemDefinition: 'ItemUsage', PortDefinition: 'PortUsage', AttributeDefinition: 'AttributeUsage' };

/** The model as it is read for one question. */
export interface AskedReading {
  model: Model;
  /** The thing, and those it has to do with: each a usage of a package, the one more of a type, or a type that is read as it is written. */
  roots: readonly ElementId[];
  /** Those of them of which it reads a number alone: what is said of that one counts, and nothing else of theirs. */
  read: ReadonlySet<ElementId>;
  /** The contexts in which a requirement is asked of one of them, or of a part in it: of which. */
  asked: ReadonlyMap<ElementId, ElementId>;
  /** Those that name one of these, or what is in it, by a value of their subject, and those of which it is not found what they name. */
  askedOf: ReadonlySet<ElementId>;
  /** The requirements that are: what one of them says of every one of a type is said there of these. */
  onEvery: ReadonlySet<ElementId>;
  /** What may be asked by name of a part of one of them, by the name of that part, or of any the subject may be, and is not told: why. */
  open: readonly { requirement: ElementId; name?: string; why: string }[];
  /** Is it found what a requirement names as its subject? It is asked of that by name then, wherever the subject itself is read. */
  isPlaced: (requirement: ElementId) => boolean;
  /** The name of the value asked for, where it is in the first of them. */
  at?: string;
  /** The type, by the name of the one more that is put there for it. */
  named?: { one: string; type: string };
}

/** What is asked: `root` and `others`, which it is found to have to do with, and `read`, of which it reads a number; with each of
 * `requirements` asked of every one of these things and of every part in them that its subject may be, and what is asked by name asked
 * where it is (`named`, {@link ./asked-of}). */
export interface AskedQuestion {
  root: ElementRecord;
  others: readonly ElementId[];
  read: readonly ElementId[];
  requirements: readonly Contract[];
  named?: Pick<AskedByName, 'of' | 'isPlaced'>;
}

/**
 * The reading of `model` for `questions`: with one more of each type that is asked about, and with what is asked of each of the things
 * beside it. It is one model for all of them, and each question has its own things in it.
 */
export function askedReadings(model: Model, questions: readonly AskedQuestion[]): AskedReading[] {
  const more = new Map<ElementId, ElementRecord>();
  const put = (el: Pick<ElementRecord, 'id'> & Partial<ElementRecord>): void => { if (!more.has(el.id)) more.set(el.id, el as ElementRecord); };
  const definitions = sharedDefinitions(model);
  let taken: Set<string | undefined> | undefined;
  const readings = questions.map(({ root, others, read, requirements, named }): Omit<AskedReading, 'model'> => {
    let first: { id: ElementId; name: string; ownerId: ElementId | null; from: ElementId } = { id: root.id, name: effectiveNameOf(model, root) ?? '', ownerId: root.ownerId, from: root.id };
    let one: AskedReading['named'];
    const eClass = USAGE_OF[root.eClass];
    if (eClass !== undefined) {
      const ownerId = model.ancestors(root.id).find((a) => isPackage(a))?.id ?? null;
      const id = `asked::${root.id}`;
      let name = more.get(id)?.declaredName;
      if (name === undefined) {
        taken ??= new Set(model.all().map((e) => e.declaredName));
        name = `one_of_${(root.declaredName ?? '').replace(/\W/g, '_')}`;
        while (taken.has(name)) name += '_';
        taken.add(name);
      }
      put({ id, eClass, declaredName: name, ownerId, attrs: { asked: true } } as ElementRecord);
      put({ id: `${id}::type`, eClass: 'FeatureTyping', ownerId: id, source: [id], target: [root.id], attrs: { asked: true } } as ElementRecord);
      first = { ...first, id, name, ownerId };
      const at = ownerId === null ? '' : `${effectiveQualifiedName(model, ownerId)}::`;
      one = { one: `${at}${name}`, type: effectiveQualifiedName(model, root.id) };
    }
    const things = [first, ...[...others, ...read].map((id) => { const el = model.require(id); return { id, name: effectiveNameOf(model, el) ?? '', ownerId: el.ownerId, from: id }; })];
    const asked = new Map<ElementId, ElementId>();
    const askedOf = new Set<ElementId>();
    const open: { requirement: ElementId; name?: string; why: string }[] = [];
    for (const thing of requirements.length > 0 || named !== undefined ? things : []) {
      // A type of a kind that is not made by itself is read as it is written, and so is what is asked of it.
      if (thing.id === thing.from && isType(model.require(thing.from))) continue;
      const parts = partsOfThing(model, thing.from);
      const within = definitions.instanceNameOf(thing.from);
      const byName = named?.of(model.require(thing.from)) ?? { at: [], open: [] };
      const nameAt = (place: readonly string[]): string => [thing.id === thing.from ? within : one!.one, ...place].join('::');
      for (const { requirement, place, why } of byName.open) open.push({ requirement, why, ...(place === undefined ? {} : { name: nameAt(place) }) });
      const there = byName.at.flatMap(({ requirement, place, body }) => {
        if (aboutOneNamed(model, requirement)) askedOf.add(requirement);
        if (parts.has(pathOf(place))) return [{ r: { id: requirement }, at: pathOf(place), body }];
        open.push({ requirement, name: nameAt(place), why: `what \`${effectiveNameOf(model, model.require(requirement)) ?? 'a requirement'}\` asks of it is not read` });
        return [];
      });
      for (const { r, at, type, body } of [...requirements.map((r) => ({ r, at: undefined, type: r.subject!.typeId!, body: undefined })), ...there.map((x) => ({ ...x, type: undefined }))]) {
        const said = withBody(body);
        for (const [path, of] of parts) {
          if (type === undefined ? at !== path : !conforms(model, of, type)) continue;
          const id = `asked::${r.id}::${thing.id}::${path}${said.id}`;
          const attrs: Record<string, AttrValue> = { asked: true, askedThing: thing.id, ...said.attrs, ...(path === '' ? {} : { sourceChain: [thing.name, ...stepsOf(path)].map(spelled).join('.') }) };
          put({ id, eClass: 'Satisfy', ownerId: thing.ownerId, source: [path === '' ? thing.id : of], target: [r.id], attrs } as ElementRecord);
          asked.set(id, thing.id);
        }
      }
    }
    return { roots: things.map((t) => t.id), read: new Set(read), asked, askedOf, onEvery: new Set(requirements.map((r) => r.id)), open, isPlaced: named?.isPlaced ?? (() => false), ...(one === undefined ? {} : { named: one }) };
  });
  const reading = readingBeside(model, [...more.values()]);
  return readings.map((r) => ({ ...r, model: reading }));
}

/** The part or type `root` itself, by no path, and by the path to it each part in it that is one of its own, and no other one it is given. */
export function partsOfThing(model: Model, root: ElementId): ReadonlyMap<string, ElementId> {
  const definitions = sharedDefinitions(model);
  const parts = new Map<string, ElementId>([['', root]]);
  const within = definitions.instanceNameOf(root);
  const values = definitions.denote(root);
  for (const [path, d] of values) if (isPart(d) && !isGivenElsewhere(model, values, path) && [within, ...stepsOf(path)].join('::') === `${d.instance}::${definitions.nameOf(d.feature)}`) parts.set(path, d.feature.id);
  return parts;
}

/** Is it a part, or one of which nothing is said but its type? */
const isPart = ({ feature }: Pick<Denotation, 'feature'>): boolean => isUsage(feature.eClass) && !/^(Attribute|Constraint|Requirement|Calculation|Enumeration)/.test(feature.eClass) && feature.attrs.requirementRole === undefined;

/** How many of a part there are by a name, `[n]`: its number, or `undefined` where the model gives it none. Without a name, `null`. */
function countByName(model: Model, part: ElementRecord): number | undefined | null {
  const written = redefinedLine(model, part.id).map((id) => model.require(id)).find((f) => typeof f.attrs.multiplicity === 'string' && f.attrs.multiplicity.trim() !== '');
  const least = written === undefined ? '' : String(written.attrs.multiplicity).replace(/[[\]]/g, '').split('..')[0]!.trim();
  if (/^(?:\d+|\*|)$/.test(least)) return null;
  const n = isPlainName(least) ? resolveFullName(model, namesIn(least).map(spelled).join('::'), written!.ownerId) : undefined;
  return n?.attrs.value === undefined || n.attrs.defaultValue === true || !/^\d+$/.test(String(n.attrs.value).trim()) ? undefined : Number(n.attrs.value);
}


/**
 * The requirements that say what every one of a type has to meet: those with a subject that no value binds, neither there nor in each
 * that is of them, that nothing is said to satisfy ({@link ./asked-of}), and that no other asks for them.
 */
export function onTypes(model: Model, contracts: readonly Contract[]): Contract[] {
  const byOthers = askedByOthers(model, contracts);
  const satisfied = satisfyNaming(model);
  // A definition says what its requirements ask, with the limits each of them gives: where it has one, it asks nothing itself.
  const hasIts = new Set(contracts.flatMap((c) => (isUsage(model.get(c.id)?.eClass ?? '') ? generalizationsOf(model, c.id).filter(isType).map((g) => g.id) : [])));
  return contracts.filter((c) => !satisfied.has(c.id) && !byOthers.has(c.id) && !hasIts.has(c.id) && c.subject?.typeId != null && subjectOf(model, c.id)?.attrs.value === undefined);
}

/** Does the requirement `id`, or one it is of, assert something of its subject? */
export const assertsOfSubject = (model: Model, id: ElementId): boolean =>
  [model.require(id), ...generalizationsOf(model, id)].some((g) => g.attrs.isLibrary !== true && model.descendants(g.id).some(isAsserted));

/* ── What holds of it ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** What is said in one: a relation, or a requirement with its clauses under its own assumptions. */
export interface Statement {
  rows: readonly Obligation[];
  /** The requirement it is. */
  contract?: Contract;
}

export interface Facts<S extends Statement> {
  /** What holds of the thing and of those it has to do with. */
  held: ReadonlySet<S>;
  /** Usages of a package it turns out to have to do with, that the reading does not hold whole yet. */
  more: ElementId[];
  /** Those of which it reads a number, that the reading does not hold whole yet. */
  read: ElementId[];
  /** Is the value of that name one of these things'? */
  isOfThing(symbol: string): boolean;
  /** Is it a number of another thing the model has, and neither of the one asked about nor of a type or a package? What is read of it brings it in here. */
  isOfOther(symbol: string): boolean;
  /** Is it a number of no thing, with a value or without: of a package itself, or of a requirement? */
  isOfNobody(symbol: string): boolean;
  /** Is it a number of one that the one asked about reads a number of, by itself, by a constant that is given one, or by what such another says of itself? */
  isNeeded(symbol: string): boolean;
  /** Does the one asked about read this number, by itself or by what one of these is worked out from? */
  isRead(symbol: string): boolean;
  /** May `statement`, which is not read and would reach `reach`, be about any of these? */
  concerns: (statement: S, reach: RefusalReach) => boolean;
  /** The parts these need not have (`part e : D[0..1]`, or one of several variants), and the one asked for is not in, that `statement` is about. */
  absent: (statement: S) => string[];
  /** Those of these parts that `name` is one of, or in. */
  absentAt: (name: string) => string[];
  /** Those of these parts that a relation of what they are in, or of anyone else, reads: what these have is one thing with it and another without. */
  readAbsent: ReadonlySet<string>;
  /** Things of a type that a relation held here names, `bind D::u = p.x`, of which it does not say whether it holds of them too. */
  alongside: ElementId[];
  /** The things a number of which a relation of a package reads beside these. */
  lenders: ElementId[];
  /**
   * Does `statement` give a value of no thing at all, one of a package or of a requirement, that something limits? What it is worked
   * out from is limited with it: `attribute massActual = car.dry + car.fuel;`, and `massActual <= 2000.0` required.
   */
  limitsOutside: (statement: S) => boolean;
  /** Features of these of which no row says what is not read: two values are inherited, or it is not known what a reference is given. */
  silent: Silent[];
}

/** Something of a thing that is not read, though no row says so. */
export interface Silent {
  symbol: string;
  feature: ElementRecord;
  name: string;
  why: string;
  /** It leaves open the ends of what is worked out from it or limited with it, and not whether there is such a thing. */
  isOwn?: true;
  /** Nothing can be as it says, so there is no such thing. */
  isNone?: boolean;
}

/** Is it a thing, and not a statement about some? */
export const isThing = (el: ElementRecord): boolean => isUsage(el.eClass) && !/^(Constraint|Requirement|Concern|Calculation|Satisfy|View|Rendering)|Case/.test(el.eClass) && el.attrs.requirementRole === undefined;

/** What the names of a reading begin with: the elements its packages hold. */
class Tops {
  private readonly named = new Map<string, ElementRecord>();
  constructor(model: Model) {
    for (const el of model.all()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true || !(isUsage(el.eClass) || isType(el)) || !isPackage(el.ownerId === null ? undefined : model.get(el.ownerId))) continue;
      const name = effectiveQualifiedName(model, el.id);
      if (!this.named.has(name)) this.named.set(name, el);
    }
  }
  all(): ElementRecord[] {
    return [...this.named.values()];
  }
  /** The one the name `name` is of, or `undefined` where that is a package's own. */
  of(name: string): ElementRecord | undefined {
    for (let i = name.indexOf('::'); ; i = name.indexOf('::', i + 2)) {
      const hit = this.named.get(i < 0 ? name : name.slice(0, i));
      if (hit !== undefined || i < 0) return hit;
    }
  }
}

/** The things a model has of its types: which they are, and which of them have to be there. */
function thingsOf(model: Model, tops = new Tops(model)) {
  const definitions = sharedDefinitions(model);
  const holdersOf = (type: ElementRecord): ElementRecord[] =>
    tops.all().filter((el) => isThing(el) && el.attrs.asked !== true && (conforms(model, el.id, type.id) || [...definitions.denote(el.id).values()].some((d) => conforms(model, d.reader, type.id) || conforms(model, d.feature.id, type.id))));
  /** Need it be there: no variant, and not `[0..1]`? */
  const isNeededPart = (f: ElementRecord): boolean => f.attrs.isVariant !== true && !mayBeAbsent(model, f);
  /** Has each part on the way to `path` to be there? */
  const isThere = (id: ElementId, path: string, isWhole = false): boolean => {
    const values = definitions.denote(id);
    const all = stepsOf(path);
    // A name alone may stand for that of a part in it: `s.b` for `s.p.b`.
    if (values.get(pathOf(all.slice(0, 1)))?.instance !== definitions.instanceNameOf(id)) return false;
    const steps = all.slice(0, isWhole ? undefined : -1);
    return steps.every((_, i) => { const by = values.get(pathOf(steps.slice(0, i + 1))); return by !== undefined && isNeededPart(by.feature); });
  };
  /** Is `el` one of `type`, or has it one, that has to be there? */
  const hasOne = (el: ElementRecord, type: ElementRecord): boolean => {
    if (!isNeededPart(el)) return false;
    if (conforms(model, el.id, type.id)) return true;
    return [...definitions.denote(el.id)].some(([path, d]) => {
      const isIt = conforms(model, d.feature.id, type.id);
      return (isIt || conforms(model, d.reader, type.id)) && isThere(el.id, path, isIt);
    });
  };
  return { tops, holdersOf, isThere, hasOne };
}

/**
 * Who says `r`, where a type asserts it of numbers that are none of its own: `part def Unused { assert constraint { m <= 5.0 } }` says
 * nothing of the m beside it where the model has nothing of the type, and where each need not be there that is not told.
 */
export function assertedBy(model: Model): (r: Obligation) => { type: ElementRecord; is: 'none' | 'perhaps one' } | undefined {
  const { tops, holdersOf, hasOne } = thingsOf(model);
  const known = new Map<ElementId, 'one' | 'none' | 'perhaps one'>();
  return (r) => {
    const type = r.role === 'axiom' && r.source === 'assert' && r.instance === undefined && r.vars.length > 0 ? tops.of(placeOf(model, r)) : undefined;
    if (type === undefined || !isType(type) || /^(?:Requirement|Constraint|Calculation|Concern|View|Metadata)|Case/.test(type.eClass)) return undefined;
    if (r.vars.some((v) => { const of = tops.of(v.qualifiedName); return of !== undefined && isType(of); })) return undefined;
    let is = known.get(type.id);
    if (is === undefined) {
      const holders = holdersOf(type);
      known.set(type.id, (is = holders.length === 0 ? 'none' : holders.some((el) => hasOne(el, type)) ? 'one' : 'perhaps one'));
    }
    return is === 'one' ? undefined : { type, is };
  };
}

/** Where the statement `row` is made: the name of the instance it is read for, or of what holds it. */
function placeOf(model: Model, row: Obligation): string {
  const definitions = sharedDefinitions(model);
  if (row.instance?.path !== undefined) {
    // What a part of it asserts is read with the names of the whole, `P` for `P::k`, and says in its own which part that is.
    const at = row.element.id.slice(row.element.id.indexOf('@') + 1);
    return at.startsWith(`${row.instance.path}::`) ? at : row.instance.path;
  }
  if (row.instance !== undefined) return definitions.instanceNameOf(row.instance.contextId);
  const el = elementOf(model, row);
  // What a value of a package is, that value says.
  if (el !== undefined && row.source === 'feature-value' && isPackage(model.get(el.ownerId ?? ''))) return definitions.instanceNameOf(el.id);
  return el?.ownerId == null ? '' : definitions.instanceNameOf(el.ownerId);
}

/** The symbol whose value the row states. */
function definedBy(row: Obligation): string | undefined {
  if (row.source !== 'feature-value') return undefined;
  if (row.instance?.symbol !== undefined) return row.instance.symbol;
  const id = featureOfValue(row)!;
  return row.vars.find((v) => v.featureId === id)?.qualifiedName ?? row.element.qualifiedName;
}

/**
 * The values that something limits, as the test of one: a relation reads it, or a value that is limited is worked out from it, or it
 * is of a kind not every number is of. `attribute c : Real = p.b + 1.0;` says nothing of `p.b` where nothing limits c.
 */
function limitedAmong(model: Model, statements: readonly Statement[], unread: readonly { s: Statement; reach: RefusalReach }[]): (row: Obligation) => boolean {
  const limited = new Set<ElementId>();
  let all = false;
  const limit = (ids: Iterable<ElementId>): void => { for (const id of ids) if (!limited.has(id)) for (const g of model.has(id) ? redefinedLine(model, id) : [id]) limited.add(g); };
  const values: { of: ElementId; row: Obligation; reads: readonly ElementId[]; anything: boolean }[] = [];
  const known = new Set<string>();
  const take = (row: Obligation, reads: readonly ElementId[], anything: boolean): void => {
    const of = featureOfValue(row);
    if (of === undefined) { limit(reads); all ||= anything; return; }
    values.push({ of, row, reads: reads.filter((id) => id !== of), anything });
    const symbol = definedBy(row)!;
    const v = row.vars.find((x) => x.qualifiedName === symbol);
    if (known.has(symbol) || row.valueIsLimited === true || sortOf(model, of) === 'Int' || v?.restricted !== undefined) limit([of]);
    known.add(symbol);
  };
  for (const { rows } of statements) for (const row of rows) take(row, row.vars.map((v) => v.featureId), false);
  for (const { s, reach } of unread) for (const row of s.rows) take(row, [...reach.features, ...(reach.extraDeps ?? [])], reachesAnything(reach));
  const isLimited = (of: ElementId): boolean => all || redefinedLine(model, of).some((id) => limited.has(id));
  const waiting = new Set(values);
  for (let grew = true; grew; ) {
    grew = false;
    for (const v of waiting) {
      if (!isLimited(v.of)) continue;
      waiting.delete(v);
      limit(v.reads);
      all ||= v.anything;
      grew = true;
    }
  }
  return (row) => { const of = featureOfValue(row); return of !== undefined && isLimited(of); };
}

/**
 * `rows` without what is not read of a requirement at the one it names as its subject, `subject x : D = w;`, where the requirement itself
 * reads the same of the same: it is asked of w once, however often it is said.
 */
function readOnce(model: Model, rows: readonly Obligation[]): readonly Obligation[] {
  const definitions = sharedDefinitions(model);
  /** What the subject is where the requirement itself reads the clause: the thing all it reads of it is of. */
  const own = new Map<string, string>();
  for (const r of rows) {
    const id = r.role !== 'axiom' && r.encodable === true && r.instance?.path === undefined ? (r.instance?.contextId ?? r.requirement?.id) : undefined;
    const subject = id === undefined || !aboutOneNamed(model, id) ? undefined : subjectOf(model, id);
    const name = subject && effectiveNameOf(model, subject);
    const of = new Set(r.vars.filter((v) => namesIn(v.path)[0] === name).map((v) => namesIn(v.qualifiedName).slice(0, 1 - namesIn(v.path).length || undefined).join('::')));
    if (name !== undefined && of.size === 1) own.set(`${r.instance?.baseId ?? r.element.id} ${id!}`, [...of][0]!);
  }
  return own.size === 0 ? rows : rows.filter(({ encodable, instance }) => {
    const at = encodable === true || instance === undefined ? undefined : model.get(instance.contextId);
    const requirement = at?.eClass === 'Satisfy' ? at.target?.[0] : at?.id;
    const of = requirement === undefined ? undefined : own.get(`${instance!.baseId} ${requirement}`);
    return of === undefined || (at!.id !== requirement && of !== definitions.subjectInstance(at!.id)?.instance);
  });
}

/** What is asserted in one sentence, `a <= b and c < d`, as what each half says: it is of what that half reads, and of nothing else. */
function eachSaid(row: Obligation): Obligation[] {
  const { node } = row;
  if (row.role !== 'axiom' || row.source !== 'assert' || row.encodable !== true || node?.kind !== 'binary' || node.op !== 'and') return [row];
  return [node.left, node.right].flatMap((half) => { const names = new Set(namesReadIn(half)); return eachSaid({ ...row, node: half, vars: row.vars.filter((v) => names.has(v.path)) }); });
}

/**
 * `rows` with the values they name by a type, `bind Bus::v = Pack::v;` in a rack, read as those of what the model has of it: of the
 * one Bus, or of the one more that is asked about. Where there are several, each with a value of its own, such a relation does not say
 * of which it holds, and is not read ({@link ./released-values} has the same rule for a value that is released).
 */
export function readByType(r: AskedReading, filed: readonly Obligation[]): readonly Obligation[] {
  const rows = readOnce(r.model, filed).flatMap(eachSaid);
  const { model } = r;
  const definitions = sharedDefinitions(model);
  let tops: readonly ElementRecord[] | undefined;
  const known = new Map<ElementId, Map<string, Denotation>>();
  /** In how many things each of these features was found. */
  const found = new Map<ElementId, number>();
  /** The values of the feature `id` that things of `type` have, each by its symbol. */
  const valuesOf = (type: ElementId, id: ElementId): Map<string, Denotation> => {
    let hit = known.get(id);
    if (hit !== undefined) return hit;
    known.set(id, (hit = new Map()));
    tops ??= model.all().filter((el) => isWritten(el) && isThing(el) && isPackage(model.get(el.ownerId ?? '')));
    const own = tops.filter((t) => r.roots[0] === t.id && t.attrs.asked === true && conforms(model, t.id, type));
    for (const t of own.length > 0 ? own : tops) {
      for (const d of definitions.denote(t.id).values()) if (redefinedLine(model, d.feature.id).includes(id) && conforms(model, d.reader, type)) {
        found.set(id, (found.get(id) ?? 0) + 1);
        hit.set(definitions.symbolOf(d), d);
      }
    }
    return hit;
  };
  /** The value each symbol is given. */
  const given = new Map<string, Obligation>();
  for (const row of rows) { const symbol = definedBy(row); if (symbol !== undefined && !given.has(symbol)) given.set(symbol, row); }
  const counted = new Map<ElementId, number>();
  /** How many things of `type` there are, whether or not their values are found: parts of a package, and parts in these. One more that is asked about is the only one. */
  const countOf = (type: ElementId): number => {
    let n = counted.get(type);
    if (n === undefined) {
      const all = tops ?? [];
      const own = all.filter((t) => r.roots[0] === t.id && t.attrs.asked === true && conforms(model, t.id, type));
      const names = new Set<string>();
      for (const t of own.length > 0 ? own : all) {
        if (conforms(model, t.id, type)) names.add(definitions.instanceNameOf(t.id));
        for (const d of definitions.denote(t.id).values()) if (STEP_KINDS.has(d.feature.eClass) && conforms(model, d.feature.id, type)) names.add(`${d.instance}::${definitions.nameOf(d.feature) ?? ''}`);
      }
      counted.set(type, (n = names.size));
    }
    return n;
  };
  /**
   * Is a value that has one, which the things of its type have no name for here, one number for all of them? Where it is given, by nobody
   * else, and with what is one for all: a number, a value of the package or of one thing, or another such value of the type.
   */
  const isOneForAll = (symbol: string, id: ElementId, seen: readonly string[] = []): boolean => {
    const row = given.get(symbol);
    if (row === undefined || seen.includes(symbol)) return false;
    if (rows.some((r) => { const of = featureOfValue(r); return of !== undefined && of !== id && redefinedLine(model, of).includes(id); })) return false;
    return row.vars.every((x) => x.qualifiedName === symbol || !model.ancestors(x.featureId).some(isType) || isOneForAll(x.qualifiedName, x.featureId, [...seen, symbol]));
  };
  const types = new Map<string, ElementRecord | undefined>();
  /** The type whose value `v` is by its name. */
  const typeNamed = (at: ElementRecord, v: Obligation['vars'][number]): ElementRecord | undefined => {
    const end = endByType(model, v);
    if (end !== undefined) return end;
    const steps = namesIn(v.path);
    const owner = model.get(v.featureId)?.ownerId;
    if (steps.length < 2 || owner == null || !isType(model.require(owner))) return undefined;
    const name = steps.slice(0, -1).map(spelled).join('::');
    const key = `${at.ownerId} ${name}`;
    if (!types.has(key)) types.set(key, resolveFullName(model, name, at.ownerId));
    const type = types.get(key);
    return type !== undefined && isType(type) ? type : undefined;
  };
  return rows.map((row) => {
    const el = elementOf(model, row);
    if (el === undefined) return row;
    let isOpen = false;
    const vars = row.vars.map((v) => {
      const type = v.instance === undefined ? typeNamed(el, v) : undefined;
      if (type === undefined || model.ancestors(el.id).some((a) => conforms(model, a.id, type.id))) return v;
      const values = [...valuesOf(type.id, v.featureId)];
      // One symbol for several is one number where a value is given with `=`. By an equation each has it for what else is said of that one.
      // And where the value of one of them is not found, that of the others is not its own.
      const [n, seen] = [countOf(type.id), found.get(v.featureId) ?? 0];
      if (values.length > 1 || (seen > 1 && values.some(([, d]) => d.feature.attrs.value === undefined)) || (seen < n && !isOneForAll(v.qualifiedName, v.featureId))) isOpen = true;
      if (values.length !== 1 || values[0]![0] === v.qualifiedName) return v;
      const [symbol, d] = values[0]!;
      return { ...v, qualifiedName: symbol, instance: { path: d.instance, reader: d.reader, enclosing: d.enclosing } };
    });
    return isOpen && row.encodable === true ? { ...row, encodable: OF_WHICH } : vars.some((v, i) => v !== row.vars[i]) ? { ...row, vars } : row;
  });
}

const symbolsIn = (rows: readonly Obligation[]): string[] => rows.flatMap((r) => r.vars.map((v) => v.qualifiedName));

/** Is it typed by an enumeration that is read as the kind of number it is of? */
const isOfListedNumbers = (model: Model, id: ElementId): boolean =>
  model.has(id) && isReadAsNumber(model, id) && redefinedLine(model, id).some((g) => model.typesOf(g).some((t) => t.eClass === 'EnumerationDefinition'));
const isReadAsNumber = (model: Model, id: ElementId): boolean => statesValue(model, model.require(id)) && !hasStructuredType(model, model.require(id));

/** `c = g.w` said of two names, by a binding or an assertion: they are one value, and what is said of either is said of both. */
const isOneValue = ({ source, node }: Obligation): boolean => source === 'bind' || (source === 'assert' && node?.kind === 'binary' && node.op === '==' && node.left.kind === 'ref' && node.right.kind === 'ref');

type Unread<S> = readonly { s: S; reach: RefusalReach }[];

/**
 * Of `statements`, all of them read, those that hold of the thing `r` was made for, starting from the value `measure`, of the
 * feature `measured`; `unread` are those that are not, with what each would reach.
 */
export function factsOf<S extends Statement>(r: AskedReading, measure: string, measured: ElementId, statements: readonly S[], unread: Unread<S>): Facts<S> {
  const near = factsAbout({ ...r, roots: r.roots.filter((id) => !r.read.has(id)) }, measure, measured, statements, unread);
  return near.more.length > 0 || !near.readsNumbers ? near : factsAbout(r, measure, measured, statements, unread, near);
}

/** What {@link factsAbout} finds, for what is found beside it. */
interface Found<S extends Statement> extends Facts<S> {
  roots: ReadonlySet<ElementId>;
  symbols: ReadonlySet<string>;
  /** Does it read a number of another thing, or a constant that is one value with another? */
  readsNumbers: boolean;
  /** Is it said in one of these? */
  says(statement: S): boolean;
}

/**
 * The facts of the things `r.roots`; or, beside those of `near`, what is said of the numbers that these read of others: of each of
 * those things what has to do with such a number, by whatever it is worked out from or limited with.
 */
function factsAbout<S extends Statement>(r: AskedReading, measure: string, measured: ElementId, statements: readonly S[], unread: Unread<S>, near?: Found<S>): Found<S> {
  const { model } = r;
  const definitions = sharedDefinitions(model);
  const tops = new Tops(model);
  const roots = new Set(r.roots);
  const more: ElementId[] = [];
  const join = (name: string, orType = false): boolean => {
    const top = tops.of(name);
    if (top === undefined || roots.has(top.id) || !(isThing(top) || (orType && isType(top)))) return false;
    roots.add(top.id);
    more.push(top.id);
    return true;
  };
  /** `name`, or where that is a type each thing of a package that is or has one of it: what is said in the type is said by all of these, and by nobody where there are none. */
  const joinAll = (name: string): boolean => {
    const type = tops.of(name);
    if (type === undefined || !isType(type) || !isMade) return join(name, true);
    return holdersOf(type).map((el) => join(effectiveQualifiedName(model, el.id))).some(Boolean);
  };
  const { holdersOf, isThere, hasOne } = thingsOf(model, tops);
  /** Is it one more of `type` that is asked about? */
  const isAskedOf = (type: ElementRecord): boolean => model.require(r.roots[0]!).attrs.asked === true && conforms(model, r.roots[0]!, type.id);
  const alongside = new Set<ElementId>();
  /** The things a number of which a relation of a package reads beside these: they have to be there for it. */
  const lenders = new Set<ElementId>();
  /**
   * The things whose value `D::u` in `st` is, by the symbol all things of the type share: the one the model has. Asked of one more of the
   * type it is that one's, and of several with one number it is no matter whose; that the others can be is then not said.
   */
  const joinNamed = (st: Statement, type: ElementRecord): boolean => {
    if (!isMade) return join(effectiveQualifiedName(model, type.id), true);
    const holders = holdersOf(type);
    if (isAskedOf(type) || holders.length > 1) { if (isOneValue(st.rows[0]!)) for (const el of holders) alongside.add(el.id); return false; }
    return join(effectiveQualifiedName(model, (holders[0] ?? type).id), true);
  };
  const named = new Named(model);
  // What is asked of every one of a type is asked of each part there is of it, and says of these what it reads of them there: `s.r.y`, of
  // the part that r of that one is. That the whole of it refers to these otherwise says nothing of them.
  if (near === undefined && r.roots.some((id) => isThing(model.require(id)))) {
    const isOfThese = (instance: string): boolean => roots.has(tops.of(instance)?.id ?? '');
    /** The references by which one of `type`, in each thing that is or has one, comes to these. */
    const waysOf = (type: ElementRecord): { el: ElementRecord; by: Set<ElementId> }[] => holdersOf(type).filter((el) => !roots.has(el.id)).flatMap((el) => {
      const values = definitions.denote(el.id);
      const by = new Set<ElementId>();
      for (const [path, d] of values) {
        if (!isOfThese(d.instance)) continue;
        const way = stepsOf(path).map((_, i, all) => values.get(pathOf(all.slice(0, i + 1))));
        const at = way.findIndex((x) => x !== undefined && isOfThese(x.instance)) - 1;
        if (at >= 0 && way[at] !== undefined && (conforms(model, el.id, type.id) || way.slice(0, at).some((x) => x !== undefined && conforms(model, x.feature.id, type.id)))) by.add(way[at]!.feature.id);
      }
      return by.size === 0 ? [] : [{ el, by }];
    });
    const ways = new Map<ElementId, ReturnType<typeof waysOf>>();
    for (const st of statements) {
      const type = st.contract !== undefined && r.onEvery.has(st.contract.id) ? definitions.subjectTypeOf(st.contract.id) : undefined;
      if (type === undefined) continue;
      if (!ways.has(type.id)) ways.set(type.id, waysOf(type));
      for (const { el, by } of ways.get(type.id)!) if ([...by].some((f) => st.rows.some((row) => named.mentions(row, f)))) join(effectiveQualifiedName(model, el.id));
    }
  }
  /** References whose thing is not found. */
  const unfollowed = new Map<string, ElementRecord>();
  /** Those given several, each of which has values of its own: no one is that of the reference. */
  const lists = new Map<string, ElementRecord>();
  // A part refers to another, which has to be there for it; or to several, `(o, o2)`.
  for (const id of roots) {
    const itself = model.require(id);
    if (STEP_KINDS.has(itself.eClass) && typeof itself.attrs.value === 'string' && !isPlainName(itself.attrs.value)) unfollowed.set(definitions.instanceNameOf(id), itself);
    const values = definitions.denote(id);
    for (const [path, d] of values) {
      join(d.instance);
      if (d.feature.attrs.isEnd === true || typeof d.feature.attrs.value !== 'string' || !isGivenElsewhere(model, values, path)) continue;
      const name = `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`;
      const below = [...values].find(([p]) => p.startsWith(`${path}.`));
      if (below === undefined || !(below[1].instance === name || below[1].instance.startsWith(`${name}::`))) continue;
      const each = /^\(([^()]*)\)$/.exec(d.feature.attrs.value.trim())?.[1]!.split(',').map((x) => named.start(namesIn(x.trim()), d.feature.ownerId));
      if (each === undefined || each.some((el) => el === undefined || !STEP_KINDS.has(el.eClass))) unfollowed.set(name, d.feature);
      else { lists.set(name, d.feature); for (const el of each) join(definitions.instanceNameOf(el!.id)); }
    }
  }

  // A symbol the model gives one number says the same to all who read it, and brings nobody together. So does one named by a type:
  // a reading shares it only where each has the same.
  const one = new Set<string>();
  const isShared = (symbol: string): boolean => {
    if (one.has(symbol)) return true;
    const top = tops.of(symbol);
    return top !== undefined && isType(top) && !roots.has(top.id);
  };
  const values = statements.flatMap(({ rows: [row] }) => {
    const of = definedBy(row!);
    return of === undefined ? [] : [{ of, reads: symbolsIn([row!]).filter((s) => s !== of) }];
  });
  for (let grew = true; grew; ) {
    grew = false;
    for (const v of values) if (!one.has(v.of) && v.reads.every((s) => one.has(s))) grew = one.add(v.of) !== undefined;
  }

  // A requirement, or a type that is not made by itself, is read as it is written, and so is what is asked of its values.
  const isMade = r.roots.some((id) => isThing(model.require(id)));
  // Two numbers a general and another bind one feature to are said of every one of what inherits both.
  const kindsNow = (): Set<ElementId> => new Set([...roots].flatMap((id) => [id, ...[...definitions.denote(id).values()].map((d) => d.feature.id)]).flatMap((id) => [id, ...generalizationsOf(model, id).map((g) => g.id)]));
  let kinds = kindsNow();
  const contradicted = definitions.contradictoryClashes().filter((c) => c.clash.decided);
  const isTwoNumbers = ({ instance }: Obligation): boolean => instance !== undefined && kinds.has(instance.contextId) && contradicted.some(({ context, clash }) => context.id === instance.contextId && clash.otherValue.id === instance.baseId && clash.keptValue.id === instance.featureId);

  const symbols = new Set(near?.symbols ?? [measure]);
  /** Values elsewhere that are worked out from these, and what says so: what is said of one is said of these, though it is a number. */
  const made = new Map<string, Obligation>();
  const make = ({ rows: [row] }: Statement, of = definedBy(row!)): boolean => of !== undefined && !made.has(of) && made.set(of, row!) !== undefined;
  const isLimited = limitedAmong(model, statements, unread);
  /** Is it said in no thing at all, but by a package or a requirement? The value a package has is of none. */
  const isOfNone = (row: Obligation): boolean => {
    const top = tops.of(placeOf(model, row));
    return top === undefined || !(isThing(top) || isType(top)) || featureOfValue(row) === top.id;
  };
  const isOfNoThing = (row: Obligation): boolean => featureOfValue(row) !== undefined && isOfNone(row);
  const isOfThing = (name: string): boolean => roots.has(tops.of(name)?.id ?? '');
  /** Is it one number that is no thing's: of a package itself, or of a requirement? */
  const isConstant = (name: string): boolean => {
    const top = one.has(name) ? tops.of(name) : undefined;
    return top !== undefined && !isType(top) && (!isThing(top) || (statesValue(model, top) && effectiveQualifiedName(model, top.id) === name));
  };
  const isOfNobody = (name: string): boolean => {
    const top = tops.of(name);
    return top !== undefined && !isType(top) && (!isThing(top) || (statesValue(model, top) && effectiveQualifiedName(model, top.id) === name));
  };
  /** Of the one asked about itself, and not of one it is said something with. */
  const isOwn = (name: string): boolean => tops.of(name)?.id === r.roots[0];
  const isOfOther = (name: string): boolean => {
    const top = tops.of(name);
    return top !== undefined && isThing(top) && !isOwn(name) && !isOfNobody(name);
  };
  const isAsked = (context: ElementId | undefined): boolean => context !== undefined && roots.has(r.asked.get(context) ?? '');
  const names = new Map<Statement, ElementRecord[]>();
  const namesOne = (st: Statement): boolean => {
    let hit = names.get(st);
    if (hit === undefined) names.set(st, (hit = named.of(st)));
    return hit.some((el) => roots.has(el.id) && isThing(el));
  };
  /** Does it reach one of these by a reference of another, `r.dia >= 3.0` where r is given w? */
  const namesThrough = (st: Statement): boolean => named.of(st).some((el) => !roots.has(el.id) && [...leadingFrom(el)].some((f) => st.rows.some((row) => named.mentions(row, f))));
  /** Does `row` say what a constant is that is read here: one value with another, or, where a package says it, `c == g.w * 2.0`? */
  const isGiven = (row: Obligation, name: string): boolean => {
    if (!isConstant(name) || !symbols.has(name)) return false;
    const { node } = row;
    const isIt = (side: ExprNode): boolean => side.kind === 'ref' && row.vars.some((v) => v.qualifiedName === name && v.path === refText(side));
    return isOneValue(row) || (row.source === 'assert' && isOfNone(row) && node?.kind === 'binary' && node.op === '==' && (isIt(node.left) || isIt(node.right)));
  };
  const isOfType = (name: string): boolean => { const top = tops.of(name); return top !== undefined && isType(top); };
  /**
   * Has what the path of `v` names the value `v` is? The relation of an interface is read by the names of what holds that, `o.v`, and from
   * where the interface is defined `o` may be a part of the package, or a unit.
   */
  const isValueOfNamed = (row: Obligation, v: Obligation['vars'][number]): boolean => {
    const steps = namesIn(v.path);
    const at = steps.length === 1 ? undefined : whereNamed(model, steps.slice(0, -1).map(spelled).join('.'), elementOf(model, row)?.ownerId ?? null);
    if (typeof at !== 'object') return true;
    const value = definitions.denote(at.top.id).get(pathOf([...stepsOf(at.path), steps.at(-1)!]));
    return value !== undefined && definitions.symbolOf(value) === v.qualifiedName;
  };
  /** Whose value `v` is: of a thing, or of any one of a type. A symbol a type's things share is that of the one named, or of where it is said. */
  const holderOf = (row: Obligation, v: Obligation['vars'][number]): ElementRecord | undefined => {
    const top = tops.of(v.qualifiedName);
    if (top === undefined || !isType(top)) return top;
    const by = named.topOf(row, v);
    return by !== undefined && isThing(by) && isValueOfNamed(row, v) ? by : namesIn(v.path).length === 1 ? (tops.of(placeOf(model, row)) ?? top) : top;
  };
  /** Is it said, in another or of one a requirement asks it of, of what that one has: `x <= g.w`, with a number alone of these? */
  const isOfAnother = (st: Statement): boolean => (st.contract !== undefined || !isOfNone(st.rows[0]!)) && !(symbolsIn(st.rows).some(isOfType) && namesThrough(st)) && st.rows.every((row) => {
    // What is not read may be of more than it lists.
    if (isOneValue(row) || !named.listsAll(row) || row.vars.some((v) => made.has(v.qualifiedName))) return false;
    const its = row.vars.filter((v) => v.qualifiedName !== definedBy(row));
    const notGiven = its.filter((v) => !one.has(v.qualifiedName));
    // What a requirement asks of numbers that are all given it asks of who has these.
    const open = notGiven.length > 0 || st.contract === undefined ? notGiven : its.filter((v) => isOfOther(v.qualifiedName));
    return open.length > 0 && open.every((v) => {
      const holder = holderOf(row, v);
      return holder !== undefined && ((isThing(holder) && !statesValue(model, holder)) || isType(holder)) && !roots.has(holder.id) && !kinds.has(holder.id);
    });
  });
  /**
   * Who says what is said in a type none of these is of: what the model has of it. Where it has none nobody does, and where each need not
   * be there, `part u : Used [0..1]`, that is not told. What these read by the name of the type is of one there is, `bind v = Supply::v;`.
   */
  const usedBy = new Map<ElementId, 'one' | 'none' | 'perhaps one'>();
  const saidBy = (st: Statement): 'one' | 'none' | 'perhaps one' => {
    // So is a requirement in a type that names its subject; as it is asked by name of one of these it is said.
    const at = st.contract === undefined ? placeOf(model, st.rows[0]!) : aboutOneNamed(model, st.contract.id) && st.rows.every((row) => !isAsked(row.instance?.contextId)) ? st.contract.qualifiedName : undefined;
    const top = at !== undefined && isMade ? tops.of(at) : undefined;
    if (top === undefined || !isType(top) || top.id === st.contract?.id || roots.has(top.id) || kinds.has(top.id) || isAskedOf(top) || [...symbols].some((s) => tops.of(s)?.id === top.id)) return 'one';
    let hit = usedBy.get(top.id);
    if (hit === undefined) {
      const holders = holdersOf(top);
      usedBy.set(top.id, (hit = holders.length === 0 ? 'none' : holders.some((el) => hasOne(el, top)) ? 'one' : 'perhaps one'));
    }
    return hit;
  };
  /** What a type says that perhaps nobody is of. */
  const perhaps = new Set<Statement>();
  /** Is it the symbol of a value these have, by the type they are of, and have to have? */
  const theirs = new Map<ElementId, ReadonlySet<string>>();
  const isOfThese = (symbol: string): boolean => [...roots].some((id) => {
    let hit = theirs.get(id);
    if (hit === undefined) theirs.set(id, (hit = new Set([...definitions.denote(id)].filter(([path]) => isThere(id, path)).map(([, d]) => definitions.symbolOf(d)))));
    return hit.has(symbol);
  });
  const isLimitedByType = (row: Obligation, of: string): boolean => row.vars.some((v) => v.qualifiedName === of && (v.floor !== undefined || row.sortPerVar[v.path] === 'Int'));
  /** Is it said where these are, or by its names of what they have? */
  const isFact = (st: Statement): boolean => {
    const by = saidBy(st);
    if (by !== 'one') { if (by === 'perhaps one' && isSaidOfThese(st)) perhaps.add(st); return false; }
    return isSaidOfThese(st);
  };
  const isSaidOfThese = (st: Statement): boolean => {
    const { rows, contract } = st;
    const context = rows.find((row) => row.instance !== undefined && row.instance.path === undefined)?.instance?.contextId;
    const place = placeOf(model, rows[0]!);
    const reads = symbolsIn(rows);
    if (contract !== undefined) {
      if (isAsked(context)) return true;
      if (isOfAnother(st)) return false;
      // What is asked of every one of a type is asked of these by name.
      if (isMade && r.onEvery.has(contract.id) && (context === undefined || r.onEvery.has(context) || isOfThing(place))) return !isOfThing(place) && (namesOne(st) || (reads.some(isOfThing) && !namesThrough(st)));
    } else if (isOfThing(place) || isAsked(context)) return true;
    // A value counts as what limits it would, said of what it is worked out from. So does what its type says of one these have, a Natural.
    const of = definedBy(rows[0]!);
    if (contract === undefined && of !== undefined && isOfThese(of) && isLimitedByType(rows[0]!, of)) return true;
    if (of !== undefined && (symbols.has(of) || isTwoNumbers(rows[0]!) || !isLimited(rows[0]!))) return symbols.has(of) || isTwoNumbers(rows[0]!);
    const from = reads.filter((s) => s !== of);
    if (isOfAnother(st)) return false;
    // A constant ties nobody to another who reads it. What is said of constants alone holds or does not for all who read one.
    const ofConstants = isOfNone(rows[0]!) && from.every(isConstant);
    // That it is one value with another is said of it as well.
    if (near !== undefined && contract === undefined && from.some((s) => isGiven(rows[0]!, s))) return true;
    return from.some((s) => isOfThing(s) || made.has(s) || (symbols.has(s) && (!isShared(s) || ofConstants))) || namesOne(st) || (from.every((s) => one.has(s) || isOfType(s)) && namesThrough(st)) || named.types(st).some((t) => kinds.has(t.id));
  };
  /**
   * Is it said in another thing, in a type none of these is of, or by a requirement that is not asked of every one of a type? It is
   * about its own values then, whatever these have alike, unless it names one of these.
   */
  const isSaidElsewhere = (st: Statement): boolean => {
    const top = tops.of(placeOf(model, st.rows[0]!));
    if (top === undefined || roots.has(top.id)) return false;
    return st.contract !== undefined ? isMade && !r.onEvery.has(st.contract.id) : isType(top) ? !kinds.has(top.id) : isThing(top);
  };
  /** The references by which `top` has what one of these has: r of `r.b`, where r is given p. */
  const leading = new Map<string, Set<ElementId>>();
  const leadingFrom = (top: ElementRecord): Set<ElementId> => {
    const key = `${roots.size} ${top.id}`;
    let hit = leading.get(key);
    if (hit !== undefined) return hit;
    leading.set(key, (hit = new Set()));
    const values = definitions.denote(top.id);
    for (const [path, d] of values) {
      if (!isOfThing(d.instance)) continue;
      for (let i = path.lastIndexOf('.'); i >= 0; i = path.lastIndexOf('.', i - 1)) {
        const by = values.get(path.slice(0, i));
        if (by === undefined || isOfThing(by.instance)) continue;
        hit.add(by.feature.id);
        break;
      }
    }
    return hit;
  };
  const isAboutThese = (st: Statement, reach?: RefusalReach): boolean => {
    // `ref part r = p` says which one r is, and nothing of p.
    const of = featureOfValue(st.rows[0]!);
    if (of !== undefined && !/^(Attribute|Reference)Usage$/.test(model.get(of)?.eClass ?? '')) return false;
    if (namesOne(st) || symbolsIn(st.rows).some(isOfThing)) return true;
    if (reach === undefined) return false;
    if (reach.symbols.some((s) => symbols.has(s) && !isShared(s))) return true;
    const by = leadingFrom(tops.of(placeOf(model, st.rows[0]!))!);
    return [...reach.features, ...(reach.extraDeps ?? [])].some((f) => (roots.has(f) || by.has(f)) && st.rows.some((row) => named.goesBy(row, f)));
  };
  /** Does a type of these say it, read again by the name another has for one of them, `s.p.q.v <= 5.0`? It says it here already, and nothing of that other. */
  const isSaidAgain = (st: Statement): boolean => st.contract === undefined && featureOfValue(st.rows[0]!) === undefined && kinds.has(elementOf(model, st.rows[0]!)?.ownerId ?? '') && symbolsIn(st.rows).every((x) => isOfThing(x) || isConstant(x));
  /** Does the row give a value to one thing, by the symbol all of its type share? `bind p1.x = p0.x` says nothing of the x of every C, nor does the x it gives p1. */
  const isOfOneNamed = (row: Obligation, of: string): boolean => {
    if (!isOfType(of)) return false;
    const holders = [tops.of(placeOf(model, row)), ...row.vars.map((v) => (v.qualifiedName === of ? holderOf(row, v) : undefined))];
    return holders.some((el) => el !== undefined && isThing(el));
  };
  const isMadeOfThese = (st: Statement, of = definedBy(st.rows[0]!)): boolean => of !== undefined && !isOfThing(of) && !isOfOneNamed(st.rows[0]!, of) && (namesOne(st) || symbolsIn(st.rows).some((s) => s !== of && (isOfThing(s) || made.has(s))));
  const held = new Set<S>(near?.held);
  // The numbers `near` reads of others, and what is said with these, by symbol and by feature.
  const tied = new Set<string>();
  const tiedFeatures = new Set<ElementId>();
  /** What `st` reads of others is tied, and each whose number that is is there with it. */
  const tie = (st: Statement): boolean => {
    let joined = false;
    for (const row of st.rows) {
      for (const v of row.vars) {
        const s = v.qualifiedName;
        const holder = near!.isOfThing(s) || isConstant(s) ? undefined : holderOf(row, v);
        if (holder !== undefined && isType(holder) && named.types(st).includes(holder)) { tied.add(s); tiedFeatures.add(v.featureId); joined = joinNamed(st, holder) || joined; continue; }
        if (holder === undefined || near!.roots.has(holder.id) || isType(holder)) continue;
        tied.add(s);
        tiedFeatures.add(v.featureId);
        // One by an equation has a symbol of the type, which names nobody by itself.
        if (one.has(s) || isOfType(s)) joined = join(effectiveQualifiedName(model, holder.id)) || joined;
        if (one.has(s) && isThing(holder)) lenders.add(holder.id);
      }
    }
    return joined;
  };
  /** The numbers of other things that `st`, which is not read, names: `g.w` of `max(g.w, 1.0)`. */
  const numbersNamed = ({ rows }: Statement): { top: ElementRecord; value: Denotation }[] => rows.flatMap((row) => named.names(row).flatMap((name) => {
    const steps = namesIn(name);
    const at = steps.length === 1 ? undefined : whereNamed(model, steps.slice(0, -1).map(spelled).join('.'), elementOf(model, row)?.ownerId ?? null);
    if (typeof at !== 'object' || !isThing(at.top)) return [];
    const value = definitions.denote(at.top.id).get(pathOf([...stepsOf(at.path), steps.at(-1)!]));
    return value !== undefined && isReadAsNumber(model, value.feature.id) ? [{ top: at.top, value }] : [];
  }));
  const isTied = (st: Statement, reach?: RefusalReach): boolean => {
    const of = definedBy(st.rows[0]!);
    const reads = symbolsIn(st.rows);
    if (reads.some((s) => tied.has(s)) || (of !== undefined && symbols.has(of))) return true;
    if (reads.some((s) => isGiven(st.rows[0]!, s) || (symbols.has(s) && reads.every(isConstant)))) return true;
    return reach !== undefined && (reachesAnything(reach) || reach.symbols.some((s) => tied.has(s)) || [...reach.features, ...(reach.extraDeps ?? [])].some((f) => tiedFeatures.has(f)));
  };
  let isJoined = false;
  if (near !== undefined) for (const st of held) isJoined = tie(st) || isJoined;
  // One that is not read, `y = max(g.w, 1.0)`, reads the numbers it names all the same.
  if (near !== undefined) {
    for (const { top, value } of unread.filter(({ s, reach }) => near.concerns(s, reach) || near.says(s)).flatMap(({ s }) => numbersNamed(s))) {
      if (near.roots.has(top.id)) continue;
      tied.add(definitions.symbolOf(value));
      tiedFeatures.add(value.feature.id);
      lenders.add(top.id);
      isJoined = join(definitions.instanceNameOf(top.id)) || isJoined;
    }
  }
  if (isJoined) kinds = kindsNow();
  for (let grew = true; grew; ) {
    grew = false;
    let joined = false;
    for (const st of statements) {
      if (held.has(st) || !isFact(st) || (near !== undefined && !isTied(st))) continue;
      held.add(st);
      if (near !== undefined) joined = tie(st) || joined;
      // Said in every one of a type, `attribute c : Real = p.b`: what is said there of c counts then.
      if (st.contract === undefined && isSaidElsewhere(st) && isAboutThese(st) && !isSaidAgain(st)) joined = joinAll(placeOf(model, st.rows[0]!)) || joined;
      // So it does where a value is named by its type ({@link readByType}).
      for (const s of symbolsIn(st.rows)) if (!one.has(s) && named.types(st).includes(tops.of(s)!)) joined = joinNamed(st, tops.of(s)!) || joined;
      for (const type of named.types(st)) if (isAskedOf(type)) joinNamed(st, type);
      // An equation in the type, `bind u = E::x`, is said of the others of it as well, and of the same x: they have to be there too.
      if (st.contract === undefined && symbolsIn(st.rows).some((s) => !one.has(s) && isOfThing(s) && !isOwn(s) && !isOfType(s))) for (const s of symbolsIn(st.rows)) if (!one.has(s) && isOfType(s) && isAskedOf(tops.of(s)!)) for (const el of holdersOf(tops.of(s)!)) alongside.add(el.id);
      // `q.w`, which an equation in the type of q gives one value, has a symbol of that type: whose it is tells the name.
      for (const row of st.rows) {
        for (const v of row.vars) {
          const holder = one.has(v.qualifiedName) || !isOfType(v.qualifiedName) ? undefined : holderOf(row, v);
          if (holder !== undefined && isThing(holder)) joined = join(effectiveQualifiedName(model, holder.id)) || joined;
        }
      }
      for (const s of symbolsIn(st.rows)) symbols.add(s);
      if (isMadeOfThese(st)) make(st);
      grew = true;
    }
    // So it is with one that is not read: what limits `c` there limits `p.b` by `c = max(p.b, 1.0)`.
    if (near !== undefined) {
      for (const { s, reach } of unread) {
        if (!isTied(s, reach) || !(isFact(s) || namesOne(s) || (isSaidElsewhere(s) && isAboutThese(s, reach)))) continue;
        for (const f of [...reach.features, ...(reach.extraDeps ?? [])]) if (!tiedFeatures.has(f)) grew = tiedFeatures.add(f) !== undefined;
        for (const x of reach.symbols) if (!tied.has(x) && !isConstant(x) && !near.isOfThing(x)) grew = tied.add(x) !== undefined;
      }
    }
    for (const { s, reach } of unread) if ((near === undefined || isTied(s, reach)) && s.contract === undefined && (featureOfValue(s.rows[0]!) === undefined || isLimited(s.rows[0]!)) && !isOfAnother(s) && isSaidElsewhere(s) && isAboutThese(s, reach)) joined = joinAll(placeOf(model, s.rows[0]!)) || joined;
    for (const { s, reach } of unread) if ((near === undefined || isTied(s, reach)) && s.contract === undefined && isLimited(s.rows[0]!) && isMadeOfThese(s)) grew = make(s) || grew;
    for (const s of symbols) if (!one.has(s)) joined = join(s) || joined;
    if (joined) [kinds, grew] = [kindsNow(), true];
  }

  /** What only these have: the parts, and what the model writes in them. */
  const own = new Set<ElementId>();
  for (const id of roots) if (!isType(model.require(id))) for (const el of [model.require(id), ...model.descendants(id)]) own.add(el.id);
  /** What these have, by the feature it is of. */
  const has = new Set([...roots].flatMap((id) => [...definitions.denote(id).values()].map((d) => d.feature.id)));
  /** Is it a relation of a package whose names are all of parts that have nothing to do with these? What it reads need not be known then. */
  const isOfOthers = ({ rows: [row], contract }: Statement): boolean => {
    if (contract !== undefined || row!.source !== 'assert' || row!.readsAnything === true || tops.of(placeOf(model, row!)) !== undefined) return false;
    const { at, isAll } = named.written(row!);
    return isAll && at.length > 0 && at.every((el) => STEP_KINDS.has(el.eClass) && !roots.has(el.id) && leadingFrom(el).size === 0);
  };
  /** The references these are given a thing by, and their connected ends: what their type says of them is said of that thing, which is here too. */
  const given = [...roots].flatMap((id) => { const values = definitions.denote(id); return [...values].flatMap(([path, d]) => (isGivenElsewhere(model, values, path) ? [`${d.instance}::${definitions.nameOf(d.feature) ?? ''}`] : [])); });
  const symbolOf = (id: ElementId): string => effectiveQualifiedName(model, id);
  const outside = new Set([...[...held].map((st) => st.rows[0]!).filter((row) => !one.has(definedBy(row) ?? '')), ...made.values()].filter(isOfNoThing).flatMap((row) => redefinedLine(model, featureOfValue(row)!)));
  const isIn = (name: string, within: string): boolean => `${name}::`.startsWith(`${within}::`);
  // A variation is one of its variants: each of these is a part there need not be, but for the one the value asked for is in.
  const subjects = new Set(statements.flatMap(({ contract }) => contract?.subject?.typeId ?? []));
  const variations = !model.all().some((e) => e.attrs.isVariation === true && e.attrs.isLibrary !== true) ? [] :
    [...roots].flatMap((id) => [{ name: definitions.instanceNameOf(id), feature: model.require(id) }, ...[...definitions.denote(id).values()].map((d) => ({ name: `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`, feature: d.feature }))]).flatMap(({ name, feature }) => {
      const { variants, saysMore } = variantsOfOne(model, definitions, feature, subjects);
      if (variants.length === 0) return [];
      const each = variants.flatMap((v) => [`${name}::${definitions.nameOf(v) ?? ''}`, definitions.instanceNameOf(v.id)]);
      return [{ name, feature, each, saysMore, says: variants.map((v) => `\`${definitions.nameOf(v) ?? ''}\``).join(', '), chosen: each.find((v) => r.at !== undefined && isIn(r.at, v)) }];
    });
  /** Is it a value of a variation, given by its variants, where the one asked for is in one of these and has its own? */
  const isOfUnchosen = (name: string | undefined): boolean => name !== undefined && variations.some((v) => v.chosen !== undefined && isIn(name, v.name) && !isIn(name, v.chosen));
  const concerns = (st: S, reach: RefusalReach): boolean => !isOfUnchosen(definedBy(st.rows[0]!)) && (near === undefined ? isAbout(st, reach) : near.concerns(st, reach) || (isTied(st, reach) && isAbout(st, reach)));
  /** The relations that have a row of their own in one of these, by the element they are written as. */
  let its: ReadonlySet<ElementId> | undefined;
  const readForThese = (): ReadonlySet<ElementId> => (its ??= new Set([...statements, ...unread.map(({ s: st }) => st)].flatMap(({ rows }) => rows.flatMap((row) => (row.instance !== undefined && isOfThing(placeOf(model, row)) ? [row.instance.baseId] : [])))));
  const isAbout = (st: S, reach: RefusalReach): boolean => {
    const row = st.rows[0]!;
    const place = placeOf(model, row);
    if (saidBy(st) === 'none' || isOfOthers(st) || given.some((name) => place === name || place.startsWith(`${name}::`))) return false;
    if (reachesAnything(reach) || isFact(st) || named.types(st).some((t) => kinds.has(t.id))) return true;
    // It reads what a held value of no thing is worked out for: the v a requirement gives a value of this one, in the definition it is of.
    if ([...reach.features, ...(reach.extraDeps ?? [])].some((f) => outside.has(f))) return true;
    // One written in what the type of these has, `attribute load : Real { assert constraint { load <= 10.0 } }`, that is read for none of
    // them says it of each; and one that names no value may be about these, where the names are of one of them or are not told: `assert b2.ok;`.
    if (row.source === 'assert' && row.instance === undefined && !readForThese().has(row.element.id)) {
      if (model.ancestors(row.element.id).some((a) => kinds.has(a.id))) return true;
      if (reach.features.length + reach.symbols.length === 0 && (namesOne(st) || !named.written(row).isAll || (reach.extraDeps ?? []).length === 0)) return true;
    }
    // And what a requirement asks of any one of a type of these, where it is not read and names no value.
    if (st.contract?.subject?.typeId != null && isMade && r.onEvery.has(st.contract.id) && kinds.has(st.contract.subject.typeId) && reach.features.length + reach.symbols.length === 0) return !isOfAnother(st);
    // What a requirement asks of any one of a type it asks of these where it is read for them: as it is written it is of others.
    const isOfAny = st.contract !== undefined && isMade && r.onEvery.has(st.contract.id) && st.rows.every((x) => x.instance === undefined);
    if (isOfAny || isSaidElsewhere(st)) return !isOfAnother(st) && isAboutThese(st, reach);
    // A value a type gives by what is not read has the type's name in each of it, though not one value.
    const of = featureOfValue(row);
    if (of !== undefined && isLimited(row) && (row.instance === undefined ? has.has(of) : kinds.has(row.instance.contextId))) return true;
    // It names what every one of a type has, and does not say of which it holds.
    if (row.encodable === OF_WHICH && reach.features.some((f) => kinds.has(model.get(f)?.ownerId ?? ''))) return true;
    const reaches = [...reach.features, ...(reach.extraDeps ?? [])];
    if (reaches.some((f) => own.has(f)) || reach.symbols.some((s) => symbols.has(s) && !isShared(s))) return true;
    // What is said of constants alone holds or does not for all who read one, read or not.
    const constants = reaches.filter((f) => f !== of);
    return isOfNone(row) && constants.some((f) => symbols.has(symbolOf(f))) && constants.every((f) => isConstant(symbolOf(f))) && (of === undefined || isLimited(row));
  };
  /** Is it of a value that is tied, or of what that is in? */
  const isOfTied = (name: string): boolean => near === undefined || [...tied].some((s) => s === name || s.startsWith(`${name}::`));
  const silent: Silent[] = [...roots].flatMap((id) => [...definitions.denote(id).values()]).flatMap((d) => {
    const clash = definitions.clash(d.reader, d.feature);
    const symbol = definitions.symbolOf(d);
    if (clash === undefined || (clash.contradiction ? clash.decided : !symbols.has(symbol)) || !isOfTied(symbol)) return [];
    return [{ symbol, feature: d.feature, name: `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`, why: clashSentence(model, d.reader, clash) }];
  });
  for (const st of perhaps) {
    const [row] = st.rows;
    const v = row!.vars.find((x) => symbols.has(x.qualifiedName) || isOfThing(x.qualifiedName)) ?? row!.vars[0];
    if (v !== undefined && (near === undefined || isTied(st))) silent.push({ symbol: v.qualifiedName, feature: model.require(v.featureId), name: v.qualifiedName, why: `\`${row!.expression}\` is said in \`${placeOf(model, row!)}\`, and whether there is one of it is not told` });
  }
  // A value its type forbids, or a second one, that no relation tells of ({@link noValueOf}).
  for (const { name, feature } of [...roots].flatMap((id) => [{ name: definitions.instanceNameOf(id), feature: model.require(id) }, ...[...definitions.denote(id).values()].map((d) => ({ name: `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`, feature: d.feature }))])) {
    const none = isOfTied(name) ? noValueOf(model, feature) : undefined;
    if (none !== undefined) silent.push({ symbol: name, feature, name, ...none });
  }
  for (const [name, feature] of lists) if ((r.at ?? measure).startsWith(`${name}::`) || [...held].some((st) => st.rows.some((row) => featureOfValue(row) !== feature.id && named.mentions(row, feature.id)))) unfollowed.set(name, feature);
  for (const [name, feature] of unfollowed) if (isOfTied(name)) silent.push({ symbol: name, feature, name, why: `this tool does not read which thing \`${String(feature.attrs.value)}\` is, and what holds of that one holds here` });
  // A requirement that says which thing it is about where that is not read, or about another than the one that is said to satisfy it.
  const everything = [...statements, ...unread.map(({ s: st }) => st)];
  const isAskedHere = (id: ElementId): boolean => {
    const above = new Set([id, ...generalizationsOf(model, id).map((g) => g.id)]);
    return everything.some(({ contract }) => contract !== undefined && above.has(contract.id)) || assertsOfSubject(model, id);
  };
  const parts = [...roots].flatMap((id) => [{ name: definitions.instanceNameOf(id), feature: model.require(id), kind: id }, ...[...definitions.denote(id).values()].map((d) => ({ name: `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`, feature: d.feature, kind: d.feature.id }))]);
  /** `subject p = pl;` is of the type the general requirement's is. */
  const typeOfSubject = (subject: ElementRecord, requirement: ElementId): ElementRecord | undefined =>
    subjectTypeOf(model, subject) ?? generalizationsOf(model, requirement).flatMap((g) => model.children(g.id)).filter((c) => c.attrs.requirementRole === 'subject').map((c) => subjectTypeOf(model, c)).find((t) => t !== undefined);
  const sayOpen = (which: (typeof parts)[number][], why: string): void => { for (const { name, feature } of which) if (isOfTied(name)) silent.push({ symbol: name, feature, name, why }); };
  for (const { s: st } of unread) {
    const subject = featureOfValue(st.rows[0]!) === undefined ? undefined : elementOf(model, st.rows[0]!);
    const requirement = subject?.attrs.requirementRole === 'subject' ? subject.ownerId : undefined;
    if (subject === undefined || requirement == null || !isAskedHere(requirement) || r.isPlaced(requirement)) continue;
    // It is read where it is a thing the model has, and not where it is found in a type: `pl` there is that of no yard.
    const names = namesIn(String(subject.attrs.value));
    const about = named.start(names, requirement);
    const whose = about && tops.of(definitions.instanceNameOf(about.id));
    if (whose !== undefined && !isType(whose)) continue;
    const top = tops.of(placeOf(model, st.rows[0]!));
    // Said in a type, it is about what is in one of that type, or what that is given.
    const isGivenOne = (id: ElementId): boolean => { const all = definitions.denote(id); return [...all.keys()].some((path) => isGivenElsewhere(model, all, path)); };
    if (top !== undefined && isType(top) && !kinds.has(top.id) && !holdersOf(top).some((el) => isGivenOne(el.id))) continue;
    // With no type written it is of the type of what it names; where that is not known either, it may be about each of these.
    const type = typeOfSubject(subject, requirement) ?? model.typesOf((names.length === 1 ? resolveFullName(model, spelled(names[0]!), model.require(requirement).ownerId)?.id : undefined) ?? '')[0];
    sayOpen(parts.filter((x) => type === undefined || conforms(model, x.kind, type.id)), `\`${effectiveNameOf(model, model.require(requirement)) ?? 'a requirement'}\` says it is about \`${String(subject.attrs.value)}\`, which is not read there, and may be about this one`);
  }
  // One that names one of these is asked of it whole; where nothing of it was read there, it is not known what it says.
  const isReadThere = (id: ElementId, { rows, contract }: Statement): boolean => rows.some((row) => {
    const at = row.instance?.contextId;
    // It is read as asked of the thing, or in the requirement itself, by the name of the thing.
    return at?.startsWith(`asked::${id}::`) === true || ((at ?? contract?.id) === id && row.vars.some((v) => isOfThing(v.qualifiedName) || isOfThing(definitions.denote(id).get(v.path)?.instance ?? '')));
  });
  for (const id of r.askedOf) {
    if (statements.some((st) => isReadThere(id, st))) continue;
    const subject = subjectOf(model, id);
    const type = subject && typeOfSubject(subject, id);
    if (isAskedHere(id)) sayOpen(parts.filter((x) => type === undefined || conforms(model, x.kind, type.id)), `what \`${effectiveNameOf(model, model.require(id)) ?? 'a requirement'}\` asks of what it is about is not read, and may be about this one`);
  }
  for (const { requirement, name, why } of r.open) {
    const type = name === undefined ? subjectOf(model, requirement) && typeOfSubject(subjectOf(model, requirement)!, requirement) : undefined;
    if (isAskedHere(requirement)) sayOpen(parts.filter((x) => (name === undefined ? type === undefined || conforms(model, x.kind, type.id) : x.name === name)), why);
  }
  for (const e of model.all()) {
    const requirement = e.eClass !== 'Satisfy' || e.attrs.asked === true ? undefined : e.target?.[0];
    if (requirement === undefined || !model.has(requirement) || !aboutOneNamed(model, requirement) || !isAskedHere(requirement)) continue;
    const [by, about] = [e.source?.[0], definitions.subjectInstance(requirement)];
    if (by === undefined || !model.has(by) || (by === about?.bound.id && e.attrs.sourceChain === undefined)) continue;
    sayOpen(parts.filter((x) => redefinedLine(model, x.feature.id).includes(by)), `it is said to satisfy \`${effectiveNameOf(model, model.require(requirement)) ?? 'a requirement'}\`, which says it is about another`);
  }
  // One of an enumeration of numbers is one of those, and which ones there are is not read: the number that is given is, where one is.
  const bound = defaultsBound(model, [...held].flatMap((st) => st.rows));
  for (const st of held) if (bound.some(({ row }) => st.rows.includes(row))) held.delete(st);
  for (const { symbol, feature, name, why } of bound) silent.push({ symbol, feature, name, why });
  const rows = [...held].flatMap((st) => st.rows);
  // `attribute x : Real := 4.0;` is what it begins with.
  for (const row of rows) {
    const feature = featureOfValue(row) === undefined ? undefined : elementOf(model, row);
    if (feature?.attrs.initialValue === true) silent.push({ symbol: definedBy(row)!, feature, name: definedBy(row)!, why: `\`${effectiveNameOf(model, feature) ?? ''}\` begins with \`${String(feature.attrs.value)}\`, and what it becomes is not read`, isOwn: true });
  }
  const itself = { qualifiedName: measure, featureId: measured, path: effectiveNameOf(model, model.require(measured)) ?? measure };
  const listed = new Map([itself, ...rows.flatMap((row) => row.vars)].filter((v) => !one.has(v.qualifiedName) && isOfListedNumbers(model, v.featureId)).map((v) => [v.qualifiedName, v] as const));
  for (const [symbol, v] of listed) silent.push({ symbol, feature: model.require(v.featureId), name: symbol, why: `\`${v.path}\` is one of an enumeration, and which ones there are is not read` });
  const all = [...statements.filter((st) => near === undefined || isTied(st)), ...unread.flatMap(({ s, reach }) => (near === undefined || isTied(s, reach) ? [s] : []))].flatMap((st) => st.rows);
  silent.push(...secondNames(model, named, { roots, kinds, definitions, measure, at: r.at ?? measure, held: rows, all, subjects: new Set(statements.flatMap(({ contract }) => contract?.subject?.typeId ?? [])) }));
  /** The name `v` has in the thing, where its symbol is one that all of a type share; `undefined` where that is not found. */
  const nameOf = (row: Obligation, v: Obligation['vars'][number]): string | undefined => {
    const [top, { instance: at }] = [tops.of(v.qualifiedName), row];
    if (top === undefined || !isType(top)) return v.qualifiedName;
    const steps = namesIn(v.path);
    if (at?.path !== undefined) return [at.path, ...steps].join('::');
    const d = at === undefined ? undefined : definitions.denote(at.contextId).get(v.path);
    if (d !== undefined) return `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`;
    const by = named.topOf(row, v);
    if (by === undefined) return undefined;
    return isType(by) ? v.qualifiedName : [effectiveQualifiedName(model, by.id), ...steps.slice(steps.indexOf(effectiveNameOf(model, by) ?? '') + 1)].join('::');
  };
  /** The names of what `st` reads, but of a number that is no thing's, and of what it is said: where it is made, or what the subject of a requirement is there. */
  const reachOf = ({ rows, contract }: Statement): { of: (string | undefined)[]; reads: (string | undefined)[] } => {
    const all = rows.flatMap((row) => row.vars.map((v) => ({ v, name: nameOf(row, v) })));
    const reads = all.filter(({ v, name }) => !one.has(v.qualifiedName) || name === undefined || isOfThing(name)).map(({ name }) => name);
    return { reads, of: contract === undefined ? [placeOf(model, rows[0]!)] : all.map(({ v, name }) => name?.split('::').slice(0, 1 - namesIn(v.path).length || undefined).join('::')) };
  };
  const absent = new Set([...roots].filter((id) => id !== r.roots[0] && isPart({ feature: model.require(id) }) && mayBeAbsent(model, model.require(id))).map((id) => definitions.instanceNameOf(id)));
  for (const name of [...roots].flatMap((id) => [...definitions.denote(id).values()]).filter((d) => isPart(d) && mayBeAbsent(model, d.feature) && !(countByName(model, d.feature)! > 0)).map((d) => `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`)) absent.add(name);
  for (const { name, feature, each, saysMore, says, chosen } of variations) {
    for (const v of each) absent.add(v);
    const isOfIt = (x: string): boolean => isIn(x, name) && !each.some((v) => isIn(x, v));
    if (chosen !== undefined && [...held, ...unread.filter(({ s, reach }) => concerns(s, reach)).map(({ s }) => s)].map(reachOf).some(({ of, reads }) => !of.some((x) => x !== undefined && isIn(x, name)) && reads.some((x) => x === undefined || isOfIt(x)))) silent.push({ symbol: name, feature, name, why: `what is said of \`${definitions.nameOf(feature) ?? ''}\` from outside is not read of the variant it is here` });
    if (saysMore && chosen === undefined && isOfTied(name)) silent.push({ symbol: name, feature, name, why: `\`${definitions.nameOf(feature) ?? ''}\` is a variation, and what its variants ${says} say of their own is not read` });
  }
  for (const within of absent) if (r.at !== undefined && isIn(r.at, within)) absent.delete(within);
  /** Those of which there may be some, and have to be then: how many is not read. */
  const uncounted = new Set<string>();
  for (const d of [...roots].flatMap((id) => [...definitions.denote(id).values()]).filter((x) => isPart(x) && countByName(model, x.feature) === undefined)) {
    const name = `${d.instance}::${definitions.nameOf(d.feature) ?? ''}`;
    uncounted.add(name);
    if (isOfTied(name) && [...held, ...unread.map(({ s }) => s)].some(({ rows: [row] }) => `${placeOf(model, row!)}::`.startsWith(`${name}::`))) silent.push({ symbol: name, feature: d.feature, name, why: `how many there are of \`${definitions.nameOf(d.feature) ?? ''}\` is not read, and none may be` });
  }
  const absentOf = (st: Statement): string[] => {
    const { of, reads } = absent.size === 0 ? { of: [], reads: [] } : reachOf(st);
    return [...absent].filter((within) => [...of, ...reads].some((name) => name !== undefined && isIn(name, within)));
  };
  const readAbsent = new Set<string>();
  for (const st of absent.size === 0 ? [] : [...held, ...unread.filter(({ s, reach }) => concerns(s, reach)).map(({ s }) => s)]) {
    const { of, reads } = reachOf(st);
    for (const within of absent) {
      const isInside = (name: string | undefined): boolean => name !== undefined && isIn(name, within);
      if (reads.includes(undefined) || ([...of, ...reads].some(isInside) && ![...of, ...reads].every(isInside))) readAbsent.add(within);
    }
  }
  // What the thing reads, and what gives a constant it reads its value: `n <= c`, and `c == g.w` said by a package.
  const readByIt = new Set([...held].flatMap((st) => symbolsIn(st.rows)).filter(isOwn));
  const needed = new Set<ElementId>();
  for (let before = -1; before !== readByIt.size + needed.size; ) {
    before = readByIt.size + needed.size;
    for (const st of held) {
      const reads = symbolsIn(st.rows);
      const place = placeOf(model, st.rows[0]!);
      // What a package works out from a number of this one is nothing this one needs.
      const of = definedBy(st.rows[0]!);
      if (of !== undefined && isOfNone(st.rows[0]!) && !readByIt.has(of)) continue;
      // `c == a + 7.5` said in l is of l's c, though one symbol stands for the c of each of the type.
      const sayer = tops.of(place);
      const isOfSayer = (x: string): boolean => isOfType(x) && sayer !== undefined && isThing(sayer) && sayer.id !== r.roots[0];
      if (!reads.some(isOwn) && !needed.has((tops.of(place) ?? tops.of(`${place}::_`))?.id ?? '') && !reads.some((x) => readByIt.has(x) && !isOfSayer(x) && (definedBy(st.rows[0]!) === x || isGiven(st.rows[0]!, x)))) continue;
      for (const row of st.rows) for (const v of row.vars) {
        readByIt.add(v.qualifiedName);
        // A value a type's things share is that of the one named: `x <= g.w`, where g has the default of its type.
        const whose = holderOf(row, v);
        if (whose !== undefined && isThing(whose) && whose.id !== r.roots[0] && !isOfNobody(v.qualifiedName)) needed.add(whose.id);
      }
    }
  }
  const isNeeded = (name: string): boolean => needed.has(tops.of(name)?.id ?? '');
  const others = symbolsIn(rows).filter((s) => one.has(s) && !isOfThing(s));
  /** Is it said in one of these, or in what they are of? What gives a value nothing limits, `y = max(g.w, 1.0)`, is no fact of these, and needs the g it reads. */
  const says = (st: Statement): boolean => { const top = st.contract === undefined ? tops.of(placeOf(model, st.rows[0]!)) : undefined; return top !== undefined && (roots.has(top.id) || kinds.has(top.id)); };
  const readsNumbers = near === undefined && (unread.some(({ s, reach }) => (concerns(s, reach) || says(s)) && numbersNamed(s).some(({ top }) => !roots.has(top.id))) || others.some((s) => !isConstant(s) || [...statements, ...unread.map((u) => u.s)].some((st) => isGiven(st.rows[0]!, s))));
  if (near !== undefined) for (const t of near.silent) if (!silent.some((x) => x.symbol === t.symbol && x.why === t.why)) silent.push(t);
  return { ...(near === undefined ? { more, read: [] } : { more: [], read: more }), held, roots, symbols, readsNumbers, says, isOfThing, isOfOther, isOfNobody, isNeeded, isRead: (name) => readByIt.has(name), concerns, absent: absentOf, absentAt: (name) => [...absent].filter((within) => !uncounted.has(within) && isIn(name, within)), readAbsent, alongside: [...alongside, ...(near?.alongside ?? [])], lenders: [...lenders], limitsOutside: ({ rows: [row] }) => isOfNoThing(row!) && isLimited(row!), silent };
}
