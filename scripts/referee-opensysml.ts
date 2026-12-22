/**
 * Compare how Sysprose and OpenSysML (https://github.com/Open-MBEE/OpenSysML, Apache-2.0) read the same files.
 *
 *   OPENSYSML_BIN=/path/to/sysml npx tsx scripts/referee-opensysml.ts [--json out.json] <file.sysml | dir> …
 *
 * Two independent readers of one text: where they bind a name to different features, or one refuses what the other
 * takes, one of them is wrong (or the text is ambiguous), and a person decides which. Agreement is evidence, not proof:
 * both can misread alike. Nothing is downloaded: the binary is the caller's, and its version is printed with the result.
 *
 * Compared per file: the verdict (errors or none) and every typing, subsetting, redefinition, reference subsetting and
 * subclassification of a user element, by the effective qualified names of its two ends.
 *
 * Exit: 0 no difference, 1 differences, 2 usage or the binary cannot be run.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadModelText } from '../src/text/load';
import { resolveDeclaredTypeName } from '../src/library/resolve';
import { effectiveNameOf } from '../src/semantics/inheritance';
import { endPairs } from '../src/semantics/port-conformance';
import type { ElementRecord, Model } from '../src/core/index';

const ENDS: Record<string, [string, string]> = {
  FeatureTyping: ['typedFeature', 'type'],
  ConjugatedPortTyping: ['typedFeature', 'type'],
  Subsetting: ['subsettingFeature', 'subsettedFeature'],
  ReferenceSubsetting: ['referencingFeature', 'referencedFeature'],
  Redefinition: ['redefiningFeature', 'redefinedFeature'],
  Subclassification: ['subclassifier', 'superclassifier'],
};

/**
 * Differences a person has already judged, by OpenSysML's code: why they are no news. A file whose only errors are these
 * is still compared name by name. Judged against v0.14.0 on 2026-12-22; an entry that names a gap of Sysprose stays
 * here only while TODO.md holds it open.
 */
const JUDGED: { code: string; when?: RegExp; why: string }[] = [
  { code: 'unresolved', when: /import its package/, why: 'a library name used without an import: Sysprose finds it by its last-resort library index (open in TODO.md: it does not say so)' },
  { code: 'import-visibility', why: 'an import with no visibility word: read as private (open in TODO.md: it does not say so)' },
];
const judged = (error: string): string | undefined => JUDGED.find((j) => error.startsWith(`${j.code}:`) && (j.when?.test(error) ?? true))?.why;

type Reading = { errors: string[]; warnings: string[]; refused?: string; edges: Map<string, Set<string>> };
type Api = Record<string, unknown> & { '@id': string; '@type': string };

const add = (m: Map<string, Set<string>>, kind: string, from: string, to: string): void => {
  const key = `${kind} ${from}`;
  m.set(key, (m.get(key) ?? new Set()).add(to));
};

/** `variant smallEngine;` goes by the name of the usage it references (SysML v2 §7.6.7). */
function variantName(model: Model, el: ElementRecord): string | undefined {
  if (el.attrs.isVariant !== true) return undefined;
  const id = model.relationshipsFrom(el.id).find((r) => r.eClass === 'ReferenceSubsetting')?.target?.[0];
  return id === undefined ? undefined : model.get(id)?.declaredName;
}

/** `P::V2::wheels` with every unnamed redefinition under its effective name; undefined when a step has none. */
function pathOf(model: Model, el: ElementRecord): string | undefined {
  if (el.attrs.isLibrary === true) return `lib:${el.id.replace(/^stdlib:/, '')}`;
  const names: string[] = [];
  let cur: ElementRecord | undefined = el;
  while (cur) {
    const n: string | undefined = cur.declaredName ?? effectiveNameOf(model, cur) ?? variantName(model, cur) ?? cur.declaredShortName;
    if (n === undefined) return undefined;
    names.unshift(n);
    cur = cur.ownerId === null ? undefined : model.get(cur.ownerId);
  }
  return names.join('::');
}

