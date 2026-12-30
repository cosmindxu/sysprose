/**
 * One thing under several names, and the value it has.
 *
 * The text may name a thing more than once. `ref part r : W = w;` is w itself (KerML 7.4.11), a part that subsets a part there is
 * one of is that part (`part b1 :> ba { ... }`, 7.3.4.4), and a binding makes its two sides one. What is said of the thing by one
 * of its names is true of it by all of them, in every element that has it: with `part b : Boat { part :>> lamp { ... } }` it is
 * b's lamp that `inner.z` of b is, and not the one of the definition.
 *
 * Whoever reads a value goes to it by one name, and finds what is stated there. So there is ONE rule, applied to the reading the
 * checks are handed ({@link ./path-values}) and not by any of them: in each element, the names of one thing are put together, with
 * all that is stated of it under any of them, and a value that a name does not lead to is left unread there, with the reason
 * ({@link readAsOneThing}). A value that every name leads to is not touched. What a reference names in an element that inherits it
 * from further out is written there again, where that is another feature than in the definition. And a reference whose value is no
 * plain name, so that this tool does not know which thing it is, says nothing: nothing below it is read at the values of its type.
 *
 * Of several statements one holds: what a redefinition says in place of what it redefines (KerML 7.3.4.5), and a value that is
 * stated in place of a default (7.4.11). Where neither settles it the thing has no one value.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isDefinition, isRelationship, isUsage, refSegments } from '@core/index';
import { resolveFullName } from './bind';
import { firstNamed, holdBack, isConnectedEnd, isPackage, namesOf, quote, sameNumber, startOf, statedBy, usagesDownTo, writtenIn, type Held } from './connected-ends';
import { contradictedBindingOf, effectiveMultiplicityOf, sharedDefinitions } from './defining-equation';
import { evaluate, mapExpr, parseExpr, refText, type EvalResult, type ExprNode } from './expr';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, isEmptyCopy, isParameter, redefinedBy, redefinedClosure } from './inheritance';
import { asWritten, featureNamed, land, readingFrom, STEP_KINDS, unreadHere, withholdBelow } from './path-values';

const BINDING = 'BindingConnectorAsUsage';
const isFeature = (e: ElementRecord): boolean => isUsage(e.eClass) && e.attrs.isLibrary !== true;
/** A usage whose value says which thing it is: a reference, or a part, an item or a port. */
const isNamed = (e: ElementRecord): boolean => isFeature(e) && (e.attrs.isRef === true || STEP_KINDS.has(e.eClass)) && (e.attrs.isEnd !== true || isConnectedEnd(e));
const quoted = (text: string): string => `'${text.replace(/['\\]/g, '')}'`;

/* ── Which thing a value names ─────────────────────────────────────────────────────────────────────────────────────── */

/** `text` without the parentheses around all of it. */
function bare(text: string): string {
  const t = text.trim();
  if (!t.startsWith('(') || !t.endsWith(')')) return t;
  let depth = 0;
  for (const [i, c] of [...t.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, (s) => '_'.repeat(s.length))].entries()) {
    depth += c === '(' ? 1 : c === ')' ? -1 : 0;
    if (depth === 0 && i < t.length - 1) return t;
  }
  return bare(t.slice(1, -1));
}

const SEGMENT = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`;
const NAMES = new RegExp(SEGMENT, 'g');
const CAST = new RegExp(String.raw`^(.*\S)\s+as\s+(${SEGMENT}(?:\s*::\s*${SEGMENT})*)$`, 's');
const ELSE = new RegExp(String.raw`^(${SEGMENT}(?:\s*(?:::|\.)\s*${SEGMENT})*)\s*\?\?`);
const QUALIFIED = new RegExp(String.raw`^(${SEGMENT}(?:\s*::\s*${SEGMENT})+)((?:\s*\.\s*${SEGMENT})*)$`);

/**
 * The plain path that `text`, the value of `r`, says in another way: one in parentheses, one of a type that what it names has
 * anyway (`left as Pump`), one that there always is before a `??`, and a qualified name of what its last name means there too.
 * `undefined` for any other text.
 */
function plainPath(model: Model, r: ElementRecord, text: string): string | undefined {
  const t = bare(text);
  const cast = CAST.exec(t);
  if (cast !== null) {
    const path = plainPath(model, r, cast[1]!);
    const to = path === undefined ? undefined : named(model, r, path);
    const type = resolveFullName(model, cast[2]!.replace(/\s/g, ''), r.ownerId);
    return to !== undefined && type !== undefined && generalizationsOf(model, to.at(-1)!.id).some((g) => g.id === type.id) ? path : undefined;
  }
  const first = ELSE.exec(t)?.[1];
  if (first !== undefined) {
    const path = plainPath(model, r, first);
    return path !== undefined && named(model, r, path)?.every((f) => isAlways(model, f)) === true ? path : undefined;
  }
  const full = QUALIFIED.exec(t);
  if (full !== null) {
    const meant = resolveFullName(model, full[1]!, r.ownerId);
    const path = `${refSegments(full[1]!).length > 0 ? /('(?:\\.|[^'\\])*'|[A-Za-z_]\w*)$/.exec(full[1]!)![1]! : ''}${full[2]!}`;
    return meant !== undefined && named(model, r, path)?.[0]?.id === meant.id ? path : undefined;
  }
  return namesOf(t) === undefined ? undefined : t;
}

/** Is there one of `f` in all that has it? */
const isAlways = (model: Model, f: ElementRecord): boolean =>
  [f, ...redefinedClosure(model, f)].every((g) => g.attrs.multiplicity === undefined || /^\[?\s*1\s*(?:\.\.\s*1\s*)?\]?$/.test(String(g.attrs.multiplicity)));

/** The features on the way of the plain path `path`, the value of `r`, where `r` is written; `undefined` where it leads nowhere. */
function named(model: Model, r: ElementRecord, path: string): ElementRecord[] | undefined {
  const start = startOf(model, r.ownerId, namesOf(path));
  if (start === undefined) return undefined;
  const steps = [model.require(start.from)];
  for (const name of start.path) {
    const next = firstNamed(model, steps.at(-1)!.id, name);
    if (next === undefined) return undefined;
    steps.push(next);
  }
  return steps;
}

/** Is `name`, as `r` has it, the full name of a variant: one of a variation by its name (`eng::big`), or of a definition? */
function selectsVariant(model: Model, r: ElementRecord, name: string): boolean {
  if (resolveFullName(model, name.replace(/\s/g, ''), r.ownerId)?.attrs.isVariant === true) return true;
  const [of, variant, ...more] = refSegments(name);
  const variation = more.length > 0 ? undefined : named(model, r, of!)?.at(-1);
  return variation !== undefined && [variation, ...generalizationsOf(model, variation.id)].some((g) => model.children(g.id).some((v) => v.attrs.isVariant === true && effectiveNameOf(model, v) === variant));
}

/** `text` as an expression; `undefined` for one that this tool does not read. */
function parsed(text: string): ExprNode | undefined {
  try {
    return parseExpr(text);
  } catch {
    return undefined;
  }
}

