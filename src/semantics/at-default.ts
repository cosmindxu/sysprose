/**
 * What a relation of a TYPE rests on where one of the values it was judged at is a default that something else of that
 * type gives another value.
 *
 * `attribute v : Real default 12.0;` of a Boat is no fixed value of Boat: `part slow : Boat { attribute :>> v = 10.0; }` is
 * as much a Boat, at 10 V (KerML, FeatureValue::isDefault: the value holds where nothing states another). So "every Boat
 * has at least 11 V" is not proved by the 12 V of the text; it holds AT that default. One rule, for both engines:
 *
 *  1. The row is about a type: it is read where the type is written, and no `satisfy` names a part that reads the defaults
 *     as they stand (the row is that part's then).
 *  2. A default the row may rest on ({@link footprintOf}) is given another value, or gives way to a binding, a flow or an
 *     `assert`, in something of that type, at the same path from it. Something of the type is what specialises it, and a part
 *     that another thing has by what it is of: the c of an S has no text of its own in `part def S :> S0 { bind c.y = t; }`.
 *     The path is the same where it lands in the same thing: `r.y` where r is c.
 *
 * Where nothing gives it another value the row keeps its own word: every Boat this model states has the 12 V.
 */
import { isDefinition, type ElementId, type ElementRecord, type Model } from '@core/index';
import { compareWrittenValues, defaultGivesWayIn, defaultGivesWaySomewhere, hasStatedValue, placesGivenWay, sharedDefinitions, spelledIn, type GivenWay } from './defining-equation';
import { footprintOf, type Obligation } from './obligations';
import { effectiveNameOf, generalizationsOf } from './inheritance';
import { unreadHere, writtenModel } from './path-values';
import { isRequirementElement } from './requirement-clauses';
import { linksToRequirement } from './requirement-links';

/** One place that has another value than the default: the value it states, or `null` where a binding, an `assert` or a path gives it. */
export interface OtherValue {
  place: string;
  value: string | null;
  /** Has this place a row of its own? A requirement no `satisfy` names it for is not asked of it. */
  asked: boolean;
}
/** One default a row rests on, and who has another value. */
export interface AtDefault {
  feature: string;
  value: string;
  otherwise: OtherValue[];
}

interface Varied {
  feature: ElementRecord;
  value: string;
  /** Does the type read this default by one path only? `b1.v` and `b2.v` of two parts of one type are one default, by two. */
  alone: boolean;
  /** Each statement of another value, and every place that has it: the one that says it first, those that take it from there after. */
  otherwise: { by: ElementId | string; places: Place[]; value: string | null }[];
}
/** What has another value: an element, or a part by its path where no text says anything of it (no `id`). */
interface Place { id?: ElementId; name: string }

const SATISFY = ['Satisfy', 'SatisfyRequirementUsage'];

/** The value a feature states, as a person reads it. */
function valueOf(f: ElementRecord): string {
  const { value, unit } = f.attrs;
  const written = typeof value === 'number' && Number.isInteger(value) ? value.toFixed(1) : String(value);
  return typeof unit === 'string' && unit !== '' && typeof value === 'number' ? `${written} [${unit}]` : written;
}

/** The defaults the rows of one worklist rest on and that are given another value elsewhere, by row. */
export class DefaultsRestedOn {
  private readonly byType = new Map<ElementId, readonly (readonly [string, Varied])[]>();

  constructor(
    private readonly model: Model,
    private readonly rows: readonly Obligation[],
    private readonly free: ReadonlySet<string>,
    /** What is asked in all, where `rows` leaves some of it out. */
    private readonly askedInAll: readonly Obligation[] = rows,
  ) {}

