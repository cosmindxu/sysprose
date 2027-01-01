/**
 * ALL THAT A REQUIREMENT SAYS: its own clauses, those it inherits from its definition and from what it specialises, and those of the
 * requirements in it, each of which is a required constraint of it (SysML 7.21.2). One list for every part of the tool that asks what
 * a requirement binds: `verify` and `check` at the part that satisfies it ({@link ./defining-equation}, {@link ./obligations}), and
 * `refine`, `fault-tree` and `compose` as a promise ({@link ./whole-contract}). A list for one of them alone left out what another had.
 *
 * ONE RULE says by which names a clause is read: by those of the requirement asked about. What that one says or inherits is written
 * so. A clause of a requirement in it is put into them:
 *  - its subject is the subject around it, which it is by the standard;
 *  - what it declares itself is `b.x`, or, where that is worked out, how it is worked out, put into the same names;
 *  - every other name has to name around it what it names where it is written.
 * A requirement in it that assumes something says no more than `assumed implies required`.
 *
 * What cannot be put so is a clause that is REFUSED, with the reason, and never one left out.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isUsage, unquoteName } from '@core/index';
import { REQUIREMENT_KINDS } from '@core/metamodel';
import { resolveFullName } from './bind';
import { isBindingEdge } from './connectors';
import { exprRef } from './expr';
import { after, headOf, isLiteral, isSign, namesOf, operand, partsOf, resultText, textOf, tokensOf, WORDS } from './expression-tokens';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { isNonNormativeStatement } from './statement-kind';
import { statesValue } from './states-value';
import { nameIn } from './written-lists';

export type ClauseRole = 'assume' | 'require';

/** One clause of a requirement, as that one says it. */
export interface Said {
  /** The clause, where it is written. */
  clause: ElementRecord;
  role: ClauseRole;
  /** What it says, by the names of {@link within}. */
  text: string;
  /** The requirement whose names it is read by: the one asked about, or one in it that has a subject where the one around names none. */
  within: ElementId;
  /** The way from the one asked about to the requirement in it that says it, outermost first; empty where it says or inherits it itself. */
  through: readonly ElementRecord[];
  /** Why it is not read. */
  refused?: string;
}

const REQUIREMENTS = new Set<string>(REQUIREMENT_KINDS);
export const isRequirementElement = (el: ElementRecord): boolean => REQUIREMENTS.has(el.eClass);

/**
 * Is what the attribute `el` is given the value it has, whatever part is made? So is a number a requirement states and a constant of a
 * package, one inside such an attribute (`attribute lims : Lims { attribute :>> max = 3.0; }`) and a `default` of either: no part has
 * them, so none can have another value. A feature of a part is not. One of an `attribute def` is of whatever has one: it stands where
 * only such attributes do. Where a part has one as well, each has a value of its own ({@link ./stated-limits}).
 */
export function standsOutright(model: Model, el: ElementRecord): boolean {
  if (!statesValue(model, el)) return false;
  const owner = el.ownerId === null ? undefined : model.get(el.ownerId);
  if (owner?.eClass === 'AttributeDefinition') return ofLimitsAlone(model, owner.id, new Set());
  return owner === undefined || owner.eClass.endsWith('Package') || inRequirement(model, owner) || standsOutright(model, owner);
}

/** Is `el` a requirement, or anywhere in one, or in what a `satisfy` says of one in its body? What a requirement speaks of is its own, but for its subject, which is what a design has. */
function inRequirement(model: Model, el: ElementRecord): boolean {
  for (let o: ElementRecord | undefined = el; o !== undefined; o = o.ownerId === null ? undefined : model.get(o.ownerId)) {
    if (isRequirementElement(o) || o.eClass === 'Satisfy') return true;
    if (o.attrs.requirementRole === 'subject') return false;
  }
  return false;
}

const usesOfKinds = new WeakMap<Model, { rev: number; of: Map<ElementId, ElementRecord[]> }>();
/** The features that are of the attribute definition `id`, or of a special of it. */
export function usesOf(model: Model, id: ElementId): readonly ElementRecord[] {
  let hit = usesOfKinds.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    const of = new Map<ElementId, ElementRecord[]>();
    for (const f of model.all()) {
      if (!isUsage(f.eClass) || f.attrs.isLibrary === true) continue;
      for (const g of generalizationsOf(model, f.id)) if (g.eClass === 'AttributeDefinition' && g.attrs.isLibrary !== true) void (of.get(g.id)?.push(f) ?? of.set(g.id, [f]));
    }
    usesOfKinds.set(model, (hit = { rev: model.rev, of }));
  }
  return hit.of.get(id) ?? [];
}

