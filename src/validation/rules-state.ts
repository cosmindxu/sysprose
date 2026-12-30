/**
 * State-machine well-formedness rules (SysML v2 Part 1 §7.18.2, state definitions and usages).
 *
 *  - `state-action-duplicate` (warning): "entry, do and exit actions can be declared (at most one of each) in the
 *    body of a state definition or usage" (§7.18.2). Two `entry` (or two `do`, or two `exit`) actions in one state
 *    leave the machine with two readings of what runs on entry; anchored on the second one.
 *  - `accept-payload-unresolved` (warning): an `accept` trigger written as a name (`accept x : Ghost`, `accept Go via p`)
 *    whose payload type, or whose `via` port, resolves to no element anywhere in scope (§7.17.8, read into a
 *    transition by §7.18.3: accept action triggers name the payload of a received item). A bare `accept name` is
 *    legal (it declares the payload name) and is never reported.
 *  - `guard-not-boolean` (warning): a transition guard is a Boolean expression (§7.18.3: a transition usage can also
 *    have a Boolean-valued guard expression); a guard that evaluates to
 *    a value that is not a Boolean without reading any feature (`if 3`), that is arithmetic or reads a feature typed
 *    as something else where a Boolean is asked for (`if n`, `n : Integer`), or that names a feature no element of the
 *    model carries (`if nosuch > 1`), reads as no guard at all. The walk treats it as an undetermined guard.
 */
import type { ElementRecord, Model } from '@core/index';
import { resolveFullName } from '../semantics/bind';
import { evaluate, parseExpr } from '../semantics/expr';
import type { ExprNode } from '../semantics/expr';
import { generalizationsOf } from '../semantics/inheritance';
import { isKindOf } from '../semantics/metaclasses';
import { pathValuesNested } from '../semantics/path-values';
import { namesReadIn } from '../semantics/relations';
import type { Diagnostic, Severity, ValidationRule } from './types';

/**
 * A state owner is a `StateDefinition` or any kind of `StateUsage` — `ExhibitStateUsage` included, since
 * §8.4.14.4 applies every StateUsage constraint to it, so §7.18.2's at-most-one admits no exception. The
 * metaclass lattice is the single definition of the set (the mapper's `isStateOwner` reads it the same way).
 */
const isStateOwnerClass = (eClass: string): boolean =>
  isKindOf(eClass, 'StateDefinition') || isKindOf(eClass, 'StateUsage');
const SUBACTIONS = ['entry', 'do', 'exit'];

function diags(ruleId: string, severity: Severity) {
  let n = 0;
  return (message: string, elementId: string): Diagnostic => ({
    id: `${ruleId}#${n++}`,
    ruleId,
    severity,
    message,
    elementId,
  });
}

const userEl = (el: ElementRecord) => el.attrs.isLibrary !== true;
const nameOf = (el: ElementRecord) => el.declaredName ?? el.declaredShortName ?? `«${el.eClass}»`;

export const stateActionDuplicate: ValidationRule = {
  id: 'state-action-duplicate',
  description: 'A state declares two entry, two do or two exit actions (at most one of each, SysML v2 §7.18.2).',
  severity: 'warning',
  run(model) {
    const mk = diags(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const st of model.all()) {
      if (!userEl(st) || !isStateOwnerClass(st.eClass)) continue;
      for (const kind of SUBACTIONS) {
        const same = model.children(st.id).filter((c) => c.attrs.stateSubaction === kind);
        for (const dup of same.slice(1)) {
          out.push(
            mk(
              `State "${nameOf(st)}" declares ${same.length} ${kind} actions; SysML v2 §7.18.2 allows at most one ${kind} action per state.`,
              dup.id,
            ),
          );
        }
      }
    }
    return out;
  },
};