  /** `isChosen`: a condition reads the default and chooses which thing a name of the row is, so the row itself is another one without it. */
  of(row: Obligation): readonly { feature: ElementId; said: AtDefault; isChosen: boolean }[] {
    const varied = this.typesOf(row).flatMap((t) => this.variedIn(t).map(([, v]) => [t, v] as const));
    // The rows of the same relation in other places: a part of a part that a binding gives another value has one, and is no special.
    const asked = this.askedInAll.filter((r) => r.role === 'obligation' && r !== row && r.instance !== undefined && (r.instance.baseId === row.element.id || r.instance.baseId === row.instance?.baseId));
    if (varied.length === 0 && (asked.length === 0 || row.instance !== undefined)) return [];
    const kept = footprintOf(this.model, row, { rows: this.rows, free: this.free });
    const read = new Set(this.rows.filter((r) => r.source === 'feature-value' && kept.has(r.element.id)).map((r) => valueRowOf(r)));
    const chosen = this.choosing(row, kept);
    for (const id of chosen) read.add(id);
    const once = new Map<ElementId, Varied>();
    for (const [type, all] of varied) {
      if (!read.has(all.feature.id)) continue;
      const v = all.alone ? all : { ...all, otherwise: all.otherwise.filter((o) => this.readsItOtherwise(row, type, o.places, kept)) };
      if (v.otherwise.length === 0) continue;
      const other = once.get(v.feature.id);
      once.set(v.feature.id, other === undefined ? v : { ...v, otherwise: [...other.otherwise, ...v.otherwise.filter((o) => !other.otherwise.some((p) => p.by === o.by && p.places[0]?.name === o.places[0]?.name))] });
    }
    const defs = sharedDefinitions(this.model);
    const placeOf = (r: Obligation): string => r.element.qualifiedName.slice(r.element.qualifiedName.lastIndexOf(' in ') + 4);
    const isIn = (r: Obligation, name: string): boolean => [name, `${name}::`, `${name}.`, `${name} (`].some((n, k) => (k === 0 ? placeOf(r) === n : placeOf(r).startsWith(n)));
    const joined = row.instance !== undefined || asked.length === 0 ? [] : [...read].flatMap((id) => {
      const f = this.model.get(id);
      if (f === undefined || once.has(id) || !defaultGivesWaySomewhere(this.model, f)) return [];
      const there = asked.filter((r) => this.givesWayAt(row, f, r.instance!.path ?? defs.instanceNameOf(r.instance!.contextId)));
      return there.length === 0 ? [] : [{ feature: id, said: { feature: defs.qualifiedNameOf(id), value: valueOf(f), otherwise: there.map((r) => ({ place: placeOf(r), value: null, asked: true })) } }];
    });
    // A relation of the type itself is asked of each that gives otherwise what it may rest on ({@link ./proof-contexts}): where one of
    // two parts of a type is changed and the relation has no row there, it is about the other.
    const everywhere = row.requirement === null && row.instance === undefined;
    const stated = [...once.values()].flatMap((v) => {
      const otherwise = v.otherwise.map(({ places, value }) => {
        const names = places.map((p) => p.name);
        return { place: names[0]!, value, asked: names.some((name) => asked.some((r) => isIn(r, name))) };
      }).filter((o) => o.asked || v.alone || !everywhere);
      return otherwise.length === 0 ? [] : [{ feature: v.feature.id, said: { feature: defs.qualifiedNameOf(v.feature.id), value: v.value, otherwise } }];
    });
    return [...joined, ...stated].map((x) => ({ ...x, isChosen: chosen.has(x.feature) }));
  }

  /** What states the numbers of the conditions that chose what a reference is, `ref part r = if amp > 2.0 ? lamp else two;`, on the way of a name the row rests on. */
  private choosing(row: Obligation, kept: ReadonlySet<ElementId>): ReadonlySet<ElementId> {
    const out = new Set<ElementId>();
    for (const r of [row, ...this.saidBeside(row), ...this.rows.filter((x) => kept.has(x.element.id))]) {
      const at = r.instance?.contextId ?? this.model.get(r.element.id)?.ownerId;
      if (at == null) continue;
      const there = sharedDefinitions(this.model).denote(at);
      for (const v of r.vars) v.path.split('.').forEach((_, k, steps) => {
        for (const id of Object.keys(there.get(steps.slice(0, k).join('.'))?.feature.attrs.chosenOn ?? {})) out.add(id);
      });
    }
    return out;
  }

