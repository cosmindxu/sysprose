/**
 * WHAT THE MODEL STATES of the values a contract question reads, beside its promises, its bindings and its flows: the value a
 * feature is given (`attribute t : Real = c.y + d.y;`) and what is asserted (`assert constraint { v == 2.0 * t }`).
 *
 * They are the axiom rows of the worklist `verify` proves from ({@link obligationsOf}), so no two commands read one differently.
 * What is done here is to say of WHICH INSTANCE each is: a row of a type T holds of every part that is a T, so at the part `P::S::c2`
 * its `y` is `P::S::c2::y`, and a feature the part redefines goes by the name it has there.
 *
 * A statement may stand anywhere in the system and be about a value in question: in a part beside it, in the interface that joins two
 * ports. So all that is stated of a system, from its root down, is one list ({@link FactIndex.stated}), and which of it a question
 * meets is told by the names each reads. One this tool does not read is in the list too, with what it is about, and so with
 * everything below that: a `w` given whole (`= new V(…)`) has its `w.m` from there.
 *
 * What a fact may be used for is the asker's: {@link Fact} says what it is and where it is written, never what follows.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isUsage, refSegments } from '@core/index';
import { isRead } from './account';
import { resolveFullName } from './bind';
import { isConnectedEnd, usagesWithEnds, type UsageWithEnds } from './connected-ends';
import type { ContractVariable } from './contracts';
import { isLiteralValueAxiom } from './consistency';
import { defaultGivesWay, isStructuredByType, sharedDefinitions } from './defining-equation';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { isKindOf } from './metaclasses';
import { rowElement, unreadRowRefusal, type Obligation } from './obligations';
import { AGAIN } from './one-thing';
import { otherNameOf } from './other-name';
import { featureNamed, STEP_KINDS, writtenModel } from './path-values';
import { isType, stepIn } from './promises';
import { isRequirementElement, standsOutright } from './requirement-clauses';

/** A value read, by the name its instance has. */
export interface ReadName {
  name: string;
  featureId: ElementId;
}

export interface Fact {
  /** The worklist's row, or one made for what the worklist does not list. */
  row: Obligation;
  /** What it reads, each by the name it has in the part the fact is of. */
  vars: ContractVariable[];
  /** The part it is of, by name; empty for what a package states. */
  place: string;
  /** The part that has it, where `place` is an attribute or a port of it (`v` of `:>> v { :>> m = 2.0; }`). */
  part?: string;
  kind: 'assert' | 'value';
  /** Of a value: the name of the feature it is the value of. */
  of?: string;
  /** Only a `default`, or the value at the start: another may be given. */
  soft: boolean;
  /** Of a value: a requirement or a package gives it, so no part can have another. */
  said?: true;
  /** The usages on the way to what it reads: where one may be absent, so may the fact. */
  through: ElementRecord[];
  /** Why it is not read. */
  refusal?: { reason: string; detail: string };
  /** Of one that is not read: what it is about, each with all that is below it; absent where that is not told, and it may be anything. */
  about?: readonly string[];
  /** What its text names: `max(y, 1.0)` is worked out to be a number where y has one, and is a formula of y all the same. */
  names?: readonly string[];
  /** Of one that is not read and joins two values: with nothing else said of the one, it says nothing of the other. */
  joins?: true;
  /** The words for one that is no value and no assert. */
  called?: string;
}

/** Where a name leads: the part that holds the value, the usages on the way, and the feature there. */
interface Place {
  name: string;
  chain: readonly ElementRecord[];
}

/** A part, and each it is in, from the inside out: what is written in the body of a usage names what is around it too. */
type Levels = readonly Place[];

/** All that is stated from one type or usage of a package down. */
interface Tree {
  facts: Fact[];
  /** The parts that hold a binding or a flow. */
  joining: string[];
  /** The parts something is stated of, or of one in them. */
  parts: { name: string; part: ElementRecord }[];
}

export interface Stated extends Tree {
  /** The types and usages of a package it is stated from, by name. */
  roots: Map<string, ElementRecord>;
  /** The variants gone into, by place. */
  variants: ReadonlySet<string>;
}

const isPackage = (el: ElementRecord | undefined): boolean => el === undefined || el.eClass.endsWith('Package');
const isConnection = (el: ElementRecord): boolean => isKindOf(el.eClass, 'ConnectionUsage');
const isBehaviour = (el: ElementRecord): boolean => isKindOf(el.eClass, 'ActionUsage') && !isKindOf(el.eClass, 'ConstraintUsage');
const stated = (f: ElementRecord): boolean => f.attrs.value !== undefined && f.attrs.value !== null;
/** Only a `default`, or a value at the start. */
const isSoft = (g: ElementRecord): boolean => g.attrs.defaultValue === true || g.attrs.initialValue === true;
const levelsOf = (at: Place): Place[] => at.chain.map((_, up) => ({ name: up === 0 ? at.name : at.name.split('::').slice(0, -up).join('::'), chain: at.chain.slice(0, at.chain.length - up) }));

const NAME = String.raw`(?:'(?:\\.|[^'\\])*'|[\p{L}_][\p{L}\p{N}_]*)`;
const PATH = new RegExp(String.raw`^\s*${NAME}(?:\s*\.\s*${NAME})*\s*$`, 'u');
const PATHS = new RegExp(String.raw`(?<![\p{L}\p{N}_.:'])${NAME}(?:\s*(?:\.|::)\s*${NAME})*`, 'gu');
/** Of an assertion that is a relation of what it names, as each reader sees, but by a function none of them works out. */
export const CALLS_UNREAD: Exclude<Obligation['encodable'], true> = { reason: 'unread-definition', detail: 'it calls a function that is not read here' };
/** What a relation is written with and names nothing. */
const WORDS: ReadonlySet<string> = new Set(['and', 'or', 'xor', 'not', 'implies', 'true', 'false', 'if', 'else']);
/** The most parts of one system that are gone into. */
const MOST = 5000;

const keyOf = (f: Fact): string => [f.row.element.id, f.place, f.of ?? '', ...f.vars.map((v) => v.qualifiedName)].join('\n');

