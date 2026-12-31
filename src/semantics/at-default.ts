/**
 * What a relation of a TYPE rests on where one of the values it was judged at is a default that something else of that
 * type gives another value.
 *
 * `attribute v : Real default 12.0;` of a Boat is no fixed value of Boat: `part slow : Boat { attribute :>> v = 10.0; }` is
 * as much a Boat, at 10 V (KerML, FeatureValue::isDefault: the value holds where nothing states another). So "every Boat
 * has at least 11 V" is not proved by the 12 V of the text; it holds AT that default. One rule, for every command:
 *
 *  1. The row is about a type: it is read where the type is written, and no `satisfy` names a part that reads the defaults
 *     as they stand (the row is that part's then).
 *  2. The question starts at what the word used: every default that states a value it may rest on ({@link footprintOf}), by
 *     whatever feature that value is read. Each is looked for by its paths from the type.
 *  3. Every other thing of that type is asked what it has by those paths: what specialises it, what a binding, a flow or an
 *     `assert` gives it, a part that another thing has by what it is of, and a `satisfy` with values of its own. One that has
 *     another value there, or of which it cannot be said, stands against the word. Nothing is taken to be the same because it
 *     was not found.
 *
 * Where each of them has it from the same default the row keeps its own word: every Boat this model states has the 12 V.
 */
