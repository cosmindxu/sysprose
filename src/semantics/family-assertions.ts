/**
 * What the definitions used in a family assert of its features, written out over the names of the family.
 *
 * F's `assert constraint { a.d == b.d }` says `eng.o.d == q.d` of `interface i : F connect eng.o to q;`, and Wheel's `assert
 * constraint { load <= 5.0 }` says `w.load <= 5.0` of `part w : Wheel { attribute :>> load = eng.mass; }`. Where `eng` is a
 * variation, each is true with one variant and false with another, and no reading of the family as declared decides it:
 * ./variability evaluates it in every configuration, as it does an assertion that stands in the family itself, or lists it as
 * not read. An assertion that no selection has a part in is the matter of a check, and is not here.
 */
import { isUsage, unquoteName, type ElementId, type ElementRecord, type Model } from '@core/index';
import { resolveFullName } from './bind';
import { connectedAtPlaces, DECIDED_BY_VARIATION, endUnread, isAddedForEnds } from './connected-ends';
import { bindingClassOf } from './connectors';
import { after, headOf, isSign, operand, partsOf, resultText, tokensOf, WORDS } from './expression-tokens';
import { effectiveFeatures, redefinedClosure } from './inheritance';
import { featureIn, nameOf } from './instance-read';
import { isKindOf } from './metaclasses';
import { writtenModel } from './path-values';
import { statedByQualifiedName } from './relations';

export interface Asserted {
  constraint: ElementRecord;
  /** The constraint and what it is asserted of, as a report names them: `same in i`. */
  name: string;
  /** It over the names of the family; or why this tool does not write it out. */
  as: { text: string } | { why: string };
  /** The variants it is asserted of, each with those it stands below; none where it is asserted whatever is selected. */
  of: Chosen[][];
}

/** The variations of a family that a selection decides, each with its variants. */
export type Points = ReadonlyMap<ElementId, readonly ElementId[]>;

/** One of them and the variant selected for it. */
export interface Chosen {
  point: ElementId;
  variant: ElementId;
}

/** A feature on the way down from the family, the family itself first. A variation is each of its variants in turn, under its own name. */
export interface Step {
  at: ElementRecord;
  name: string | undefined;
}

/** How far down, and how many features, are looked at. A family that goes past this has assertions nobody looked for, which is said. */
const DEEP = 12;
const MOST = 20_000;

/** Why a name of an assertion is not written out. `open`: whether it is decided by a selection is then unknown. */
class NotPlaced extends Error {
  constructor(
    message: string,
    readonly open: boolean,
  ) {
    super(message);
  }
}

const quote = (name: string): string => (/^[A-Za-z_]\w*$/.test(name) ? name : `'${name.replace(/(['\\])/g, '\\$1')}'`);
const namesIn = (path: string): string[] => partsOf(path).map((n) => unquoteName(n)!);
/** One that runs is read per configuration elsewhere, and what a constraint or a requirement holds is no feature that has values. */
const isStructure = (f: ElementRecord): boolean => isUsage(f.eClass) && !isKindOf(f.eClass, 'ActionUsage');
export const isAssertion = (c: ElementRecord): boolean => c.eClass === 'ConstraintUsage' && c.attrs.requirementRole === 'assert' && typeof c.attrs.expression === 'string' && c.attrs.expression.trim() !== '';

const lineOf = (model: Model, f: ElementRecord): ElementRecord[] => [f, ...redefinedClosure(model, f)];

/**
 * What is asserted of the features of `family` (a definition or a usage that has the variations `points`, or a configuration of
 * one) by what they are typed by, specialise or say in their own bodies, where a selection has a part in it.
 */