/** Is what is of the attribute definition `id` a limit or a constant, each one, and is there one? One given as a whole is what it is given. */
function ofLimitsAlone(model: Model, id: ElementId, on: ReadonlySet<ElementId>): boolean {
  if (on.has(id)) return true;
  const around = new Set([...on, id]);
  const uses = usesOf(model, id);
  return uses.length > 0 && uses.every((f) => {
    const owner = f.ownerId === null ? undefined : model.get(f.ownerId);
    if (!statesValue(model, f) || f.attrs.value !== undefined) return false;
    return owner?.eClass === 'AttributeDefinition' ? ofLimitsAlone(model, owner.id, around) : standsOutright(model, f);
  });
}

/** Is it an `assume` or a `require`, with a body or without? */
export function clauseRoleOf(el: ElementRecord): ClauseRole | undefined {
  const role = el.eClass === 'ConstraintUsage' ? el.attrs.requirementRole : undefined;
  return role === 'assume' || role === 'require' ? role : undefined;
}

/** Why a clause cannot be put into the names around it. */
class Unsaid extends Error {}

/** Stands for the subject in a requirement that names none; the one around that may. */
const SUBJECT = '$subject';

/** A clause on its way out of the requirements it is in. */
interface Lifted extends Said {
  /** The feature {@link SUBJECT} is in the text for. */
  of?: ElementRecord;
  /** The text by the names of the requirement it was just taken out of. */
  inside?: string;
}

const words = (el: ElementRecord): string => `\`${el.declaredName ?? el.declaredShortName ?? 'a requirement with no name'}\``;
const isSubject = (f: ElementRecord): boolean => f.attrs.requirementRole === 'subject';
const featuresOf = (model: Model, id: ElementId): ElementRecord[] => effectiveFeatures(model, id).filter((f) => f.attrs.isLibrary !== true);
/** Is `g` the feature `f`, or what redefines it? */
const isSame = (model: Model, f: ElementRecord, g: ElementRecord): boolean => g.id === f.id || redefinedClosure(model, g).some((x) => x.id === f.id);
const line = (model: Model, f: ElementRecord): ElementRecord[] => [f, ...redefinedClosure(model, f)].filter((g) => g.attrs.isLibrary !== true);
/** The definitions and usages a feature may be of in `id`: itself and what it specialises. */
const kindsOf = (model: Model, id: ElementId): ElementRecord[] => [model.require(id), ...generalizationsOf(model, id)].filter((g) => g.attrs.isLibrary !== true);

/** `require g { subject t = p.tank; }` in a requirement: `g`, taken in for another subject. */
export interface TakenForAnother {
  clause: ElementRecord;
  /** The requirement it is written in. */
  by: ElementRecord;
  name: string;
  /** What it is asked of there, as written. */
  subject: string;
  /** Whether that is the subject of `by` itself. */
  own: boolean;
}

/** The requirements taken in with a subject that is given a value. Their clauses are judged where they are written, and not for it. */
export function takenForAnother(model: Model): TakenForAnother[] {
  return model.ofKind('ConstraintUsage').flatMap((c) => {
    if (c.attrs.refers !== true || clauseRoleOf(c) === undefined || c.attrs.isLibrary === true || c.attrs.implicit === true || c.ownerId === null || isNonNormativeStatement(model, c.ownerId)) return [];
    const subject = model.children(c.id).find((s) => isSubject(s) && typeof s.attrs.value === 'string');
    if (subject === undefined) return [];
    const given = String(subject.attrs.value);
    const around = featuresOf(model, c.ownerId).find(isSubject);
    const name = around === undefined ? undefined : effectiveNameOf(model, around);
    return [{ clause: c, by: model.require(c.ownerId), name: c.declaredName ?? 'it', subject: given, own: name !== undefined && given.trim() === exprRef(name) }];
  });
}