/** The things that are named in the value `text` of `r` and that `r` may be, each by the features on the way to it where `r` is written. */
function namedIn(model: Model, r: ElementRecord, text: string): ElementRecord[][] {
  const first = ELSE.exec(bare(text))?.[1];
  if (first !== undefined) {
    // What there always is before a `??` is what is meant, and not what comes after it.
    const one = namedIn(model, r, first);
    if (one.length === 1 && one[0]!.every((f) => isPackage(f) || isAlways(model, f))) return one;
  }
  const all = text.match(new RegExp(`${SEGMENT}(?:\\s*(?:::|\\.)\\s*${SEGMENT})*`, 'g')) ?? [];
  return all.flatMap((t) => {
    const full = QUALIFIED.exec(t);
    const top = full === null ? undefined : resolveFullName(model, full[1]!, r.ownerId);
    const way = full === null ? named(model, r, t) : top && below(model, writtenIn(model, r, usagesDownTo(model, top.id)), refSegments(full[2]!.trim().replace(/^\./, '')));
    return way === undefined || way.length === 0 || way.at(-1) === r || !STEP_KINDS.has(way.at(-1)!.eClass) ? [] : [way];
  });
}

/** `way`, and the features `names` lead to from there. */
function below(model: Model, way: ElementRecord[], names: readonly string[]): ElementRecord[] | undefined {
  const out = [...way];
  for (const name of names) {
    const next = out.length === 0 ? undefined : firstNamed(model, out.at(-1)!.id, name);
    if (next === undefined) return undefined;
    out.push(next);
  }
  return out;
}

/** `model` with the plain name in place of a value that says the same in another way ({@link plainPath}); `model` itself where there is none. */
/** What stands in the id of a feature that the reading alone writes again, where a part inherits it. */
export const AGAIN = '::again::';

export function plainNamesPutIn(model: Model): Model {
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  for (const r of model.all()) {
    const { value } = r.attrs;
    if (typeof value !== 'string' || !isNamed(r) || namesOf(value.trim()) !== undefined) continue;
    // What a reference says itself is read of it where it is not read as another: that holds whichever it is.
    if (model.children(r.id).some((c) => isUsage(c.eClass) && !isEmptyCopy(model, c))) continue;
    const path = plainPath(model, r, value);
    if (path !== undefined) changes.set(r.id, { value: path, valueText: undefined });
  }
  return changes.size === 0 ? model : model.readingWith(changes);
}

/* ── The names of one thing ────────────────────────────────────────────────────────────────────────────────────────── */

/** A feature by where it is had: the features on the way down to it from `root`, a definition or a usage in a package. */
interface Place { root: ElementRecord; way: readonly ElementRecord[] }

/**
 * What the text says are one thing: `by` is what its value names, is one of what it subsets, or binds two sides. Each side by the features
 * on the way to it as they are where `by` is written. Where the value is no plain name, each thing it names is one that `by` may be.
 */
interface Link { kind: 'is' | 'one of' | 'bound' | 'may be'; by: ElementRecord; left: readonly ElementRecord[]; right: readonly ElementRecord[] }

/** A thing: every place that is it, what the text says so by, and its features, by the first of all that each redefines. */
interface Thing { into?: Thing; places: Map<string, Place>; links: Set<Link>; features: Map<ElementId, Thing> }

/** What a place has a value by. */
interface Stated { place: Place; by: ElementRecord }

/** What the reading has to change for things to be read as what they are. */
interface Changes {
  held: Held[];
  /** References to write again in an element that inherits them ({@link writeAgain}). */
  again: Place[];
  /** The references that are not followed, and why. */
  notFollowed: { by: ElementRecord; why: string }[];
}

/** The most places one statement is looked for in: in part types that contain each other there is no end of them. */
const MOST_PLACES = 1000;
/** The deepest a thing is compared with itself under another name. */
const DEEPEST = 10;

class Names {
  private readonly links: Link[] = [];
  private readonly byOwner = new Map<ElementId, Link[]>();
  /** The features a side of a link goes through: what has one is looked at though it says nothing of its own. */
  private readonly touched = new Set<ElementId>();
  private readonly specials = new Map<ElementId, ElementRecord[]>();
  private readonly things = new Map<string, Thing>();
  private readonly held: Held[] = [];
  private readonly again: { place: Place; names: Place; link: Link }[] = [];
  private readonly notFollowed: Changes['notFollowed'] = [];
  /** The places that bindings of attributes alone join: whoever reads a value follows those. */
  private readonly joined = new Map<string, string>();
  /** Those of them that a binding of another package joins: that one of two values it joins is stated there is read by nobody. */
  private readonly abroad = new Set<string>();
  /** Two things that may be one, and the places all of which is looked at for it. */
  private readonly maybe: { link: Link; at: Place; one: Thing; other: Thing }[] = [];
  private readonly whole = new Set<string>();
  private readonly found = new Map<string, ElementRecord | undefined>();
  private readonly features = new Map<ElementId, ElementRecord[]>();
  private readonly lines = new Map<ElementId, ElementRecord[]>();
  private readonly names = new Map<string, ElementRecord[][]>();
  /** What a binding joins a place to by a name that goes through a reference, by the place. */
  private readonly across = new Map<string, Place[]>();

  constructor(private readonly model: Model) {}

  changes(): Changes | undefined {
    this.findLinks();
    if (!this.links.some((l) => l.kind !== 'bound' || [l.left, l.right].some((side) => isNamed(side.at(-1)!) || this.isAbroad(l, { root: side[0]!, way: [] })))) this.links.length = 0;
    for (const l of this.links) for (const f of [...l.left, ...l.right]) for (const g of this.line(f)) this.touched.add(g.id);
    if (this.links.length > 0) {
      for (const e of this.model.all()) {
        if (e.attrs.isLibrary === true || !(isUsage(e.eClass) || isDefinition(e.eClass))) continue;
        for (const g of generalizationsOf(this.model, e.id)) if (g.attrs.isLibrary !== true) this.specials.set(g.id, [...(this.specials.get(g.id) ?? []), e]);
      }
      for (const owner of new Set(this.links.map((l) => l.by.ownerId!))) this.joinIn(owner);
      this.compareAll();
    }
    const again = this.again.filter((x) => this.isAnother(x)).map((x) => x.place);
    return this.held.length + again.length + this.notFollowed.length === 0 ? undefined : { held: this.held, again, notFollowed: this.notFollowed };
  }

  /* What the text says are one thing */

  /** Is `f` an attribute that has no features of its own? */
  private isNumber(f: ElementRecord): boolean {
    return f.eClass === 'AttributeUsage' && effectiveFeatures(this.model, f.id).every((g) => g.attrs.isLibrary === true);
  }

