/**
 * What a constraint takes its body and its parameters from: all it specialises, and what a clause such as `assert lim { … }` names.
 *
 * A constraint speaks of what has it: `mass <= 5.0` in a part definition is about the mass of each such part. So another one takes
 * it over where the two have one owner, or where its owner inherits it: `k :> c` in a part that has c. One named through a feature
 * (`k :> eng.c`) is about `eng`, and is refused by that name.
 *
 * NEARER means that one specialises the other, never the order they are written in: with `BC :> B, C` neither B nor C is nearer.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, isTypingSpecialization, unquoteName } from '@core/index';
import { resolveFullName } from './bind';
import { partsOf } from './expression-tokens';
import { effectiveNameOf, generalizationsOf, variantGeneral } from './inheritance';
import { importedAnswers, isPublic, resolveInherited } from './resolve-names';

export const CLAUSES: ReadonlySet<unknown> = new Set(['assert', 'require', 'assume']);
export const isConstraint = (e: ElementRecord): boolean => e.eClass === 'ConstraintUsage' && e.attrs.isLibrary !== true;
const DECLARED = /^(?:Constraint|Requirement|Concern|Viewpoint)Usage$/;
/** A named clause that says neither that it declares its name nor that it refers by it: one built in the editor or by a program. */
const saysNeither = (e: ElementRecord): boolean => CLAUSES.has(e.attrs.requirementRole) && e.attrs.declares === undefined && e.attrs.refers !== true && e.declaredName !== undefined;
/**
 * `assert lim { … }`: a clause that names a constraint instead of declaring one. The text says which of the two it is
 * (`attrs.refers`, `attrs.declares`). A clause that says neither names what else has that name there, and declares it where nothing has.
 */
export function namesOne(model: Model, e: ElementRecord): boolean {
  if (!CLAUSES.has(e.attrs.requirementRole) || e.declaredName === undefined || !isConstraint(e)) return false;
  if (!saysNeither(e)) return e.attrs.declares === undefined;
  const other = resolveFullName(model, e.declaredName, e.ownerId, { exclude: e.id });
  return other !== undefined && DECLARED.test(other.eClass) && !saysNeither(other);
}
/** `assert lim;` gives nothing the name `lim`; `require lim;` is named after what it requires (SysML v2 `ConstraintUsage::namingFeature`). */
const isNameless = (model: Model, e: ElementRecord): boolean => e.attrs.requirementRole === 'assert' && namesOne(model, e);

/** The constraint asked about, or one it specialises. */
export interface Level {
  e: ElementRecord;
  /**
   * What has it: the owner of the one asked about, or what is around that. A name written in it is the feature this has in the
   * place of the one named. `undefined` for a definition and for a constraint of a package: their names mean one feature each.
   */
  place: ElementId | undefined;
  /** The ids of `e` and of all it specialises. */
  reach: ReadonlySet<ElementId>;
}

export interface Generals {
  /** The constraint itself and all it specialises, each before what it specialises. */
  levels: readonly Level[];
  /** Why one of them says nothing of the constraint here: the end of a sentence. */
  refused: string | undefined;
}

const known = new WeakMap<Model, { rev: number; of: Map<ElementId, Generals> }>();

/** What the constraint `el` is, by what it specialises and what a clause names. */
export function generalsOf(model: Model, el: ElementRecord): Generals {
  let memo = known.get(model);
  if (memo === undefined || memo.rev !== model.rev) known.set(model, (memo = { rev: model.rev, of: new Map() }));
  let hit = memo.of.get(el.id);
  if (hit === undefined) memo.of.set(el.id, (hit = walk(model, el)));
  return hit;
}

/** All `el` specialises, and what a clause names among it, each before what it specialises. */
export const constraintsAbove = (model: Model, el: ElementRecord): ElementRecord[] => generalsOf(model, el).levels.slice(1).map((l) => l.e);