/** Has the author said of what it is written in that it binds nothing? */
const bindsNothing = (model: Model, el: ElementRecord): boolean => model.ancestors(el.id).some((at) => isNonNormativeStatement(model, at.id));

/** The features `req` has, and beside them what it inherits under a name it uses again: only what is redefined is not inherited. */
function bindingFeatures(model: Model, req: ElementRecord): ElementRecord[] {
  const features = featuresOf(model, req.id);
  const kinds = kindsOf(model, req.id);
  const own = kinds.flatMap((g) => model.children(g.id));
  const has = new Set(features.map((f) => f.id));
  const redefined = new Set(own.flatMap((c) => (isUsage(c.eClass) ? redefinedClosure(model, c).map((g) => g.id) : [])));
  const hidden = own.filter((c) => !has.has(c.id) && !redefined.has(c.id) && c.attrs.isVariant !== true && (clauseRoleOf(c) !== undefined || isRequirementElement(c)));
  return [...features, ...hidden];
}

/** All that `req` says. */
export function clausesSaidBy(model: Model, req: ElementRecord): Said[] {
  return isRequirementElement(req) ? saidBy(model, req, new Set([req.id])).map(settled) : [];
}

/** What is written in `req`: its own clauses, and all that the requirements written in it say. With what its generals write, all of it. */
export function clausesWrittenIn(model: Model, req: ElementRecord): Said[] {
  return saidBy(model, req, new Set([req.id]), [...model.children(req.id)]).map(settled);
}

/** Where no requirement around names the subject, a clause is read in the one that says it, if nothing around adds to it. */
function settled({ of, inside, ...said }: Lifted): Said {
  if (of === undefined || said.refused !== undefined) return said;
  if (inside !== undefined) return { ...said, text: inside, within: said.through[0]!.id };
  return { ...said, refused: `of what ${words(said.through.at(-1)!)} requires something is not told: no requirement around it names its subject` };
}

/** What of its generals `req` does not say, for it or one nearer to it redefines that. */
export function redefinedFor(model: Model, req: ElementRecord): ReadonlySet<ElementId> {
  return new Set(kindsOf(model, req.id).flatMap((g) => model.children(g.id)).filter((c) => isUsage(c.eClass)).flatMap((c) => redefinedClosure(model, c).map((g) => g.id)));
}

function saidBy(model: Model, req: ElementRecord, around: ReadonlySet<ElementId>, features = bindingFeatures(model, req)): Lifted[] {
  const out: Lifted[] = [];
  const within = req.id;
  const through: readonly ElementRecord[] = [];
  for (const f of features) {
    if (isNonNormativeStatement(model, f.id) || (f.ownerId !== within && bindsNothing(model, f))) continue;
    const role = clauseRoleOf(f);
    if (role !== undefined) {
      const text = typeof f.attrs.expression === 'string' ? f.attrs.expression.trim() : '';
      const unread = f.attrs.negated === true ? `\`${String(f.attrs.unparsedText ?? '').replace(/\s+/g, ' ').trim()}\` is not read` : `what ${words(f)} ${role === 'assume' ? 'assumes' : 'requires'} is written elsewhere, and is not read here`;
      out.push({ clause: f, role, text, within, through, ...(text === '' ? { refused: unread } : {}) });
    } else if (f.attrs.requirementRole === 'frame') {
      if (framesClauses(model, req, f)) out.push({ clause: f, role: 'require', text: '', within, through, refused: `the concern ${words(f)} is not read here` });
    } else if (isRequirementElement(f) && isRequirementElement(req)) out.push(...inIt(model, f, req, around));
  }
  return out;
}

/** May a concern `f` frames say anything formal? One with a text alone adds nothing a constraint could hold. */
function framesClauses(model: Model, req: ElementRecord, f: ElementRecord): boolean {
  const named = f.declaredName === undefined ? undefined : resolveFullName(model, exprRef(f.declaredName), req.id, { exclude: f.id });
  if (f.declaredName !== undefined && named === undefined) return true;
  const concerns = named === undefined ? model.children(req.id).filter((c) => c.eClass === 'ConcernUsage') : [named];
  return concerns.some((c) => kindsOf(model, c.id).some((g) => model.children(g.id).some((x) => clauseRoleOf(x) !== undefined || isRequirementElement(x))));
}

