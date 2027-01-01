/**
 * The instances a link is in, and what is allocated to it in each: `allocate f to s1.n.l` puts f on the `l` of the `n` of
 * `s1`, read from where the allocation is written, and not on the one of `s2`. An instance is a path of features from the
 * package down. Two paths are one instance where the model says so: a value or a binding (`ref part r = n1`, `bind r = n1`,
 * SysML v2 §7.13.3), a subset of a feature that has one value (KerML 7.3.4.4), a redefinition (7.3.4.5), and what follows on
 * both. Where a path may be another's instance and nothing says which (a reference with no value, one of several parts), what
 * is allocated through it is `maybe` on the others: neither left out nor counted as there. A flow has instances in the same
 * way: `c1.h` and `c2.h` are two, `c1.h` and `r.h` with `r = c1` are one, and the `h` of `part c [3]` are three.
 */
import { globalName, isUsage, refSegments, type ElementId, type ElementRecord, type Model } from '@core/index';
import { FLOW_KINDS, ALLOCATION_KINDS, LINK_KINDS } from '../validation/rules-allocation';
import { resolveFullName } from './bind';
import { effectiveFeatures, generalizationsOf, redefinedClosure } from './inheritance';
import { asSelected, nameOf } from './instance-read';
import { multiplicityBounds } from './variability';

/** An exchange allocated to a link of the family of the one asked about. */
export interface Allocated {
  al: ElementRecord;
  flow: ElementRecord;
}

/** One exchange on a link: the flow, and which instance of it. */
export interface Carrying {
  flow: ElementRecord;
  key: string;
}

/**
 * Exchanges that may be on the link of an instance. `together`: all on one such link, somewhere, so over it alone they are
 * over. `beside`: not whether they are on this link is open, but whether they are exchanges beside the ones counted.
 */
export interface Maybe {
  flows: Carrying[];
  through: string;
  together: boolean;
  beside?: true;
}

/** The link in one instance. */
export interface LinkInstance {
  name: string;
  /** The features and the definitions of the path to it, for what holds in it. */
  path: ElementRecord[];
  sure: Carrying[];
  maybe: Maybe[];
  /** The features and the definitions of the paths to the exchanges on it. */
  from: ElementRecord[];
  /** A part whose exchanges are more than are counted here, with its multiplicity. */
  more?: string;
}

export interface LinkInstances {
  instances: LinkInstance[];
  /** The instances with nothing allocated, where another has something. */
  idle: string[];
}

interface Node {
  key: string;
  el: ElementRecord;
  /** The variant a variation is in the configuration; else `el`. */
  as: ElementRecord;
  parent?: Node;
  /** A flow: the one that it redefines in the end, for a flow has no redefinitions in the model but in its text. */
  first?: ElementRecord;
}

/** More paths than this are not read. */
const MAX_NODES = 4000;
/** More exchanges than this by one path are not counted one by one. */
const MAX_COPIES = 32;
const CONNECTORS: ReadonlySet<string> = new Set(['BindingConnector', 'BindingConnectorAsUsage']);
/** Usages no link is in. */
const LEAVES: ReadonlySet<string> = new Set([...FLOW_KINDS, ...ALLOCATION_KINDS, ...CONNECTORS, 'AttributeUsage', 'EnumerationUsage', 'ConstraintUsage', 'RequirementUsage']);

export class TooManyInstances extends Error {}

const isType = (e: ElementRecord): boolean => isUsage(e.eClass) || e.eClass.endsWith('Definition');
const lineage = (model: Model, f: ElementRecord): ElementRecord[] => [f, ...redefinedClosure(model, f)];

/** How many values a feature has, as written on it or on what it redefines; one where nothing is written. */
export function valuesOf(model: Model, f: ElementRecord): { lo: number; hi: number; written?: string } {
  const written = lineage(model, f).map((g) => g.attrs.multiplicity).find((m): m is string => typeof m === 'string' && m.trim() !== '');
  if (written === undefined) return { lo: 1, hi: 1 };
  const b = multiplicityBounds(written.replace(/\s+/g, ''));
  return typeof b === 'object' ? { ...b, written } : { lo: 0, hi: Infinity, written };
}

/** What `e` is by a reference subsetting (`ref part r ::> n1`), which gives it the features of the other without typing it. */
function referred(model: Model, e: ElementRecord, seen = new Set<ElementId>()): ElementRecord[] {
  if (seen.has(e.id)) return [];
  seen.add(e.id);
  return lineage(model, e).flatMap((g) => model.relationshipsFrom(g.id)).filter((r) => r.eClass === 'ReferenceSubsetting')
    .flatMap((r) => (r.target ?? []).map((t) => model.get(t))).filter((t): t is ElementRecord => t !== undefined && t.attrs.isLibrary !== true && isType(t))
    .flatMap((t) => [t, ...referred(model, t, seen)]);
}

/** The features `e` has, those of what it refers to with them. */
function featuresOf(model: Model, e: ElementRecord): ElementRecord[] {
  const own = effectiveFeatures(model, e.id);
  const of = referred(model, e);
  return of.length === 0 ? [...own] : [...new Map([...own, ...of.flatMap((t) => effectiveFeatures(model, t.id))].map((f) => [f.id, f])).values()];
}

