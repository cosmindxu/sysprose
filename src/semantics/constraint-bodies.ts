/**
 * A constraint usage that has its body from elsewhere, read as that body with the values it gives in it.
 *
 * `constraint def Limit { in m : MassValue; in most : MassValue; m <= most }` makes `constraint ok : Limit { in m = mass; in most =
 * 100 [kg]; }` say what `constraint ok { mass <= 100 [kg] }` says. The text is put in here, once, for the reading of the model every
 * part of the tool is handed ({@link ./path-values}): no reader knows of bodies written elsewhere, so no two can read one
 * differently. The model keeps its text.
 *
 * One rule for every such constraint, whether it is typed by a definition, specialises a constraint, or names one after `assert`,
 * `require` or `assume`:
 *  - LEVELS. The usage and all it specialises, the nearest first. The nearest that has a body gives it.
 *  - SLOTS. Each named feature of the levels. Its value is what the nearest level states, by a value or by one binding. Only a
 *    `default` gives way to a nearer value, and nothing gives way to a second one.
 *  - A special that gives a slot another value leaves the usage unread: what is written here would be read for the special too.
 *  - NAMES. A name is a slot of its level, or it is written as it has to be written in the owner of the usage to name the same
 *    feature. A slot with no value stays a name, `ok.most`.
 *  - KINDS. Each value is of the type its slot declares, and no plain number stands beside a quantity ({@link ./calculation-kinds}).
 * What is not put in is marked `bodyUnread` and keeps a text no reader parses, with the reason in {@link unreadCalls}.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isUsage, unquoteName } from '@core/index';
import { resolveFullName } from './bind';
import { noted, putInTexts, unreadCall, withCalls, writtenText, type PutInText } from './calculation-calls';
import { declaredKind, holdsOne, kindOf, NotRead, stepsNamed, typeOf, unfit, withArticle } from './calculation-kinds';
import { conforms } from './conformance';
import { isBindingEdge } from './connectors';
import { CLAUSES, constraintsAbove, isConstraint, namesOne } from './constraint-generals';
import { exprRef } from './expr';
import { after, callsSomething, headOf, isSign, namesOf, operand, partsOf, resultText, shown, textOf, tokensOf, Unread, WORDS, type Token } from './expression-tokens';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { parseRelationBody } from './unit-literals';
import { nameIn, refOf, testOf, unvalued, withLists, blockEnd } from './written-lists';

const bodyOf = (e: ElementRecord): string | undefined => (e.attrs.isLibrary !== true && typeof e.attrs.expression === 'string' && e.attrs.expression.trim() !== '' ? e.attrs.expression : undefined);
const nameOf = (e: ElementRecord): string | undefined => e.declaredName ?? e.declaredShortName;

/** One end of a binding, as seen from the other. */
interface Bound {
  edge: ElementRecord;
  other: ElementId;
}

/** `model` with the body of every constraint that has it from elsewhere put in, or `model` itself where there is none. */
export function bodiesPutIn(model: Model): Model {
  const all = model.ofKind('ConstraintUsage').filter((c) => c.attrs.isLibrary !== true && c.ownerId !== null);
  if (all.length === 0) return model;
  const bodies = new Bodies(model);
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const put: PutInText[] = [];
  const unread = new Map<ElementId, string[]>();
  for (const el of all) {
    const own = bodyOf(el);
    try {
      const text = bodies.read(el);
      if (text === undefined) continue;
      changes.set(el.id, { expression: text, bodyPutIn: true });
      put.push({ id: el.id, value: false, written: bodies.written(el), formula: text });
    } catch (e) {
      if (!(e instanceof Unread)) throw e;
      const text = own === undefined ? bodies.written(el) : `{ ${own} }`;
      changes.set(el.id, { expression: text, bodyUnread: true });
      if (own !== undefined) put.push({ id: el.id, value: false, written: own, formula: text });
      unread.set(el.id, [e.message]);
    }
  }
  return changes.size === 0 ? model : noted(model, changes, unread, put);
}

interface Slot {
  name: string;
  /** The features that are this one, the nearest first, each with its level. */
  members: { f: ElementRecord; level: number }[];
}

interface Usage {
  el: ElementRecord;
  levels: ElementRecord[];
  slots: Slot[];
}

/** Why a usage is not read, as the end of its sentence. */
class No extends Error {}