/** Those of `among` that none of the others is nearer than. */
export const nearest = <T extends { level: Level }>(among: readonly T[]): T[] => among.filter((x) => !among.some((o) => o.level !== x.level && o.level.reach.has(x.level.e.id)));

/** The scopes the names of a relation are read in, in that order: its owner's, and its own unless its body was put in ({@link ./constraint-bodies}). */
export const scopesOf = (el: ElementRecord): ElementId[] => (el.ownerId == null ? [el.id] : el.attrs.bodyPutIn === true ? [el.ownerId] : [el.ownerId, el.id]);

const nameOf = (e: ElementRecord): string => e.declaredName ?? e.declaredShortName ?? '?';

function walk(model: Model, el: ElementRecord): Generals {
  const around = el.ownerId === null ? [] : [el.ownerId, ...model.ancestors(el.ownerId).map((a) => a.id)];
  const found = new Map([[el.id, { e: el, place: el.ownerId ?? undefined, above: [] as ElementId[] }]]);
  let refused: string | undefined;
  const queue = [el];
  for (const e of queue) {
    for (const { g, path, no } of directly(model, e)) {
      refused ??= no;
      if (g === undefined || g.attrs.isLibrary === true || g.id === el.id) continue;
      found.get(e.id)!.above.push(g.id);
      const home = g.ownerId === null ? undefined : model.require(g.ownerId);
      const free = g.eClass !== 'ConstraintUsage' || home === undefined || home.eClass.endsWith('Package');
      const place = free ? undefined : around.find((a) => a === home.id || generalizationsOf(model, a).some((x) => x.id === home.id));
      const through = path === undefined ? undefined : throughOf(path);
      const elsewhere = through === undefined ? !free && place === undefined : resolveFullName(model, through, e.ownerId, { exclude: e.id })?.id !== e.ownerId;
      if (!/^Constraint(?:Usage|Definition)$/.test(g.eClass)) refused ??= e.attrs.requirementRole === 'assert' ? `\`${path ?? nameOf(g)}\` is no constraint this tool reads there` : undefined;
      else if (elsewhere) refused ??= `\`${path ?? `${nameOf(home!)}::${effectiveNameOf(model, g) ?? '?'}`}\` is a constraint of \`${through ?? nameOf(home!)}\`, and this tool reads one only where it is declared or inherited`;
      if (found.has(g.id)) continue;
      found.set(g.id, { e: g, place, above: [] });
      queue.push(g);
    }
  }
  const reachOf = (id: ElementId, into: Set<ElementId>): Set<ElementId> => {
    if (!into.has(id)) {
      into.add(id);
      for (const g of found.get(id)!.above) reachOf(g, into);
    }
    return into;
  };
  const levels = [...found.values()].map(({ e, place }): Level => ({ e, place, reach: reachOf(e.id, new Set()) }));
  // What specialises another one reaches more than that does.
  return { levels: levels.sort((a, b) => b.reach.size - a.reach.size), refused };
}

/** What the path `eng.c`, or `eng::c`, goes through: `eng`. */
const throughOf = (path: string): string => path.slice(0, path.lastIndexOf(partsOf(path).at(-1)!)).replace(/\s*(?:\.|::)\s*$/, '');

