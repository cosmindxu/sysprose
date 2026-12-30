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
 *  - LEVELS. The usage and all it specialises ({@link ./constraint-generals}), where a level is nearer than what it specialises. The
 *    nearest that has a body gives it. One that is named through a feature, or is of something else, leaves the usage unread.
 *    An `assert` that redefines a constraint nobody asserts says the body of that one beside its own.
 *  - SLOTS. Each named feature of the levels. Its value is what the nearest level states, by a value or by one binding. Only a
 *    `default` gives way to a nearer value, and nothing gives way to a second one. Two levels of which neither is nearer have to
 *    give one value.
 *  - A special that gives a slot another value leaves the usage unread ({@link ./other-values}): what is written here would be read
 *    for the special too.
 *  - NAMES. A name is a slot of its level, or it is written as it has to be written in the owner of the usage to name the same
 *    feature. A slot with no value stays a name, `ok.most`.
 *  - KINDS. Each value is of the types its slot declares, and no plain number stands beside a quantity ({@link ./calculation-kinds}).
 * What is not put in is marked `bodyUnread` and keeps a text no reader parses, with the reason in {@link unreadCalls}. One that has none
 * of its own is marked `bodyElsewhere` too.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isUsage, unquoteName } from '@core/index';
import { resolveFullName } from './bind';
import { noted, unreadText, withCalls, writtenText, type PutInText } from './calculation-calls';
import { declaredKind, holdsOne, kindOf, NotRead, stepsNamed, typeOf, unfit, withArticle } from './calculation-kinds';
import { conforms } from './conformance';
import { isBindingEdge } from './connectors';
import { CLAUSES, constraintsAbove, generalsOf, isConstraint, namesOne, nearest, type Level } from './constraint-generals';
import { exprRef } from './expr';
import { after, argumentsOf, before, closing, headOf, isLiteral, isSign, namesOf, notRead, operandOf, partsOf, readable, refOf, resultText, shown, textOf, tokensOf, trimmed, Unread, WORDS, type Token } from './expression-tokens';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { boundTo, givenElsewhere } from './other-values';
import { isAnother } from './reference-bodies';
import { blockEnd, FOR_ALL, isListFunction, isSum, nameIn, SUM, testOf, unvalued, withLists, type Needs } from './written-lists';

const bodyOf = (e: ElementRecord): string | undefined => (e.attrs.isLibrary !== true && typeof e.attrs.expression === 'string' && e.attrs.expression.trim() !== '' ? e.attrs.expression : undefined);
const nameOf = (e: ElementRecord): string | undefined => e.declaredName ?? e.declaredShortName;

/**
 * `reading` with the body of every constraint that has it from elsewhere put in, or `reading` itself where there is none. `model`
 * has the same elements with their lists and calls as the author writes them.
 */
export function bodiesPutIn(reading: Model, model: Model): Model {
  const all = model.ofKind('ConstraintUsage').filter((c) => c.attrs.isLibrary !== true && c.ownerId !== null);
  if (all.length === 0) return reading;
  const bodies = new Bodies(model);
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const put: PutInText[] = [];
  const unread = new Map<ElementId, string[]>();
  for (const el of all) {
    const own = bodyOf(reading.require(el.id));
    try {
      const needs: Needs = new Map();
      const text = bodies.read(el, needs);
      if (text === undefined) continue;
      changes.set(el.id, { expression: text, bodyPutIn: true });
      put.push({ id: el.id, field: 'expression', written: bodies.written(el), formula: text, needs });
    } catch (e) {
      if (!(e instanceof Unread)) throw e;
      const words = own ?? bodies.written(el);
      changes.set(el.id, { expression: unreadText(words), bodyUnread: true, ...(own === undefined ? { bodyElsewhere: true } : {}) });
      put.push({ id: el.id, field: 'expression', written: words, formula: unreadText(words) });
      unread.set(el.id, [e.message]);
    }
  }
  return changes.size === 0 ? reading : noted(reading, changes, unread, put);
}

/** One feature of the levels, and the level it is written at. */
interface Member {
  f: ElementRecord;
  level: Level;
}

interface Slot {
  name: string;
  /** The features that are this one, each before those it takes the place of. */
  members: Member[];
}