/** What a flow is written to redefine (`flow :>> h`), by the last name of each. */
const redefinedNames = (f: ElementRecord): string[] =>
  (Array.isArray(f.attrs.alsoOf) ? f.attrs.alsoOf.map(String) : []).flatMap((t) => { const m = /^(?::>>|redefines)\s*(.+)$/s.exec(t.trim()); return m === null ? [] : m[1]!.split(',').map((x) => refSegments(x.trim()).pop() ?? ''); });

/** The flows that `f` is written to redefine or subset (`flow g :> h`), as its text names them. */
function flowsAbove(model: Model, f: ElementRecord): { flow: ElementRecord; path: boolean }[] {
  return (Array.isArray(f.attrs.alsoOf) ? f.attrs.alsoOf.map(String) : []).flatMap((t) => {
    const m = /^(?::>>|::>|:>|redefines|subsets|references)\s*(.+)$/s.exec(t.trim());
    return m === null ? [] : m[1]!.split(',').flatMap((x) => {
      const flow = resolveFullName(model, x.trim(), f.ownerId, { exclude: f.id });
      return flow === undefined || !FLOW_KINDS.has(flow.eClass) ? [] : [{ flow, path: /[.:]/.test(x) }];
    });
  });
}

/** The flow `x` as `e` has it: its own or inherited, or the one that redefines it there; undefined where it has none. */
function flowIn(model: Model, e: ElementRecord, x: ElementRecord): ElementRecord | undefined {
  const line = [...new Map([e, ...referred(model, e)].flatMap((t) => [t, ...redefinedClosure(model, t), ...generalizationsOf(model, t.id)]).map((t) => [t.id, t])).values()];
  let found: ElementRecord | undefined;
  const names = new Set<string>();
  for (const f of line.reverse().flatMap((t) => model.children(t.id))) {
    if (!FLOW_KINDS.has(f.eClass) || (f.id !== x.id && (found === undefined || !redefinedNames(f).some((n) => names.has(n))))) continue;
    found = f;
    for (const n of [f.declaredName, ...redefinedNames(f)]) if (typeof n === 'string') names.add(n);
  }
  return found;
}

interface Elements {
  rev: number;
  /** The usages and definitions that are an instance of each type or usage. */
  of: Map<ElementId, ElementRecord[]>;
  /** The types and usages that have each feature. */
  holders: Map<ElementId, ElementRecord[]>;
  roots: ElementRecord[];
  binds: ElementRecord[];
}
const memo = new WeakMap<Model, Elements>();

function elementsOf(model: Model): Elements {
  const hit = memo.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit;
  const out: Elements = { rev: model.rev, of: new Map(), holders: new Map(), roots: [], binds: [] };
  const push = (m: Map<ElementId, ElementRecord[]>, k: ElementId, v: ElementRecord): void => {
    const l = m.get(k);
    if (l === undefined) m.set(k, [v]);
    else if (!l.includes(v)) l.push(v);
  };
  const types = model.all().filter((e) => e.attrs.isLibrary !== true && isType(e) && !LEAVES.has(e.eClass));
  for (const e of types) {
    for (const g of new Set([e, ...referred(model, e)].flatMap((x) => [x, ...generalizationsOf(model, x.id), ...redefinedClosure(model, x)]))) if (g.attrs.isLibrary !== true) push(out.of, g.id, e);
    for (const f of featuresOf(model, e)) if (!LEAVES.has(f.eClass)) push(out.holders, f.id, e);
    if (e.attrs.isVariation === true) for (const v of model.children(e.id)) if (v.attrs.isVariant === true) push(out.holders, v.id, e);
  }
  for (const e of types) {
    const owner = e.ownerId === null ? undefined : model.get(e.ownerId);
    if (isUsage(e.eClass) ? owner === undefined || !isType(owner) : !(out.of.get(e.id) ?? []).some((x) => isUsage(x.eClass))) out.roots.push(e);
  }
  out.binds = model.all().filter((e) => CONNECTORS.has(e.eClass) && e.attrs.isLibrary !== true);
  memo.set(model, out);
  return out;
}

/** A name written with `.` and `::`, a segment at a time, each as it is written. */
function segmentsOf(path: string): string[] {
  const global = globalName(path);
  const out = ((global ?? path).match(/(?:'(?:\\.|[^'\\])*'|[^.:'\s])+/g) ?? []).map((s) => s.trim());
  return global === undefined || out.length === 0 ? out : [`$::${out[0]}`, ...out.slice(1)];
}

/** The path a value is, or undefined: `n1`, `s.n1`, `(P::n1)`. */
function pathValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let text = value.trim();
  while (/^\([^()]*\)$/.test(text)) text = text.slice(1, -1).trim();
  return /^(?:\$::)?(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)(?:\s*(?:::|\.)\s*(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*))*$/.test(text) && !/^(?:null|true|false)$/.test(text) ? text : undefined;
}

