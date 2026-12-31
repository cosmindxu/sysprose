/**
 * WHAT A STATEMENT NAMES, for who asks which thing it is about ({@link ./asked-thing}), and the SECOND NAMES a thing has that this tool
 * does not follow ({@link secondNames}): what is said by one of them is said of the thing, and is not read of it.
 */
import { unescaped } from '@core/strings';
import { isDefinition, isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { refSegments } from '@core/names';
import { resolveFullName } from './bind';
import { conforms } from './conformance';
import { heldBack } from './connected-ends';
import { isAsserted, hasStructuredType, type Denotation, type sharedDefinitions } from './defining-equation';
import { exprRef, keySegment, parseExpr, refText, type ExprNode } from './expr';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, namedByVariant, variantGeneral } from './inheritance';
import { featureOfValue, redefinedLine, type Obligation } from './obligations';
import { STEP_KINDS } from './path-values';
import { statesValue } from './states-value';
import type { Statement } from './asked-thing';

export const isPackage = (el: ElementRecord | undefined): boolean => el === undefined || el.eClass.endsWith('Package');
/** A definition, but not a package, which the metamodel counts with them. */
export const isType = (el: ElementRecord): boolean => isDefinition(el.eClass) && !isPackage(el);
export const subjectOf = (model: Model, id: ElementId): ElementRecord | undefined => effectiveFeatures(model, id).find((f) => f.attrs.requirementRole === 'subject');
export const elementOf = (model: Model, row: Obligation): ElementRecord | undefined => model.get(row.instance?.baseId ?? row.element.id) ?? model.get(row.element.id.replace(/[#@].*$/, ''));

/** The names a dotted path has. */
export const namesIn = (path: string): string[] => refSegments(path.replace(/\.(?=(?:[^']*'[^']*')*[^']*$)/g, '::'));

/** One of these as a text spells it: `'a.b'` is one name, and `a.b` two. */
export const spelled = (step: string): string => (/[.:]/.test(step) ? keySegment(step) : exprRef(step));
/** The name of the element `id` with all it stands in, as a text spells it. */
export const spelledName = (model: Model, id: ElementId): string => [model.require(id), ...model.ancestors(id)].reverse().map((el) => spelled(effectiveNameOf(model, el) ?? '')).join('::');

/** The names a path is made of: one that holds a dot is quoted in it. */
export const stepsOf = (path: string): string[] => (path.match(/'(?:\\.|[^'\\])*'|[^.]+/g) ?? []).map((s) => (s.startsWith("'") ? unescaped(s.slice(1, -1)) : s));

/** The path they make, as a thing's values are kept by ({@link stepsOf}). */
export const pathOf = (steps: readonly string[]): string => steps.map(keySegment).join('.');

type Ref = Extract<ExprNode, { kind: 'ref' }>;
const namesOf = (n: Ref): string[] => [...(n.qualifier === undefined ? [] : namesIn(n.qualifier)), ...n.path];
/** The names in it; `called` is told of each call. */
function refsIn(n: ExprNode, called?: (name: string) => void): Ref[] {
  const each = (...of: ExprNode[]): Ref[] => of.flatMap((x) => refsIn(x, called));
  if (n.kind === 'ref') return [n];
  if (n.kind === 'unary') return each(n.operand);
  if (n.kind === 'binary') return each(n.left, n.right);
  if (n.kind === 'if') return each(n.cond, n.then, n.else);
  if (n.kind === 'call') { called?.(n.name); return each(...n.args); }
  if (n.kind === 'arrow') { called?.(''); return each(n.left); }
  return [];
}
function hasArrow(n: ExprNode): boolean {
  let has = false;
  refsIn(n, (name) => { has ||= name === ''; });
  return has;
}
function parsed(text: string): ExprNode | undefined {
  try {
    return parseExpr(text);
  } catch {
    return undefined;
  }
}

/** What a statement names, each by the element of a package its name begins with: a value a type gives is read by the type's name, whoever has it. */
export class Named {
  private readonly known = new Map<string, ElementRecord | undefined>();
  private readonly texts = new Map<Obligation, { at: ElementRecord[]; isAll: boolean }>();
  private readonly steps = new Map<Obligation, { names: ReadonlySet<string>; isFollowed: boolean }>();
  constructor(private readonly model: Model) {}
  of(st: Statement): ElementRecord[] {
    const out = new Set<ElementRecord>();
    for (const row of st.rows) {
      const scope = elementOf(this.model, row)?.ownerId ?? null;
      for (const v of row.vars) {
        const steps = namesIn(v.path);
        const top = this.top(steps, scope);
        if (top !== undefined) for (const el of this.given(top)) out.add(el);
      }
      // What a call is given, `max(k.b, 1.0)`, is not read, and is named all the same.
      for (const el of this.written(row).at) for (const one of this.given(this.above(el)!)) out.add(one);
    }
    // The subject of a requirement may be bound to a part.
    const subject = st.contract === undefined ? undefined : subjectOf(this.model, st.contract.id);
    const top = typeof subject?.attrs.value === 'string' ? this.top(namesIn(subject.attrs.value), subject.ownerId) : undefined;
    if (top !== undefined) out.add(top);
    return [...out];
  }
  /** The element of a package the name of `v` begins with, and where that is a reference the thing it is given. */
  topOf(row: Obligation, v: Obligation['vars'][number]): ElementRecord | undefined {
    const top = this.top(namesIn(v.path), elementOf(this.model, row)?.ownerId ?? null);
    return top && this.given(top).at(-1);
  }
  /** The types a name of it begins with, `Bus::v`, those it is said in left out: there it is the own value of each. */
  types({ rows }: Statement): ElementRecord[] {
    return rows.flatMap((row) => {
      const el = elementOf(this.model, row);
      const { at } = this.written(row);
      const types = [...at, ...row.vars.flatMap((v) => endByType(this.model, v) ?? this.start(namesIn(v.path), el?.ownerId ?? null) ?? [])].filter(isType);
      return el === undefined ? types : types.filter((type) => !this.model.ancestors(el.id).some((a) => conforms(this.model, a.id, type.id)));
    });
  }
  /** The elements the names of a relation begin with, as it is written, whether it is read or not; and are these all? */
  written(row: Obligation): { at: ElementRecord[]; isAll: boolean } {
    const hit = this.texts.get(row);
    if (hit !== undefined) return hit;
    const el = elementOf(this.model, row);
    // One that is refused for a name it holds, `E::x` in a package, has its text alone.
    const texts = (row.node === null && el !== undefined ? this.textsElsewhere(el) : undefined) ?? [{ node: row.node ?? parsed(row.expression), scope: el?.ownerId ?? null }];
    const starts = texts.flatMap(({ node, scope }) => (node === undefined ? [] : refsIn(node).map((n) => this.start(namesOf(n), scope))));
    const at = starts.filter((x) => x !== undefined);
    const out = { at, isAll: at.length === starts.length && texts.every(({ node }) => node !== undefined && !hasArrow(node)) };
    this.texts.set(row, out);
    return out;
  }
  /**
   * `assert constraint k : K { in u = sum(w.m); }` has its body from `K` ({@link ./constraint-bodies}): it names what its parameters are
   * given, and what the body of `K` names beside them.
   */
  private textsElsewhere(el: ElementRecord): { node: ExprNode | undefined; scope: ElementId }[] | undefined {
    if (el.eClass !== 'ConstraintUsage' || (typeof el.attrs.expression === 'string' && el.attrs.bodyElsewhere !== true)) return undefined;
    const from = [el, ...generalizationsOf(this.model, el.id).filter((g) => g.attrs.isLibrary !== true)];
    // One that names another constraint, `assert b2.ok;`, is about what that one is of.
    if (from.length === 1 || from.some((g) => g !== el && g.eClass !== 'ConstraintDefinition') || this.model.children(el.id).some((c) => c.eClass === 'ReferenceSubsetting')) return undefined;
    const texts = from.flatMap((g) => [...(g === el ? [] : [{ says: g, scope: g.id }]), ...this.model.children(g.id).filter((c) => c.attrs.implicit !== true && isUsage(c.eClass)).map((c) => ({ says: c, scope: g.id }))]);
    return texts.flatMap(({ says, scope }) => {
      const nested = !from.includes(says) && this.model.children(says.id).some((c) => isUsage(c.eClass));
      const given = [says.attrs.value, says.attrs.expression].filter((x) => x !== undefined && x !== null);
      return nested ? [{ node: undefined, scope }] : given.map((x) => ({ node: parsed(String(x)), scope }));
    });
  }
  /**
   * Does the text of `row` go by the feature `id`, `q` of `t.q.v`? A name that is not followed down to one value, and what is called
   * beside the library, may: `t` as a whole is all that t has.
   */
  goesBy(row: Obligation, id: ElementId): boolean {
    return !this.stepsOf(row).isFollowed || this.mentions(row, id);
  }
  /** Does `row` list each value its text names, though it is not read? */
  listsAll(row: Obligation): boolean {
    const node = row.node ?? parsed(row.expression);
    return node !== undefined && row.readsAnything !== true && !hasArrow(node) && this.stepsOf(row).isFollowed && refsIn(node).every((n) => row.vars.some((v) => v.path === refText(n)));
  }
  /** Is the name of the feature `id` in the text of `row`? */
  mentions(row: Obligation, id: ElementId): boolean {
    const { names } = this.stepsOf(row);
    return redefinedLine(this.model, id).some((g) => this.model.has(g) && names.has(effectiveNameOf(this.model, this.model.require(g)) ?? ''));
  }
  /** The names a relation reads, as they are written, whether it is read or not. */
  names(row: Obligation): string[] {
    const node = row.node ?? parsed(row.expression);
    return node === undefined ? [] : refsIn(node).map((n) => namesOf(n).map(spelled).join('.'));
  }
  private stepsOf(row: Obligation): { names: ReadonlySet<string>; isFollowed: boolean } {
    const hit = this.steps.get(row);
    if (hit !== undefined) return hit;
    const scope = elementOf(this.model, row)?.ownerId ?? null;
    const names = new Set<string>();
    // One that is refused may have its text alone.
    const node = row.node ?? parsed(row.expression);
    let isFollowed = node !== undefined;
    if (node !== undefined) {
      for (const n of refsIn(node, (call) => { if (resolveFullName(this.model, call, scope)?.attrs.isLibrary !== true) isFollowed = false; })) {
        const steps = namesOf(n);
        for (const step of steps) names.add(step);
        const at = this.follow(steps, scope);
        if (at === undefined || !statesValue(this.model, at) || hasStructuredType(this.model, at)) isFollowed = false;
      }
    }
    const out = { names, isFollowed };
    this.steps.set(row, out);
    return out;
  }
  /** What the whole of a name is of: the b of `k.b`. */
  follow(steps: readonly string[], scope: ElementId | null): ElementRecord | undefined {
    const from = this.begin(steps, scope);
    let at = from?.el;
    for (const step of from?.rest ?? []) at = at && effectiveFeatures(this.model, at.id).find((f) => effectiveNameOf(this.model, f) === step);
    return at;
  }
  private top(steps: readonly string[], scope: ElementId | null): ElementRecord | undefined {
    const el = this.start(steps, scope);
    return el && this.above(el);
  }
  /** `el`, and the thing it is given where it is a reference: r and w of `ref part r = w`. */
  private given(el: ElementRecord): ElementRecord[] {
    const out = [el];
    for (let at: ElementRecord | undefined = el; at !== undefined && STEP_KINDS.has(at.eClass) && typeof at.attrs.value === 'string' && isPlainName(at.attrs.value); ) {
      at = this.top(namesIn(at.attrs.value), at.ownerId);
      if (at === undefined || out.includes(at)) break;
      out.push(at);
    }
    return out;
  }
  start(steps: readonly string[], scope: ElementId | null): ElementRecord | undefined {
    return this.begin(steps, scope)?.el;
  }
  /** What a name begins with, by any name it has there, and the steps of the name from it on. */
  begin(steps: readonly string[], scope: ElementId | null): { el: ElementRecord; rest: readonly string[] } | undefined {
    for (let i = 1; i <= steps.length; i++) {
      const name = steps.slice(0, i).map(spelled).join('::');
      const key = `${scope} ${name}`;
      if (!this.known.has(key)) this.known.set(key, resolveFullName(this.model, name, scope));
      const el = this.known.get(key);
      if (el === undefined) return undefined;
      if (!isPackage(el)) return { el, rest: steps.slice(i) };
    }
    return undefined;
  }
  above(el: ElementRecord): ElementRecord | undefined {
    const up = [el, ...this.model.ancestors(el.id)];
    return up.find((a, i) => up[i + 1] === undefined || isPackage(up[i + 1]!));
  }
}

/** A name by which something is said of these things that is not read of them, and why it is not. */
export interface SecondName { symbol: string; feature: ElementRecord; name: string; why: string }

/** What {@link secondNames} looks through: the things, with what they have, and what is said. */
export interface Said {
  roots: ReadonlySet<ElementId>;
  /** What they are and have, with all these are kinds of. */
  kinds: ReadonlySet<ElementId>;
  definitions: ReturnType<typeof sharedDefinitions>;
  /** The value asked for, by its symbol, and by its name in the thing. */
  measure: string;
  at: string;
  /** What holds of these, and all that is said in the model, read or not. */
  held: readonly Obligation[];
  all: readonly Obligation[];
  /** The types a requirement asks every one of. */
  subjects: ReadonlySet<ElementId>;
}

/**
 * The second names of what these things have, where something is said by them.
 *
 *  - `ref part r : Pump = (left)`, or `= if a > 5.0 ? left else right`: r may be left, and `r.flow <= 4.0` a limit on left. A plain name
 *    is followed, by {@link ./defining-equation}.
 *  - `ref part r : Low = p`: p is a Low then, whatever type it is written with, and all that is said of every Low is said of it. So
 *    is what stands in the body of r.
 *  - The subject of an analysis, a verification or a concern: whether what is asserted there of its x is so of every one x may be is
 *    not told. What a requirement asserts of its subject is read ({@link ./asked-thing}).
 *  - `ref part r = p` in a type, and `:>> r = q` in one of it: p and q are one then, unless the first is a default.
 *  - `attribute g :> f`, where f has one value, or `part b :> a`, where there is one a: what is said of either is said of both.
 */
export function secondNames(model: Model, named: Named, said: Said): SecondName[] {
  return [...referencesTo(model, named, said), ...givenTwo(model, named, said), ...kindsBy(model, named, said), ...subsets(model, named, said), ...subjectsBy(model, named, said)];
}

/** The type that has what an end of a binding names, where the binding is written neither in it nor above: such an end has no path. */
export function endByType(model: Model, v: Obligation['vars'][number]): ElementRecord | undefined {
  const owner = /^__[lr]$/.test(v.path) ? model.get(model.get(v.featureId)?.ownerId ?? '') : undefined;
  return owner !== undefined && isType(owner) ? owner : undefined;
}

/** The subjects, of what is no requirement, that may be one of these and of which something is asserted. */
function subjectsBy(model: Model, named: Named, { kinds, all }: Said): SecondName[] {
  const said = new Map<ElementId, SecondName>();
  for (const row of all) {
    if (row.source !== 'assert' || row.instance !== undefined) continue;
    for (const by of model.ancestors(elementOf(model, row)?.id ?? '')) {
      const subject = /^Requirement/.test(by.eClass) ? undefined : subjectOf(model, by.id);
      if (subject === undefined || subject.attrs.value !== undefined || said.has(subject.id) || !model.typesOf(subject.id).some((t) => kinds.has(t.id)) || !named.mentions(row, subject.id)) continue;
      const name = effectiveQualifiedName(model, subject.id);
      said.set(subject.id, { symbol: name, feature: subject, name, why: `\`${effectiveNameOf(model, by) ?? ''}\` asserts something of its subject, and whether that is so of every one it may be is not read` });
    }
  }
  return [...said.values()];
}

/** Is the thing a reference is given a plain name, or one this tool looks for no further? */
export const isPlainName = (value: string): boolean => !/[(),]/.test(value.replace(/'(?:\\.|[^'\\])*'/g, '')) && parsed(value)?.kind === 'ref';

const isSaidIn = (model: Model, row: Obligation, id: ElementId): boolean => {
  const el = elementOf(model, row);
  return el !== undefined && (el.ownerId === id || model.ancestors(el.id).some((a) => a.id === id));
};

/** Is it the value of a reference, which says which thing it is and nothing of it, or one that the reading leaves unread where the text gives none ({@link heldBack})? */
const isNothingSaid = (model: Model, row: Obligation): boolean => {
  const f = model.get(featureOfValue(row) ?? '');
  return f !== undefined && (isThing(f) || (heldBack(f) !== undefined && f.attrs.writtenValue === undefined));
};

/** May its value be a thing? `ref r : Pump = p;` is one as `ref part r : Pump = p;` is. */
const isThing = (f: ElementRecord): boolean => STEP_KINDS.has(f.eClass) || f.attrs.isRef === true;

/** Is it in one of these things, or in what they are kinds of? */
const isOfThese = (named: Named, { roots, kinds }: Said) => (el: ElementRecord): boolean => { const top = named.above(el)?.id ?? ''; return roots.has(top) || kinds.has(top); };

/** The references of others that may be given one of these. */
function referencesTo(model: Model, named: Named, said: Said): SecondName[] {
  const { roots, kinds, all } = said;
  const isTheirs = isOfThese(named, said);
  return model.all().flatMap((f) => {
    const { value } = f.attrs;
    if (f.attrs.isLibrary === true || !isThing(f) || typeof value !== 'string' || isPlainName(value)) return [];
    if ([f, ...model.ancestors(f.id)].some((a) => roots.has(a.id))) return [];
    let calls = false;
    const node = parsed(value);
    const of = node === undefined ? [] : refsIn(node, () => { calls = true; }).map((n) => named.start(namesOf(n), f.ownerId));
    const isKind = model.typesOf(f.id).some((t) => kinds.has(t.id));
    const mayBe = of.some((el) => el !== undefined && isTheirs(el)) || (isKind && (node === undefined || calls || of.includes(undefined)));
    // What a type of the thing asserts is said of the thing itself.
    const isOfItsType = (row: Obligation): boolean => row.source === 'assert' && kinds.has(elementOf(model, row)?.ownerId ?? '');
    if (!mayBe || !all.some((row) => !isNothingSaid(model, row) && !isOfItsType(row) && (named.mentions(row, f.id) || isSaidIn(model, row, f.id)))) return [];
    const name = effectiveQualifiedName(model, f.id);
    return [{ symbol: name, feature: f, name, why: `this tool does not read which thing \`${value}\` is, and what is said of it by \`${effectiveNameOf(model, f) ?? name}\` may be said here` }];
  });
}

/** The references that are given one of these and, by one they redefine, another. */
function givenTwo(model: Model, named: Named, said: Said): SecondName[] {
  const isTheirs = isOfThese(named, said);
  const thingOf = (f: ElementRecord): ElementRecord | undefined => (typeof f.attrs.value === 'string' && isPlainName(f.attrs.value) ? named.follow(namesIn(f.attrs.value), f.ownerId) : undefined);
  return model.all().flatMap((f) => {
    if (f.attrs.isLibrary === true || !isThing(f) || typeof f.attrs.value !== 'string') return [];
    const thing = thingOf(f);
    // The o of slow is the o of any Boat, as slow has it: by the same name it is no other.
    const own = new Set(thing === undefined ? [] : redefinedLine(model, thing.id));
    const other = redefinedLine(model, f.id).slice(1).map((id) => model.require(id)).filter((g) => g.attrs.defaultValue !== true).map(thingOf).find((x) => x !== undefined && !own.has(x.id));
    if (thing === undefined || other === undefined || ![thing, other].some(isTheirs)) return [];
    const name = effectiveQualifiedName(model, f.id);
    return [{ symbol: name, feature: f, name, why: `\`${effectiveNameOf(model, f) ?? ''}\` is given both \`${effectiveNameOf(model, thing) ?? ''}\` and \`${effectiveNameOf(model, other) ?? ''}\`, which are one then, and what is said of each is not read of the other` }];
  });
}

/** The references, anywhere, that are given one of these and say more of it: in their body, or by a type it is not written with. */
function kindsBy(model: Model, named: Named, said: Said): SecondName[] {
  const { all, subjects, roots, kinds, definitions } = said;
  const isTheirs = isOfThese(named, said);
  // A type that nothing is of says nothing, unless it is asked about.
  const isOfNone = (f: ElementRecord): boolean => model.ancestors(f.id).some((d) => isType(d) && !roots.has(d.id) && !kinds.has(d.id) && !definitions.specialisersOf(d.id).some((u) => isUsage(u.eClass)));
  return model.all().flatMap((f) => {
    const { value } = f.attrs;
    if (f.attrs.isLibrary === true || !isThing(f) || typeof value !== 'string' || !isPlainName(value)) return [];
    const thing = named.follow(namesIn(value), f.ownerId);
    if (thing === undefined || !isTheirs(thing) || isOfNone(f)) return [];
    const has = new Set(generalizationsOf(model, thing.id).map((g) => g.id));
    const more = [f, ...generalizationsOf(model, f.id)].filter((t) => t.attrs.isLibrary !== true && !has.has(t.id));
    const says = more.find((t) => subjects.has(t.id) || all.some((row) => !isNothingSaid(model, row) && isSaidIn(model, row, t.id)));
    if (says === undefined) return [];
    const [name, other] = [effectiveNameOf(model, f) ?? '', effectiveNameOf(model, says) ?? ''];
    const why = isType(says) ? `is a ${other} then, and what is said of every ${other} is not read of it` : 'has what is said in the body of the reference then, which is not read of it';
    return [{ symbol: effectiveQualifiedName(model, f.id), feature: f, name: effectiveQualifiedName(model, f.id), why: `\`${name}\` is given \`${value}\`, which ${why}` }];
  });
}

const isOne = (model: Model, f: ElementRecord): boolean => {
  const many = redefinedLine(model, f.id).map((id) => model.get(id)?.attrs.multiplicity).find((m) => m !== undefined);
  return many === undefined || /^\[?\s*(?:[01]\s*\.\.\s*)?1\s*\]?$/.test(String(many));
};

function subsets(model: Model, named: Named, { roots, definitions, measure, at: asked, held }: Said): SecondName[] {
  const out: SecondName[] = [];
  for (const id of roots) {
    const values = definitions.denote(id);
    for (const [path, d] of values) {
      const isAttribute = statesValue(model, d.feature);
      if (!isAttribute && !STEP_KINDS.has(d.feature.eClass)) continue;
      for (const above of redefinedLine(model, d.feature.id).flatMap((g) => model.relationshipsFrom(g)).filter((r) => r.eClass === 'Subsetting' || r.eClass === 'ReferenceSubsetting').flatMap((r) => r.target ?? [])) {
        const of = model.get(above);
        const at = of && values.get(pathOf([...stepsOf(path).slice(0, -1), effectiveNameOf(model, of) ?? '']));
        if (of === undefined || at === undefined || of.attrs.isLibrary === true || at.instance !== d.instance || !isOne(model, of)) continue;
        /** Is it asked for, or is something said of it that its type does not say of each? What stands in the general holds of both. */
        const isSpokenOf = (x: Denotation, isGeneral: boolean): boolean => {
          const symbol = definitions.symbolOf(x);
          const name = `${x.instance}::${definitions.nameOf(x.feature) ?? ''}`;
          if (measure === symbol || asked === name || asked.startsWith(`${name}::`)) return true;
          const types = new Set(generalizationsOf(model, x.feature.id).filter(isType).map((t) => t.id));
          return held.some((row) => {
            const holder = elementOf(model, row)?.ownerId ?? '';
            if (isAttribute) return row.vars.some((v) => v.qualifiedName === symbol);
            return !types.has(holder) && !(isGeneral && holder === x.feature.id) && (row.vars.some((v) => v.qualifiedName.startsWith(`${name}::`)) || named.mentions(row, x.feature.id));
          });
        };
        if (!isSpokenOf(d, false) || !isSpokenOf(at, true)) continue;
        const [one, other] = [definitions.nameOf(d.feature) ?? path, definitions.nameOf(at.feature) ?? above];
        out.push({ symbol: definitions.symbolOf(d), feature: d.feature, name: `${d.instance}::${one}`, why: `\`${one}\` is one of \`${other}\`, of which there is one: what is said of either is said of both, and is not read so` });
      }
    }
  }
  return out;
}

/**
 * The defaults among `held` that give way to a binding there: `bind r.dia = q.dia` of two references, where dia has a `default`
 * (KerML 7.4.11). Such a one is no fact of the thing, and which others have it by the same symbol is not told.
 */
export function defaultsBound(model: Model, held: readonly Obligation[]): (SecondName & { row: Obligation })[] {
  const values = new Map(held.flatMap((r) => r.vars.filter((v) => v.featureId === featureOfValue(r)).map((v) => [v.qualifiedName, r] as const)));
  const numberOf = (r: Obligation): number | undefined => (r.node?.kind === 'binary' && r.node.right.kind === 'num' ? r.node.right.value : undefined);
  return held.flatMap((bind) => {
    if (bind.source !== 'bind' || bind.vars.length !== 2) return [];
    const given = bind.vars.flatMap((v) => { const row = values.get(v.qualifiedName); return row === undefined ? [] : [{ v, row }]; });
    const [n, m] = given.map(({ row }) => numberOf(row));
    if (given.length < 2 || (n !== undefined && n === m)) return [];
    return given.filter(({ row }) => elementOf(model, row)?.attrs.defaultValue === true).map(({ v, row }) => ({
      row, symbol: v.qualifiedName, feature: model.require(v.featureId), name: v.qualifiedName, why: `\`${v.path}\` has a default, and a binding gives it another value: which one it has is not read`,
    }));
  });
}

/** What says nothing by itself of the values it is among: a feature, a definition, what it does, what it is a kind of, a note. */
const SAYS_NOTHING = /^((Attribute|Part|Item|Port|Reference|Occurrence|Enumeration|Metadata|\w*(Action|State|Case|View|Viewpoint|Rendering|Transition|Calculation))Usage|\w*(Definition|Typing|Specialization|Subclassification|Subsetting|Redefinition|Conjugation|Documentation|Comment|Representation|Membership|Import))$/;

/**
 * The variants `part` may be, where it is a variation and is made none of them; and does one say more than the variation: itself, by its
 * type or by what is in it, or does a requirement ask it of its type (`subjects`)? What value one gives is left unread before that
 * ({@link ./path-values}).
 */
export function variantsOfOne(model: Model, definitions: ReturnType<typeof sharedDefinitions>, part: ElementRecord, subjects: ReadonlySet<ElementId>): { variants: ElementRecord[]; saysMore: boolean } {
  const line = (id: ElementId): ElementRecord[] => [model.require(id), ...generalizationsOf(model, id)].filter((g) => g.attrs.isLibrary !== true);
  const kinds = line(part.id);
  const isChosen = (g: ElementRecord): boolean => kinds.some((k) => variantGeneral(model, k.id).includes(g));
  const variants = kinds.filter((g) => g.attrs.isVariation === true && g.eClass !== 'EnumerationDefinition' && !isChosen(g)).flatMap((g) => model.children(g.id).filter((v) => v.attrs.isVariant === true));
  const names = new Set(variants.map((v) => keySegment(effectiveNameOf(model, v) ?? '')));
  const has = (el: ElementRecord): Map<ElementId, ElementRecord> =>
    new Map([el, ...namedByVariant(model, el)].flatMap((x) => [x.id, ...[...definitions.denote(x.id)].flatMap(([path, d]) => (names.has(/^(?:'(?:\\.|[^'\\])*'|[^.]+)/.exec(path)?.[0] ?? '') ? [] : [d.feature.id]))]).flatMap(line).map((g) => [g.id, g] as const));
  const all = variants.length === 0 ? undefined : has(part);
  const says = (g: ElementRecord): boolean => subjects.has(g.id) || model.children(g.id).some((c) => isAsserted(c) || !SAYS_NOTHING.test(c.eClass));
  return { variants, saysMore: variants.some((v) => [...has(v).values()].some((g) => !all!.has(g.id) && says(g))) };
}
