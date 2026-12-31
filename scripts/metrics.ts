/**
 * metrics: the figures of docs/METRICS.md, measured.
 *
 *   npm run metrics -- [--seeds 10000:50] [--areas values,walk] [--omg LIST [--part 1/4]] [--edits 5] [--only 1,4] [--json]
 *   npm run metrics -- --add part1.json part2.json      the parts of one measurement, added up
 *
 *   1  answers held to readers written from the standard alone (test/support/independent), over new random models: wrong ones
 *      for each 1,000 definite ones, by area. `--seeds FROM:COUNT` says which models, the same number for each area.
 *   2  the formulas of the OMG example models: answered, or why not. `--omg LIST` names a file that lists the models, one path
 *      a line; they are not kept here (EPL-2.0): git clone --depth 1 https://github.com/Systems-Modeling/SysML-v2-Release
 *   3  of the same files, how many load with no error, and how many of those are saved and read back as the same model
 *   4  wrong answers known and open: the open items of TODO.md the dashboard classes FALSE (scripts/todo-dashboard/severity.py)
 *   5  the drone-swarm fixture: the time to load it, and the longest task an edit's recompute holds the page for
 *   7  the elements of the language the tool is known to read, from the coverage page (scripts/todo-dashboard)
 *
 * What each says, and what it does not, is in docs/METRICS.md. The app sends nothing to anybody, so nothing here counts users: that is metric 6, not measured.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { obligationsReport, verifyModel } from '../src/api/verification';
import { loadModelText } from '../src/text/load';
import { saveRoundTripLosses } from '../src/text/save-roundtrip';
import { compareAskedThings, comparePartsInDoubt, compareSaidFromElsewhere } from '../test/support/compared/asked-thing-answers';
import { compareAsked } from '../test/support/compared/asked-model-answers';
import { compareActions, compareMachines, compareRunValues, compareWalk } from '../test/support/compared/behaviour-answers';
import { AREAS, type Area, type Compared, type Seeds } from '../test/support/compared/compared';
import { compareBounds, compareProofs } from '../test/support/compared/design-answers';
import { compareCoverage } from '../test/support/compared/coverage-answers';
import { compareDeep } from '../test/support/compared/deep-answers';
import { compareFaults } from '../test/support/compared/fault-answers';
import { compareDesigns } from '../test/support/compared/linear-answers';
import { compareFamilies } from '../test/support/compared/family-answers';
import { compareLinks } from '../test/support/compared/link-answers';
import { compareForms } from '../test/support/compared/form-answers';
import { compareEnds } from '../test/support/compared/end-answers';
import { compareNames } from '../test/support/compared/name-answers';
import { comparePorts } from '../test/support/compared/port-answers';
import { compareRefinement } from '../test/support/compared/promise-answers';
import { compareLinkedParts } from '../test/support/compared/linked-answers';
import { compareWired } from '../test/support/compared/wired-answers';
import { compareValues } from '../test/support/compared/requirement-answers';
import { ANSWERABLE } from './lib/omg-answerable';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = 'test/fixtures/drone-swarm-v9.sysml.txt';
const DASHBOARD = join(ROOT, 'scripts', 'todo-dashboard');

const COMPARE: Record<Area, (seeds: Seeds) => Promise<Compared>> = {
  values: compareValues, proofs: compareProofs, bounds: compareBounds, refinement: compareRefinement,
  actions: compareActions, 'values over a run': compareRunValues, 'state machines': compareMachines, walk: compareWalk, links: compareLinks, forms: compareForms,
  'fault trees': compareFaults, 'promises further down': compareDeep, coverage: compareCoverage, 'nested ports': comparePorts, 'ends of a definition': compareEnds, 'open designs': compareDesigns,
  'ends of one thing': compareAskedThings, 'ends said from elsewhere': compareSaidFromElsewhere, 'ends of parts in doubt': comparePartsInDoubt, 'names of one thing': compareNames, families: compareFamilies,
  'requirements asked': compareAsked, 'linked parts': compareLinkedParts, 'said from around': (seeds) => compareWired(seeds),
};

// ── the figures ─────────────────────────────────────────────────────────────
interface AreaFigures { models: number; comparisons: number; definite: number; wrong: number; wrongSeeds: number[]; leftOut: number }
type Counts = Record<string, number>;
interface OmgFigures {
  /** Files, and those with no error of their own; of these, the ones that come back the same from a save. */
  files: number; loaded: number; kept: number; changed: string[];
  /** Rows of `verify`, and those that state no formula at all. */
  rows: number; noFormula: number;
  answered: Counts; undecided: Counts;
  /** Rows of ./lib/omg-answerable seen, and those of them the tool answered. */
  answerable: number; answerableAnswered: number;
}
interface Machine { load1: number; processors: number }
interface Figures {
  commit: string; date: string;
  answers?: { seeds: string[]; areas: Partial<Record<Area, AreaFigures>> };
  omg?: OmgFigures;
  known?: { items: number; titles: string[] };
  coverage?: { measured: string; rows: number; states: Counts };
  speed?: { loads: number; loadMs: number; firstLoadMs: number; edits: number; longestTaskMs: number; editMs: number; before: Machine; after: Machine };
}