  private findLinks(): void {
    const { model } = this;
    const bound = new Set<ElementId>();
    for (const b of model.ofKind(BINDING)) {
      if (b.attrs.isLibrary === true || b.ownerId === null) continue;
      const [left, right] = [b.source?.[0], b.target?.[0]].map((id) => (id === undefined ? [] : writtenIn(model, b, usagesDownTo(model, id))));
      if (left!.length === 0 || right!.length === 0) continue;
      this.links.push({ kind: 'bound', by: b, left: left!, right: right! });
      for (const f of [...left!, ...right!]) for (const g of this.line(f)) bound.add(g.id);
    }
    for (const r of model.all()) {
      if (!isFeature(r) || r.ownerId === null || typeof r.attrs.value !== 'string' || unreadHere(r) !== undefined) continue;
      // One that has features of its own is what its value names, as a part is.
      const isPlain = r.attrs.isRef !== true && this.isNumber(r);
      // An attribute's value is read where it is written. What is said of it by a binding is said of what it names as well.
      if (isPlain ? r.attrs.defaultValue === true || !this.line(r).some((g) => bound.has(g.id)) : r.eClass !== 'AttributeUsage' && !isNamed(r)) continue;
      const path = namesOf(r.attrs.value.trim());
      const right = path === undefined ? undefined : named(model, r, r.attrs.value);
      // One that names a variant selects it: who reads configurations reads that (./variability).
      const full = QUALIFIED.exec(bare(r.attrs.value));
      if (right?.at(-1)!.attrs.isVariant === true || (full !== null && full[2] === '' && selectsVariant(model, r, full[1]!))) continue;
      // A part is no number: what one has that is given a number is told by nobody.
      const isGivenNumber = STEP_KINDS.has(r.eClass) && right !== undefined && this.isNumber(right.at(-1)!);
      if (isGivenNumber) this.notFollowed.push({ by: r, why: `\`${effectiveNameOf(model, r) ?? 'it'}\` is given \`${r.attrs.value.trim()}\`, which is an attribute, and this tool does not read what it is by that` });
      else if (right !== undefined && right.at(-1) !== r) this.links.push({ kind: 'is', by: r, left: [r], right });
      else if (!isPlain) {
        for (const one of namedIn(model, r, r.attrs.value)) this.links.push({ kind: 'may be', by: r, left: [r], right: one });
        this.notFollowed.push({ by: r, why: `\`${effectiveNameOf(model, r) ?? 'it'}\` is what \`${r.attrs.value.trim()}\` gives, and this tool does not read which one that is` });
      }
    }
    for (const s of model.ofKind('Subsetting')) {
      const [f, g] = [s.source?.[0], s.target?.[0]].map((id) => (id === undefined ? undefined : model.get(id)));
      if (s.attrs.isLibrary === true || f === undefined || g === undefined || !isFeature(f) || !isFeature(g) || f.ownerId === null || g.ownerId === null) continue;
      // A part in another part is one of those of a package, and not the one there: each of two may have such a part.
      if (isPackage(model.require(g.ownerId)) && !isPackage(model.require(f.ownerId))) continue;
      if (f.attrs.isEnd === true || isParameter(f) || !(STEP_KINDS.has(f.eClass) || f.eClass === 'AttributeUsage' || f.eClass === 'ReferenceUsage') || !this.isSingle(g)) continue;
      const right = typeof s.attrs.chain === 'string' ? named(model, f, s.attrs.chain) : writtenIn(model, f, usagesDownTo(model, g.id));
      if (right !== undefined && right.length > 0 && right.at(-1) !== f) this.links.push({ kind: 'one of', by: f, left: [f], right });
    }
    for (const l of this.links) this.byOwner.set(l.by.ownerId!, [...(this.byOwner.get(l.by.ownerId!) ?? []), l]);
  }

  /**
   * Is there at most one of `g` in what has it, as SysML v2 §7.6.3 has it: by its own multiplicity, else by that of what it subsets or
   * redefines? One in a package that says nothing of it is any number: two parts that subset it are two. A bound that is no number may be one.
   */
  private isSingle(g: ElementRecord): boolean {
    const usages = [g, ...generalizationsOf(this.model, g.id).filter((x) => isUsage(x.eClass))];
    const upper = usages.map((x) => effectiveMultiplicityOf(this.model, x)).find((m) => m !== undefined)?.[1];
    return upper !== undefined && (upper === '1' || !/^(?:\d+|\*)$/.test(upper));
  }

  /** `f` and all it redefines. */
  private line(f: ElementRecord): ElementRecord[] {
    let all = this.lines.get(f.id);
    if (all === undefined) this.lines.set(f.id, (all = [f, ...redefinedClosure(this.model, f)]));
    return all;
  }

  /* Where it holds */

  /** The feature `scope` has for `g`: `g`, or what redefines it there. */
  private had(scope: ElementId, g: ElementRecord): ElementRecord | undefined {
    const key = `${scope} ${g.id}`;
    if (!this.found.has(key)) this.found.set(key, this.lookUp(scope, g));
    return this.found.get(key);
  }

  private lookUp(scope: ElementId, g: ElementRecord): ElementRecord | undefined {
    const all = this.featuresIn(scope).filter((f) => this.line(f).includes(g));
    const f = all.length === 1 ? all[0] : all.find((x) => x.ownerId === scope);
    // Of two under its name the first is read: that is the same feature where both are of one that they redefine.
    const read = firstNamed(this.model, scope, effectiveNameOf(this.model, f ?? g) ?? '');
    return read === undefined || read === f || this.line(read).some((x) => x.attrs.isLibrary !== true && this.line(g).includes(x)) ? read : undefined;
  }

  /** What `scope` has, looked up once: the model does not change while the names are put together. */
  private featuresIn(scope: ElementId): ElementRecord[] {
    let all = this.features.get(scope);
    if (all === undefined) this.features.set(scope, (all = effectiveFeatures(this.model, scope).filter((f) => f.attrs.isLibrary !== true)));
    return all;
  }

  /** The place `steps` lead to from the element `from`. */
  private down(from: ElementRecord, steps: readonly ElementRecord[]): ElementRecord[] | undefined {
    const way: ElementRecord[] = [];
    for (const g of steps) {
      const f = this.had((way.at(-1) ?? from).id, g);
      if (f === undefined) return undefined;
      way.push(f);
    }
    return way;
  }

  /** Where `steps`, written in what is at `at`, lead: from what is nearest on the way there that has the first of them, else in a package. */
  private placeOf(at: Place, steps: readonly ElementRecord[]): Place | undefined {
    for (let k = at.way.length; k >= 0; k--) {
      const scope = k === 0 ? at.root : at.way[k - 1]!;
      if (isPackage(scope) || this.had(scope.id, steps[0]!) === undefined) continue;
      const below = this.down(scope, steps);
      return below && { root: at.root, way: [...at.way.slice(0, k), ...below] };
    }
    const [root, ...rest] = usagesDownTo(this.model, steps[0]!.id);
    if (root?.ownerId == null || !isPackage(this.model.require(root.ownerId))) return undefined;
    const way = this.down(root, [...rest, ...steps.slice(1)]);
    return way && { root, way };
  }

  /** Does `x`, which is one of what a statement is in, have it otherwise than that: is there more to it than its one type, or is it named by a link? */
  private saysMore(x: ElementRecord): boolean {
    const { model } = this;
    if (this.line(x).some((g) => this.touched.has(g.id)) || x.attrs.value !== undefined) return true;
    return model.typesOf(x.id).filter((g) => g.attrs.isLibrary !== true).length > 1 || model.children(x.id).some((c) => c.eClass === BINDING || (isUsage(c.eClass) && !isEmptyCopy(model, c)));
  }