/** What a path names from where it is written: the instance, or (`every`) the feature of a type in all of them. */
interface Named {
  nodes: Node[];
  /** A step has several values, and which of them is not said. */
  many: boolean;
}

/**
 * The instances of `link`, with what `allocated` puts on it in each, in the configuration that keeps the variants `kept`.
 *
 * @throws TooManyInstances where the paths are more than are read.
 */
export function linkInstances(model: Model, link: ElementRecord, allocated: readonly Allocated[], kept: ReadonlySet<string>): LinkInstances {
  const all = elementsOf(model);
  const ownerOf = (e: ElementRecord): ElementRecord | undefined => (e.ownerId === null ? undefined : model.get(e.ownerId));
  const typeAround = (e: ElementRecord): ElementRecord | undefined => {
    let o = ownerOf(e);
    while (o !== undefined && !isType(o) && !/Package$/.test(o.eClass)) o = ownerOf(o);
    return o !== undefined && isType(o) ? o : undefined;
  };
  const isA = (e: ElementRecord, x: ElementRecord): boolean => e.id === x.id || (all.of.get(x.id) ?? []).includes(e);
  const owner = typeAround(link);

  // What leads to the link, to where an allocation is written, or to where a binding of such a part is.
  const leads = new Set<ElementId>();
  const lead = (targets: readonly ElementRecord[]): void => {
    const todo = targets.flatMap((t) => [t, ...(all.of.get(t.id) ?? [])]);
    while (todo.length > 0) {
      const e = todo.pop()!;
      if (leads.has(e.id)) continue;
      leads.add(e.id);
      todo.push(...(all.holders.get(e.id) ?? []).flatMap((h) => [h, ...(all.of.get(h.id) ?? [])]));
    }
  };
  const scopes = allocated.map((a) => typeAround(a.al)).filter((x): x is ElementRecord => x !== undefined);
  lead([...(owner === undefined ? [] : [owner]), ...scopes, ...allocated.map((a) => typeAround(a.flow)).filter((x): x is ElementRecord => x !== undefined)]);
  const endOf = (b: ElementRecord, side: 'source' | 'target'): ElementRecord | undefined => (b[side]?.[0] === undefined ? undefined : model.get(b[side]![0]!));
  const binds = all.binds.filter((b) => (['source', 'target'] as const).every((s) => {
    const e = endOf(b, s);
    return e !== undefined && (leads.has(e.id) || LINK_KINDS.has(e.eClass) || lineage(model, e).some((g) => leads.has(g.id)));
  }));
  lead(binds.map(typeAround).filter((x): x is ElementRecord => x !== undefined));

  const nodes = new Map<string, Node>();
  const fresh: Node[] = [];
  /** The variant of the variation `e` that its value names (`part :>> x = x::a`); null where this configuration has another. */
  const chosenOf = new Map<ElementId, ElementRecord | undefined | null>();
  const chosen = (e: ElementRecord): ElementRecord | undefined | null => {
    if (!chosenOf.has(e.id)) chosenOf.set(e.id, choice(e));
    return chosenOf.get(e.id);
  };
  const choice = (e: ElementRecord): ElementRecord | undefined | null => {
    const holder = lineage(model, e).find((g) => g.attrs.value !== undefined);
    const text = holder === undefined ? undefined : pathValue(holder.attrs.value);
    const v = text === undefined ? undefined : resolveFullName(model, text, holder!.ownerId, { exclude: holder!.id });
    if (v === undefined || v.attrs.isVariant !== true) return undefined;
    return kept.has(v.id) || !model.children(v.ownerId!).some((s) => kept.has(s.id)) ? v : null;
  };
  const make = (el: ElementRecord, parent?: Node): Node | undefined => {
    const key = `${parent === undefined ? '' : `${parent.key}/`}${el.id}`;
    const hit = nodes.get(key);
    if (hit !== undefined) return hit;
    if (valuesOf(model, el).hi === 0) return undefined;
    const variant = chosen(el);
    if (variant === null) return undefined;
    // `part c1 : Car { part :>> x = x::a; }` is no car of a configuration that has another x.
    if (kept.size > 0 && effectiveFeatures(model, el.id).some((f) => chosen(f) === null)) return undefined;
    if (nodes.size >= MAX_NODES) throw new TooManyInstances();
    const node: Node = { key, el, as: variant ?? asSelected(model, el, kept) ?? el, ...(parent === undefined ? {} : { parent }) };
    nodes.set(key, node);
    fresh.push(node);
    return node;
  };
  const features = (n: Node): ElementRecord[] => featuresOf(model, n.as);
  const same = (f: ElementRecord, x: ElementRecord): boolean => f.id === x.id || redefinedClosure(model, f).some((g) => g.id === x.id) || (x.attrs.implicit === true && redefinedClosure(model, x).some((g) => g.id === f.id));
  const featureOf = (n: Node, x: ElementRecord): ElementRecord | undefined => features(n).find((g) => same(g, x)) ?? (FLOW_KINDS.has(x.eClass) ? flowIn(model, n.as, x) : undefined);
  const child = (n: Node, x: ElementRecord): Node | undefined => {
    const f = featureOf(n, x);
    const c = f === undefined ? undefined : make(f, n);
    if (c !== undefined && f!.id !== x.id && FLOW_KINDS.has(f!.eClass) && !same(f!, x)) c.first = x;
    return c;
  };
  const named = (n: Node, name: string): ElementRecord | undefined => {
    const fs = features(n);
    return fs.find((g) => nameOf(model, g) === name || g.declaredShortName === name) ?? fs.find((g) => redefinedClosure(model, g).some((x) => x.declaredName === name));
  };
  const conforms = (n: Node, x: ElementRecord): boolean => isA(n.el, x) || isA(n.as, x);

  // Every path that leads there. A feature met again on its own path (a part that holds parts of its kind) is gone into once.
  const walk = (n: Node): void => {
    for (const f of features(n)) {
      if (LEAVES.has(f.eClass) || LINK_KINDS.has(f.eClass) || !(leads.has(f.id) || leads.has(asSelected(model, f, kept)?.id ?? f.id))) continue;
      let depth = 0;
      for (let p: Node | undefined = n; p !== undefined; p = p.parent) if (p.el.id === f.id) depth++;
      if (depth > 1) continue;
      const c = make(f, n);
      if (c !== undefined) walk(c);
    }
  };
  for (const r of all.roots) {
    if (!leads.has(r.id)) continue;
    const n = make(r);
    if (n !== undefined) walk(n);
  }
  const instancesOf = (x: ElementRecord): Node[] => {
    const found = [...nodes.values()].filter((n) => conforms(n, x));
    if (found.length > 0 || x.attrs.isVariant === true) return found;
    // One no usage read here is of: as one of it would be.
    const n = make(x);
    if (n === undefined) return [];
    walk(n);
    return [n];
  };
  // A definition whose every usage is of another configuration, those that hold the variation first; then the owner.
  const varies = (d: ElementRecord): boolean => effectiveFeatures(model, d.id).some((f) => f.attrs.isVariation === true || model.typesOf(f.id).some((t) => t.attrs.isVariation === true));
  if (kept.size > 0) for (const id of leads) if (model.get(id)!.eClass.endsWith('Definition') && varies(model.get(id)!)) instancesOf(model.get(id)!);
  if (owner !== undefined) instancesOf(owner);

  /** The feature `x` as `scope` sees it in the instance `at`: its own, or one of what is around it. */
  const around = (at: Node | undefined, scope: ElementRecord | undefined, x: ElementRecord): Node | undefined => {
    let n = at;
    let s = scope;
    while (n !== undefined && s !== undefined) {
      const c = child(n, x);
      if (c !== undefined) return c;
      const up = typeAround(s);
      n = up !== undefined && n.parent !== undefined && conforms(n.parent, up) ? n.parent : undefined;
      s = up;
    }
    return undefined;
  };
  const elsewhere = (x: ElementRecord): Node[] => {
    const o = typeAround(x);
    if (o === undefined) return [make(x)].filter((n): n is Node => n !== undefined);
    return instancesOf(o).map((n) => child(n, x)).filter((n): n is Node => n !== undefined);
  };
  const isMany = (n: Node): boolean => valuesOf(model, n.el).hi > 1;
  const elementAt = (x: ElementRecord, at: Node | undefined, scope: ElementRecord | undefined): Named => {
    const here = around(at, scope, x);
    const found = here === undefined ? elsewhere(x) : [here];
    return { nodes: found, many: found.some(isMany) };
  };
  const none = (start: Named, head: ElementRecord): boolean => start.nodes.length > 0 || valuesOf(model, head).hi === 0;
  /** The path `text`, written in `scope`, read in the instance `at` of it. `last`: the element it was resolved to. */
  const pathAt = (text: string, at: Node | undefined, scope: ElementRecord | undefined, writtenIn: ElementId | null, exclude: ElementId, last?: ElementRecord): Named | undefined => {
    const segs = segmentsOf(text);
    let head: ElementRecord | undefined;
    let start: Named = { nodes: [], many: false };
    let many = false;
    let cur: Node[] | undefined;
    for (let i = 0, prefix = ''; i < segs.length; i++) {
      prefix = prefix === '' ? segs[i]! : `${prefix}::${segs[i]}`;
      const name = refSegments(segs[i]!)[0] ?? segs[i]!;
      const step = (n: Node): ElementRecord | undefined => (i === segs.length - 1 && last !== undefined ? featureOf(n, last) : undefined) ?? named(n, name);
      if (cur === undefined || (cur.length > 0 && cur.every((n) => step(n) === undefined))) {
        // A name: of a package, a definition, or in a usage of what is no feature of it (a definition, an alias, an import).
        head = resolveFullName(model, prefix, writtenIn, { exclude });
        if (head === undefined && cur !== undefined) return undefined;
        const of = head;
        if (of === undefined || !isUsage(of.eClass)) { cur = undefined; continue; }
        // What an alias of the usage stands for is its own feature.
        const own = (cur ?? []).map((n) => child(n, of)).filter((n): n is Node => n !== undefined);
        start = own.length > 0 && own.length === cur?.length ? { nodes: own, many: own.some(isMany) } : elementAt(of, at, scope);
        many ||= start.many;
        cur = start.nodes;
        continue;
      }
      const next: Node[] = [];
      for (const n of cur) {
        const f = step(n);
        const c = f === undefined ? undefined : last !== undefined && FLOW_KINDS.has(f.eClass) ? child(n, last) : make(f, n);
        if (c !== undefined) next.push(c);
        // One there are none of (`[0]`) is no instance, and that is known.
        else if (f === undefined || valuesOf(model, f).hi > 0) return undefined;
      }
      cur = next;
      many ||= cur.some(isMany);
    }
    if (head === undefined || cur === undefined) return undefined;
    return cur.length === 0 && !none(start, head) ? undefined : { nodes: cur, many };
  };

  /* What the model says two paths have in common. */
  const equal: [Node, Node][] = [];
  const among: { one: Node; of: Node }[] = [];
  /** The references that are no instance of their own: what they equal is one, or nothing says which they are. */
  const open = new Set<Node>();
  const referential = (n: Node): boolean => lineage(model, n.el).some((g) => g.attrs.isRef === true || g.attrs.isEnd === true || g.attrs.direction !== undefined || g.eClass === 'ReferenceUsage');
  const equate = (a: Node, b: Node): void => {
    equal.push([a, b]);
    for (const n of [a, b]) if (referential(n)) open.add(n);
  };
  const relate = (n: Node): void => {
    const line = lineage(model, n.el);
    let said = false;
    const valued = line.find((g) => g.attrs.value !== undefined);
    if (valued !== undefined && chosen(n.el) === undefined) {
      const text = valued.attrs.initialValue === true ? undefined : pathValue(valued.attrs.value);
      const scope = typeAround(valued);
      const to = text === undefined ? undefined : pathAt(text, n.parent, scope, valued.ownerId, valued.id);
      if (to?.nodes.length === 1) {
        equate(n, to.nodes[0]!);
        said = true;
      } else open.add(n);
    }
    for (const g of line) {
      for (const r of model.relationshipsFrom(g.id)) {
        if (r.eClass !== 'Subsetting' && r.eClass !== 'ReferenceSubsetting') continue;
        const t = r.target?.[0] === undefined ? undefined : model.get(r.target[0]);
        if (t === undefined || t.attrs.isLibrary === true || !isUsage(t.eClass)) continue;
        const chain = r.attrs.chain ?? r.attrs.targetChain;
        const to = typeof chain === 'string' ? pathAt(chain, n.parent, typeAround(g), g.ownerId, g.id, t) : elementAt(t, n.parent, typeAround(g));
        if (to === undefined || to.nodes.length !== 1) {
          open.add(n);
          continue;
        }
        said = true;
        if (to.nodes[0] === n) continue;
        if (to.many) among.push({ one: n, of: to.nodes[0]! });
        else equate(n, to.nodes[0]!);
      }
    }
    if (!said && referential(n)) open.add(n);
  };
  for (const b of binds) {
    const scope = typeAround(b);
    for (const at of scope === undefined ? [undefined] : instancesOf(scope)) {
      const [x, y] = (['source', 'target'] as const).map((side) => {
        const e = endOf(b, side)!;
        const chain = b.attrs[`${side}Chain`];
        return typeof chain === 'string' ? pathAt(chain, at, scope, b.ownerId, b.id, e) : elementAt(e, at, scope);
      });
      if (x?.nodes.length === 1 && y?.nodes.length === 1) equate(x.nodes[0]!, y.nodes[0]!);
      else for (const n of [...(x?.nodes ?? []), ...(y?.nodes ?? [])]) open.add(n);
    }
  }

  /* What is allocated where. */
  interface Load {
    flow: ElementRecord;
    on: Node;
    certain: boolean;
    absent: boolean;
    through: string;
    /** The instance the allocation is read in, the flow as it names it from there, and that name. */
    at: Node | undefined;
    from: Node[] | undefined;
    by: string;
    /** The flow is named by its type's feature, from outside the type; and the link is too. */
    wide: boolean;
    both: boolean;
  }
  const loads: Load[] = [];
  // By a path that names no instance here: a part a variant of another configuration has.
  const anywhere: { flow: ElementRecord; from: Node[] | undefined; through: string }[] = [];
  for (const { al, flow } of allocated) {
    const target = model.get(al.target![0]!)!;
    const scope = typeAround(al);
    const read = (side: 'source' | 'target', x: ElementRecord, at: Node | undefined): Named | undefined => {
      const chain = al.attrs[`${side}Chain`];
      return typeof chain === 'string' ? pathAt(chain, at, scope, al.ownerId, al.id, x) : elementAt(x, at, scope);
    };
    const said = (side: 'source' | 'target', x: ElementRecord): string => `\`${typeof al.attrs[`${side}Chain`] === 'string' ? (al.attrs[`${side}Chain`] as string) : (nameOf(model, x) ?? '?')}\``;
    const wideAt = (side: 'source' | 'target', x: ElementRecord, at: Node | undefined): boolean => typeof al.attrs[`${side}Chain`] !== 'string' && around(at, scope, x) === undefined && typeAround(x) !== undefined;
    const { lo, hi } = valuesOf(model, flow);
    if (hi === 0) continue;
    const absent = lo < 1;
    for (const at of scope === undefined ? [undefined] : instancesOf(scope)) {
      const source = read('source', flow, at);
      // There is none of it: a part of `[0]` is on its path.
      if (source !== undefined && source.nodes.length === 0) continue;
      const to = read('target', target, at);
      const through = said('target', target);
      const wide = wideAt('source', flow, at);
      if (to === undefined) {
        if (!anywhere.some((m) => m.flow.id === flow.id && m.from?.[0] === source?.nodes[0])) anywhere.push({ flow, from: source?.nodes, through });
      } else for (const on of to.nodes) loads.push({ flow, on, certain: !to.many && !absent, absent, through, at, from: source?.nodes, by: said('source', flow), wide, both: wide && wideAt('target', target, at) });
    }
  }
  const links: Node[] = owner === undefined ? [make(link)].filter((n): n is Node => n !== undefined) : instancesOf(owner).map((n) => child(n, link)).filter((n): n is Node => n !== undefined);
  // Links of the same instances that subset this one or are subset by it are read too: their paths are met here.
  for (const n of [...links]) if (n.parent !== undefined) for (const f of features(n.parent)) if (LINK_KINDS.has(f.eClass)) make(f, n.parent);
  while (fresh.length > 0) relate(fresh.shift()!);

  /* The classes of paths that are one instance. */
  const up = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (up.has(r)) r = up.get(r)!;
    return r;
  };
  /** The shorter key stands for both, so that a part that is one of its own parts ends. */
  const join = (a: string, b: string): boolean => {
    const [x, y] = [find(a), find(b)];
    if (x === y) return false;
    const [keep, drop] = x.length < y.length || (x.length === y.length && x < y) ? [x, y] : [y, x];
    up.set(drop, keep);
    return true;
  };
  let keys = new Map<Node, string>();
  /** What a step redefines in the end: the same feature whatever each path's type calls it. */
  const topsOf = (n: Node): string[] => {
    if (n.first !== undefined) return [n.first.id];
    const tops = lineage(model, n.el).filter((g) => redefinedClosure(model, g).length === 0).map((g) => g.id).sort();
    return tops.length === 0 ? [n.el.id] : tops;
  };
  const topOf = (n: Node): string => topsOf(n)[0]!;
  const keyOf = (n: Node): string => {
    const hit = keys.get(n);
    if (hit !== undefined) return hit;
    const tops = topsOf(n);
    const under = n.parent === undefined ? '' : `${keyOf(n.parent)}/`;
    const own = tops.map((t) => find(`${under}${t}`));
    for (const o of own.slice(1)) join(o, own[0]!);
    const k = find(own[0]!);
    keys.set(n, k);
    return k;
  };
  for (let changed = true; changed; ) {
    changed = false;
    keys = new Map();
    for (const [a, b] of equal) {
      if (join(keyOf(a), keyOf(b))) changed = true;
    }
  }
  keys = new Map();

  const openPath = (n: Node): boolean => {
    for (let p: Node | undefined = n; p !== undefined; p = p.parent) if (open.has(p)) return true;
    return false;
  };
  interface Class { key: string; nodes: Node[]; open: boolean }
  const classes = new Map<string, Class>();
  const classOf = (n: Node): Class => {
    const key = keyOf(n);
    let c = classes.get(key);
    if (c === undefined) classes.set(key, (c = { key, nodes: [], open: true }));
    if (!c.nodes.includes(n)) {
      c.nodes.push(n);
      c.open &&= openPath(n);
    }
    return c;
  };
  for (const n of nodes.values()) if (LINK_KINDS.has(n.el.eClass)) classOf(n);
  const asked = [...new Set(links.map(classOf))];

  // `n1 :> ns [2]`: n1's link is one of those of ns.
  const supers = new Map<Class, Set<Class>>();
  const subs = new Map<Class, Set<Class>>();
  const relateClasses = (one: Class, of: Class): void => {
    if (one === of) return;
    supers.set(one, (supers.get(one) ?? new Set()).add(of));
    subs.set(of, (subs.get(of) ?? new Set()).add(one));
  };
  for (const { one, of } of among) {
    const from = keyOf(one);
    if (LINK_KINDS.has(one.el.eClass)) relateClasses(classOf(one), classOf(of));
    for (const c of [...classes.values()]) {
      for (const n of c.nodes) {
        const below: Node[] = [];
        for (let p: Node | undefined = n; p !== undefined; p = p.parent) {
          if (keyOf(p) === from && below.length > 0) {
            const at = below.reduceRight((k, step) => find(`${k}/${topOf(step)}`), keyOf(of));
            const d = classes.get(at);
            if (d !== undefined) relateClasses(c, d);
          }
          below.push(p);
        }
      }
    }
  }
  const reach = (c: Class, by: Map<Class, Set<Class>>): Set<Class> => {
    const out = new Set<Class>();
    const todo = [c];
    while (todo.length > 0) for (const x of by.get(todo.pop()!) ?? []) if (x !== c && !out.has(x)) (out.add(x), todo.push(x));
    return out;
  };
  const byReference = (c: Class): boolean => c.nodes.every((n) => { for (let p: Node | undefined = n; p !== undefined; p = p.parent) if (referential(p)) return true; return false; });

  const loadsOf = new Map<Class, Load[]>();
  for (const l of loads) loadsOf.set(classOf(l.on), [...(loadsOf.get(classOf(l.on)) ?? []), l]);
  /* Which instances of the flows. */
  const anchoredKeys = new Set([...nodes.values()].filter((n) => !open.has(n)).map(keyOf));
  const amongKeys = new Set(among.map((x) => keyOf(x.one)));
  const upFrom = (n: Node | undefined): Node[] => { const out: Node[] = []; for (let p = n; p !== undefined; p = p.parent) out.push(p); return out; };
  /** One that may be another by another name: a step refers to something not said, or is one of several. */
  const loose = (n: Node): boolean => upFrom(n).some((p) => !anchoredKeys.has(keyOf(p)) || amongKeys.has(keyOf(p)));
  /** The flows the one of `n` is a value of, itself first; `at` the part it is in, where that is the same part. */
  const valueOf = (n: Node): { id: ElementId; at: string | undefined }[] => {
    const at = n.parent === undefined ? '' : keyOf(n.parent);
    const out = [n.el, ...(n.first === undefined ? [] : [n.first])].map((f) => ({ id: f.id, at: at as string | undefined }));
    const todo = [{ f: n.el, at: at as string | undefined }];
    while (todo.length > 0) {
      const { f, at: here } = todo.pop()!;
      for (const { flow, path } of flowsAbove(model, f)) {
        if (out.some((x) => x.id === flow.id)) continue;
        const holder = ownerOf(f);
        const beside = !path && (flow.ownerId === f.ownerId || (holder !== undefined && isType(holder) && flowIn(model, holder, flow) !== undefined));
        out.push({ id: flow.id, at: beside ? here : undefined });
        todo.push({ f: flow, at: beside ? here : undefined });
      }
    }
    return out;
  };
  /** `flow g :> h` is one of the values of `h`: the two may be one flow. */
  const maybeSame = (a: Node, b: Node): boolean => {
    const [x, y] = [valueOf(a), valueOf(b)];
    return (x.length > 1 || y.length > 1) && x.some((p) => y.some((q) => p.id === q.id && (p.at === undefined || q.at === undefined || p.at === q.at)));
  };
  const asWritten = new Set(allocated.map((a) => a.flow.id));
  interface Item extends Carrying { certain: boolean; absent: boolean; by: string; through: string; node?: Node; more?: string }
  const itemsOf = (l: Load, c: Class): Item[] => {
    const rest = { by: l.by, through: l.through, absent: l.absent };
    if (l.from === undefined) return [{ ...rest, flow: l.flow, key: `?${l.flow.id}`, certain: false, absent: true }];
    const onPath = new Set(c.nodes.flatMap(upFrom).map(keyOf));
    const atPath = new Set(upFrom(l.at).map(keyOf));
    let from = [...new Map(l.from.map((n) => [keyOf(n), n])).values()];
    if (from.length > 1) {
      // By the type's name: the one of this instance, before those of the others.
      const inside = from.filter((n) => l.at !== undefined && upFrom(n).includes(l.at));
      if (inside.length > 0) from = inside;
      const near = (n: Node): number => upFrom(n).filter((p) => onPath.has(keyOf(p))).length;
      from.sort((a, b) => near(b) - near(a));
      if (l.both && near(from[0]!) > near(from[1]!)) from = from.slice(0, 1);
    }
    return from.flatMap((n, i) => {
      let lo = 1;
      let hi = 1;
      let several: ElementRecord | undefined;
      for (const p of upFrom(n.parent)) {
        const v = valuesOf(model, p.el);
        const k = keyOf(p);
        const inIt = atPath.has(k);
        if ((v.lo === 1 && v.hi === 1) || (onPath.has(k) && (inIt || l.wide))) continue;
        // Written in the part, it is in each of them; a path through the part takes one, whichever.
        lo *= inIt ? v.lo : Math.min(v.lo, 1);
        hi *= v.hi;
        if (v.hi > 1) several = p.el;
      }
      const flow = asWritten.has(n.el.id) || n.first !== undefined ? n.el : l.flow;
      const more = hi > MAX_COPIES && several !== undefined ? `${model.qualifiedName(several.id)} is \`[${valuesOf(model, several).written}]\`` : undefined;
      return Array.from({ length: Math.min(hi, MAX_COPIES) }, (_, j) => ({ ...rest, flow, node: n, key: `${keyOf(n)}#${j}`, certain: l.certain && i === 0 && j < lo, absent: l.absent || lo < 1, ...(more === undefined ? {} : { more }) }));
    });
  };
  /** The exchanges of `ls` on the link `c`: those that are there, and those of which it is not said that they are, or are others. */
  const exchangesOf = (ls: readonly Load[], c: Class): { sure: Item[]; open: (Item & { beside: boolean })[]; more: string | undefined; items: Item[] } => {
    const items = ls.flatMap((l) => itemsOf(l, c).map((x) => ({ ...x, placed: l.certain })));
    const by = new Map<string, (typeof items)[number]>();
    for (const x of items) {
      const k = `${x.key} ${x.flow.id}`;
      const had = by.get(k);
      if (had === undefined || (x.certain && !had.certain)) by.set(k, x);
    }
    const sure: Item[] = [];
    const left: (Item & { beside: boolean })[] = [];
    const each = [...by.values()].map((x) => ({ x, loose: x.node === undefined || loose(x.node) }));
    for (const { x, loose: l } of [...each.filter((e) => !e.loose), ...each.filter((e) => e.loose)]) {
      const again = x.certain && sure.some((s) => s.key === x.key || (s.node !== undefined && x.node !== undefined && s.node !== x.node && maybeSame(s.node, x.node)) || (l && s.node !== undefined && x.node !== undefined && topsOf(s.node).some((t) => topsOf(x.node!).includes(t))));
      if (x.certain && !again) sure.push(x);
      else left.push({ ...x, key: sure.some((s) => s.key === x.key && s.flow.id !== x.flow.id) ? `${x.key} ${x.flow.id}` : x.key, beside: x.placed });
    }
    return { sure, open: left, more: items.find((x) => x.more !== undefined)?.more, items };
  };
  const nameOfPath = (n: Node | undefined): string => {
    if (n === undefined) return '';
    if (n.as.id !== n.el.id) return model.qualifiedName(n.as.id);
    if (n.parent === undefined || n.el.ownerId === n.parent.el.id) return model.qualifiedName(n.el.id);
    return `${nameOfPath(n.parent)}.${nameOf(model, n.el) ?? '?'}`;
  };
  const instances: LinkInstance[] = [];
  const idle: string[] = [];
  const anchored = asked.filter((c) => !c.open);
  for (const c of anchored.length > 0 ? anchored : asked) {
    const mine = loadsOf.get(c) ?? [];
    const here = exchangesOf(mine, c);
    const sure: Carrying[] = here.sure.map(({ flow, key }) => ({ flow, key }));
    let more = here.more;
    const met: Item[] = [...here.items];
    const maybe: Maybe[] = [];
    // `held`: the link they are on is one of those asked about, with its capacity.
    const push = (xs: readonly Item[], held: boolean, beside: boolean): void => {
      const flows = xs.filter((x) => !sure.some((s) => s.key === x.key)).map(({ flow, key }) => ({ flow, key }));
      if (flows.length > 0) maybe.push({ flows, through: [...new Set(xs.map((x) => (beside ? x.by : x.through)))].join(', '), together: held && !xs.some((x) => x.absent), ...(beside ? { beside: true as const } : {}) });
    };
    for (const x of here.open) push([x], true, x.beside);
    const add = (ls: readonly Load[], d: Class): void => {
      const there = exchangesOf(ls, d);
      more ??= there.more;
      met.push(...there.items);
      push(there.sure, isThis(d), false);
      for (const x of there.open) push([x], isThis(d), false);
    };
    const above = reach(c, supers);
    const related = new Set([...above, ...reach(c, subs)]);
    for (const s of above) for (const d of reach(s, subs)) if (d !== c && (byReference(c) || byReference(d))) related.add(d);
    const isThis = (d: Class): boolean => d.nodes.some((n) => topsOf(n).some((t) => c.nodes.some((m) => topsOf(m).includes(t))));
    for (const d of loadsOf.keys()) if (d !== c && (related.has(d) || (d.open && [d, ...reach(d, supers), ...reach(d, subs)].some(isThis)))) add(loadsOf.get(d)!, d);
    for (const { flow, from, through } of anywhere) {
      const key = from === undefined ? `?${flow.id}` : `${keyOf(from[0]!)}#0`;
      if (!sure.some((s) => s.key === key)) maybe.push({ flows: [{ flow, key }], through, together: false });
    }
    const best = c.nodes.filter((n) => links.includes(n)).sort((a, b) => Number(openPath(a)) - Number(openPath(b)) || Number(referential(a.parent ?? a)) - Number(referential(b.parent ?? b)) || a.key.length - b.key.length)[0]!;
    const name = nameOfPath(best.parent ?? best);
    const path: ElementRecord[] = [];
    for (const n of c.nodes) for (let p: Node | undefined = n; p !== undefined; p = p.parent) path.push(p.el, ...(p.as.id === p.el.id ? [] : [p.as]));
    if (sure.length === 0 && maybe.length === 0) idle.push(name);
    const from = met.flatMap((x) => upFrom(x.node?.parent)).flatMap((p) => [p.el, p.as]);
    instances.push({ name, path: [...new Set(path)], sure, maybe, from: [...new Set(from)], ...(more === undefined ? {} : { more }) });
  }
  return { instances, idle };
}