async function sysprose(text: string): Promise<Reading> {
  const { model, report } = await loadModelText(text);
  const edges = new Map<string, Set<string>>();
  if (model) {
    for (const r of model.all()) {
      if (!(r.eClass in ENDS) || r.attrs.isLibrary === true || r.attrs.implicit === true) continue;
      const s = model.get(r.source?.[0] ?? '');
      if (!s || s.attrs.implicit === true || s.attrs.isLibrary === true) continue;
      const from = pathOf(model, s);
      if (from === undefined) continue;
      for (const id of r.target ?? []) {
        let t = model.get(id);
        // A chain end this tool copies into the usage stands for the feature it redefines.
        while (t?.attrs.implicit === true) t = model.get(model.relationshipsFrom(t.id).find((x) => x.eClass === 'Redefinition')?.target?.[0] ?? '');
        const to = t && pathOf(model, t);
        // `: ~FP` is a typing by FP's conjugate: this tool keeps the `~` on the port, the metamodel types it by `FP::'~FP'`.
        const conj = (r.eClass === 'FeatureTyping' || r.eClass === 'ConjugatedPortTyping') && s.attrs.conjugated === true ? '~' : '';
        if (to !== undefined) add(edges, r.eClass === 'ConjugatedPortTyping' ? 'FeatureTyping' : r.eClass, from, conj + to);
      }
    }
    // A value type outside ScalarValues is kept as the text written (`attrs.type`); what it names is asked of the binder.
    for (const a of model.all()) {
      if (a.attrs.isLibrary === true || a.attrs.implicit === true || typeof a.attrs.type !== 'string') continue;
      const from = pathOf(model, a);
      const t = resolveDeclaredTypeName(model, a.attrs.type, a.ownerId, a.id);
      const to = t && pathOf(model, t);
      if (from !== undefined && to !== undefined) add(edges, 'FeatureTyping', from, to);
    }
    // The ends of `connect a ::> x to b ::> y`: kept on the connection here, end features of it in the metamodel.
    for (const c of model.all()) {
      if (c.attrs.isLibrary === true || c.attrs.implicit === true || c.attrs.bodyEnds === true) continue;
      if (c.eClass !== 'ConnectionUsage' && c.eClass !== 'InterfaceUsage') continue;
      const at = pathOf(model, c);
      if (at === undefined) continue;
      const pairs = endPairs(model, c.id);
      // With no definition to name them, the ends are the `source` and `target` of the library's binary link.
      const ends: [string | undefined, string | undefined][] = pairs.length > 0
        ? pairs.map((p) => [effectiveNameOf(model, p.end), p.related])
        : [['source', c.source?.[0]], ['target', c.target?.[0]]];
      for (const [end, related] of ends) {
        let t = model.get(related ?? '');
        while (t?.attrs.implicit === true) t = model.get(model.relationshipsFrom(t.id).find((x) => x.eClass === 'Redefinition')?.target?.[0] ?? '');
        const to = t && pathOf(model, t);
        if (to !== undefined && end !== undefined) add(edges, 'ReferenceSubsetting', `${at}::${end}`, to);
      }
    }
  }
  const said = (severity: string): string[] => report.diagnostics.filter((d) => d.severity === severity).map((d) => `${d.code}: ${d.message}`);
  return { errors: said('error'), warnings: said('warning'), edges };
}