/** What the requirement `q` in `req` adds to it: a required constraint of that one. */
function inIt(model: Model, q: ElementRecord, req: ElementRecord, around: ReadonlySet<ElementId>): Lifted[] {
  const not = (why: string): Lifted[] => [{ clause: q, role: 'require', text: '', within: req.id, through: [q], refused: `the requirement ${words(q)} in it ${why}` }];
  if (around.has(q.id)) return not('holds itself');
  if (q.attrs.isRef === true || q.attrs.isVariant === true) return not('is only referred to, and is not read here');
  if (q.attrs.multiplicity !== undefined && String(q.attrs.multiplicity) !== '1') return not(`is there [${String(q.attrs.multiplicity)}] times, and is not read here`);
  const names = new Names(model, q, req);
  const other = names.otherSubject();
  if (other !== undefined) return not(other);
  const said = saidBy(model, q, new Set([...around, q.id])).map(({ of, inside: _, ...s }): Lifted => {
    const through = [q, ...s.through];
    if (s.refused !== undefined) return { ...s, through, within: req.id };
    try {
      const out = names.around(s.text, s.through.length === 0 ? (s.clause.ownerId ?? q.id) : q.id, s.clause, of);
      return { ...s, through, ...out, within: req.id, ...(of === undefined ? { inside: s.text } : {}) };
    } catch (e) {
      if (e instanceof Unsaid) return { ...s, through, within: req.id, refused: `what ${words(q)} in it ${s.role === 'assume' ? 'assumes' : 'requires'} is not read here: ${e.message}` };
      throw e;
    }
  });
  const [assumed, required] = [said.filter((s) => s.role === 'assume'), said.filter((s) => s.role === 'require')];
  if (assumed.length === 0) return required;
  const implied = (texts: readonly string[], text: string): string => `(${texts.map((t) => `(${t})`).join(' and ')}) implies (${text})`;
  return required.map((r) => {
    const refused = r.refused ?? assumed.find((a) => a.refused !== undefined)?.refused;
    if (refused !== undefined) return { ...r, refused };
    const [inside, of] = [[...assumed, r].map((x) => x.inside), [r, ...assumed].map((x) => x.of).find((x) => x !== undefined)];
    const whole = inside.every((x): x is string => x !== undefined) ? implied(inside.slice(0, -1), inside.at(-1)!) : undefined;
    return { ...r, text: implied(assumed.map((a) => a.text), r.text), of, inside: whole };
  });
}

/** The names of the requirement `q`, put into those of `req`, which it is in. */
class Names {
  private readonly features: ElementRecord[];
  private readonly subject: ElementRecord | undefined;
  private readonly open = new Set<ElementId>();
  private edges: ElementRecord[] | undefined;
  /** What {@link SUBJECT} stands for in the text at hand, as it comes and as it goes. */
  private given: ElementRecord | undefined;
  private left: ElementRecord | undefined;

  constructor(
    private readonly model: Model,
    private readonly q: ElementRecord,
    private readonly req: ElementRecord,
  ) {
    this.features = featuresOf(model, q.id);
    this.subject = featuresOf(model, req.id).find(isSubject);
  }

  /** Why the subject of `q` is not the one around it; `undefined` where it is. */
  otherSubject(): string | undefined {
    const { model } = this;
    const mine = this.features.find(isSubject);
    if (mine === undefined) return undefined;
    const why = 'is of another subject, and is not read here';
    const theirs = this.subject === undefined ? undefined : effectiveNameOf(model, this.subject);
    // One it does not declare itself is bound to the one around it; one it declares is what it is given, and of no value nothing (SysML 7.21.2).
    if (mine.ownerId === this.q.id && mine.attrs.implicit !== true && line(model, mine).every((g) => g.attrs.value === undefined || g.attrs.value === null))
      return `declares a subject of its own and does not say what it is: with \`subject ${effectiveNameOf(model, mine) ?? '…'} = ${theirs ?? '…'};\`, or none, it is of the one around it`;
    for (const g of line(model, mine)) {
      if (model.children(g.id).some((c) => isUsage(c.eClass) && c.attrs.implicit !== true)) return 'says more of its subject, and is not read here';
      if (g.attrs.value === undefined || g.attrs.value === null) continue;
      try {
        if (theirs === undefined || this.around(String(g.attrs.value), g.ownerId ?? this.q.id).text !== exprRef(theirs)) return why;
      } catch (e) {
        if (e instanceof Unsaid) return why;
        throw e;
      }
    }
    return undefined;
  }

