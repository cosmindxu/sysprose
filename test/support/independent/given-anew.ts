/**
 * Machines drawn from a seed that several parts have, of which some give a value the machine reads anew: a part of the definition that
 * holds the machine, a kind of that definition, a part that is another one with a difference, a part inside, or the use of a state
 * definition. Each is given with the values it starts from. What gives a value does so in one of several ways: it states the feature anew,
 * binds it to another one (inside, or from around it), works it out from one that a kind gives anew, has a part of it that has the value,
 * or asserts it.
 *
 * Written from SysML 7.6.3 and 7.13.4 (KerML 7.3.4.5 and 7.4.11): what redefines a feature stands in its place in all that has it by
 * inheritance, and a value given as a default is the one of what gives no other. A default binds nothing (KerML 8.4.4.11), so it is no
 * value where a binding gives one (KerML 7.4.6.3), nor where what subsets a feature of one value has another: both have the same
 * (KerML 7.3.4.4).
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
  // The way each value is given is thrown with dice of its own, so that the machines and the values are those there were without it.
  const w = new Draw(seed * 8009 + 3);
  const acts = [...states.flatMap((s) => [s.entry, s.exit]), ...trs.map((t) => t.effect)];
  const changes = (v: BVar): boolean => acts.some((a) => a?.v === v);
  let around = '';
  let of = 0;
  /** What stands in the part at `path` for it to have the values `o`; what has to stand around it goes to `around`. */
  const given = (path: string, o: Partial<Values>): string => vars.flatMap((v) => {
    if (o[v] === undefined) return [];
    const name = through && v === 'g' ? 'm' : v;
    // One that is the same as what the machine changes only starts from the value; one that has it for good leaves nothing to change.
    const still = name === 'm' || !changes(v);
    const alone = Object.keys(o).length === 1;
    const way = w.of(['anew', 'anew', 'bound', 'bound', 'bound from around', 'bound from around', ...(still ? ['subset', 'subset from around', ...(alone ? ['asserted'] : [])] : [])]);
    const c = `c${of++}`;
    const has = `attribute ${c} : Integer ${still ? '=' : ':='} ${o[v]};`;
    const bind = (one: string): string => `bind ${w.chance(0.5) ? `${one} = ${c}` : `${c} = ${one}`};`;
    switch (way) {
      case 'bound': return [`${has} ${bind(name)}`];
      case 'bound from around': around += ` ${has} ${bind(`${path}.${name}`)}`; return [];
      case 'subset': return [`attribute ${c} :> ${name} = ${o[v]};`];
      case 'subset from around': around += ` attribute ${c} :> ${path}.${name} = ${o[v]};`; return [];
      case 'asserted': return [`assert constraint { ${name} == ${o[v]} }`];
      default: return [anew({ [v]: o[v] })];
    }
  }).join(' ');
  const [a, b, c] = [other(), other(), other()];
  const kind = d.of(['definition', 'definition', 'kind', 'part', 'inside', 'inside deep', 'state definition', 'use'] as const);
  const at: Record<string, Values> = {};
  let text: string;
  switch (kind) {
    case 'definition':
      text = `part def H { ${FEATURES} ${machineText(m)} } part h1 : H { ${given('h1', a)} } part h2 : H { ${given('h2', b)} }`;
      at['h1'] = { ...own, ...a }; at['h2'] = { ...own, ...b };
      break;
    case 'kind': {
      // The kind may work a value out from one of its own, or bind it to that: what is of the kind then gives that one anew.
      const by: Partial<Record<BVar, 'worked out' | 'bound'>> = {};
      const kindGives = vars.map((v) => {
        const name = through && v === 'g' ? 'm' : v;
        const eq = name === 'm' || !changes(v) ? '=' : ':=';
        if (a[v] !== undefined && w.chance(0.4)) { by[v] = 'worked out'; return `attribute k${v} : Integer default = ${a[v]}; attribute :>> ${name} ${eq} k${v};`; }
        // Two that are bound and each have a default have one value only where it is the same.
        if (a[v] === undefined && w.chance(0.4)) { by[v] = 'bound'; return `attribute k${v} : Integer${w.chance(0.5) ? ` default ${eq} ${own[v]}` : ''}; bind ${w.chance(0.5) ? `${name} = k${v}` : `k${v} = ${name}`};`; }
        return a[v] === undefined ? '' : anew({ [v]: a[v] }, 'default ');
      }).join(' ');
      const through2 = vars.map((v) => (b[v] === undefined || by[v] === undefined ? '' : `attribute :>> k${v} ${by[v] === 'worked out' || (through && v === 'g') || !changes(v) ? '=' : ':='} ${b[v]};`)).join(' ');
      const rest = Object.fromEntries(vars.filter((v) => b[v] !== undefined && by[v] === undefined).map((v) => [v, b[v]]));
      text = `part def H { ${FEATURES} ${machineText(m)} } part def K :> H { ${kindGives} } part h1 : K; part h2 : K { ${through2} ${given('h2', rest)} }`;
      at['K'] = { ...own, ...a }; at['h1'] = at['K']!; at['h2'] = { ...own, ...a, ...b };
      break;
    }
    case 'part':
      text = `part h { ${FEATURES} ${machineText(m)} } part h1 :> h { ${given('h1', a)} }`;
      at['h1'] = { ...own, ...a };
      break;
    case 'inside': // the value is of what is around the part with the machine
      text = `part def H { ${FEATURES} part p { ${machineText(m)} } } part h1 : H { ${given('h1', a)} } part h2 : H { ${given('h2', b)} }`;
      at['h1'] = { ...own, ...a }; at['h2'] = { ...own, ...b };
      break;
    case 'inside deep': // the part with the machine is stated anew itself
      text = `part def H { part p { ${FEATURES} ${machineText(m)} } } part h1 : H { part :>> p { ${given('h1.p', a)} } } part h2 : H;`;
      at['h1'] = { ...own, ...a }; at['h2'] = own;
      break;
    case 'state definition': // written in the definition of the part, and used by the part
      text = `part def H { ${FEATURES} ${machineText(m, undefined, 'state def st')} exhibit state u : st; } part h1 : H { ${given('h1', a)} } part h2 : H { ${given('h2', c)} }`;
      at['h1'] = { ...own, ...a }; at['h2'] = { ...own, ...c };
      break;
    case 'use': // the values are the machine's own
      text = `${machineText(m, undefined, 'state def st').replace('{ entry;', `{ ${FEATURES} entry;`)} part h1 { exhibit state u : st { ${given('h1.u', a)} } } part h2 { exhibit state w : st; }`;
      at['h1'] = { ...own, ...a }; at['h2'] = own;
      break;
  }
  return { text: text + around, m, own, at };
}
