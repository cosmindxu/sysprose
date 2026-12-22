/**
 * Compare two VERDICTS of Sysprose with OpenSysML's (https://github.com/Open-MBEE/OpenSysML, Apache-2.0) on the same files;
 * `referee-opensysml.ts` compares what names bind to.
 *
 *   OPENSYSML_BIN=/path/to/sysml npx tsx scripts/referee-verdicts.ts [--json out.json] [--depth 4] <file.sysml | dir> …
 *
 * - Variability: the set of valid configurations of each family (`%configure … all`, which needs `z3` on the PATH).
 * - State machines: the states entered over EVERY sequence of the machine's events up to `--depth`, each sequence run by
 *   the other tool's executor. A state it enters that Sysprose calls unreachable is a contradiction. One Sysprose
 *   reaches and it does not enter is a lead: the bound may be too short, or a choice was resolved one way.
 *
 * A machine is run from the text Sysprose SAVES, which is standard notation, with the start Sysprose states it assumes
 * written in where the author named none (`entry; then <first state>;`), and under several of the executor's orders of choice (both fixed ones and four seeded). A
 * file whose saved text the other tool cannot parse is counted, not compared.
 *
 * Only what Sysprose decided is compared: a machine it walked to exhaustion with every guard decided, a family it
 * established. The rest is counted, not judged. Exit: 0 no difference, 1 differences, 2 usage.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementRecord, Model } from '../src/core/index';
import { reachReport } from '../src/semantics/mc/explore';
import { variabilityReport } from '../src/semantics/variability';
import { serializeUserModelSignals } from '../src/text/health';
import { loadModelText } from '../src/text/load';

const MAX_WORDS = 400;

function repl(bin: string, file: string, lines: string[]): string {
  return spawnSync(bin, [file], { input: [...lines, '%quit', ''].join('\n'), encoding: 'utf8', maxBuffer: 1 << 29, timeout: 180000, env: { ...process.env, OPENSYSML_MAX_EVENTS: '200' } }).stdout ?? '';
}

function filesOf(p: string): string[] {
  if (!statSync(p).isDirectory()) return [p];
  return readdirSync(p).sort().flatMap((f) => (statSync(join(p, f)).isDirectory() ? filesOf(join(p, f)) : f.endsWith('.sysml') ? [join(p, f)] : []));
}

/** Every sequence of `n` events; the shorter ones are its prefixes, read on the way. */
function words(alphabet: string[], n: number): string[][] {
  let out: string[][] = [[]];
  for (let i = 0; i < n; i++) {
    const next = out.flatMap((w) => alphabet.map((a) => [...w, a]));
    if (next.length > MAX_WORDS || next.length === 0) break;
    out = next;
  }
  return out;
}