class Bodies {
  private bindings: Map<ElementId, Bound[]> | undefined;
  private specials: Map<ElementId, ElementRecord[]> | undefined;
  private paths: { leaf: ElementRecord; target: ElementId; near: boolean; step: string | undefined }[] | undefined;

  constructor(private readonly model: Model) {}

  /** The text `el` is read by; `undefined` where it is read as it is written, or files no row. Throws {@link Unread}. */
  read(el: ElementRecord): string | undefined {
    const levels = [el, ...constraintsAbove(this.model, el).filter((g) => /^Constraint(?:Usage|Definition)$/.test(g.eClass))];
    const at = levels.findIndex((l) => bodyOf(l) !== undefined);
    if (at < 0) return undefined;
    // `constraint c2 :> c1;` says nothing c1 does not.
    const stated = this.model.children(el.id).some((c) => isUsage(c.eClass));
    if (at > 0 && !stated && el.attrs.requirementRole === undefined && levels[at]!.eClass === 'ConstraintUsage') return undefined;
    const u: Usage = { el, levels, slots: this.slotsOf(levels) };
    try {
      this.once(el);
      if (levels.slice(at + 1).some((l) => bodyOf(l) !== undefined && l.eClass === 'ConstraintDefinition') || (at > 0 && levels[at]!.eClass === 'ConstraintDefinition' && levels.slice(at + 1).some((l) => bodyOf(l) !== undefined))) throw new No('it has two bodies, and both hold');
      for (const s of u.slots) this.replaced(u, s);
      if (at === 0) return undefined;
      return this.putIn(u, at);
    } catch (e) {
      if (e instanceof Unread) throw this.refusal(u, at, e.message);
      if (e instanceof No || e instanceof NotRead) throw this.refusal(u, at, e.message);
      throw e;
    }
  }

  /** `Limit { in m = mass; in most = 100.0; }`: what the author wrote of it. */
  written(el: ElementRecord): string {
    const { model } = this;
    const parts = model.children(el.id).filter((c) => isUsage(c.eClass) && c.attrs.implicit !== true && effectiveNameOf(model, c) !== undefined);
    const above = constraintsAbove(model, el);
    const typed = above.find((g) => g.eClass === 'ConstraintDefinition') ?? above[0];
    const name = namesOne(el) ? el.declaredName : typed && nameOf(typed);
    const said = parts.map((c) => {
      const direction = typeof c.attrs.direction === 'string' ? `${c.attrs.direction} ` : c.eClass === 'AttributeUsage' ? 'attribute ' : '';
      const value = c.attrs.value === undefined ? '' : c.attrs.defaultValue === true ? ` default = ${writtenText(c, 'value')}` : ` = ${writtenText(c, 'value')}`;
      return `${direction}${effectiveNameOf(model, c)}${value};`;
    });
    return `${name ?? 'constraint'} {${said.length === 0 ? '' : ` ${said.join(' ')} `}}`;
  }

  private refusal(u: Usage, at: number, why: string): Unread {
    const { el, levels } = u;
    const name = nameOf(el);
    const label = name !== undefined ? `\`${name}\`` : el.attrs.requirementRole === 'assert' ? 'This assert' : 'This constraint';
    const missing = this.withoutValue(u, at);
    const also = missing.length === 0 || missing.every((n) => why.includes(`\`${n}\` has no value`)) ? '' : `; and ${listed(missing)} no value`;
    if (at === 0) return new Refused(`${label} is not read: ${why}${also}`);
    const body = levels[at]!;
    const kind = body.eClass === 'ConstraintDefinition' ? 'is typed by the constraint definition' : namesOne(el) ? 'names the constraint' : 'has its body from the constraint';
    return new Refused(`${label} ${kind} \`${nameOf(body) ?? 'with no name'}\`, whose body this tool does not read with the parameters' values: ${why}${also}`);
  }

  /** A multiplicity that leaves none of it, or maybe none: it then says nothing, or maybe nothing. */
  private once(el: ElementRecord): void {
    const stated = [el, ...redefinedClosure(this.model, el)].map((g) => g.attrs.multiplicity).find((m) => m !== undefined);
    if (stated === undefined) return;
    const text = String(stated).replace(/^\s*\[?\s*|\s*\]?\s*$/g, '');
    if (/^(?:0\s*\.\.\s*)?0$/.test(text)) throw new No(`its multiplicity [${text}] leaves none of it`);
    if (/^(?:0\s*\.\.|\*$)/.test(text) && CLAUSES.has(el.attrs.requirementRole)) throw new No(`its multiplicity [${text}] allows that there is none of it`);
  }

