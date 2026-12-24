/**
 * How many of the OMG's example models load without an error, each with the files of the collection it imports.
 *
 *   git clone --depth 1 https://github.com/Systems-Modeling/SysML-v2-Release   (EPL-2.0, not kept here)
 *   find SysML-v2-Release/sysml/src -name '*.sysml' | sort | npx tsx scripts/omg-examples.ts
 *
 * An error in an imported file is that file's, not counted against the one that imports it.
 */
import { readFileSync } from 'node:fs'; import { dirname } from 'node:path'; import { loadModelText } from '/home/xcos/sysprose-wt/omg/src/text/load';
const files = readFileSync(0, 'utf8').trim().split('\n'); const src = new Map(files.map((f) => [f, readFileSync(f, 'utf8')])); const N = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`; const un = (s: string) => s.replace(/^'|'$/g, '');
const roots = new Map<string, string[]>(); for (const [f, t] of src) { const m = new RegExp(String.raw`^\s*(?:library\s+|standard\s+library\s+)?package\s+(?:<[^>]*>\s*)?(${N})`, 'm').exec(t); if (m) roots.set(un(m[1]!), [...(roots.get(un(m[1]!)) ?? []), f]); }
const deps = (f: string, seen = new Set<string>([f])): Set<string> => { for (const m of src.get(f)!.matchAll(new RegExp(String.raw`\bimport\s+(?:all\s+)?(${N})::`, 'g'))) { const c = roots.get(un(m[1]!)) ?? []; const g = c.find((x) => dirname(x) === dirname(f)) ?? c[0]; if (g && !seen.has(g)) { seen.add(g); deps(g, seen); } } return seen; };

import { readFileSync as rf } from 'node:fs';
const only = process.env.ONLY ? new Set(rf(process.env.ONLY, 'utf8').trim().split('\n')) : undefined; let ok = 0, n = 0; const bad: string[] = [];
const log = console.log; console.log = () => {};
for (const f of files) { if (only && !only.has(f)) continue; if (process.env.PAT && !f.includes(process.env.PAT)) continue; n++; const d = [...deps(f)].filter((x) => x !== f); const pre = d.map((x) => src.get(x)!).join('\n'); const off = pre === '' ? 0 : pre.split('\n').length; const L = src.get(f)!.split('\n');
  const r = await loadModelText(pre === '' ? src.get(f)! : `${pre}\n${src.get(f)!}`); const er = (r.report.diagnostics as any[]).filter((x) => x.severity === 'warning' && x.code !== 'validation/requirement-subject' && ((x.range?.start?.line ?? x.line ?? 1e9) > off));
  if (!er.length) { ok++; continue; } bad.push(f); log('== ' + f.split('/sysml/src/')[1]); for (const x of er.slice(0, Number(process.env.MAX ?? 6))) { const l = (x.range?.start?.line ?? x.line) - off; log(`   ${l} ${x.code || x.ruleId} | ${(L[l - 1] ?? '').trim().slice(0, 100)} | ${x.message.slice(0, 900)}`); } }
log('TOTAL', n, 'ok', ok); if (process.env.OUT) { const { writeFileSync } = await import('node:fs'); writeFileSync(process.env.OUT, bad.join('\n') + '\n'); }