function openSysml(bin: string, file: string): Reading {
  const run = (args: string[]) => spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000 });
  const v = run(['-validate', '-json', file]);
  let errors: string[] = [];
  try {
    const j = JSON.parse(v.stdout) as { exit: number; diagnostics: { severity?: string; code?: string; message?: string }[] | null; errors: unknown[] | null };
    errors = (j.diagnostics ?? []).filter((d) => (d.severity ?? 'error') === 'error').map((d) => `${d.code ?? ''}: ${d.message ?? ''}`);
    if (errors.length === 0 && j.exit !== 0) errors = (j.errors ?? ['exit ' + j.exit]).map(String);
  } catch {
    return { errors: [], warnings: [], refused: (v.stderr || 'no JSON').slice(0, 200), edges: new Map() };
  }
  const edges = new Map<string, Set<string>>();
  const c = run(['-convert', 'api-json', file]);
  let els: Api[];
  try {
    els = JSON.parse(c.stdout) as Api[];
  } catch {
    return { errors, warnings: [], refused: c.stderr.split('\n').filter((l) => !l.startsWith('note:')).join(' ').slice(0, 240), edges };
  }
  const by = new Map(els.map((e) => [e['@id'], e]));
  const ref = (x: unknown): string | undefined => (x && typeof x === 'object' ? ((Array.isArray(x) ? x[x.length - 1] : x) as Api)?.['@id'] : undefined);
  const redefines = new Map<string, string>();
  for (const e of els) {
    const from = e['@type'] === 'Redefinition' ? ref(e.redefiningFeature) : undefined;
    const to = from === undefined ? undefined : ref(e.redefinedFeature);
    if (from !== undefined && to !== undefined && !redefines.has(from)) redefines.set(from, to);
  }
  // An unnamed redefinition goes by the declared name of what it redefines, however the text spelled it (an alias, a
  // short name), as on the other side.
  const effective = (e: Api, seen: Set<string>): string | undefined => {
    if (typeof e.declaredName === 'string') return e.declaredName;
    const next = by.get(redefines.get(e['@id']) ?? '');
    if (next !== undefined && !seen.has(e['@id'])) return effective(next, seen.add(e['@id']));
    return typeof e.name === 'string' ? e.name : typeof e.declaredShortName === 'string' ? e.declaredShortName : undefined;
  };
  const name = (id: string | undefined): string | undefined => {
    if (id === undefined) return undefined;
    const e = by.get(id);
    if (e === undefined) return `lib:${id}`;
    const last = ref(e.chainingFeature);
    if (last !== undefined) return name(last);
    const parts: string[] = [];
    for (let cur: Api | undefined = e; cur !== undefined; cur = by.get(ref(cur.owner) ?? '')) {
      if (cur['@type'] === 'Namespace') break; // the file's root
      const own = effective(cur, new Set());
      if (own === undefined) return undefined;
      parts.unshift(own);
    }
    return parts.join('::');
  };
  // A flow's ends and payload are features of it in the metamodel and attributes of it here: not compared.
  const inFlow = (id: string | undefined): boolean => {
    for (let cur = by.get(id ?? ''); cur !== undefined; cur = by.get(ref(cur.owner) ?? '')) if (/Flow(Connection)?Usage$/.test(cur['@type'])) return true;
    return false;
  };
  for (const e of els) {
    const ends = ENDS[e['@type']];
    if (ends === undefined || e.isImplied === true || inFlow(ref(e[ends[0]]) ?? ref(e.source))) continue;
    const from = name(ref(e[ends[0]]) ?? ref(e.source));
    const to = name(ref(e[ends[1]]) ?? ref(e.target));
    const target = to?.replace(/^(.*?)(?:::~[^:]+)$/, '~$1');
    if (from !== undefined && target !== undefined && !from.startsWith('lib:')) add(edges, e['@type'] === 'ConjugatedPortTyping' ? 'FeatureTyping' : e['@type'], from, target);
  }
  return { errors, warnings: [], edges };
}

function filesOf(p: string): string[] {
  if (!statSync(p).isDirectory()) return [p];
  return readdirSync(p).sort().flatMap((f) => (statSync(join(p, f)).isDirectory() ? filesOf(join(p, f)) : f.endsWith('.sysml') ? [join(p, f)] : []));
}