/** The states the executor's trace says it entered, those it only passed through included. */
function statesIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/^\[trace\] enter: (.+)$/gm)) out.add(m[1]!.replace(/\s*\(.*$/, '').trim().split(/[.:]/).pop()!.replace(/'/g, ''));
  return out;
}

/** The names that trigger the machine's transitions, its generals' included. */
function alphabetOf(model: Model, transitions: Iterable<ElementRecord>): string[] {
  const out = new Set<string>();
  for (const t of transitions) if (typeof t.attrs.trigger === 'string') out.add(t.attrs.trigger);
  return [...out].sort();
}

/** `text` with the start Sysprose assumes written into the body of the machine `name`, once; undefined when it is not found. */
function withStart(text: string, owner: string | undefined, name: string, first: string): string | undefined {
  // Two owners may each have a `Modes`: the search starts at the owner's own declaration.
  const from = owner === undefined ? 0 : Math.max(0, text.search(new RegExp(`\\b(?:package|def|part) ${owner}\\b`)));
  const head = new RegExp(`(\\bstate(?: def)? ${name}\\b[^{;]*\\{)`);
  const rest = text.slice(from);
  return head.test(rest) ? text.slice(0, from) + rest.replace(head, `$1 entry; then ${first};`) : undefined;
}

type Row = { file: string; kind: 'states' | 'configurations'; subject: string; contradiction: boolean; sysprose: string[]; openSysml: string[]; note?: string };

const args = process.argv.slice(2);
const take = (flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at >= 0 ? args.splice(at, 2)[1] : undefined;
};
const outFile = take('--json');
const depth = Number(take('--depth') ?? 4);
const bin = process.env.OPENSYSML_BIN;
const version = bin ? spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout?.split('\n')[0] : undefined;
if (!bin || !version || args.length === 0 || !Number.isInteger(depth) || depth < 1) {
  console.error('usage: OPENSYSML_BIN=/path/to/sysml npx tsx scripts/referee-verdicts.ts [--json out.json] [--depth 4] <file.sysml | dir> …');
  process.exit(2);
}

const rows: Row[] = [];
const count = { files: 0, machines: 0, machinesSame: 0, machinesUndecidedHere: 0, machinesNotRunThere: 0, machinesNotParsedThere: 0, startsWritten: 0, families: 0, familiesSame: 0, familiesOptional: 0, familiesUndecidedHere: 0, familiesNotReadThere: 0 };
const skipped: string[] = [];
const scratch = mkdtempSync(join(tmpdir(), 'referee-'));
const sorted = (s: Iterable<string>): string[] => [...new Set(s)].sort();

for (const file of args.flatMap(filesOf)) {
  count.files++;
  const { model, report } = await loadModelText(readFileSync(file, 'utf8'));
  if (!model || report.diagnostics.some((d) => d.severity === 'error')) continue;

  const saved = serializeUserModelSignals(model).text;
  for (const m of reachReport(model).machines) {
    const qn = m.machine.qualifiedName;
    if (!m.exhaustive || m.unsupported.length > 0 || m.undeterminedGuards.length > 0) {
      count.machinesUndecidedHere++;
      continue;
    }
    const root = model.get(m.machine.id)!;
    const own = [...m.states.reachable, ...m.states.unreachable].map((s) => model.get(s.id)?.ownerId).filter((x): x is string => typeof x === 'string');
    const owners = new Set<string>([root.id, ...own]);
    const alphabet = alphabetOf(model, model.all().filter((e) => e.eClass === 'TransitionUsage' && e.ownerId !== null && owners.has(e.ownerId)));
    const holder = root.ownerId === null ? undefined : model.get(root.ownerId);
    const onObject = root.eClass !== 'StateDefinition' && holder !== undefined && !holder.eClass.endsWith('Package');
    const begin = onObject ? [`%instantiate ${model.qualifiedName(holder.id)}`, `%state ${qn} ${model.qualifiedName(holder.id)}`] : [`%state ${qn}`];
    // `%advance` runs what is due: the events sent, completion transitions, and (the long one) an `accept after`.
    const orders = ['declared', 'reverse', 'seed:1', 'seed:2', 'seed:3', 'seed:4'].map((o) => `%schedule ${o}`);
    const runs = words([...alphabet.map((a) => `%send ${a}`), '%advance 100000'], alphabet.length === 0 ? 1 : depth)
      .flatMap((w) => [...begin, '%advance 1', ...w.flatMap((step) => [step, '%advance 1']), '%stop']);
    // Where no start is named, the walk says it opens in the first state declared: the other tool is given that start.
    const first = /first state declared \("([^"]+)"\)/.exec(m.startNote ?? '')?.[1];
    let text = first === undefined || root.declaredName === undefined ? saved : withStart(saved, holder?.declaredName, root.declaredName, first) ?? saved;
    for (const [, state, sub] of (m.startNote ?? '').split('first one declared: ')[1]?.matchAll(/(\S+) \("([^"]+)"\)/g) ?? []) {
      text = withStart(text, holder?.declaredName, state!, sub!) ?? text;
    }
    if (text !== saved) count.startsWritten++;
    const copy = join(scratch, 'm.sysml');
    writeFileSync(copy, text);
    if (/"code": "(syntax|reserved-keyword-name)"/.test(spawnSync(bin, ['-validate', '-json', copy], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout ?? '')) {
      count.machinesNotParsedThere++;
      skipped.push(`${file} ${qn}: its saved text does not parse there`);
      continue;
    }
    const said = repl(bin, copy, ['%trace on', ...orders.flatMap((o) => [o, ...runs])]);
    if (!/Current state: /.test(said)) {
      count.machinesNotRunThere++;
      skipped.push(`${file} ${qn}: ${said.split('\n').find((l) => l.startsWith('error')) ?? 'not started'}`);
      continue;
    }
    count.machines++;
    const known = new Set([...m.states.reachable, ...m.states.unreachable].map((s) => s.name));
    // The executor prints the innermost states of a parallel one (`x1 | y1`): being in them is being in what holds them.
    const above = (name: string): string[] => {
      const all: string[] = [];
      for (const s of [...m.states.reachable, ...m.states.unreachable].filter((x) => x.name === name)) {
        for (let o = model.get(s.id)?.ownerId ?? null; o !== null && o !== root.id; o = model.get(o)?.ownerId ?? null) all.push(model.get(o)?.declaredName ?? '');
      }
      return all;
    };
    const entered = [...statesIn(said)].filter((s) => known.has(s));
    const theirs = sorted([...entered, ...entered.flatMap(above).filter((s) => known.has(s))]);
    const ours = sorted(m.states.reachable.map((s) => s.name));
    const never = new Set(m.states.unreachable.map((s) => s.name).filter((s) => !ours.includes(s)));
    const contradiction = theirs.some((s) => never.has(s));
    if (theirs.join() === ours.join()) count.machinesSame++;
    else rows.push({ file, kind: 'states', subject: qn, contradiction, sysprose: ours, openSysml: theirs, ...(m.nondeterminism.length > 0 ? { note: 'the machine has a choice; v0.14.0 takes the first transition declared under every schedule, so swap the two to see the other side' } : {}) });
  }

  for (const o of variabilityReport(model).owners) {
    if (o.status !== 'read' || o.analysis === null || !o.analysis.established || !o.analysis.exact || o.points.some((p) => p.sharedAcrossInstances)) {
      count.familiesUndecidedHere++;
      continue;
    }
    const said = repl(bin, file, [`%configure ${o.name} all 500 -json`]);
    let selections: { name: string; value: string }[][] | undefined;
    try {
      const j = JSON.parse(said.slice(said.search(/^\{/m), said.lastIndexOf('}') + 1)) as { reports: { status: string; selections: { name: string; value: string }[][] | null }[] };
      const r = j.reports[0];
      if (r?.status === 'sat') selections = r.selections ?? [];
      else if (r?.status === 'unsat') selections = [];
    } catch {
      // not an answer: counted below
    }
    if (selections === undefined) {
      count.familiesNotReadThere++;
      skipped.push(`${file} ${o.name}: ${/"(error: [^"]*)"/.exec(said)?.[1] ?? 'no answer'}`);
      continue;
    }
    count.families++;
    const last = (s: string): string => s.replace(/'/g, '').split('::').pop()!;
    const theirs = sorted(selections.map((c) => c.map((x) => `${last(x.name)}=${last(x.value)}`).sort().join(' ')));
    // Judged against v0.14.0 (2026-12-22): it always selects a variant, though a `[0..1]` point may have none (§7.6.3), so
    // only the configurations that select every point are compared where one is optional.
    const optional = o.points.some((p) => p.optional);
    if (optional) count.familiesOptional++;
    const all = (o.analysis.configurations ?? []).filter((c) => !optional || c.length === o.points.length);
    const ours = sorted(all.map((c) => c.map((x) => x.split(' = ').map(last).join('=')).sort().join(' ')));
    if (theirs.join('|') === ours.join('|')) count.familiesSame++;
    else rows.push({ file, kind: 'configurations', subject: o.name, contradiction: true, sysprose: ours, openSysml: theirs });
  }
}

rmSync(scratch, { recursive: true, force: true });
for (const r of rows) {
  console.log(`\n${r.file}\n  ${r.subject}: ${r.contradiction ? 'CONTRADICTION' : 'lead'} — ${r.kind}${r.note ? ` (${r.note})` : ''}`);
  console.log(`      only Sysprose   ${r.sysprose.filter((x) => !r.openSysml.includes(x)).join(' | ') || '—'}\n      only OpenSysML  ${r.openSysml.filter((x) => !r.sysprose.includes(x)).join(' | ') || '—'}`);
}
console.log(`\n${version} · ${count.files} file(s), events up to depth ${depth}`);
console.log(`state machines: ${count.machines} compared, ${count.machinesSame} same states (${count.startsWritten} given the start Sysprose assumes); ${count.machinesNotParsedThere} whose saved text OpenSysML does not parse, ${count.machinesNotRunThere} it does not run, ${count.machinesUndecidedHere} not decided by Sysprose`);
console.log(`families: ${count.families} compared, ${count.familiesSame} same configurations (${count.familiesOptional} with an optional point, compared where every point is selected); ${count.familiesNotReadThere} not answered by OpenSysML (it answers only for a family with constraints), ${count.familiesUndecidedHere} not decided by Sysprose`);
if (outFile) writeFileSync(outFile, JSON.stringify({ version, depth, count, rows, skipped }, null, 1));
process.exit(rows.length > 0 ? 1 : 0);