export function assertedOfFeatures(model: Model, family: ElementRecord, points: Points): Asserted[] {
  // By the assertion and the names it is found under: every variant has what the type of its variation asserts.
  const found = new Map<string, Asserted>();
  let looked = 0;
  const visit = (way: readonly Step[], of: readonly Chosen[], unknown?: string): void => {
    if (way.length > DEEP) looked = MOST;
    if (++looked > MOST) return;
    const { at, name } = way[way.length - 1]!;
    let features = effectiveFeatures(model, at.id).filter((f) => f.attrs.isLibrary !== true && !isAddedForEnds(f) && !way.some((s) => s.at.id === f.id));
    if (way.length > 1 && at.attrs.isVariant !== true) {
      const point = lineOf(model, at).find((g) => points.has(g.id));
      const variants = point === undefined ? [] : points.get(point.id)!.flatMap((id) => model.get(id) ?? []);
      for (const v of variants) visit([...way.slice(0, -1), { at: v, name }], [...of, { point: point!.id, variant: v.id }], unknown);
      // A variation has what its variant has, and a configuration what it says beside that.
      if (variants.length > 0) features = features.filter((f) => f.ownerId === at.id && at.id !== point!.id);
      else if ([...lineOf(model, at), ...model.typesOf(at.id)].some((g) => g.attrs.isVariation === true)) unknown = `no selection of the family says which variant \`${name ?? `«${at.eClass}»`}\` is`;
    }
    const keyOf = (c: ElementRecord): string => [c.id, ...way.slice(1).map((s) => s.name ?? s.at.id)].join(' ');
    // One that another redefines is asserted as well: what is of the special is of the general, and `check` asks both.
    const has = new Set(features);
    for (const f of features) if (isAssertion(f)) for (const g of redefinedClosure(model, f)) if (isAssertion(g) && g.attrs.isLibrary !== true) has.add(g);
    for (const f of has) {
      if (!isAssertion(f)) {
        if (f.attrs.isEnd !== true && f.attrs.isVariant !== true && isStructure(f)) visit([...way, { at: f, name: nameOf(model, f) }], of, unknown);
        continue;
      }
      if (f.ownerId === family.id) continue;
      const known = found.get(keyOf(f));
      if (known !== undefined) known.of.push([...of]);
      else for (const a of assertedAt(model, way, f, points, of.length > 0, unknown)) found.set(keyOf(f), { ...a, of: of.length > 0 ? [[...of]] : [] });
    }
  };
  visit([{ at: family, name: undefined }], []);
  // Two variants may each assert something of one name: which of them it is of is said where it is not all of them.
  for (const a of found.values()) {
    const last = a.of.map((o) => o[o.length - 1]!);
    const variants = [...new Set(last.map((c) => c.variant))];
    if (last.length > 0 && variants.length < points.get(last[0]!.point)!.length) a.name += ` (variant${variants.length > 1 ? 's' : ''} ${variants.map((v) => nameOf(model, model.require(v)) ?? v).join(', ')})`;
  }
  if (looked > MOST) found.set('', { constraint: family, name: 'in the definitions it uses', as: { why: `it has more features than are looked at (${MOST})` }, of: [] });
  return [...found.values()];
}

/** A connection outside a family, and what its definition asserts of what it connects. */
export interface AssertedOutside {
  usage: ElementRecord;
  /** The path to what is connected, through a variation of the family. */
  path: string;
  assertions: ElementRecord[];
}

/** The connections none of `around` holds that connect what a path through a variation named in `points` leads to, where what is asserted of them reads an end. */
export function assertedOutside(model: Model, around: ReadonlySet<ElementId>, points: ReadonlySet<string>): AssertedOutside[] {
  const written = writtenModel(model);
  return written.all().flatMap((usage) => {
    if (usage.attrs.isLibrary === true || !isKindOf(usage.eClass, 'ConnectionUsage') || model.ancestors(usage.id).some((a) => around.has(a.id))) return [];
    const features = effectiveFeatures(model, usage.id);
    const assertions = features.filter(isAssertion);
    if (assertions.length === 0) return [];
    const of = connectedAtPlaces(written, usage);
    const paths = 'why' in of ? [usage.attrs.sourceChain, usage.attrs.targetChain].filter((c) => typeof c === 'string') : of.places.flatMap((p) => p.by);
    const path = paths.find((p) => namesIn(p).some((n) => points.has(n)));
    const ends = new Set(features.filter((f) => lineOf(model, f).some((g) => g.attrs.isEnd === true)).flatMap((f) => lineOf(model, f).map((g) => nameOf(model, g))));
    const reading = assertions.filter((c) => tokensOf(c.attrs.expression as string).some((t) => t.is === 'name' && ends.has(namesIn(t.text)[0]!)));
    return path === undefined || reading.length === 0 ? [] : [{ usage, path, assertions: reading }];
  });
}