  /** `text`, by the names of `from`, by those of the requirement around; `clause` is what it is the body of. Throws {@link Unsaid}. */
  around(text: string, from: ElementId, clause?: ElementRecord, of?: ElementRecord): { text: string; of?: ElementRecord } {
    [this.given, this.left] = [of, undefined];
    const put = this.put(text, from, clause);
    return { text: put, ...(this.left !== undefined ? { of: this.left } : {}) };
  }

  private put(text: string, from: ElementId, clause?: ElementRecord): string {
    const tokens = tokensOf(text);
    if (tokens.some((t) => isSign(t, '{'))) throw new Unsaid('it asks something of the items of a list');
    const own = clause === undefined ? [] : this.model.children(clause.id).filter((c) => isUsage(c.eClass)).map((c) => effectiveNameOf(this.model, c));
    return textOf(
      tokens.map((t, i) => {
        if (t.is !== 'name' || WORDS.has(t.text) || isSign(tokens[after(tokens, i)], '(')) return t;
        const first = unquoteName(partsOf(t.text)[0]!);
        if (own.includes(first)) throw new Unsaid(`\`${first}\` is a name of the clause itself`);
        return { is: 'sign', text: this.word(t.text, from) };
      }),
    );
  }

  private word(name: string, from: ElementId): string {
    const { model } = this;
    const [head, rest] = headOf(name);
    if (head === SUBJECT) return this.ofSubject(this.given!, name, rest);
    const written = this.featureOf(from, head);
    if (written === undefined) {
      const there = nameIn(model, name, from, this.req.id, this.req.id);
      if (there === undefined) throw new Unsaid(`\`${name}\` does not name the same in ${words(this.req)}`);
      return there;
    }
    if (isSubject(written)) return this.ofSubject(written, name, rest);
    const f = this.features.find((g) => isSame(model, written, g));
    if (f === undefined) throw new Unsaid(`which \`${name}\` it has is not told`);
    return this.own(f, name, rest);
  }

  /** `rest` of the subject, which is `mine` here: the same of the subject around, by the names it has there. */
  private ofSubject(mine: ElementRecord, name: string, rest: string): string {
    const { model } = this;
    const theirs = this.subject === undefined ? undefined : effectiveNameOf(model, this.subject);
    if (theirs === undefined) {
      this.left = mine;
      return SUBJECT + rest;
    }
    const has = new Set(kindsOf(model, this.subject!.id).map((g) => g.id));
    const other = model.typesOf(mine.id).find((t) => t.attrs.isLibrary !== true && !has.has(t.id));
    if (other !== undefined && !isSame(model, mine, this.subject!)) throw new Unsaid(`the subject around it is no ${words(other)}`);
    let [from, to] = [mine, this.subject!];
    let out = exprRef(theirs);
    for (const step of rest === '' ? [] : partsOf(rest)) {
      const f = effectiveFeatures(model, from.id).find((g) => effectiveNameOf(model, g) === unquoteName(step));
      const g = f === undefined ? undefined : effectiveFeatures(model, to.id).find((x) => isSame(model, f, x));
      const called = g === undefined ? undefined : effectiveNameOf(model, g);
      if (called === undefined || (g!.id !== f!.id && !effectiveFeatures(model, to.id).every((x) => x === g || effectiveNameOf(model, x) !== called))) throw new Unsaid(`where \`${name.replace(SUBJECT, effectiveNameOf(model, mine) ?? 'the subject')}\` leads is not told`);
      out += `.${exprRef(called)}`;
      [from, to] = [f!, g!];
    }
    return out;
  }

  /** The feature of `from`, or of a general of it, that `head` names there. */
  private featureOf(from: ElementId, head: string): ElementRecord | undefined {
    const { model } = this;
    const parts = partsOf(head);
    if (parts.length > 1) {
      const meant = resolveFullName(model, head, from);
      return meant !== undefined && isUsage(meant.eClass) && kindsOf(model, from).some((g) => g.id === meant.ownerId) ? meant : undefined;
    }
    const first = unquoteName(parts[0]!);
    const features = featuresOf(model, from);
    return features.find((f) => effectiveNameOf(model, f) === first) ?? features.find((f) => f.declaredShortName === first) ?? features.find((f) => redefinedClosure(model, f).some((g) => effectiveNameOf(model, g) === first));
  }

