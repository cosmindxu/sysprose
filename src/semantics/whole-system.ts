/**
 * THE WHOLE A SYSTEM IS PART OF. `refine` and `fault-tree` ask about one system at a time, by the nearest promises below it. But that
 * system is a part of the type or usage that holds it, and is made of parts further down: where all of these cannot keep what is
 * promised of them, there is no such system. c promises y >= 3, a part two levels down promises y <= 1, a `bind` makes the two one, and
 * every step between was "refined".
 *
 * So beside its own question each is asked whether the whole can be built: with every promise made of a part it has, at any depth
 * ({@link promisesIn}). What is not asked for there:
 *  - what the system itself owes, and what is owed by what it is in. Whether that follows is what its own group, and theirs, ask;
 *  - what hangs on a part that may be absent, or on one variant of several: the whole can be built without it. But one variant there
 *    has to be: it is asked with each in turn, until it can be built with one.
 *
 * And a counterexample is one of a system that can be: {@link doubted}.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { redefinedClosure } from './inheritance';
import { featureNamed, STEP_KINDS } from './path-values';
import { promisesIn, variantsOf, type HeldPromise } from './promises';

/**
 * Of what is promised in a whole, what is promised of its other parts and of those below, where the system asked is the part at `names`.
 * What it owes as one of several (`satisfy R by S::cs;`) each of them owes, those with a name of their own too.
 */
export function promisedBeside(held: readonly HeldPromise[], names: readonly string[]): HeldPromise[] {
  const owes = (place: readonly string[]): boolean => place.length <= names.length && place.every((n, i) => n === names[i]);
  return held.filter((h) => !owes(h.place) && !(h.byThat && h.oneOf.some(owes)));
}

/** A part a system can be built without: its multiplicity admits none, or it is one variant of several. */
export interface Missing {
  place: string;
  variant: boolean;
}

/**
 * The part a name goes through, or names, that `root`, named `at`, can be built without; `undefined` where all of them have to be there,
 * and of a name that is not below `root`. The question is about a system that has the parts `asked`, so what leads to those is there.
 */
export function partsMissing(model: Model, root: ElementRecord, at: string, asked: readonly string[]): (name: string) => Missing | undefined {
  const known = new Map<string, { part: ElementRecord | undefined; missing?: Missing }>([[at, { part: root }]]);
  const read = (place: string): { part: ElementRecord | undefined; missing?: Missing } => {
    let hit = known.get(place);
    if (hit !== undefined) return hit;
    const cut = place.lastIndexOf('::');
    const around = read(place.slice(0, cut));
    const part = around.part === undefined ? undefined : featureNamed(model, around.part.id, place.slice(cut + 2));
    // A value is no part: a promise that reads it says that there is one.
    const free = part !== undefined && STEP_KINDS.has(part.eClass) && !asked.some((a) => a === place || a.startsWith(`${place}::`));
    const variant = free && isVariant(model, part);
    const missing = around.missing ?? (variant || (free && mayBeAbsent(model, part)) ? { place, variant } : undefined);
    known.set(place, (hit = { part, missing }));
    return hit;
  };
  return (name) => (name.startsWith(`${at}::`) ? read(name).missing : undefined);
}

const isVariant = (model: Model, part: ElementRecord): boolean => [part, ...redefinedClosure(model, part)].some((f) => f.attrs.isVariant === true);

/** The variants of each variation `places` go through or name, where they go on in none of them: the whole has one of each. */
export function variationsIn(model: Model, root: ElementRecord, at: string, places: readonly string[]): { place: string; variants: string[] }[] {
  const out = new Map<string, string[]>();
  const settled = new Set<string>();
  for (const name of places) {
    let part: ElementRecord | undefined = root;
    let place = at;
    for (const step of name.startsWith(`${at}::`) ? name.slice(at.length + 2).split('::') : []) {
      part = featureNamed(model, part.id, step);
      if (part === undefined) break;
      if (isVariant(model, part)) settled.add(place);
      place = `${place}::${step}`;
      const variants = out.has(place) ? [] : variantsOf(model, part).flatMap((v) => v.declaredName ?? []);
      if (variants.length > 0) out.set(place, variants.map((v) => `${place}::${v}`));
    }
  }
  return [...out].map(([place, variants]) => ({ place, variants }));
}