/** The assertion `c` of the last step of `way`, or nothing where it says the same whatever is selected. `ofVariant`: a selection decides whether it is there. */
function assertedAt(model: Model, way: readonly Step[], c: ElementRecord, points: Points, ofVariant: boolean, unknown?: string): Omit<Asserted, 'of'>[] {
  const words = (c.attrs.expression as string).replace(/\s+/g, ' ').trim();
  let selected = ofVariant || unknown !== undefined;
  let why = unknown;
  const tokens = tokensOf(words);
  const text = tokens.map((t, i) => {
    if (t.is !== 'name' || WORDS.has(t.text)) return t.text;
    if (isSign(tokens[after(tokens, i)], '(')) {
      why ??= `it calls \`${t.text}\``;
      return t.text;
    }
    try {
      const names = placed(model, way, way.length - 1, c.ownerId, namesIn(t.text), t.text);
      selected ||= isSelected(model, [way[0]!.at], names, points);
      why ??= notOne(model, way[0]!.at, names);
      return names.map(quote).join('.');
    } catch (e) {
      if (!(e instanceof NotPlaced)) throw e;
      why ??= e.message;
      selected ||= e.open;
      return t.text;
    }
  });
  if (!selected) return [];
  const many = way.slice(1).map((s) => manifold(model, s.at)).find((m) => m !== undefined);
  why ??= many;
  const of = way.slice(1).map((s) => s.name ?? `«${s.at.eClass}»`).join('.');
  const name = `${nameOf(model, c) ?? `\`${words.length > 60 ? `${words.slice(0, 57)}...` : words}\``}${of === '' ? '' : ` in ${of}`}`;
  const body = c.attrs.negated === true || c.attrs.isNegated === true ? `not (${text.join('')})` : text.join('');
  return [{ constraint: c, name, as: why === undefined ? { text: body } : { why } }];
}

/**
 * What `c`, asserted of the last step of `way`, says over the names of the first, or why this tool does not write it out.
 * `byReference`: a name in it goes on through a reference, which is then not told by the names what it is.
 */
export function overNamesOf(model: Model, way: readonly Step[], c: ElementRecord): { text: string; byReference: boolean } | { why: string } {
  const tokens = tokensOf((c.attrs.expression as string).trim());
  let why = ofOneOfSeveral(model, way[way.length - 1]!.at, c.attrs.expression as string);
  let byReference = false;
  const text = tokens.map((t, i) => {
    if (t.is !== 'name' || WORDS.has(t.text) || isSign(tokens[after(tokens, i)], '(')) return t.text;
    const same = sameForAll(model, c, t.text);
    if (same !== undefined) return same;
    try {
      const names = placed(model, way, way.length - 1, c.ownerId, namesIn(t.text), t.text);
      byReference ||= featuresOn(model, way[0]!.at, names).some((f) => f.attrs.isRef === true);
      return names.map(quote).join('.');
    } catch (e) {
      if (!(e instanceof NotPlaced)) throw e;
      why ??= e.message;
      return t.text;
    }
  });
  return why === undefined ? { text: text.join(''), byReference } : { why };
}

/**
 * What `c` calls `name`, where that is no feature of the family and the same wherever `c` is asked: the number a parameter of `c`
 * states, or the full name of a number that is stated for good ({@link statedByQualifiedName}) or of a literal of an enumeration, read
 * outside the texts that name it.
 */
function sameForAll(model: Model, c: ElementRecord, name: string): string | undefined {
  const [first, ...more] = partsOf(name);
  const isNumber = (f: ElementRecord): boolean => typeof f.attrs.value === 'number' && f.attrs.defaultValue !== true;
  // A body that was put in is written in the names of the owner: a parameter is none of them.
  const own = c.attrs.bodyPutIn === true ? undefined : featureIn(model, c, unquoteName(first!)!);
  if (own !== undefined) return more.length === 0 && isNumber(own) ? operand(resultText(own)) : undefined;
  const stated = name.includes('::') ? statedByQualifiedName(model, name, c.ownerId ?? undefined) : undefined;
  const named = stated !== undefined ? model.get(stated.id) : headOf(name)[1] === '' ? resolveFullName(model, name, c.ownerId) : undefined;
  const holder = named?.ownerId == null ? undefined : model.get(named.ownerId);
  if (named === undefined || holder === undefined || named.attrs.isLibrary === true) return undefined;
  if (stated === undefined && holder.eClass !== 'EnumerationDefinition' && !(holder.eClass.endsWith('Package') && isUsage(named.eClass) && isNumber(named))) return undefined;
  const names = [named, ...model.ancestors(named.id)].reverse().map((e) => nameOf(model, e));
  return names.some((n) => n === undefined) ? undefined : names.map((n) => quote(n!)).join('::');
}

/** What the text connects to the ends of the usage `u`, and of those it redefines: the end, and the path from the part or package that has it. `why`: it does not say. */
export function joinedBy(model: Model, u: ElementRecord): { end: readonly ElementRecord[]; from: ElementRecord; names: string[] }[] | { why: string } {
  const written = writtenModel(model);
  const usage = written.get(u.id);
  const out: { end: readonly ElementRecord[]; from: ElementRecord; names: string[] }[] = [];
  for (const g of usage === undefined ? [] : lineOf(written, usage)) {
    const of = connectedAtPlaces(written, g);
    if ('why' in of) return of;
    for (const { end, by } of of.places) for (const names of by.map(namesIn)) {
      const from = model.ancestors(g.id).find((a) => featureIn(model, a, names[0]!) !== undefined);
      if (from === undefined || featuresOn(model, from, names).length < names.length) return { why: `\`${names.join('.')}\` is not found` };
      out.push({ end, from, names });
    }
  }
  return out;
}