async function answers(from: number, count: number, areas: readonly Area[]): Promise<NonNullable<Figures['answers']>> {
  const out: Partial<Record<Area, AreaFigures>> = {};
  for (const area of areas) {
    const c = await COMPARE[area]({ from, count });
    out[area] = { models: c.models, comparisons: c.comparisons, definite: c.definite, wrong: c.wrong.length, wrongSeeds: [...new Set(c.wrong.map((w) => w.seed))], leftOut: c.leftOut.length };
  }
  return { seeds: [`${from} to ${from + count - 1}`], areas: out };
}

/** The text of a file with the files of the collection it imports before it, and the line its own text starts after. */
function withImports(files: readonly string[]): (file: string) => { text: string; after: number } {
  const source = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
  const name = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`;
  const bare = (s: string): string => s.replace(/^'|'$/g, '');
  const packages = new Map<string, string[]>();
  for (const [f, text] of source) {
    const m = new RegExp(String.raw`^\s*(?:standard\s+)?(?:library\s+)?package\s+(?:<[^>]*>\s*)?(${name})`, 'm').exec(text);
    if (m) packages.set(bare(m[1]!), [...(packages.get(bare(m[1]!)) ?? []), f]);
  }
  const reach = (file: string, seen: Set<string>): Set<string> => {
    for (const m of source.get(file)!.matchAll(new RegExp(String.raw`\bimport\s+(?:all\s+)?(${name})::`, 'g'))) {
      const named = packages.get(bare(m[1]!)) ?? [];
      const one = named.find((x) => dirname(x) === dirname(file)) ?? named[0];
      if (one !== undefined && !seen.has(one)) { seen.add(one); reach(one, seen); }
    }
    return seen;
  };
  return (file) => {
    const before = [...reach(file, new Set([file]))].filter((x) => x !== file).map((x) => source.get(x)!).join('\n');
    return before === '' ? { text: source.get(file)!, after: 0 } : { text: `${before}\n${source.get(file)!}`, after: before.split('\n').length };
  };
}

const NO_VALUE = 'no value given in the model';
const NOT_READ = 'not a relation the tool reads';
const UNIT_OR_TYPE = 'unit or type';
const OTHER = 'other';
/** Which of a few classes the reason of an undecided formula falls in: the first obstacle the tool met, not every one. */
function whyUndecided(reason: string | undefined, detail: string): string {
  if (/^(unit-unresolved|dimension-clash|offset-arithmetic|derived-bare-literal|unscalable|non-numeric-operand)$/.test(reason ?? '') || /the type of `[^`]*` cannot be told/.test(detail)) return UNIT_OR_TYPE;
  if (reason !== undefined || /^the relation itself cannot be read/.test(detail)) return NOT_READ;
  if (/^witness not confirmed/.test(detail)) return NO_VALUE;
  return OTHER;
}

async function omg(files: readonly string[], all: readonly string[]): Promise<OmgFigures> {
  const out: OmgFigures = { files: 0, loaded: 0, kept: 0, changed: [], rows: 0, noFormula: 0, answered: {}, undecided: { [NO_VALUE]: 0, [NOT_READ]: 0, [UNIT_OR_TYPE]: 0, [OTHER]: 0 }, answerable: 0, answerableAnswered: 0 };
  const read = withImports(all);
  const count = (where: Counts, key: string): void => { where[key] = (where[key] ?? 0) + 1; };
  for (const file of files) {
    const { text, after } = read(file);
    const { model, report, ranges } = await loadModelText(text);
    out.files++;
    const own = (line: number | undefined): boolean => (line ?? Infinity) > after;
    if (model === undefined || report.diagnostics.some((d) => d.severity === 'error' && own(d.range?.start.line))) continue;
    out.loaded++;
    if ((await saveRoundTripLosses(model)).length === 0) out.kept++; else out.changed.push(basename(file));
    const reasons = new Map(obligationsReport(model).obligations.map((o) => [`${o.element.id}|${o.requirement?.qualifiedName}`, o.encodable === true ? undefined : o.encodable.reason]));
    for (const r of (await verifyModel(model, { engine: 'smt' })).results) {
      if (!own(ranges.get(r.clause.id.split('@')[0]!)?.start.line ?? 0)) continue;
      out.rows++;
      const reason = reasons.get(`${r.clause.id}|${r.requirement?.qualifiedName}`);
      if (reason === 'no-formal-clause') { out.noFormula++; continue; }
      const decided = r.claim !== 'inconclusive';
      if (decided) count(out.answered, r.claim); else count(out.undecided, whyUndecided(reason, r.detail));
      if (ANSWERABLE.some((a) => a.file === basename(file) && a.clause === r.clause.qualifiedName)) { out.answerable++; if (decided) out.answerableAnswered++; }
    }
  }
  return out;
}

