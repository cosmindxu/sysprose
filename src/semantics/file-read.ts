/**
 * What stands at the root of a file, in no package.
 *
 * A file is a namespace without a name (SysML v2 §8.2.2.5.1, RootNamespace), and what is written at its root is a member of it like
 * that of any package; the qualified name of such a member is its own name. The model keeps the members
 * and not the file, and the checks look for a name, a value and what a relation is about in the owner of the thing that asks. So the
 * reading they are handed ({@link ./path-values}) has the file as well: a package marked `isFile`, with a name no element has, for
 * the checks tell what is where by qualified names. A report leaves that name out ({@link ./reading-names}).
 */
import { isUsage, type Model } from '@core/index';
import { isType } from './asked-names';

/** `model` with the file its roots are in, or `model` itself where all is in packages. */
export function fileRead(model: Model): Model {
  const top = model.roots().filter((el) => el.attrs.isLibrary !== true);
  if (!top.some((el) => el.ownerId === null && (isUsage(el.eClass) || isType(el)))) return model;
  const copy = model.clone();
  // No name has it in it either, for a report is freed of it as a text.
  const names = model.all().flatMap((el) => [el.declaredName ?? '', el.declaredShortName ?? '']);
  let name = 'the_file';
  while (names.some((n) => n.includes(name))) name += '_';
  const { id } = copy.create('Package', { declaredName: name, attrs: { isFile: true } });
  for (const el of top) copy.reparent(el.id, id);
  return copy;
}
