/**
 * Save round trip — the other half of "no silent drop".
 *
 * `mapper/parsed-detail-unread` says any parsed property the mapping never READ. A property read and then discarded
 * leaves no element, so Save cannot write it: loading the saved user model again and comparing the two models element
 * by element (metaclass, qualified name, endpoints, every attribute, a redefinition however it is held) shows it.
 * Attributes that record only how a thing was spelled are normalised away; anything else that differs is a loss.
 */
import type { Model } from '@core/model';
import { loadModelText } from './load';
import { serializeUserModelSignals } from './health';

/** Attributes that record spelling, not meaning; the endpoints they describe are compared themselves. */
const SPELLING = new Set(['implicit', 'sourceChain', 'targetChain', 'sourceSpelled', 'targetSpelled', 'stateBareName', 'redefines', 'unimportedNames']);

function signature(m: Model): Map<string, number> {
  const q = (id: string): string => {
    const parts: string[] = [];
    for (let e = m.get(id); e; e = e.ownerId ? m.get(e.ownerId) : undefined) parts.unshift(e.declaredName ?? e.eClass);
    return parts.join('::');
  };
  const redefs = new Map<string, Set<string>>();
  const addRedef = (id: string, t: string): void => {
    const set = redefs.get(id) ?? new Set<string>();
    set.add(t);
    redefs.set(id, set);
  };
  for (const e of m.all()) {
    if (e.eClass === 'Redefinition' && e.source?.[0]) for (const t of e.target ?? []) addRedef(e.source[0], q(t).split('::').pop()!);
    if (Array.isArray(e.attrs.redefines)) for (const t of e.attrs.redefines) addRedef(e.id, String(t).split('::').pop()!);
  }
  const out = new Map<string, number>();
  for (const e of m.all()) {
    if (e.attrs.isLibrary === true || e.eClass === 'Redefinition') continue;
    // `end x` / `timeslice t` are references already; Save spells the `ref` out, the same element.
    const a = Object.entries(e.attrs)
      .filter(([k]) => !SPELLING.has(k) && !(k === 'isRef' && e.eClass === 'ReferenceUsage'))
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .sort()
      .join(',');
    const rd = [...(redefs.get(e.id) ?? [])].sort().join('|');
    const s = `${e.eClass} ${q(e.id)} src[${(e.source ?? []).map(q).join('|')}] tgt[${(e.target ?? []).map(q).join('|')}] {${a}}${rd ? ` :>>[${rd}]` : ''}`;
    out.set(s, (out.get(s) ?? 0) + 1);
  }
  return out;
}

/** The elements of `model` that do not come back, unchanged, from Save and a reload (empty when nothing is lost). */
export async function saveRoundTripLosses(model: Model): Promise<string[]> {
  const again = await loadModelText(serializeUserModelSignals(model).text);
  if (!again.model) return ['the saved text does not load'];
  const a = signature(model);
  const b = signature(again.model);
  return [...a].filter(([s, n]) => (b.get(s) ?? 0) < n).map(([s]) => s);
}