/** What `e` specialises itself, with the path that names it where one goes through a feature; or `no`, why that cannot be told. */
function directly(model: Model, e: ElementRecord): { g?: ElementRecord; path?: string; no?: string }[] {
  const named = (name: string): { g?: ElementRecord; no?: string } => {
    const hit = constraintNamed(model, e, name);
    if (typeof hit === 'object' && isConstraint(hit)) return { g: hit };
    if (typeof hit === 'string') return { no: hit };
    if (hit === undefined) return { no: `\`${name}\` names nothing here` };
    // A requirement that takes in another one says so itself, and what that one asks is judged where it is written.
    return e.attrs.requirementRole === 'assert' ? { no: `\`${name}\` is no constraint this tool reads there` } : {};
  };
  const out: { g?: ElementRecord; path?: string; no?: string }[] = namesOne(model, e) ? [named(unquoteName(e.declaredName)!)] : [];
  for (const r of model.relationshipsFrom(e.id)) {
    if (!isTypingSpecialization(r.eClass) && r.eClass !== 'ReferenceSubsetting') continue;
    const path = typeof r.attrs.chain === 'string' ? r.attrs.chain : undefined;
    for (const g of (r.target ?? []).flatMap((t) => model.get(t) ?? [])) out.push(path === undefined && r.eClass !== 'Redefinition' && isNameless(model, g) ? named(unquoteName(g.declaredName)!) : { g, path });
  }
  return [...out, ...variantGeneral(model, e.id).map((g) => ({ g }))];
}

/**
 * What the name after `assert`, `require` or `assume` means, which the load leaves a name: looked up as any other is, among what
 * the owner has itself, inherits and imports, in this order, and then outward. Only the clause is no answer to itself. `undefined`
 * where it names nothing, and a sentence where it does not name one thing.
 */
function constraintNamed(model: Model, el: ElementRecord, name: string): ElementRecord | string | undefined {
  const other = (c: ElementRecord): boolean => c.id !== el.id && !isNameless(model, c);
  const bears = (c: ElementRecord): boolean => other(c) && (!isRelationship(c.eClass) || c.eClass === 'Membership') && (c.declaredShortName === name || effectiveNameOf(model, c) === name);
  const several = `\`${name}\` names more than one thing here`;
  for (let at: ElementId | null = el.ownerId; ; at = model.require(at).ownerId) {
    const own = (at === null ? model.roots() : model.children(at)).filter(bears);
    const first = own.find((c) => !namesOne(model, c)) ?? own[0];
    if (first !== undefined && namesOne(model, first) && at === el.ownerId) return `another clause beside it names \`${name}\` as well`;
    if (first !== undefined) return first.eClass === 'Membership' ? model.get(first.target?.[0] ?? '') : first;
    if (at !== null) {
      const has = generalizationsOf(model, at).flatMap((g) => model.children(g.id).filter((c) => bears(c) && isPublic(c)));
      const least = has.filter((c) => !has.some((o) => generalizationsOf(model, o.ownerId!).some((g) => g.id === c.ownerId)));
      if (least.length > 1) return several;
      const inherited = least[0] ?? resolveInherited(model, at, name);
      if (inherited !== undefined && other(inherited)) return inherited;
    }
    const imported = importedAnswers(model, at, name, other) ?? [];
    if (imported.length > 1) return several;
    if (imported.length === 1) return imported[0];
    if (at === null) return undefined;
  }
}

/**
 * `model` with each plain constraint that redefines or subsets an asserted one asserted as well. What is of an invariant is one of the
 * things that are true (KerML: an invariant subsets `Performances::trueEvaluations`), whatever word stands before its own name: b2's
 * `constraint :>> c { load <= 10.0 }` of Boat's `assert constraint c` limits b2's load. Of one that is denied, `assert not`, nothing is
 * made: no reading of it is positive.
 */
export function assertedWithTheirGenerals(model: Model): Model {
  const isPlain = (e: ElementRecord): boolean => e.eClass === 'ConstraintUsage' && e.attrs.isLibrary !== true;
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  for (const e of model.ofKind('ConstraintUsage')) {
    if (!isPlain(e) || e.attrs.requirementRole !== undefined || e.attrs.negated === true) continue;
    const above = generalizationsOf(model, e.id).filter((g) => isPlain(g) && g.attrs.requirementRole === 'assert');
    if (above.length > 0 && above.every((g) => g.attrs.negated !== true)) changes.set(e.id, { requirementRole: 'assert' });
  }
  return changes.size === 0 ? model : model.readingWith(changes, new Map());
}
