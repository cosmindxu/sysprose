/**
 * What the name slot of an `accept`, `assign` or `send` statement says.
 *
 * `assign n := 1;`, `accept Go;` and `send Sig to c;` declare an action with NO name (SysML v2 §7.17.8, §7.17.9: the
 * qualified name is the referent, or the payload's type); the element keeps the word in `declaredName` because the walks,
 * the interpreter and Save read it there. It is a label, not a name: nothing resolves to it, and two statements may share
 * it. A named one (`action s1 assign n := 1;`) declares `s1`, and keeps the word in `attrs.referent` or `attrs.payload`.
 */
import type { ElementRecord } from './metamodel';

const STATEMENT_KINDS = new Set(['accept', 'assign', 'send', 'terminate']);

/** Whether `el.declaredName` is the referent or payload of an unnamed statement, not a name the element declares. */
export function isStatementLabel(el: ElementRecord): boolean {
  return typeof el.attrs.actionKind === 'string' && STATEMENT_KINDS.has(el.attrs.actionKind) && el.attrs.statementNamed !== true;
}

/** The referent an assignment assigns, or the item an accept or a send names, however the statement is written. */
export function statementSubject(el: ElementRecord): string | undefined {
  for (const k of ['target', 'referent', 'feature', 'payload'] as const) {
    const v = el.attrs[k];
    if (typeof v === 'string' && v !== '') return v;
  }
  return el.declaredName;
}
