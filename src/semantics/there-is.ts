/**
 * MAY A WORD THAT SAYS "THERE IS ONE" LEAVE? `consistent`, `refuted` with a number released, `design-admitted`, `feasible`: each stands on
 * there being such a thing as the witness describes. A relation that was left out may be the one no such thing meets, so the word needs
 * every statement about the thing, and not only those that share a value with what was asked. A proof needs none of this: what is left out
 * only makes it weaker.
 *
 * `bounds` asks this already before it gives an end ({@link ./bounds}): of the thing itself, with all that is in it, under each name it
 * has, and by the account of what is written ({@link ./account}), which knows of a statement that no row says. The same question is asked
 * here for every other command. None of them looks for refused relations by itself.
 */
import { isDefinition, isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { isText, unsaidOf } from './account';
import { canHoldTogether, prepareEach, type Prepared, type PrepareOptions, type RefusedAxiom } from './bounds';
import { isPackage, isPlainName, Named, namesIn, spelledName } from './asked-names';
import { placeNamed } from './asked-thing';
import { isBindingEdge } from './connectors';
import { sharedDefinitions } from './defining-equation';
import { generalizationsOf } from './inheritance';
import { obligationsOf, type Obligation } from './obligations';
import { STEP_KINDS } from './path-values';
import { OF_WHICH } from './released-values';
import { satisfyNaming } from './requirement-readings';
import { flowsAsEqualities, flowSentence, valueFlowsOf } from './value-flows';
import type { Z3Backend } from './smt/z3-bridge';

/** What a word is about: a part by its name, `P::s.a`, or an element, where a type is any one of it. */
export type Asked = { name: string } | { id: ElementId };

export interface Question {
  /** The numbers the design states are released, as `consistency` and `bounds --free all` do. */
  freeAll?: boolean;
  free?: ReadonlySet<string>;
  /** The requirements the thing is said to meet as well. */
  among?: ReadonlySet<ElementId>;
  /** Is this statement known to hold, though it is not read: does the check of the values find it satisfied? */
  isMet?: (id: ElementId) => boolean;
}

/**
 * The things a relation is about: the part it is read in, or the one its requirement is bound to, or any one of its type; and a relation
 * of a package is about each part it names.
 */
export function thingsOf(model: Model, row: Obligation): Asked[] {
  const defs = sharedDefinitions(model);
  const at = row.instance;
  if (at?.path !== undefined && placeNamed(model, at.path) !== undefined) return [{ name: at.path }];
  const by = at?.contextId ?? row.requirement?.id;
  if (by !== undefined) {
    // What a `satisfy` names something for is asked of that.
    const named = [...new Set((satisfyNaming(model).get(by) ?? []).flatMap((s) => defs.satisfaction(s.id)?.satisfier.id ?? []))];
    if (named.length > 0) return named.map((id) => ({ id }));
    const bound = defs.satisfaction(by)?.satisfier ?? defs.subjectInstance(by)?.bound ?? defs.subjectTypeOf(by);
    if (bound !== undefined) return [{ id: bound.id }];
  }
  const line = [...(at === undefined ? [] : [at.contextId]), row.element.id].flatMap((id) => (model.has(id) ? [model.require(id), ...model.ancestors(id)] : []));
  const holder = line.find((e) => STEP_KINDS.has(e.eClass) || isStructuralDefinition(e));
  if (holder !== undefined) return [{ id: holder.id }];
  const scope = model.get(row.element.id)?.ownerId ?? null;
  const named = new Named(model);
  return [...new Set(row.vars.flatMap((v) => named.start(namesIn(v.path), scope)?.id ?? []))].map((id) => ({ id }));
}
const isStructuralDefinition = (e: ElementRecord): boolean => isDefinition(e.eClass) && !['ConstraintDefinition', 'RequirementDefinition'].includes(e.eClass);

/** What was read of a thing: what is said of it and was not read, each once; or why it is not known what is said of it. */
interface Read { unread: readonly RefusedAxiom[]; why?: string; prepared?: Prepared }

const idOf = (model: Model, thing: Asked): ElementId | undefined => ('id' in thing ? thing.id : (placeNamed(model, thing.name)?.feature.id ?? model.resolveQualifiedName(thing.name)?.id));
const nameOf = (model: Model, thing: Asked): string => ('id' in thing ? spelledName(model, thing.id) : thing.name);

/** What is prepared for each of `asks`, which release the same: one reading for all of them. `undefined` where the thing is not found. */
export function preparedFor(model: Model, asks: readonly { thing: Asked; how: Question }[]): (Prepared | undefined)[] {
  const options = asks.map(({ thing, how }): PrepareOptions | undefined => {
    const id = idOf(model, thing);
    return id === undefined ? undefined : {
      measureId: id,
      measureSpelling: nameOf(model, thing),
      isAlongside: true,
      // What is said of another part of it alone holds of the whole as well: one design with all of it is what is looked for.
      back: 'all',
      ...(how.freeAll === true ? { freeAll: true } : {}),
      ...(how.free === undefined ? {} : { free: how.free }),
      ...(how.among === undefined ? {} : { withRequirements: true, among: how.among }),
    };
  });
  const prepared = prepareEach(model, options.flatMap((o) => o ?? []));
  return options.map((o) => (o === undefined ? undefined : prepared.shift()));
}

export function unreadOf(model: Model, thing: Asked, how: Question = {}, prepared = preparedFor(model, [{ thing, how }])[0]): Read {
  const id = idOf(model, thing);
  if (id === undefined || prepared === undefined) return { unread: [], why: `\`${nameOf(model, thing)}\` is not found in what it is a part of` };
  // Where the numbers are released, one that a flow may replace is as any other: what arrives is asked of beside ({@link whyNotKnown}).
  const isReleased = (r: RefusedAxiom): boolean => how.freeAll === true && prepared.openNumbers?.has(r.id) === true;
  const all = [...prepared.relevantRefusals, ...prepared.beside.refusals].filter((r) => how.isMet?.(r.id) !== true && !isReleased(r));
  const unread = [...new Map(all.map((r) => [r.id, r])).values()];
  // What says of a certain one that it is another, `subject t = p.tank;`, says it of that one, and not of any one of its type.
  const type = model.has(id) && isDefinition(model.require(id).eClass) ? [id, ...generalizationsOf(model, id).map((g) => g.id)] : undefined;
  const by = prepared.equatedBy;
  const isOfAnother = type !== undefined && by !== undefined && ![by, ...model.ancestors(by).map((a) => a.id)].some((x) => type.includes(x));
  const why = prepared.none ?? (isOfAnother ? undefined : prepared.equated);
  return { unread, ...(why === undefined ? {} : { why }), prepared };
}

/**
 * Why it is not known that there can be such a `thing`; nothing where there can. `checks`: how often the solver was asked. `prepared`
 * is what {@link preparedFor} read of it beside others: a relation that names a value by its type, `bind Bus::v = Pack::v;`, has more
 * of that type there to choose from, so where that is what is not read it is asked by itself.
 */
export async function whyNotKnown(model: Model, thing: Asked, how: Question, backend: Z3Backend, timeoutMs?: number, prepared?: Prepared): Promise<{ why?: string; checks: number }> {
  const beside = prepared === undefined ? undefined : unreadOf(model, thing, how, prepared);
  const read = beside === undefined || beside.unread.some((r) => r.detail === OF_WHICH.detail) ? unreadOf(model, thing, how) : beside;
  const { unread, why } = read;
  const said = read.prepared?.thing ?? ('name' in thing ? thing.name : thing.id);
  if (unread.length > 0) return { why: unreadSentence(said, unread), checks: 0 };
  if (why !== undefined || read.prepared === undefined) return { why: `whether there can be such a \`${said}\` is not known: ${why}`, checks: 0 };
  const { status, core, checks } = await canHoldTogether([...read.prepared.assertions, ...read.prepared.beside.assertions], backend, timeoutMs);
  if (status === 'sat') {
    // A design is one still when the flows between its values have carried: what arrives may break a limit there.
    const equal = flowsAsEqualities(model);
    const then = equal === undefined ? undefined : unreadOf(equal, thing, how);
    if (then?.prepared === undefined || then.unread.length > 0 || then.why !== undefined) return { checks };
    const once = await canHoldTogether([...then.prepared.assertions, ...then.prepared.beside.assertions], backend, timeoutMs);
    return { checks: checks + once.checks, ...(once.status === 'unsat' ? { why: flowSentence(model, { rows: [], all: [] }) } : {}) };
  }
  return { checks, why: status === 'unsat' ? `what is said of \`${said}\` in the model, all of it read, cannot hold together (${core.join(', ')})` : `whether all that is said of \`${said}\` in the model can hold together is not known` };
}

/** The sentence beside a word that is left open for what was not read. */
export function unreadSentence(thing: string, unread: readonly RefusedAxiom[]): string {
  const shown = unread.slice(0, 3).map((r) => `${r.qualifiedName} (${r.detail || r.reason})`).join('; ');
  return `whether there can be such a \`${thing}\` is not known: ${unread.length} statement(s) about it ${unread.length === 1 ? 'is' : 'are'} not read: ${shown}${unread.length > 3 ? `; and ${unread.length - 3} more` : ''}`;
}

/** Does the model state no value but that one part is another, and no relation, and is all found that its things are ones of? Then nothing in it is at odds. */
const saysNoNumber = (model: Model): boolean => model.all().every((e) => e.attrs.isLibrary === true || (
  ['typeRef', 'specializes', 'redefines', 'references'].every((k) => e.attrs[k] === undefined) && (e.attrs.type === undefined || model.typesOf(e.id).length > 0) &&
  (typeof e.attrs.expression !== 'string' || e.attrs.expression.trim() === '') && (e.attrs.value === undefined || (STEP_KINDS.has(e.eClass) && typeof e.attrs.value === 'string' && isPlainName(e.attrs.value))) &&
  (e.attrs.multiplicity === undefined || /^(?:[01]\.\.)?(?:1|\*)$/.test(String(e.attrs.multiplicity)))));

/**
 * Is there something said of the things of `model` that a solver for one design does not read? It works out the relations at one point,
 * each over the value of its own names; so what is asked here is the rest: a statement no row says, and what is said of a thing under
 * another name, where a reference that is given it has a type or a body of its own (`ref part light : SmallLamp = lamp;`).
 */
export function isMoreSaid(model: Model, inScope: (el: ElementRecord) => boolean): boolean {
  const own = model.all().filter((el) => el.attrs.isLibrary !== true && STEP_KINDS.has(el.eClass) && inScope(el));
  const isTop = (el: ElementRecord): boolean => el.ownerId === null || isPackage(model.get(el.ownerId));
  const flows = new Set(valueFlowsOf(model).map((f) => f.id));
  const things = own.filter(isTop).map((el) => el.id);
  if (saysNoNumber(model)) return false;
  const unsaid = things.length === 0 ? [] : unsaidOf(model, obligationsOf(model), things);
  // A text a feature has, `mode : String = "auto"`, the check of the values reads, and no search sets it.
  if (unsaid === null || unsaid.some((u) => typeof u.statement.attrs.expression !== 'string' && !flows.has(u.statement.id) && !isText(u.statement))) return true;
  const named = new Named(model);
  const given = new Set<ElementId>();
  for (const el of own) {
    const { value } = el.attrs;
    const to = typeof value === 'string' && isPlainName(value) ? named.follow(namesIn(value), el.ownerId) : undefined;
    if (to === undefined || !STEP_KINDS.has(to.eClass)) continue;
    const line = new Set([to.id, ...generalizationsOf(model, to.id).map((g) => g.id)]);
    const saysMore = generalizationsOf(model, el.id).some((g) => g.attrs.isLibrary !== true && isDefinition(g.eClass) && !line.has(g.id)) || model.children(el.id).some((c) => c.attrs.implicit !== true && (isUsage(c.eClass) || isBindingEdge(c)));
    if (saysMore) given.add(to.id);
  }
  return [...given].some((id) => { const { unread, why } = unreadOf(model, { id }); return unread.length > 0 || why !== undefined; });
}