/** A part that stands for several, or for one of its variants, and those of them with a name of their own. */
export interface Several {
  place: string;
  ones: readonly string[];
  variants: boolean;
}

const isWithin = (name: string, place: string): boolean => name === place || name.startsWith(`${place}::`);
/** Is `name` a value of the part `of`, and of none of its variants? */
export const isOf = (name: string, of: Several): boolean => name.startsWith(`${of.place}::`) && !(of.variants && of.ones.some((o) => isWithin(name, o)));
/** The value of `one` that `name` is of each of `of`. */
export const asOne = (name: string, of: Several, one: string): string => (isOf(name, of) ? `${one}${name.slice(of.place.length)}` : name);

/** What of `root`, named `at`, the values `names` are read of that stands for several, or is one of some that do. */
export function severalAmong(model: Model, root: ElementRecord, at: string, names: Iterable<string>): Several[] {
  const promises = promisesIn(model);
  const queue = new Set<string>();
  const out: Several[] = [];
  for (const n of names) if (n.startsWith(`${at}::`)) queue.add(n.slice(at.length + 2).split('::').slice(0, -1).join('::'));
  const seen = new Set<string>();
  for (const path of queue) {
    const steps = path.split('::');
    for (const { of } of path === '' ? [] : promises.severalOf(root, steps)) if (of.length > 0) queue.add(of.join('::'));
    for (let i = 1; path !== '' && i <= steps.length; i += 1) {
      const place = steps.slice(0, i);
      const name = [at, ...place].join('::');
      if (seen.has(name)) continue;
      seen.add(name);
      const ones = promises.onesOf(root, place).map((o) => [at, ...o.place].join('::'));
      const variants = ones.filter((o) => o.startsWith(`${name}::`));
      const others = ones.filter((o) => !o.startsWith(`${name}::`));
      if (variants.length > 0) out.push({ place: name, ones: variants, variants: true });
      if (others.length > 0) out.push({ place: name, ones: others, variants: false });
    }
  }
  return out;
}

/** Why a counterexample may be one of no system, and in which systems it is one: with the parts of a set alike, in one of these sets. */
export interface Doubted {
  why: string;
  alike: readonly (readonly string[])[];
}

/**
 * A value of several is that of one with a name of its own, or of another: where as many have names as there are, or it is one of its
 * variants, it is that of one of these. And two with a name are two only where there are as many. What is `told` of the one is then said
 * of the other too, and a counterexample that has not regard to it may be one of no system. A part that states no number of its own may
 * be as many as those it is one of (SysML 7.6.3).
 */
export function doubted(model: Model, root: ElementRecord, at: string, of: readonly Several[], names: Iterable<string>, told: (place: string, value: string) => boolean): Doubted[] {
  const out = new Map<string, Doubted>();
  const read = [...names];
  const unnumbered = (places: readonly string[]): string => {
    const without = places.filter((o) => (featureAt(model, root, stepsOf(o))?.attrs.multiplicity ?? '') === '');
    return without.length === 0 ? '' : ` (${quoted(without)} ${without.length === 1 ? 'states no number: write `[1]` if it is' : 'state no number: write `[1]` if each is'} one)`;
  };
  const quoted = (places: readonly string[]): string => places.map((o) => `\`${o.slice(at.length + 2)}\``).join(', ');
  const stepsOf = (place: string): string[] => place.slice(at.length + 2).split('::');
  for (const several of of) {
    const most = numberAt(model, root, stepsOf(several.place)).most;
    const least = (places: readonly string[]): number => places.reduce((n, o) => n + numberAt(model, root, stepsOf(o)).least, 0);
    for (const name of read) {
      const own = isOf(name, several);
      const one = own ? undefined : several.ones.find((o) => isWithin(name, o));
      if (!own && (one === undefined || several.variants)) continue;
      const value = name.slice((one ?? several.place).length + 2);
      const others = several.ones.filter((o) => o !== one && told(o, value));
      if (own) {
        if (several.variants ? others.length < several.ones.length : others.length === 0 || least(others) < most) continue;
        out.set(several.place, {
          why: several.variants
            ? `it gives a value to \`${several.place}\`, which is one of its variants ${quoted(others)}: something is said of each of these, and it is not read as said of \`${several.place}\` here`
            : `it gives a value to one of \`${several.place}\`, and ${quoted(others)} may be all of them: what is said of ${others.length === 1 ? 'that one' : 'these'} is not read as said of each of \`${several.place}\` here${several.variants ? '' : unnumbered(others)}`,
          alike: [[several.place, ...others], ...others.map((o) => [several.place, o])],
        });
      } else if (others.length > 0 && least([one!, ...others]) > most) {
        out.set(one!, {
          why: `it gives a value to \`${one}\`, and ${quoted(others)} may be the same one of \`${several.place}\`, or all of them: what is said of ${others.length === 1 ? 'that one' : 'these'} is not read as said of \`${one}\` here${unnumbered([one!, ...others])}`,
          alike: [[several.place, one!, ...others]],
        });
      }
    }
  }
  return [...out.values()];
}

