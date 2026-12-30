/**
 * THE NUMBERS OF AN ENUMERATION. `enum def Size :> Real { enum small = 1.0; enum big = 2.0; }` with `attribute s : Size;`: s is one of
 * the two, whatever is designed. Where a question looks for a design, that is a fact as an assertion is: without it a set that asks
 * `k.s >= 5.0` was "consistent" at 5.
 */
import type { ElementRecord, Model } from '@core/index';
import { effectiveFeatures, effectiveQualifiedName, redefinedClosure } from './inheritance';
import type { ContractVariable } from './contracts';
import type { Obligation } from './obligations';
import { parseRelationBody } from './relations';

/** The enumeration `f` is typed by, itself or by what it redefines, where it is one of values. */
function enumerationOf(model: Model, f: ElementRecord): ElementRecord | undefined {
  return [f, ...redefinedClosure(model, f)].flatMap((g) => model.typesOf(g.id)).find((t) => t.eClass === 'EnumerationDefinition' && t.attrs.isLibrary !== true);
}

/** The numbers of the enumeration `of`; `undefined` where one is not a plain number. */
function numbersOf(model: Model, of: ElementRecord): number[] | undefined {
  const literals = effectiveFeatures(model, of.id).filter((x) => x.eClass === 'EnumerationUsage');
  const numbers = literals.flatMap((x) => (typeof x.attrs.value === 'number' && Number.isFinite(x.attrs.value) && x.attrs.unit === undefined ? [x.attrs.value] : []));
  return numbers.length === 0 || numbers.length < literals.length ? undefined : numbers;
}

/** Is `f` one of an enumeration whose numbers are read? */
export function isListedNumber(model: Model, f: ElementRecord): boolean {
  const of = enumerationOf(model, f);
  return of !== undefined && numbersOf(model, of) !== undefined;
}

/** For each value `rows` read that is one of an enumeration of numbers, a row that says which there are; refused where they are not read. */
export function listedNumberRows(model: Model, rows: readonly Obligation[]): Obligation[] {
  const values = new Map<string, { v: ContractVariable; sort: Obligation['sortPerVar'][string] }>();
  for (const r of rows) for (const v of r.vars) if (!values.has(v.qualifiedName) && v.symbol === undefined) values.set(v.qualifiedName, { v, sort: r.sortPerVar[v.path] ?? 'Real' });
  return [...values.values()].flatMap(({ v, sort }): Obligation[] => {
    const f = model.get(v.featureId);
    const of = f?.eClass !== 'AttributeUsage' || sort === 'Bool' ? undefined : enumerationOf(model, f);
    // One of names alone, `enum red;`, is compared by its name and by no number.
    if (of === undefined || !effectiveFeatures(model, of.id).some((x) => x.eClass === 'EnumerationUsage' && x.attrs.value !== undefined)) return [];
    const expression = numbersOf(model, of)?.map((n) => `${v.path} == ${n < 0 ? `(${n})` : n}`).join(' or ') ?? '';
    const node = parseRelationBody(expression)?.node ?? null;
    const encodable: Obligation['encodable'] = node !== null || { reason: 'unread-definition', detail: `\`${v.path}\` is one of the enumeration \`${of.declaredName ?? ''}\`, and which numbers there are is not read` };
    return [{
      requirement: null, shortId: '', subject: null, role: 'axiom', source: 'assert',
      element: { id: `${of.id}@${v.qualifiedName}`, eClass: of.eClass, ...(of.declaredName === undefined ? {} : { declaredName: of.declaredName }), qualifiedName: `${effectiveQualifiedName(model, of.id)} of ${v.qualifiedName}` },
      expression, node, vars: [v], sortPerVar: { [v.path]: sort }, scaled: false, encodable, nonlinear: false, verifiedBy: [], method: null, evidence: [],
      status: encodable === true ? 'open' : 'not-encodable',
    }];
  });
}