interface Usage {
  el: ElementRecord;
  levels: Level[];
  slots: Slot[];
}

/** Why a usage is not read, as the end of its sentence. */
class No extends Error {}

class Bodies {
  constructor(private readonly model: Model) {}

  /** The text `el` is read by, and in `needs` the values it needs; `undefined` where it is read as it is written, or files no row. Throws {@link Unread}. */
  read(el: ElementRecord, needs: Needs): string | undefined {
    const { model } = this;
    const generals = generalsOf(model, el);
    const levels = generals.levels.filter((l) => /^Constraint(?:Usage|Definition)$/.test(l.e.eClass));
    const bodies = levels.flatMap((level) => (bodyOf(level.e) === undefined ? [] : [{ level }]));
    const own = bodyOf(el) !== undefined;
    // `constraint c2 :> c1;` says nothing c1 does not.
    const says = own || el.attrs.requirementRole !== undefined || model.children(el.id).some((c) => isUsage(c.eClass)) || bodies.some(({ level }) => level.e.eClass === 'ConstraintDefinition');
    if (generals.refused === undefined && (!says || bodies.length === 0)) return undefined;
    const u: Usage = { el, levels, slots: this.slotsOf(levels) };
    const [first, second] = nearest(bodies);
    const at = first?.level;
    try {
      this.once(el);
      if (generals.refused !== undefined) throw new No(generals.refused);
      if (at === undefined) throw new No('it specialises itself');
      // `:>> c { … }` gives a new body in the place of the one it redefines. Of all else a constraint specialises or names, the body holds beside its own.
      const inPlaceOf = new Set(redefinedClosure(model, at.e).map((g) => g.id));
      if (second !== undefined || bodies.some((b) => b.level !== at && !inPlaceOf.has(b.level.e.id))) throw new No('it has two bodies, and both hold');
      for (const s of u.slots) this.replaced(u, s);
      // An assertion says that the constraint is true, and so all that it is: of one it redefines too, which says nothing of its own.
      const beside = el.attrs.requirementRole !== 'assert' ? [] : bodies.filter((b) => b.level !== at && b.level.e.attrs.requirementRole === undefined);
      if (beside.length > 0) return [at, ...beside.map((b) => b.level)].map((level) => `(${this.putIn(u, level, needs)})`).join(' and ');
      return own ? undefined : this.putIn(u, at, needs);
    } catch (e) {
      if (e instanceof Unread || e instanceof No || e instanceof NotRead) throw this.refusal(u, generals.refused === undefined ? at : undefined, e);
      throw e;
    }
  }

  /** `Limit { in m = mass; in most = 100.0; }`: what the author wrote of it. */
  written(el: ElementRecord): string {
    const { model } = this;
    const parts = model.children(el.id).filter((c) => isUsage(c.eClass) && c.attrs.implicit !== true && effectiveNameOf(model, c) !== undefined);
    const above = constraintsAbove(model, el);
    const typed = above.find((g) => g.eClass === 'ConstraintDefinition') ?? above[0];
    const path = model.relationshipsFrom(el.id).map((r) => r.attrs.chain).find((c) => typeof c === 'string');
    const typedBy = namesOne(model, el) ? el.declaredName : typed && nameOf(typed);
    const name = path ?? (typedBy === undefined ? undefined : exprRef(typedBy));
    const said = parts.map((c) => {
      const direction = typeof c.attrs.direction === 'string' ? `${c.attrs.direction} ` : c.eClass === 'AttributeUsage' ? 'attribute ' : '';
      const value = c.attrs.value === undefined ? '' : c.attrs.defaultValue === true ? ` default = ${writtenText(c, 'value')}` : ` = ${writtenText(c, 'value')}`;
      return `${direction}${exprRef(effectiveNameOf(model, c)!)}${value};`;
    });
    return `${name ?? 'constraint'}${said.length === 0 ? '' : ` { ${said.join(' ')} }`}`;
  }