/** The features that the text connects to the ends of the usage `u`, or of one it redefines; `undefined` where it is not told which. */
export function connectedTo(model: Model, u: ElementRecord): ElementRecord[] | undefined {
  const joined = joinedBy(model, u);
  return 'why' in joined ? undefined : joined.map(({ from, names }) => featuresOn(model, from, names)[names.length - 1]!);
}

/**
 * Why what the usage `u` says in `text` of an end is no fact of all that it names: `connect ba.o to la.i` joins one of the `la : La[2]`,
 * and leaves open which. A number that is stated there is the same in each and is read; another value may be that of one alone.
 */
export function ofOneOfSeveral(model: Model, u: ElementRecord, text: string): string | undefined {
  const ends = tokensOf(text).flatMap((t) => {
    const [own, ...rest] = t.is === 'name' && !WORDS.has(t.text) ? namesIn(t.text) : [];
    const line = own === undefined ? [] : [featureIn(model, u, own)].flatMap((f) => (f === undefined ? [] : lineOf(model, f)));
    return line.some((g) => g.attrs.isEnd === true) ? [{ own: own!, rest, ids: new Set(line.map((g) => g.id)) }] : [];
  });
  const joined = ends.length === 0 ? [] : joinedBy(model, u);
  for (const { end, from, names } of 'why' in joined ? [] : joined) for (const { own, rest, ids } of ends) {
    if (!end.some((e) => ids.has(e.id))) continue;
    const way = featuresOn(model, from, [...names, ...rest]);
    const several = way.slice(0, names.length).map((f) => (isOneAtMost(model, f) ? undefined : manifold(model, f))).find((m) => m !== undefined);
    const read = way[names.length + rest.length - 1];
    if (several === undefined || (read !== undefined && lineOf(model, read).some((g) => typeof g.attrs.value === 'number'))) continue;
    return `the end \`${own}\` is not read: it is one of several \`${names.join('.')}\`, as ${several}, and no number is stated for them all`;
  }
  return undefined;
}

