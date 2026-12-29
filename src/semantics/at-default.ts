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
 *  2. A default the row may rest on ({@link footprintOf}) is given another value, or gives way to a binding or an `assert`,
 *     in something that specialises the type, at the same path from it.
 *
 * Where nothing gives it another value the row keeps its own word: every Boat this model states has the 12 V.
 */
import { isDefinition, type ElementId, type ElementRecord, type Model } from '@core/index';
import { compareWrittenValues, defaultGivesWayIn, hasStatedValue, sharedDefinitions } from './defining-equation';
import { footprintOf, type Obligation } from './obligations';
import { effectiveNameOf } from './inheritance';
import { linksToRequirement } from './requirement-links';

/** One place that has another value than the default: the value it states, or `null` where a binding or an `assert` gives it. */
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
  /** Each statement of another value, and every place that has it: the one that says it first, those that take it from there after. */
  otherwise: { by: ElementId; places: ElementRecord[]; value: string | null }[];
}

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
  ) {}

  of(row: Obligation): readonly { feature: ElementId; said: AtDefault }[] {
    const varied = this.typesOf(row).flatMap((t) => this.variedIn(t));
    if (varied.length === 0) return [];
    const kept = footprintOf(this.model, row, { rows: this.rows, free: this.free });
    const read = new Set(this.rows.filter((r) => r.source === 'feature-value' && kept.has(r.element.id)).map((r) => valueRowOf(r)));
    const once = new Map<ElementId, Varied>();
    for (const [, v] of varied) if (read.has(v.feature.id)) once.set(v.feature.id, v);
    const asked = this.rows.filter((r) => r.role === 'obligation' && r.instance !== undefined && (r.instance.baseId === row.element.id || r.instance.baseId === row.instance?.baseId));
    const defs = sharedDefinitions(this.model);
    return [...once.values()].map((v) => ({
      feature: v.feature.id,
      said: {
        feature: defs.qualifiedNameOf(v.feature.id),
        value: v.value,
        otherwise: v.otherwise.map(({ places, value }) => {
          const names = places.map((p) => defs.contextName(p.id));
          return { place: names[0]!, value, asked: names.some((name) => asked.some((r) => r.element.qualifiedName.endsWith(` in ${name}`))) };
        }),
      },
    }));
  }

  /** What a row is about, where that is something others specialise; nothing where it is about one part. */
  private typesOf(row: Obligation): ElementRecord[] {
    const defs = sharedDefinitions(this.model);
    if (row.instance) {
      const at = row.instance.path === undefined ? this.model.get(row.instance.contextId) : undefined;
      return at && isDefinition(at.eClass) ? [at] : [];
    }
    if (row.requirement !== null) {
      const id = row.requirement.id;
      const type = defs.subjectTypeOf(id);
      if (type && this.readsItsSubject(row)) {
        if (defs.subjectInstance(id) !== undefined) return [];
        return linksToRequirement(this.model, id, SATISFY).some((l) => this.readsAsWritten(type, l)) ? [] : [type];
      }
    }
    const written = this.model.get(row.element.id);
    return written ? this.model.ancestors(written.id).filter((a) => a.attrs.isLibrary !== true && defs.specialisersOf(a.id).length > 0) : [];
  }

  /** Does the requirement of this row name its subject at all? One that reads a certain part by name is about that part. */
  private readsItsSubject(row: Obligation): boolean {
    const id = row.requirement!.id;
    const subject = sharedDefinitions(this.model).features(id).find((f) => f.attrs.requirementRole === 'subject');
    const name = subject === undefined ? undefined : effectiveNameOf(this.model, subject);
    if (name === undefined) return true;
    const said = this.rows.filter((r) => r.element.id === row.element.id || r.requirement?.id === id || this.model.ancestors(r.element.id).some((a) => a.id === id));
    return said.some((r) => r.vars.some((v) => v.path === name || v.path.startsWith(`${name}.`)));
  }

  /** Is this `satisfy`'s part one with the defaults as they stand, and without a row of its own? */
  private readsAsWritten(type: ElementRecord, link: { by: ElementId; statement: ElementId }): boolean {
    const by = this.model.get(link.by);
    if (!by || isDefinition(by.eClass)) return false;
    if (this.rows.some((r) => r.instance !== undefined && (r.instance.contextId === link.statement || r.instance.contextId === by.id))) return false;
    const defs = sharedDefinitions(this.model);
    if (!defs.specialisersOf(type.id).some((s) => s.id === by.id)) return false;
    const there = defs.denote(by.id);
    return this.variedIn(type).every(([name, v]) => {
      const d = there.get(name);
      return d !== undefined && this.otherAt(v.feature, d) === undefined;
    });
  }

  /** Every default read by a path from `type` that has another value in something that specialises it. */
  private variedIn(type: ElementRecord): readonly (readonly [string, Varied])[] {
    const hit = this.byType.get(type.id);
    if (hit) return hit;
    const defs = sharedDefinitions(this.model);
    const defaults = [...defs.denote(type.id)].filter(([, d]) => d.feature.attrs.defaultValue === true && hasStatedValue(this.model, d.feature));
    const out = new Map<string, Varied>();
    if (defaults.length > 0) {
      for (const special of defs.specialisersOf(type.id)) {
        const there = defs.denote(special.id);
        for (const [name, { feature }] of defaults) {
          const d = there.get(name);
          const value = d === undefined ? undefined : this.otherAt(feature, d);
          if (value === undefined) continue;
          let varied = out.get(name);
          if (!varied) out.set(name, (varied = { feature, value: valueOf(feature), otherwise: [] }));
          // What states it: the other feature, or the first general that has it from a binding or an `assert`.
          const by = d!.feature.id;
          const same = varied.otherwise.find((o) => o.by === by && o.places.some((p) => defs.specialisersOf(p.id).includes(special) || defs.specialisersOf(special.id).includes(p)));
          if (!same) varied.otherwise.push({ by, places: [special], value });
          else if (defs.specialisersOf(special.id).includes(same.places[0]!)) same.places.unshift(special);
          else same.places.push(special);
        }
      }
    }
    const found = [...out];
    this.byType.set(type.id, found);
    return found;
  }

  /** The other value a path has where it denotes `d`: `undefined` where it is the default's, `null` where no number states it. */
  private otherAt(feature: ElementRecord, d: { feature: ElementRecord; instance: string }): string | null | undefined {
    if (d.feature.id !== feature.id && hasStatedValue(this.model, d.feature)) {
      return compareWrittenValues(feature, d.feature) === 'same' ? undefined : valueOf(d.feature);
    }
    return defaultGivesWayIn(this.model, feature, d.instance) && !defaultGivesWayIn(this.model, feature, undefined) ? null : undefined;
  }
}

/** The feature a row states the value of, where it is written or in an instance. */
export const valueRowOf = (r: Obligation): ElementId => r.instance?.baseId ?? r.element.id;

/** The sentence beside the word. */
export function atDefaultSentence(said: readonly AtDefault[]): string {
  const each = said.map(({ feature, value, otherwise }) => {
    const shown = otherwise.slice(0, 3).map((o) => (o.value === null ? `${o.place} (from a binding or an asserted equation)` : `${o.place} (${o.value})`));
    const more = otherwise.length > shown.length ? ` and ${otherwise.length - shown.length} more` : '';
    return `${feature} = ${value}, which is not the value in ${shown.join(', ')}${more}`;
  });
  const apart = [...new Set(said.flatMap((s) => s.otherwise.filter((o) => !o.asked).map((o) => o.place)))];
  const left = apart.length > 0 ? `; it is not asked of ${apart.slice(0, 3).join(', ')}${apart.length > 3 ? ` and ${apart.length - 3} more` : ''} here` : '';
  return `holds at the default of ${each.join('; and of ')}${left}`;
}