  /** What `q` declares itself: `b.x`, or how it is worked out. */
  private own(f: ElementRecord, name: string, rest: string): string {
    const { model, q } = this;
    const not = (why: string): Unsaid => new Unsaid(`\`${name}\` ${why}`);
    const stated = line(model, f).filter((g) => g.attrs.value !== undefined && g.attrs.value !== null);
    const given = stated[0];
    if (given?.attrs.initialValue === true) throw not('can be given another value while it runs');
    if (this.isBound(f)) throw not(`is given its value by a binding in ${words(q)}`);
    if (given !== undefined && !(typeof given.attrs.value !== 'string' || isLiteral(given.attrs.value))) {
      if (stated.slice(1).some((g) => g.attrs.defaultValue !== true)) throw not('is given two values');
      if (this.open.has(f.id)) throw not('is given by itself');
      this.open.add(f.id);
      const text = this.put(resultText(given), given.ownerId ?? q.id);
      this.open.delete(f.id);
      if (rest === '') return operand(text);
      if (tokensOf(text).length !== 1) throw not(`is read of \`${text}\``);
      return text + rest;
    }
    if (given === undefined && this.isAsserted(f)) throw not(`is given its value by an \`assert\` in ${words(q)}`);
    if (rest !== '') this.plainly(f, name, rest);
    const [at, own] = [effectiveNameOf(model, q), effectiveNameOf(model, f)];
    if (at !== undefined && own !== undefined && this.isNamed(at)) return `${exprRef(at)}.${exprRef(own)}${rest}`;
    if (given === undefined || rest !== '' || stated.length > 1) throw not(`is of a requirement with no name in ${words(this.req)}`);
    return operand(resultText(given));
  }

  /** Is `at` the name `q` goes by in the requirement around, and no other's? */
  private isNamed(at: string): boolean {
    return featuresOf(this.model, this.req.id).find((g) => effectiveNameOf(this.model, g) === at)?.id === this.q.id;
  }

  /** What lies on the way of `rest` from `f` has to state its own values, or none: one worked out there is read by names of its own. */
  private plainly(f: ElementRecord, name: string, rest: string): void {
    let at = f;
    for (const step of partsOf(rest)) {
      const next = featuresOf(this.model, at.id).find((g) => effectiveNameOf(this.model, g) === unquoteName(step));
      if (next === undefined) throw new Unsaid(`where \`${name}\` leads is not told`);
      const value = line(this.model, next).find((g) => g.attrs.value !== undefined && g.attrs.value !== null)?.attrs.value;
      if (typeof value === 'string' && !isLiteral(value)) throw new Unsaid(`\`${name}\` is worked out in ${words(this.q)}`);
      if (this.isBound(next) || (value === undefined && this.isAsserted(next))) throw new Unsaid(`\`${name}\` is given its value in ${words(this.q)}`);
      at = next;
    }
  }

  private isBound(f: ElementRecord): boolean {
    const { model } = this;
    this.edges ??= model.all().filter((e) => e.attrs.isLibrary !== true && isBindingEdge(e));
    if (this.edges.length === 0) return false;
    const ids = new Set(line(model, f).map((g) => g.id));
    return this.edges.some((e) => [...(e.source ?? []), ...(e.target ?? [])].some((id) => ids.has(id) || line(model, model.require(id)).some((g) => g.id === f.id)));
  }

  /** Does an `assert` of the requirement name it? */
  private isAsserted(f: ElementRecord): boolean {
    const { model, q } = this;
    const names = new Set(line(model, f).map((g) => effectiveNameOf(model, g)));
    return kindsOf(model, q.id)
      .flatMap((g) => model.children(g.id))
      .some((c) => c.attrs.requirementRole === 'assert' && typeof c.attrs.expression === 'string' && [...namesOf(c.attrs.expression)].some((n) => partsOf(n).some((p) => names.has(unquoteName(p)))));
  }
}
