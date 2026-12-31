/**
 * The tool's answers beside those of the readers in ../independent: what every comparison counts, and how it loads its models.
 *
 * Many small models are loaded as one text, each in a package of its own (`P17` is the model of seed 17), for a load costs
 * a second and most of it is the library. Models in packages of their own share no name, so none changes what another says; what leaves
 * the proofs of a whole text open is kept in texts of its own ({@link loaded}'s `group`).
 */
import type { ElementId, Model } from '../../../src/core';
import { loadModelText } from '../../../src/text/load';

/** What is compared, one entry per kind of question. */
export const AREAS = ['values', 'proofs', 'bounds', 'refinement', 'actions', 'values over a run', 'state machines', 'walk', 'links', 'forms', 'fault trees', 'promises further down', 'coverage', 'nested ports', 'ends of a definition', 'open designs', 'ends of one thing', 'ends said from elsewhere', 'ends of parts in doubt', 'names of one thing', 'families', 'requirements asked', 'linked parts', 'said from around'] as const;
export type Area = (typeof AREAS)[number];

/** An answer of the tool that the text does not give. `text` is the model of the seed alone. */
export interface Disagreement { area: Area; seed: number; kind: string; detail: string; text: string }

export interface Compared {
  area: Area;
  /** Models drawn, loaded and asked. */
  models: number;
  /** Answers of the tool laid beside the reference, those that say it cannot tell included. */
  comparisons: number;
  /** Of these, the ones that say true, false, a value or an end. */
  definite: number;
  wrong: Disagreement[];
  /** Models that did not load, or that the reference does not read, with the seed and why. */
  leftOut: { seed: number; why: string }[];
  /** What else was counted, by name. */
  tally: Record<string, number>;
}

/** The seeds of one run: `count` of them from `from` on, and those of `also`. */
export interface Seeds { from: number; count: number; also?: readonly number[] }

/** Gathers one {@link Compared}. */
export class Tally {
  readonly result: Compared;
  constructor(readonly area: Area) { this.result = { area, models: 0, comparisons: 0, definite: 0, wrong: [], leftOut: [], tally: {} }; }
  bump(name: string, by = 1): void { this.result.tally[name] = (this.result.tally[name] ?? 0) + by; }
  /** An answer that says the tool cannot tell. */
  open(name: string): void { this.result.comparisons++; this.bump(name); }
  /** A definite answer. */
  definite(name: string): void { this.result.comparisons++; this.result.definite++; this.bump(name); }
  wrong(seed: number, kind: string, detail: string, text: string): void { this.result.wrong.push({ area: this.area, seed, kind, detail, text }); }
  leaveOut(seed: number, why: string): void { this.result.leftOut.push({ seed, why }); }
}

export const packageOf = (seed: number): string => `P${seed}`;
/** The seed of the package a qualified name starts with. */
export const seedOf = (qualifiedName: string): number => Number(/^P(\d+)::/.exec(qualifiedName)?.[1] ?? NaN);

const NAMES = 'private import SI::*; private import ISQ::*; private import ScalarValues::*;';
/** The model of one seed as a text that loads on its own. */
export const alone = (seed: number, body: string, isBare?: boolean): string => (isBare ? `${NAMES}\n${body}` : `package ${packageOf(seed)} { ${NAMES}\n${body}\n}`);

export interface Loaded<T> {
  model: Model;
  drawn: Map<number, T>;
  /** The element a qualified name names, of the packages here. */
  idOf(qualifiedName: string): ElementId;
}

/**
 * The models of the seeds, `size` to a text. A text that does not load is taken apart, and the model at fault is left out and
 * counted: the tests hold that count at none.
 */
export async function* loaded<T extends { text: string; /** Loaded only with others of the same group; `alone` with none. */ group?: string; /** In no package: one of the group `alone`. */ isBare?: true }>(seeds: Seeds, size: number, draw: (seed: number) => T | undefined, tally: Tally): AsyncGenerator<Loaded<T>> {
  const all: [number, T][] = [];
  for (const seed of new Set([...Array.from({ length: seeds.count }, (_, i) => seeds.from + i), ...(seeds.also ?? [])])) {
    const drawn = draw(seed);
    if (drawn === undefined) tally.bump('drawn, and not of use here'); else all.push([seed, drawn]);
  }
  const load = async (some: [number, T][]): Promise<Loaded<T>[]> => {
    const { model, report } = await loadModelText(some.map(([seed, d]) => alone(seed, d.text, d.isBare)).join('\n'));
    const broken = report.diagnostics.filter((d) => d.severity === 'error' && (d.ruleId === 'parse' || String(d.code).startsWith('import/')));
    if (!model || broken.length > 0) {
      if (some.length > 1) return (await Promise.all(some.map((one) => load([one])))).flat();
      tally.leaveOut(some[0]![0], `does not load: ${broken.map((d) => d.message).join('; ').slice(0, 200)}`);
      return [];
    }
    tally.result.models += some.length;
    const ids = new Map<string, ElementId>();
    for (const e of model.all()) if (e.attrs.isLibrary !== true && e.declaredName !== undefined) { const q = model.qualifiedName(e.id); if (!ids.has(q)) ids.set(q, e.id); }
    return [{
      model, drawn: new Map(some),
      idOf: (q) => { const id = ids.get(q); if (id === undefined) throw new Error(`no ${q}`); return id; },
    }];
  };
  const groups = new Map<string, [number, T][]>();
  for (const one of all) { const g = one[1].group ?? ''; groups.set(g, [...(groups.get(g) ?? []), one]); }
  for (const [name, some] of groups) {
    const step = name === 'alone' ? 1 : size;
    for (let i = 0; i < some.length; i += step) yield* await load(some.slice(i, i + step));
  }
}

/** The text of an expression with the blanks left out, to find it again. */
export const squash = (s: string): string => s.replace(/\s+/g, '');
