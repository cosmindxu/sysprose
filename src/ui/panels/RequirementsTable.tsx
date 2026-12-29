/**
 * RequirementsTable — a requirements-tool-style requirements editor, natively
 * bound to the SysML v2 model (the 'requirements' view).
 *
 * MODEL-BACKED (like Explorer): it reads the live {@link Model} and subscribes to
 * `rev` so it re-derives its rows via {@link buildRequirementsTable} on every
 * mutation, and it edits the model IN PLACE through store commands (no
 * projection). Features:
 *  - editable ID / Name / Text cells (commit on blur/Enter, revert on Escape);
 *  - reference columns (Satisfied By / Verified By / Refined By / Traced To /
 *    Derived From) rendered as clickable chips of the related model elements —
 *    click a chip to select the target, ✕ to remove the link (deletes the
 *    backing relationship), + to add a link (picks an element → creates the
 *    relationship with source = element, target = requirement);
 *  - hierarchical requirements (outline numbers, indentation) with add-child;
 *  - facet cells (Kind, Status, Verdict, Risk, Priority, Criticality, Rationale,
 *    Source, Owner, Verification) — a drop-down where the key has a closed list,
 *    click-to-edit text where it does not, each write one undo step through
 *    `setRequirementAttr`. The Kind cell shows the kind WRITTEN on the row (an
 *    untagged row reads as `requirement` and its blank entry says so), and every
 *    facet cell is disabled, with the reason on it, on a row whose declaration
 *    could not be parsed — the one case where the write is refused;
 *  - add / delete requirement; row ↔ model selection sync.
 */

import { useMemo, useState } from 'react';
import { useAppStore } from '../store';
import { cancelAndFocusSave, commitAndFocusSave } from '../commands';
import { buildRequirementsTable } from '@diagram/index';
import type { ReqAttrColumn, ReqReference, ReqRefColumn, ReqRow } from '@diagram/index';
import { isAnnotation, isRelationship, type ElementId, type ElementRecord } from '@core/index';
import {
  FAULTED_DECLARATION_REFUSAL,
  UNWRITABLE_NOTE_BODY_REFUSAL,
  canCarryStatementKind,
  carriesItsOwnText,
  isWritableNoteBody,
  statementKindOf,
  untaggedStatementKindLabel,
  writtenStatementKind,
} from '@semantics/index';
import './panels.css';

/** An editable scalar column: which store write applies on commit. */
type ScalarKey = 'reqId' | 'name' | 'text';

/** What an unset facet cell shows — not `(id)`-style prose, so it stays narrow. */
const EMPTY_FACET = '—';