/** The element a row's id begins with: `x@P::s1` and `x#2` are of x. */
const baseOf = (id: ElementId): ElementId => id.replace(/[#@].*$/, '') as ElementId;
/** And the one of the text that one of the reading stands for ({@link AGAIN}). */
const asWritten = (id: ElementId): ElementId => baseOf(id.slice(id.lastIndexOf(AGAIN) + (id.includes(AGAIN) ? AGAIN.length : 1)));

export class FactIndex {
  private readonly asserts = new Map<ElementId, Obligation[]>();
  private readonly values = new Map<ElementId, Obligation[]>();
  /** What a package asserts, of the parts it names. */
  private readonly loose: Obligation[] = [];
  /** What `assert s1.c.ok;` asserts, by what that stands in: a constraint of another, which has its rows where it is written. */
  private readonly naming = new Map<ElementId, { el: ElementRecord; path: string[] }[]>();
  private readonly looseNaming: { el: ElementRecord; path: string[] }[] = [];
  /** The bindings and the flows that are equalities. */
  private readonly joins: ReadonlySet<ElementId>;
  /** The rows of each constraint, asserted or not. */
  private readonly bodies = new Map<ElementId, Obligation[]>();
  private readonly roots = new Map<string, ElementRecord>();
  /** Each requirement something satisfies, by the name of its usage there ({@link DefiningEquations.usageNameOf}). */
  private readonly satisfied = new Map<string, ElementRecord>();
  private readonly joining: ReadonlySet<ElementId>;
  private readonly trees = new Map<string, Tree>();
  private readonly others = new Map<string, Place | 'unread' | undefined>();
  private withEnds: ReadonlyMap<ElementId, UsageWithEnds> | undefined;
  private leading: ReadonlySet<ElementId> | undefined;
  private crossing: Map<string, Fact[]> | undefined;

  constructor(
    private readonly model: Model,
    readonly worklist: readonly Obligation[],
    /** The bindings and the flows that are equalities. */
    joins: readonly ElementId[],
    /** What the equalities read. */
    private readonly joined: readonly ElementId[] = [],
  ) {
    this.joining = new Set(joins.flatMap((id) => model.get(id)?.ownerId ?? []));
    this.joins = new Set(joins.map(baseOf));
    const put = (map: Map<ElementId, Obligation[]>, id: ElementId, o: Obligation): void => void map.set(id, [...(map.get(id) ?? []), o]);
    const naming = new Set<ElementId>();
    for (const el of model.ofKind('ConstraintUsage')) {
      if (el.attrs.isLibrary === true || el.attrs.requirementRole !== 'assert') continue;
      const path = model.relationshipsFrom(el.id).map((r) => r.attrs.chain).find((c): c is string => typeof c === 'string');
      const names = path === undefined ? [] : refSegments(path);
      if (names.length < 2) continue;
      naming.add(el.id);
      const owner = this.ownerOf(el);
      if (owner === undefined || isPackage(owner)) this.looseNaming.push({ el, path: names });
      else this.naming.set(owner.id, [...(this.naming.get(owner.id) ?? []), { el, path: names }]);
    }
    for (const o of worklist) {
      const isOwn = o.instance === undefined;
      const el = o.source === 'assert' || o.source === 'constraint' ? rowElement(model, o) : undefined;
      if (el !== undefined && isOwn) put(this.bodies, el.id, o);
      if (el !== undefined && naming.has(el.id)) continue;
      if (o.role !== 'axiom') continue;
      if (o.source === 'feature-value') put(this.values, o.instance?.baseId ?? o.element.id, o);
      else if (el !== undefined && isOwn) {
        const owner = el?.ownerId == null ? undefined : model.get(el.ownerId);
        if (owner === undefined || isPackage(owner)) this.loose.push(o);
        else put(this.asserts, owner.id, o);
      }
    }
    for (const s of model.ofKind('Satisfy')) {
      const requirement = s.target?.[0] === undefined ? undefined : model.get(s.target[0]);
      if (requirement !== undefined) this.satisfied.set(sharedDefinitions(model).usageNameOf(requirement), requirement);
    }
    for (const el of model.all()) {
      if (el.attrs.isLibrary === true || el.ownerId === null || !isPackage(model.get(el.ownerId)) || (!isType(el) && !isUsage(el.eClass))) continue;
      const name = effectiveQualifiedName(model, el.id);
      if (!this.roots.has(name)) this.roots.set(name, el);
    }
  }

  private ownerOf(el: ElementRecord | undefined): ElementRecord | undefined {
    return el?.ownerId == null ? undefined : this.model.get(el.ownerId);
  }

  private kindsOf(el: ElementRecord): ElementRecord[] {
    return [el, ...generalizationsOf(this.model, el.id)].filter((g) => g.attrs.isLibrary !== true);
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

  /** Has the value of `f` features of its own, so that what gives it whole says something of each? */
  isWhole(f: ElementRecord): boolean {
    if (STEP_KINDS.has(f.eClass) || isConnection(f)) return true;
    if (f.eClass === 'AttributeUsage') return isStructuredByType(this.model, f);
    return isUsage(f.eClass) && !isBehaviour(f) && this.model.typesOf(f.id).some((t) => t.attrs.isLibrary !== true && effectiveFeatures(this.model, t.id).some((x) => x.attrs.isLibrary !== true && isUsage(x.eClass)));
  }

  /**
   * From the part `from`, the steps `steps` as they are named in `decl`, a type of it: the names they have there. The last is the
   * feature `last`, where that is given. What is not found keeps its name.
   */
  private walk(from: Levels, decl: ElementRecord, steps: readonly string[], last?: ElementId, around: ReadonlySet<string> = new Set()): Place & { found: boolean } {
    let at = from;
    let scope: ElementRecord | undefined = decl;
    let found = true;
    for (const [i, step] of steps.entries()) {
      const end: ElementRecord | undefined = i === steps.length - 1 && last !== undefined ? this.model.get(last) : undefined;
      const written: ElementRecord | undefined = end ?? (scope === undefined ? undefined : this.named(scope, step));
      const { name, chain }: Place = at[0]!;
      const here: ElementRecord | undefined = written === undefined || !found || chain.length === 0 ? undefined : stepIn(this.model, chain[chain.length - 1]!, written);
      found &&= here !== undefined;
      // By another name of the part, the part: `r.y` is `c1.y` where r is c1.
      const other = here === undefined ? undefined : this.other(at, here, around);
      at =
        other !== undefined && other !== 'unread'
          ? levelsOf(other)
          : [{ name: `${name}::${here === undefined ? step : (effectiveNameOf(this.model, here) ?? step)}`, chain: here === undefined ? chain : [...chain, here] }, ...at];
      scope = written;
    }
    return { ...at[0]!, found };
  }

  /**
   * What `f`, a feature of the part `at` begins with, is another name of: a part ({@link otherNameOf}), or what a value or a connected
   * end is given whole by the path to it (`attribute w : V = d.v;`), looked up in what is around it too. `unread` where it is one and
   * which is not told.
   */
  private other(at: Levels, f: ElementRecord, around: ReadonlySet<string> = new Set()): Place | 'unread' | undefined {
    if (!this.isWhole(f)) return undefined;
    const key = `${at[0]!.name} ${f.id}`;
    if (around.has(key)) return 'unread';
    if (this.others.has(key)) return this.others.get(key);
    const other = this.readOther(at, f, new Set([...around, key]));
    this.others.set(key, other);
    return other;
  }

  private readOther(at: Levels, f: ElementRecord, around: ReadonlySet<string>): Place | 'unread' | undefined {
    const scope = at[0]!.chain[at[0]!.chain.length - 1];
    const way = scope === undefined ? undefined : otherNameOf(this.model, scope, f);
    if (Array.isArray(way)) {
      let to = at;
      for (const step of way) {
        const next = stepIn(this.model, to[0]!.chain[to[0]!.chain.length - 1]!, step);
        const name = next === undefined ? undefined : effectiveNameOf(this.model, next);
        if (next === undefined || name === undefined) return 'unread';
        const again = this.other(to, next, around);
        if (again === 'unread') return 'unread';
        to = again === undefined ? [{ name: `${to[0]!.name}::${name}`, chain: [...to[0]!.chain, next] }, ...to] : levelsOf(again);
      }
      return to[0];
    }
    if (way === undefined && STEP_KINDS.has(f.eClass)) return undefined;
    const line = [f, ...redefinedClosure(this.model, f)].filter((g) => g.attrs.isLibrary !== true);
    const given = line.find(stated);
    if (given === undefined) return way;
    const text = String(given.attrs.value);
    // An end is what this connection says it is, whatever a general of it says.
    if (!PATH.test(text) || (!isConnectedEnd(given) && (isSoft(given) || (way === 'unread' && this.saidOtherwise(scope!, line))))) return 'unread';
    return this.reach(at, given, refSegments(text), around) ?? 'unread';
  }

  /** Is one of `line`, features of `scope`, bound, or a subset of another? */
  private saidOtherwise(scope: ElementRecord, line: readonly ElementRecord[]): boolean {
    const ids = new Set(line.map((g) => g.id));
    return (
      line.some((g) => this.subsettedBy(g, line).length > 0) ||
      this.kindsOf(scope).some((k) => this.model.children(k.id).some((b) => isKindOf(b.eClass, 'BindingConnectorAsUsage') && [b.source?.[0], b.target?.[0]].some((id) => id !== undefined && ids.has(id))))
    );
  }

  /** What `g`, one of `line`, says it is a subset of, and how it names it. */
  private subsettedBy(g: ElementRecord, line: readonly ElementRecord[]): { to: ElementRecord; names: string[] }[] {
    return this.model.relationshipsFrom(g.id).flatMap((r) => {
      if (r.eClass !== 'Subsetting' && r.eClass !== 'ReferenceSubsetting') return [];
      const to = r.target?.[0] === undefined ? undefined : this.model.get(r.target[0]);
      if (to === undefined || to.attrs.isLibrary === true || line.some((x) => x.id === to.id)) return [];
      const name = effectiveNameOf(this.model, to);
      return [{ to, names: typeof r.attrs.chain === 'string' ? refSegments(r.attrs.chain) : name === undefined ? [] : [name] }];
    });
  }

  /** Where `names`, written beside `by`, lead: looked up in what holds it, and then in what is around that. */
  private reach(at: Levels, by: ElementRecord, names: readonly string[], around: ReadonlySet<string> = new Set()): Place | undefined {
    if (names.length === 0) return undefined;
    let decl = this.ownerOf(by);
    let up = 0;
    // What an end is connected to is named beside the connection.
    if (isConnectedEnd(by)) [decl, up] = [this.ownerOf(decl), 1];
    for (; decl !== undefined && !isPackage(decl) && up < at.length; decl = this.ownerOf(decl), up += 1) {
      if (effectiveFeatures(this.model, decl.id).some((f) => f.attrs.isLibrary !== true && effectiveNameOf(this.model, f) === names[0])) {
        const head = featureNamed(this.model, decl.id, names[0]!);
        // One of two, or itself.
        if (head === undefined || head.id === by.id || redefinedClosure(this.model, by).some((g) => g.id === head.id)) return undefined;
        const to = this.walk(at.slice(up), decl, names, undefined, around);
        return to.found ? { name: to.name, chain: to.chain } : undefined;
      }
      if (isType(decl)) break;
    }
    const of = this.packaged(resolveFullName(this.model, names[0]!, by.ownerId));
    if (of === undefined || names.length === 1) return of;
    const to = this.walk([of], of.chain[0]!, names.slice(1), undefined, around);
    return to.found ? { name: to.name, chain: to.chain } : undefined;
  }

  /** `el` as a place, where it is a usage of a package of the model. */
  private packaged(el: ElementRecord | undefined): Place | undefined {
    if (el === undefined || el.attrs.isLibrary === true || !isUsage(el.eClass) || !isPackage(this.ownerOf(el))) return undefined;
    return { name: effectiveQualifiedName(this.model, el.id), chain: [el] };
  }

  /** Is each name in `text` a value found from there, or a function of a library? */
  private isNamedWhole(at: Levels, by: ElementRecord, text: string): boolean {
    return (text.match(PATHS) ?? []).every((path) => {
      if (WORDS.has(path)) return true;
      const el = path.includes('::') ? resolveFullName(this.model, path, by.ownerId) : undefined;
      if (el !== undefined) return el.attrs.isLibrary === true || this.packaged(el) !== undefined;
      return !path.includes('::') && this.reach(at, by, refSegments(path)) !== undefined;
    });
  }

  /** What the text `text`, written beside `by`, names of the system; `undefined` where that is not told. */
  private namedIn(at: Levels, by: ElementRecord, text: string): string[] | undefined {
    const out: string[] = [];
    for (const path of text.match(PATHS) ?? []) {
      const names = refSegments(path);
      if (names[0] === 'self' || names[0] === 'that' || names[0] === 'this') return undefined;
      if (path.includes('::')) {
        const el = resolveFullName(this.model, path, by.ownerId);
        if (el === undefined || el.attrs.isLibrary === true || !isUsage(el.eClass)) continue;
        // Of a type by its name, and so of any part that is one.
        const of = this.packaged(el);
        if (of === undefined) return undefined;
        out.push(of.name);
        continue;
      }
      // `'the value of m in the variation …'`: the reading put a reason in place of what is written.
      if (names.length === 1 && /\s/.test(names[0]!) && this.reach(at, by, names) === undefined) return undefined;
      // The longest part of it that is a feature: `c.y.num` is about c's y.
      for (let n = names.length; n > 0; n -= 1) {
        const to = this.reach(at, by, names.slice(0, n));
        if (to === undefined) continue;
        out.push(to.name);
        break;
      }
    }
    return out;
  }

  /**
   * Where the name of the value `v` leads. `P::S::c::«satisfy R»::lim` is what the part has of the requirement R it satisfies: `part` is
   * then the part, and the walk goes on in R.
   */
  private placeOf(v: ReadName): { to: Place & { found: boolean }; part?: Place & { found: boolean }; steps: number; at: string } | undefined {
    const r = this.rootOf(v.name);
    if (r === undefined) return undefined;
    const usage = r.steps.findIndex((s) => this.satisfied.has(s));
    const from: Levels = [{ name: r.at, chain: [r.root] }];
    if (usage < 0) return { to: this.walk(from, r.root, r.steps, r.steps.length === 0 ? undefined : v.featureId), steps: r.steps.length, at: r.at };
    const part = this.walk(from, r.root, r.steps.slice(0, usage));
    const requirement = this.satisfied.get(r.steps[usage]!)!;
    const to = this.walk([{ name: `${part.name}::${r.steps[usage]}`, chain: [requirement] }], requirement, r.steps.slice(usage + 1), v.featureId);
    return { to, part, steps: r.steps.length, at: r.at };
  }

  /** The name the value `v` has in the part its name leads to: `P::S::c::y` is `P::S::c2::z` where S has `part c2 :>> c;` and that `:>> y` as z. */
  settled(v: ReadName): string {
    return this.placeOf(v)?.to.name ?? v.name;
  }

  /** The name of the part `name` names, where that is another name of it. */
  settledPart(name: string): string {
    const r = this.rootOf(name);
    if (r === undefined || r.steps.some((s) => this.satisfied.has(s))) return name;
    return this.walk([{ name: r.at, chain: [r.root] }], r.root, r.steps).name;
  }

  /** `o`, a row of `owner`, as it holds of the part `at` begins with; where that is a requirement, of its subject as the part `subject`. */
  private placed(o: Obligation, owner: ElementRecord, at: Levels, kind: Fact['kind'], soft: boolean, subject?: Place): Fact {
    const el = rowElement(this.model, o);
    const definitions = sharedDefinitions(this.model);
    const frames = el === undefined ? undefined : definitions.readersOf(el, o.vars.map((v) => v.path));
    const about = subject === undefined ? undefined : effectiveFeatures(this.model, at[0]!.chain[0]!.id).find((f) => f.attrs.requirementRole === 'subject');
    // The elements around the owner, each with the part it is of.
    const around: { prefix: string; decl: ElementRecord; at: Levels }[] = [];
    for (let [e, up]: [ElementRecord | undefined, number] = [owner, 0]; e !== undefined && !isPackage(e) && up < at.length; e = this.ownerOf(e), up += 1) {
      around.push({ prefix: `${effectiveQualifiedName(this.model, e.id)}::`, decl: e, at: at.slice(up) });
      if (isType(e)) break;
    }
    // What the nearest of them that has a feature of that name has of a general of it, is its own: `d.v.m` in s1 is of s1's d, whoever says what d is.
    const having = (head: string | undefined): (typeof around)[number] | undefined => around.find((a) => effectiveFeatures(this.model, a.decl.id).some((f) => f.attrs.isLibrary !== true && effectiveNameOf(this.model, f) === head));
    const inherited = (name: string, head: string | undefined): (typeof around)[number] | undefined => {
      const by = having(head);
      const general = by && this.kindsOf(by.decl).find((g) => name.startsWith(`${effectiveQualifiedName(this.model, g.id)}::`));
      return general && { prefix: `${effectiveQualifiedName(this.model, general.id)}::`, decl: general, at: by.at };
    };
    const through = new Set(at[0]?.chain.slice(1) ?? []);
    const vars = o.vars.map((v): ContractVariable => {
      const f = this.model.get(v.featureId);
      const frame = frames?.get(v.path);
      const name = frame === undefined || f === undefined ? v.qualifiedName : `${frame.instance}::${effectiveNameOf(this.model, f) ?? v.path.split('.').pop()!}`;
      const [head, ...below] = refSegments(v.path);
      const from = around.find((a) => name.startsWith(a.prefix)) ?? inherited(name, head);
      // `c.y` has the name `C::y` where the type gives y a number, and is that of the c around it all the same.
      const by = from === undefined && below.length > 0 ? having(head) : undefined;
      let own = name;
      if (about !== undefined && head === effectiveNameOf(this.model, about)) {
        const to = this.walk(levelsOf(subject!), about, below, below.length === 0 ? undefined : v.featureId);
        own = to.name;
        for (const e of [...to.chain.slice(1, below.length === 0 ? undefined : -1)]) through.add(e);
      } else if (from !== undefined) {
        const to = this.walk(from.at, from.decl, name.slice(from.prefix.length).split('::'), v.featureId);
        own = to.name;
        for (const e of to.chain.slice(1, -1)) through.add(e);
      } else if (by !== undefined) {
        const to = this.walk(by.at, by.decl, [head!, ...below], v.featureId);
        own = to.name;
        for (const e of to.chain.slice(1, -1)) through.add(e);
      } else own = this.settled({ name, featureId: v.featureId });
      return { ...v, qualifiedName: own, instance: { path: own.split('::').slice(0, -1).join('::'), reader: frame?.reader ?? f?.ownerId ?? v.featureId, enclosing: [] } };
    });
    const whole = o.vars.find((v) => this.model.get(v.featureId) !== undefined && this.isWhole(this.model.require(v.featureId)));
    const refusal =
      unreadRowRefusal(o) ??
      (o.encodable === true && !isRead(o) ? CALLS_UNREAD : undefined) ??
      (o.encodable !== true ? o.encodable : whole === undefined ? undefined : { reason: 'unread-definition', detail: `\`${whole.path}\` is there with all it has, and what that says of each is not read` });
    const holder = at.find((p) => !['AttributeUsage', 'PortUsage'].includes(p.chain.at(-1)?.eClass ?? ''))?.name;
    const fact: Fact = { row: o, vars, place: at[0]?.name ?? '', ...(holder === undefined || holder === at[0]?.name ? {} : { part: holder }), kind, soft, through: [...through] };
    // Not all it names is among what it reads.
    const written = el === undefined ? undefined : writtenModel(this.model).get(o.instance?.baseId ?? o.element.id);
    const text = kind === 'value' ? written?.attrs.value : (written?.attrs.expression ?? o.expression);
    const names = el === undefined || typeof text !== 'string' ? undefined : this.namedIn(at, kind === 'value' ? el : { ...el, ownerId: owner.id }, text);
    if (refusal === undefined) return names === undefined || names.length === 0 ? fact : { ...fact, names };
    const said = names === undefined ? undefined : [...new Set([...vars.map((v) => v.qualifiedName), ...names])];
    const isTold = said !== undefined && this.isNamedWhole(at, { ...el!, ownerId: owner.id }, String(text));
    // What it depends on and is not found among these, it is about all the same: then it may be about anything, unless each name in it is found.
    const isAmong = (id: ElementId): boolean => {
      const f = this.model.get(id);
      const own = f && effectiveNameOf(this.model, f);
      return own !== undefined && said!.some((n) => n.split('::').includes(own));
    };
    return { ...fact, refusal, ...(said === undefined || o.readsAnything === true || (!isTold && (o.unreadDeps ?? []).some((id) => !isAmong(id))) ? { names: said ?? [] } : { about: said }) };
  }

  /** Is the statement `id` a fact of the system `at`, read or not? One that has a row somewhere is not therefore said of this one. */
  isSaidOf(at: string, id: ElementId): boolean {
    let own = this.saidOf.get(at);
    if (own === undefined) {
      // With what a binding in the package makes one of its values: `bind s.t = cc.y;` says of s what is said of cc.
      const names = [`${at}::?`];
      let read = this.stated([]);
      for (let k = 0; k < names.length; ) {
        k = names.length;
        read = this.stated(names.map((name) => ({ name, featureId: '' as ElementId })));
        for (const ends of this.looseJoins()) if (ends.some((n) => read.roots.has(this.rootOf(n)?.at ?? ''))) names.push(...ends.filter((n) => !names.includes(n)));
      }
      const { facts, parts } = read;
      // A binding or a flow is an equality of each part that has what it stands in.
      const holders = new Set(parts.flatMap((p) => this.kindsOf(p.part)).filter((g) => this.joining.has(g.id)));
      const joins = [...holders].flatMap((g) => this.model.descendants(g.id)).filter((e) => this.joins.has(e.id));
      own = new Set([...facts.flatMap(({ row }) => [row.element.id, row.instance?.baseId ?? row.element.id, row.instance?.featureId ?? row.element.id]), ...joins.map((e) => e.id)].map(asWritten));
      this.saidOf.set(at, own);
    }
    const written = asWritten(id);
    if (own.has(written)) return true;
    // What an end is said to be is what its connection states over its ends, which is a fact of the thing the connection is in.
    const above = this.model.has(written) ? this.model.ancestors(written) : [];
    const end = above.findIndex((e) => typeof e.attrs.endUnread === 'string');
    const holder = end < 0 ? undefined : above[end + 2];
    return holder !== undefined && !isPackage(holder);
  }
  private readonly saidOf = new Map<string, ReadonlySet<ElementId>>();

  /** The two ends, by their names, of each binding and each flow of a package. */
  private looseJoins(): readonly string[][] {
    return (this.loosely ??= [...this.joins].flatMap((id) => {
      const el = this.model.get(id);
      const ends = [el?.source?.[0], el?.target?.[0]].filter((x) => x !== undefined && this.model.has(x)).map((x) => effectiveQualifiedName(this.model, x!));
      return el !== undefined && isPackage(this.model.get(el.ownerId ?? '')) && ends.length === 2 ? [ends] : [];
    }));
  }
  private loosely?: readonly string[][];

  /** Is one of the features `of`, by any of its names, read by a row or an equality there is? Of what is not known to be about any, it may. */
  isRead(of: readonly ElementId[]): boolean {
    const line = (id: ElementId): ElementId[] => { const f = this.model.get(id); return f === undefined ? [id] : [id, ...redefinedClosure(this.model, f).map((g) => g.id)]; };
    this.readIds ??= new Set([...this.joined, ...this.worklist.flatMap((o) => (o.encodable === true ? o.vars.map((v) => v.featureId) : []))].flatMap(line));
    return of.length === 0 || of.some((id) => line(id).some((x) => this.readIds!.has(x)));
  }
  private readIds: Set<ElementId> | undefined;

  /** What `assert s1.c.ok;` says, written in the part `at` begins with: what `ok` says, of the part that has it. */
  private ofNamed(at: Levels, { el, path }: { el: ElementRecord; path: string[] }): Fact[] {
    const to = this.reach(at, el, path);
    const its = to?.chain.at(-1);
    const words = `assert ${path.join('.')}`;
    const unread = (about: readonly (string | undefined)[]): Fact[] => [this.unlisted(el, at[0] ?? { name: '', chain: [] }, words, 'it names a constraint that is not read here', about, { kind: 'assert' })];
    if (to === undefined || its === undefined || to.chain.length < 2) return unread([undefined]);
    const rows = [its, ...redefinedClosure(this.model, its)].map((g) => ({ g, rows: this.bodies.get(g.id) ?? [] })).find((x) => x.rows.length > 0);
    const owner = rows && this.ownerOf(rows.g);
    const has = levelsOf(to).slice(1);
    if (rows === undefined || owner === undefined) return unread([has[0]?.name]);
    const facts = rows.rows.map((o) => this.placed(o, owner, has, 'assert', false));
    return facts;
  }

  /** What gives `f` a value: the nearest, and each fixed one that redefines away none of it. */
  private valuesOf(f: ElementRecord): { g: ElementRecord; soft: boolean }[] {
    const line = [f, ...redefinedClosure(this.model, f)].filter((g) => stated(g) && g.attrs.isLibrary !== true);
    const over = (g: ElementRecord): boolean => line.some((o) => o.id !== g.id && redefinedClosure(this.model, o).some((x) => x.id === g.id));
    return line
      .map((g) => ({ g, soft: isSoft(g) }))
      .filter(({ g, soft }) => !(over(g) && soft) && !defaultGivesWay(this.model, g));
  }

  /** What the part `at` begins with, or the requirement `subject` satisfies, is given for its feature `f`. */
  private valueFacts(at: Levels, f: ElementRecord, name: string, subject?: Place): Fact[] {
    const out: Fact[] = [];
    const put = (fact: Fact): void => void out.push({ ...fact, of: name, ...(fact.about === undefined ? {} : { about: [...new Set([name, ...fact.about])] }) });
    for (const { g, soft } of this.valuesOf(f)) {
      const owner = this.ownerOf(g);
      if (owner === undefined) continue;
      const rows = this.values.get(g.id) ?? [];
      const own = rows.find((o) => o.instance === undefined);
      if (own === undefined) continue;
      const fact = this.placed(own, owner, at, 'value', soft, subject);
      if (fact.refusal !== undefined && subject === undefined) {
        // Refused where it is written, and read where the part has it.
        const system = at.at(-1)?.name;
        const there = rows
          .filter((o) => o.instance?.featureId === f.id && o.encodable === true && unreadRowRefusal(o) === undefined)
          .map((o) => this.placed(o, this.ownerOf(f) ?? owner, at, 'value', soft))
          // The row of a usage of this one is of that usage's parts.
          .find((x) => x.vars.every((v) => { const of = this.rootOf(v.qualifiedName); return of === undefined || of.steps.length === 0 || of.at === system; }));
        if (there !== undefined) {
          put(there);
          continue;
        }
      }
      put(fact);
    }
    return out;
  }

  /** What the kinds of `as` assert, of the part `at` begins with: `as` is that part, or another name of it. */
  private assertFacts(at: Levels, as: ElementRecord): Fact[] {
    const kinds = this.kindsOf(as);
    const own = kinds.flatMap((g) => this.model.children(g.id));
    const named = kinds.flatMap((g) => (this.naming.get(g.id) ?? []).flatMap((n) => this.ofNamed(at, n)));
    const written = kinds.flatMap((g) =>
      (this.asserts.get(g.id) ?? []).map((o) => {
        const id = rowElement(this.model, o)?.id;
        // One a more special type writes anew: what then holds of it is the other's to say.
        const anew = own.some((c) => c.id !== id && redefinedClosure(this.model, c).some((x) => x.id === id));
        return this.placed(o, g, at, 'assert', anew);
      }),
    );
    return [...written, ...named];
  }

  /** A statement the worklist has no row for, or none that says what it does: `el` says `says` of `about`. */
  unlisted(el: ElementRecord, at: Place, says: string, detail: string, about: readonly (string | undefined)[], more: Partial<Fact> = {}): Fact {
    const row: Obligation = {
      requirement: null,
      shortId: '',
      subject: null,
      role: 'axiom',
      source: 'feature-value',
      element: { id: el.id, eClass: el.eClass, qualifiedName: this.model.qualifiedName(el.id) },
      expression: says,
      node: null,
      vars: [],
      sortPerVar: {},
      scaled: false,
      encodable: { reason: 'unread-definition', detail },
      nonlinear: false,
      verifiedBy: [],
      method: null,
      evidence: [],
      status: 'not-encodable',
    };
    return { row, vars: [], place: at.name, kind: 'value', soft: false, through: at.chain.slice(1), refusal: { reason: 'unread-definition', detail }, ...(about.some((a) => a === undefined) ? {} : { about: about as string[] }), ...more };
  }

  /** The elements a statement stands in, or that have a part one stands in: no other is gone into. */
  private leads(): ReadonlySet<ElementId> {
    if (this.leading !== undefined) return this.leading;
    const out = new Set<ElementId>([...this.asserts.keys(), ...this.naming.keys(), ...this.joining]);
    for (const el of this.model.all()) {
      if (el.attrs.isLibrary === true || (!isType(el) && !isUsage(el.eClass))) continue;
      const owner = this.ownerOf(el);
      if (owner !== undefined && (stated(el) || this.subsettedBy(el, [el]).length > 0)) out.add(owner.id);
    }
    return (this.leading = this.withAll(out));
  }

  /** `of`, and all that has one of them for a part or a general, on and on. */
  private withAll(of: Iterable<ElementId>): ReadonlySet<ElementId> {
    const out = new Set(of);
    const mine = this.model.all().filter((el) => el.attrs.isLibrary !== true && (isType(el) || isUsage(el.eClass)));
    const above = new Map<ElementId, ElementId[]>();
    const under = (id: ElementId, of: ElementId): void => void above.set(id, [...(above.get(id) ?? []), of]);
    for (const el of mine) {
      for (const g of generalizationsOf(this.model, el.id)) under(g.id, el.id);
      for (const f of effectiveFeatures(this.model, el.id)) under(f.id, el.id);
    }
    const queue = [...out];
    for (const id of queue) {
      for (const up of above.get(id) ?? []) {
        if (out.has(up)) continue;
        out.add(up);
        queue.push(up);
      }
    }
    return out;
  }

  /**
   * What is said of the system `root` in another one of a package, by its name: `part w { assert constraint { s1.c.y <= 1.0 } }`, or
   * by a reference that is given a part of it. Only those are gone into in which something names another.
   */
  private saidElsewhere(root: string): readonly Fact[] {
    if (this.crossing === undefined) {
      const names = new Set([...[...this.roots.values()].filter((r) => isUsage(r.eClass)).map((r) => effectiveNameOf(this.model, r)), ...this.model.ofKind('Alias').map((a) => a.declaredName)]);
      const pointing = new Set<ElementId>();
      for (const el of this.model.all()) {
        const owner = this.ownerOf(el);
        if (el.attrs.isLibrary === true || owner === undefined || isPackage(owner)) continue;
        const texts = [el.attrs.value, el.attrs.expression, el.attrs.chain, el.attrs.sourceChain, el.attrs.targetChain].filter((t) => typeof t === 'string');
        const isNamed = texts.some((t) => (t.match(PATHS) ?? []).some((path) => refSegments(path).some((n) => names.has(n)))) || [...(el.source ?? []), ...(el.target ?? [])].some((id) => this.packaged(this.model.get(id)) !== undefined);
        if (isNamed) for (let at: ElementRecord | undefined = el; at !== undefined && !isPackage(at); at = this.ownerOf(at)) if (isType(at) || isUsage(at.eClass)) pointing.add(at.id);
      }
      const from = pointing.size === 0 ? pointing : this.withAll(pointing);
      this.crossing = new Map();
      for (const [name, el] of this.roots) {
        if (!isUsage(el.eClass) || !from.has(el.id) || isRequirementElement(el)) continue;
        for (const f of this.treeOf(name, el, new Set()).facts) {
          const of = new Set([...f.vars.map((v) => v.qualifiedName), ...(f.about ?? f.names ?? [])].map((n) => this.rootOf(n)?.at));
          for (const at of of) if (at !== undefined && at !== name) this.crossing.set(at, [...(this.crossing.get(at) ?? []), f]);
        }
      }
    }
    return this.crossing.get(root) ?? [];
  }

  /** All that is stated of the type or usage `root` of a package, called `name`, and of what it has. */
  private treeOf(name: string, root: ElementRecord, variants: ReadonlySet<string>): Tree {
    const key = [name, ...[...variants].filter((v) => v.startsWith(`${name}::`)).sort()].join('\n');
    const hit = this.trees.get(key);
    if (hit !== undefined) return hit;
    const tree: Tree = { facts: [], joining: [], parts: [] };
    this.trees.set(key, tree);
    const leads = this.leads();
    const seen = new Set<string>();
    const put = (facts: readonly Fact[]): void => {
      for (const f of facts) {
        if (!seen.has(keyOf(f))) tree.facts.push(f);
        seen.add(keyOf(f));
      }
    };
    let room = MOST;
    const visit = (at: Levels, as: ElementRecord, acts: boolean): void => {
      const here = at[0]!;
      tree.parts.push({ name: here.name, part: as });
      room -= 1;
      if (this.kindsOf(as).some((g) => this.joining.has(g.id))) tree.joining.push(here.name);
      // What is asserted in an action holds while that is done, if it is.
      put(this.assertFacts(at, as).map((f) => (acts && f.refusal === undefined ? { ...f, refusal: { reason: 'unread-definition', detail: 'asserted in an action, and so only of when that is done' }, about: f.vars.map((v) => v.qualifiedName) } : f)));
      if (isConnection(as)) put(this.openEnds(at, as));
      const called = new Map<string, number>();
      for (const f of effectiveFeatures(this.model, as.id)) {
        if (f.attrs.isLibrary === true || isRequirementElement(f) || isKindOf(f.eClass, 'ConstraintUsage')) continue;
        const own = effectiveNameOf(this.model, f) ?? `«${f.eClass}»`;
        called.set(own, (called.get(own) ?? 0) + 1);
        const place: Place = { name: `${here.name}::${own}${called.get(own) === 1 ? '' : `#${called.get(own)}`}`, chain: [...here.chain, f] };
        if (f.attrs.isVariant === true && !variants.has(place.name)) continue;
        const other = this.other(at, f);
        if (other === 'unread' && !(isConnection(as) && f.attrs.isEnd === true)) put([this.givenWhole(at, f, place)]);
        else if (other === undefined && !this.isWhole(f)) put(this.valueFacts(at, f, place.name));
        if (other === undefined && !STEP_KINDS.has(f.eClass)) put(this.subsets(at, f, place));
        if (!leads.has(f.id) || !(this.isWhole(f) || isBehaviour(f) || f.eClass === 'AttributeUsage')) continue;
        if (here.chain.some((e) => e.id === f.id)) {
          put([this.unlisted(f, place, '', 'a part within one of its own kind', [place.name], { called: `what is stated of \`${place.name}\`` })]);
          continue;
        }
        if (room <= 0) {
          if (room === 0) put([this.unlisted(root, { name, chain: [root] }, '', `it has more than ${MOST} parts`, [name], { called: `what is stated of every part of \`${name}\`` })]);
          room = -1;
          continue;
        }
        visit(other === undefined || other === 'unread' ? [place, ...at] : [other, ...at], f, acts || isBehaviour(f));
      }
    };
    visit([{ name, chain: [root] }], root, isBehaviour(root));
    return tree;
  }

  /** `f` is given whole by what is no path to one other, or may be given anew. */
  private givenWhole(at: Levels, f: ElementRecord, place: Place): Fact {
    const line = [f, ...redefinedClosure(this.model, f)].filter((g) => g.attrs.isLibrary !== true);
    const given = line.find(stated);
    const name = place.name.split('::').pop()!;
    if (given === undefined) {
      const of = line.flatMap((g) => this.subsettedBy(g, line).map(({ names }) => this.reach(at, g, names)?.name));
      return this.unlisted(f, place, '', 'it is bound to another, or one of others, and which is not told', [place.name, ...(of.length === 0 ? [undefined] : of)], { of: place.name, called: `what \`${place.name}\` is` });
    }
    const written = writtenModel(this.model).get(given.id)?.attrs.value ?? given.attrs.value;
    return this.unlisted(given, at[0]!, `${name} == ${String(written)}`, 'it is given whole, and what that says of each thing it has is not read', [place.name, ...(this.namedIn(at, given, String(written)) ?? [undefined])], { of: place.name, soft: isSoft(given) });
  }

  /** `attribute t : Real :> c.y;`: t is c's y, or there is none. */
  private subsets(at: Levels, f: ElementRecord, place: Place): Fact[] {
    const line = [f, ...redefinedClosure(this.model, f)].filter((g) => g.attrs.isLibrary !== true);
    return line.flatMap((g) =>
      this.subsettedBy(g, line).map(({ names }) =>
        this.unlisted(g, at[0]!, `${place.name.split('::').pop()!} :> ${names.join('.')}`, 'a subset, and what that says of its value is not read', [place.name, this.reach(at, g, names)?.name], { joins: true, called: `\`${place.name.split('::').pop()!} :> ${names.join('.')}\` in \`${at[0]!.name}\`` }),
      ),
    );
  }

  /** What a connection states over an end this tool does not read what it is connected to, it may state of either of the two. */
  private openEnds(at: Levels, connection: ElementRecord): Fact[] {
    this.withEnds ??= new Map(usagesWithEnds(this.model).map((u) => [u.usage.id, u]));
    const u = this.withEnds.get(connection.id);
    if (u === undefined || !this.leads().has(connection.id)) return [];
    const ends = effectiveFeatures(this.model, connection.id).filter((e) => u.ends.some((x) => x.id === e.id || redefinedClosure(this.model, e).some((g) => g.id === x.id)));
    const open = ends.filter((e) => { const o = this.other(at, e); return o === undefined || o === 'unread'; });
    if (open.length === 0) return [];
    const here = at[0]!;
    const sides = u.kept === true ? [undefined] : ([['source', 'sourceChain'], ['target', 'targetChain']] as const).map(([side, chain]) => {
      const el = connection[side]?.[0] === undefined ? undefined : this.model.get(connection[side][0]);
      const names = typeof connection.attrs[chain] === 'string' ? refSegments(connection.attrs[chain]) : el === undefined ? [] : [effectiveNameOf(this.model, el) ?? ''];
      return this.reach(at.slice(1), { ...connection, id: '' as ElementId }, names)?.name;
    });
    const said = open.map((e) => e.attrs.endUnread).find((why): why is string => typeof why === 'string');
    return [this.unlisted(connection, here, '', said ?? `what ${open.map((e) => `\`${effectiveNameOf(this.model, e) ?? ''}\``).join(' and ')} is connected to is not read here`, [...open.map((e) => `${here.name}::${effectiveNameOf(this.model, e) ?? ''}`), ...sides], { called: `what \`${here.name}\` states over its ends` })];
  }

  /** The places on the way the name `n` goes that are variants. */
  variantsOn(n: string): string[] {
    const r = this.rootOf(n);
    if (r === undefined || r.steps.length < 2 || r.steps.some((x) => this.satisfied.has(x))) return [];
    const way = this.walk([{ name: r.at, chain: [r.root] }], r.root, r.steps);
    const names = way.name.split('::');
    const from = names.length - way.chain.length + 1;
    return way.chain.flatMap((e, i) => (e.attrs.isVariant === true ? [names.slice(0, from + i).join('::')] : []));
  }

  /**
   * All that is stated in the systems the values `names` are in, and of what that reads in turn elsewhere; and the parts that hold a
   * binding or a flow.
   */
  stated(names: readonly ReadName[]): Stated {
    const variants = new Set<string>();
    const out: Stated = { facts: [], joining: [], parts: [], roots: new Map(), variants };
    const seen = new Set<string>();
    const queue: ReadName[] = [...names];
    const had = new Set<string>();
    const take = (facts: readonly Fact[]): void => {
      for (const f of facts) {
        out.facts.push(f);
        had.add(keyOf(f));
        queue.push(...f.vars.map((v) => ({ name: v.qualifiedName, featureId: v.featureId })), ...(f.about ?? []).map((name) => ({ name, featureId: '' as ElementId })));
      }
    };
    take(this.loose.map((o) => { const el = rowElement(this.model, o)!; return this.placed(o, this.ownerOf(el) ?? el, [], 'assert', false); }));
    take(this.looseNaming.flatMap((n) => this.ofNamed([], n)));
    for (const n of queue) {
      const key = n.featureId === '' ? `${n.name} ` : n.name;
      if (seen.has(key)) continue;
      seen.add(key);
      const r = this.rootOf(n.name);
      if (r === undefined) continue;
      // A system has a variant where something asked is of it: no other is gone into.
      const more = this.variantsOn(n.name).filter((v) => !variants.has(v));
      for (const v of more) variants.add(v);
      if (r.steps.length > 0 && (!out.roots.has(r.at) || more.length > 0)) {
        out.roots.set(r.at, r.root);
        const tree = this.treeOf(r.at, r.root, variants);
        out.parts.push(...tree.parts.filter((p) => !out.parts.some((o) => o.name === p.name)));
        out.joining.push(...tree.joining.filter((j) => !out.joining.includes(j)));
        const ofNoPart = isRequirementElement(r.root) || standsOutright(this.model, r.root);
        take(this.saidElsewhere(r.at).filter((f) => !had.has(keyOf(f))));
        take(tree.facts.filter((f) => !had.has(keyOf(f))).map((f) => (ofNoPart && f.kind === 'value' ? { ...f, said: true } : f)));
      }
      // What a package gives, and what a requirement gives to a feature of its own: of no part of a system.
      const inRequirement = r.steps.some((s) => this.satisfied.has(s));
      if (!inRequirement && r.steps.length > 0) continue;
      const to = n.featureId === '' ? undefined : this.placeOf(n);
      const end = to?.to.chain[to.to.chain.length - 1];
      if (to === undefined || end === undefined || !to.to.found || this.isWhole(end)) continue;
      const holder: Place = r.steps.length === 0 ? { name: '', chain: [] } : { name: to.to.name.split('::').slice(0, -1).join('::'), chain: to.to.chain.slice(0, -1) };
      take(this.valueFacts(r.steps.length === 0 ? [] : levelsOf(holder), end, to.to.name, to.part).map((f): Fact => ({ ...f, said: true })));
    }
    return out;
  }

  /** What the requirement `id`, or one it specialises, asserts of what it is about. */
  inRequirement(id: ElementId): Obligation[] {
    return [id, ...generalizationsOf(this.model, id).map((g) => g.id)].flatMap((g) => this.asserts.get(g) ?? []);
  }

  /** Is the value `f` gives a plain one, that reads no other? One that is not read may read any. */
  isPlain(f: Fact): boolean {
    return f.kind === 'value' && f.refusal === undefined && (isLiteralValueAxiom(this.model, f.row) || f.vars.every((v) => v.qualifiedName === f.of));
  }

  /** The type or usage of a package the value `name` is in. */
  systemOf(name: string): string | undefined {
    return this.rootOf(name)?.at;
  }
}

/** What one statement is about, for {@link meeting}. */
export interface Says {
  /** The values; absent where that is not told. */
  about: readonly string[] | undefined;
  /** Each is one with all that is below it. */
  whole: boolean;
  /** With nothing else said of one of these, it says nothing of the others: how a value is had, of what it is had from. */
  free: readonly string[];
}

/**
 * Which of `said` a question about the values `asked` meets: what is about one of them, what is about a value one of those is about,
 * and so on. How a value is had that nothing else speaks of is left out of both lists; `beside` is what speaks of other values alone.
 */
export function meeting(asked: readonly string[], said: readonly Says[]): { met: Set<number>; beside: Set<number> } {
  const names = [...new Set([...asked, ...said.flatMap((x) => x.about ?? [])])].sort();
  const wholes = new Set(said.flatMap((x) => (x.whole ? (x.about ?? []) : [])));
  /** The first of `names` that is not before `name`. */
  const from = (name: string): number => {
    let [low, high] = [0, names.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (names[mid]! < name) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const touched = (name: string, whole: boolean): string[] => {
    const out = [name];
    for (let end = name.lastIndexOf('::'); end > 0; end = name.lastIndexOf('::', end - 1)) if (wholes.has(name.slice(0, end))) out.push(name.slice(0, end));
    if (whole) for (let i = from(`${name}::`); i < names.length && names[i]!.startsWith(`${name}::`); i += 1) out.push(names[i]!);
    return out;
  };
  const touches = said.map((x) => new Set((x.about ?? []).flatMap((n) => touched(n, x.whole))));
  const users = new Map<string, Set<number>>();
  for (const [i, of] of touches.entries()) for (const n of of) users.set(n, (users.get(n) ?? new Set()).add(i));
  const inQuestion = new Set(asked.flatMap((n) => touched(n, false)));
  const live = new Set(said.keys());
  const idle = (i: number): boolean => said[i]!.free.some((n) => touched(n, said[i]!.whole).every((t) => !inQuestion.has(t) && [...(users.get(t) ?? [])].every((u) => u === i)));
  const check = [...live];
  for (const i of check) {
    if (!live.has(i) || !idle(i)) continue;
    live.delete(i);
    for (const n of touches[i]!) {
      users.get(n)?.delete(i);
      check.push(...(users.get(n) ?? []));
    }
  }
  // What may be about anything is met, and joins no two others.
  const met = new Set([...live].filter((i) => said[i]!.about === undefined));
  const reached = new Set(inQuestion);
  for (const n of reached) {
    for (const i of users.get(n) ?? []) {
      if (met.has(i)) continue;
      met.add(i);
      for (const t of touches[i]!) reached.add(t);
    }
  }
  return { met, beside: new Set([...live].filter((i) => !met.has(i))) };
}
