/**
 * What a text this tool does not read is about: the features its words name, and all that those rest on.
 *
 * A relation nobody could assert leaves open each question whose answer it may change, and no other (`refusalReaches` of
 * ./obligations). A relation that is read says what it reads by its expression. A list, a function or a body that is not read says
 * nothing of the kind, and what is about nothing known is taken to be about everything: one `wheels->forAll { … }` took the answers on
 * parts it has nothing to do with. So the names are taken from the words, whatever stands between them:
 *  - each feature a name goes through. The item of a `forAll` is one of the type it declares, or else one of its list, and never
 *    what has the same name around it;
 *  - of a constraint with its body elsewhere, what each of its levels says and the values given to it ({@link ./constraint-generals});
 *  - of a calculation of the model that is called, what it says;
 *  - of each of these features, what it redefines and is one of, what stands in for it or is one of it ({@link ./other-values}),
 *    its value and its bindings.
 * There is no answer for a text that goes on from something that is no name, `(x as T).c`: that may be about anything.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isUsage } from '@core/index';
import { childNamed, findTypeFeature, resolveFullName } from './bind';
import { FIELDS } from './calculation-calls';
import { headText } from './calculation-kinds';
import { isBindingEdge } from './connectors';
import { constraintsAbove, isConstraint } from './constraint-generals';
import { after, before, isSign, refOf, tokensOf, WORDS, type Token } from './expression-tokens';
import { generalizationsOf, redefinedClosure } from './inheritance';
import { boundTo, someOf, standInsFor } from './other-values';
import { writtenModel } from './path-values';
import { blockEnd, startOfList, testOf } from './written-lists';

export interface About {
  /** The features the text itself names, each by the end of its path. */
  named: ReadonlySet<ElementId>;
  /** These, those on the way to them, and all they rest on. */
  features: ReadonlySet<ElementId>;
  /** One of its names names nothing in the model. */
  nothing: boolean;
}