export function RequirementsTable(): JSX.Element {
  // Re-render on every model mutation; read the live model directly.
  const rev = useAppStore((s) => s.rev);
  const model = useAppStore((s) => s.model);
  const selectionId = useAppStore((s) => s.selectionId);
  const hoverId = useAppStore((s) => s.hoverId);

  const select = useAppStore((s) => s.select);
  const setHover = useAppStore((s) => s.setHover);
  const createElement = useAppStore((s) => s.createElement);
  const updateElement = useAppStore((s) => s.updateElement);
  const setAttr = useAppStore((s) => s.setAttr);
  const deleteElement = useAppStore((s) => s.deleteElement);
  const connect = useAppStore((s) => s.connect);
  const setRequirementAttr = useAppStore((s) => s.setRequirementAttr);
  const setRequirementShortId = useAppStore((s) => s.setRequirementShortId);

  // Which (row, column) scalar cell is being edited, and which (row, refColumn)
  // has its add-link picker open.
  const [editing, setEditing] = useState<{ id: ElementId; col: ScalarKey } | null>(null);
  const [picking, setPicking] = useState<{ id: ElementId; col: string } | null>(null);
  // Free-text facets edit the same way the scalar cells do — click, type,
  // commit on blur/Enter — but through a different store command, so they get
  // their own bit of state rather than a widened `col` that would have to be
  // narrowed again at every use.
  const [editingAttr, setEditingAttr] = useState<{ id: ElementId; key: string } | null>(null);
  // The row whose Text cell was last refused. The statement is written into a
  // note body, and the notation gives that note's terminator no escape, so a
  // value carrying it cannot be saved — the cell keeps the value the model
  // holds and this puts the reason beside it, the way a disabled facet control
  // carries `FAULTED_DECLARATION_REFUSAL` in its title.
  const [noteRefusal, setNoteRefusal] = useState<ElementId | null>(null);

  // ONCE PER REVISION, NOT ONCE PER RENDER. `buildRequirementsTable` takes the
  // canonical digest of the whole model for its Evidence column, and this panel
  // re-renders on hover and on every keystroke in an open cell — neither of
  // which can have changed what a row says. `rev` is the store's own "the model
  // moved" counter, so it is exactly the key under which the projection is
  // still valid, and it is what makes the README's "once per revision" true.
  // `rev` is not "unnecessary": the `Model` is mutated IN PLACE, so its
  // reference is stable across edits and `rev` is the only dependency that moves.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const table = useMemo(() => buildRequirementsTable(model), [model, rev]);

  /** Candidate elements a requirement may be linked to (non-library, non-relationship, non-annotation, not self). */
  function linkCandidates(reqId: ElementId): ElementRecord[] {
    return model
      .all()
      .filter(
        (e) =>
          e.id !== reqId &&
          e.attrs.isLibrary !== true &&
          !isRelationship(e.eClass) &&
          !isAnnotation(e.eClass) &&
          (e.declaredName || e.attrs.reqId),
      )
      .sort((a, b) => label(a).localeCompare(label(b)));
  }

  function label(el: ElementRecord): string {
    return (
      el.declaredName ?? el.declaredShortName ?? (el.attrs.reqId as string | undefined) ?? el.eClass
    );
  }

  /**
   * Remove ONE (element → requirement) link. A 1:1 relationship is deleted
   * outright; a multi-endpoint relationship (only reachable via JSON/API import)
   * has just this row's endpoint spliced out, so removing a chip on one
   * requirement's row never severs another row's link.
   */
  function unlinkReference(ref: ReqReference, reqRowId: ElementId): void {
    const rel = model.get(ref.relId);
    if (!rel) return;
    const src = rel.source ?? [];
    const tgt = rel.target ?? [];
    if (src.length <= 1 && tgt.length <= 1) deleteElement(ref.relId);
    else if (tgt.length > 1) updateElement(ref.relId, { target: tgt.filter((t) => t !== reqRowId) });
    else updateElement(ref.relId, { source: src.filter((s) => s !== ref.targetId) });
  }

  /**
   * Commit an edited scalar cell to the model — unless the file could not hold
   * it.
   *
   * The Text column writes the requirement statement, which is saved as a note
   * body. `setAttr` refuses an unwritable one as well, but a command that only
   * returns leaves the cell looking as though the edit took: asking here lets
   * the grid say what happened, exactly as the facet cells do for a faulted
   * declaration.
   *
   * The ID column writes the short name the FILE keeps, through its own
   * command. It used to go through `setAttr(id, 'reqId', …)`, the legacy slot
   * the serializer only falls back to — so the cell showed the new id, the
   * Text tab kept the old one, and reopening the file reverted the edit.
   */
  function commitScalar(id: ElementId, col: ScalarKey, raw: string): void {
    const value = col === 'text' ? raw : raw.trim();
    if (col === 'text' && !isWritableNoteBody(value)) {
      setNoteRefusal(id);
      setEditing(null);
      return;
    }
    if (col === 'name') updateElement(id, { declaredName: value || undefined });
    else if (col === 'reqId') setRequirementShortId(id, value);
    else setAttr(id, col, value);
    // The notice belongs to the attempt, not to the row: any accepted edit —
    // in this cell or the one beside it — means the author has moved on, and a
    // refusal left standing under a cell nobody objected to is a false report.
    setNoteRefusal(null);
    setEditing(null);
  }

  /** A default owner (package) for a new top-level requirement. */
  function defaultOwner(): ElementId | null {
    const firstReq = table.rows[0];
    if (firstReq) {
      const owner = model.get(firstReq.id)?.ownerId;
      if (owner) return owner;
    }
    const root = model.roots().find((r) => r.attrs.isLibrary !== true);
    return root?.id ?? null;
  }

  function addRequirement(ownerId: ElementId | null): void {
    // Auto-name so a reference link added before the user renames it still
    // serializes to parseable text (a relationship referencing an ANONYMOUS
    // element serializes as `«RequirementUsage»`, which corrupts the Text view).
    const id = createElement('RequirementUsage', ownerId, 'Requirement');
    select(id);
    setEditing({ id, col: 'name' });
  }

  /* ─────────────────────────── cell renderers ──────────────────────────── */

  /** Inner content of a scalar cell — the editor input while editing, else text. */
  function scalarContent(row: ReqRow, col: ScalarKey): JSX.Element {
    const value = col === 'reqId' ? row.reqId : col === 'name' ? row.name : row.text;
    const isEditing = editing?.id === row.id && editing.col === col;
    if (isEditing) {
      return (
        <input
          className="req-cell-input"
          data-testid="req-cell-input"
          aria-label="Value of this cell"
          autoFocus
          defaultValue={value}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => commitScalar(row.id, col, e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const box = e.currentTarget;
              commitAndFocusSave(box, () => box.blur());
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              cancelAndFocusSave(e.currentTarget, () => {
                setNoteRefusal(null); // the attempt was withdrawn, so its reason goes with it
                setEditing(null);
              });
            }
          }}
        />
      );
    }
    return (
      <>
        <span className={`req-cell-text${value ? '' : ' req-cell-empty'}`}>
          {col === 'name' && <span className="req-kw">«{shortKw(row.eClass)}»</span>}
          {value || placeholderFor(col)}
        </span>
        {col === 'text' && noteRefusal === row.id && (
          <div className="req-note-refusal" data-testid="req-note-refusal" role="alert">
            {UNWRITABLE_NOTE_BODY_REFUSAL}
          </div>
        )}
      </>
    );
  }

  /**
   * One facet cell.
   *
   * A closed list is a drop-down showing every value the write would accept
   * (plus a blank that clears it); free text is click-to-edit. Both go through
   * `setRequirementAttr`, which creates the metadata carrier on the first write
   * and removes it with the last value — the cell never has to know that.
   */
  function attrCell(row: ReqRow, column: ReqAttrColumn): JSX.Element {
    const el = model.get(row.id);
    const isKind = column.key === 'statementKind';
    // The Kind column writes a KEYWORD, the other nine write a metadata cell, so
    // they are refused by different predicates — ask each column its own.
    const writable = el
      ? isKind
        ? canCarryStatementKind(model, row.id)
        : carriesItsOwnText(model, row.id)
      : false;
    // The Kind cell shows what is WRITTEN, not what the row reads as. They
    // differ on an untagged requirement, and a cell showing the effective
    // answer makes both transitions unreachable: `—` is a no-op the store
    // returns from, and `requirement` fires no change event because the browser
    // already shows it. Every other facet is stored, so read = written there.
    const value = (isKind ? (writtenStatementKind(model, row.id) ?? '') : row.attrs[column.key]) ?? '';
    // One label for "nothing written here", shared with the Properties panel:
    // the blank entry is a real state, and on a requirement it must not read
    // `requirement` or the list holds the same word twice meaning two things.
    const blankLabel = isKind
      ? untaggedStatementKindLabel(statementKindOf(model, row.id))
      : EMPTY_FACET;
    const cellTitle = writable ? (isKind ? blankLabel : column.label) : FAULTED_DECLARATION_REFUSAL;
    if (column.values) {
      return (
        <select
          className="req-attr-select"
          data-testid="req-attr-select"
          aria-label="Value of this cell"
          data-col-key={column.key}
          value={value}
          disabled={!writable}
          title={cellTitle}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            e.stopPropagation();
            setRequirementAttr(row.id, column.key, e.currentTarget.value || null);
          }}
        >
          <option value="">{blankLabel}</option>
          {column.values.map((v: string) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      );
    }
    const isEditing = editingAttr?.id === row.id && editingAttr.key === column.key;
    if (isEditing) {
      return (
        <input
          className="req-cell-input"
          data-testid="req-attr-input"
          aria-label="Value of this cell"
          data-col-key={column.key}
          autoFocus
          defaultValue={value}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            // Only write when the value actually moved. Blurring a cell you
            // opened and left alone must not spend an undo step and throw the
            // redo stack away with it — the Properties control makes the same
            // comparison, and two controls doing one job must agree.
            const next = e.currentTarget.value.trim();
            if (next !== value) setRequirementAttr(row.id, column.key, next || null);
            setEditingAttr(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const box = e.currentTarget;
              commitAndFocusSave(box, () => box.blur());
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              cancelAndFocusSave(e.currentTarget, () => setEditingAttr(null));
            }
          }}
        />
      );
    }
    return (
      <span
        className={`req-cell-text req-attr-text${value ? '' : ' req-cell-empty'}${
          writable ? '' : ' req-attr-locked'
        }`}
        title={writable ? `${column.label} — click to edit` : FAULTED_DECLARATION_REFUSAL}
        onClick={(e) => {
          e.stopPropagation();
          if (writable) setEditingAttr({ id: row.id, key: column.key });
        }}
      >
        {value || EMPTY_FACET}
      </span>
    );
  }

  /**
   * The Evidence cell — read-only, and it never upgrades a claim.
   *
   * WHAT IT SHOWS AND WHY IN THAT ORDER. The status first, because the reader's
   * question is "can I still believe this"; the claim word second and verbatim,
   * because `holds-at-values` is not `proved` and the Verdict column beside
   * this one cannot tell them apart — its three values are the FACET. A cell
   * that printed the facet twice would render a point evaluation and a proof
   * identically, which is the display defect the plan names by hand.
   *
   * WHY THERE IS NO CONTROL HERE. No solver runs from this table: z3 WASM needs
   * `SharedArrayBuffer`, which needs COOP/COEP headers GitHub Pages cannot set
   * (the palette's Checks run it only on an isolated page). So the app reads
   * evidence and tells the reader the terminal command, and the tooltip on a
   * row with nothing recorded is that command.
   *
   * A STALE CHIP NAMES ITS SLICE. Not a link, because the slice is a SET of
   * elements and a table cell has one click: the tooltip lists the elements
   * whose change could have invalidated the record, which is what a reader has
   * to re-read. The digest is over the whole model, so nothing here can say
   * which of them actually moved, and the sentence says so rather than
   * implying an attribution the tool cannot make.
   */
  function evidenceCell(row: ReqRow): JSX.Element {
    const cell = row.evidence;
    const slice =
      cell.slice.length > 0 ? `\n\nIn this requirement’s slice: ${cell.slice.join(', ')}` : '';
    return (
      <span
        className={`req-evidence req-evidence-${cell.status}`}
        data-testid="req-evidence-chip"
        data-status={cell.status}
        data-claim={cell.claim ?? ''}
        title={`${cell.detail}${slice}`}
      >
        {cell.status === 'none' ? EMPTY_FACET : cell.status}
        {cell.claim !== null && <span className="req-evidence-claim"> · {cell.claim}</span>}
      </span>
    );
  }

  function referenceCell(row: ReqRow, column: ReqRefColumn): JSX.Element {
    const refs: ReqReference[] = row.refs[column.key] ?? [];
    const isPicking = picking?.id === row.id && picking.col === column.key;
    const kind = column.kinds[0];
    return (
      <div className="req-refcell" data-testid="req-refcell" data-col-key={column.key}>
        <div className="req-chips">
          {refs.map((r) => (
            <span
              key={r.relId + r.targetId}
              className="ref-chip"
              data-testid="req-ref-chip"
              data-rel-id={r.relId}
              data-target-id={r.targetId}
              title={`${r.eClass} — click to select, ✕ to remove`}
              onClick={(e) => {
                e.stopPropagation();
                select(r.targetId);
              }}
            >
              <span className="ref-chip-label">{r.label}</span>
              <button
                className="ref-chip-remove"
                data-testid="req-ref-remove"
                title="Remove link"
                onClick={(e) => {
                  e.stopPropagation();
                  unlinkReference(r, row.id);
                }}
              >
                ✕
              </button>
            </span>
          ))}
          {isPicking ? (
            <RefPicker
              placeholder={`Link ${column.label.toLowerCase()}…`}
              candidates={linkCandidates(row.id).map((c) => ({ id: c.id, text: `${label(c)} «${shortKw(c.eClass)}»` }))}
              onPick={(targetElId) => {
                connect(targetElId, row.id, kind); // source=element, target=requirement
                // connect() selects the new relationship; keep the requirement
                // row selected so its highlight doesn't vanish.
                select(row.id);
                setPicking(null);
              }}
              onCancel={() => setPicking(null)}
            />
          ) : (
            <button
              className="req-ref-add"
              data-testid="req-ref-add"
              title={`Add ${column.label}`}
              onClick={(e) => {
                e.stopPropagation();
                setPicking({ id: row.id, col: column.key });
              }}
            >
              +
            </button>
          )}
        </div>
      </div>
    );
  }

  /* ────────────────────────────── render ───────────────────────────────── */

  return (
    <div className="req-table-wrap" data-testid="requirements-table">
      <div className="req-toolbar">
        <button
          data-testid="req-add-row"
          className="req-ref-add"
          title="Add a top-level requirement"
          onClick={() => addRequirement(defaultOwner())}
        >
          + Requirement
        </button>
        <span className="req-count">{table.rows.length} requirement(s)</span>
      </div>

      {table.rows.length === 0 ? (
        <div className="req-empty">
          No requirements yet. Click <strong>+ Requirement</strong> to add one.
        </div>
      ) : (
        <div className="req-scroll" onMouseLeave={() => setHover(null)}>
          <table className="req-table">
            <thead>
              <tr>
                <th className="req-col-num">#</th>
                {table.scalarColumns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
                {table.refColumns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
                {table.attrColumns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
                {table.evidenceColumns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row) => (
                <tr
                  key={row.id}
                  data-testid="req-row"
                  data-element-id={row.id}
                  className={
                    row.id === selectionId
                      ? 'is-selected'
                      : row.id === hoverId
                        ? 'is-hover-linked'
                        : undefined
                  }
                  onClick={() => select(row.id)}
                  onMouseEnter={() => setHover(row.id)}
                >
                  <td className="req-col-num">{row.number}</td>
                  {table.scalarColumns.map((c) => {
                    const key = c.key as ScalarKey;
                    const isEditing = editing?.id === row.id && editing.col === key;
                    // The ID cell writes the short name the FILE keeps, and a
                    // requirement under a faulted declaration has no text of
                    // its own in that file — the writer refuses, so the cell is
                    // locked with the reason, like the facet cells beside it.
                    // The Name and Text cells stay live: their writers do not
                    // ask yet (a recorded limitation).
                    const locked = key === 'reqId' && !carriesItsOwnText(model, row.id);
                    return (
                      <td
                        key={c.key}
                        data-testid="req-cell"
                        data-col-key={c.key}
                        className={
                          isEditing ? undefined : locked ? 'req-attr-locked' : 'req-cell-editable'
                        }
                        title={
                          isEditing ? undefined : locked ? FAULTED_DECLARATION_REFUSAL : 'Click to edit'
                        }
                        style={c.key === 'name' ? { paddingLeft: 8 + row.depth * 16 } : undefined}
                        onClick={
                          isEditing || locked
                            ? undefined
                            : (e) => {
                                e.stopPropagation();
                                setEditing({ id: row.id, col: key });
                              }
                        }
                      >
                        {scalarContent(row, key)}
                      </td>
                    );
                  })}
                  {table.refColumns.map((c) => (
                    <td key={c.key}>{referenceCell(row, c)}</td>
                  ))}
                  {table.attrColumns.map((c) => (
                    <td key={c.key} data-testid="req-attr-cell" data-col-key={c.key}>
                      {attrCell(row, c)}
                    </td>
                  ))}
                  {table.evidenceColumns.map((c) => (
                    <td key={c.key} data-testid="req-evidence-cell" data-col-key={c.key}>
                      {evidenceCell(row)}
                    </td>
                  ))}
                  <td className="req-row-actions">
                    <button
                      data-testid="req-add-child"
                      title="Add nested requirement"
                      onClick={(e) => {
                        e.stopPropagation();
                        addRequirement(row.id);
                      }}
                    >
                      +
                    </button>
                    <button
                      className="req-del"
                      data-testid="req-delete"
                      title="Delete requirement"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteElement(row.id);
                      }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** A compact metaclass keyword for the chip/name hint. */
/**
 * Pick one element to link: type to narrow the list, then click one or press
 * Enter for the highlighted one; Escape or leaving the field cancels. Enter,
 * Escape and a click leave the focus on Save, as a table cell does. Typing
 * never links anything — the native <select> this replaces linked on its first
 * change, so typing "acknowledgeReports" to find it linked whatever began with
 * "a", and a model with hundreds of candidates was a long list to scroll.
 * Ctrl/Cmd+S commits a field by leaving it, which here would cancel: the box
 * is marked `data-blur-cancels`, and the key saves with the picker left open,
 * its query kept (`handlePageKey`).
 */
function RefPicker(props: {
  placeholder: string;
  candidates: { id: string; text: string }[];
  onPick: (id: string) => void;
  onCancel: () => void;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const q = query.trim().toLowerCase();
  const matches = (q ? props.candidates.filter((c) => c.text.toLowerCase().includes(q)) : props.candidates).slice(0, 12);
  const pick = (i: number): void => {
    const c = matches[i];
    if (c) props.onPick(c.id);
  };
  return (
    <span className="req-ref-picker-wrap" onClick={(e) => e.stopPropagation()}>
      <input
        className="req-ref-picker"
        data-testid="req-ref-picker"
        data-blur-cancels=""
        autoFocus
        placeholder={props.placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onBlur={props.onCancel}
        onKeyDown={(e) => {
          // The keys close the picker under the focus (a pick selects the row too): the
          // focus goes to Save, where the next Backspace deletes nothing. The blur cancels.
          if (e.key === 'Enter') commitAndFocusSave(e.currentTarget, () => pick(active));
          else if (e.key === 'Escape') cancelAndFocusSave(e.currentTarget, props.onCancel);
          else if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, matches.length - 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          else return;
          e.preventDefault();
        }}
      />
      <span className="req-ref-options" role="listbox">
        {matches.length === 0 && <span className="req-ref-none">No match</span>}
        {matches.map((c, i) => (
          <button
            key={c.id}
            type="button"
            role="option"
            aria-selected={i === active}
            className={`req-ref-option${i === active ? ' is-active' : ''}`}
            data-testid="req-ref-option"
            data-element-id={c.id}
            // mousedown, not click: the input's blur would close the list first.
            onMouseDown={(e) => {
              e.preventDefault();
              const input = e.currentTarget.closest('.req-ref-picker-wrap')?.querySelector('input');
              if (input) commitAndFocusSave(input, () => props.onPick(c.id));
              else props.onPick(c.id);
            }}
          >
            {c.text}
          </button>
        ))}
      </span>
    </span>
  );
}

function shortKw(eClass: string): string {
  return eClass.replace(/Definition$/, ' def').replace(/Usage$/, '');
}

function placeholderFor(col: ScalarKey): string {
  return col === 'reqId' ? '(id)' : col === 'name' ? '(unnamed)' : '(no text)';
}
