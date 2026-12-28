/** What `refine` and `fault-tree` say of each system of a small model, in one line each. */
import { faultTreeReport, refinementReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

export const load = async (body: string) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`);
  return model!;
};

export interface Said {
  /** `refined | {a} {b, c}`: the answer of `refine`, and the cut sets, or the answer of `fault-tree` where there are none. */
  line: string;
  /** What a core names, but for the kinds of its members. */
  core: string[];
  treeCore: readonly string[];
  detail: string;
  treeDetail: string;
}

/** By `<contract> on <part>`, without the package. */
export async function asked(body: string): Promise<Record<string, Said>> {
  const model = await load(body);
  const [refine, tree] = [(await refinementReport(model)).groups, (await faultTreeReport(model)).groups];
  const short = (text: string): string => text.replace(/P::/g, '');
  return Object.fromEntries(
    refine.map((g) => {
      const t = tree.find((x) => x.top.id === g.system.id && x.part.qualifiedName === g.part!.qualifiedName)!;
      const sets = t.cutSets.map((c) => `{${c.shortIds.join(', ')}}`).sort().join(' ');
      return [
        short(`${g.system.qualifiedName} on ${g.part!.qualifiedName}`),
        {
          line: `${g.outcome} | ${t.outcome === 'cut-sets' ? short(sets) : t.outcome}`,
          core: g.vacuityCore.map((n) => short(n.replace(/^(?:premise|axiom):/, ''))),
          treeCore: t.vacuityCore.map((n) => short(n.replace(/^(?:premise|axiom):/, ''))),
          detail: [g.detail, ...g.obligations.filter((o) => o.outcome === 'undecided').map((o) => o.detail)].join('\n'),
          treeDetail: t.detail,
        },
      ];
    }),
  );
}

/** The lines of {@link asked} alone. */
export const lines = async (body: string): Promise<Record<string, string>> => Object.fromEntries(Object.entries(await asked(body)).map(([k, v]) => [k, v.line]));

export const requirement = (name: string, of: string, ...clauses: string[]): string => `requirement ${name} { subject x : ${of}; ${clauses.join(' ')} }`;
export const need = (text: string): string => `require constraint { ${text} }`;
export const assume = (text: string): string => `assume constraint { ${text} }`;