  /** The sentence of a usage that is not read: `at` gives its body, where that is told. */
  private refusal(u: Usage, at: Level | undefined, { message: why }: Error): Unread {
    if (why.startsWith(WHOLE)) return new Refused(why.slice(WHOLE.length));
    const { el } = u;
    const name = nameOf(el);
    const label = name !== undefined ? `\`${name}\`` : el.attrs.requirementRole === 'assert' ? 'This assert' : 'This constraint';
    const missing = at === undefined ? [] : this.withoutValue(u, at);
    const also = missing.length === 0 || missing.every((n) => why.includes(`\`${n}\` has no value`)) ? '' : `; and ${listed(missing)} no value`;
    if (at === undefined || at.e === el) return new Refused(`${label} is not read: ${why}${also}`);
    const kind = at.e.eClass === 'ConstraintDefinition' ? 'is typed by the constraint definition' : namesOne(this.model, el) ? 'names the constraint' : 'has its body from the constraint';
    return new Refused(`${label} ${kind} \`${nameOf(at.e) ?? 'with no name'}\`, whose body this tool does not read with the parameters' values: ${why}${also}`);
  }

  /** A multiplicity that leaves none of it, or maybe none: it then says nothing, or maybe nothing. */
  private once(el: ElementRecord): void {
    const stated = [el, ...redefinedClosure(this.model, el)].map((g) => g.attrs.multiplicity).find((m) => m !== undefined);
    if (stated === undefined) return;
    const text = String(stated).replace(/^\s*\[?\s*|\s*\]?\s*$/g, '');
    if (/^(?:0\s*\.\.\s*)?0$/.test(text)) throw new No(`its multiplicity [${text}] leaves none of it`);
    if (/^(?:0\s*\.\.|\*$)/.test(text) && CLAUSES.has(el.attrs.requirementRole)) throw new No(`its multiplicity [${text}] allows that there is none of it`);
  }

  private slotsOf(levels: readonly Level[]): Slot[] {
    const { model } = this;
    const slots: Slot[] = [];
    for (const level of [...levels].reverse()) {
      for (const f of model.children(level.e.id)) {
        if (!isUsage(f.eClass) || f.attrs.requirementRole !== undefined || isBindingEdge(f) || f.attrs.featureRole === 'return') continue;
        const name = effectiveNameOf(model, f);
        if (name === undefined) continue;
        const over = new Set(redefinedClosure(model, f).map((g) => g.id));
        const redefined = slots.filter((s) => s.members.some((m) => over.has(m.f.id)));
        const [slot, ...more] = redefined.length > 0 ? redefined : slots.filter((s) => s.members.some((m) => m.level !== level && level.reach.has(m.level.e.id) && effectiveNameOf(model, m.f) === name));
        if (slot === undefined) {
          slots.push({ name, members: [{ f, level }] });
          continue;
        }
        // One that takes the place of two features makes them one.
        for (const s of more) slot.members.push(...slots.splice(slots.indexOf(s), 1)[0]!.members);
        slot.members.unshift({ f, level });
        slot.name = name;
      }
    }
    return slots;
  }

  /** The nearest general with parameters pairs them with the usage's by place, and this tool reads them by name: the two have to agree. */
  private inPlace(u: Usage): void {
    const { model } = this;
    const lists = u.levels.map((level) => ({ level, ps: model.children(level.e.id).filter((f) => isUsage(f.eClass) && f.attrs.direction !== undefined && f.attrs.implicit !== true && effectiveNameOf(model, f) !== undefined) })).filter(({ ps }) => ps.length > 0);
    const slotOf = (f: ElementRecord): Slot | undefined => u.slots.find((s) => s.members.some((m) => m.f.id === f.id));
    for (const { level, ps } of lists) {
      for (const next of nearest(lists.filter((o) => o.level !== level && level.reach.has(o.level.e.id)))) {
        for (const [k, p] of ps.entries()) {
          const q = next.ps[k];
          const name = effectiveNameOf(model, p)!;
          if (q === undefined) {
            if (slotOf(p)?.members.some((m) => m.f.id !== p.id) !== true && isUsage(level.e.eClass)) throw new No(`\`${name}\` is no parameter of \`${nameOf(next.level.e) ?? '?'}\``);
            continue;
          }
          if (slotOf(p) === slotOf(q)) continue;
          const n = ordinal(k + 1);
          throw new No(
            `${WHOLE}\`${nameOf(u.el) ?? 'this constraint'}\`'s parameter \`${name}\` is its ${n}, and KerML binds it to ${nameOf(next.level.e) ?? 'the definition'}'s ${n} parameter \`${effectiveNameOf(model, q)}\` (a parameter redefines the one at its position): the name and the position disagree, so \`${nameOf(u.el) ?? 'this constraint'}\` is not read`,
          );
        }
      }
    }
  }