  /** What the usage `x` is written in, where that is no package. */
  private around(x: ElementRecord): ElementRecord | undefined {
    const outer = x.ownerId === null || isDefinition(x.eClass) ? undefined : this.model.get(x.ownerId);
    return outer !== undefined && (isUsage(outer.eClass) || (isDefinition(outer.eClass) && !isPackage(outer))) ? outer : undefined;
  }

  /**
   * The places that have what is written in `owner`; `undefined` where there are more than are looked for. What is one of `owner` has it, in
   * what that is in, out to where the names in the text of `owner` are looked up. Further out nothing more is said of it, but where a link
   * there goes through it: what another part gives it has an element of its own, which is one of it. So types that contain each other have
   * no more places than there are parts, unless their links go round with them.
   */
  private placesWith(owner: ElementId): Place[] | undefined {
    const { model } = this;
    const around = new Set([owner, ...model.ancestors(owner).filter((a) => !isPackage(a)).map((a) => a.id)]);
    const out = new Map<string, Place>();
    const seen = new Set<string>();
    const queue: { from: ElementRecord; below: readonly ElementRecord[]; through: readonly ElementId[] }[] = [];
    const add = (from: ElementRecord, below: readonly ElementRecord[], through: readonly ElementId[]): void => {
      const key = JSON.stringify([from.id, below.map((f) => f.id)]);
      if (!seen.has(key)) queue.push({ from, below, through });
      seen.add(key);
    };
    add(model.require(owner), [], []);
    for (const { from, below, through } of queue) {
      if (queue.length > MOST_PLACES) return undefined;
      const isInside = around.has(from.id) && around.has(from.ownerId ?? '');
      for (const x of [from, ...(this.specials.get(from.id) ?? []).filter((s) => this.saysMore(s))]) {
        let outer = this.around(x);
        if (outer !== undefined && (isInside || this.line(x).some((g) => this.touched.has(g.id)))) {
          if (!through.includes(x.id)) add(outer, [x, ...below], [...through, x.id]);
          continue;
        }
        // One place has one name: from the outermost that the text has it in.
        let root = x;
        const steps = [...below];
        for (; outer !== undefined; outer = this.around(root)) {
          steps.unshift(root);
          root = outer;
        }
        const way = this.down(root, steps);
        if (way !== undefined) out.set(this.keyOf({ root, way }), { root, way });
      }
    }
    return [...out.values()];
  }

  private joinIn(owner: ElementId): void {
    const { model } = this;
    const links = this.byOwner.get(owner)!;
    const places = isPackage(model.require(owner)) ? [{ root: model.require(owner), way: [] }] : this.placesWith(owner);
    if (places === undefined) return this.tooMany(links);
    for (const at of places) {
      for (const link of links) {
        const [left, right] = [this.placeOf(at, link.left), this.placeOf(at, link.right)];
        if (left === undefined || right === undefined) continue;
        const f = left.way.at(-1) ?? left.root;
        // What another value is stated for in its place is another thing.
        if ((link.kind === 'is' || link.kind === 'may be') && statedBy(model, f) !== link.by) continue;
        if (link.kind === 'may be') {
          this.maybe.push({ link, at, one: this.thingAt(left), other: this.thingAt(right) });
          for (const p of [left, right]) this.whole.add(this.keyOf(p));
          continue;
        }
        const [isLeft, isRight] = [left, right].map((p) => this.goesThroughName(p));
        if (link.kind === 'bound' && isLeft !== isRight) {
          const [own, other] = isLeft ? [right, left] : [left, right];
          this.across.set(this.keyOf(own), [...(this.across.get(this.keyOf(own)) ?? []), other]);
        }
        if (link.kind === 'bound' && !isLeft && !isRight) {
          if ([left, right].some((p) => this.isAbroad(link, p))) this.abroad.add(this.keyOf(left)).add(this.keyOf(right));
          this.join(this.keyOf(left), this.keyOf(right));
        }
        this.unite(this.thingAt(left), this.thingAt(right), link);
        if (link.kind === 'is' && !this.isElsewhere(left) && this.isReadElsewhere(at, left, right, link)) this.again.push({ place: left, names: right, link });
      }
    }
  }

  /**
   * Is the reference `by`, at `left` in what is at `at`, read as what its value names where `by` is written? So it is where that stands
   * further out than what holds the reference: `inner.z` of a boat b is b's lamp, and was read as the lamp of the definition. So is the
   * copy of a reference that a path makes for itself (`bind b.r.dia = g;` gives b an r of its own), which names nothing.
   */
  private isReadElsewhere(at: Place, left: Place, right: Place, { by }: Link): boolean {
    if (this.isCopy(left.way.at(-1))) return true;
    if (left.way.at(-1) !== by || by.attrs.isRef !== true || at.way.length === 0 || right.root !== at.root || at.way.every((f, i) => right.way[i] === f)) return false;
    const [outer] = usagesDownTo(this.model, by.id);
    return outer !== at.root && outer?.ownerId !== at.root.id;
  }

  /** Is what the reference at `place` names another feature than where the text writes it, or one of which something is held back there? */
  private isAnother({ place, names, link }: { place: Place; names: Place; link: Link }): boolean {
    const steps = link.right.map((f, i) => ({ f, here: names.way.at(i - link.right.length) }));
    const { f: last, here: lastHere } = steps.at(-1)!;
    if (this.isCopy(place.way.at(-1)) || lastHere === undefined || (lastHere !== last && !this.isBareCopy(lastHere, last)) || steps.some(({ f, here }) => here === undefined || this.saysOther(here, f))) return true;
    const path = this.namesTo(names);
    const generals = new Set([names.root.id, ...generalizationsOf(this.model, names.root.id).map((g) => g.id)]);
    return this.held.some((h) => generals.has(h.from) && path.every((n, i) => i >= h.path.length || h.path[i] === n));
  }

  /** Is `f` but the copy of `general` that a path made for itself to end at (`connect c to d;` gives S a c of its own), and no binding ends there? */
  private isBareCopy(f: ElementRecord, general: ElementRecord): boolean {
    return isEmptyCopy(this.model, f) && this.line(f).includes(general) && !this.links.some((l) => l.kind === 'bound' && [...l.left, ...l.right].includes(f));
  }

  /** Does `f`, or what stands between it and the `general` it redefines, say anything that what the general has may be read by? A feature it adds is no such thing. */
  private saysOther(f: ElementRecord, general: ElementRecord): boolean {
    if (f === general) return false;
    const { model } = this;
    const isAdded = (c: ElementRecord): boolean => isFeature(c) && (c.eClass === 'AttributeUsage' || STEP_KINDS.has(c.eClass)) && !model.relationshipsFrom(c.id).some((r) => r.eClass !== 'FeatureTyping');
    const over = redefinedClosure(model, f);
    return !over.includes(general) || [f, ...over.filter((g) => redefinedClosure(model, g).includes(general))].some((g) =>
      g.attrs.value !== undefined || model.relationshipsFrom(g.id).some((r) => r.eClass !== 'Redefinition') || model.children(g.id).some((c) => !isRelationship(c.eClass) && !isAdded(c) && !isEmptyCopy(model, c)));
  }