const args = process.argv.slice(2);
const at = args.indexOf('--json');
const out = at >= 0 ? args.splice(at, 2)[1] : undefined;
const bin = process.env.OPENSYSML_BIN;
const version = bin ? spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout?.split('\n')[0] : undefined;
if (!bin || !version || args.length === 0) {
  console.error('usage: OPENSYSML_BIN=/path/to/sysml npx tsx scripts/referee-opensysml.ts [--json out.json] <file.sysml | dir> …');
  process.exit(2);
}
const count = { files: 0, sameVerdict: 0, warnedOnly: 0, compared: 0, edges: 0, agree: 0, differ: 0, onlySysprose: 0, onlyOther: 0, refused: 0 };
const rows: object[] = [];
const seenJudged = new Map<string, Set<string>>();
for (const file of args.flatMap(filesOf)) {
  count.files++;
  const ours = await sysprose(readFileSync(file, 'utf8'));
  const theirs = openSysml(bin, file);
  // What is left once the judged differences are set aside, and the warnings Sysprose gives a file the other one refuses.
  for (const x of theirs.errors) {
    const why = judged(x);
    if (why !== undefined) seenJudged.set(why, (seenJudged.get(why) ?? new Set()).add(file));
  }
  theirs.errors = theirs.errors.filter((x) => judged(x) === undefined);
  const verdict = ours.errors.length > 0 === theirs.errors.length > 0;
  const warned = !verdict && ours.errors.length === 0 && ours.warnings.length > 0;
  if (verdict) count.sameVerdict++;
  else if (warned) count.warnedOnly++;
  const diffs: { edge: string; sysprose: string[]; openSysml: string[] }[] = [];
  if (theirs.refused !== undefined) count.refused++;
  else if (ours.errors.length === 0 && theirs.errors.length === 0) {
    count.compared++;
    for (const edge of new Set([...ours.edges.keys(), ...theirs.edges.keys()])) {
      const a = [...(ours.edges.get(edge) ?? [])].sort();
      const b = [...(theirs.edges.get(edge) ?? [])].sort();
      count.edges++;
      if (a.join() === b.join()) count.agree++;
      else {
        if (a.length === 0) count.onlyOther++;
        else if (b.length === 0) count.onlySysprose++;
        else count.differ++;
        diffs.push({ edge, sysprose: a, openSysml: b });
      }
    }
  }
  if (verdict && diffs.length === 0 && theirs.refused === undefined) continue;
  rows.push({ file, ...(verdict ? {} : { sysproseErrors: ours.errors, sysproseWarnings: ours.warnings, openSysmlErrors: theirs.errors }), ...(theirs.refused ? { refused: theirs.refused } : {}), diffs });
  console.log(`\n${file}`);
  if (!verdict) console.log(ours.errors.length ? `  only Sysprose reports an error: ${ours.errors[0]}` : `  OpenSysML reports an error${warned ? ', Sysprose a warning' : ' and Sysprose nothing'}: ${theirs.errors[0]}${warned ? `\n      Sysprose: ${ours.warnings[0]}` : ''}`);
  if (theirs.refused) console.log(`  not converted by OpenSysML: ${theirs.refused}`);
  for (const d of diffs) console.log(`  ${d.edge}\n      Sysprose   ${d.sysprose.join(', ') || '—'}\n      OpenSysML  ${d.openSysml.join(', ') || '—'}`);
}
console.log(`\n${version} · ${count.files} file(s): same verdict on ${count.sameVerdict}, an error there and a warning here on ${count.warnedOnly}; ${count.compared} compared name by name (${count.refused} not converted by OpenSysML)`);
console.log(`${count.edges} binding(s): ${count.agree} agree, ${count.differ} differ, ${count.onlySysprose} only in Sysprose, ${count.onlyOther} only in OpenSysML`);
for (const [why, files] of seenJudged) console.log(`already judged, ${files.size} file(s): ${why}`);
if (out) writeFileSync(out, JSON.stringify({ version, count, rows }, null, 1));
process.exit(rows.length > 0 ? 1 : 0);
