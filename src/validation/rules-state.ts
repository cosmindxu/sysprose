/**
 * State-machine well-formedness rules (SysML v2 Part 1 §7.18.2, state definitions and usages).
 *
 *  - `state-action-duplicate` (warning): "entry, do and exit actions can be declared (at most one of each) in the
 *    body of a state definition or usage" (§7.18.2). Two `entry` (or two `do`, or two `exit`) actions in one state
 *    leave the machine with two readings of what runs on entry; anchored on the second one.
 *  - `accept-payload-unresolved` (warning): an `accept` trigger written as a name (`accept Ghost`, `accept Go via p`)
 *    whose payload type, or whose `via` port, resolves to no element anywhere in scope (§7.18.2, accept action
 *    triggers name the payload of a received item). Today such a trigger is read as a bare event label.
 *  - `guard-not-boolean` (warning): a transition guard is a Boolean expression (§7.18.2); a guard that evaluates to
 *    a value that is not a Boolean without reading any feature (`if 3`), or that names a feature no element of the
 *    model carries (`if nosuch > 1`), reads as no guard at all. The walk treats it as an undetermined guard.
 *  - `state-machine-no-entry` (info): a state with two or more substates and transitions between them, no entry
 *    action (§7.18.2: "the initial state usage ... is indicated by a succession from the entry action") and no
 *    `initial` node: the machine has no stated initial state, and the walk starts at the first state declared.
 */
import type { ElementRecord, Model } from '@core/index';
import { resolveFullName } from '../semantics/bind';
import { evaluate, parseExpr } from '../semantics/expr';
import { namesReadIn } from '../semantics/relations';
import { runsParallel } from '../semantics/execute';
import { machineRegion } from '../semantics/mc/config';
import type { Diagnostic, Severity, ValidationRule } from './types';

const STATE_OWNERS = new Set(['StateDefinition', 'StateUsage']);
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
      if (!STATE_OWNERS.has(st.eClass) || !userEl(st)) continue;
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
        ['payload type', tr.attrs.trigger],
        ['via port', tr.attrs.via],
      ];
      for (const [what, raw] of parts) {
        if (typeof raw !== 'string') continue;
        const name = raw.trim();
        if (!NAME_TRIGGER.test(name)) continue; // after(n), expressions, quoted names: not read here
        if (resolveFullName(model, name, tr.id) !== undefined) continue;
        out.push(
          mk(
            `The accept of transition "${nameOf(tr)}" names ${what} "${name}", which resolves to no element in scope; the walk reads it as a bare event label (SysML v2 §7.18.2).`,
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

export const guardNotBoolean: ValidationRule = {
  id: 'guard-not-boolean',
  description: 'A transition guard is not a Boolean expression, or names a feature nothing in the model declares.',
  severity: 'warning',
  run(model) {
    const mk = diags(this.id, this.severity);
    const out: Diagnostic[] = [];
    let names: Set<string> | undefined;
    for (const tr of model.ofKind('TransitionUsage')) {
      if (!userEl(tr)) continue;
      const g = tr.attrs.guard;
      if (typeof g !== 'string' || g.trim() === '') continue;
      let node;
      try {
        node = parseExpr(g.trim());
      } catch {
        continue; // a guard that does not parse is reported by the parser
      }
      const read = namesReadIn(node);
      if (read.length === 0) {
        const r = evaluate(node, () => undefined);
        if ('value' in r && typeof r.value !== 'boolean') {
          out.push(
            mk(
              `The guard \`${g.trim()}\` of transition "${nameOf(tr)}" is not a Boolean expression (it is ${JSON.stringify(r.value)}); a guard is a Boolean expression (SysML v2 §7.18.2).`,
              tr.id,
            ),
          );
        }
        continue;
      }
      names ??= namesInModel(model);
      const missing = read.filter((n) => !names!.has(n.split('.')[0]));
      if (missing.length > 0) {
        out.push(
          mk(
            `The guard \`${g.trim()}\` of transition "${nameOf(tr)}" names ${missing.map((m) => `"${m}"`).join(', ')}, which no element of the model declares (SysML v2 §7.18.2).`,
            tr.id,
          ),
        );
      }
    }
    return out;
  },
};

export const stateMachineNoEntry: ValidationRule = {
  id: 'state-machine-no-entry',
  description: 'A state machine names no initial state: no entry succession; the walk starts at the first state declared.',
  severity: 'info',
  run(model) {
    const mk = diags(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const st of model.all()) {
      if (!STATE_OWNERS.has(st.eClass) || !userEl(st)) continue;
      const direct = model.children(st.id).filter((c) => c.eClass === 'StateUsage');
      if (direct.length < 2) continue;
      if (runsParallel(model, st.id)) continue; // regions are all entered
      const region = machineRegion(model, st.id);
      const owners = [region.root, ...(region.bases ?? [])];
      if (owners.some((o) => model.children(o).some((c) => c.attrs.stateSubaction === 'entry'))) continue;
      if (region.descendants.some((e) => e.eClass === 'InitialNode')) continue;
      const ids = new Set(direct.map((d) => d.id));
      const steps = region.descendants.some(
        (e) => e.eClass === 'TransitionUsage' && e.source?.[0] !== undefined && ids.has(e.source[0]),
      );
      if (!steps) continue;
      out.push(
        mk(
          `State "${nameOf(st)}" has ${direct.length} substates and no entry succession: SysML v2 §7.18.2 names the initial state by a succession from the entry action. Stated reading: no entry succession; the walk starts at the first state declared ("${nameOf(direct[0])}").`,
          st.id,
        ),
      );
    }
    return out;
  },
};