  /** Is `f` the empty copy of a reference that names something? */
  private isCopy(f: ElementRecord | undefined): boolean {
    return f !== undefined && f.attrs.implicit === true && f.attrs.value === undefined && this.isReference(statedBy(this.model, f));
  }

  private isReference(f: ElementRecord | undefined): boolean {
    return f !== undefined && f.attrs.isRef === true && typeof f.attrs.value === 'string' && unreadHere(f) === undefined && namesOf(f.attrs.value.trim()) !== undefined;
  }

  private tooMany(links: readonly Link[]): void {
    for (const { by, left, right } of links) {
      const what = by.eClass === BINDING ? `a binding of ${effectiveQualifiedName(this.model, by.ownerId!)}` : `\`${effectiveNameOf(this.model, by) ?? 'it'}\``;
      const because = `${what} is in more than ${MOST_PLACES.toLocaleString('en')} places of parts that contain one another, and this tool does not look at what is said in each`;
      for (const side of [left, right]) {
        const [root, ...way] = usagesDownTo(this.model, side[0]!.id);
        const top = root === undefined || root.ownerId === null ? undefined : this.model.require(root.ownerId);
        if (root === undefined || top === undefined) continue;
        const place: Place = isPackage(top) ? { root, way: [...way, ...side.slice(1)] } : { root: top, way: [root, ...way, ...side.slice(1)] };
        for (const q of this.valued(place.way.at(-1) ?? place.root)) this.hold(place.root, [...this.namesTo(place), ...q], by, because);
      }
    }
  }

  /** The names below `f` of all that has a value there. */
  private valued(f: ElementRecord, path: readonly string[] = [], on: readonly ElementId[] = []): string[][] {
    const here = path.length > 0 && statedBy(this.model, f) !== undefined ? [[...path]] : [];
    if (path.length > DEEPEST || on.includes(f.id)) return here;
    return [...here, ...this.featuresOf(f).flatMap((g) => this.valued(g, [...path, effectiveNameOf(this.model, g)!], [...on, f.id]))];
  }

  private featuresOf(f: ElementRecord): ElementRecord[] {
    return this.featuresIn(f.id).filter((g) => isFeature(g) && effectiveNameOf(this.model, g) !== undefined);
  }

  /* Things */

  private namesTo(p: Place): string[] {
    return p.way.map((f) => effectiveNameOf(this.model, f) ?? '');
  }

  private keyOf(p: Place, length = p.way.length): string {
    return JSON.stringify([p.root.id, ...this.namesTo({ root: p.root, way: p.way.slice(0, length) })]);
  }

  private find(t: Thing): Thing {
    let at = t;
    while (at.into !== undefined) at = at.into;
    return at;
  }

  private thingAt(p: Place): Thing {
    let at = this.things.get(this.keyOf(p, 0));
    if (at === undefined) this.things.set(this.keyOf(p, 0), (at = { places: new Map([[this.keyOf(p, 0), { root: p.root, way: [] }]]), links: new Set(), features: new Map() }));
    for (let k = 1; k <= p.way.length; k++) at = this.featureOf(this.find(at), { root: p.root, way: p.way.slice(0, k) });
    return this.find(at);
  }

  /** The thing that `of` has as the last feature of `p`, one of its places, with `p` as a place of it. */
  private featureOf(of: Thing, p: Place): Thing {
    const f = p.way.at(-1)!;
    const line = this.line(f);
    const firsts = line.filter((g) => redefinedBy(this.model, g).every((x) => x.attrs.isLibrary === true));
    const known = firsts.flatMap((g) => of.features.get(g.id) ?? []).map((t) => this.find(t));
    const thing = known[0] ?? { places: new Map(), links: new Set(), features: new Map() };
    for (const g of firsts) of.features.set(g.id, thing);
    for (const t of known.slice(1)) this.unite(thing, t);
    const key = this.keyOf(p);
    const at = this.find(thing);
    at.places.set(key, p);
    if (!this.things.has(key)) this.things.set(key, at);
    return at;
  }

  private unite(a: Thing, b: Thing, link?: Link): void {
    const [x, y] = [this.find(a), this.find(b)];
    if (link !== undefined) x.links.add(link);
    if (x === y) return;
    y.into = x;
    for (const [k, p] of y.places) x.places.set(k, p);
    for (const l of y.links) x.links.add(l);
    for (const [k, t] of y.features) {
      const at = this.find(x);
      const mine = at.features.get(k);
      if (mine === undefined) at.features.set(k, t);
      else this.unite(mine, t);
    }
  }

  private join(a: string, b: string): void {
    const [x, y] = [this.joinedAs(a), this.joinedAs(b)];
    if (x !== y) this.joined.set(x, y);
  }

  /** Is `p` in a package, and another one than the binding `link` is written in? */
  private isAbroad({ by }: Link, { root }: Place): boolean {
    const [its, here] = [root.ownerId, by.ownerId!].map((id) => (id === null ? undefined : this.model.require(id)));
    return its !== undefined && isPackage(its) && isPackage(here!) && its !== here;
  }

  private joinedAs(key: string): string {
    let at = key;
    for (let next = this.joined.get(at); next !== undefined; next = this.joined.get(at)) at = next;
    return at;
  }

  /** Is there a feature on the way to `p` that is what its value names? */
  private goesThroughName(p: Place): boolean {
    return p.way.some((f) => isNamed(f) && typeof statedBy(this.model, f)?.attrs.value === 'string');
  }

  /* What is stated of each */

  private compareAll(): void {
    const queue = [...new Set([...this.things.values()].map((t) => this.find(t)))];
    // A thing that another place is found of is looked at again, and so is one all of which is to be looked at after all.
    const seen = new Map<Thing, string>();
    for (const t of queue) {
      const thing = this.find(t);
      const isWhole = this.isWhole(thing);
      const known = `${thing.places.size} ${isWhole}`;
      if (seen.get(thing) === known) continue;
      seen.set(thing, known);
      if (thing.places.size > 1 || isWhole) queue.push(...this.featuresToCompare(thing));
    }
    // What is said in a general holds for its specials, so it is held back there first.
    const depth = (p: Place): number => generalizationsOf(this.model, p.root.id).length;
    const found = [...seen.keys()].filter((t) => t.into === undefined && t.places.size > 1).flatMap((t) => this.notLedTo(t).map((x) => ({ ...x, thing: t })));
    for (const { stated, holds, thing } of found.sort((a, b) => depth(a.stated.place) - depth(b.stated.place))) {
      this.hold(stated.place.root, this.namesTo(stated.place), stated.by, this.because(thing, stated, holds[0]!));
    }
    for (const { link, one, other, name } of this.mayBeOne()) this.compareTwo(link, name, one, other, []);
  }

  private isWhole(t: Thing): boolean {
    return [...t.places.keys()].some((k) => this.whole.has(k));
  }

