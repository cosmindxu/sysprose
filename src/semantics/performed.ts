/**
 * What a run of an action still tells of what was performed. A run performs the steps in one order. Where the text allows another
 * that gives other values (SysML v2 §7.17.2), or does not say whether a step was performed (§7.17.10), what a step left is not told,
 * and no more is what was worked out from it.
 *
 * Each time a step is performed is kept with the later ones that went by what it left, so that a value taken back takes back what
 * came of it and nothing else, and each is looked at for that once, however long the run is.
 */

import type { ElementId } from '@core/index';
import { touchesMeet, type Touch } from './mc/config';

export type Changes = Pick<Touch, 'writes' | 'writeIds'>;

/** One time a step was performed. */
export interface Performance {
  readonly id: ElementId;
  /** Its own bit, and those of what the text puts before it. */
  readonly bit: bigint;
  readonly after: bigint;
  /** Its place among the steps of the trace. */
  readonly from: number;
  readonly to: number;
  /** Does it give a value of its own to all it changes, whatever that was before? */
  readonly gives: boolean;
}

interface Kept extends Performance {
  /** What went by what it left. */
  readonly users: Kept[];
  lost: boolean;
}

export interface Around {
  /** What it reads and changes, with what a flow brings it. */
  touch(id: ElementId): Touch;
  /** What it changes, with what a flow brings on from there. */
  changes(id: ElementId): Changes;
  /** The steps it leads to, along any way. */
  leadsTo(id: ElementId): Iterable<ElementId>;
  /** Is there a guard on a way on from it? */
  chooses(id: ElementId): boolean;
  /** Does it end the action they are all in? */
  ends(id: ElementId): boolean;
  /** Take back what `of` changes, and give back the names that is read by. */
  withhold(of: Changes): string[];
  /** The names what `of` changes is read by. */
  names(of: Changes): string[];
  /** What it did in this order is no more told than what it left. */
  quiet(x: Performance): void;
}

const NONE: ReadonlySet<never> = new Set<never>();
const only = (x: Partial<Touch>): Touch => ({ reads: NONE, writes: NONE, arrivals: NONE, readIds: NONE, writeIds: NONE, farIds: NONE, farNames: NONE, ...x });

export class Performed {
  private readonly all: Kept[] = [];
  /** What each value there is was left by, by its name and by its feature; `wild` for one changed by a step that names no change. */
  private readonly byName = new Map<string, Kept>();
  private readonly byId = new Map<ElementId, Kept>();
  private wild: Kept | undefined;
  /** By step, those that still tell what they left. */
  private readonly told = new Map<ElementId, Set<Kept>>();
  /** Those whose way on went by a value that is not told. */
  private astray = 0n;
  /** What the steps on such ways may change, at a time not told, and whether one of them ends the action. */
  private readonly haze = { writes: new Set<string>(), writeIds: new Set<ElementId>() };
  private ended = false;

  constructor(private readonly around: Around) {}

  /** One is looked at. (The tests count these.) */
  look(_x: Performance): void {}

  /** `x` has been performed, in no order with `beside`, which touch what it touches. The names that are not told for it are given back. */
  add(x: Performance, beside: ReadonlyArray<{ id: ElementId; times: bigint }>): string[] {
    const e: Kept = { ...x, users: [], lost: false };
    const t = this.around.touch(e.id);
    const c = this.around.changes(e.id);
    this.look(e);
    const went = new Set<Kept | undefined>();
    const by = (names: Iterable<string>, ids: Iterable<ElementId>): void => {
      for (const n of names) went.add(this.byName.get(n) ?? this.wild);
      for (const i of ids) went.add(this.byId.get(i) ?? this.wild);
    };
    const every = (): void => {
      by(this.byName.keys(), this.byId.keys());
      went.add(this.wild);
    };
    by(t.reads, t.readIds);
    if (t.reads.has('*')) every();
    // What it need not change is as it was; so is what is one feature with what it changes.
    const gives = e.gives && !c.writes.has('*');
    if (c.writes.has('*')) every();
    else by(gives ? [] : c.writes, gives && c.writeIds.size === 1 ? [] : c.writeIds);
    for (const d of went) if (d !== undefined && !d.lost) d.users.push(e);
    if (c.writes.has('*')) {
      this.byName.clear();
      this.byId.clear();
      this.wild = e;
    } else {
      for (const n of c.writes) this.byName.set(n, e);
      for (const i of c.writeIds) this.byId.set(i, e);
    }
    this.all.push(e);
    const same = this.told.get(e.id);
    if (same === undefined) this.told.set(e.id, new Set([e]));
    else same.add(e);

    const seeds: Array<[Kept, boolean]> = [];
    const changed: Changes[] = [];
    if (beside.length > 0) {
      const others = beside.flatMap(({ id, times }) => [...(this.told.get(id) ?? [])].filter((o) => (this.look(o), o !== e && (o.bit & times) !== 0n)));
      const ids = new Set([e.id, ...beside.map((b) => b.id)]);
      for (const id of ids) changed.push(this.around.changes(id));
      const seen = (id: ElementId): boolean => changed.some((w) => touchesMeet(only(w), this.readsOf(id)));
      for (const o of [e, ...others]) seeds.push([o, this.around.chooses(o.id) && seen(o.id)]);
    } else if (this.ended || (e.after & this.astray) !== 0n || (this.haze.writes.size + this.haze.writeIds.size > 0 && touchesMeet(only(this.haze), only(t)))) {
      seeds.push([e, false]);
    }
    const names = new Set(this.lose(seeds));
    for (const w of changed) for (const n of this.around.names(this.where(w, (d) => d.lost))) names.add(n);
    return [...names].sort();
  }