  /** Does a special of the usage give the slot a value of its own, or a path a second one here? */
  private replaced(u: Usage, s: Slot): void {
    const { model } = this;
    // With no value here the relation is undecided for that, or reads the value where the special is.
    if (!s.members.some((m) => m.f.attrs.value !== undefined || boundTo(model, m.f.id).length > 0)) return;
    const other = givenElsewhere(model, s.members.map((m) => m.f), u.el.id);
    if (other === undefined) return;
    const owner = model.require(other.ownerId!);
    const holder = isConstraint(owner) && owner.ownerId !== null ? model.require(owner.ownerId) : owner;
    throw new No(`\`${s.name}\` is given another value in \`${effectiveNameOf(model, holder) ?? model.qualifiedName(holder.id)}\``);
  }

  /** What the slot is given: the feature that states a value and its level, or the feature a binding makes it equal to. */
  private valueOf(s: Slot): Member | { bound: ElementRecord } | undefined {
    const { model } = this;
    const stated = s.members.filter((m) => m.f.attrs.value !== undefined);
    const fixed = stated.filter((m) => m.f.attrs.defaultValue !== true);
    const bound = s.members.flatMap((m) => boundTo(model, m.f.id).map((b) => ({ ...m, other: b.other })));
    const twice = new Set(bound.map((b) => b.other)).size > 1;
    if (twice || (bound.length > 0 && fixed.length > 0)) throw new No(twice ? `\`${s.name}\` is bound more than once` : `\`${s.name}\` is given a value and is bound as well`);
    if (fixed.length > 1) throw new No(`\`${s.name}\` is given two values`);
    // One that is fixed gives way to nothing, and a default to what is nearer.
    const [value, more] = bound.length + fixed.length > 0 ? [...bound, ...fixed] : nearest(stated);
    if (value === undefined) {
      if (stated.length > 0) throw new No('it specialises itself');
      return undefined;
    }
    const beside = bound.length + fixed.length > 0 ? stated.find((m) => !value.level.reach.has(m.level.e.id)) : more;
    if (beside !== undefined && !(isLiteral(resultText(value.f)) && resultText(value.f) === resultText(beside.f))) {
      if (beside.level.reach.has(value.level.e.id)) throw new No(bound.length > 0 ? `\`${s.name}\` is given a value and is bound as well` : `\`${s.name}\` is given two values`);
      const [one, other] = [value, beside].map(({ level: { e } }) => `\`${e.eClass === 'ConstraintDefinition' || e.ownerId === null ? '' : `${nameOf(model.require(e.ownerId)) ?? '?'}::`}${nameOf(e) ?? '?'}\``);
      throw new No(`\`${s.name}\` has one value from ${one} and another from ${other}, and neither of them specialises the other`);
    }
    if ('other' in value) return { bound: model.require(value.other as ElementId) };
    if (value.f.attrs.initialValue === true) throw new No(`\`${s.name}\` can be given another value while it runs`);
    return value;
  }