/** The variation two variants of which one condition reads: a system has one of them. */
export const twoVariants = (of: readonly Several[], names: readonly string[]): Several | undefined =>
  of.find((s) => s.variants && s.ones.filter((o) => names.some((n) => isWithin(n, o))).length > 1);

/** Of each variation the variant that `names` reads: the systems in which there is that one are those in which it has these values. */
export const variantsRead = (of: readonly Several[], names: readonly string[]): { place: string; one: string }[] =>
  of.filter((s) => s.variants).flatMap((s) => s.ones.filter((one) => names.some((n) => isWithin(n, one))).map((one) => ({ place: s.place, one })));

/** The feature `name` of `part`, or the variant of that name where it varies by its type. */
const stepTo = (model: Model, part: ElementRecord, name: string): ElementRecord | undefined => featureNamed(model, part.id, name) ?? variantsOf(model, part).find((v) => v.declaredName === name);
/** The feature `place` leads to from `root`. */
export function featureAt(model: Model, root: ElementRecord, place: readonly string[]): ElementRecord | undefined {
  let at: ElementRecord | undefined = root;
  for (const step of place) at = at && stepTo(model, at, step);
  return at;
}

/** How many there may be of the part `place` leads to from `root`, by the numbers on the way. */
function numberAt(model: Model, root: ElementRecord, place: readonly string[]): { least: number; most: number } {
  let part: ElementRecord | undefined = root;
  let [least, most] = [1, 1];
  for (const [i, step] of place.entries()) {
    part = stepTo(model, part, step);
    if (part === undefined) return { least: 0, most: Infinity };
    const n = numberOf(model, part);
    // Of a part that is there: what it is in is there too.
    least *= i === place.length - 1 ? n.least : Math.max(1, n.least);
    most *= n.most;
  }
  return { least, most };
}

/** Does the multiplicity a part has, its own or the nearest it inherits, admit none of it? One not a literal may. */
export const mayBeAbsent = (model: Model, part: ElementRecord): boolean => numberOf(model, part).least === 0;

/** How many there may be of a part, by the multiplicity it has, its own or the nearest it inherits: any number, where that is no literal. */
function numberOf(model: Model, part: ElementRecord): { least: number; most: number } {
  const seen = new Set<ElementId>();
  for (let level = [part]; level.length > 0; ) {
    const written = level.map((p) => p.attrs.multiplicity).filter((m): m is string => typeof m === 'string' && m.trim() !== '');
    if (written.length > 0) {
      const numbers = written.map((m) => {
        const [low, high = low] = m.replace(/[[\]]/g, '').split('..').map((n) => n.trim());
        const literal = (n: string | undefined, other: number): number => (n !== undefined && /^\d+$/.test(n) ? Number(n) : other);
        return { least: literal(low, 0), most: literal(high, Infinity) };
      });
      return { least: Math.max(...numbers.map((n) => n.least)), most: Math.min(...numbers.map((n) => n.most)) };
    }
    level = level.flatMap((p) => {
      if (seen.has(p.id)) return [];
      seen.add(p.id);
      return model
        .relationshipsFrom(p.id)
        .filter((r) => r.eClass === 'Redefinition' || r.eClass === 'Subsetting')
        .flatMap((r) => r.target ?? [])
        .map((t) => model.get(t))
        .filter((t): t is ElementRecord => t !== undefined && t.attrs.isLibrary !== true);
    });
  }
  return { least: 1, most: 1 }; // a part that writes none is exactly one (§7.6.3)
}
