/**
 * How many of the OMG's example models load without an error, each with the files of the collection it imports.
 *
 *   git clone --depth 1 https://github.com/Systems-Modeling/SysML-v2-Release   (EPL-2.0, not kept here)
 *   find SysML-v2-Release/sysml/src -name '*.sysml' | sort | npx tsx scripts/omg-examples.ts
 *
 * An error in an imported file is that file's, not counted against the one that imports it.
 */
import { readFileSync } from 'node:fs'; import { dirname } from 'node:path'; import { loadModelText } from '../src/text/load';
const files = readFileSync(0, 'utf8').trim().split('\n'); const src = new Map(files.map((f) => [f, readFileSync(f, 'utf8')])); const N = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`; const un = (s: string) => s.replace(/^'|'$/g, '');
const roots = new Map<string, string[]>(); for (const [f, t] of src) { const m = new RegExp(String.raw`^\s*(?:library\s+|standard\s+library\s+)?package\s+(?:<[^>]*>\s*)?(${N})`, 'm').exec(t); if (m) roots.set(un(m[1]!), [...(roots.get(un(m[1]!)) ?? []), f]); }
const deps = (f: string, seen = new Set<string>([f])): Set<string> => { for (const m of src.get(f)!.matchAll(new RegExp(String.raw`\bimport\s+(?:all\s+)?(${N})::`, 'g'))) { const c = roots.get(un(m[1]!)) ?? []; const g = c.find((x) => dirname(x) === dirname(f)) ?? c[0]; if (g && !seen.has(g)) { seen.add(g); deps(g, seen); } } return seen; };
const codes: Record<string, { files: Set<string>; ex: string[] }> = {}; let ok = 0; const bad: string[] = [];
for (const f of files) { const d = [...deps(f)].filter((x) => x !== f); const pre = d.map((x) => src.get(x)!).join('\n'); const off = pre === '' ? 0 : pre.split('\n').length; const r = await loadModelText(pre === '' ? src.get(f)! : `${pre}\n${src.get(f)!}`); const er = (r.report.diagnostics as any[]).filter((x) => x.severity === 'error' && ((x.range?.start?.line ?? x.line ?? 1e9) > off)); if (!er.length) { ok++; continue; } bad.push(f); const parse = er.filter((x) => String(x.code).startsWith('parse/')); const L = src.get(f)!.split('\n');
  for (const x of parse.length ? parse.slice(0, 1) : er) { const c = (codes[x.code] ??= { files: new Set(), ex: [] }); c.files.add(f); if (c.ex.length < 60) c.ex.push(`${f.split('/').pop()} ${(x.range?.start?.line ?? x.line) - off} | ${(L[(x.range?.start?.line ?? x.line) - off - 1] ?? '').trim().slice(0, 95)}${parse.length ? '' : ' | ' + x.message.slice(0, 90)}`); } }
console.log({ files: files.length, ok }); for (const [k, v] of Object.entries(codes).sort((a, b) => b[1].files.size - a[1].files.size)) { console.log(`\n${v.files.size} ${k}`); const seen = new Set<string>(); for (const e of v.ex) { const key = e.split('|')[0]!.split(' ').slice(0, -2).join(' '); if (seen.has(key)) continue; seen.add(key); if (seen.size <= 24) console.log('   ' + e); } }