  private putIn(u: Usage, at: Level, needs: Needs): string {
    const { model } = this;
    this.inPlace(u);
    const pseudo: ElementRecord = { ...u.el, id: `${u.el.id}::body` };
    const values = new Map<Slot, readonly Token[]>();
    const open = new Set<Slot>();
    const valueOf = (s: Slot): readonly Token[] => {
      const hit = values.get(s);
      if (hit !== undefined) return hit;
      if (open.has(s)) throw new No(this.itself(u, s));
      open.add(s);
      const v = this.valueOf(s);
      const tokens = v === undefined ? tokensOf(this.unvaluedSlot(u, s)) : 'bound' in v ? tokensOf(this.pathTo(u, s, v.bound)) : inWordsOf(tokensOf(withCalls(model, v.f, resultText(v.f))), v.level);
      if (v !== undefined) this.fits(s, tokens, pseudo);
      if (v !== undefined && !('bound' in v)) needs.set(v.f.id, { how: 'in', name: s.name });
      values.set(s, tokens);
      return tokens;
    };
    /** `tokens`, written at `level`, in the words of the usage's owner. */
    const inWordsOf = (tokens: readonly Token[], level: Level): Token[] => {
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
        // A function is the one its name means where the text is written.
        const list = isSum(tokens, i) ? SUM : isSign(tokens[before(tokens, i)], '->') && unquoteName(t.text) === 'forAll' ? FOR_ALL : undefined;
        if (list !== undefined && isListFunction(model, t.text, level.e.id, list)) {
          out.push({ ...t, known: true });
          continue;
        }
        const first = unquoteName(partsOf(t.text)[0]!)!;
        const called = isSign(tokens[after(tokens, i)], '(') || isSign(tokens[before(tokens, i)], '->');
        if (called || (inner.some((b) => b.name === first) && !headOf(t.text)[0].includes('::'))) {
          out.push(t);
          continue;
        }
        const put = this.nameAt(u, t.text, level, valueOf);
        if (put.some((p) => p.is === 'name' && inner.some((b) => unquoteName(partsOf(p.text)[0]!) === b.name))) throw new No(`\`${first}\` is given \`${shown(textOf(put))}\`, and \`${inner.at(-1)!.name}\` is another thing in the body`);
        out.push(...operandOf(put));
      }
      return out;
    };
    const source = withCalls(model, { ...at.e, eClass: 'ConstraintDefinition' }, bodyOf(at.e)!);
    const text = textOf(withLists(model, pseudo, inWordsOf(tokensOf(source), at), needs));
    const parsed = readable(text);
    if (parsed === undefined) throw new No('with them it is no expression this tool reads');
    const kind = kindOf(parsed.node, { model, at: pseudo, literals: parsed.literals, counted: true });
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

  /** The slot `name` is at `level`: that of the nearest feature of that name it has or inherits. */
  private slotNamed(u: Usage, name: string, level: Level): Slot | undefined {
    const bears = (f: ElementRecord): boolean => effectiveNameOf(this.model, f) === name || f.declaredShortName === name;
    const found = u.slots.flatMap((s) => s.members.flatMap((m) => (level.reach.has(m.level.e.id) && bears(m.f) ? [{ level: m.level, s }] : [])));
    const [slot, more] = new Set(nearest(found).map((x) => x.s));
    if (more !== undefined) throw new No(`\`${name}\` names two parameters of it`);
    return slot;
  }