  /** What the value of `by` may give in what is at `at`: where it is one of two by a condition over numbers that are stated there, the things in the one it chooses. */
  private chosenAt(at: Place, by: ElementRecord): ElementRecord[][] | undefined {
    let node = parsed(String(by.attrs.value));
    if (node?.kind !== 'if') return undefined;
    while (node.kind === 'if') {
      const is: EvalResult = evaluate(node.cond, (name) => this.numberAt(at, by, name));
      if (!('value' in is) || typeof is.value !== 'boolean') return undefined;
      node = is.value ? node.then : node.else;
    }
    const names: string[] = [];
    mapExpr(node, (ref) => (names.push(refText(ref)), ref));
    return names.flatMap((n) => this.once(namedIn, by, n));
  }

  /** What `read` finds for `name`, written in `by`: asked once for each. */
  private once(read: (model: Model, by: ElementRecord, name: string) => ElementRecord[][], by: ElementRecord, name: string): ElementRecord[][] {
    const key = `${read === namedIn ? 'things' : 'a feature'} ${by.id} ${name}`;
    let ways = this.names.get(key);
    if (ways === undefined) this.names.set(key, (ways = read(this.model, by, name)));
    return ways;
  }

  /**
   * The number that `name`, written in `by`, has in what is at `at`: one the text states there, and that nothing else may give another:
   * no link, and for a `default`, which gives way (KerML 7.4.11), nothing that is asserted, required or assigned by that name. One that
   * something only starts with (`:=`) is not known.
   */
  private numberAt(at: Place, by: ElementRecord, name: string): number | undefined {
    const steps = this.once((model, r, n) => [named(model, r, n) ?? []], by, name)[0]!;
    const place = steps.length === 0 ? undefined : this.placeOf(at, steps);
    const f = place && (place.way.at(-1) ?? place.root);
    if (f === undefined || f.eClass !== 'AttributeUsage' || this.line(f).some((g) => this.touched.has(g.id) || g.attrs.isVariation === true)) return undefined;
    const states = statedBy(this.model, f);
    if (states === undefined || states.attrs.initialValue === true || states.attrs.unit !== undefined || unreadHere(states) !== undefined) return undefined;
    if (states.attrs.defaultValue === true && this.givingWay().has(effectiveNameOf(this.model, f) ?? '')) return undefined;
    return typeof states.attrs.value === 'number' ? states.attrs.value : undefined;
  }

  private givingWayTo: Set<string> | undefined;
  /** The names that anything asserted, required or assigned reads, and those that something else subsets. */
  private givingWay(): ReadonlySet<string> {
    if (this.givingWayTo !== undefined) return this.givingWayTo;
    const { model } = this;
    const out = (this.givingWayTo = new Set<string>());
    const all = model.ofKind('ConstraintUsage').filter((c) => c.attrs.isLibrary !== true);
    const isSaid = (c: ElementRecord): boolean => c.attrs.requirementRole !== undefined;
    // `assert k0;` says what the constraint k0 is.
    const called = new Set(all.filter((c) => isSaid(c) && c.attrs.refers === true).map((c) => effectiveNameOf(model, c)));
    const said = all.filter((c) => isSaid(c) || called.has(effectiveNameOf(model, c)));
    for (const e of [...said, ...said.flatMap((c) => [...model.descendants(c.id)])]) {
      for (const text of [e.attrs.expression, e.attrs.value]) if (typeof text === 'string') for (const [n] of text.matchAll(NAMES)) out.add(n.replace(/^'|'$/g, ''));
    }
    for (const a of model.ofKind('AssignmentActionUsage')) for (const [n] of (a.declaredName ?? '').matchAll(NAMES)) out.add(n.replace(/^'|'$/g, ''));
    for (const kind of ['Subsetting', 'ReferenceSubsetting']) {
      for (const r of model.ofKind(kind)) for (const t of r.target ?? []) if (r.attrs.isLibrary !== true) out.add(effectiveNameOf(model, model.require(t)) ?? '');
    }
    return out;
  }

  /** Each two that may be one: a reference and what it may be, or what that may be in turn, and two references that may be one and the same. */
  private mayBeOne(): { link: Link; name: string; one: Thing; other: Thing }[] {
    const to = new Map<Thing, { link: Link; other: Thing }[]>();
    const isGiven = ({ link, at }: { link: Link; at: Place }): boolean => this.chosenAt(at, link.by)?.some((way) => way.length === link.right.length && way.every((f, i) => f === link.right[i])) ?? true;
    for (const { link, one, other } of this.maybe.filter(isGiven)) to.set(this.find(one), [...(to.get(this.find(one)) ?? []), { link, other: this.find(other) }]);
    const nameOf = (t: Thing): string => this.namesTo([...t.places.values()][0]!).map(quote).join('.');
    const those = new Map<Thing, { link: Link; one: Thing }[]>();
    const out: { link: Link; name: string; one: Thing; other: Thing }[] = [];
    for (const [one, first] of to) {
      const reached = new Set([one]);
      for (const t of reached) {
        for (const { link, other } of to.get(t) ?? []) {
          if (reached.has(other)) continue;
          reached.add(other);
          const mine = first.find((x) => x.other === other)?.link ?? first[0]!.link;
          out.push({ link: mine, one, other, name: mine === link ? link.right.map((f) => quote(effectiveNameOf(this.model, f) ?? '')).join('.') : nameOf(other) });
          // One of which nothing is said beside what it may be is read as neither.
          if (![...one.places.values()].some((p) => this.model.children((p.way.at(-1) ?? p.root).id).some((c) => isUsage(c.eClass)))) continue;
          const beside = those.get(other) ?? [];
          for (const x of beside) out.push({ link: mine, one, other: x.one, name: nameOf(x.one) });
          those.set(other, [...beside, { link: mine, one }]);
        }
      }
    }
    return out;
  }

  /** Hold back what is stated of one of two things that may be one, where the other has another value, and so all that they have. */
  private compareTwo(link: Link, called: string, a: Thing, b: Thing, on: readonly Thing[]): void {
    const [one, other] = [this.find(a), this.find(b)];
    if (one === other || on.includes(one) || on.length > DEEPEST) return;
    const [mine, its] = [this.standing(one), this.standing(other)];
    const isType = (s: Stated, beside: readonly Stated[]): boolean => beside.some((x) => x.by === s.by || redefinedClosure(this.model, x.by).includes(s.by));
    for (const [here, there] of [[mine, its], [its, mine]] as const) {
      const said = there.holds.filter((s) => !isType(s, here.all));
      for (const s of here.all) {
        const against = said.find((x) => !sameNumber(x.by, s.by) && (x.by.attrs.defaultValue !== true || s.by.attrs.defaultValue === true));
        if (against === undefined || (s.place.way.includes(link.by) && s.by.attrs.defaultValue === true) || this.isElsewhere(s.place) || unreadHere(s.by) !== undefined) continue;
        const name = quote(effectiveNameOf(this.model, link.by) ?? 'it');
        const path = this.namesTo(s.place).map(quote).join('.');
        const what = `\`${name}\` is what \`${String(link.by.attrs.value).trim()}\` gives, which may be \`${called}\``;
        this.hold(s.place.root, this.namesTo(s.place), s.by, `${what}, and the two do not say the same of \`${path}\``);
      }
    }
    for (const [k, t] of one.features) {
      const u = other.features.get(k);
      if (u !== undefined) this.compareTwo(link, called, t, u, [...on, one]);
    }
  }