  /**
   * `ids` may have been performed too, or may not: at any time that is not before what `before` holds. What they change is not told,
   * nor what went by it, nor, where one of them ends the action, that the others were performed. `goesOn`: other steps are
   * performed after this is asked.
   */
  maybe(ids: Iterable<ElementId>, before: bigint, goesOn = false): string[] {
    const { w, ends } = this.changedBy(ids);
    if (goesOn) this.cloud(w, ends);
    const names = new Set(this.around.withhold(w));
    for (const n of this.lose(this.goneBy(w, ends, before))) names.add(n);
    return [...names].sort();
  }

  /** Of the times in `bits`, it is not told that they were. */
  doubt(bits: bigint): string[] {
    return this.lose(this.all.filter((x) => (this.look(x), !x.lost && (x.bit & bits) !== 0n)).map((x) => [x, false]));
  }

  /** What `w` holds may be changed at any time from here on, or the action be ended. */
  private cloud(w: Changes, ends: boolean): void {
    for (const n of w.writes) this.haze.writes.add(n);
    for (const i of w.writeIds) this.haze.writeIds.add(i);
    this.ended ||= ends;
  }

  private readsOf(id: ElementId): Touch {
    const t = this.around.touch(id);
    return only({ reads: t.reads, readIds: t.readIds });
  }

  private changedBy(ids: Iterable<ElementId>): { w: { writes: Set<string>; writeIds: Set<ElementId> }; ends: boolean } {
    const w = { writes: new Set<string>(), writeIds: new Set<ElementId>() };
    let ends = false;
    for (const id of ids) {
      const c = this.around.changes(id);
      for (const n of c.writes) w.writes.add(n);
      for (const i of c.writeIds) w.writeIds.add(i);
      ends ||= this.around.ends(id);
    }
    return { w, ends };
  }

  /** Those not before `before` that read what `w` holds, or all of them where the action may have ended. */
  private goneBy(w: Changes, ends: boolean, before: bigint, from = 0n): Array<[Kept, boolean]> {
    const reads = new Map<ElementId, boolean>();
    const out: Array<[Kept, boolean]> = [];
    for (const x of this.all) {
      this.look(x);
      if (x.lost || (x.bit & before) !== 0n) continue;
      let went = reads.get(x.id);
      if (went === undefined) reads.set(x.id, (went = touchesMeet(only(w), this.readsOf(x.id))));
      if (went || ends || (x.after & from) !== 0n) out.push([x, went]);
    }
    return out;
  }

  /** The part of `w` whose value was left by one that `is` holds of. */
  private where(w: Changes, is: (d: Kept) => boolean): Changes {
    const left = (d: Kept | undefined): boolean => (d ?? this.wild) !== undefined && is((d ?? this.wild)!);
    if (w.writes.has('*')) return w;
    return { writes: new Set([...w.writes].filter((n) => left(this.byName.get(n)))), writeIds: new Set([...w.writeIds].filter((i) => left(this.byId.get(i)))) };
  }

  /** What these left is not told, nor what came of it. With each: did it go by a value that is not told? */
  private lose(seeds: Array<[Kept, boolean]>): string[] {
    const names = new Set<string>();
    const queue = [...seeds];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      const [x, went] = next;
      this.look(x);
      const chose = went && this.around.chooses(x.id) && ((x.after | x.bit) & this.astray) === 0n;
      if (!x.lost) {
        x.lost = true;
        this.around.quiet(x);
        const c = this.around.changes(x.id);
        for (const n of this.around.withhold(c.writes.has('*') ? (this.wild === x ? c : { writes: NONE, writeIds: NONE }) : this.where(c, (d) => d === x))) names.add(n);
        for (const u of x.users) if (!u.lost || this.around.chooses(u.id)) queue.push([u, true]);
        x.users.length = 0;
        this.told.get(x.id)?.delete(x);
      }
      if (!chose) continue;
      // Another way may have been gone from here: what is on any of them was performed or was not.
      this.astray |= x.bit;
      const { w, ends } = this.changedBy(this.around.leadsTo(x.id));
      this.cloud(w, ends);
      for (const n of this.around.withhold(w)) names.add(n);
      queue.push(...this.goneBy(w, ends, x.after | x.bit, x.bit));
    }
    return [...names];
  }
}