/** The features a path from `from` goes through, as far as it is one. */
function featuresOn(model: Model, from: ElementRecord, names: readonly string[]): ElementRecord[] {
  const out: ElementRecord[] = [];
  for (const name of names) {
    const f = featureIn(model, out[out.length - 1] ?? from, name);
    if (f === undefined) break;
    out.push(f);
  }
  return out;
}

/**
 * The names of a path that is written in `home`, from the family: `home` is the step of `way` at `level`, something that step is
 * typed by or specialises, or the element that one of these stands in. `followed`: the references it was given for.
 */
function placed(model: Model, way: readonly Step[], level: number, home: ElementId | null, names: readonly string[], written: string, followed: readonly ElementId[] = []): string[] {
  const at = home === null ? undefined : model.get(home);
  const scope = way[level]?.at;
  if (at === undefined || scope === undefined || written.includes('::')) throw new NotPlaced(`it reads \`${written}\`, which is no feature of the family`, false);
  const declared = featureIn(model, at, names[0]!);
  const here = declared === undefined ? undefined : effectiveFeatures(model, scope.id).find((f) => f.id === declared.id || redefinedClosure(model, f).some((g) => g.id === declared.id));
  if (here !== undefined) return fromFamily(model, way, level, here, names.slice(1), written, followed);
  // Around the element it is written in, where that is the step before.
  const around = at.ownerId;
  const before = way[level - 1]?.at;
  if (around === null || before === undefined || !effectiveFeatures(model, before.id).some((f) => lineOf(model, f).some((g) => g.id === at.id))) throw new NotPlaced(`it reads \`${written}\`, which is no feature of the family`, false);
  return placed(model, way, level - 1, around, names, written, followed);
}

/** The feature `f` of the step at `level`, and `rest` below it, from the family. An end is the feature that is connected to it. */
function fromFamily(model: Model, way: readonly Step[], level: number, f: ElementRecord, rest: readonly string[], written: string, followed: readonly ElementId[] = [], own = nameOf(model, f)): string[] {
  if (own === undefined) throw new NotPlaced(`it reads \`${written}\`, which has no name here`, false);
  const given = partGiven(model, way.slice(0, level + 1), f, rest, followed);
  if (given !== undefined) return given;
  if (level === 0) return [own, ...rest];
  const { at, name } = way[level]!;
  const lines = new Set(lineOf(model, f).map((g) => g.id));
  if ([...lines].some((id) => model.get(id)?.attrs.isEnd === true)) {
    const written = writtenModel(model);
    // One that the reading alone writes again, in what inherits it, connects what it connects where it is written.
    const usage = [at, ...redefinedClosure(model, at)].map((g) => written.get(g.id)).find((g) => g !== undefined);
    if (usage === undefined) throw new NotPlaced(`the end \`${own}\` is not read: it stands for one of a general`, true);
    // What the one it redefines connects to it still holds: one that says nothing of its ends connects just that.
    let to: string[] | undefined;
    for (const g of [usage, ...redefinedClosure(written, usage)]) {
      const of = connectedAtPlaces(written, g);
      if ('why' in of) throw new NotPlaced(`the end \`${own}\` is not read: ${of.why}`, true);
      const by = of.places.find((p) => p.end.some((e) => lines.has(e.id)))?.by ?? [];
      const each = by.map((path) => placed(model, way, level - 1, g.ownerId, [...namesIn(path), ...rest], path, followed));
      if (by.length > 1 || each.some((path) => to !== undefined && path.join('.') !== to.join('.'))) throw new NotPlaced(`the end \`${own}\` is not read: more than one feature is connected to it`, true);
      to ??= each[0];
    }
    if (to !== undefined) return to;
    throw new NotPlaced(`the end \`${own}\` is not read: nothing is connected to it`, false);
  }
  if (name === undefined) throw new NotPlaced(`it reads \`${written}\` of a feature with no name`, false);
  return fromFamily(model, way, level - 1, at, [own, ...rest], written, followed, name);
}

/**
 * The path that is `f` of the last step of `way` and `rest` below it, where it goes through a reference that is given a part by its
 * name (`ref part :>> x = left;`): that part, and what is left of the path. `undefined` where it goes through none.
 */