  private slotsOf(levels: readonly ElementRecord[]): Slot[] {
    const { model } = this;
    const slots: Slot[] = [];
    for (let level = levels.length - 1; level >= 0; level--) {
      for (const f of model.children(levels[level]!.id)) {
        if (!isUsage(f.eClass) || f.attrs.requirementRole !== undefined || isBindingEdge(f) || f.attrs.featureRole === 'return') continue;
        const name = effectiveNameOf(model, f);
        if (name === undefined) continue;
        const over = new Set(redefinedClosure(model, f).map((g) => g.id));
        const slot = slots.find((s) => s.members.some((m) => over.has(m.f.id))) ?? slots.find((s) => s.members.some((m) => m.level > level && effectiveNameOf(model, m.f) === name));
        if (slot === undefined) slots.push({ name, members: [{ f, level }] });
        else {
          slot.members.unshift({ f, level });
          slot.name = name;
        }
      }
    }
    return slots;
  }

  /** The nearest general with parameters pairs them with the usage's by place, and this tool reads them by name: the two have to agree. */
  private inPlace(u: Usage): void {
    const { model } = this;
    const lists = u.levels.map((l) => ({ l, ps: model.children(l.id).filter((f) => isUsage(f.eClass) && f.attrs.direction !== undefined && f.attrs.implicit !== true && effectiveNameOf(model, f) !== undefined) })).filter(({ ps }) => ps.length > 0);
    const slotOf = (f: ElementRecord): Slot | undefined => u.slots.find((s) => s.members.some((m) => m.f.id === f.id));
    for (const [i, { l, ps }] of lists.entries()) {
      const next = lists.slice(i + 1).find((o) => constraintsAbove(model, l).some((g) => g.id === o.l.id));
      if (next === undefined) continue;
      for (const [k, p] of ps.entries()) {
        const q = next.ps[k];
        const name = effectiveNameOf(model, p)!;
        if (q === undefined) {
          if (slotOf(p)?.members.some((m) => m.f.id !== p.id) !== true && isUsage(l.eClass)) throw new No(`\`${name}\` is no parameter of \`${nameOf(next.l) ?? '?'}\``);
          continue;
        }
        if (slotOf(p) === slotOf(q)) continue;
        const n = ordinal(k + 1);
        throw new Refused(
          `\`${nameOf(u.el) ?? 'this constraint'}\`'s parameter \`${name}\` is its ${n}, and KerML binds it to ${nameOf(next.l) ?? 'the definition'}'s ${n} parameter \`${effectiveNameOf(model, q)}\` (a parameter redefines the one at its position): the name and the position disagree, so \`${nameOf(u.el) ?? 'this constraint'}\` is not read`,
        );
      }
    }
  }

  /** Does a special of the usage give the slot a value of its own, or a second one here? */
  private replaced(u: Usage, s: Slot): void {
    const { model } = this;
    // With no value here the relation is undecided for that, or reads the value where the special is.
    if (!s.members.some((m) => m.f.attrs.value !== undefined || this.boundTo(m.f.id).length > 0)) return;
    const ids = new Set(s.members.map((m) => m.f.id));
    const path = this.givenByPath(u, ids);
    if (path !== undefined) throw new No(`\`${s.name}\` is given another value in \`${path}\``);
    for (const special of this.specialsOf(u.el.id)) {
      for (const f of model.children(special.id)) {
        if (!isUsage(f.eClass) || (f.attrs.value === undefined && this.boundTo(f.id).length === 0)) continue;
        if (effectiveNameOf(model, f) !== s.name && !redefinedClosure(model, f).some((g) => ids.has(g.id))) continue;
        const holder = special.ownerId === null ? special : model.require(special.ownerId);
        throw new No(`\`${s.name}\` is given another value in \`${effectiveNameOf(model, holder) ?? model.qualifiedName(holder.id)}\``);
      }
    }
  }