/** The open items of TODO.md the dashboard classes FALSE, by the function the dashboard classes them with. */
function known(): NonNullable<Figures['known']> {
  const out = execFileSync('python3', [join(DASHBOARD, 'severity.py'), join(ROOT, 'TODO.md')], { encoding: 'utf8' });
  const read = JSON.parse(out) as { FALSE: number; items: { FALSE: string[] } };
  return { items: read.FALSE, titles: read.items.FALSE };
}

/** The rows of the coverage page by state, as `coverage.py` last measured them; nothing is counted here but its rows. */
function coverage(): NonNullable<Figures['coverage']> {
  const read = JSON.parse(readFileSync(join(DASHBOARD, 'coverage-universe.json'), 'utf8')) as { meta: { generated: string }; rows: { state: string }[] };
  const states: Counts = {};
  for (const r of read.rows) states[r.state] = (states[r.state] ?? 0) + 1;
  return { measured: read.meta.generated.slice(0, 10), rows: read.rows.length, states };
}

const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
const machine = (): Machine => ({ load1: loadavg()[0]!, processors: cpus().length });

async function speed(times: number): Promise<NonNullable<Figures['speed']>> {
  const text = readFileSync(join(ROOT, FIXTURE), 'utf8');
  const before = machine();
  const timed = async (run: () => unknown): Promise<number> => { const t = performance.now(); await run(); return performance.now() - t; };
  const firstLoadMs = await timed(() => loadModelText(text));
  const loads: number[] = [];
  for (let i = 0; i < times; i++) loads.push(await timed(() => loadModelText(text)));

  // The tasks of a recompute are the timers the store sets. The layout sets timers of its own, and runs them in a worker in a
  // browser; here they run on the one thread there is, and are not counted.
  const realTimeout = globalThis.setTimeout;
  let tasks: number[] = [];
  const watched = (run: (...a: unknown[]) => void, ms?: number, ...args: unknown[]): unknown => {
    if (!/[\\/]ui[\\/]store\.ts/.test(new Error().stack?.split('\n')[2] ?? '')) return realTimeout(run, ms, ...args);
    return realTimeout(() => { const t = performance.now(); try { run(...args); } finally { tasks.push(performance.now() - t); } }, ms);
  };
  globalThis.setTimeout = Object.assign(watched, realTimeout) as unknown as typeof setTimeout;
  const longest: number[] = [];
  const edits: number[] = [];
  try {
    const { openText, recomputePending, useAppStore } = await import('../src/ui/store');
    const settled = async (): Promise<void> => { while (recomputePending()) await new Promise((r) => realTimeout(r, 20)); };
    // The layout of the edit before holds this one thread for a second or more. An edit made meanwhile has its timer late, past
    // the deadline at which the store runs the whole recompute in one task: something a page, with its worker, does not see.
    const quiet = async (): Promise<void> => {
      for (let calm = 0; calm < 6;) {
        const t = performance.now();
        await new Promise((r) => realTimeout(r, 50));
        calm = performance.now() - t < 75 ? calm + 1 : 0;
      }
    };
    await openText(text, 'sysml');
    await settled();
    const state = useAppStore.getState();
    const part = state.model.all().find((e) => e.eClass === 'PartDefinition' && e.attrs.isLibrary !== true);
    if (part === undefined) throw new Error(`${FIXTURE} has no part definition to edit`);
    for (let i = -1; i < times; i++) {
      await quiet();
      tasks = [];
      const own = await timed(() => state.updateElement(part.id, { declaredName: `Edited${i + 1}` }));
      await settled();
      if (i < 0) continue; // the first edit of a page is slower, and is not the usual one
      if (tasks.length === 0) throw new Error('no task of the recompute was seen');
      edits.push(own);
      longest.push(Math.max(...tasks));
    }
  } finally { globalThis.setTimeout = realTimeout; }
  return { loads: times, loadMs: median(loads), firstLoadMs, edits: times, longestTaskMs: median(longest), editMs: median(edits), before, after: machine() };
}