  /** Does the default `f`, by whatever path the relation's owner has it, give way in the part `at` of another? */
  private givesWayAt(row: Obligation, f: ElementRecord, at: string): boolean {
    const owner = this.model.get(row.element.id)?.ownerId;
    if (owner == null) return false;
    return [...sharedDefinitions(this.model).denote(owner)].some(([name, d]) => d.feature.id === f.id && defaultGivesWayIn(this.model, f, [at, ...name.split('.').slice(0, -1)].join('::')));
  }

  /**
   * Does the requirement of this row read anything otherwise in one of `places`, which specialise `type`? Of two parts of one type that
   * have one default, it is about the one it reads. What is joined to it by an assertion or a binding is not followed: `true` there.
   */
  private readsItOtherwise(row: Obligation, type: ElementRecord, places: readonly Place[], kept: ReadonlySet<ElementId>): boolean {
    if (row.requirement === null || row.instance !== undefined) return true;
    if (this.rows.some((r) => r.role === 'axiom' && r.source !== 'feature-value' && kept.has(r.element.id))) return true;
    const isWrittenIn = this.model.ancestors(row.element.id).some((a) => a.id === type.id);
    const subject = isWrittenIn ? undefined : this.subjectNameOf(row);
    if (!isWrittenIn && subject === undefined) return true;
    const names = this.saidBeside(row).flatMap((r) => r.vars.flatMap((v) => (subject === undefined ? [v.path] : v.path.startsWith(`${subject}.`) ? [v.path.slice(subject.length + 1)] : [])));
    const apart = sharedDefinitions(this.model).readingsApart(type.id, [...new Set(names)]);
    return places.some((p) => p.id === undefined || apart.has(p.id));
  }

  /** What a row is about, where that is something others specialise; nothing where it is about one part. */
  private typesOf(row: Obligation): ElementRecord[] {
    const defs = sharedDefinitions(this.model);
    const about = (id: ElementId, own: boolean): ElementRecord[] =>
      [...(own ? [this.model.get(id)] : []), ...this.model.ancestors(id)].filter((a): a is ElementRecord => a !== undefined && a.attrs.isLibrary !== true && defs.specialisersOf(a.id).length > 0);
    // Read in a place: in that one, which may be a definition too, or in one. Else what it is written in: the part definition, or the
    // requirement with a number of its own that another says anew.
    const satisfier = row.instance && defs.satisfaction(row.instance.contextId)?.satisfier.id;
    const types = row.instance ? about(satisfier ?? row.instance.contextId, true) : this.model.get(row.element.id) ? about(row.element.id, false) : [];
    // And the type of its subject, where nothing says which one of that type it is about.
    const id = satisfier === undefined ? this.withSubject(row) : undefined;
    const type = id === undefined ? undefined : defs.subjectTypeOf(id);
    if (type && defs.subjectInstance(id!) === undefined && this.readsItsSubject(row) && !linksToRequirement(this.model, id!, SATISFY).some((l) => writtenModel(this.model).has(l.statement) && this.readsAsWritten(type, l))) types.push(type);
    return types;
  }

  /**
   * The requirement that says what this row is about: the one it is asked in, `r` for a clause of `Cap` in `requirement r : Cap`, or
   * where that names no subject the one around it.
   */
  private withSubject(row: Obligation): ElementId | undefined {
    const id = row.instance === undefined ? row.requirement?.id : row.instance.contextId;
    const has = (x: ElementRecord): boolean => sharedDefinitions(this.model).features(x.id).some((f) => f.attrs.requirementRole === 'subject');
    const own = id === undefined ? undefined : this.model.get(id);
    return own === undefined || !isRequirementElement(own) ? undefined : [own, ...this.model.ancestors(own.id)].find((a) => isRequirementElement(a) && has(a))?.id;
  }

  /** Does the requirement of this row name its subject at all? One that reads a certain part by name is about that part. */
  private readsItsSubject(row: Obligation): boolean {
    const name = this.subjectNameOf(row);
    return name === undefined || this.saidBeside(row).some((r) => r.vars.some((v) => v.path === name || v.path.startsWith(`${name}.`)));
  }

