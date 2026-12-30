/** What each reader says of the named constraints of a model, and where: by the check, the solver and both engines. */
import type { Model } from '../../src/core';
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { effectiveQualifiedName } from '../../src/semantics/inheritance';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import type { Truth } from './one-reading';

export interface Said {
  reader: 'check' | 'solver' | 'smt' | 'literal';
  /** The name of the constraint. */
  name: string;
  /** The thing it is read in, by its name in the package: `''` where it is written. */
  where: string;
  said: Truth;
  why: string;
}

const truthOf = (word: string): Truth => (/^(satisfied|proved|holds-at-\w+)$/.test(word) ? 'T' : /^(violated|refuted)$/.test(word) ? 'F' : '-');

export async function answersOf(m: Model): Promise<Said[]> {
  const out: Said[] = [];
  const inPackage = (name: string): string => name.replace(/^\w+::/, '');
  const nameOf = (id: string): string => m.get(id)?.declaredName ?? '';
  /** The satisfier a `satisfy` reads a requirement for, by its id. */
  const satisfiers = new Map<string, string>();
  /** A place a value written by a path adds (`attribute :>> rig.rail.len = 20 [m];` in `wag`) is `scope::path::step`, and in no model the caller has. */
  const placeOf = (id: string): string => {
    const at = m.get(id) === undefined ? id.lastIndexOf('::path::') : -1;
    if (at >= 0) return `${placeOf(id.slice(0, at))}::${nameOf(id.slice(at + '::path::'.length))}`;
    return satisfiers.get(id) ?? inPackage(m.get(id) !== undefined ? effectiveQualifiedName(m, id) : id);
  };
  for (const c of new ModelApi(m).checkConstraints()) {
    out.push({ reader: 'check', name: nameOf(c.id), where: '', said: truthOf(c.result), why: c.message });
    for (const i of c.instances ?? []) {
      if (m.get(i.contextId)?.eClass === 'Satisfy') satisfiers.set(i.contextId, i.context);
      out.push({ reader: 'check', name: nameOf(c.id), where: placeOf(i.instance ?? i.contextId), said: truthOf(i.result), why: i.message });
    }
  }
  for (const c of checkConstraintsNumeric(m)) {
    const [id, at] = c.id.split('@') as [string, string?];
    out.push({ reader: 'solver', name: nameOf(id), where: at === undefined ? '' : placeOf(at), said: truthOf(c.result), why: c.reason ?? '' });
  }
  for (const engine of ['smt', 'literal'] as const) {
    for (const r of (await verifyModel(m, { engine })).results) {
      const [name, at] = r.clause.qualifiedName.split(' in ') as [string, string?];
      out.push({ reader: engine, name: name.split('::').at(-1)!, where: at === undefined ? '' : inPackage(at), said: truthOf(r.claim), why: r.detail ?? '' });
    }
  }
  return out.filter((s) => s.name !== '');
}
