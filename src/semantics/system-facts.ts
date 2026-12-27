/**
 * WHAT THE MODEL STATES of the values a contract question reads, beside its promises, its bindings and its flows: the value a
 * feature is given (`attribute t : Real = c.y + d.y;`) and what is asserted (`assert constraint { v == 2.0 * t }`).
 *
 * They are the axiom rows of the worklist `verify` proves from ({@link obligationsOf}), so no two commands read one differently.
 * What is done here is to say of WHICH INSTANCE each is: a row of a type T holds of every part that is a T, so at the part `P::S::c2`
 * its `y` is `P::S::c2::y`, and a feature the part redefines goes by the name it has there.
 *
 * What a fact may be used for is the asker's: {@link Fact} says what it is and where it is written, never what follows.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isUsage } from '@core/index';
import { REQUIREMENT_KINDS } from '@core/metamodel';
import type { ContractVariable } from './contracts';
import { resolveFullName } from './bind';
import { isLiteralValueAxiom } from './consistency';
import { after, isSign, tokensOf, WORDS } from './expression-tokens';
import { defaultGivesWay, sharedDefinitions } from './defining-equation';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { rowElement, unreadRowRefusal, type Obligation } from './obligations';
import { STEP_KINDS } from './path-values';
import { isType, partsAlong, stepIn } from './promises';

/** A value read, by the name its instance has. */
export interface ReadName {
  name: string;
  featureId: ElementId;
}

export interface Fact {
  /** The worklist's row. */
  row: Obligation;
  /** What it reads, each by the name it has in the part the fact is of. */
  vars: ContractVariable[];
  /** The part it is of, by name; empty for what a package states. */
  place: string;
  kind: 'assert' | 'value';
  /** Of a value: the name of the feature it is the value of. */
  of?: string;
  /** Only a `default`, or the value at the start: another may be given. */
  soft: boolean;
  /** Is it a value of a requirement, or of a package: part of what the contracts say, which no design may give anew? */
  ofContract: boolean;
  /** The usages on the way to what it reads: where one may be absent, so may the fact. */
  through: ElementRecord[];
  /** Why the worklist does not carry it. */
  refusal?: { reason: string; detail: string };
}

/** Where a name leads: the part that holds the value, the usages on the way, and the feature there. */
interface Place {
  name: string;
  chain: readonly ElementRecord[];
}

const REQUIREMENTS = new Set<string>(REQUIREMENT_KINDS);

const isPackage = (el: ElementRecord | undefined): boolean => el === undefined || el.eClass.endsWith('Package');

export class FactIndex {
  private readonly asserts = new Map<ElementId, Obligation[]>();
  private readonly values = new Map<ElementId, Obligation[]>();
  /** What a package asserts, of the parts it names. */
  private readonly loose: Obligation[] = [];
  private readonly roots = new Map<string, ElementRecord>();
  private readonly constants = new Map<string, boolean>();

  constructor(
    private readonly model: Model,
    worklist: readonly Obligation[],
  ) {
    const put = (map: Map<ElementId, Obligation[]>, id: ElementId, o: Obligation): void => void map.set(id, [...(map.get(id) ?? []), o]);
    for (const o of worklist) {
      if (o.role !== 'axiom') continue;
      if (o.source === 'feature-value') put(this.values, o.instance?.baseId ?? o.element.id, o);
      else if (o.source === 'assert' && o.instance === undefined) {
        const el = rowElement(model, o);
        const owner = el?.ownerId == null ? undefined : model.get(el.ownerId);
        if (owner === undefined || isPackage(owner)) this.loose.push(o);
        else put(this.asserts, owner.id, o);
      }
    }
    for (const el of model.all()) {
      if (el.attrs.isLibrary === true || el.ownerId === null || !isPackage(model.get(el.ownerId)) || (!isType(el) && !isUsage(el.eClass))) continue;
      const name = effectiveQualifiedName(model, el.id);
      if (!this.roots.has(name)) this.roots.set(name, el);
    }
  }