// ── adding parts up, and printing ───────────────────────────────────────────
const plus = (a: Counts, b: Counts): Counts => { const out = { ...a }; for (const [k, n] of Object.entries(b)) out[k] = (out[k] ?? 0) + n; return out; };

function add(parts: readonly Figures[]): Figures {
  if (new Set(parts.map((p) => p.commit)).size > 1) throw new Error(`the parts are of several commits: ${[...new Set(parts.map((p) => p.commit))].join(', ')}`);
  const out: Figures = { commit: parts[0]!.commit, date: parts[0]!.date };
  for (const p of parts) {
    if (p.answers) {
      const areas = { ...out.answers?.areas };
      for (const [area, b] of Object.entries(p.answers.areas) as [Area, AreaFigures][]) {
        const a = areas[area];
        areas[area] = a === undefined ? b : { models: a.models + b.models, comparisons: a.comparisons + b.comparisons, definite: a.definite + b.definite, wrong: a.wrong + b.wrong, wrongSeeds: [...a.wrongSeeds, ...b.wrongSeeds], leftOut: a.leftOut + b.leftOut };
      }
      out.answers = { seeds: [...new Set([...(out.answers?.seeds ?? []), ...p.answers.seeds])], areas };
    }
    if (p.omg) {
      const [a, b] = [out.omg, p.omg];
      out.omg = a === undefined ? b : {
        files: a.files + b.files, loaded: a.loaded + b.loaded, kept: a.kept + b.kept, changed: [...a.changed, ...b.changed], rows: a.rows + b.rows, noFormula: a.noFormula + b.noFormula,
        answered: plus(a.answered, b.answered), undecided: plus(a.undecided, b.undecided), answerable: a.answerable + b.answerable, answerableAnswered: a.answerableAnswered + b.answerableAnswered,
      };
    }
    out.known ??= p.known;
    out.speed ??= p.speed;
    out.coverage ??= p.coverage;
  }
  return out;
}

const total = (c: Counts): number => Object.values(c).reduce((a, b) => a + b, 0);
const listed = (c: Counts): string => Object.entries(c).map(([k, n]) => `${n} ${k}`).join(', ') || 'none';
const per1000 = (wrong: number, definite: number): string => (definite === 0 ? 'nothing definite' : ((1000 * wrong) / definite).toFixed(2));

function print(f: Figures): string {
  const out = [`Metrics of ${f.commit}, measured ${f.date}`];
  if (f.answers) {
    const rows = Object.entries(f.answers.areas) as [Area, AreaFigures][];
    out.push('', `1. Wrong answers for each 1,000 definite ones, over random models of the seeds ${f.answers.seeds.join('; ')}`);
    const line = (name: string, r: Omit<AreaFigures, 'wrongSeeds'>): string => `   ${name.padEnd(18)} ${String(r.models).padStart(6)} models ${String(r.comparisons).padStart(7)} compared ${String(r.definite).padStart(7)} definite ${String(r.wrong).padStart(4)} wrong   ${per1000(r.wrong, r.definite)}`;
    for (const [area, r] of rows) out.push(line(area, r) + (r.wrongSeeds.length > 0 ? `   seeds ${r.wrongSeeds.join(', ')}` : '') + (r.leftOut > 0 ? `   ${r.leftOut} left out` : ''));
    const sum = (key: 'models' | 'comparisons' | 'definite' | 'wrong' | 'leftOut'): number => rows.reduce((n, [, r]) => n + r[key], 0);
    out.push(line('all', { models: sum('models'), comparisons: sum('comparisons'), definite: sum('definite'), wrong: sum('wrong'), leftOut: sum('leftOut') }));
  }
  if (f.omg) {
    const o = f.omg;
    const formulas = o.rows - o.noFormula;
    out.push('', '2. Formulas of the OMG example models answered', `   ${total(o.answered)} of ${formulas} (${listed(o.answered)}); ${o.noFormula} more rows state no formula`,
      `   undecided, by the first obstacle: ${listed(o.undecided)}`, `   answerable from what the text says, judged by hand: ${o.answerable} of ${formulas}; the tool answers ${o.answerableAnswered} of them`);
    if (o.answerable !== ANSWERABLE.length) out.push(`   (${ANSWERABLE.length} are listed as answerable: these files, or their names, are not all of those the list was made from)`);
    out.push('', '3. OMG example models loaded and saved without loss', `   ${o.kept} of ${o.files}: ${o.loaded} load with no error of their own, ${o.loaded - o.kept} of them change through a save${o.changed.length > 0 ? ` (${o.changed.join(', ')})` : ''}`);
  }
  if (f.known) {
    out.push('', '4. Wrong answers known and open', `   ${f.known.items} open item(s) of TODO.md; one item may name several faults`, ...f.known.titles.map((t) => `   - ${t}`));
  }
  if (f.speed) {
    const s = f.speed;
    const at = (m: Machine): string => `${m.load1.toFixed(1)} on ${m.processors} processors`;
    out.push('', `5. Speed on ${FIXTURE}, medians`, `   load ${s.loadMs.toFixed(0)} ms (${s.loads} loads; the first, with the standard library, ${s.firstLoadMs.toFixed(0)} ms)`,
      `   longest task of the recompute after an edit ${s.longestTaskMs.toFixed(0)} ms (${s.edits} edits; the edit itself ${s.editMs.toFixed(0)} ms)`, `   load average of the machine ${at(s.before)} before, ${at(s.after)} after`);
  }
  if (f.coverage) {
    const { decided = 0, partial = 0, refused = 0, unmeasured = 0, ...rest } = f.coverage.states;
    out.push('', '7. Coverage of the language, by element', `   ${listed({ decided, partial, refused, unmeasured, ...rest })}; ${f.coverage.rows} in all, measured ${f.coverage.measured}`);
  }
  return out.join('\n');
}

