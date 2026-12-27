/**
 * Small models in one text, each in a package of its own: a load costs a second and most of it is the library.
 *
 * Packages share no name, so none changes what another says. Two things are of a whole text and not of a package: facts that
 * cannot hold together leave every proof over the text open, and the requirements with no subject are one set. A case of either
 * kind is loaded alone.
 */
import type { ElementId, Model } from '../../src/core';
import { loadModelText } from '../../src/text/load';

const NAMES = 'private import SI::*; private import ISQ::*; private import ScalarValues::*;';

export interface Apart {
  model: Model;
  /** The name of its package. A body is written as if it were `P`. */
  pkg: string;
  /** Is this the qualified name, or the id, of something of this package? */
  owns(name: string | null | undefined): boolean;
  has(id: ElementId | undefined): boolean;
  /** `name` with P for the package. */
  asP(name: string): string;
  /** `name`, written with P, as it is here. */
  here(name: string): string;
  idOf(declaredName: string): ElementId;
}

/** All of `bodies` in one text. */
export async function apart(bodies: readonly string[]): Promise<Apart[]> {
  const names = bodies.map((_, i) => (bodies.length === 1 ? 'P' : `P${i}`));
  const here = (pkg: string, name: string): string => name.replace(/\bP::/g, `${pkg}::`);
  const { model } = await loadModelText(bodies.map((body, i) => `package ${names[i]} { ${NAMES} ${here(names[i]!, body)} }`).join('\n'));
  if (!model) throw new Error(`does not load: ${bodies.join('\n')}`);
  const root = (id: ElementId): ElementId => { let at = id; for (let e = model.get(at); e?.ownerId != null; e = model.get(at)) at = e.ownerId; return at; };
  return names.map((pkg) => {
    const own = model.all().find((e) => e.declaredName === pkg && e.attrs.isLibrary !== true && e.ownerId === null)?.id;
    if (own === undefined) throw new Error(`no package ${pkg}`);
    const has = (id: ElementId | undefined): boolean => id !== undefined && model.has(id) && root(id) === own;
    return {
      model, pkg, has,
      owns: (name) => name?.startsWith(`${pkg}::`) === true,
      asP: (name) => name.replaceAll(`${pkg}::`, 'P::'),
      here: (name) => here(pkg, name),
      idOf: (declaredName) => {
        const hit = model.all().find((e) => e.declaredName === declaredName && e.attrs.isLibrary !== true && has(e.id));
        if (hit === undefined) throw new Error(`no ${declaredName} in ${pkg}`);
        return hit.id;
      },
    };
  });
}

/** What `ask` answers for each of `cases`, `size` of them to a text, a text asked for when the first of its cases is. */
export function inTexts<C, A>(cases: readonly C[], ask: (some: readonly C[]) => Promise<readonly A[]>, size = 10): (one: C) => Promise<A> {
  const asked = new Map<number, Promise<readonly A[]>>();
  return async (one) => {
    const i = cases.indexOf(one);
    if (i < 0) throw new Error('not one of the cases');
    const text = Math.floor(i / size);
    if (!asked.has(text)) asked.set(text, ask(cases.slice(text * size, (text + 1) * size)));
    return (await asked.get(text)!)[i % size]!;
  };
}

/** The model of one body alone. */
export const modelOf = async (body: string): Promise<Model> => (await apart([body]))[0]!.model;