  /** The type or usage of a package `name` begins with, and the steps after it. */
  private rootOf(name: string): { root: ElementRecord; at: string; steps: string[] } | undefined {
    for (let end = name.length; end > 0; end = name.lastIndexOf('::', end - 1)) {
      const at = name.slice(0, end);
      const root = this.roots.get(at);
      if (root !== undefined) return { root, at, steps: end === name.length ? [] : name.slice(end + 2).split('::') };
    }
    return undefined;
  }

  /** The feature `name` names in `scope`, one it redefines away included: whoever wrote the name may have read a general of it. */
  private named(scope: ElementRecord, name: string): ElementRecord | undefined {
    const is = (f: ElementRecord): boolean => f.attrs.isLibrary !== true && effectiveNameOf(this.model, f) === name;
    return effectiveFeatures(this.model, scope.id).find(is) ?? generalizationsOf(this.model, scope.id).flatMap((g) => this.model.children(g.id)).find((f) => isUsage(f.eClass) && is(f));
  }

  /**
   * From the part `from`, the steps `steps` as they are named in `decl`, a type of it: the names they have there. The last is the
   * feature `last`, where that is given. What is not found keeps its name.
   */
  private walk(from: Place, decl: ElementRecord, steps: readonly string[], last?: ElementId): Place & { found: boolean } {
    let name = from.name;
    let scope: ElementRecord | undefined = decl;
    const chain = [...from.chain];
    let found = true;
    for (const [i, step] of steps.entries()) {
      const end: ElementRecord | undefined = i === steps.length - 1 && last !== undefined ? this.model.get(last) : undefined;
      const written: ElementRecord | undefined = end ?? (scope === undefined ? undefined : this.named(scope, step));
      const here: ElementRecord | undefined = written === undefined || !found ? undefined : stepIn(this.model, chain[chain.length - 1]!, written);
      found &&= here !== undefined;
      // By another name of the part, the part: `r.y` is `c1.y` where r is c1.
      const way = here === undefined ? [] : (partsAlong(this.model, chain[chain.length - 1]!, [here]) ?? [here]);
      name = [name, ...(way.length === 0 ? [step] : way.map((e) => effectiveNameOf(this.model, e) ?? step))].join('::');
      chain.push(...way);
      scope = written;
    }
    return { name, chain, found };
  }

  /** The name the value `v` has in the part its name leads to: `P::S::c::y` is `P::S::c2::z` where S has `part c2 :>> c;` and that `:>> y` as z. */
  settled(v: ReadName): string {
    const r = this.rootOf(v.name);
    return r === undefined || r.steps.length === 0 ? v.name : this.walk({ name: r.at, chain: [r.root] }, r.root, r.steps, v.featureId).name;
  }

  /** `o`, a row of `owner`, as it holds of the part `at`. */
  private placed(o: Obligation, owner: ElementRecord, at: Place, kind: Fact['kind'], soft: boolean): Fact {
    const el = rowElement(this.model, o);
    const definitions = sharedDefinitions(this.model);
    const frames = el === undefined ? undefined : definitions.readersOf(el, o.vars.map((v) => v.path));
    // The elements around the owner, each with the part it is of.
    const around: { prefix: string; decl: ElementRecord; at: Place }[] = [];
    for (let [e, up]: [ElementRecord | undefined, number] = [owner, 0]; e !== undefined && !isPackage(e) && up < at.chain.length; e = e.ownerId === null ? undefined : this.model.get(e.ownerId), up += 1) {
      const chain = at.chain.slice(0, at.chain.length - up);
      around.push({ prefix: `${effectiveQualifiedName(this.model, e.id)}::`, decl: e, at: { name: at.name.split('::').slice(0, up === 0 ? undefined : -up).join('::'), chain } });
      if (isType(e)) break;
    }
    const through = new Set(at.chain.slice(1));
    const vars = o.vars.map((v): ContractVariable => {
      const f = this.model.get(v.featureId);
      const frame = frames?.get(v.path);
      const name = frame === undefined || f === undefined ? v.qualifiedName : `${frame.instance}::${effectiveNameOf(this.model, f) ?? v.path.split('.').pop()!}`;
      const from = around.find((a) => name.startsWith(a.prefix));
      let own = name;
      if (from !== undefined) {
        const to = this.walk(from.at, from.decl, name.slice(from.prefix.length).split('::'), v.featureId);
        own = to.name;
        for (const e of to.chain.slice(1, -1)) through.add(e);
      } else own = this.settled({ name, featureId: v.featureId });
      return { ...v, qualifiedName: own, instance: { path: own.split('::').slice(0, -1).join('::'), reader: frame?.reader ?? f?.ownerId ?? v.featureId, enclosing: [] } };
    });
    const refusal = unreadRowRefusal(o) ?? (o.encodable === true ? undefined : o.encodable);
    return { row: o, vars, place: at.name, kind, soft, ofContract: false, through: [...through], ...(refusal === undefined ? {} : { refusal }) };
  }

