/**
 * Where a relation is asked besides where it is read otherwise: wherever something is given otherwise that a proof of it may rest on.
 *
 * `part def Boat { attribute a default 12.0; attribute b; assert constraint { b >= a } constraint lit { b >= 12.0 } }`: lit reads b
 * alone, which has no value, and a proof of it in Boat rests on Boat's a. `part slow : Boat { attribute :>> a = 10.0; }` reads lit as
 * Boat does, by the same b, so it had no row, and what was proved passed for all of them. What joins b to a is asserted: in the
 * definition, by an interface or a part in it, or by what it is a part of.
 *
 * A value that is told by numbers alone rests on nothing that is asserted, and what changes it is found by its own name
 * ({@link DefiningEquations.changingContexts}).
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import type { ContractVariable } from './contracts';
import { sharedDefinitions, type Denotation, type InstanceFrame } from './defining-equation';
import { generalizationsOf } from './inheritance';
import type { Obligation } from './obligations';

/** A relation to ask in `context` as well, or, where that has no element of its own there, of the instance `path` read in it. */
export interface AskedElsewhere {
  row: Obligation;
  context: ElementRecord;
  path?: string;
}

/** A relation that is proved of too few: `name` is given otherwise in `context`, and it is not asked there. */
export interface NotAsked {
  row: Obligation;
  context: ElementRecord;
  name: string | undefined;
  /** What to call the place, and why it is not asked there, where another than this file found it. `many`: it stands for several places. */
  why?: { where: string; detail: string; many?: true };
}

const symbolOf = (v: ContractVariable): string => v.symbol ?? v.qualifiedName;
const baseOf = (r: Obligation): ElementId => r.instance?.baseId ?? r.element.id;
const isClause = (r: Obligation): boolean => r.requirement !== null;

/** What is asserted, by the values it joins that are not told. */
class Joined {
  private readonly told = new Set<string>();
  private readonly parent = new Map<string, string>();
  private readonly rows = new Map<string, Obligation[]>();

  constructor(facts: readonly Obligation[]) {
    this.tell(facts);
    for (const r of facts) {
      const open = this.openOf(r.vars);
      for (const s of open) this.parent.set(this.root(s), this.root(open[0]!));
    }
    for (const r of facts) {
      const [first] = this.openOf(r.vars);
      if (first === undefined) continue;
      const list = this.rows.get(this.root(first));
      if (list) list.push(r);
      else this.rows.set(this.root(first), [r]);
    }
  }

  /** The values that numbers alone give. */
  private tell(facts: readonly Obligation[]): void {
    const waiting = new Map<string, { of: string; left: Set<string> }[]>();
    const ready: string[] = [];
    const wait = (of: string, others: readonly string[]): void => {
      const left = new Set(others);
      if (left.size === 0) ready.push(of);
      for (const s of left) waiting.set(s, [...(waiting.get(s) ?? []), { of, left }]);
    };
    for (const r of facts) {
      const symbols = r.vars.map(symbolOf);
      if (r.source === 'bind' && symbols.length === 2) {
        wait(symbols[0]!, [symbols[1]!]);
        wait(symbols[1]!, [symbols[0]!]);
      } else if (r.source === 'feature-value') {
        const id = r.instance?.featureId ?? r.element.id;
        const own = r.instance?.symbol ?? r.vars.map((v) => (v.featureId === id ? symbolOf(v) : undefined)).find((s) => s !== undefined);
        if (own !== undefined) wait(own, symbols.filter((s) => s !== own));
      }
    }
    for (let s = ready.pop(); s !== undefined; s = ready.pop()) {
      if (this.told.has(s)) continue;
      this.told.add(s);
      for (const w of waiting.get(s) ?? []) {
        w.left.delete(s);
        if (w.left.size === 0) ready.push(w.of);
      }
    }
  }

  private root(s: string): string {
    let r = s;
    for (let up = this.parent.get(r); up !== undefined && up !== r; up = this.parent.get(r)) r = up;
    if (r !== s) this.parent.set(s, r);
    return r;
  }

  private openOf(vars: readonly ContractVariable[]): string[] {
    return vars.map(symbolOf).filter((s) => !this.told.has(s));
  }