/** What may stand between names without being about a feature of its own. */
const BETWEEN = /^(?:[-+*/%^(),?:;=!<>&|{}#]|==|!=|<=|>=|\*\*|->|\.\.)$/;
/** Words that stand for features no name in the text says. */
const UNNAMED = new Set(['all', 'meta', 'new']);

class CannotFollow extends Error {}

const known = new WeakMap<Model, { rev: number; of: Map<string, About | undefined> }>();

/**
 * What the element `id` says is about, by its texts in the reading `model`; `undefined` where that cannot be told. A part of an
 * asserted conjunction is a row of its own, and no element: it says no more than `part`, its own words.
 */
export function aboutOf(model: Model, id: ElementId, part?: string): About | undefined {
  let memo = known.get(model);
  if (memo === undefined || memo.rev !== model.rev) known.set(model, (memo = { rev: model.rev, of: new Map() }));
  const key = part === undefined ? id : `${id}\n${part}`;
  if (memo.of.has(key)) return memo.of.get(key);
  // The id of a part is `<id>#<i>`.
  const el = model.get(id) ?? model.get(id.replace(/#\d+$/, ''));
  let about: About | undefined;
  try {
    about = el === undefined ? undefined : new Walk(model, el, part).about();
  } catch (e) {
    if (!(e instanceof CannotFollow)) throw e;
  }
  memo.of.set(key, about);
  return about;
}

/** The start of what is named: a feature, or the type an item is one of. */
type Items = ReadonlyMap<string, readonly ElementRecord[]>;

class Walk {
  private readonly named = new Set<ElementId>();
  private readonly features = new Set<ElementId>();
  private nothing = false;
  /** What is read, in turn: it grows with what the texts name. */
  private readonly said = new Set<ElementRecord>();
  private texts = 0;
  /** What usages give the parameters named, that are not known to be among what is said. */
  private readonly given = new Set<ElementRecord>();

  constructor(
    private readonly model: Model,
    private readonly el: ElementRecord,
    private readonly part: string | undefined,
  ) {
    this.said.add(el);
    const read = new Set<ElementRecord>();
    for (let grew = true; grew; ) {
      for (const at of this.said) if (!read.has(at)) read.add(at) && this.read(at);
      const now = [...this.given].filter((g) => this.isGivenHere(g));
      grew = now.length > 0;
      for (const g of now) { this.given.delete(g); this.add(g); }
    }
  }

  about(): About | undefined {
    return this.texts === 0 ? undefined : { named: this.named, features: this.features, nothing: this.nothing };
  }

  private read(at: ElementRecord): void {
    if (isBindingEdge(at)) {
      this.texts++;
      for (const id of [...(at.source ?? []), ...(at.target ?? [])]) this.end(at, this.model.get(id));
    }
    const texts = textsOf(this.model, at);
    // Where the reading has other words than the author, which part they are of is not told.
    const part = at === this.el && this.part !== undefined && texts.size === 1 && [...texts][0]!.includes(this.part) ? this.part : undefined;
    for (const text of part === undefined ? texts : [part]) {
      this.texts++;
      this.walk(at, tokensOf(text), new Map());
    }
    const above = isConstraint(at) ? constraintsAbove(this.model, at) : isCalculation(at) ? generalizationsOf(this.model, at.id) : undefined;
    if (above === undefined) return;
    for (const g of above) if (g.attrs.isLibrary !== true) this.said.add(g);
    for (const c of this.model.children(at.id)) if (isUsage(c.eClass)) this.said.add(c);
  }

  private walk(at: ElementRecord, tokens: readonly Token[], items: Items): void {
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.is === 'sign' && !BETWEEN.test(t.text)) throw new CannotFollow();
      if (isSign(t, '{')) {
        const end = blockEnd(tokens, i);
        const asked = end === undefined ? undefined : testOf(tokens.slice(i + 1, end));
        if (asked === undefined) throw new CannotFollow();
        const of = asked.type === undefined ? this.itemsBefore(at, tokens, before(tokens, i), items) : [this.model.get(this.meant(at, asked.type)[0]?.id ?? '')].flatMap((x) => x ?? []);
        this.walk(at, asked.body, new Map([...items, [asked.name, of]]));
        i = end!;
        continue;
      }
      if (t.is !== 'name') continue;
      if (UNNAMED.has(t.text)) throw new CannotFollow();
      // `f(x = 1)` names a parameter of f, and `xs->size()` a function of the library.
      const next = tokens[after(tokens, i)];
      if (WORDS.has(t.text) || isSign(next, '=') || isSign(tokens[before(tokens, i)], '->')) continue;
      this.follow(at, t.text, items, isSign(next, '('));
    }
  }

  /** The features the list before the function at `i`, `xs->forAll`, is made of. */
  private itemsBefore(at: ElementRecord, tokens: readonly Token[], i: number, items: Items): ElementRecord[] {
    const arrow = before(tokens, i);
    const from = isSign(tokens[arrow], '->') ? startOfList(tokens.slice(0, arrow)) : undefined;
    if (from === undefined) throw new CannotFollow();
    return tokens.slice(from, arrow).flatMap((t) => (t.is === 'name' && !WORDS.has(t.text) ? this.ends(at, t.text, items) : []));
  }

  private follow(at: ElementRecord, name: string, items: Items, called: boolean): void {
    if (called) {
      // A function that is not of the model reads what it is given, which is named beside it.
      for (const f of this.meant(at, name)) if (isCalculation(f) && f.attrs.isLibrary !== true) this.said.add(f);
      return;
    }
    for (const f of this.ends(at, name, items)) this.end(at, f);
  }

  private end(at: ElementRecord, f: ElementRecord | undefined): void {
    if (f === undefined) return;
    this.add(f);
    if (at.id === this.el.id && this.features.has(f.id)) this.named.add(f.id);
  }

  /** What `name` names, and on the way there each feature it goes through. */
  private ends(at: ElementRecord, name: string, items: Items): ElementRecord[] {
    const ref = refOf(name);
    if (ref === undefined) throw new CannotFollow();
    const [head, ...rest] = ref.path;
    const item = ref.qualifier === undefined ? items.get(head!) : undefined;
    // The item itself is one of its list, which is named before the arrow.
    if (item !== undefined && rest.length === 0) return [];
    const starts = item ?? this.meant(at, headText(ref));
    if (starts.length === 0) this.nothing = true;
    return starts.flatMap((start) => {
      let f = start;
      for (const seg of rest) {
        this.add(f);
        const next = childNamed(this.model, f.id, seg) ?? findTypeFeature(this.model, f, seg);
        if (next === undefined) {
          this.nothing = true;
          return [];
        }
        f = next;
      }
      return [f];
    });
  }

  /** What `name` means at `at`: in the element, and in what it stands in. A value named as what it is the value of is not that. */
  private meant(at: ElementRecord, name: string): ElementRecord[] {
    const scopes = [this.model.has(at.id) ? at.id : at.ownerId, at.ownerId];
    const hits = new Set(scopes.flatMap((s) => resolveFullName(this.model, name, s) ?? []));
    if (hits.has(at) && at.ownerId !== null) for (const f of [resolveFullName(this.model, name, this.model.get(at.ownerId)?.ownerId ?? null)]) if (f !== undefined) hits.add(f);
    return [...hits];
  }

  /** Adds the feature `f`, with all that says what it is. */
  private add(f: ElementRecord): void {
    if (!isUsage(f.eClass) || f.eClass === 'EnumerationUsage' || f.attrs.isLibrary === true || this.features.has(f.id)) return;
    this.features.add(f.id);
    this.said.add(f);
    const { model } = this;
    const more = [...redefinedClosure(model, f), ...generalizationsOf(model, f.id), ...someOf(model, f.id), ...boundTo(model, f.id).flatMap((b) => model.get(b.other) ?? [])];
    for (const g of more) this.add(g);
    for (const { f: g } of standInsFor(model, [f])) if (!isParameterOfRelation(model, f) || this.isGivenHere(g)) this.add(g); else this.given.add(g);
  }

  /** Is the parameter `g` of what is said here, or of one that is another reading of it? */
  private isGivenHere(g: ElementRecord): boolean {
    const owner = this.model.get(g.ownerId ?? '');
    if (owner === undefined || this.said.has(owner)) return true;
    return [...redefinedClosure(this.model, owner), ...generalizationsOf(this.model, owner.id)].some((o) => isUsage(o.eClass) && this.said.has(o));
  }
}

/**
 * Is `f` a parameter of a constraint or a calculation definition? Each usage of one is a relation of its own, over what it gives the
 * parameter: `limit : Limit { in m = a; }` says nothing of the b another usage gives it. A port or a part has its directed features as
 * it has any other, whoever names them.
 */
const isParameterOfRelation = (model: Model, f: ElementRecord): boolean =>
  f.attrs.direction !== undefined && ['ConstraintDefinition', 'CalculationDefinition'].includes(model.get(f.ownerId ?? '')?.eClass ?? '');

const isCalculation = (el: ElementRecord): boolean => el.eClass === 'CalculationDefinition' || el.eClass === 'CalculationUsage';

/** The expressions `at` holds: as the author wrote them, and as the reading has them, where a name of a connection's end is what it is connected to. */
function textsOf(model: Model, at: ElementRecord): Set<string> {
  const words = [writtenModel(model).get(at.id), at].flatMap((e) => FIELDS.flatMap((field) => e?.attrs[field] ?? []));
  // Between braces a reading keeps what is not read, for no reader of expressions to take.
  return new Set(words.filter((w): w is string => typeof w === 'string' && w.trim() !== '' && !/^\{ [^]* \}$/.test(w)));
}
