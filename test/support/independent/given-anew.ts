/**
 * Machines drawn from a seed that several parts have, of which some give a value the machine reads anew: a part of the definition that
 * holds the machine, a kind of that definition, a part that is another one with a difference, a part inside, or the use of a state
 * definition. Each is given with the values it starts from.
 *
 * Written from SysML 7.6.3 and 7.13.4 (KerML 7.3.4.5 and 7.4.11): what redefines a feature stands in its place in all that has it by
 * inheritance, and a value given as a default is the one of what gives no other.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { BESIDE_EVENTS } from './beside-models';
import { machineText, type BAct, type BGuard, type BMachine, type BState, type BTransition, type BVar } from './beside-runs';
import { Draw } from './draw';

type Values = Record<BVar, number>;
export interface GivenAnew {
  text: string;
  m: BMachine;
  /** The values where the machine is written. */
  own: Values;
  /** Those of each thing that has it, by its qualified name in the package. */
  at: Record<string, Values>;
}

export function drawGivenAnew(seed: number): GivenAnew {
  const d = new Draw(seed * 5003 + 11);
  const vars: BVar[] = ['g', 'y'];
  const act = (): BAct => { const v = d.of(vars); return d.chance(0.6) ? { v, k: 'set', d: d.upTo(4) } : d.chance(0.5) ? { v, k: 'add', d: 1 + d.upTo(3) } : { v, k: 'copy', w: v === 'g' ? 'y' : 'g' }; };
  const states: BState[] = Array.from({ length: 2 + d.upTo(3) }, (_, i) => ({ name: `s${i}`, ...(d.chance(0.15) ? { entry: act() } : {}), ...(d.chance(0.1) ? { exit: act() } : {}) }));
  const trs: BTransition[] = Array.from({ length: states.length + d.upTo(3) }, (_, i) => {
    const t: BTransition = { name: `st${i}`, src: d.upTo(states.length), tgt: d.upTo(states.length), trig: d.of(BESIDE_EVENTS) };
    if (d.chance(0.6)) t.guard = { v: d.of(vars), op: d.of(['==', '!=', '<'] as BGuard['op'][]), k: d.upTo(4) };
    if (d.chance(0.2)) t.effect = act();
    return t;
  });
  const m: BMachine = { name: 'st', states, start: 0, trs };
  const own: Values = { g: d.upTo(2), y: d.upTo(2) };
  const other = (): Partial<Values> => (d.chance(0.25) ? {} : d.chance(0.7) ? { [d.of(vars)]: d.upTo(4) } : { g: d.upTo(4), y: d.upTo(4) });
  // `m` is what g starts from in some: the value is then given anew through it.
  const through = d.chance(0.2);
  const feature = (v: BVar): string => (through && v === 'g' ? `attribute m : Integer default = ${own.g}; attribute g : Integer := m;` : `attribute ${v} : Integer default := ${own[v]};`);
  const FEATURES = vars.map(feature).join(' ');
  /** A kind that is itself given other values below states its own as defaults: any other stands. */
  const anew = (o: Partial<Values>, def = ''): string => vars.flatMap((v) => (o[v] === undefined ? [] : [through && v === 'g' ? `attribute :>> m ${def}= ${o.g};` : `attribute :>> ${v} ${def}:= ${o[v]};`])).join(' ');
  const [a, b, c] = [other(), other(), other()];
  const kind = d.of(['definition', 'definition', 'kind', 'part', 'inside', 'inside deep', 'state definition', 'use'] as const);
  const at: Record<string, Values> = {};
  let text: string;
  switch (kind) {
    case 'definition':
      text = `part def H { ${FEATURES} ${machineText(m)} } part h1 : H { ${anew(a)} } part h2 : H { ${anew(b)} }`;
      at['h1'] = { ...own, ...a }; at['h2'] = { ...own, ...b };
      break;
    case 'kind':
      text = `part def H { ${FEATURES} ${machineText(m)} } part def K :> H { ${anew(a, 'default ')} } part h1 : K; part h2 : K { ${anew(b)} }`;
      at['K'] = { ...own, ...a }; at['h1'] = at['K']!; at['h2'] = { ...own, ...a, ...b };
      break;
    case 'part':
      text = `part h { ${FEATURES} ${machineText(m)} } part h1 :> h { ${anew(a)} }`;
      at['h1'] = { ...own, ...a };
      break;
    case 'inside': // the value is of what is around the part with the machine
      text = `part def H { ${FEATURES} part p { ${machineText(m)} } } part h1 : H { ${anew(a)} } part h2 : H { ${anew(b)} }`;
      at['h1'] = { ...own, ...a }; at['h2'] = { ...own, ...b };
      break;
    case 'inside deep': // the part with the machine is stated anew itself
      text = `part def H { part p { ${FEATURES} ${machineText(m)} } } part h1 : H { part :>> p { ${anew(a)} } } part h2 : H;`;
      at['h1'] = { ...own, ...a }; at['h2'] = own;
      break;
    case 'state definition': // written in the definition of the part, and used by the part
      text = `part def H { ${FEATURES} ${machineText(m, undefined, 'state def st')} exhibit state u : st; } part h1 : H { ${anew(a)} } part h2 : H { ${anew(c)} }`;
      at['h1'] = { ...own, ...a }; at['h2'] = { ...own, ...c };
      break;
    case 'use': // the values are the machine's own
      text = `${machineText(m, undefined, 'state def st').replace('{ entry;', `{ ${FEATURES} entry;`)} part h1 { exhibit state u : st { ${anew(a)} } } part h2 { exhibit state w : st; }`;
      at['h1'] = { ...own, ...a }; at['h2'] = own;
      break;
  }
  return { text, m, own, at };
}