  /** What the part `at` is given for its feature `f`: the nearest value, and each fixed one that redefines away none of it. */
  private valueFacts(at: Place, f: ElementRecord, name: string): Fact[] {
    const line = [f, ...redefinedClosure(this.model, f)].filter((g) => g.attrs.value !== undefined && g.attrs.value !== null && g.attrs.isLibrary !== true);
    const over = (g: ElementRecord): boolean => line.some((o) => o.id !== g.id && redefinedClosure(this.model, o).some((x) => x.id === g.id));
    const out: Fact[] = [];
    // The limit of a requirement, or a constant of a package: who has another gives it anew under a name of its own.
    const holder = at.chain[at.chain.length - 1];
    const ofContract = holder === undefined || REQUIREMENTS.has(holder.eClass);
    for (const g of line) {
      const given = g.attrs.defaultValue === true || g.attrs.initialValue === true;
      if (over(g) && given) continue;
      const soft = given && !(ofContract && g.attrs.initialValue !== true);
      if (defaultGivesWay(this.model, g)) continue;
      const owner = g.ownerId === null ? undefined : this.model.get(g.ownerId);
      if (owner === undefined) continue;
      const rows = this.values.get(g.id) ?? [];
      const own = rows.find((o) => o.instance === undefined);
      if (own === undefined) continue;
      const fact = this.placed(own, owner, at, 'value', soft);
      if (fact.refusal !== undefined) {
        // Refused where it is written, and read where the part has it.
        const there = rows.find((o) => o.instance?.featureId === f.id && o.encodable === true && unreadRowRefusal(o) === undefined);
        if (there !== undefined) {
          out.push({ ...this.placed(there, this.model.get(f.ownerId!) ?? owner, at, 'value', soft), of: name, ofContract });
          continue;
        }
      }
      out.push({ ...fact, of: name, ofContract });
    }
    return out;
  }

  private assertFacts(at: Place): Fact[] {
    const part = at.chain[at.chain.length - 1]!;
    const kinds = [part, ...generalizationsOf(this.model, part.id)].filter((g) => g.attrs.isLibrary !== true);
    const own = kinds.flatMap((g) => this.model.children(g.id));
    return kinds.flatMap((g) =>
      (this.asserts.get(g.id) ?? []).map((o) => {
        const id = rowElement(this.model, o)?.id;
        // One a more special type writes anew: what then holds of it is the other's to say.
        const anew = own.some((c) => c.id !== id && redefinedClosure(this.model, c).some((x) => x.id === id));
        return this.placed(o, g, at, 'assert', anew);
      }),
    );
  }

