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
 * And a counterexample is one of a system that can be: {@link namelyThose}.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { redefinedClosure } from './inheritance';
import { featureNamed, STEP_KINDS } from './path-values';
import { variantsOf, type HeldPromise, type Placement } from './promises';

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

/** A part whose every value may be that of one with a name of its own, of each of which something is told. */
export interface Namely {
  place: string;
  ones: readonly string[];
  variants: boolean;
}

/**
 * The part the name of a value goes through that is one of its variants, or several of which as many have a name of their own, where
 * something is `told` of each of these: at such a value a counterexample may be one of no system. A part that states no number of
 * its own may be as many as those it is one of (SysML 7.6.3).
 */
export function namelyThose(model: Model, root: ElementRecord, at: string, onesOf: (place: readonly string[]) => readonly Placement[], told: (place: string, value: string) => boolean): (name: string) => Namely | undefined {
  return (name) => {
    const steps = name.startsWith(`${at}::`) ? name.slice(at.length + 2).split('::') : [];
    let part: ElementRecord | undefined = root;
    let most = 1;
    for (let i = 1; i < steps.length; i += 1) {
      part = featureNamed(model, part.id, steps[i - 1]!);
      if (part === undefined || !STEP_KINDS.has(part.eClass)) return undefined;
      const variants = variantsOf(model, part);
      most *= numberOf(model, part).most;
      if (variants.some((v) => v.declaredName === steps[i])) continue;
      const ones = onesOf(steps.slice(0, i)).filter((o) => variants.length === 0 || variants.some((v) => v.id === o.part.id));
      const spoken = ones.filter((o) => told([at, ...o.place].join('::'), steps.slice(i).join('::')));
      const least = spoken.reduce((n, o) => n + leastOf(model, root, o.place), 0);
      if (variants.length > 0 ? spoken.length < variants.length : spoken.length === 0 || least < most) continue;
      return { place: [at, ...steps.slice(0, i)].join('::'), ones: spoken.map((o) => o.place.join('::')), variants: variants.length > 0 };
    }
    return undefined;
  };
}

/** How many there are at least of the part `place` leads to from `root`. */
function leastOf(model: Model, root: ElementRecord, place: readonly string[]): number {
  let part: ElementRecord | undefined = root;
  let least = 1;
  for (const step of place) {
    part = featureNamed(model, part.id, step);
    if (part === undefined) return 0;
    least *= numberOf(model, part).least;
  }
  return least;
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