  /** Where a path the reading found no nested place for gives the slot a value (`:>> ok.most = 200.0`). */
  private givenByPath(u: Usage, ids: ReadonlySet<ElementId>): string | undefined {
    const { model } = this;
    this.paths ??= model.ofKind('Redefinition').flatMap((r) => {
      const [leaf, target] = [model.get(r.source?.[0] ?? ''), r.target?.[0]];
      return r.attrs.isLibrary === true || typeof r.attrs.chain !== 'string' || target === undefined || leaf?.attrs.value === undefined || leaf.ownerId === null ? [] : [{ leaf, target, near: r.attrs.chain.split('.').length === 2, step: unquoteName(partsOf(r.attrs.chain.replace(/\s*\.\s*[^.]*$/, '').replace(/^.*\.\s*/, '')).at(-1)!) }];
    });
    const hit = this.paths.find((p) => ids.has(p.target) && p.step === nameOf(u.el) && (!p.near || [p.leaf.ownerId!, ...generalizationsOf(model, p.leaf.ownerId!).map((g) => g.id)].includes(u.el.ownerId!)));
    return hit && model.qualifiedName(hit.leaf.ownerId!).split('::').at(-1);
  }

  /** The constraints that specialise `id`, and what stands for it in a part or on a path. */
  private specialsOf(id: ElementId): readonly ElementRecord[] {
    if (this.specials === undefined) {
      this.specials = new Map();
      for (const e of this.model.ofKind('ConstraintUsage', 'ReferenceUsage')) {
        if (e.attrs.isLibrary === true) continue;
        for (const g of constraintsAbove(this.model, e)) if (isConstraint(g)) this.specials.set(g.id, [...(this.specials.get(g.id) ?? []), e]);
      }
    }
    return this.specials.get(id) ?? [];
  }

  private boundTo(id: ElementId): readonly Bound[] {
    if (this.bindings === undefined) {
      this.bindings = new Map();
      for (const edge of this.model.all()) {
        if (edge.attrs.isLibrary === true || !isBindingEdge(edge)) continue;
        const [s, t] = [edge.source?.[0], edge.target?.[0]];
        if (s === undefined || t === undefined || s === t) continue;
        for (const [end, other] of [[s, t], [t, s]] as const) this.bindings.set(end, [...(this.bindings.get(end) ?? []), { edge, other }]);
      }
    }
    return this.bindings.get(id) ?? [];
  }

  /** What the slot is given: a text and the level its names are of, or the feature a binding makes it equal to. */
  private valueOf(s: Slot): { text: string; level: number } | { bound: ElementRecord } | undefined {
    const stated = s.members.filter((m) => m.f.attrs.value !== undefined);
    const over = stated.slice(1).find((m) => m.f.attrs.defaultValue !== true);
    if (over !== undefined) throw new No(`\`${s.name}\` is given two values`);
    const bound = s.members.flatMap((m) => this.boundTo(m.f.id));
    const others = [...new Set(bound.map((b) => b.other))];
    if (others.length > 1 || (others.length === 1 && stated.some((m) => m.f.attrs.defaultValue !== true))) throw new No(others.length > 1 ? `\`${s.name}\` is bound more than once` : `\`${s.name}\` is given a value and is bound as well`);
    if (others.length === 1) return { bound: this.model.require(others[0]!) };
    const nearest = stated[0];
    if (nearest === undefined) return undefined;
    if (nearest.f.attrs.initialValue === true) throw new No(`\`${s.name}\` can be given another value while it runs`);
    const calls = unreadCall(this.model, nearest.f.id);
    if (calls !== undefined) throw new No(calls);
    return { text: resultText(nearest.f), level: nearest.level };
  }