  /** The features of `t` with each place that has them: all of them, or, where its places all say the same, those that are something else by a link of their own. */
  private featuresToCompare(t: Thing): Thing[] {
    const places = [...t.places.values()];
    const isWhole = this.isWhole(t);
    const isSame = !isWhole && this.sayTheSame(places);
    const known = new Set([...t.features.keys()]);
    const out = new Set<Thing>();
    for (const p of places) {
      const own = p.way.at(-1) ?? p.root;
      if (p.way.length > DEEPEST) continue;
      for (const f of this.featuresOf(own)) {
        if (p.way.includes(f) || (isSame && !this.line(f).some((g) => known.has(g.id)))) continue;
        const next = { root: p.root, way: [...p.way, f] };
        // A thing that has itself again below it goes round.
        const its = this.line(f).flatMap((g) => t.features.get(g.id) ?? []).map((x) => this.find(x))[0];
        if (its !== undefined && next.way.some((_, k) => its.places.has(this.keyOf(next, k)))) continue;
        if (isWhole) this.whole.add(this.keyOf(next));
        out.add(this.featureOf(this.find(t), next));
      }
    }
    return [...out];
  }

  /** Is all that the elements at `places` say said by each of them, or by one that the others, which are references to it, are read as? */
  private sayTheSame(places: readonly Place[]): boolean {
    const { model } = this;
    const says = (g: ElementRecord): boolean => g.attrs.isLibrary !== true && model.children(g.id).some((c) => isUsage(c.eClass) && !isEmptyCopy(model, c));
    const elements = places.map((p) => p.way.at(-1) ?? p.root);
    const said = elements.map((e) => new Set([e, ...generalizationsOf(model, e.id)].filter(says).map((g) => g.id)));
    const most = said.reduce((a, b) => (b.size > a.size ? b : a));
    return said.every((s, i) => [...s].every((id) => most.has(id)) && (s.size === most.size || this.isFollowed(places[i]!)));
  }

  /** Is what is read at `p` read as what a reference there names? */
  private isFollowed(p: Place): boolean {
    return this.isReference(p.way.at(-1)) || this.isCopy(p.way.at(-1));
  }

  /** What the text states of a value that the reading leaves unread at `f`: there, or by each that it stands in place of. */
  private writtenUnder(f: ElementRecord): ElementRecord[] {
    if (f.attrs.writtenValue !== undefined) return [asWritten(f)];
    const all = redefinedClosure(this.model, f).filter((g) => g.attrs.value !== undefined && unreadHere(g) === undefined);
    return all.filter((g) => !all.some((x) => x !== g && redefinedClosure(this.model, x).includes(g)));
  }

  /** All that is stated at places of `t`, and what of it holds. */
  private standing(t: Thing): { all: Stated[]; holds: Stated[] } {
    const { model } = this;
    const all = [...t.places.values()].flatMap((place): Stated[] => {
      const by = statedBy(model, place.way.at(-1) ?? place.root);
      if (by === undefined || (isNamed(by) && typeof by.attrs.value === 'string') || [...t.links].some((l) => l.kind === 'is' && l.by === by)) return [];
      const under = (): Stated[] => this.writtenUnder(by).map((g) => ({ place, by: g }));
      // What the reading says of an end or a variation in place of a value is no statement of the text.
      if (by.attrs.ofVariation !== undefined && unreadHere(by) !== undefined) return under();
      return [{ place, by }, ...(by.attrs.heldBack === undefined ? [] : under())];
    });
    const holder = (p: Place): Thing => this.find(this.things.get(this.keyOf(p, p.way.length - 1))!);
    const isOver = (a: Stated, b: Stated): boolean => a.by !== b.by && redefinedClosure(model, a.by).includes(b.by) && holder(a.place) === holder(b.place);
    // A value that is stated is not replaced: what redefines it with another one is the second of two.
    const last = all.filter((b) => b.by.attrs.defaultValue !== true || !all.some((a) => isOver(a, b)));
    const stated = last.filter((s) => s.by.attrs.defaultValue !== true);
    return { all, holds: stated.length > 0 ? stated : last };
  }

  /** What is stated at places of `t` and does not hold for it, or not alone, and is read there; each with what does. */
  private notLedTo(t: Thing): { stated: Stated; holds: Stated[] }[] {
    const { model } = this;
    const { all, holds } = this.standing(t);
    const isOne = (s: Stated): boolean => holds.every((h) => sameNumber(h.by, s.by));
    return all.flatMap((s) => {
      if (isOne(s) || unreadHere(s.by) !== undefined || this.isElsewhere(s.place) || contradictedBindingOf(model, s.by) !== undefined) return [];
      // What bindings of attributes alone say of it is read with them.
      const known = [...t.places.keys()].filter((k) => this.joinedAs(k) === this.joinedAs(this.keyOf(s.place)));
      const isToldApart = s.by.attrs.defaultValue === true || !known.some((k) => this.abroad.has(k));
      if (isToldApart && known.length > 1 && holds.every((h) => holds.some((x) => sameNumber(x.by, h.by) && known.includes(this.keyOf(x.place))))) return [];
      const read = this.readAt(s.place);
      if (read !== undefined && isOne({ place: s.place, by: read })) return [];
      // So is what one gives a default by a name through a reference, where that name leads to what holds: `bind p.load = r.load;`.
      if (s.by.attrs.defaultValue === true && (this.across.get(this.keyOf(s.place)) ?? []).some((p) => this.isLedTo(p, holds))) return [];
      return [{ stated: s, holds: holds.filter((h) => !sameNumber(h.by, s.by)) }];
    });
  }

  /** Is what is read at `p` what all of `holds` say, and read where one of them is stated? */
  private isLedTo(p: Place, holds: readonly Stated[]): boolean {
    const by = this.readAt(p);
    const instance = this.denoted(p)?.instance;
    return by !== undefined && unreadHere(by) === undefined && holds.every((h) => sameNumber(h.by, by)) && holds.some((h) => this.denoted(h.place)?.instance === instance);
  }

  /** Is `p` below a reference, or a part that stands for another one, that is read as what it names? That is another place of the same thing. */
  private isElsewhere(p: Place): boolean {
    const upTo = (k: number): Place => ({ root: p.root, way: p.way.slice(0, k) });
    for (let k = 1; k <= p.way.length; k++) {
      if (k < p.way.length && this.isFollowed(upTo(k))) return true;
      const holder = [p.root, ...p.way][k - 1]!;
      const [read, above] = [this.denoted(upTo(k)), this.denoted(upTo(k - 1))];
      if (read !== undefined && k === p.way.length && read.reader !== holder.id) return true;
      // Read in another part than the one it is in: `part :>> top = t50;` and `w.top.a.load`.
      const name = effectiveNameOf(this.model, holder) ?? '';
      if (read !== undefined && above !== undefined && /^\w+$/.test(name) && read.instance !== `${above.instance}::${name}`) return true;
    }
    return false;
  }

