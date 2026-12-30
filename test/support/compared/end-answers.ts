/**
 * What every reader of a value gives through an end of a connection that a definition holds, against ../independent/end-models.
 *
 * The end is read where it is written, with the values of the definition. Where a usage or a special gives what it joins another value,
 * `check` says that it does not read it: a reader of values must then give no number, and never the one of the definition. Where `check`
 * decides, and at every end that nothing changes, each gives through the end what it gives at the port itself: a wider refusal has lost an
 * answer. (`check` is undecided at an unchanged end too, where a relation ties it to a changed one. Its value is what it is.)
 */
import { ModelApi } from '../../../src/api/sdk';
import type { ElementId } from '../../../src/core';
import { fmiVariablesOf } from '../../../src/interop/fmi/model-description';
import { propagateValues } from '../../../src/semantics/connectors';
import { evaluateFeatureValue } from '../../../src/semantics/evaluate-model';
import { evaluateModel, runActionFlow, runStateMachine } from '../../../src/semantics/execute';
import { checkConstraintsNumeric, evaluateMoEs, solve } from '../../../src/semantics/solver';
import { drawEnds, type EndAsk } from '../independent/end-models';
import { Tally, loaded, packageOf, type Area, type Compared, type Loaded, type Seeds } from './compared';

/** The questions in the text: each number as a value and as a relation (one that is met by no solving for it where there is none), and one of them as the guard of a machine and the `if` of an action. */
function asking({ asks }: { asks: readonly { path: string; is?: number }[] }, seed: number): string {
  const { path, is = 0 } = asks[seed % asks.length]!;
  return `part asks { ${asks.map((a, i) => `attribute a${i} : Real = ${a.path}; constraint k${i} { ${a.path} ${a.is === undefined ? '>= 0' : `== ${a.is}`} }`).join(' ')}
    action ac { attribute got : Integer := 0; first start; then if ${path} == ${is} { assign got := 1; } else { assign got := 2; } then done; }
    exhibit state st { entry; then off; state off; state yes; state no; transition first off accept go if ${path} == ${is} then yes; transition first off accept go if ${path} != ${is} then no; } }`;
}

export const compareEnds = (seeds: Seeds): Promise<Compared> => compareNumbers('ends of a definition', seeds, drawEnds);

/** A question of {@link compareNumbers}: only an end is held to the value at its port. */
type Ask = Omit<EndAsk, 'through'> & { through: string };

export async function compareNumbers<T extends { text: string; asks: Ask[] }>(area: Area, seeds: Seeds, drawn: (seed: number) => T | undefined, more?: (group: Loaded<T>, tally: Tally) => Promise<void>): Promise<Compared> {
  const tally = new Tally(area);
  const draw = (seed: number): T | undefined => { const m = drawn(seed); return m && { ...m, text: `${m.text}\n${asking(m, seed)}` }; };
  for await (const group of loaded(seeds, 12, draw, tally)) {
    const { model, drawn, idOf } = group;
    const api = new ModelApi(model);
    const measured = model.clone();
    for (const [seed, { asks }] of drawn) for (const i of asks.keys()) measured.setAttrs(idOf(`${packageOf(seed)}::asks::a${i}`), { isMoe: true });
    const moes = new Map(evaluateMoEs(measured).map((r) => [r.id, r.value ?? undefined]));
    const [table, values, solved] = [propagateValues(model), evaluateModel(model).values, solve(model).values];
    const checks = new Map(api.checkConstraints().map((c) => [c.id, c]));
    const numeric = new Map(checkConstraintsNumeric(model).map((c) => [c.id, c]));
    for (const [seed, m] of drawn) {
      const p = `${packageOf(seed)}::asks`;
      const start = new Map(fmiVariablesOf(model, idOf(p)).filter((v) => !v.startDefaulted && !v.startWithheld && v.start !== undefined).map((v) => [v.featureId, Number(v.start)]));
      const own = (id: ElementId): unknown => { const v = evaluateFeatureValue(model, id); return 'value' in v ? v.value : undefined; };
      const wrong = (kind: string, ask: Ask, detail: string): void => tally.wrong(seed, kind, `${ask.path}: ${detail}; the text has ${ask.is ?? 'no one number'} there`, m.text);
      const numbersOf = (i: number): Record<string, unknown> => {
        const a = idOf(`${p}::a${i}`);
        return { value: own(a), table: table.get(a), 'evaluated model': values.get(a), solver: solved.get(a), measure: moes.get(a), panel: api.evaluateQuantity(a)?.magnitude, fmi: start.get(a) };
      };
      for (const [i, ask] of m.asks.entries()) {
        const k = idOf(`${p}::k${i}`);
        const given = numbersOf(i);
        const numbers = Object.entries(given).filter(([, n]) => n !== undefined);
        const off = numbers.filter(([, n]) => ask.is === undefined || Math.abs(Number(n) - ask.is) > 1e-9);
        for (const [, n] of Object.entries(given)) if (n === undefined) tally.open(`${ask.through}: no number`); else tally.definite(`${ask.through}: a number`);
        if (off.length > 0) wrong('A NUMBER THE THING DOES NOT HAVE', ask, off.map(([where, n]) => `${where} says ${n}`).join(', '));
        const [said, engine] = [checks.get(k)!, numeric.get(k)!];
        for (const [where, r] of [['check', said], ['engine', engine]] as const) {
          if (r.result === 'unknown') { tally.open(`${where}, ${ask.through}: open`); continue; }
          tally.definite(`${where}, ${ask.through}: decided`);
          if (ask.is === undefined || r.result !== 'satisfied') wrong('A VERDICT THE TEXT DOES NOT GIVE', ask, `${where} says ${r.result}`);
        }
        if (ask.port === undefined) continue;
        // One question for all of them: what `check` does not read through an end, no reader of values gives, and what it decides, each gives.
        if (said.result === 'unknown' && ask.untouched !== true && numbers.length > 0) wrong('A NUMBER WHERE CHECK READS NONE', ask, `${numbers.map(([where, n]) => `${where} says ${n}`).join(', ')}; check: ${said.message}`);
        const there = m.asks.findIndex((x) => x.path === ask.port);
        // (Whether every reader follows a binding, or finds a feature by the name it had, is a question of those.)
        if ((said.result !== 'satisfied' && (ask.untouched !== true || ask.byAnother === true)) || there < 0) continue;
        const less = Object.entries(numbersOf(there)).filter(([where, n]) => n !== undefined && given[where] === undefined).map(([where]) => where);
        if (less.length > 0) wrong(ask.untouched === true ? 'NO NUMBER WHERE NOTHING CHANGES THE END' : 'NO NUMBER WHERE CHECK DECIDES', ask, `none in ${less.join(', ')}`);
      }
      const ask = m.asks[seed % m.asks.length]!;
      const got = runActionFlow(model, idOf(`${p}::ac`)).valueStore.get('got');
      const after = runStateMachine(model, idOf(`${p}::st`), ['go']).visited.map((id) => model.get(id)?.declaredName);
      for (const [where, yes, no] of [['action', got === 1, got === 2], ['run', after.includes('yes'), after.includes('no')]] as const) {
        if (yes || no) tally.definite(`${where}: a way taken`); else tally.open(`${where}: none taken`);
        if (no || (yes && ask.is === undefined)) wrong('A WAY THE THING DOES NOT TAKE', ask, `the ${where} takes the one of ${yes ? 'equal' : 'not equal'}`);
      }
    }
    await more?.(group, tally);
  }
  return tally.result;
}
