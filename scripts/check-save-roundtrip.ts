/**
 * check-save-roundtrip — evidence that no parsed text is read and then thrown away.
 *
 * `mapper/parsed-detail-unread` says any property the mapping never READ. A property read and then discarded leaves no
 * element behind, so Save cannot write it: for each file that parses and loads with no error and no "unread" finding,
 * this loads the file, saves it (user model only), loads the saved text, and compares the two models element by
 * element (metaclass, qualified name, endpoints, every attribute). Any element or attribute lost on the way is
 * printed and the exit code is 1.
 *
 *   npx tsx scripts/check-save-roundtrip.ts <file.sysml>...       (or a list file with --list <path>)
 */
import { readFileSync } from 'node:fs';
import { loadModelText } from '../src/text/load';
import { serializeUserModelSignals } from '../src/text/health';
import type { Model } from '../src/core/model';

function signature(m: Model): Map<string, number> {
  const q = (id: string): string => {
    const parts: string[] = [];
    for (let e = m.get(id); e; e = e.ownerId ? m.get(e.ownerId) : undefined) parts.unshift(e.declaredName ?? e.eClass);
    return parts.join('::');
  };
  // Spelling, not meaning: how an endpoint chain or a bare state action name was written (the endpoints themselves
  // are compared), and whether a redefinition is held as a Redefinition element or a `redefines` attribute.
  const SPELLING = new Set(['implicit', 'sourceChain', 'targetChain', 'stateBareName', 'redefines']);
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
    // `end x` / `timeslice t` are references already; Save spells the `ref` out (`end ref x`), the same element.
    const a = Object.entries(e.attrs).filter(([k]) => !SPELLING.has(k) && !(k === 'isRef' && e.eClass === 'ReferenceUsage')).map(([k, v]) => `${k}=${JSON.stringify(v)}`).sort().join(',');
    const rd = [...(redefs.get(e.id) ?? [])].sort().join('|');
    const s = `${e.eClass} ${q(e.id)} src[${(e.source ?? []).map(q).join('|')}] tgt[${(e.target ?? []).map(q).join('|')}] {${a}}${rd ? ` :>>[${rd}]` : ''}`;
    out.set(s, (out.get(s) ?? 0) + 1);
  }
  return out;
}

const args = process.argv.slice(2);
const files = args[0] === '--list' ? readFileSync(args[1]!, 'utf8').trim().split('\n') : args;
let checked = 0, skipped = 0, failed = 0;
for (const f of files) {
  const r1 = await loadModelText(readFileSync(f, 'utf8'));
  const ds = r1.report.diagnostics;
  if (!r1.model || ds.some((d) => d.severity === 'error' || String(d.code).includes('unread'))) { skipped++; continue; }
  const r2 = await loadModelText(serializeUserModelSignals(r1.model).text);
  if (!r2.model) { failed++; console.log(`${f}: the saved text does not load`); continue; }
  const a = signature(r1.model), b = signature(r2.model);
  const lost = [...a].filter(([s, n]) => (b.get(s) ?? 0) < n).map(([s]) => s);
  checked++;
  if (lost.length > 0) {
    failed++;
    console.log(`${f}: ${lost.length} element(s) changed or lost through Save`);
    for (const s of lost.slice(0, 8)) console.log(`  - ${s.slice(0, 240)}`);
    const gained = [...b].filter(([s, n]) => (a.get(s) ?? 0) < n).map(([s]) => s);
    for (const s of gained.slice(0, 8)) console.log(`  + ${s.slice(0, 240)}`);
  }
}
console.log(`check-save-roundtrip: ${checked} file(s) compared, ${skipped} skipped (an error or an unread finding: already loud), ${failed} with a loss`);
process.exitCode = failed > 0 ? 1 : 0;