// ── the command ─────────────────────────────────────────────────────────────
function commit(): string {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try { return git('rev-parse', '--short=8', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no', '--', 'src') === '' ? '' : ' with changes'); } catch { return 'no commit'; }
}

const fail = (why: string): never => { console.error(`metrics: ${why}`); process.exit(2); };
const args = process.argv.slice(2);
const given = new Map<string, string>();
const addends: string[] = [];
let json = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === '--json') json = true;
  else if (a === '--add') { while (args[i + 1] !== undefined && !args[i + 1]!.startsWith('--')) addends.push(args[++i]!); if (addends.length === 0) fail('--add takes the files to add up'); }
  else if (/^--(seeds|areas|omg|part|edits|only|commit)$/.test(a)) given.set(a.slice(2), args[++i] ?? fail(`${a} takes a value`));
  else fail(`unknown argument ${a}`);
}
const pair = (name: string, by: string, fallback: string): [number, number] => {
  const m = new RegExp(`^(\\d+)${by}([1-9]\\d*)$`).exec(given.get(name) ?? fallback);
  return m ? [Number(m[1]), Number(m[2])] : fail(`--${name} is two numbers with "${by}" between them, as ${fallback}`);
};

let figures: Figures;
if (addends.length > 0) figures = add(addends.map((f) => JSON.parse(readFileSync(f, 'utf8')) as Figures));
else {
  const only = (given.get('only') ?? '1,2,3,4,5,7').split(',');
  if (only.some((n) => !/^[1-57]$/.test(n))) fail('--only takes numbers of 1 to 5 and 7, as 1,4');
  const areas = given.has('areas') ? given.get('areas')!.split(',') : [...AREAS];
  for (const a of areas) if (!(AREAS as readonly string[]).includes(a)) fail(`no area "${a}": ${AREAS.join(', ')}`);
  const edits = Number(given.get('edits') ?? 5);
  if (!Number.isInteger(edits) || edits < 1) fail('--edits is a number from 1 up');
  figures = { commit: given.get('commit') ?? commit(), date: new Date().toISOString().slice(0, 10) };
  // the speed first, before the others fill the memory
  if (only.includes('5')) figures.speed = await speed(edits);
  if (only.includes('1')) { const [from, count] = pair('seeds', ':', '10000:50'); figures.answers = await answers(from, count, areas as Area[]); }
  if (only.includes('2') || only.includes('3')) {
    if (given.has('omg')) {
      const files = readFileSync(given.get('omg')!, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '');
      const [part, parts] = pair('part', '/', '1/1');
      if (part < 1 || part > parts) fail('--part is one of the parts, as 2/4');
      figures.omg = await omg(files.filter((_, i) => i % parts === part - 1), files);
    } else if (given.has('only')) fail('metrics 2 and 3 need --omg, a file that lists the models');
    else console.error('metrics: 2 and 3 are left out: they need --omg, a file that lists the models');
  }
  if (only.includes('4')) figures.known = known();
  if (only.includes('7')) figures.coverage = coverage();
}
console.log(json ? JSON.stringify(figures, null, 2) : print(figures));
process.exit(0);