import { isDefinition, isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { isPackage, Named, namesIn } from './asked-names';
import { keySegment } from './expr';
import { compareWrittenValues, defaultGivesWayIn, equatedPartsRefusal, hasStatedValue, placesGivenWay, sharedDefinitions, spelledIn, type GivenWay } from './defining-equation';
import { footprintOf, type Obligation } from './obligations';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { unreadHere, writtenModel } from './path-values';
import { isRequirementElement } from './requirement-clauses';
import { linksToRequirement } from './requirement-links';

/** One place that has another value than the default: the value it states, or `null` where a binding, an `assert` or a path gives it. */
export interface OtherValue {
  place: string;
  value: string | null;
  /** What it has there is not read: it may be the default, and may be another. */
  unread?: true;
  /** Is it a flow that gives it one at some time? */
  byFlow?: true;
  /** The element it is, where one says so. */
  id?: ElementId;
  /** Has this place a row of its own? A requirement no `satisfy` names it for is not asked of it. */
  asked: boolean;
}
/** One default a row rests on, and who has another value. */
export interface AtDefault {
  feature: string;
  value: string;
  otherwise: OtherValue[];
}

/** What a place has by the path of a default: another value, one that no number states (`null`), or what cannot be told. */
type Other = { value: string | null; unread?: true; byFlow?: true };
interface Varied {
  feature: ElementRecord;
  /** Each statement of another value, and every place that has it: the one that says it first, those that take it from there after. */
  otherwise: ({ by: ElementId | string; places: Place[] } & Other)[];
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

/** The feature that states the value `f` has: itself, or the nearest it redefines that does. */
export function statingOf(model: Model, id: ElementId): ElementRecord | undefined {
  const f = model.get(id);
  return f === undefined ? undefined : [f, ...redefinedClosure(model, f)].find((g) => hasStatedValue(model, g));
}

/** The defaults the rows of one worklist rest on and that are given another value elsewhere, by row. */
export class DefaultsRestedOn {
  private readonly named: Named;
  private readonly varied = new Map<string, Varied['otherwise']>();
  private readonly paths = new Map<ElementId, ReadonlyMap<ElementId, readonly string[]>>();

  constructor(
    private readonly model: Model,
    private readonly rows: readonly Obligation[],
    private readonly free: ReadonlySet<string>,
    /** What is asked in all, where `rows` leaves some of it out. */
    private readonly askedInAll: readonly Obligation[] = rows,
  ) {
    this.named = new Named(model);
  }

  /**
   * `isChosen`: a condition reads the default and chooses which thing a name of the row is, so the row itself is another one without it.
   * `there`: the rows that each place with another value has of its own, in the order of these places.
   */
  of(row: Obligation): readonly { feature: ElementId; said: AtDefault; isChosen: boolean; there: readonly (readonly ElementId[])[] }[] {
    // The rows of the same relation in other places: a part of a part that a binding gives another value has one, and is no special.
    const asked = this.askedInAll.filter((r) => r.role === 'obligation' && r !== row && r.instance !== undefined && (r.instance.baseId === row.element.id || r.instance.baseId === row.instance?.baseId));
    if (this.typesOf(row).length === 0 && (asked.length === 0 || row.instance !== undefined)) return [];
    // A relation that a gate refuses is judged at the values all the same, and rests on those it reads.
    const kept = footprintOf(this.model, row.encodable === true ? row : { ...row, encodable: true }, { rows: this.rows, free: this.free });
    const chosen = this.choosing(row, kept);
    const read = [...this.rows.filter((r) => r.source === 'feature-value' && kept.has(r.element.id)).map(valueRowOf), ...row.vars.map((v) => v.featureId), ...chosen];
    const used = new Map<ElementId, ElementRecord>();
    // What its variants give a variation is no number, and nothing is proved by it.
    for (const f of read.map((id) => statingOf(this.model, id))) if (f?.attrs.defaultValue === true && f.attrs.noOne !== true) used.set(f.id, f);
    if (used.size === 0) return [];
    const resting = [row, ...this.saidBeside(row), ...this.rows.filter((r) => kept.has(r.element.id))];
    const types = this.typesOf(row, { used, resting });
    // A part that has them as they stand is said to satisfy it: the row is that part's, and what another has is no concern of it.
    const isOfAPart = types.length < this.typesOf(row).length;
    if (types.length === 0 && isOfAPart) return [];
    const defs = sharedDefinitions(this.model);
    const placeOf = (r: Obligation): string => r.element.qualifiedName.slice(r.element.qualifiedName.lastIndexOf(' in ') + 4);
    const isIn = (r: Obligation, name: string): boolean => [name, `${name}::`, `${name}.`, `${name} (`].some((n, k) => (k === 0 ? placeOf(r) === n : placeOf(r).startsWith(n)));
    return [...used.values()].flatMap((f) => {
      const all = types.flatMap((t) => this.otherwiseIn(t, f, this.namesFrom(t, f, resting, row), row));
      const otherwise: OtherValue[] = [];
      const there: ElementId[][] = [];
      for (const { places, value, unread, byFlow } of all) {
        const names = places.map((p) => p.name);
        const its = asked.filter((r) => names.some((name) => isIn(r, name)));
        const at = otherwise.findIndex((o) => o.place === names[0]);
        // Of the places that take it from there, one without a row leaves them without.
        const rows = names.every((name) => its.some((r) => isIn(r, name))) ? its.map((r) => r.element.id) : [];
        if (at >= 0) there[at] = there[at]!.length === 0 || rows.length === 0 ? [] : [...there[at]!, ...rows];
        else { otherwise.push({ place: names[0]!, value, asked: its.length > 0, ...(unread === undefined ? {} : { unread }), ...(byFlow === undefined ? {} : { byFlow }) }); there.push(rows); }
      }
      // A place that has a row of its own: what it reads there, or that it reads none.
      if (row.instance === undefined && !isOfAPart) for (const r of asked) {
        if (otherwise.some((o) => isIn(r, o.place))) continue;
        const its = this.atRow(row, r, f, resting);
        if (its !== undefined) { otherwise.push({ place: placeOf(r), asked: true, ...its }); there.push([r.element.id]); }
      }
      return otherwise.length === 0 ? [] : [{ feature: f.id, isChosen: chosen.has(f.id) || [...chosen].some((id) => statingOf(this.model, id)?.id === f.id), said: { feature: defs.qualifiedNameOf(f.id), value: valueOf(f), otherwise }, there }];
    });
  }

  /** {@link of}, of the defaults that the assumptions of `row` are read at: what the word that these never hold rests on. */
  ofAssumed(row: Obligation): ReturnType<DefaultsRestedOn['of']> {
    const own = this.rows.filter((r) => r.role === 'premise' && r.requirement?.id === row.requirement?.id).flatMap((r) => r.vars.map((v) => v.featureId));
    const kept = footprintOf(this.model, { ...row, encodable: { reason: 'unread-definition', detail: '' } }, { rows: this.rows, free: this.free });
    const read = new Set([...own, ...this.rows.filter((r) => r.source === 'feature-value' && kept.has(r.element.id)).map(valueRowOf)].map((id) => statingOf(this.model, id)?.id));
    return this.of(row).filter((v) => read.has(v.feature) || v.isChosen);
  }

  /**
   * The things of `type` that have another value than the default `f` by the paths it is read by, or of which that cannot be said: what
   * a word about all of that type that used `f` does not hold of.
   */
  ofType(type: ElementRecord, f: ElementRecord): AtDefault | undefined {
    const otherwise = this.otherwiseIn(type, f, this.pathsTo(type, f)).map(({ places, value, unread }) => ({ place: places[0]!.name, ...(places[0]!.id === undefined ? {} : { id: places[0]!.id }), value, asked: true, ...(unread === undefined ? {} : { unread }) }));
    return otherwise.length === 0 ? undefined : { feature: sharedDefinitions(this.model).qualifiedNameOf(f.id), value: valueOf(f), otherwise };
  }

  /** Every path by which `type` has the value the default `f` states. */
  private pathsTo(type: ElementRecord, f: ElementRecord): readonly string[] {
    let of = this.paths.get(type.id);
    if (of === undefined) {
      const found = new Map<ElementId, string[]>();
      for (const [name, d] of sharedDefinitions(this.model).denote(type.id)) {
        const g = statingOf(this.model, d.feature.id);
        if (g?.attrs.defaultValue === true) found.set(g.id, [...(found.get(g.id) ?? []), name]);
      }
      this.paths.set(type.id, (of = found));
    }
    return of.get(f.id) ?? [];
  }

  /**
   * Those of {@link pathsTo} by which what the word rests on reads `f`: of two parts of one type that have one default, it is about the
   * one it names. All of them, where one of these relations reads it by a name that is not found from the type.
   */
  private namesFrom(type: ElementRecord, f: ElementRecord, resting: readonly Obligation[], row: Obligation): readonly string[] {
    const all = this.pathsTo(type, f);
    // Each relation that reads it reads that of one certain part, `fast.v`: it says nothing of the others of the type.
    const readers = resting.flatMap((r) => r.vars.flatMap((v) => (r.source !== 'feature-value' && statingOf(this.model, v.featureId)?.id === f.id ? [{ r, v }] : [])));
    if (readers.length > 0 && readers.every(({ r, v }) => this.isOfPackage(v.path, r)) && !resting.some((r) => r.source === 'feature-value' && r.element.id !== f.id && r.vars.some((v) => statingOf(this.model, v.featureId)?.id === f.id))) return [];
    if (all.length < 2) return all;
    const defs = sharedDefinitions(this.model);
    const has = defs.denote(type.id);
    const isOf = (id: ElementId, of: ElementId): boolean => id === of || generalizationsOf(this.model, id).some((g) => g.id === of);
    const by = this.withSubject(row);
    const subject = by === undefined ? undefined : this.subjectNameOf(row);
    // Of what the requirement asks it, the type is the subject: `me.load` is its `load`.
    const of = by === undefined ? undefined : defs.subjectTypeOf(by)?.id;
    const read = new Set<string>();
    /** The things of the type on the way of a name that is read: '' is itself. */
    const things = new Set(['']);
    /** `path`, written in the thing `at` or read out of it, as the type has it. */
    const nameAt = (at: string, path: string): string | undefined => {
      const steps = at === '' ? [] : at.split('.');
      for (let k = steps.length; k >= 0; k--) { const name = [...steps.slice(0, k), path].join('.'); if (has.has(name)) return name; }
      return undefined;
    };
    /** What a name is of, whichever way it is read: `w1.x.v` is the `v` of `b1.o`. */
    const thingAt = (name: string): string => `${has.get(name)!.instance}.${name.slice(name.lastIndexOf('.') + 1)}`;
    const take = (name: string): void => { read.add(name); name.split('.').forEach((_, k, all) => { if (k > 0) things.add(all.slice(0, k).join('.')); }); };
    const add = (at: string, path: string): boolean => { const name = nameAt(at, path); if (name !== undefined) take(name); return name !== undefined; };
    /** The things of the type that `r` is read in. */
    const readIn = (r: Obligation): string[] => {
      const below = this.belowOf(type, r);
      const home = r.instance?.contextId ?? this.model.get(r.element.id)?.ownerId;
      return below.length > 0 || home == null ? below : [...things].filter((t) => { const id = t === '' ? type.id : has.get(t)?.feature.id; return id !== undefined && isOf(id, home); });
    };
    const isSubject = of !== undefined && isOf(type.id, of);
    const asks = (r: Obligation): boolean => r === row || r.requirement !== null;
    const values = new Map(resting.filter((r) => r.source === 'feature-value').map((r) => [r.instance?.featureId ?? r.element.id, r]));
    const relations = resting.filter((r) => r.source !== 'feature-value');
    let isLost = false;
    const followed = new Set<Obligation>();
    /** What one of the relations that are asked reads: from the type, or by a value of the requirement, or of something else, and what that reads. */
    const follow = (r: Obligation): void => {
      followed.add(r);
      for (const v of r.vars) {
        if (isSubject && v.path.startsWith(`${subject}.`) ? add('', v.path.slice(subject!.length + 1)) : readIn(r).map((t) => add(t, v.path)).includes(true)) continue;
        const g = statingOf(this.model, v.featureId);
        const its = g === undefined ? undefined : values.get(g.id);
        if (g?.id === f.id) isLost = true;
        else if (its !== undefined && !followed.has(its)) follow(its);
      }
    };
    relations.filter(asks).forEach(follow);
    for (let n = -1; n !== read.size; ) {
      n = read.size;
      // A value reads by its own text, where the thing that has it is.
      for (const name of [...read]) {
        const g = statingOf(this.model, has.get(name)!.feature.id);
        const its = g === undefined ? undefined : values.get(g.id);
        for (const v of its?.vars ?? []) if (v.featureId !== g!.id) add(name.split('.').slice(0, -1).join('.'), v.path);
      }
      // Another relation is about what is read where one of its names is one of those: `w1`, of two interfaces, says nothing of what `w2` joins.
      const known = new Set([...read].map(thingAt));
      for (const r of relations.filter((x) => !asks(x))) {
        const places = readIn(r);
        const named = places.map((t) => r.vars.map((v) => nameAt(t, v.path)));
        for (const names of named) if (names.some((name) => name !== undefined && known.has(thingAt(name)))) names.forEach((name) => name !== undefined && take(name));
        if (places.length > 0 && r.vars.some((v, k) => statingOf(this.model, v.featureId)?.id === f.id && !named.some((names) => names[k] !== undefined))) isLost = true;
      }
    }
    const out = [...read].filter((name) => all.includes(name));
    return isLost || out.length === 0 ? all : out;
  }

  /**
   * Does `path`, a name in the relation `r`, start at a part of a package? Not where the thing `r` is read in has that name: `x.v` of an
   * interface between o and i is `o.v` there, whatever else is called `o`.
   */
  private isOfPackage(path: string, r: Obligation): boolean {
    const names = namesIn(path);
    if (r.instance !== undefined && sharedDefinitions(this.model).denote(r.instance.contextId).has(keySegment(names[0]!))) return false;
    const top = this.named.start(names, this.model.get(r.instance?.baseId ?? r.element.id)?.ownerId ?? null);
    return top !== undefined && isUsage(top.eClass) && isPackage(this.model.get(top.ownerId ?? ''));
  }

  /** The way from `type` to where `r` is written, or to the thing it is read in. */
  private belowOf(type: ElementRecord, r: Obligation): string[] {
    const at = r.instance?.contextId ?? this.model.get(r.element.id)?.ownerId;
    if (at == null || at === type.id) return [];
    const line = [at, ...this.model.ancestors(at).map((a) => a.id)];
    const k = line.indexOf(type.id);
    const names = line.slice(0, Math.max(k, 0)).reverse().map((id) => effectiveNameOf(this.model, this.model.require(id)));
    return k < 0 || names.includes(undefined) ? [] : [names.join('.')];
  }

  /** What the default `f` is in the place of `there`, a row of the same relation as `row`. */
  private atRow(row: Obligation, there: Obligation, f: ElementRecord, resting: readonly Obligation[]): Other | undefined {
    const owner = this.model.get(this.model.get(row.element.id)?.ownerId ?? '');
    if (owner === undefined) return undefined;
    const names = this.namesFrom(owner, f, resting, row);
    // The type has it by no name: it is of one certain thing.
    if (names.length === 0) return undefined;
    if (row.encodable === true && isNotFollowed(there)) return { value: null, unread: true };
    const defs = sharedDefinitions(this.model);
    const context = there.instance!.contextId;
    const [from, path] = [defs.instanceNameOf(context), there.instance!.path];
    const way = path === undefined || !path.startsWith(`${from}::`) ? undefined : path.slice(from.length + 2).split('::').join('.');
    const denoted = defs.denote(context);
    for (const name of names) {
      const its = spelledIn(defs, context, way === undefined ? name : `${way}.${name}`);
      // A requirement is read in the part it is asked of by names of its own.
      if (denoted.has(its)) { const other = this.otherThere(f, its, denoted); if (other !== undefined) return other; }
      if (path !== undefined && defaultGivesWayIn(this.model, f, [path, ...name.split('.').slice(0, -1)].join('::'))) return { value: null };
    }
    return undefined;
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

  /** What a row is about, where that is something others specialise; nothing where it is about one part. */
  private typesOf(row: Obligation, by?: { used: ReadonlyMap<ElementId, ElementRecord>; resting: readonly Obligation[] }): ElementRecord[] {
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
    if (type && defs.subjectInstance(id!) === undefined && this.readsItsSubject(row) && !linksToRequirement(this.model, id!, SATISFY).some((l) => writtenModel(this.model).has(l.statement) && by !== undefined && this.readsAsWritten(type, l, row, by))) types.push(type);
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
  private readsAsWritten(type: ElementRecord, link: { by: ElementId; statement: ElementId }, row: Obligation, { used, resting }: { used: ReadonlyMap<ElementId, ElementRecord>; resting: readonly Obligation[] }): boolean {
    const by = this.model.get(link.by);
    if (!by || isDefinition(by.eClass)) return false;
    if (this.askedInAll.some((r) => r.instance !== undefined && (r.instance.contextId === link.statement || r.instance.contextId === by.id))) return false;
    const defs = sharedDefinitions(this.model);
    if (!defs.specialisersOf(type.id).some((s) => s.id === by.id)) return false;
    return [...used.values()].every((f) => this.namesFrom(type, f, resting, row).every((name) => this.otherAtPlace(by.id, f, name, row) === undefined));
  }

  /** What the thing `id` has by the path `name` of the default `f`: `undefined` where it is that default. */
  private otherAtPlace(id: ElementId, f: ElementRecord, name: string, row?: Obligation): Other | undefined {
    const defs = sharedDefinitions(this.model);
    // By the name it has there: `two` of an interface is `twox` in one that gives its ends names of its own.
    const named = spelledIn(defs, id, name);
    const other = this.otherThere(f, named, defs.denote(id));
    if (other !== undefined) return other;
    // A binding of two parts, or a value that this tool does not read through, may make a step of the path another thing.
    return named.includes('.') && equatedPartsRefusal(this.model, row?.element.id ?? id, named, { contextId: id }) !== undefined ? { value: null, unread: true } : undefined;
  }

  /** Each thing of `type` that has another value than the default `f` by one of the paths `names`, or of which that is not known. */
  private otherwiseIn(type: ElementRecord, f: ElementRecord, names: readonly string[], row?: Obligation): Varied['otherwise'] {
    const key = `${type.id} ${f.id} ${names.join(' ')} ${row?.element.id ?? ''}`;
    const hit = this.varied.get(key);
    if (hit !== undefined) return hit;
    const defs = sharedDefinitions(this.model);
    const out: Varied['otherwise'] = [];
    const isOf = (x: ElementId, y: ElementId | undefined): boolean => y !== undefined && defs.specialisersOf(y).some((z) => z.id === x);
    const subject = defs.features(type.id).find((x) => x.attrs.requirementRole === 'subject');
    const subjectName = subject === undefined ? undefined : effectiveNameOf(this.model, subject);
    const has = defs.denote(type.id);
    for (const special of names.length === 0 ? [] : defs.specialisersOf(type.id)) {
      // A variation has no value of its own: its variants are listed.
      if (special.attrs.isVariation === true) continue;
      // What a `satisfy` of the requirement is about has its own row, or is what this one is about: here it is asked what it says itself.
      const isSatisfy = defs.satisfaction(special.id) !== undefined;
      const there = defs.denote(special.id);
      for (const name of names) {
        // A variant is one of what its variation may be, and no part of it: another has none of it.
        if (has.get(name.split('.')[0]!)?.feature.attrs.isVariant === true && !there.has(name)) continue;
        if (isSatisfy && (name === subjectName || name.startsWith(`${subjectName}.`))) continue;
        const other = this.otherAtPlace(special.id, f, name, row);
        if (other === undefined) continue;
        // What states it: the other feature, or the first general that has it from a binding or an `assert`.
        const by = there.get(spelledIn(defs, special.id, name))?.feature.id ?? special.id;
        const place = { id: special.id, name: defs.contextName(special.id) };
        const same = out.find((o) => o.by === by && o.places.some((p) => isOf(special.id, p.id) || (p.id !== undefined && isOf(p.id, special.id))));
        if (!same) out.push({ by, places: [place], ...other });
        else if (same.places[0]!.id !== undefined && isOf(same.places[0]!.id, special.id)) same.places.unshift(place);
        else same.places.push(place);
        break;
      }
    }
    const line = [f.id, ...names.flatMap((name) => { const d = defs.denote(type.id).get(name); return d === undefined ? [] : [d.feature.id]; })];
    for (const name of names) for (const way of new Set(line.flatMap((id) => placesGivenWay(this.model).get(id) ?? []))) {
      for (const place of this.thingsOf(type, name, way)) {
        if (!out.some((o) => o.places.some((p) => p.name === place.name))) out.push({ by: place.name, places: [place], value: null });
      }
    }
    this.varied.set(key, out);
    return out;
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

  /** What the path `name` has in `there` where it is not the default `f`, by itself or by another way to the same thing. */
  private otherThere(f: ElementRecord, name: string, there: ReadonlyMap<string, { feature: ElementRecord; instance: string }>): Other | undefined {
    const d = there.get(name);
    // A name that leads to nothing there says nothing of what is there.
    if (d === undefined) return { value: null, unread: true };
    const own = this.otherAt(f, d);
    if (own !== undefined) return own;
    const last = name.slice(name.lastIndexOf('.') + 1);
    for (const [way, x] of there) {
      if (way === name || x.instance !== d.instance || way.slice(way.lastIndexOf('.') + 1) !== last || !way.includes('.')) continue;
      const other = this.otherAt(f, x);
      if (other !== undefined) return other;
    }
    return !defaultGivesWayIn(this.model, f, undefined) && (placesGivenWay(this.model).get(f.id) ?? []).some((w) => w.lands === d.instance) ? { value: null } : undefined;
  }

  /** What a path has where it denotes `d`: `undefined` where that is the default `f`. */
  private otherAt(f: ElementRecord, d: { feature: ElementRecord; instance: string }): Other | undefined {
    // What the variants of a variation give, or a part that may not be there: no one value, and none to name.
    if (d.feature.attrs.noOne === true) return undefined;
    if (unreadHere(d.feature) !== undefined) return { value: null, unread: true };
    const states = statingOf(this.model, d.feature.id);
    if (states !== undefined && states.id !== f.id) return compareWrittenValues(f, states) === 'same' ? undefined : states.attrs.openByFlow === true ? { value: null, byFlow: true } : { value: valueOf(states) };
    // Nothing states one: a binding, an `assert` or nothing at all gives it.
    const isHeld = (g: ElementRecord): boolean => defaultGivesWayIn(this.model, g, d.instance) && !defaultGivesWayIn(this.model, g, undefined);
    return states === undefined || isHeld(f) ? { value: null } : undefined;
  }
}

/** Is the relation refused here because what a name of it is, is not read? */
const isNotFollowed = (r: Obligation): boolean => r.encodable !== true && (r.encodable.reason === 'unread-binding' || r.encodable.reason === 'unread-definition');

/** The feature a row states the value of, where it is written or in an instance. */
export const valueRowOf = (r: Obligation): ElementId => r.instance?.baseId ?? r.element.id;

/** The sentence beside the word. */
export function atDefaultSentence(said: readonly AtDefault[], byFlow = false): string {
  const each = said.map(({ feature, value, otherwise }) => {
    const shown = otherwise.slice(0, 3).map((o) => (o.unread === true ? `what ${o.place} has is not read` : `${o.place} has ${o.value ?? `one given by a binding,${byFlow || o.byFlow === true ? ' a flow,' : ''} an asserted equation or a path`}`));
    const more = otherwise.length > shown.length ? `, and ${otherwise.length - shown.length} more have another` : '';
    return `${feature} = ${value}, where ${shown.join(', ')}${more}`;
  });
  const apart = [...new Set(said.flatMap((s) => s.otherwise.filter((o) => !o.asked).map((o) => o.place)))];
  const left = apart.length > 0 ? `; it is not asked of ${apart.slice(0, 3).join(', ')}${apart.length > 3 ? ` and ${apart.length - 3} more` : ''} here` : '';
  return `holds at the default ${each.join('; and at the default ')}${left}`;
}