  /** What a proof of a relation over `vars` may rest on, `premises` being what it is asked under. */
  restsOn(vars: readonly ContractVariable[], premises: readonly Obligation[]): Obligation[] {
    const roots = new Set(this.openOf(vars).map((s) => this.root(s)));
    const under = new Set<Obligation>();
    for (let size = -1; size !== roots.size; ) {
      size = roots.size;
      for (const p of premises) {
        const open = this.openOf(p.vars).map((s) => this.root(s));
        if (under.has(p) || !open.some((s) => roots.has(s))) continue;
        under.add(p);
        for (const s of open) roots.add(s);
      }
    }
    return [...under, ...[...roots].flatMap((s) => this.rows.get(s) ?? [])];
  }
}

/** The part of `symbol` below `instance`, as a path: '' for itself. */
function below(symbol: string, instance: string): string | undefined {
  if (symbol === instance) return '';
  return symbol.startsWith(`${instance}::`) ? symbol.slice(instance.length + 2).split('::').join('.') : undefined;
}
const join = (...steps: string[]): string => steps.filter((s) => s !== '').join('.');

/** The relations of `rows` to ask elsewhere too, `held` being what holds of the instances they read. */
export function askedElsewhere(model: Model, rows: readonly Obligation[], held: readonly Obligation[]): { asked: AskedElsewhere[]; notAsked: NotAsked[] } {
  const definitions = sharedDefinitions(model);
  const asked: AskedElsewhere[] = [];
  const notAsked: NotAsked[] = [];
  const goals = rows.filter((r) => r.role === 'obligation' && r.encodable === true && r.vars.length > 0);
  const facts = [...rows, ...held].filter((r) => r.role === 'axiom' && r.encodable === true && r.vars.length > 0);
  if (goals.length === 0 || !facts.some((r) => r.source !== 'feature-value')) return { asked, notAsked };
  const joined = new Joined(facts);
  const premises = new Map<ElementId, Obligation[]>();
  for (const r of rows) if (r.role === 'premise' && r.encodable === true && r.requirement !== null) premises.set(r.requirement.id, [...(premises.get(r.requirement.id) ?? []), r]);

  const contextOf = (r: Obligation): ElementId | undefined => r.instance?.contextId ?? model.get(baseOf(r))?.ownerId ?? undefined;
  /** The instance the names of a row are read in. */
  const readIn = (r: Obligation): string | undefined => {
    const context = contextOf(r);
    return r.instance?.path ?? (context === undefined ? undefined : definitions.instanceNameOf(context));
  };
  /** The instance of what says it: an interface in the one its names are read in, where one says it. */
  const saidIn = (r: Obligation): string | undefined => (r.instance?.path === undefined ? readIn(r) : r.element.id.slice(r.element.id.indexOf('@') + 1));
  /**
   * Where `r` reads the value `v` names: `Boat::battery::out1::voltage` for what an interface of Boat says of `supply.voltage`, whose
   * symbol is `Battery::out1::voltage` while every Battery has the same. `undefined` for a name that is not read in what has `r`.
   */
  const placeOf = (r: Obligation, v: ContractVariable): string | undefined => {
    const context = contextOf(r);
    const d = context === undefined ? undefined : definitions.denote(context).get(v.path);
    const name = d === undefined ? undefined : definitions.nameOf(d.feature);
    if (d === undefined || name === undefined) return undefined;
    // Read for one instance of it, what is in it is in that one.
    const own = r.instance?.path === undefined ? undefined : below(d.instance, definitions.instanceNameOf(context!));
    return own === undefined ? `${d.instance}::${name}` : [r.instance!.path!, ...own.split('.').filter((s) => s !== ''), name].join('::');
  };
  const way = (r: Obligation): string => (r.instance?.through ?? []).join('/');
  const places = new Set(rows.filter((r) => r.role === 'obligation').map((r) => `${baseOf(r)}/${way(r)} ${readIn(r)}`));

  /** The names `frame` reads what `on` says by, those of the way to what says it among them. */
  const namesIn = (frame: InstanceFrame, own: boolean, row: Obligation, on: readonly Obligation[]): { names: Set<string>; unnamed: boolean } => {
    const known = definitions.denote(frame.reader);
    const names = new Set<string>();
    let unnamed = false;
    // Each instance a name of the relation goes through: the subject of a requirement is one of another type.
    const roots = new Map<string, string>([[frame.instance, '']]);
    if (own) {
      for (const v of row.vars) {
        const steps = v.path.split('.');
        for (let k = steps.length; k > 1; k--) {
          const d: Denotation | undefined = known.get(steps.slice(0, k).join('.'));
          if (d !== undefined && !roots.has(d.instance)) roots.set(d.instance, steps.slice(0, k - 1).join('.'));
        }
      }
    }
    const pathsOf = (symbol: string): string[] => [...roots].flatMap(([instance, name]) => { const rest = below(symbol, instance); return rest === undefined ? [] : [join(name, rest)]; });
    for (const r of [row, ...on]) {
      const from = readIn(r);
      const at = from === undefined ? [] : pathsOf(from);
      const by = saidIn(r);
      const said = by === undefined ? [] : pathsOf(by);
      for (const v of r.vars) {
        const place = placeOf(r, v);
        const direct = [symbolOf(v), ...(place === undefined ? [] : [place])].flatMap(pathsOf);
        const its = [...direct, ...at.map((p) => join(p, v.path))].filter((n) => known.has(n));
        for (const n of its) names.add(n);
        if (its.length === 0 && (direct.length > 0 || (place === undefined && said.length > 0))) unnamed = true;
      }
      for (const path of said) {
        const steps = path.split('.');
        for (let k = 1; k <= steps.length; k++) if (known.has(steps.slice(0, k).join('.'))) names.add(steps.slice(0, k).join('.'));
      }
    }
    return { names, unnamed };
  };

  for (const row of goals) {
    const reader = contextOf(row);
    const instance = readIn(row);
    if (reader === undefined || instance === undefined) continue;
    // Promised of a part of a definition (`satisfy rc by S::c`), it is read in the part, and what S is given otherwise is about it too.
    const subject = isClause(row) ? definitions.subjectInstance(reader) : undefined;
    const enclosing = subject?.enclosing.length === 0 ? definitions.framesAbove(subject.instance) : subject?.enclosing;
    const around = enclosing ?? definitions.framesAbove(instance) ?? [];
    // A variant is one of what its variation may be, and no part of it: what is said of the others is not said of anything in it.
    const variations = new Set([reader, ...(subject === undefined ? [] : [subject.bound.id]), ...around.map((f) => f.reader)].map((id) => model.get(id)).flatMap((x) => (x?.attrs.isVariant === true ? [x.ownerId] : [])));
    const frames = [{ instance, reader }, ...around].filter((f) => !variations.has(f.reader) && definitions.specialisersOf(f.reader).length > 0);
    if (frames.length === 0) continue;
    const on = joined.restsOn(row.vars, row.requirement === null ? [] : (premises.get(row.requirement.id) ?? []));
    if (on.length === 0) continue;
    for (const frame of frames) {
      const own = frame.reader === reader && frame.instance === instance;
      const { names, unnamed } = namesIn(frame, own, row, on);
      const read = [...names].sort();
      const readings = definitions.readingsApart(frame.reader, read);
      const alike = new Map<string, ElementRecord[]>();
      for (const x of definitions.specialisersOf(frame.reader)) {
        const how = readings.get(x.id) ?? (unnamed && definitions.saysOwn(x) ? `own ${x.id}` : undefined);
        if (how !== undefined) alike.set(how, [...(alike.get(how) ?? []), x]);
      }
      const isOneOf = (x: ElementRecord, ids: ReadonlySet<ElementId>): boolean => generalizationsOf(model, x.id).some((g) => g.id !== x.id && ids.has(g.id));
      for (const group of alike.values()) {
        // One stands for those that are one of it: they have what is asserted of it. Another that reads the same may not.
        const ids = new Set(group.map((x) => x.id));
        const first = group.filter((x) => !isOneOf(x, ids));
        for (const x of first.length > 0 ? first : group) {
          if (own) {
            if (!places.has(`${baseOf(row)}/${way(row)} ${definitions.instanceNameOf(x.id)}`)) asked.push({ row, context: x });
            continue;
          }
          const there = definitions.denote(x.id).get(below(instance, frame.instance) ?? '');
          const name = there === undefined ? undefined : definitions.nameOf(there.feature);
          if (isClause(row) || there === undefined || name === undefined) {
            notAsked.push({ row, context: x, name: read.find((n) => definitions.readingsApart(frame.reader, [n]).has(x.id)) });
            continue;
          }
          const path = `${there.instance}::${name}`;
          if (places.has(`${baseOf(row)}/${way(row)} ${path}`)) continue;
          asked.push({ row, context: there.feature, ...(path === definitions.instanceNameOf(there.feature.id) ? {} : { path }) });
        }
      }
    }
  }
  return { asked, notAsked };
}