  /** Every fact of the parts and values `names` name, and of what those facts read in turn. */
  about(names: readonly ReadName[]): Fact[] {
    const out: Fact[] = [];
    const places = new Set<string>();
    const seen = new Set<string>();
    const queue = [...names];
    const take = (facts: readonly Fact[]): void => {
      for (const f of facts) {
        out.push(f);
        queue.push(...f.vars.map((v) => ({ name: v.qualifiedName, featureId: v.featureId })));
      }
    };
    for (const n of queue) {
      if (seen.has(n.name)) continue;
      seen.add(n.name);
      const r = this.rootOf(n.name);
      if (r === undefined) continue;
      const to = this.walk({ name: r.at, chain: [r.root] }, r.root, r.steps, r.steps.length === 0 ? undefined : n.featureId);
      // A part that is within itself has no last place.
      if (new Set(to.chain.map((e) => e.id)).size !== to.chain.length) continue;
      const segments = to.name.split('::');
      const end = to.chain[to.chain.length - 1]!;
      const isPart = (el: ElementRecord): boolean => isType(el) || STEP_KINDS.has(el.eClass);
      for (let k = 1; k <= to.chain.length; k += 1) {
        const holder = to.chain[k - 1]!;
        const at = segments.slice(0, r.at.split('::').length + k - 1).join('::');
        if (!isPart(holder) || places.has(at)) continue;
        places.add(at);
        take(this.assertFacts({ name: at, chain: to.chain.slice(0, k) }));
      }
      if (!to.found) take(this.ofItsSubject(n));
      if (!to.found || end.eClass !== 'AttributeUsage' && STEP_KINDS.has(end.eClass)) continue;
      if (r.steps.length === 0) take(this.valueFacts({ name: '', chain: [] }, end, to.name));
      else take(this.valueFacts({ name: segments.slice(0, -1).join('::'), chain: to.chain.slice(0, -1) }, end, to.name));
    }
    take(this.loose.map((o) => this.placed(o, this.model.get(rowElement(this.model, o)?.ownerId ?? '') ?? rowElement(this.model, o)!, { name: '', chain: [] }, 'assert', false)));
    return out;
  }

  /**
   * Is the value `v` names one of a requirement or a package that comes to the same whoever is held to it: given, and worked out from no
   * other but such ones? One worked out from the subject is another for each part.
   */
  isConstant(v: ReadName): boolean {
    let known = this.constants.get(v.name);
    if (known === undefined) {
      const f = this.model.get(v.featureId);
      const owner = f?.ownerId == null ? undefined : this.model.get(f.ownerId);
      const facts = f === undefined || !(isPackage(owner) || REQUIREMENTS.has(owner!.eClass)) ? [] : this.about([v]).filter((x) => x.kind === 'value');
      const given = new Set(facts.map((x) => x.of));
      known = given.has(v.name) && facts.every((x) => x.ofContract && !x.soft && x.refusal === undefined && x.vars.every((w) => given.has(w.qualifiedName)));
      this.constants.set(v.name, known);
    }
    return known;
  }

  /** The value of a requirement, asked for as of the part held to it: another for each, and read for none. */
  private ofItsSubject(n: ReadName): Fact[] {
    const f = this.model.get(n.featureId);
    if (f?.ownerId == null || !REQUIREMENTS.has(this.model.get(f.ownerId)?.eClass ?? '')) return [];
    const row = [f, ...redefinedClosure(this.model, f)].flatMap((g) => this.values.get(g.id) ?? [])[0];
    if (row === undefined) return [];
    return [{ row, vars: [], place: '', kind: 'value', of: n.name, soft: false, ofContract: true, through: [], refusal: { reason: 'unread-definition', detail: 'a value of the requirement that is no constant' } }];
  }

  /** What the requirement `id`, or one it specialises, asserts of what it is about. */
  inRequirement(id: ElementId): Obligation[] {
    return [id, ...generalizationsOf(this.model, id).map((g) => g.id)].flatMap((g) => this.asserts.get(g) ?? []);
  }

  /** Is the value `f` gives a plain one, that reads no other? */
  isPlain(f: Fact): boolean {
    return f.kind === 'value' && (isLiteralValueAxiom(this.model, f.row) || f.vars.every((v) => v.qualifiedName === f.of)) && !this.readsUnlisted(f);
  }

  /** Does its text read what {@link Fact.vars} does not list: the names of one that is not read, or the arguments of a call that is not? */
  readsUnlisted(f: Fact): boolean {
    const el = this.model.get(f.row.instance?.baseId ?? f.row.element.id);
    if (typeof el?.attrs.value !== 'string') return false;
    const tokens = tokensOf(el.attrs.value);
    const names = tokens.flatMap((t, i) => (t.is === 'name' && !WORDS.has(t.text) ? [{ text: t.text, called: isSign(tokens[after(tokens, i)], '(') }] : []));
    if (f.refusal === undefined && !names.some((n) => n.called)) return false;
    // A function of the library gives of its arguments alone; one of the model may read what is around it.
    return names.some((n) => !n.called || resolveFullName(this.model, n.text, el.ownerId)?.attrs.isLibrary !== true);
  }
}