  private putIn(u: Usage, at: number): string {
    const { model } = this;
    this.inPlace(u);
    const { el } = u;
    const body = u.levels[at]!;
    // As it is written: what an earlier step made of its lists is what they are there, not what they are here.
    const source = withCalls(model, { ...body, eClass: 'ConstraintDefinition' }, putInTexts(model).find((t) => t.id === body.id && !t.value)?.written ?? bodyOf(body)!);
    const pseudo: ElementRecord = { ...el, id: `${el.id}::body` };
    const values = new Map<Slot, string>();
    const open = new Set<Slot>();
    const several = new Set<ElementId>();
    const slotText = (s: Slot): string => {
      const hit = values.get(s);
      if (hit !== undefined) return hit;
      if (open.has(s)) throw new No(this.itself(u, s));
      open.add(s);
      const v = this.valueOf(s);
      const text = v === undefined ? this.unvaluedSlot(u, s) : 'bound' in v ? this.pathTo(u, s, v.bound) : resolve(v.text, v.level);
      if (v !== undefined) this.fits(s, text, pseudo);
      values.set(s, text);
      return text;
    };
    const resolve = (text: string, level: number): string => {
      const tokens = tokensOf(text);
      const out: Token[] = [];
      // The names a `forAll` declares are its own up to the brace that closes it.
      const inner: { end: number; name: string; typeAt: number | undefined }[] = [];
      for (const [i, t] of tokens.entries()) {
        while (inner.length > 0 && inner.at(-1)!.end < i) inner.pop();
        if (isSign(t, '{')) {
          const end = blockEnd(tokens, i);
          const test = end === undefined ? undefined : testOf(tokens.slice(i + 1, end));
          if (test === undefined) throw new No('it asks something of the items of a list in a form this tool does not read');
          inner.push({ end: end!, name: test.name, typeAt: test.typeAt === undefined ? undefined : i + 1 + test.typeAt });
        }
        if (t.is !== 'name' || WORDS.has(t.text) || (inner.length > 0 && /^(?:in|ref|attribute|part|item|port)$/.test(t.text) && isHeader(tokens, i))) {
          out.push(t);
          continue;
        }
        const [head] = headOf(t.text);
        const first = unquoteName(partsOf(t.text)[0]!)!;
        const own = inner.some((b) => b.name === first);
        const called = isSign(tokens[after(tokens, i)], '(') || isSign(tokens[before(tokens, i)], '->');
        if (called || (own && !head.includes('::'))) {
          out.push(t);
          continue;
        }
        const put = this.nameAt(u, t.text, level, slotText);
        if (inner.some((b) => [...namesOf(put)].some((n) => unquoteName(partsOf(n)[0]!) === b.name))) throw new No(`\`${first}\` is given \`${shown(put)}\`, and \`${inner.at(-1)!.name}\` is another thing in the body`);
        out.push({ is: 'sign', text: t.text === put ? put : operand(put) });
      }
      return textOf(out);
    };
    const text = withLists(model, pseudo, resolve(source, at), several);
    const parsed = parseRelationBody(text);
    if (parsed === undefined || (parsed.hadUnit && !parsed.resolved) || callsSomething(parsed.node)) throw new No('with them it is no expression this tool reads');
    const kind = kindOf(parsed.node, { model, at: pseudo, literals: parsed.literals, several });
    if (kind !== undefined && kind.is !== 'boolean') throw new No('its body is not true or false');
    return text;
  }

  /** `in mass = mass`: inside the constraint the name is the parameter's own. */
  private itself(u: Usage, s: Slot): string {
    const owner = this.model.require(u.el.ownerId!);
    const beside = resolveFullName(this.model, s.name, owner.id);
    const hint = beside !== undefined && !s.members.some((m) => m.f.id === beside.id) && nameOf(owner) !== undefined ? `: inside the constraint the name \`${s.name}\` is the parameter itself, and \`${nameOf(owner)}::${s.name}\` is the feature beside it` : '';
    return `\`${s.name}\` is given by itself${hint}`;
  }

  /** `name`, written at `level`, in the words of the usage's owner. */
  private nameAt(u: Usage, name: string, level: number, slotText: (s: Slot) => string): string {
    const { model } = this;
    const [head, rest] = headOf(name);
    const parts = partsOf(head);
    const first = unquoteName(parts[0]!)!;
    let slot = parts.length > 1 ? undefined : u.slots.find((s) => s.members.some((m) => m.level >= level && effectiveNameOf(model, m.f) === first));
    if (parts.length > 1) {
      const meant = resolveFullName(model, head, u.levels[level]!.id);
      slot = meant && u.slots.find((s) => s.members.some((m) => m.f.id === meant.id));
    }
    if (slot !== undefined) {
      const text = slotText(slot);
      if (rest === '') return text;
      const tokens = tokensOf(text);
      if (tokens.length !== 1 || tokens[0]!.is !== 'name') throw new No(`\`${name}\` is read of \`${slot.name}\`, which is given no name`);
      return text + rest;
    }
    const from = u.levels[level]!;
    const here = nameIn(model, name, from.id, u.el.ownerId, isUsage(from.eClass));
    const path = /^'the value given by the path (.*)'$/.exec(name)?.[1];
    if (path !== undefined) throw new No(`the value \`${path}\` is given is not read there`);
    if (here === undefined) throw new No(resolveFullName(model, head, from.id) === undefined ? `\`${name}\` names nothing` : `\`${name}\` means something else where \`${nameOf(u.el) ?? 'it'}\` stands`);
    // `h.most` in h is its own `most`.
    if (rest !== '' && resolveFullName(model, head, from.id)?.id === u.el.ownerId) {
      const [long, short] = [here, rest.replace(/^\s*\.\s*/, '')].map((t) => this.lastOf(u, t));
      if (long !== undefined && long === short) return rest.replace(/^\s*\.\s*/, '');
    }
    return here;
  }

