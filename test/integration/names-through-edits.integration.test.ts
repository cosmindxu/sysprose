/**
 * What every name means, before an edit and in the text that is saved after it: a rename changes the meaning of none, and of each
 * that a rename, a move or a deletion does change the edit tells.
 *
 * The models are drawn (`independent/named-models.ts`), and both texts are read there, by a reader that shares nothing with the tool.
 */
import { describe, expect, it, vi } from 'vitest';
import type { NameReadOtherwise } from '../../src/text/follow-names';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';
import { Draw } from '../support/independent/draw';
import { all, drawNamed, Meanings, read, writeAll, type Node } from '../support/independent/named-models';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));
const told: NameReadOtherwise[] = [];
vi.mock('../../src/text/follow-names', async (load) => {
  const real = await load<typeof import('../../src/text/follow-names')>();
  return { ...real, followNames: (...a: Parameters<typeof real.followNames>) => { const all = real.followNames(...a); told.push(...all); return all; } };
});
import { useAppStore } from '../../src/ui/store';

const st = () => useAppStore.getState();
const load = (text: string): void => { told.length = 0; useAppStore.setState({ model: parseModel(text).model!, undoStack: [], redoStack: [], diagnostics: [], drive: { ...st().drive, notice: null } }); };
const written = (): string => serializeUserModelSignals(st().model).text;
type Said = { slot: string; name: string; means: string; plain: string; line?: string };
/** Is it the same thing, by the same way? In a head a feature found around it is the one that is named by its own path. */
const isSame = (a: Said, b: Said): boolean => a.means === b.means || (/^:/.test(a.slot) && a.plain === b.plain);
const meanings = (text: string): Map<string, Said[]> => { const root = read(text); const m = new Meanings(root); return new Map(all(root).slice(1).map((n) => [n.tag, m.of(n)])); };
const markOf = (e: { attrs: Record<string, unknown> }): string | undefined => (e.attrs.lineComments as { after?: string } | undefined)?.after?.replace('//', '').trim();
const elementAt = (tag: string) => st().model.all().find((e) => markOf(e) === tag)!;
/** The marks of the statements the edit told of. */
const toldAt = (): Set<string> => new Set(told.map(({ id }) => { const { model } = st(); return (model.has(id) ? [model.require(id), ...model.ancestors(id)] : []).map(markOf).find((m) => m !== undefined) ?? 'gone'; }));

