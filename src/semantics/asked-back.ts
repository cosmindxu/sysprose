/**
 * THE WAY BACK for a question that reads what is said of another part alone.
 *
 * Two parts of one type that say nothing of their own are read by the numbers of the type: what p2 has is `E::y`, and so is what `part
 * p : E { assert constraint { y <= 6.5 } }` speaks of. A relation about p2 then rests on what p says ({@link ./account}, rule A3), and it
 * was left undecided for that. It is asked twice more now, and one rule tells for every command which answer counts:
 *
 *  - `without` what is said of the other part. That no design is otherwise, a proof, an "inconsistent", an end of a range, is so with
 *    more said as well.
 *  - `all`, that and everything else: a design found so is one that each part can be, the other one too. That there is one, a refutation,
 *    a "consistent", counts where it is found both ways.
 *
 * A relation of another part that no engine reads is left out of `without` too. It is in `all`, which then has no answer.
 *
 * And one rule more, for what is read through a reference that is not followed, `ref part r : L = if amp > 2.0 ? lamp else two;` with an
 * amp nobody gives. Of r is read what its own body and its type fix. Whichever thing it is has that, so a proof counts. What that thing
 * says besides is not read: a design found counts where every number is as the model states it, and not where one was let go of.
 */
import type { ElementId } from '@core/index';
import type { Obligation } from './obligations';

export type Back = 'all' | 'without';

/** On a goal that reads what is said of another part alone. */
export interface Apart {
  /** The rows that say it, by the id of their element, and the elements in the reading they are of. */
  rows: readonly string[];
  statements: readonly ElementId[];
  /** Is it withheld for nothing else than these, or what `isOpen` says? It is a relation the engines take, then. */
  isHeld: boolean;
  /** Is it read through a reference that is not followed? */
  isOpen: boolean;
  /** What a report says of an answer that counts so. */
  note: string;
}

/** `rows` asked once more: those `of` it, all if not given, as if nothing were withheld for what is said of another part. `isFreed`: is a number the model states let go of? */
export function askedBack(rows: readonly Obligation[], how: Back | undefined, isFreed: boolean, of?: ReadonlySet<string>): readonly Obligation[] {
  if (how === undefined) return rows;
  const its = rows.filter((r) => r.apart !== undefined && of?.has(r.element.id) !== false);
  if (its.length === 0) return rows;
  const goals = new Set(its);
  const apart = new Set(how === 'all' ? [] : its.flatMap((r) => r.apart!.rows));
  return rows.flatMap((r) => {
    if (apart.has(r.element.id)) return [];
    if (!goals.has(r) || !r.apart!.isHeld || (how === 'all' && isFreed && r.apart!.isOpen)) return [r];
    const { withheld: _, ...asked } = r;
    return [{ ...asked, encodable: true as const, status: 'open' as const }];
  });
}

/** Of the answers `without` and with `all`: the one that counts, if any. `isProof`: it says that no design is otherwise. */
export function counts<W>(without: W | undefined, all: W | undefined, isProof: (w: W) => boolean, isSame: (a: W, b: W) => boolean): W | undefined {
  if (without === undefined) return undefined;
  if (isProof(without)) return without;
  return all !== undefined && isSame(all, without) ? all : undefined;
}