  /** The feature a path names in the owner of the usage. */
  private lastOf(u: Usage, text: string): ElementId | undefined {
    const ref = refOf(text);
    try {
      return ref && stepsNamed(this.model, { ...u.el, id: `${u.el.id}::body` }, ref).at(-1)!.id;
    } catch (e) {
      if (e instanceof NotRead) return undefined;
      throw e;
    }
  }

  /** A slot nothing gives a value is read as the feature it is. */
  private unvaluedSlot(u: Usage, s: Slot): string {
    const { model } = this;
    const name = nameOf(u.el);
    const text = name === undefined ? '' : `${exprRef(name)}.${exprRef(s.name)}`;
    const ref = text === '' ? undefined : refOf(text);
    const line = new Set([u.el.id, ...u.levels.map((l) => l.id)]);
    try {
      const steps = ref === undefined ? [] : stepsNamed(model, { ...u.el, id: `${u.el.id}::body` }, ref);
      if (steps.length === 2 && line.has(steps[0]!.id) && s.members.some((m) => m.f.id === steps[1]!.id)) return text;
    } catch (e) {
      if (!(e instanceof NotRead)) throw e;
    }
    throw new No(`\`${s.name}\` has no value`);
  }

  /** The feature `f` a binding gives the slot, in the words of the usage's owner. */
  private pathTo(u: Usage, s: Slot, f: ElementRecord): string {
    const { model } = this;
    const no = (): No => new No(`\`${s.name}\` is bound to \`${model.qualifiedName(f.id)}\`, which has no name where \`${nameOf(u.el) ?? 'it'}\` stands`);
    if (u.slots.some((o) => o.members.some((m) => m.f.id === f.id))) throw new No(`\`${s.name}\` is bound to another parameter`);
    const around = [u.el.ownerId!, ...model.ancestors(u.el.ownerId!).map((a) => a.id)];
    const homes = new Set(around.flatMap((a) => [a, ...generalizationsOf(model, a).map((g) => g.id)]));
    const names: string[] = [];
    for (let at: ElementRecord | undefined = f; at !== undefined; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
      const name = effectiveNameOf(model, at);
      if (name === undefined || at.eClass.endsWith('Package')) break;
      names.unshift(exprRef(name));
      if (at.ownerId === null || !homes.has(at.ownerId)) continue;
      const text = names.join('.');
      const ref = refOf(text);
      try {
        const hit = ref === undefined ? undefined : stepsNamed(model, { ...u.el, id: `${u.el.id}::body` }, ref).at(-1);
        // A binding ends at a copy the load makes of an inherited feature.
        if (hit !== undefined && (hit.id === f.id || (f.attrs.implicit === true && redefinedClosure(model, f).some((g) => g.id === hit.id)))) return text;
      } catch (e) {
        if (!(e instanceof NotRead)) throw e;
      }
      break;
    }
    // One of a package is named in full, wherever it is read.
    const full = [...model.ancestors(f.id).reverse(), f];
    if (full.length > 1 && full.slice(0, -1).every((e) => e.eClass.endsWith('Package')) && full.every((e) => e.declaredName !== undefined)) {
      const text = full.map((e) => exprRef(e.declaredName!)).join('::');
      if (resolveFullName(model, text, u.el.ownerId)?.id === f.id) return text;
    }
    throw no();
  }