  /** How `p` is read, by its name in the package where it is in a part of one. */
  private denoted(p: Place): { reader: ElementId; feature: ElementRecord; instance: string } | undefined {
    const owner = p.root.ownerId;
    const isOwn = owner === null || !isUsage(p.root.eClass) || !isPackage(this.model.require(owner));
    const names = [...(isOwn ? [] : [effectiveNameOf(this.model, p.root) ?? '']), ...this.namesTo(p)];
    return sharedDefinitions(this.model).denote(isOwn ? p.root.id : owner).get(names.map((n) => (/^[^.:]+$/.test(n) ? n : quote(n))).join('.'));
  }

  /** What states the value that is read at `p`. */
  private readAt(p: Place): ElementRecord | undefined {
    const f = this.denoted(p)?.feature;
    return f && statedBy(this.model, f);
  }

  private because(t: Thing, { place, by }: Stated, other: Stated): string {
    const { model } = this;
    // The nearest thing on the way that a reference names, else one that is one of another, else one that is bound.
    const levels = place.way.map((_, i) => place.way.length - i).concat(0).map((k) => ({ k, links: [...this.find(this.things.get(this.keyOf(place, k)) ?? t).links] }));
    const at = (['is', 'one of', 'bound'] as const).flatMap((kind) => levels.flatMap(({ k, links }) => links.filter((l) => l.kind === kind).map((link) => ({ k, link }))))[0];
    const k = at?.k ?? place.way.length;
    const isInPackage = at === undefined || isPackage(model.require(at.link.by.ownerId!));
    const spelled = (p: Place, n: number): string => [...(n === 0 || isInPackage ? [effectiveNameOf(model, p.root) ?? ''] : []), ...this.namesTo(p).slice(0, n)].map(quote).join('.');
    const mine = spelled(place, k);
    const giver = spelled(other.place, Math.max(0, other.place.way.length - (place.way.length - k)));
    const theirs = at === undefined || at.link.kind === 'bound' ? giver : quote(effectiveNameOf(model, at.link.by) ?? '');
    const binding = [...t.links].find((l) => l.kind === 'bound') ?? (at?.link.kind === 'bound' ? at.link : undefined);
    const its = this.namesTo(place).slice(k).map(quote).join('.');
    const what = its === '' ? 'it' : `its \`${its}\``;
    const instead = by.attrs.defaultValue === true ? 'in place of the default it has' : 'beside the one it states';
    const writer = binding === undefined ? '' : `a binding of ${effectiveQualifiedName(model, binding.by.ownerId!)}`;
    if (its === '' && binding !== undefined && at?.link.kind === 'bound') return `${writer} gives \`${mine}\` the value of \`${giver}\` ${instead}, which this tool does not carry to \`${mine}\``;
    const gives = binding !== undefined ? `${writer} gives ${what} a value` : `\`${giver}\` gives ${what} a value of its own`;
    // Read by the reference's own name, it is said what that is.
    const is = theirs === mine ? (at === undefined || at.link.kind === 'bound' ? '' : `\`${mine}\` is \`${at.link.right.map((f) => quote(effectiveNameOf(model, f) ?? '')).join('.')}\`, and `) : `\`${theirs}\` is \`${mine}\`, and `;
    return `${is}${gives} ${instead}, which this tool does not carry to \`${mine}\``;
  }

  private hold(root: ElementRecord, path: readonly string[], usage: ElementRecord, because: string): void {
    const ids = path.map((_, k) => path.slice(0, k + 1).reduce<ElementRecord | undefined>((f, n) => (f === undefined ? f : featureNamed(this.model, f.id, n)), root)?.id);
    // One that has it all from what it is one of is held back with that.
    const isHeld = this.held.some((h) => h.path.length === path.length && h.path.every((n, i) => n === path[i]) && (h.from === root.id || (generalizationsOf(this.model, root.id).some((g) => g.id === h.from) && JSON.stringify(h.route) === JSON.stringify(ids))));
    if (!isHeld) this.held.push({ usage, from: root.id, path: [...path], because, route: ids, isUnread: true, isAlone: true });
  }
}

/* ── The reading ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/** `reading` with each value unread that a name does not lead to, by the rule above; `reading` itself where there is none. */
export function readAsOneThing(reading: Model): Model {
  const changes = new Names(reading).changes();
  if (changes === undefined) return reading;
  const { held, again, notFollowed } = changes;
  const below = notFollowed.map((x) => ({ ...x, paths: valuedBelow(reading, x.by) })).filter((x) => x.paths.length > 0);
  if (held.length + again.length + below.length === 0) return reading;
  return readingFrom(reading, (m) => {
    for (const place of again) writeAgain(m, place);
    for (const h of held) holdBack(m, h);
    for (const { by, why, paths } of below) {
      withholdBelow(m, by.id, paths, () => quoted(why));
      for (const path of paths) {
        const f = path.reduce<ElementRecord | undefined>((x, n) => (x === undefined ? x : featureNamed(m, x.id, n)), m.require(by.id));
        if (f !== undefined && unreadHere(f) !== undefined) m.setAttrs(f.id, { heldBack: why, addedForEnds: by.id });
      }
    }
  });
}

/** The names below `r` of each attribute there, but those that state a value: what is said of `r` so holds for whatever it is. */
function valuedBelow(model: Model, r: ElementRecord): string[][] {
  const out: string[][] = [];
  const visit = (e: ElementRecord, path: readonly string[], on: readonly ElementId[]): void => {
    if (path.length > DEEPEST || on.includes(e.id)) return;
    for (const f of effectiveFeatures(model, e.id)) {
      const name = effectiveNameOf(model, f);
      if (!isFeature(f) || name === undefined) continue;
      const by = statedBy(model, f);
      if (f.eClass === 'AttributeUsage' ? by === undefined || by.attrs.defaultValue === true : f.attrs.value !== undefined) out.push([...path, name]);
      if (STEP_KINDS.has(f.eClass) || f.eClass === 'AttributeUsage') visit(f, [...path, name], [...on, e.id]);
    }
  };
  visit(r, [], []);
  return out;
}

/** Write the reference at `place` again in the element that inherits it, where its value names what that element has. */
function writeAgain(m: Model, { root, way }: Place): void {
  let at = root.id;
  for (const [i, step] of way.entries()) {
    const f = featureNamed(m, at, effectiveNameOf(m, step) ?? '');
    if (f === undefined) return;
    const isLast = i === way.length - 1;
    // The end of a connection stays one: what it is connected to is no relation of its own.
    const end: Record<string, AttrValue> = isLast && isConnectedEnd(step) ? { isEnd: true, defaultValue: true, connectedEnd: step.attrs.connectedEnd! } : {};
    const said: Record<string, AttrValue> = isLast ? { value: statedBy(m, step)!.attrs.value!, isRef: true, ...end } : {};
    if (f.ownerId === at) {
      if (isLast && f.attrs.value === undefined) m.setAttrs(f.id, said);
      at = f.id;
      continue;
    }
    const id = `${at}${AGAIN}${f.id}`;
    m.create(f.eClass, { id, ownerId: at, attrs: { ...(f.attrs.isRef === true ? { isRef: true } : {}), ...said } });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [f.id], attrs: { addedForEnds: root.id } });
    land(m, id, f.id, at);
    at = id;
  }
}
