/**
 * What is read through the ends of an interface, a connection, a flow, an allocation or a binding.
 *
 * An end is the feature it is connected to (KerML 7.4.6, SysML v2 7.13.2), so `a` of `interface i : F connect n to s;` has
 * the values of n. The answers are worked out by hand from the text, and all four readers are asked: the check, the numeric
 * one and both proof engines.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import { loadModelText } from '../../src/text/load';

type Truth = 'T' | 'F' | '-';
const truthOf = (word: string): Truth => (/^(satisfied|proved|holds-at-values|holds)$/.test(word) ? 'T' : /^(violated|refuted)$/.test(word) ? 'F' : '-');

interface Read {
  /** By the constraint and the usage it is read in, `F::low in assy::i`: what each reader says, `check numeric smt literal`. */
  rows: Map<string, string>;
  why: Map<string, string>;
}

async function read(body: string): Promise<Read> {
  const text = `package M { private import ScalarValues::*; port def NP { attribute dia : Real default = 1.0; } port def OP { attribute dia : Real; }\n${body}\n}`;
  const { model } = await loadModelText(text, { fileName: 'm.sysml' });
  if (!model) throw new Error('no model');
  const said = new Map<string, Truth[]>();
  const why = new Map<string, string>();
  const put = (row: string, reader: number, word: string, reason?: string): void => {
    const key = row.replace(/\bM::/g, '');
    const at = said.get(key) ?? ['-', '-', '-', '-'];
    at[reader] = truthOf(word);
    said.set(key, at);
    if (truthOf(word) === '-' && reason !== undefined) why.set(key, `${why.get(key) ?? ''}${reason}\n`);
  };
  for (const [reader, engine] of [[2, 'smt'], [3, 'literal']] as const) {
    for (const r of (await verifyModel(model, { engine })).results) put(r.clause.qualifiedName, reader, r.claim, r.detail);
  }
  for (const c of new ModelApi(model).checkConstraints()) {
    put(model.qualifiedName(c.id), 0, c.result, c.reason);
    for (const i of c.instances ?? []) put(`${model.qualifiedName(c.id)} in ${model.qualifiedName(i.contextId)}`, 0, i.result);
  }
  for (const c of checkConstraintsNumeric(model)) {
    const [of, at] = c.id.split('@');
    put(`${model.qualifiedName(of!)}${at === undefined ? '' : ` in ${model.qualifiedName(at)}`}`, 1, c.result);
  }
  return { rows: new Map([...said].map(([k, v]) => [k, v.join('')])), why };
}

const DEF = (kind: string, more = ''): string => `${kind} def F { end a : NP; end b : NP; ${more}constraint low { a.dia <= 5.0 } }`;
const PORTS = 'port n : NP { attribute :>> dia = 14.0; } port s : NP { attribute :>> dia = 12.0; } port t : NP;';

describe('an end no reader follows is no value', () => {
  // The definition's own default is 1.0, and each usage here connects a port of 14.0: `low` was proved.
  const MODELS: [string, string][] = [
    ['ends redefined by a special definition', `${DEF('interface')} interface def G :> F { end :>> a; end :>> b; } part assy { ${PORTS} interface i : G connect n to s; }`],
    ['ends renamed by a special definition', `${DEF('interface')} interface def G :> F { end p :>> a; end q :>> b; } part assy { ${PORTS} interface i : G connect n to s; }`],
    ['ends of a special definition that says of none which it is', `${DEF('interface')} interface def G :> F { end p : NP; end q : NP; } part assy { ${PORTS} interface i : G connect n to s; }`],
    ['three ends', `${DEF('connection', 'end c : NP; ')} part assy { ${PORTS} connection x : F connect (n, s, t); }`],
    ['three ends by name', `${DEF('connection', 'end c : NP; ')} part assy { ${PORTS} connection x : F connect (a ::> n, b ::> s, c ::> t); }`],
    ['an allocation', `${DEF('allocation')} part assy { ${PORTS} allocation x : F allocate n to s; }`],
    ['an allocation with its ends in its body', `${DEF('allocation')} part assy { ${PORTS} allocation x : F { end a ::> n; end b ::> s; } }`],
    ['a flow', `${DEF('flow')} part assy { ${PORTS} flow x : F from n to s; }`],
    ['a binding', `${DEF('connection')} part assy { ${PORTS} binding x : F bind n = s; }`],
    ['a succession', `${DEF('connection')} part assy { ${PORTS} succession x : F first n then s; }`],
    ['an end subsetted in the body', `${DEF('connection')} part assy { ${PORTS} connection x : F { end a subsets n; end b references s; } }`],
    ['an end of what the usage redefines', `${DEF('interface')} part def A { ${PORTS} interface i : F connect n to s; } part b : A { interface :>> i; }`],
    ['a usage that connects nothing', `${DEF('interface')} part assy { ${PORTS} interface i : F; }`],
  ];
  it.each(MODELS)('%s', async (_name, body) => {
    const { rows } = await read(body);
    expect(rows.has('F::low')).toBe(true);
    // Read in the usage it is false or undecided; nowhere is it true but where the definition is read by itself.
    for (const [row, said] of rows) if (row !== 'F::low') expect(`${row}: ${said}`).not.toMatch(/T/);
    if (![...rows].some(([row, said]) => row !== 'F::low' && /^F+$/.test(said))) expect(rows.get('F::low')).toBe('----');
  });

  it('a definition nothing uses is read with what its ends have by their types', async () => {
    expect((await read(DEF('interface'))).rows.get('F::low')).toBe('TTTT');
  });
});