  /** Is the value of the slot of the type declared for it? */
  private fits(s: Slot, text: string, at: ElementRecord): void {
    const { model } = this;
    const typed = s.members.map((m) => m.f).find((f) => typeOf(model, f) !== undefined || f.attrs.type !== undefined);
    if (typed === undefined) return;
    const declared = declaredKind(model, typed);
    const listOf = (t: string): string[] => {
      const inner = splitList(t);
      return inner === undefined ? [t] : inner.flatMap(listOf);
    };
    const many = !s.members.every((m) => holdsOne(model, m.f));
    for (const item of many ? listOf(text) : [text]) {
      if (declared == null) {
        const [want, ref] = [typeOf(model, typed), refOf(item)];
        const has = ref === undefined ? undefined : typeOf(model, stepsNamed(model, at, ref).at(-1)!);
        if (want === undefined || has === undefined || !conforms(model, has.id, want.id)) throw new No(`\`${s.name}\` is ${withArticle(nameOf(want ?? typed) ?? 'type of its own')} and \`${shown(item)}\` need not be one`);
        continue;
      }
      const body = parseRelationBody(item);
      if (body === undefined || (body.hadUnit && !body.resolved) || callsSomething(body.node)) throw new No(`\`${s.name}\` is given \`${shown(item)}\`, no expression this tool reads`);
      const steps = body.node.kind === 'ref' && many && body.literals.size === 0 ? stepsNamed(model, at, body.node) : [];
      const kind = kindOf(body.node, { model, at, literals: body.literals, several: new Set(steps.map((f) => f.id)) });
      const why = kind === undefined ? 'has a type that cannot be told' : unfit(declared, kind);
      if (why !== undefined) throw new No(`\`${s.name}\` is ${withArticle(declared.type)} and \`${shown(item)}\` ${why}`);
    }
  }

  /** What the body needs and the model states no value for, by the names of the author. */
  private withoutValue(u: Usage, at: number): string[] {
    const { model } = this;
    const body = bodyOf(u.levels[at]!);
    if (body === undefined) return [];
    const out = new Set<string>();
    const seen = new Set<Slot>();
    const visit = (text: string, level: number): void => {
      for (const name of namesOf(text)) {
        if (WORDS.has(name)) continue;
        const head = unquoteName(partsOf(name)[0]!)!;
        const slot = name.includes('::') ? undefined : u.slots.find((s) => s.members.some((m) => m.level >= level && effectiveNameOf(model, m.f) === head));
        if (slot === undefined) {
          const missing = unvalued(model, u.levels[level]!, name);
          if (missing !== undefined) out.add(missing);
          continue;
        }
        if (seen.has(slot)) continue;
        seen.add(slot);
        const stated = slot.members.find((m) => m.f.attrs.value !== undefined);
        if (stated !== undefined) visit(resultText(stated.f), stated.level);
        else if (!slot.members.some((m) => this.boundTo(m.f.id).length > 0)) out.add(slot.name);
        else for (const b of slot.members.flatMap((m) => this.boundTo(m.f.id))) {
          const missing = unvalued(model, model.require(b.other), undefined);
          if (missing !== undefined) out.add(missing);
        }
      }
    };
    visit(body, at);
    return [...out];
  }
}

/** A refusal whose sentence is whole. */
class Refused extends Unread {
  constructor(sentence: string) {
    super('', '');
    this.message = sentence;
  }
}

/** `(a, b)` as its items; `undefined` for any other text. */
function splitList(text: string): string[] | undefined {
  const tokens = tokensOf(text.trim());
  if (!isSign(tokens[0], '(')) return undefined;
  let depth = 0;
  const items: Token[][] = [[]];
  for (const [i, t] of tokens.entries()) {
    if (isSign(t, ')') && --depth === 0) {
      if (i !== tokens.length - 1) return undefined;
      break;
    }
    if (depth === 1 && isSign(t, ',')) items.push([]);
    else if (depth > 0) items.at(-1)!.push(t);
    if (isSign(t, '(')) depth++;
  }
  return items.length < 2 && items[0]!.every((t) => t.is === 'space') ? [] : items.map((i) => textOf(i).trim());
}

const before = (tokens: readonly Token[], i: number): number => {
  let j = i - 1;
  while (tokens[j]?.is === 'space') j--;
  return j;
};

/** Is the word at `i` one of those a `forAll` starts its parameter with (`in ref w`)? */
function isHeader(tokens: readonly Token[], i: number): boolean {
  const j = before(tokens, i);
  return isSign(tokens[j], '{') || (tokens[j]?.text === 'in' && isSign(tokens[before(tokens, j)], '{') && tokens[after(tokens, i)]?.is === 'name');
}

const listed = (names: readonly string[]): string => {
  const said = names.map((n) => `\`${n}\``);
  return `${said.length === 1 ? said[0] : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`} ${said.length === 1 ? 'has' : 'have'}`;
};

/** `1st`, `2nd`, `3rd`, `4th`, … */
function ordinal(n: number): string {
  const mod = n % 100;
  if (mod >= 11 && mod <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
