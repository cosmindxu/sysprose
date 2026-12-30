/**
 * Properties — an editable form for the currently-selected element.
 *
 * Shows the common identity fields (declaredName, declaredShortName, eClass),
 * plus metaclass-specific attributes (port direction, type reference, value,
 * multiplicity, requirement id/text, transition trigger/guard/effect, and
 * documentation), the STATEMENT KIND wherever the notation can carry one, and
 * the nine requirement-management facets on a requirement. Edits flow through
 * `updateElement` / `setAttr`, and the facets through the two commands that
 * validate before they write (`setStatementKind`, `setRequirementAttr`). The
 * element's qualifiedName and its relationships (types / specializations /
 * connections) are shown read-only. Reads the model directly and subscribes to
 * `rev` so fields stay in sync with every mutation.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  isUsage,
  isSpecialization,
  isMembership,
  isRequirement,
  TEXTUAL_KEYWORD,
  type AttrValue,
  type ElementId,
  type ElementRecord,
  type FeatureDirection,
} from '@core/index';
import { keywordUsesOf, whereUsed, type KeywordUse } from '@api/index';
import { elementCentrality } from '@diagram/index';
import {
  RM_ATTR_KEYS,
  RM_ENUM_VALUES,
  STATEMENT_KINDS,
  FAULTED_DECLARATION_REFUSAL,
  UNWRITABLE_NOTE_BODY_REFUSAL,
  canCarryStatementKind,
  carriesItsOwnText,
  getRequirementAttrs,
  isWritableNoteBody,
  keywordsOnRecord,
  requirementShortId,
  statementKindOf,
  statementKindOfKeyword,
  untaggedStatementKindLabel,
  writtenStatementKind,
  type RmAttrKey,
  type StatementKind,
} from '@semantics/index';
import { DIMENSIONLESS, dimEqual, dimToString } from '@semantics/units';
import { dimensionalFacets } from '@semantics/units-eval';
import { evidenceRowAt, inLibrary, proveInTerminalHint, useAppStore } from '../store';
import { readConstraintBody } from '@text/index';
import { scheduleParserWarmUp } from '../parser-warmup';
import { ImpactGraph } from './ImpactGraph';

/** Read an attribute as a display string (empty for absent/non-primitive). */
function attrString(el: ElementRecord, key: string): string {
  const v = el.attrs[key];
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return '';
  return String(v);
}

/** What the element stores of its value, as one string to compare it by. */
function valueHeld(el: ElementRecord | undefined): string {
  return JSON.stringify([el?.attrs.value, el?.attrs.unit, el?.attrs.valueText]);
}

/** Label for an element used in read-only relationship lists. */
function refLabel(el: ElementRecord): string {
  return el.declaredName || el.declaredShortName || `«${el.eClass}»`;
}

const DIRECTIONS: FeatureDirection[] = ['in', 'out', 'inout'];

/** Why the documentation box of an element in the standard library is read-only: its title. */
const LIBRARY_DOC_READ_ONLY =
  'This element is in the standard library, which is not part of your model\u2019s text: its ' +
  'documentation can be read here, not written.';

/**
 * The nine management facets, in the order {@link RM_ATTR_KEYS} declares them.
 * The tenth — the kind — has a control of its own above, because it applies to
 * far more than requirements.
 */
const RM_FACETS = RM_ATTR_KEYS.filter((k) => k !== 'statementKind');

