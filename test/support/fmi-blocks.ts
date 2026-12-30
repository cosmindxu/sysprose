/**
 * Drawn blocks for the comparison of the FMI description with the values of the model: types that specialize one another, parts with
 * values of their own, formulas, bindings, asserted equations and inputs. What each feature is in the block is worked out here, from the
 * drawing; and the block is written a second time with nothing inherited (`flat`), for the table to say the same of it.
 */
export interface DrawnBlock {
  readonly text: string;
  /** The exported block, under this name in the package P; and the same one with nothing inherited. */
  readonly block: string;
  readonly flat: string;
  /** Per variable: its value, none where it hangs on an input without one; and what it is in the description. */
  readonly right: ReadonlyMap<string, { value: number | undefined; causality: 'input' | 'parameter' | 'calculatedParameter' | 'local' }>;
}

interface Term {
  readonly name: string;
  readonly times: number;
  readonly plus: number;
}

const factorOf = (n: number): string => n.toFixed(1);

/** With `inGrams` each feature is a mass, written in [g] and so in `right`. */
export function drawBlock(random: () => number, inGrams = false): DrawnBlock {
  const [type, unit] = inGrams ? ['MassValue', ' [g]'] : ['Real', ''];
  const written = (n: number): string => `${n.toFixed(1)}${unit}`;
  const below = (n: number): number => Math.floor(random() * n);
  const number = (): number => 1 + below(40) / 2;
  const levels = 1 + below(3);
  const parts = ['i', 'h'].slice(0, 1 + below(2));
  const types = Array.from({ length: levels + 1 }, (): string[] => []);
  const flat: string[] = [];
  const values = new Map<string, number | undefined>();
  const right = new Map<string, { value: number | undefined; causality: 'input' | 'parameter' | 'calculatedParameter' | 'local' }>();
  const hangs = new Set<string>();
  const factor = 2 + below(3);
  const known: string[] = [];
  let extra = '';

  const v = number();
  for (const p of parts) {
    let now = v;
    let own = false;
    types[0]!.push(`part ${p} : I;`);
    for (let l = 1; l <= levels; l++) {
      // Of a value written in the part and then one by a new type, neither is before the other.
      const how = own ? below(4) * 2 : below(4);
      if (how > 1) continue;
      own = true;
      now = number();
      if (how === 0) types[l]!.push(`part :>> ${p} { attribute :>> v = ${written(now)}; }`.replace(' = ', l === levels ? ' = ' : ' default = '));
      else {
        extra += `part def I_${p}${l} :> I { attribute :>> v default = ${written(now)}; }\n`;
        types[l]!.push(`part :>> ${p} : I_${p}${l};`);
      }
      if (how === 1) break;
    }
    flat.push(`part ${p} { attribute v : ${type} = ${written(now)}; attribute u : ${type} = v * ${factorOf(factor)}; }`);
    values.set(`${p}.v`, now).set(`${p}.u`, now * factor);
    known.push(`${p}.v`, `${p}.u`);
  }

  for (let n = 0, count = 1 + below(3); n < count; n++) {
    const name = `q${n}`;
    const at = below(levels + 1);
    let now = number();
    types[at]!.push(`attribute ${name} : ${type} default = ${written(now)};`);
    for (let l = at + 1; l <= levels; l++) {
      if (below(3) > 0) continue;
      now = number();
      types[l]!.push(`${below(2) === 0 ? 'attribute ' : ''}:>> ${name} default = ${written(now)};`);
    }
    flat.push(`attribute ${name} : ${type} = ${written(now)};`);
    values.set(name, now);
    right.set(name, { value: now, causality: 'parameter' });
    known.push(name);
  }

  if (below(2) === 0) {
    const now = below(2) === 0 ? number() : undefined;
    types[0]!.push(`in attribute w : ${type}${now === undefined ? '' : ` default = ${written(now)}`};`);
    flat.push(`in attribute w : ${type}${now === undefined ? '' : ` = ${written(now)}`};`);
    values.set('w', now);
    right.set('w', { value: now, causality: 'input' });
    hangs.add('w');
    known.push('w');
  }

  for (let n = 0, count = 3 + below(5); n < count; n++) {
    const name = `x${n}`;
    const term = (): Term => ({ name: known[below(known.length)]!, times: 1 + below(3), plus: below(5) });
    const kind = below(3);
    const terms = kind === 1 ? [{ ...term(), times: 1, plus: 0 }] : below(3) === 0 ? [term(), term()] : [term()];
    const text = kind === 1 ? terms[0]!.name : terms.map((t) => `${t.name} * ${factorOf(t.times)} + ${written(t.plus)}`).join(' + ');
    const value = terms.reduce<number | undefined>((sum, t) => {
      const of = values.get(t.name);
      return sum === undefined || of === undefined ? undefined : sum + of * t.times + t.plus;
    }, 0);
    // Where a type below the first says it, all it names is there too: every name is in the first type or in one above.
    const at = levels - below(2) * below(levels + 1);
    const lines =
      kind === 0 ? [`attribute ${name} : ${type} = ${text};`] : [`attribute ${name} : ${type};`, kind === 1 ? `bind ${name} = ${text};` : `assert constraint { ${name} == ${text} }`];
    const first = Math.max(at, ...terms.map((t) => levelOf(types, t.name.split('.')[0]!)));
    types[first]!.push(...lines);
    flat.push(...lines);
    values.set(name, value);
    if (terms.some((t) => hangs.has(t.name))) hangs.add(name);
    right.set(name, { value, causality: hangs.has(name) ? 'local' : 'calculatedParameter' });
    known.push(name);
  }

  const asPart = below(3) === 0;
  const block = asPart ? 'b' : `T${levels}`;
  const heads = types.map((_, l) => (l === levels && asPart ? `part b : T${l - 1}` : `part def T${l}${l === 0 ? '' : ` :> T${l - 1}`}`));
  return {
    text: `package P { private import ScalarValues::*; private import ISQ::*; private import SI::*;
part def I { attribute v : ${type} default = ${written(v)}; attribute u : ${type} = v * ${factorOf(factor)}; }
${extra}${types.map((t, l) => `${heads[l]} {\n  ${t.join('\n  ')}\n}`).join('\n')}
part def Flat {\n  ${flat.join('\n  ')}\n}
}`,
    block,
    flat: 'Flat',
    right,
  };
}

const levelOf = (types: readonly string[][], name: string): number => types.findIndex((t) => t.some((line) => new RegExp(`^(in )?(attribute|part) ${name} `).test(line)));
