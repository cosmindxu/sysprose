/**
 * VALUES THAT NOTHING CAN HAVE: what a thing is given that its type forbids, and what it is given twice, of which no relation tells.
 *
 * A relation tells of a contradiction it reads. `attribute k : Natural = -3;`, which nothing reads, is one all the same: there is no
 * thing with such a k, and so no greatest value of anything else it has. The rule:
 *
 *  1. The value a feature has is the nearest that is written, in it or in what it redefines; a `default` further up has given way to it.
 *  2. Every value written with `=` in what it redefines holds of it as well (`contradictedBindingOf` in ./defining-equation).
 *  3. Each of these has to be one of every type the feature is given on that line: a Natural is no less than 0, an Integer is whole.
 *     Two constants among them have to be the same.
 *  4. Two that are not alike as written, and of which no relation tells, leave the thing open: whether they can meet is not known. The
 *     worklist (./obligations) states the nearest of them beside the value and the nearest beside that one, along one line of features:
 *     of one that redefines two it does not state the second's.
 *  5. Only a constant is judged, `-3` or `1 - 4`. What reads a name is for the solver, which knows the type as well.
 */
import type { ElementRecord, Model } from '@core/index';
import { literalIsOf } from './conformance';
import { bindingsBeside, compareWrittenValues, constantOf, valueSourceOf } from './defining-equation';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';

export interface NoValue {
  why: string;
  /** Nothing can have it. Else that is not known. */
  isNone: boolean;
}

const written = (el: ElementRecord): string => `\`${String(el.attrs.valueText ?? el.attrs.value)}\``;

/** The literal `v` is, or the number `1 - 4` comes to; nothing where it reads a name, or is one of a quantity. */
function numberOf(v: ElementRecord): unknown {
  if (typeof v.attrs.unit === 'string' && v.attrs.unit.trim() !== '') return undefined;
  if (typeof v.attrs.value !== 'string' || /^\s*(?:".*"|true|false)\s*$/s.test(v.attrs.value)) return v.attrs.value;
  const c = constantOf(v);
  // One that is no whole number is no Integer, however near it comes to one.
  return c === undefined || c.dimension !== undefined ? undefined : c.si.den === 1n ? Number(c.si.num) : c.si.num < 0n ? -0.5 : 0.5;
}

/** Why nothing, or perhaps nothing, can have the feature `f` as it is given; `undefined` where that is told by the relations, or it can. */
export function noValueOf(model: Model, f: ElementRecord): NoValue | undefined {
  const from = f.attrs.noOne === true ? undefined : valueSourceOf(model, f);
  if (from === undefined) return undefined;
  const beside = bindingsBeside(model, f, from);
  const line = [f, ...redefinedClosure(model, f)];
  const name = `\`${effectiveNameOf(model, f) ?? ''}\``;
  const types = new Set(line.flatMap((g) => model.typesOf(g.id)).flatMap((t) => [t, ...generalizationsOf(model, t.id)]).flatMap((t) => (t.attrs.isLibrary === true && t.declaredName !== undefined ? [t.declaredName] : [])));
  for (const v of [from, ...beside.map((c) => c.binding)]) {
    const not = [...types].find((t) => literalIsOf(t, numberOf(v)) === 'mismatch');
    if (not !== undefined) return { why: `${name} is given ${written(v)}, which is no ${not}`, isNone: true };
  }
  const both = (b: ElementRecord): string => `${name} is given ${written(from)}, and ${written(b)} as well by \`${effectiveNameOf(model, b) ?? ''}\` of \`${model.qualifiedName(b.ownerId!)}\`, which it redefines`;
  // What a run begins with is no value it keeps.
  const other = beside.find((c) => c.decided && from.attrs.initialValue !== true && c.binding.attrs.initialValue !== true);
  if (other !== undefined) return { why: both(other.binding), isNone: true };
  // The worklist states the nearest beside the value, the nearest beside that one, and so on.
  const told = new Set<string>();
  for (let next = bindingsBeside(model, from)[0]?.binding; next !== undefined && !told.has(next.id); next = bindingsBeside(model, next)[0]?.binding) told.add(next.id);
  const untold = beside.map((c) => c.binding).find((b) => !told.has(b.id) && ![...told].some((id) => compareWrittenValues(model.require(id), b) === 'same'));
  return untold && { why: `${both(untold)}: whether the two can be one is not read`, isNone: false };
}