const NAME_TRIGGER = /^[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*$/;

export const acceptPayloadUnresolved: ValidationRule = {
  id: 'accept-payload-unresolved',
  description: 'An accept trigger names a payload type, or a via port, that resolves to no element.',
  severity: 'warning',
  run(model) {
    const mk = diags(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const tr of model.ofKind('TransitionUsage')) {
      if (!userEl(tr)) continue;
      const parts: [string, unknown][] = [
        // The trigger is read here only when typed (`accept x : T`); a bare `accept T` names its type too (§7.17.8) and
        // is `trigger-not-declared`'s. The `via` port is always a reference.
        ['payload type', typeof tr.attrs.payloadName === 'string' ? tr.attrs.trigger : undefined],
        ['via port', tr.attrs.via],
      ];
      for (const [what, raw] of parts) {
        if (typeof raw !== 'string') continue;
        const name = raw.trim();
        if (!NAME_TRIGGER.test(name)) continue; // after(n), expressions, quoted names: not read here
        if (resolveFullName(model, name, tr.id) !== undefined) continue;
        out.push(
          mk(
            `The accept of transition "${nameOf(tr)}" names ${what} "${name}", which resolves to no element in scope; SysML v2 §7.17.8, read into a transition by §7.18.3.`,
            tr.id,
          ),
        );
      }
    }
    return out;
  },
};

function namesInModel(model: Model): Set<string> {
  const names = new Set<string>();
  for (const e of model.all()) {
    if (e.declaredName) names.add(e.declaredName);
    if (e.declaredShortName) names.add(e.declaredShortName);
  }
  return names;
}

/** Is the feature `path` names from `scope` typed by something no Boolean is? `false` where its type is not known. */
function neverBoolean(model: Model, path: string, scope: string): boolean {
  const f = resolveFullName(model, path, scope);
  const boolean = resolveFullName(model, 'ScalarValues::Boolean', null);
  if (f === undefined || boolean === undefined || !isKindOf(f.eClass, 'Usage')) return false;
  const closure = generalizationsOf(model, f.id);
  if (closure.some((g) => g.id === boolean.id)) return false;
  const types = [f, ...closure].flatMap((g) => model.relationshipsFrom(g.id)).filter((r) => r.eClass === 'FeatureTyping').flatMap((r) => r.target ?? []);
  const above = new Set(generalizationsOf(model, boolean.id).map((g) => g.id)); // a ScalarValue may be a Boolean
  return types.length > 0 && types.every((t) => !above.has(t));
}

const ARITHMETIC = new Set(['+', '-', '*', '/', '%', '^', '**']);
const LOGICAL = new Set(['and', 'or', 'xor', 'implies', '&', '|']);

/** The part of a guard that gives no Boolean where one is asked for, as text; `undefined` where none is known to. */
function nonBooleanPart(model: Model, node: ExprNode, scope: string): string | undefined {
  switch (node.kind) {
    case 'num':
    case 'str':
      return 'a literal that is no Boolean';
    case 'ref':
      return neverBoolean(model, node.path.join('.'), scope) ? `\`${node.path.join('.')}\`, which is typed as something else` : undefined;
    case 'unary':
      return node.op === 'not' ? nonBooleanPart(model, node.operand, scope) : 'an arithmetic value';
    case 'binary':
      if (ARITHMETIC.has(node.op)) return 'an arithmetic value';
      return LOGICAL.has(node.op) ? nonBooleanPart(model, node.left, scope) ?? nonBooleanPart(model, node.right, scope) : undefined;
    default:
      return undefined;
  }
}

export const guardNotBoolean: ValidationRule = {
  id: 'guard-not-boolean',
  description: 'A transition guard is not a Boolean expression, or names a feature nothing in the model declares.',
  severity: 'warning',
  run(model) {
    const mk = diags(this.id, this.severity);
    const out: Diagnostic[] = [];
    let names: Set<string> | undefined;
    const reading = pathValuesNested(model);
    for (const tr of model.ofKind('TransitionUsage')) {
      if (!userEl(tr)) continue;
      const g = tr.attrs.guard;
      if (typeof g !== 'string' || g.trim() === '') continue;
      let node;
      try {
        // What the guard gives is asked of the formula where it calls a calculation; the words stay the author's.
        node = parseExpr(String(reading.get(tr.id)?.attrs.guard ?? g).trim());
      } catch {
        continue; // a guard that does not parse is reported by the parser
      }
      const read = namesReadIn(node);
      if (read.length === 0) {
        const r = evaluate(node, () => undefined);
        if ('value' in r && typeof r.value !== 'boolean') {
          out.push(
            mk(
              `The guard \`${g.trim()}\` of transition "${nameOf(tr)}" is not a Boolean expression (it is ${JSON.stringify(r.value)}); a guard is a Boolean-valued expression (SysML v2 §7.18.3).`,
              tr.id,
            ),
          );
        }
        continue;
      }
      names ??= namesInModel(reading);
      // A qualified name (`Mode::on`, `P::limit`) is read segment by segment: every `::` segment must be declared
      // somewhere in the model (§7.5 resolves a qualified name through its qualifying namespaces), and of a feature
      // chain only the head is looked up, as before.
      // What the transition accepts is a feature its guard reads by name: `accept pub : Publish if pub.topic == t`.
      const declared = (n: string): boolean => n.split('.')[0] === tr.attrs.payloadName || n.replace(/^\$::/, '').split('.')[0].split('::').every((seg) => names!.has(seg.replace(/^'|'$/g, '')));
      const missing = read.filter((n) => !declared(n));
      if (missing.length > 0) {
        out.push(
          mk(
            `The guard \`${g.trim()}\` of transition "${nameOf(tr)}" names ${missing.map((m) => `"${m}"`).join(', ')}, which no element of the model declares (SysML v2 §7.18.3).`,
            tr.id,
          ),
        );
        continue;
      }
      const part = nonBooleanPart(reading, node, tr.id);
      if (part !== undefined) {
        out.push(mk(`The guard \`${g.trim()}\` of transition "${nameOf(tr)}" is not a Boolean expression: it reads ${part}; a guard is a Boolean-valued expression (SysML v2 §7.18.3).`, tr.id));
      }
    }
    return out;
  },
};