/** Sentence-case heading for a facet key: `verificationMethod` → `Verification method`. */
function facetLabel(key: RmAttrKey): string {
  const spaced = key.replace(/([A-Z])/g, ' $1');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Cap the rendered "Used by" list so a widely-referenced element can't spawn
 *  thousands of DOM nodes; the section header still shows the true total. */
const MAX_USED_BY = 50;

/**
 * The command the Evidence section names, because the app cannot reach a
 * verdict itself (plan §6, non-goal 9: no in-browser solver in this plan).
 */
const VERIFY_COMMAND = 'npm run sysprose -- verify <file.sysml> --engine smt --record evidence.json';

/**
 * What one keyword on the selection resolves to, in the inventory's own words.
 *
 * The classification is `keywordUsesOf`'s — the same reader `contracts
 * --keywords` prints from — so the panel cannot describe a spelling one way
 * while the command describes it another. All this does is turn one
 * {@link KeywordUse} into a sentence.
 */
function keywordReading(use: KeywordUse): string {
  if (use.origin === 'foreign') {
    return `a third-party spelling, read as ${use.foreign?.readAs ?? 'nothing'}`;
  }
  if (use.origin === 'ambiguous') return `ambiguous — ${(use.ambiguousBetween ?? []).join(' and ')} both answer to it`;
  if (use.readBySpelling) return `Sysprose vocabulary, read by spelling (${use.readBySpelling.package})`;
  if (use.resolvedTo) {
    return use.origin === 'sysprose'
      ? `Sysprose vocabulary — ${use.resolvedTo.qualifiedName}`
      : use.resolvedTo.qualifiedName;
  }
  return 'names no `metadata def` in scope';
}

/** Cap the descendants walk so selecting a huge subtree stays responsive. */
const MAX_DESCENDANTS = 2000;

/**
 * A one-line field that applies on Enter or on leaving it, not per keystroke:
 * for values that only mean something whole (`holder : SwarmMember`,
 * `#Hazard #Accepted`). Escape puts back what the model has.
 */
function CommitField(props: {
  id: string;
  value: string;
  testid: string;
  placeholder?: string;
  title?: string;
  /** `false`: the value did not take (a name cannot be cleared), and the box goes back to what the model has. */
  onCommit: (v: string) => void | false;
}): JSX.Element {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const commit = (): void => {
    if (props.onCommit(draft) === false) setDraft(props.value);
  };
  return (
    <input
      id={props.id}
      data-testid={props.testid}
      value={draft}
      placeholder={props.placeholder}
      title={props.title}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== props.value) commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit();
        else if (e.key === 'Escape') setDraft(props.value);
      }}
    />
  );
}

/**
 * The condition of a constraint, which the checks read: applied as a whole on Enter or on leaving the box, and only where it
 * reads as one expression. What does not stays in the box, not applied, and the reason stands under it.
 */
function FormulaField(props: { value: string; onCommit: (expression: string | undefined) => void }): JSX.Element {
  const [draft, setDraft] = useState(props.value);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    setDraft(props.value);
    setRefused(false);
  }, [props.value]);
  const commit = (): void => {
    const text = draft.trim();
    const read = text === '' ? undefined : readConstraintBody(text);
    setRefused(read === null);
    if (read !== null && (read ?? '') !== props.value) props.onCommit(read);
  };
  return (
    <div className="field">
      <label htmlFor="properties-formula">Formula</label>
      <input
        id="properties-formula"
        data-testid="prop-formula"
        value={draft}
        placeholder="e.g. mass <= 1200 [kg]"
        title="What must hold. Enter applies"
        aria-describedby={refused ? 'properties-formula-refused' : undefined}
        aria-invalid={refused}
        onFocus={() => scheduleParserWarmUp()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== props.value) commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit();
          else if (e.key === 'Escape') {
            setDraft(props.value);
            setRefused(false);
          }
        }}
      />
      {refused && (
        <div className="field-refusal" id="properties-formula-refused" data-testid="prop-formula-refusal" role="alert">
          Not applied: this does not read as one expression.
        </div>
      )}
    </div>
  );
}