type Edit = { what: 'rename'; tag: string; to: string } | { what: 'delete'; tag: string } | { what: 'move'; tag: string; into: string };
function apply(edit: Edit): void {
  const { id } = elementAt(edit.tag);
  if (edit.what === 'rename') st().updateElement(id, { declaredName: edit.to });
  else if (edit.what === 'delete') st().deleteElement(id);
  else st().reparent(id, elementAt(edit.into).id);
}
/** The seeds are taken from here on: another start draws other models. */
const FROM = 1;
interface Outcome { edits: number; apart: number; sameLine: number; changed: number; untold: string[]; following: number; falsely: string[] }
/** Make each of the edits `editsOf` draws for the models of `seeds`, each on the model as it was drawn. */
function outcome(seeds: number, editsOf: (d: Draw, nodes: Node[]) => Edit[]): Outcome {
  const out: Outcome = { edits: 0, apart: 0, sameLine: 0, changed: 0, untold: [], following: 0, falsely: [] };
  for (let seed = FROM; seed < FROM + seeds; seed++) {
    const text = writeAll(drawNamed(seed));
    if (parseModel(text).diagnostics.some((d) => d.severity === 'error' || d.severity === 'warning')) continue;
    if (new Meanings(read(text)).isCyclic()) continue;
    load(text);
    const before = meanings(text);
    // Where the two readings of the text itself differ there is nothing to hold an edit to.
    if (JSON.stringify([...meanings(written())].map(([, v]) => v.map((s) => s.means))) !== JSON.stringify([...before].map(([, v]) => v.map((s) => s.means)))) continue;
    // As where the tool takes `:>> n` beside another n for the one further up.
    const isOther = st().model.all().some((r) => r.eClass === 'Redefinition' && r.attrs.implicit !== true && markOf(st().model.require(r.source![0]!)) !== undefined && !before.get(markOf(st().model.require(r.source![0]!))!)!.some((s) => s.means.split('.').at(-1) === markOf(st().model.require(r.target![0]!))));
    if (isOther) { out.apart++; continue; }
    for (const edit of editsOf(new Draw(seed * 7919), all(read(text)).slice(1))) {
      load(text);
      apply(edit);
      out.edits++;
      const at = toldAt();
      const saved = written();
      const after = meanings(saved);
      const line = (t: string, tag: string): string => t.split('\n').find((l) => l.endsWith(`// ${tag}`))?.trim() ?? '';
      const differ = new Set<string>();
      /** With those a move or a deletion leaves with the same thing, by another way. */
      const other = new Set<string>();
      const untold: string[] = [];
      for (const [tag, said] of before) {
        for (const s of said) {
          // `in x = 3` where there is no parameter x any more: the name means none.
          const now = after.get(tag)?.find((x) => x.slot === s.slot) ?? (s.slot === 'in' && after.has(tag) ? { slot: s.slot, name: s.name, means: '–', plain: '–' } : undefined);
          // A head that is left out with what it named is gone as asked; one that no name reaches any more is not.
          if (now === undefined && edit.what !== 'delete' && after.has(tag)) differ.add(tag);
          if (now !== undefined && !isSame(now, s)) other.add(tag);
          if (now === undefined || isSame(now, s) || (edit.what !== 'rename' && now.means.split('.').at(-1) === s.means.split('.').at(-1))) continue;
          differ.add(tag);
          // `:>> p` where p has more than one that redefine one another, or two of the name: which of them is a matter of rules, not of the edit.
          if (!at.has(tag) && s.line !== undefined && s.line === now.line) out.sameLine++;
          else if (!at.has(tag)) untold.push(`seed ${seed} ${JSON.stringify(edit)}: ${s.slot} \`${s.name}\` was ${s.means}, \`${now.name}\` is ${now.means}: ${line(saved, tag)}`);
        }
      }
      // A head that names another thing, or none, is told; what was found through it, and is not any more, follows from that.
      const isHead = [...before].some(([tag, said]) => at.has(tag) && after.has(tag) && said.some((s) => /^(?::|by)/.test(s.slot) && after.get(tag)!.find((x) => x.slot === s.slot)?.means !== s.means));
      if (isHead) out.following += untold.length;
      else out.untold.push(...untold);
      out.changed += differ.size;
      for (const tag of at) if (!differ.has(tag) && !other.has(tag) && after.has(tag)) out.falsely.push(`seed ${seed} ${JSON.stringify(edit)}: ${line(saved, tag)} [${told.map((t) => `${t.name} ${t.was}→${t.now}`).join('; ')}]`);
    }
  }
  return out;
}
/** None untold. A few may be told where the two readers differ on two things of one name in one place, which the standard forbids. */
function expectTold(o: Outcome, edits: number): void {
  console.log(`${o.edits} edits, ${o.changed} names changed, ${o.untold.length} untold (${o.following} by what follows from a head that is told, ${o.sameLine} on one line of redefinitions), ${o.falsely.length} told for nothing, ${o.apart} models apart`);
  expect(o.untold.slice(0, 12)).toEqual([]);
  expect(o.falsely.length > o.edits / 400 ? o.falsely.slice(0, 12) : []).toEqual([]);
  expect(o.sameLine).toBeLessThan(o.edits / 400);
  expect(o.apart).toBeLessThan(20);
  expect(o.edits).toBeGreaterThan(edits);
}

describe('what a name means is the same after an edit, or it is told', () => {
  it('of any one thing renamed, to a new name and to one that is there', () => {
    const o = outcome(420, (d, nodes) => nodes.filter((n) => n.name !== undefined).map((n) => ({ what: 'rename', tag: n.tag, to: d.chance(0.6) ? 'anew' : d.of(/^[A-Z]/.test(n.name!) ? ['A', 'B', 'P', 'Q'] : ['a', 'b', 'm', 'n', 'x']) })));
    expectTold(o, 5000);
  }, 300_000);
  it('of any one thing deleted', () => {
    const o = outcome(200, (_, nodes) => nodes.filter((n) => n.owner?.kind !== '').map((n) => ({ what: 'delete', tag: n.tag })));
    expectTold(o, 2000);
  }, 300_000);
  it('of any one thing moved', () => {
    const o = outcome(250, (d, nodes) => nodes.filter((n) => n.name !== undefined && n.owner?.kind !== '').flatMap((n) => {
      const into = nodes.filter((x) => /^(?:package|part|part def)$/.test(x.kind) && x !== n.owner && !all(n).includes(x));
      return into.length === 0 ? [] : [{ what: 'move', tag: n.tag, into: d.of(into).tag }];
    }));
    expectTold(o, 2000);
  }, 300_000);
});