  private subjectNameOf(row: Obligation): string | undefined {
    const subject = sharedDefinitions(this.model).features(this.withSubject(row) ?? row.requirement!.id).find((f) => f.attrs.requirementRole === 'subject');
    return subject === undefined ? undefined : effectiveNameOf(this.model, subject);
  }

  /** The row, and the other relations of its requirement. */
  private saidBeside(row: Obligation): Obligation[] {
    const id = this.withSubject(row) ?? row.requirement?.id;
    return id === undefined ? [] : this.rows.filter((r) => r.element.id === row.element.id || r.requirement?.id === id || this.model.ancestors(r.element.id).some((a) => a.id === id));
  }

  /** Is this `satisfy`'s part one with the defaults as they stand, and without a row of its own? */
  private readsAsWritten(type: ElementRecord, link: { by: ElementId; statement: ElementId }): boolean {
    const by = this.model.get(link.by);
    if (!by || isDefinition(by.eClass)) return false;
    if (this.askedInAll.some((r) => r.instance !== undefined && (r.instance.contextId === link.statement || r.instance.contextId === by.id))) return false;
    const defs = sharedDefinitions(this.model);
    if (!defs.specialisersOf(type.id).some((s) => s.id === by.id)) return false;
    const there = defs.denote(by.id);
    return this.variedIn(type).every(([name, v]) => {
      const named = spelledIn(defs, by.id, name);
      return there.has(named) && this.otherThere(v.feature, named, there) === undefined;
    });
  }

  /** Every default read by a path from `type` that has another value in something that specialises it. */
  private variedIn(type: ElementRecord): readonly (readonly [string, Varied])[] {
    const hit = this.byType.get(type.id);
    if (hit) return hit;
    const defs = sharedDefinitions(this.model);
    const defaults = [...defs.denote(type.id)].filter(([, d]) => d.feature.attrs.defaultValue === true && hasStatedValue(this.model, d.feature));
    const out = new Map<string, Varied>();
    const variedOf = (name: string, feature: ElementRecord): Varied => {
      const of = out.get(name) ?? { feature, value: valueOf(feature), alone: defaults.filter(([, x]) => x.feature.id === feature.id).length === 1, otherwise: [] };
      out.set(name, of);
      return of;
    };
    if (defaults.length > 0) {
      for (const special of defs.specialisersOf(type.id)) {
        // A `satisfy` of the requirement is no other requirement: what it is about has its own row, or is what this one is about.
        // And a variation has no value of its own: its variants are listed.
        if (defs.satisfaction(special.id) !== undefined || special.attrs.isVariation === true) continue;
        const there = defs.denote(special.id);
        for (const [name, { feature }] of defaults) {
          // By the name it has there: `two` of an interface is `twox` in one that gives its ends names of its own.
          const named = spelledIn(defs, special.id, name);
          const value = this.otherThere(feature, named, there);
          if (value === undefined) continue;
          const varied = variedOf(name, feature);
          // What states it: the other feature, or the first general that has it from a binding or an `assert`.
          const by = there.get(named)!.feature.id;
          const place = { id: special.id, name: defs.contextName(special.id) };
          const isOf = (x: ElementId, y: ElementId | undefined): boolean => y !== undefined && defs.specialisersOf(y).some((z) => z.id === x);
          const same = varied.otherwise.find((o) => o.by === by && o.places.some((p) => isOf(special.id, p.id) || (p.id !== undefined && isOf(p.id, special.id))));
          if (!same) varied.otherwise.push({ by, places: [place], value });
          else if (same.places[0]!.id !== undefined && isOf(same.places[0]!.id, special.id)) same.places.unshift(place);
          else same.places.push(place);
        }
      }
      for (const [name, { feature }] of defaults) {
        for (const way of placesGivenWay(this.model).get(feature.id) ?? []) {
          for (const place of this.thingsOf(type, name, way)) {
            const varied = variedOf(name, feature);
            if (!varied.otherwise.some((o) => o.places.some((p) => p.name === place.name))) varied.otherwise.push({ by: place.name, places: [place], value: null });
          }
        }
      }
    }
    const found = [...out];
    this.byType.set(type.id, found);
    return found;
  }