  /** `name`, written at `level`, in the words of the usage's owner. */
  private nameAt(u: Usage, name: string, level: Level, valueOf: (s: Slot) => readonly Token[]): readonly Token[] {
    const { model } = this;
    const [head, rest] = headOf(name);
    const parts = partsOf(head);
    const meant = resolveFullName(model, head, level.e.id);
    const slot = parts.length === 1 ? this.slotNamed(u, unquoteName(head)!, level) : u.slots.find((s) => s.members.some((m) => m.f.id === meant?.id));
    if (slot !== undefined) {
      const tokens = valueOf(slot);
      if (rest === '') return tokens;
      if (tokens.length !== 1 || tokens[0]!.is !== 'name') throw new No(`\`${name}\` is read of \`${slot.name}\`, which is given no name`);
      return [{ ...tokens[0]!, text: tokens[0]!.text + rest }];
    }
    const here = nameIn(model, name, level.e.id, u.el.ownerId, level.place);
    if (here === undefined) throw new No(notRead(name) ?? (meant === undefined ? `\`${name}\` names nothing` : `\`${name}\` means something else where \`${nameOf(u.el) ?? 'it'}\` stands`));
    // `h.most` in h is its own `most`, unless h is another thing, whose `most` it is then.
    if (rest !== '' && meant?.id === u.el.ownerId && !isAnother(model, meant)) {
      const [long, short] = [here, rest.replace(/^\s*\.\s*/, '')].map((t) => this.lastOf(u, t));
      if (long !== undefined && long === short) return tokensOf(rest.replace(/^\s*\.\s*/, ''));
    }
    return [{ is: 'name', text: here }];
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
    try {
      const steps = ref === undefined ? [] : stepsNamed(model, { ...u.el, id: `${u.el.id}::body` }, ref);
      if (steps.length === 2 && u.levels.some((l) => l.e.id === steps[0]!.id) && s.members.some((m) => m.f.id === steps[1]!.id)) return text;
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

  /** Is the value of the slot of every type declared for it? */
  private fits(s: Slot, tokens: readonly Token[], at: ElementRecord): void {
    const { model } = this;
    const many = !s.members.every((m) => holdsOne(model, m.f));
    const items = many ? itemsOf(tokens) : [trimmed(tokens)];
    const types = new Map(s.members.flatMap(({ f }) => (typeOf(model, f) !== undefined || f.attrs.type !== undefined ? [[typeOf(model, f)?.id, f] as const] : [])));
    for (const f of types.values()) for (const item of items) this.isOf(f, s.name, item, at, many);
  }

  /** Is `item` a value of the type `typed`, a feature of the slot `name`, declares? */
  private isOf(typed: ElementRecord, name: string, item: readonly Token[], at: ElementRecord, many: boolean): void {
    const { model } = this;
    const text = textOf(item);
    const declared = declaredKind(model, typed);
    if (declared == null) {
      const [want, ref] = [typeOf(model, typed), refOf(text)];
      const has = ref === undefined ? undefined : typeOf(model, stepsNamed(model, at, ref).at(-1)!);
      if (want === undefined || has === undefined || !conforms(model, has.id, want.id)) throw new No(`\`${name}\` is ${withArticle(nameOf(want ?? typed) ?? 'type of its own')} and \`${shown(text)}\` need not be one`);
      return;
    }
    // A name in a list may be that of a feature of several values; anywhere else each name is one value.
    const body = readable(many && item.length === 1 && item[0]!.is === 'name' ? text : textOf(withLists(model, at, item)));
    if (body === undefined) throw new No(`\`${name}\` is given \`${shown(text)}\`, no expression this tool reads`);
    const kind = kindOf(body.node, { model, at, literals: body.literals, counted: true });
    const why = kind === undefined ? 'has a type that cannot be told' : unfit(declared, kind);
    if (why !== undefined) throw new No(`\`${name}\` is ${withArticle(declared.type)} and \`${shown(text)}\` ${why}`);
  }

  /** What the body, of the level `at`, needs and the model states no value for, by the names of the author. */
  private withoutValue(u: Usage, at: Level): string[] {
    const { model } = this;
    const out = new Set<string>();
    const seen = new Set<Slot>();
    const visit = (text: string, level: Level): void => {
      for (const name of namesOf(text)) {
        if (WORDS.has(name)) continue;
        const slot = name.includes('::') ? undefined : this.slotNamed(u, unquoteName(partsOf(name)[0]!)!, level);
        if (slot === undefined) {
          const missing = unvalued(model, level.e, name);
          if (missing !== undefined) out.add(missing);
          continue;
        }
        if (seen.has(slot)) continue;
        seen.add(slot);
        const [stated] = nearest(slot.members.filter((m) => m.f.attrs.value !== undefined));
        const bound = slot.members.flatMap((m) => boundTo(model, m.f.id));
        if (stated !== undefined) visit(resultText(stated.f), stated.level);
        else if (bound.length === 0) out.add(slot.name);
        for (const b of stated === undefined ? bound : []) {
          const missing = unvalued(model, model.require(b.other), undefined);
          if (missing !== undefined) out.add(missing);
        }
      }
    };
    try {
      visit(bodyOf(at.e)!, at);
    } catch (e) {
      // A name of two parameters is the reason already given.
      if (!(e instanceof No)) throw e;
    }
    return [...out];
  }
}

/** Starts a reason that is a whole sentence. */
const WHOLE = '\u0000';

/** A refusal whose sentence is whole. */
class Refused extends Unread {
  constructor(sentence: string) {
    super('', '');
    this.message = sentence;
  }
}

/** `(a, b)` as its items, those of a list in it among them; any other text as the one item it is. */
function itemsOf(tokens: readonly Token[]): Token[][] {
  const own = trimmed(tokens);
  return isSign(own[0], '(') && closing(own, 0) === own.length - 1 ? argumentsOf(own.slice(1, -1)).flatMap(itemsOf) : [own];
}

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
