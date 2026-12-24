/**
 * buildGrid — project a {@link Model} into a tabular {@link GridModel} (grid view).
 *
 * The grid view is the SysML v2 *table/grid* rendering (docs/02 §4): every
 * in-scope element becomes a **row**, and a fixed set of computed properties —
 * name, metaclass, type, multiplicity, value, redefines, doc — become the
 * **columns**. It complements the graphical views for bulk inspection/editing of
 * element properties. Rows are the in-scope, non-relationship, non-library
 * elements (optionally filtered by metaclass); cells are derived from each
 * element's `declaredName`/`eClass`/`attrs` and its resolved types/redefinitions.
 */

import type { ElementId, ElementRecord } from '@core/index';
import { Model, isAnnotation, isRelationship } from '@core/index';
import { effectiveNameOf } from '@semantics/inheritance';
import { unitLexeme } from '@text/serializer';
import type { GridModel } from './types';

/* ─────────────────────────────── helpers ───────────────────────────────── */

/** Best human label for an element. */
function labelOf(el: ElementRecord): string {
  return el.declaredName ?? el.declaredShortName ?? el.eClass;
}

/** Stringify an attribute value for a cell (empty string when absent). */
function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/**
 * The value cell, `[default] [:=] value [unit]`. A `default` value reads `default 1.2`, never the bare `1.2` a
 * bound (`=`) value shows: a redefinition or an asserted equation overrides the one and not the other, so a reader
 * (the CLI's `elements`, the in-process workflow) that cannot tell them apart would take a default for a fixed
 * number. An initial value (`:=`, the state a feature starts in, not a binding) reads `:= 4` (`default := 3`), and a
 * unit follows the number as `7 [kg]`, spelled as the text writes it (`['W⋅h']` when the grammar cannot read it bare). A reader that parses the bare form gets no number
 * from a prefixed or a unit-carrying cell; what it then does is its own (the mbse-workflow readers must change, TODO
 * residual of small-defaults S1, before their SYSPROSE_REF moves past this change).
 */
export function valueCell(el: ElementRecord): string {
  const v = str(el.attrs.value);
  if (v === '') return '';
  const unit = typeof el.attrs.unit === 'string' && el.attrs.unit !== '' ? ` [${unitLexeme(el.attrs.unit)}]` : '';
  const operator = [el.attrs.defaultValue === true ? 'default' : '', el.attrs.initialValue === true ? ':=' : '']
    .filter((x) => x !== '')
    .join(' ');
  return `${operator === '' ? '' : `${operator} `}${v}${unit}`;
}

/** Whether a value cell starts with an operator word (`default`, `:=`), so a listing prints it without `=`. */
export function valueCellHasOperator(el: ElementRecord): boolean {
  return el.attrs.defaultValue === true || el.attrs.initialValue === true;
}

/** The fixed column set of the grid view (a sensible subset per element). */
const GRID_COLUMNS: { key: string; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'metaclass', label: 'Metaclass' },
  { key: 'type', label: 'Type' },
  { key: 'multiplicity', label: 'Multiplicity' },
  { key: 'value', label: 'Value' },
  { key: 'redefines', label: 'Redefines' },
  { key: 'doc', label: 'Doc' },
];

/** The types a feature is typed by / specialises, as a display string. */
function typeCell(model: Model, el: ElementRecord): string {
  const types = model.typesInBindOrder(el.id).map((t) => labelOf(t));
  if (types.length) return types.join(', ');
  // Fall back to the plain `attrs.type` string the factory/parser records.
  return str(el.attrs.type);
}

/**
 * Elements this element redefines, as a display string. A target that declares no name (`attribute :>> M` over Q2's
 * unnamed `:>> M default = 2.0`, which a usage's `:>> M` redefines) is shown by the name it is known by.
 */
function redefinesCell(model: Model, el: ElementRecord): string {
  const targets = model
    .relationshipsFrom(el.id)
    .filter((r) => r.eClass === 'Redefinition')
    .flatMap((r) => (r.target ?? []).map((t) => model.get(t)).filter(Boolean) as ElementRecord[])
    .map((t) => (t.declaredName === undefined && t.declaredShortName === undefined ? effectiveNameOf(model, t) : undefined) ?? labelOf(t));
  return targets.join(', ');
}

/** Documentation text for an element (a Documentation/Comment child, or attrs). */
function docCell(model: Model, el: ElementRecord): string {
  for (const child of model.children(el.id)) {
    if (child.eClass === 'Documentation' || child.eClass === 'Comment') {
      const body = str(child.attrs.body);
      if (body) return body;
    }
  }
  return str(el.attrs.text) || str(el.attrs.body);
}

/** Ids in scope: subtree of `rootId` (or whole model), excluding library elements. */
function scopeIds(model: Model, rootId?: ElementId, excludeLibrary = true): Set<ElementId> {
  const ids = rootId
    ? new Set<ElementId>([rootId, ...model.descendants(rootId).map((d) => d.id)])
    : new Set<ElementId>(model.all().map((e) => e.id));
  if (excludeLibrary) {
    for (const id of ids) {
      if (model.get(id)?.attrs.isLibrary === true) ids.delete(id);
    }
  }
  return ids;
}

/* ─────────────────────────────── builder ───────────────────────────────── */

/** Options controlling a {@link buildGrid} projection. */
export interface BuildGridOptions {
  /** Restrict rows to these metaclasses (`eClass`). Omit for all node kinds. */
  kinds?: string[];
  /** Scope the grid to the subtree rooted at this element. */
  rootId?: ElementId;
  /** Exclude bundled standard-library elements (`attrs.isLibrary`). Default `true`. */
  excludeLibrary?: boolean;
}

/**
 * Build the {@link GridModel} for `model`: one row per in-scope element that is
 * a node (not a relationship) and — unless `opts.kinds` is given — of any
 * metaclass, with the fixed {@link GRID_COLUMNS}. Row order follows model
 * declaration order. Library elements are excluded by default.
 */
export function buildGrid(model: Model, opts: BuildGridOptions = {}): GridModel {
  const scope = scopeIds(model, opts.rootId, opts.excludeLibrary ?? true);
  const kindFilter = opts.kinds ? new Set(opts.kinds) : undefined;

  const rows: GridModel['rows'] = [];
  for (const el of model.all()) {
    if (!scope.has(el.id)) continue;
    // Rows are model *elements* — skip relationships and annotation/doc nodes
    // (their content surfaces in the `doc` column of the element they annotate).
    if (isRelationship(el.eClass) || isAnnotation(el.eClass)) continue;
    if (kindFilter && !kindFilter.has(el.eClass)) continue;
    rows.push({
      id: el.id,
      label: labelOf(el),
      cells: {
        name: el.declaredName ?? el.declaredShortName ?? '',
        metaclass: el.eClass,
        type: typeCell(model, el),
        multiplicity: str(el.attrs.multiplicity),
        value: valueCell(el),
        redefines: redefinesCell(model, el),
        doc: docCell(model, el),
      },
    });
  }

  return { columns: GRID_COLUMNS.map((c) => ({ ...c })), rows };
}