function partGiven(model: Model, way: readonly Step[], f: ElementRecord, rest: readonly string[], followed: readonly ElementId[]): string[] | undefined {
  const by = f.attrs.isRef === true ? lineOf(model, f).find((g) => g.attrs.value !== undefined) : undefined;
  if (by === undefined) {
    const next = rest.length === 0 ? undefined : featureIn(model, f, rest[0]!);
    return next && partGiven(model, [...way, { at: f, name: nameOf(model, f) }], next, rest.slice(1), followed);
  }
  // A default may give way in one instance and not in another.
  const value = by.attrs.defaultValue === true || by.attrs.initialValue === true ? '' : String(by.attrs.value).trim();
  const [t, ...more] = tokensOf(value);
  if (t?.is !== 'name' || more.length > 0 || WORDS.has(t.text) || followed.includes(by.id)) return undefined;
  try {
    return placed(model, way, way.length - 1, by.ownerId, [...namesIn(value), ...rest], value, [...followed, by.id]);
  } catch (e) {
    if (!(e instanceof NotPlaced)) throw e;
    return undefined;
  }
}

/** Why the path names more than one value, where one of its features may be there more or less often than once. */
function notOne(model: Model, from: ElementRecord, names: readonly string[]): string | undefined {
  return featuresOn(model, from, names).map((f) => manifold(model, f)).find((m) => m !== undefined);
}

/** The multiplicity that `f`, or the nearest it redefines, states. */
const manyOf = (model: Model, f: ElementRecord): string | undefined =>
  lineOf(model, f).map((g) => g.attrs.multiplicity).find((x): x is string => typeof x === 'string')?.replace(/[\s[\]]/g, '');
const isOneAtMost = (model: Model, f: ElementRecord): boolean => /^([01]\.\.)?1$/.test(manyOf(model, f) ?? '1');

function manifold(model: Model, f: ElementRecord): string | undefined {
  const plain = manyOf(model, f);
  return plain === undefined || /^1(\.\.1)?$/.test(plain) ? undefined : `\`${nameOf(model, f) ?? `«${f.eClass}»`}\` has the multiplicity [${plain}]`;
}

/** Has a selection a part in what `names`, a path from the family or from one of its configurations, has? */
export const readsSelected = (model: Model, family: ElementRecord, names: readonly string[], points: Points): boolean => isSelected(model, [family], names, points);

/**
 * Has a selection a part in what the path has, read from the last of `scopes`: does it go through one of `points`, or does what a
 * value on its way is worked out from, or is bound to?
 */
function isSelected(model: Model, scopes: readonly ElementRecord[], names: readonly string[], points: Points, seen = new Set<string>()): boolean {
  const line = (f: ElementRecord): ElementRecord[] => lineOf(model, f);
  const way = [...scopes];
  for (const name of names) {
    const f = featureIn(model, way[way.length - 1]!, name);
    if (f === undefined) return false;
    if (line(f).some((g) => points.has(g.id))) return true;
    const key = [...way, f].map((s) => s.id).join(' ');
    if (!seen.has(key) && seen.size < MOST) {
      seen.add(key);
      const joined = (bindingClassOf(model, f.id) ?? []).flatMap((id) => model.get(id) ?? []);
      if (joined.some((g) => g.id !== f.id && [g, ...model.ancestors(g.id)].some((a) => line(a).some((x) => points.has(x.id))))) return true;
      for (const g of [f, ...joined]) {
        const holder = line(g).find((x) => x.attrs.value !== undefined);
        if (endUnread(g) === DECIDED_BY_VARIATION) return true;
        if (typeof holder?.attrs.value !== 'string') continue;
        for (const t of tokensOf(holder.attrs.value)) {
          if (t.is !== 'name' || WORDS.has(t.text)) continue;
          const read = namesIn(t.text);
          let k = way.length - 1;
          while (k > 0 && featureIn(model, way[k]!, read[0]!) === undefined) k--;
          if (isSelected(model, way.slice(0, k + 1), read, points, seen)) return true;
        }
      }
    }
    way.push(f);
  }
  return false;
}