  /** What on the way to a place where a default gives way is of `type`, and has that default by the path `name`. */
  private thingsOf(type: ElementRecord, name: string, { root, path, lands }: GivenWay): Place[] {
    const defs = sharedDefinitions(this.model);
    const there = defs.denote(root);
    const steps = path.split('.');
    const isOne = (f: ElementRecord | undefined): f is ElementRecord => f !== undefined && (f.id === type.id || generalizationsOf(this.model, f.id).some((g) => g.id === type.id));
    return steps.flatMap((_, k): Place[] => {
      const way = steps.slice(0, k).join('.');
      // What the type says of itself is no other thing's.
      if (!isOne(k === 0 ? this.model.get(root) : there.get(way)?.feature) || (k === 0 && root === type.id)) return [];
      if (there.get(spelledIn(defs, root, k === 0 ? name : `${way}.${name}`))?.instance !== lands) return [];
      return [k === 0 ? { id: root, name: defs.contextName(root) } : { name: `${defs.instanceNameOf(root)}::${steps.slice(0, k).join('::')}` }];
    });
  }

  /** The other value the path `name` has in `there`, by itself or by another way to the same thing. */
  private otherThere(feature: ElementRecord, name: string, there: ReadonlyMap<string, { feature: ElementRecord; instance: string }>): string | null | undefined {
    const d = there.get(name);
    if (d === undefined) return undefined;
    const own = this.otherAt(feature, d);
    if (own !== undefined) return own;
    const last = name.slice(name.lastIndexOf('.') + 1);
    for (const [way, x] of there) {
      if (way === name || x.instance !== d.instance || way.slice(way.lastIndexOf('.') + 1) !== last || !way.includes('.')) continue;
      const other = this.otherAt(feature, x);
      if (other !== undefined) return other;
    }
    return !defaultGivesWayIn(this.model, feature, undefined) && (placesGivenWay(this.model).get(feature.id) ?? []).some((w) => w.lands === d.instance) ? null : undefined;
  }

  /** The other value a path has where it denotes `d`: `undefined` where it is the default's, `null` where no number states it. */
  private otherAt(feature: ElementRecord, d: { feature: ElementRecord; instance: string }): string | null | undefined {
    // What the variants of a variation give, or a part that may not be there: no one value, and none to name.
    if (d.feature.attrs.noOne === true) return undefined;
    if (unreadHere(d.feature) !== undefined) return null;
    if (d.feature.id !== feature.id && hasStatedValue(this.model, d.feature)) {
      return compareWrittenValues(feature, d.feature) === 'same' ? undefined : valueOf(d.feature);
    }
    return defaultGivesWayIn(this.model, feature, d.instance) && !defaultGivesWayIn(this.model, feature, undefined) ? null : undefined;
  }
}

/** The feature a row states the value of, where it is written or in an instance. */
export const valueRowOf = (r: Obligation): ElementId => r.instance?.baseId ?? r.element.id;

/** The sentence beside the word. */
export function atDefaultSentence(said: readonly AtDefault[], byFlow = false): string {
  const each = said.map(({ feature, value, otherwise }) => {
    const shown = otherwise.slice(0, 3).map((o) => `${o.place} has ${o.value ?? `one given by a binding,${byFlow ? ' a flow,' : ''} an asserted equation or a path`}`);
    const more = otherwise.length > shown.length ? `, and ${otherwise.length - shown.length} more have another` : '';
    return `${feature} = ${value}, where ${shown.join(', ')}${more}`;
  });
  const apart = [...new Set(said.flatMap((s) => s.otherwise.filter((o) => !o.asked).map((o) => o.place)))];
  const left = apart.length > 0 ? `; it is not asked of ${apart.slice(0, 3).join(', ')}${apart.length > 3 ? ` and ${apart.length - 3} more` : ''} here` : '';
  return `holds at the default ${each.join('; and at the default ')}${left}`;
}
