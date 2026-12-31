/**
 * What is asserted of an element by the usages it inherits, where that reads features beside them.
 *
 * `part def E { port o : O; port i : I; interface l : L connect o to i; }` with L's `assert constraint { y.v == x.v + 1.0 }` says
 * of every E that its i.v is its o.v and one more. `part def F :> E` has the l of E, so it is said of F's own o and i, and of
 * those of `part p : F`. The assertion is read in E's l, over E's ports, and in no other: this writes it out over the names of
 * the one that inherits it (`i.v == o.v + 1.0` in F), for the readers that give each instance values of its own.
 */
import { isUsage, unquoteName, type ElementId, type ElementRecord, type Model } from '@core/index';
import { isAddedForEnds } from './connected-ends';
import { partsOf, tokensOf, WORDS } from './expression-tokens';
import { isAssertion, overNamesOf, type Step } from './family-assertions';
import { effectiveFeatures, isParameter, redefinedClosure } from './inheritance';
import { nameOf } from './instance-read';
import { isKindOf } from './metaclasses';

export interface InheritedAssertion {
  constraint: ElementRecord;
  /** The names from the one that inherits it down to the usage it is asserted of. */
  path: string[];
  /** What these are the names of, the one that inherits it first. */
  way: ElementRecord[];
  as: ReturnType<typeof overNamesOf>;
}

/** How far down a usage is looked for, and how many. */
const DEEP = 8;
const MOST = 2_000;

interface Known {
  rev: number;
  /** By a usage, its assertions that read a feature beside it. */
  reading: Map<ElementId, ElementRecord[]>;
  leads: Map<ElementId, boolean>;
  of: Map<ElementId, InheritedAssertion[]>;
  none: boolean;
}
const KNOWN = new WeakMap<Model, Known>();

function knownOf(model: Model): Known {
  let hit = KNOWN.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    const none = !model.ofKind('ConstraintUsage').some((c) => c.attrs.isLibrary !== true && isAssertion(c));
    KNOWN.set(model, (hit = { rev: model.rev, reading: new Map(), leads: new Map(), of: new Map(), none }));
  }
  return hit;
}

/** A subject or a parameter has what is asserted of what it stands for, by its own reading. */
const isStructure = (f: ElementRecord): boolean => isUsage(f.eClass) && f.attrs.isLibrary !== true && f.attrs.isEnd !== true && !isParameter(f) && !isAddedForEnds(f) && !isKindOf(f.eClass, 'ActionUsage') && f.eClass !== 'AttributeUsage';

/**
 * The assertions of `usage`, where something it has is said of a feature beside it: it is given one (an end, a reference), or a
 * value or an assertion of it names one. Which of them reads that, itself or by an attribute, is not asked.
 */
function readingBeside(model: Model, usage: ElementRecord, known: Known): ElementRecord[] {
  const hit = known.reading.get(usage.id);
  if (hit !== undefined) return hit;
  const features = effectiveFeatures(model, usage.id);
  const assertions = features.filter(isAssertion);
  const beside = (): boolean => {
    const lines = features.map((f) => [f, ...redefinedClosure(model, f)]);
    if (lines.some((line) => line.some((g) => g.attrs.isEnd === true || g.attrs.isRef === true))) return true;
    const own = new Set(lines.flatMap((line) => line.flatMap((g) => nameOf(model, g) ?? [])));
    const texts = features.flatMap((f) => [f.attrs.value, isAssertion(f) ? f.attrs.expression : undefined]).filter((x) => typeof x === 'string');
    return texts.some((x) => tokensOf(x).some((t) => t.is === 'name' && !WORDS.has(t.text) && !own.has(unquoteName(partsOf(t.text)[0]!)!)));
  };
  const out = assertions.length > 0 && beside() ? assertions : [];
  known.reading.set(usage.id, out);
  return out;
}

/** Is there a usage below `id` that has such an assertion? */
function leads(model: Model, id: ElementId, known: Known, onWay: Set<ElementId>): boolean {
  const hit = known.leads.get(id);
  if (hit !== undefined) return hit;
  if (onWay.has(id)) return false;
  onWay.add(id);
  const yes = effectiveFeatures(model, id).some((f) => isStructure(f) && (readingBeside(model, f, known).length > 0 || leads(model, f.id, known, onWay)));
  onWay.delete(id);
  known.leads.set(id, yes);
  return yes;
}

/** What is asserted of the usages of `holder`, at any depth, that read features beside them, over the names of `holder`. */
export function assertedByUsages(model: Model, holder: ElementRecord): readonly InheritedAssertion[] {
  const known = knownOf(model);
  if (known.none) return [];
  const hit = known.of.get(holder.id);
  if (hit !== undefined) return hit;
  const out: InheritedAssertion[] = [];
  const visit = (way: readonly Step[]): void => {
    const { at } = way[way.length - 1]!;
    if (way.length > DEEP || out.length > MOST || !leads(model, at.id, known, new Set())) return;
    for (const f of effectiveFeatures(model, at.id)) {
      if (!isStructure(f) || way.some((s) => s.at.id === f.id)) continue;
      // A usage with no name is told from the others by what it is.
      const next = [...way, { at: f, name: nameOf(model, f) ?? `«${f.eClass}»` }];
      for (const constraint of readingBeside(model, f, known)) {
        const as = overNamesOf(model, next, constraint);
        out.push({ constraint, path: next.slice(1).map((s) => s.name!), way: next.map((s) => s.at), as });
      }
      visit(next);
    }
  };
  visit([{ at: holder, name: undefined }]);
  known.of.set(holder.id, out);
  return out;
}