export function Properties(): JSX.Element {
  const rev = useAppStore((s) => s.rev);
  const model = useAppStore((s) => s.model);
  const api = useAppStore((s) => s.api);
  const selectionId = useAppStore((s) => s.selectionId);
  const updateElement = useAppStore((s) => s.updateElement);
  const setAttr = useAppStore((s) => s.setAttr);
  const bindType = useAppStore((s) => s.bindType);
  const setTags = useAppStore((s) => s.setTags);
  const setSubject = useAppStore((s) => s.setSubject);
  const setRequirementShortId = useAppStore((s) => s.setRequirementShortId);
  const createElement = useAppStore((s) => s.createElement);
  const select = useAppStore((s) => s.select);
  const setStatementKind = useAppStore((s) => s.setStatementKind);
  const setRequirementAttr = useAppStore((s) => s.setRequirementAttr);

  // `rev` is read so the component re-renders on model mutations.
  void rev;

  const el = selectionId ? model.get(selectionId) : undefined;
  /** The #Tag keywords written here, statement kinds aside (the Kind control has those). */
  const tagsText = el
    ? keywordsOnRecord(el)
        .map((k) => k.written)
        .filter((w) => statementKindOfKeyword(w) === undefined)
        .map((w) => `#${w}`)
        .join(' ')
    : '';
  /** A requirement's subject as `name : Type`. */
  const subjectEl = el ? model.children(el.id).find((c) => c.attrs.requirementRole === 'subject') : undefined;
  const subjectType = subjectEl
    ? model
        .relationshipsFrom(subjectEl.id)
        .filter((r) => r.eClass === 'FeatureTyping')
        .map((r) => model.get(r.target?.[0] ?? '')?.declaredName ?? '')
        .find(Boolean) ?? ''
    : '';
  const subjectText = subjectEl ? `${subjectEl.declaredName ?? ''}${subjectType ? ` : ${subjectType}` : ''}` : '';
  /** The name of the definition the selection is typed by, when it is typed. */
  const typedName = el
    ? (model.relationshipsFrom(el.id)
        .filter((r) => r.eClass === 'FeatureTyping')
        .map((r) => model.get(r.target?.[0] ?? '')?.declaredName ?? '')
        .find(Boolean) ?? '')
    : '';

  // Where-used / impact: the distinct elements that reference the selection via
  // any relationship, typing or name in a text. Recomputed on selection + every mutation (`rev`).
  const { usedBy, notFollowed } = useMemo(
    () => (selectionId ? whereUsed(model, selectionId) : { usedBy: [], notFollowed: [] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, selectionId, rev],
  );

  // Cheap structural/coupling metrics for the selection (degree): direct
  // children, total descendants, and outgoing references (fan-out); fan-in is
  // the where-used count above.
  const metrics = useMemo(() => {
    if (!selectionId) return null;
    const children = model.childIds(selectionId).length;
    let descendants = 0;
    let capped = false;
    const seen = new Set<string>(); // guard a malformed ownership cycle
    const stack = [...model.childIds(selectionId)];
    while (stack.length > 0) {
      // Cap the walk so selecting a huge (e.g. library) subtree can't make the
      // per-rev recompute crawl; the count then reads "N+".
      if (descendants >= MAX_DESCENDANTS) {
        capped = true;
        break;
      }
      const c = stack.pop()!;
      if (seen.has(c)) continue;
      seen.add(c);
      descendants++;
      stack.push(...model.childIds(c));
    }
    const out = new Set<string>();
    for (const e of model.edgesOf(selectionId)) {
      if ((e.source ?? []).includes(selectionId)) {
        for (const t of e.target ?? []) if (t !== selectionId) out.add(t);
      }
    }
    return { children, descendants, capped, fanOut: out.size };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, selectionId, rev]);

  // Whole-graph PageRank centrality of the user model (selection-independent —
  // recomputed only when the model actually mutates, not on every selection).
  // The heavy step (PageRank) runs on the user node set only; library elements
  // are filtered out inside the helper.
  const centrality = useMemo(
    () => elementCentrality(model.all()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, rev],
  );
  // What a verification run left on THIS element, and whether it still holds.
  // Through the store's per-revision memo: the status is a digest of the whole
  // user model, and a panel that re-renders on every keystroke must not pay for
  // a SHA-256 per character. Read-only — nothing here writes a verdict, because
  // nothing in this bundle can compute one.
  const evidence = useMemo(
    () => (selectionId ? evidenceRowAt(model, rev, selectionId) : undefined),
    [model, rev, selectionId],
  );
  // The `#keyword`s written on the selection, with what each resolves to —
  // classified by the same reader the keyword inventory prints from.
  const keywords = useMemo(
    () => (selectionId ? keywordUsesOf(model, selectionId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, selectionId, rev],
  );
  const prScore = selectionId ? centrality.score.get(selectionId) : undefined;
  const prRank = selectionId ? centrality.rank.get(selectionId) : undefined;

  // Unit-aware quantity view for the selected feature (dimension + convert).
  const quantity = el ? api.evaluateQuantity(el.id) : undefined;
  const baseUnit = quantity?.unit;
  const compatibleUnits = baseUnit ? api.compatibleUnits(baseUnit) : [];
  const showQuantity = !!quantity && (!!baseUnit || !dimEqual(quantity.dimension, DIMENSIONLESS));

  // A value is written and none can be read from it: said, where the box below would else just be missing.
  const facets = el && !quantity && el.attrs.value !== undefined ? dimensionalFacets(model, el.id) : undefined;
  const unreadQuantity = facets !== undefined && (facets.unit !== undefined || facets.kindDimension !== undefined);

  // What was typed in the Value box, for as long as the element holds what was read from it (`held`): the element keeps
  // a value and its unit apart, and the box goes on showing `3000 [kg]`. `unit` is the one the element had when the
  // typing began, which the box did not show: it stays while none is typed, and one typed can be deleted again.
  const [typedValue, setTypedValue] = useState<{ id: ElementId; text: string; unit: string; held: string } | null>(null);

  const [targetUnit, setTargetUnit] = useState('');
  const [showImpact, setShowImpact] = useState(false);
  // Which free-text box was last refused, and on which element. A note body has
  // no escape for the sequence that ends it, so the refusal happens mid-typing
  // on a CONTROLLED textarea: the character simply would not appear, and the
  // author would be left guessing. The reason is shown under the box instead,
  // and cleared by the next write that is accepted.
  const [noteRefusal, setNoteRefusal] = useState<{ id: ElementId; field: 'text' | 'doc' } | null>(
    null,
  );
  useEffect(() => {
    setTargetUnit(baseUnit ?? '');
  }, [selectionId, baseUnit]);
  // A refusal belongs to the attempt that caused it. Looking at another element
  // and coming back is not another attempt, and the notice used to survive the
  // trip — a red box under a field the author had not touched since.
  useEffect(() => {
    setNoteRefusal(null);
  }, [selectionId]);

  let convertedValue = '';
  if (quantity && baseUnit && targetUnit) {
    try {
      convertedValue = String(api.convertUnit(quantity.magnitude, baseUnit, targetUnit));
    } catch {
      convertedValue = '—';
    }
  }

  if (!el) {
    return (
      <div data-testid="properties" className="properties">
        <div className="panel-title">Properties</div>
        <div className="panel-empty">No element selected.</div>
      </div>
    );
  }

  const id: ElementId = el.id;
  const eClass = el.eClass;

  const isPort = isUsage(eClass) && eClass.includes('Port');
  const isTransition = eClass.includes('Transition');
  const usage = isUsage(eClass);
  // An actor and a stakeholder are read as constraints of that role, and have no condition.
  const isConstraint =
    (eClass === 'ConstraintUsage' || eClass === 'ConstraintDefinition') &&
    el.attrs.requirementRole !== 'actor' &&
    el.attrs.requirementRole !== 'stakeholder';

  // The statement kind is offered wherever the notation has somewhere to write
  // the keyword — which is most declarations, not only requirements. That is
  // the point of it: guidance written on a definition or a package reaches
  // everything typed by it or inside it (`promptsFor`), so restricting the
  // control to requirements would hide it from the elements it is most useful
  // on. `canCarryStatementKind` is the same predicate the writer refuses on, so
  // the control is absent exactly where the write would have thrown — and it
  // looks UP: nothing under a faulted declaration reaches the file either.
  const canCarryKind = canCarryStatementKind(model, id);
  // The selector is driven by the kind that is actually WRITTEN, not the kind
  // the element reads as. On an untagged requirement those differ — it reads
  // `requirement` and carries no keyword — and a selector showing the effective
  // answer makes both transitions unreachable: picking `(untagged)` is a no-op
  // the store returns from without a re-render, and picking `requirement`
  // fires no change event because the browser thinks it is already chosen.
  const writtenKind = writtenStatementKind(model, id);
  const effectiveKind = statementKindOf(model, id);
  // Read-only: `getRequirementAttrs` never creates the metadata carrier, so
  // selecting a requirement does not change the model.
  const requirementFacets = isRequirement(eClass)
    ? getRequirementAttrs(model, id)
    : ({} as Partial<Record<RmAttrKey, string>>);
  // A faulted declaration re-emits its own source verbatim on save — subtree
  // included, so a requirement NESTED in one is just as unwritable — and
  // `setRequirementAttr` refuses it and the store logs the refusal. Ask first
  // and disable, rather than offering a control whose value snaps back.
  const facetsWritable = carriesItsOwnText(model, id);

  // Documentation: the body of the first child Documentation/Comment element.
  const docChild = model
    .children(id)
    .find((c) => c.eClass === 'Documentation' || c.eClass === 'Comment');
  const docBody = docChild ? attrString(docChild, 'body') : '';
  // The standard library is not part of the model's text, so a doc written on
  // one of its elements would reach no file — and the one this box makes would
  // go to the top level of the model instead (`createElement`), where the box
  // never finds it: a stray `doc` comment per keystroke. Read-only there.
  const docReadOnly = inLibrary(model, id);

  // Read-only relationship facets.
  const types = model.typesInBindOrder(id);
  const specializations = model.specializationsFrom(id);
  // Connection-like edges touching this element, excluding the specialization
  // and membership families already covered above / by containment.
  const connections = model
    .edgesOf(id)
    .filter(
      (e) =>
        e.id !== id &&
        !isSpecialization(e.eClass) &&
        !isMembership(e.eClass) &&
        (e.source?.length || e.target?.length),
    );

  function setAttrOrClear(key: string, value: string): void {
    setAttr(id, key, value as AttrValue);
  }

  const typing = typedValue !== null && typedValue.id === id && typedValue.held === valueHeld(el) ? typedValue : null;

  function commitValue(text: string): void {
    const unit = typing?.unit ?? attrString(el!, 'unit');
    setAttr(id, 'value', text, { unit });
    setTypedValue({ id, text, unit, held: valueHeld(useAppStore.getState().model.get(id)) });
  }

  /**
   * Commit a value that will be written into a note body, or refuse it.
   *
   * `setAttr` refuses such a value too — it is the store's own backstop — but a
   * command that only returns leaves a controlled textarea silently dropping
   * characters. Asking first is the same shape `carriesItsOwnText` already sets
   * for the facet controls: the panel asks the predicate, then either writes or
   * says why it did not.
   */
  function commitNote(field: 'text' | 'doc', write: () => void, value: string): void {
    if (!isWritableNoteBody(value)) {
      setNoteRefusal({ id, field });
      return;
    }
    setNoteRefusal(null);
    write();
  }

  function commitText(value: string): void {
    commitNote('text', () => setAttrOrClear('text', value), value);
  }

  function commitDoc(value: string): void {
    if (docReadOnly) return;
    commitNote(
      'doc',
      () => {
        if (docChild) {
          setAttr(docChild.id, 'body', value);
          return;
        }
        if (!value) return;
        // Lazily create a Documentation child, then restore selection to this el.
        // A field's change: over text typed in the Text view, the store applies
        // that text first, and hands back the doc it gives this element if any.
        const docId = createElement('Documentation', id, undefined, { field: true });
        // That doc has a body the typed text gave it: the user's too, and the
        // box now shows it. The keystroke is not written over it.
        const made = useAppStore.getState().model.get(docId);
        if (!made || attrString(made, 'body').trim() === '') setAttr(docId, 'body', value);
        select(id);
      },
      value,
    );
  }

  /** The refusal notice under a note box, when that box is the one refused. */
  function noteRefusalNotice(field: 'text' | 'doc'): JSX.Element | null {
    if (noteRefusal?.id !== id || noteRefusal.field !== field) return null;
    return (
      <div className="field-refusal" data-testid="prop-note-refusal" role="alert">
        {UNWRITABLE_NOTE_BODY_REFUSAL}
      </div>
    );
  }

  return (
    <div data-testid="properties" className="properties">
      <div className="panel-title">Properties</div>
      <div className="properties-form">
        <div className="field">
          <label htmlFor="properties-qualified-name">Qualified name</label>
          <input
            id="properties-qualified-name"
            value={model.qualifiedName(id)}
            readOnly
          />
        </div>

        <div className="field">
          <label htmlFor="properties-metaclass">Metaclass</label>
          <input
            id="properties-metaclass"
            data-testid="prop-eclass"
            value={`${eClass}  («${TEXTUAL_KEYWORD[eClass] ?? eClass}»)`}
            readOnly
          />
        </div>

        <div className="field">
          <label htmlFor="properties-name">Name</label>
          {/* Applied on Enter or on leaving the box, as a whole: each key was an edit, and a prefix another
              feature of the owner bears (`M2` on the way to `M2x`) moved a `:>> M` to the base feature for good. */}
          <CommitField
            id="properties-name"
            testid="prop-name"
            value={el.declaredName ?? ''}
            onCommit={(v) => {
              if (v === (el.declaredName ?? '')) return;
              // An absent key changes nothing ({@link Model.update}): a name is not cleared here.
              if (v === '') return false;
              updateElement(id, { declaredName: v });
            }}
          />
        </div>

        {/* A requirement's short name IS its id, and the "Requirement id" box
            below is its one writer: this generic box wrote the same slot through
            `updateElement`, which leaves the legacy `attrs.reqId` standing and
            cannot clear the slot at all, so the two boxes disagreed after an
            edit. It is not offered where the other one is. */}
        {!isRequirement(eClass) && (
          <div className="field">
            <label htmlFor="properties-short-name">Short name</label>
            <CommitField
              id="properties-short-name"
              testid="prop-shortName"
              value={el.declaredShortName ?? ''}
              onCommit={(v) => {
                if (v === (el.declaredShortName ?? '')) return;
                // An absent key changes nothing ({@link Model.update}): a short name is not cleared here.
                if (v === '') return false;
                updateElement(id, { declaredShortName: v });
              }}
            />
          </div>
        )}

        {isPort && (
          <div className="field">
            <label htmlFor="properties-direction">Direction</label>
            <select
              id="properties-direction"
              data-testid="prop-direction"
              value={attrString(el, 'direction') || 'in'}
              onChange={(e) => setAttrOrClear('direction', e.target.value)}
            >
              {DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        )}

        {usage && (
          <div className="field">
            <label htmlFor="properties-type">Type</label>
            <input
              id="properties-type"
              data-testid="prop-type"
              placeholder="type name reference"
              // Shows the element's real type when it has one and no typed text.
              value={attrString(el, 'type') || typedName}
              onChange={(e) => setAttrOrClear('type', e.target.value)}
              // Enter / leaving the field types the element by that name —
              // then the Typed-by line appears, as for `part x : Name`.
              onBlur={(e) => bindType(id, e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') bindType(id, e.currentTarget.value);
              }}
            />
          </div>
        )}

        {isConstraint && (
          <FormulaField
            key={`formula-${id}`}
            value={attrString(el, 'expression')}
            onCommit={(v) => setAttr(id, 'expression', v as AttrValue)}
          />
        )}

        {/* A constraint's value is read by no check, so the box is there only to show one the text wrote, or take it off. */}
        {usage && (!isConstraint || attrString(el, 'value') !== '' || typing !== null) && (
          <div className="field">
            <label htmlFor="properties-value">Value</label>
            <input
              id="properties-value"
              data-testid="prop-value"
              value={typing?.text ?? attrString(el, 'value')}
              // Read by the parser at each key: built while the page is idle, if it is not yet.
              onFocus={() => scheduleParserWarmUp()}
              onChange={(e) => commitValue(e.target.value)}
            />
            {isConstraint && attrString(el, 'value') !== '' && (
              <div className="field-refusal" data-testid="prop-value-unread">
                No check reads the value of a constraint. Write the condition under Formula, and empty this box.
              </div>
            )}
          </div>
        )}

        {unreadQuantity && (
          <div className="field" data-testid="prop-quantity-unread">
            <label htmlFor="properties-dimension">Dimension</label>
            <input
              id="properties-dimension"
              value="no value can be worked out"
              readOnly
            />
          </div>
        )}
        {showQuantity && quantity && (
          <div className="field" data-testid="prop-quantity">
            <label htmlFor="properties-dimension">Dimension</label>
            <input
              id="properties-dimension"
              data-testid="prop-dimension"
              value={dimToString(quantity.dimension)}
              readOnly
            />
            {baseUnit && compatibleUnits.length > 0 && (
              <div className="unit-convert">
                <select
                  data-testid="prop-unit-convert"
                  aria-label="Show the value in"
                  value={targetUnit}
                  onChange={(e) => setTargetUnit(e.target.value)}
                >
                  {compatibleUnits.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <input data-testid="prop-converted-value" aria-label="Converted value" value={convertedValue} readOnly />
              </div>
            )}
          </div>
        )}

        {usage && (
          <div className="field">
            <label htmlFor="properties-multiplicity">Multiplicity</label>
            <input
              id="properties-multiplicity"
              data-testid="prop-multiplicity"
              placeholder="e.g. 1, 0..1, 1..*"
              value={attrString(el, 'multiplicity')}
              onChange={(e) => setAttrOrClear('multiplicity', e.target.value)}
            />
          </div>
        )}

        {isRequirement(eClass) && (
          <div className="field">
            <label htmlFor="properties-requirement-id">Requirement id</label>
            {/* The slot the FILE keeps — the `<R1>` short name — read and
                written through the same pair every other consumer uses. This
                box used to write the legacy `attrs.reqId`, which the serializer
                only falls back to, so it showed the new id while the Text tab
                and the saved file kept the old one. Locked, with the reason,
                where the facet controls are: the writer refuses an id that
                would not reach the file. */}
            <input
              id="properties-requirement-id"
              data-testid="prop-reqId"
              value={requirementShortId(model, id)}
              disabled={!facetsWritable}
              title={facetsWritable ? undefined : FAULTED_DECLARATION_REFUSAL}
              onChange={(e) => setRequirementShortId(id, e.target.value)}
            />
          </div>
        )}

        {isRequirement(eClass) && (
          <div className="field">
            <label htmlFor="properties-requirement-text">Requirement text</label>
            <textarea
              id="properties-requirement-text"
              data-testid="prop-text"
              value={attrString(el, 'text')}
              onChange={(e) => commitText(e.target.value)}
            />
            {noteRefusalNotice('text')}
          </div>
        )}

        {isRequirement(eClass) && (
          <div className="field">
            <label htmlFor="properties-subject">Subject</label>
            <CommitField
              id="properties-subject"
              key={`subject-${id}`}
              testid="prop-subject"
              value={subjectText}
              placeholder="name : Type"
              title="What the requirement is about, as name : Type — Enter applies; empty removes it"
              onCommit={(v) => setSubject(id, v)}
            />
          </div>
        )}

        {canCarryKind && (
          <div className="field">
            <label htmlFor="properties-kind">Kind</label>
            <select
              id="properties-kind"
              data-testid="prop-statement-kind"
              value={writtenKind ?? ''}
              title="What this statement is for. Only a requirement counts towards coverage."
              onChange={(e) =>
                setStatementKind(id, (e.target.value || null) as StatementKind | null)
              }
            >
              {/* The way back out: it takes the keyword OFF, which for a part
                  or a package means the element makes no statement of its own,
                  and for a requirement means the metaclass answers again. It is
                  also the state an untagged element is IN, so it is labelled
                  with what the element then reads as rather than left to look
                  like nothing — and never with the bare word `requirement`,
                  which would put two options in the list saying the same word
                  and meaning different things. */}
              <option value="">{untaggedStatementKindLabel(effectiveKind)}</option>
              {STATEMENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>
        )}

        {canCarryKind && (
          <div className="field">
            <label htmlFor="properties-tags">Tags</label>
            <CommitField
              id="properties-tags"
              key={`tags-${id}`}
              testid="prop-tags"
              value={tagsText}
              // Says the field is empty: an example alone, greyed, read as this element's tags.
              placeholder="none — e.g. #Hazard"
              title="The #Tag keywords written on this element — Enter applies"
              onCommit={(v) => setTags(id, v)}
            />
          </div>
        )}

        {isRequirement(eClass) && (
          <div className="properties-facets" data-testid="prop-req-attrs">
            <div className="panel-title">Requirement attributes</div>
            {RM_FACETS.map((key) => {
              const values = RM_ENUM_VALUES[key];
              const value = requirementFacets[key] ?? '';
              return (
                <div className="field" key={key}>
                  <label htmlFor={`properties-rm-${key}`}>{facetLabel(key)}</label>
                  {values ? (
                    <select
                      id={`properties-rm-${key}`}
                      data-testid={`prop-rm-${key}`}
                      value={value}
                      disabled={!facetsWritable}
                      title={facetsWritable ? undefined : FAULTED_DECLARATION_REFUSAL}
                      onChange={(e) => setRequirementAttr(id, key, e.target.value || null)}
                    >
                      <option value="">(unset)</option>
                      {values.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={`properties-rm-${key}`}
                      data-testid={`prop-rm-${key}`}
                      // Committed on blur, not on every keystroke: each write is
                      // one undo step, and a step per character would bury the
                      // edit before it in a 50-deep stack.
                      defaultValue={value}
                      disabled={!facetsWritable}
                      title={facetsWritable ? undefined : FAULTED_DECLARATION_REFUSAL}
                      key={`${id}:${key}:${value}`}
                      onBlur={(e) => {
                        const next = e.currentTarget.value.trim();
                        if (next !== value) setRequirementAttr(id, key, next || null);
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {isTransition && (
          <>
            <div className="field">
              <label htmlFor="properties-trigger">Trigger</label>
              <input
                id="properties-trigger"
                data-testid="prop-trigger"
                value={attrString(el, 'trigger')}
                onChange={(e) => setAttrOrClear('trigger', e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="properties-guard">Guard</label>
              <input
                id="properties-guard"
                data-testid="prop-guard"
                value={attrString(el, 'guard')}
                onChange={(e) => setAttrOrClear('guard', e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="properties-effect">Effect</label>
              <input
                id="properties-effect"
                data-testid="prop-effect"
                value={attrString(el, 'effect')}
                onChange={(e) => setAttrOrClear('effect', e.target.value)}
              />
            </div>
          </>
        )}

        <div className="field">
          <label htmlFor="properties-documentation">Documentation</label>
          <textarea
            id="properties-documentation"
            data-testid="prop-doc"
            value={docBody}
            readOnly={docReadOnly}
            title={docReadOnly ? LIBRARY_DOC_READ_ONLY : undefined}
            onChange={(e) => commitDoc(e.target.value)}
          />
          {noteRefusalNotice('doc')}
        </div>

        {(types.length > 0 || specializations.length > 0 || connections.length > 0) && (
          <div className="properties-relations">
            <div className="panel-title">Relationships</div>

            {types.length > 0 && (
              <div className="field">
                <label>Types</label>
                <ul className="rel-list">
                  {types.map((t) => (
                    <li key={t.id}>{refLabel(t)}</li>
                  ))}
                </ul>
              </div>
            )}

            {specializations.length > 0 && (
              <div className="field">
                <label>Specializations</label>
                <ul className="rel-list">
                  {specializations.map((s) => (
                    <li key={s.id}>
                      «{TEXTUAL_KEYWORD[s.eClass] ?? s.eClass}» →{' '}
                      {(s.target ?? [])
                        .map((tid) => {
                          const t = model.get(tid);
                          return t ? refLabel(t) : tid;
                        })
                        .join(', ')}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {connections.length > 0 && (
              <div className="field">
                <label>Connections</label>
                <ul className="rel-list">
                  {connections.map((c) => {
                    const srcs = (c.source ?? []).map((s) => model.get(s));
                    const tgts = (c.target ?? []).map((t) => model.get(t));
                    const fmt = (recs: (ElementRecord | undefined)[]) =>
                      recs.map((r) => (r ? refLabel(r) : '?')).join(', ');
                    return (
                      <li key={c.id}>
                        «{c.eClass}» {fmt(srcs)} → {fmt(tgts)}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}

        {el && metrics && (
          <div className="properties-relations" data-testid="prop-metrics">
            <div className="panel-title">Metrics</div>
            <div className="metrics-grid">
              <span>Children</span>
              <span data-testid="metric-children">{metrics.children}</span>
              <span>Descendants</span>
              <span data-testid="metric-descendants">
                {metrics.descendants}
                {metrics.capped ? '+' : ''}
              </span>
              <span>References out</span>
              <span data-testid="metric-fanout">{metrics.fanOut}</span>
              <span>Referenced by</span>
              <span data-testid="metric-fanin">{usedBy.length}</span>
              {prScore !== undefined && (
                <>
                  <span title="PageRank centrality within the user model (whole-graph); higher = more central">
                    Centrality
                  </span>
                  <span data-testid="metric-pagerank">
                    {prScore.toFixed(4)}
                    {prRank !== undefined && (
                      <span className="metric-note"> · #{prRank} of {centrality.nodeCount}</span>
                    )}
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {el && (
          <div className="properties-relations" data-testid="prop-evidence">
            <div className="panel-title">Evidence</div>
            <span
              className="evidence-chip"
              data-testid="prop-evidence-chip"
              data-status={evidence?.status ?? 'none'}
              title={evidence?.detail ?? 'Nothing has been recorded about this element.'}
            >
              {evidence?.status ?? 'none'}
            </span>
            {/* The CLAIM word, verbatim. Never the `verdict` facet: a facet is
                three-valued and cannot tell a proof from a point evaluation,
                and displaying one where the other belongs is exactly the
                upgrade the plan forbids. */}
            {evidence?.claim !== undefined && (
              <span className="evidence-claim" data-testid="prop-evidence-claim">
                {' '}
                {evidence.claim}
              </span>
            )}
            {evidence?.status === 'stale' && evidence.slice.length > 0 && (
              <div className="evidence-slice" data-testid="prop-evidence-slice">
                re-read: {evidence.slice.join(', ')}
              </div>
            )}
            <div className="evidence-terminal" data-testid="prop-evidence-terminal">
              {proveInTerminalHint(VERIFY_COMMAND)}
            </div>
          </div>
        )}

        {el && keywords.length > 0 && (
          <div className="properties-relations" data-testid="prop-keywords">
            <div className="panel-title">Keywords ({keywords.length})</div>
            <ul className="rel-list">
              {keywords.map((use, i) => (
                <li key={`${use.keyword}-${i}`} data-testid="prop-keyword-item">
                  <code>#{use.keyword}</code>{' '}
                  <span className="rel-note" data-testid="prop-keyword-reading">
                    {keywordReading(use)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="properties-relations" data-testid="prop-used-by">
          <div className="panel-title">Used by ({usedBy.length})</div>
          {usedBy.length > 0 ? (
            <ul className="rel-list">
              {/* Cap the rendered list: a widely-referenced element (e.g. a base
                  type) can have hundreds/thousands of referencers, and one DOM
                  node each would blow up the render. The count above stays exact. */}
              {usedBy.slice(0, MAX_USED_BY).map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    className="rel-list-link"
                    data-testid="prop-used-by-item"
                    title={u.qualifiedName || u.eClass}
                    onClick={() => select(u.id)}
                  >
                    {u.declaredName || `«${u.eClass}»`}
                  </button>
                </li>
              ))}
              {usedBy.length > MAX_USED_BY && (
                <li className="rel-empty">…and {usedBy.length - MAX_USED_BY} more</li>
              )}
            </ul>
          ) : (
            <div className="rel-empty">Not referenced by any element.</div>
          )}
          {notFollowed.length > 0 && (
            <div className="rel-empty" data-testid="prop-used-by-open">
              Not complete: this tool finds nothing by {notFollowed.slice(0, 3).map((n) => `\`${n.name}\` in ${n.in.qualifiedName}`).join(', ')}
              {notFollowed.length > 3 && ` and ${notFollowed.length - 3} more`}, which may mean this element.
            </div>
          )}
        </div>

        {el && (
          <div className="properties-relations" data-testid="prop-impact">
            <button
              type="button"
              className="prop-impact-toggle"
              data-testid="prop-impact-toggle"
              aria-expanded={showImpact}
              onClick={() => setShowImpact((v) => !v)}
            >
              <span aria-hidden="true">{showImpact ? '▾' : '▸'}</span> Impact graph
            </button>
            {showImpact && (
              <ImpactGraph model={model} focusId={el.id} rev={rev} onSelect={select} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default Properties;
