/**
 * BottomPanel — the tabbed bottom area.
 *
 *  (1) Checks   — what each verification check last said, from the palette's
 *      Checks section; click a row to select the element it names. A result
 *      from before the last edit is labelled stale, never shown as current. A
 *      check still running in the background is listed at once, as checking
 *      the load or as running: the tab comes forward at the click, so it is
 *      where the answer will be.
 *  (2) Problems — lists {@link useAppStore.diagnostics}; click a row to select
 *      the offending element. Each row says which class it is of (language,
 *      method, design, tool), and a filter by class narrows the list.
 *  (2) Text     — embeds the {@link TextEditor}.
 *  (3) API      — a console over the data-analysis / automation SDK: run a JSON
 *      {@link Query} (`store.runQuery`) and render the result as a table, plus
 *      one-click analytics (model metrics, requirement satisfaction, where-used
 *      on the current selection). `window.sysml` is the same live SDK.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { mergeLoads, useAppStore } from '../store';
import type { ElementRecord } from '../../core/index';
import type { ProjectedRow } from '../../api/query';

/** Narrow a query-result row: full {@link ElementRecord} vs `select`-projected row. */
function isFullQueryElement(el: ElementRecord | ProjectedRow): el is ElementRecord {
  return typeof el.id === 'string';
}
import { TextEditor } from './TextEditor';
import { runningVerdict, useChecksStore, verdictOf, VERDICT_LABEL } from './checks-store';
import { CHECKS } from '../checks';
import { BehaviourReport } from './BehaviourReport';
import { SimulationTab } from './SimulationTab';
import {
  modelMetrics,
  requirementSatisfaction,
  whereUsed,
  type MergeConflict,
  type MergeStrategy,
  type Query,
} from '@api/index';
import { concernsOf, CONCERNS, SEVERITY_ORDER, type Concern, type Diagnostic } from '@validation/index';
import './panels.css';

type Tab = 'checks' | 'problems' | 'text' | 'api' | 'versions' | 'simulation';

/** A few illustrative canned queries to seed the console. */
const CANNED: Array<{ label: string; query: string }> = [
  { label: 'All elements', query: '{}' },
  {
    label: 'Named elements',
    query: JSON.stringify({ constraint: { property: 'name', operator: 'exists' } }, null, 2),
  },
  {
    label: 'Requirement definitions',
    query: JSON.stringify(
      { constraint: { property: '@type', operator: '=', value: 'RequirementDefinition' } },
      null,
      2,
    ),
  },
  {
    label: 'Part usages',
    query: JSON.stringify(
      { constraint: { property: '@type', operator: '=', value: 'PartUsage' } },
      null,
      2,
    ),
  },
];

/** Discriminated result of the last console action. */
type Output =
  | { kind: 'none' }
  | { kind: 'error'; text: string }
  | { kind: 'query' }
  | { kind: 'json'; title: string; data: unknown };

/* ──────────────────────────────── Checks ────────────────────────────────── */

/** What the checks said, most recent first, with their findings. */
function ChecksTab(): JSX.Element {
  const results = useChecksStore((s) => s.results);
  const running = useChecksStore((s) => s.running);
  const clear = useChecksStore((s) => s.clear);
  const rev = useAppStore((s) => s.rev);
  const model = useAppStore((s) => s.model);
  const select = useAppStore((s) => s.select);
  const setActiveView = useAppStore((s) => s.setActiveView);
  // A check running now is shown as running in place of what it said before: that
  // result describes a run the person has asked to replace, and comes back if the
  // new one is cancelled.
  const waiting = Object.entries(running).sort((a, b) => b[1].at - a[1].at);
  const entries = Object.entries(results)
    .filter(([id]) => running[id] === undefined)
    .sort((a, b) => b[1].at - a[1].at);

  if (entries.length === 0 && waiting.length === 0) {
    return (
      <div className="panel-empty" data-testid="checks-empty">
        No check has run yet. The palette's <b>Checks</b> section runs the one that fits the view you are on, and
        offers the same command for a terminal.
      </div>
    );
  }
  return (
    <div className="checks-tab" data-testid="checks-tab">
      <div className="checks-tab-head">
        <button type="button" data-testid="checks-clear" onClick={() => clear()} title="Forget these results">
          Clear
        </button>
      </div>
      {waiting.map(([id, run]) => {
        const spec = CHECKS.find((c) => c.id === id);
        const verdict = runningVerdict(run);
        return (
          <div className="checks-result" key={id} data-testid="checks-result" data-check={id} data-verdict={verdict}>
            <div className="checks-result-head">
              <span className="checks-result-label">{spec?.label ?? id}</span>
              <code>{id}</code>
              <span className={`palette-check-verdict is-${verdict}`}>{VERDICT_LABEL[verdict]}</span>
              <span className="checks-result-summary">
                {verdict === 'checking'
                  ? 'Checking that the model’s text loads, in the background — Cancel, in the palette, stops it.'
                  : 'Running in the background — Cancel, in the palette, stops it.'}
              </span>
            </div>
          </div>
        );
      })}
      {entries.map(([id, stored]) => {
        const spec = CHECKS.find((c) => c.id === id);
        const verdict = verdictOf(stored, rev);
        return (
          <div className="checks-result" key={id} data-testid="checks-result" data-check={id} data-verdict={verdict}>
            <div className="checks-result-head">
              <span className="checks-result-label">{spec?.label ?? id}</span>
              <code>{id}</code>
              <span className={`palette-check-verdict is-${verdict}`}>{VERDICT_LABEL[verdict]}</span>
              <span className="checks-result-summary">{stored.result.summary}</span>
            </div>
            {stored.result.rows.length > 0 && (
              <ul className="checks-rows">
                {stored.result.rows.map((row, i) => (
                  <li
                    key={i}
                    data-testid="checks-row"
                    data-code={row.code}
                    data-severity={row.severity}
                  >
                    <code className="checks-row-code">{row.code}</code>
                    {row.elementId ? (
                      <button
                        type="button"
                        className="checks-row-link"
                        data-testid="checks-row-select"
                        onClick={() => select(row.elementId ?? null)}
                        title="Select this element"
                      >
                        {row.message}
                      </button>
                    ) : (
                      <span>{row.message}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {stored.result.lines && (
              <BehaviourReport
                checkId={id}
                stored={stored}
                exists={(x) => model.get(x) !== undefined}
                onSelect={select}
                onStep={() => setActiveView('state')}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ─────────────────────────────── Problems ───────────────────────────────── */

/** What each class asks, as the user guide words it ("Well written, or well designed"). */
const CONCERN_QUESTION: Record<Concern, string> = {
  language: 'Is it well-formed SysML v2 / KerML?',
  method: 'Does it follow a way of modelling the language does not ask for?',
  design: 'Is what it describes as it should be?',
  tool: 'What does this tool not read, or not count?',
};

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/**
 * The findings, most severe first, each with its class (`src/validation/concerns.ts`).
 * The filter narrows what is LISTED and nothing else, and what it leaves out is
 * always said, errors by name: a filtered list must never read as a clean model.
 */
function ProblemsTab(props: {
  shown: ReadonlySet<Concern>;
  onShownChange: (shown: ReadonlySet<Concern>) => void;
}): JSX.Element {
  const { shown, onShownChange } = props;
  const diagnostics = useAppStore((s) => s.diagnostics);
  const select = useAppStore((s) => s.select);
  const firstToggle = useRef<HTMLButtonElement>(null);

  const rows = useMemo(() => {
    // Sorted out over the whole list, in its order: what the parser says after a
    // notation this tool does not read is about the tool too.
    const concerns = concernsOf(diagnostics);
    return diagnostics
      .map((d, i) => ({ d, concern: concerns[i] }))
      .sort((a, b) => SEVERITY_ORDER[a.d.severity] - SEVERITY_ORDER[b.d.severity]);
  }, [diagnostics]);

  const listed = rows.filter((r) => shown.has(r.concern));
  const hidden = rows.length - listed.length;
  const hiddenErrors = rows.filter((r) => !shown.has(r.concern) && r.d.severity === 'error');
  const hiddenErrorClasses = CONCERNS.filter((c) => hiddenErrors.some((r) => r.concern === c));

  const toggle = (c: Concern): void => {
    const next = new Set(shown);
    if (!next.delete(c)) next.add(c);
    onShownChange(next);
  };

  const icon = (sev: Diagnostic['severity']) => (sev === 'error' ? '✕' : sev === 'warning' ? '▲' : 'ⓘ');

  return (
    <div className="problems-list">
      <div className="problems-filter">
        <div className="problems-filter-group" role="group" aria-label="Show findings about">
          <span className="problems-filter-label" aria-hidden>
            About
          </span>
          {CONCERNS.map((c, i) => {
            const on = shown.has(c);
            const count = rows.filter((r) => r.concern === c).length;
            return (
              <button
                key={c}
                ref={i === 0 ? firstToggle : undefined}
                type="button"
                className="problems-filter-toggle"
                data-testid="problems-filter-toggle"
                data-concern={c}
                aria-pressed={on}
                aria-label={`${c} ${plural(count, 'finding')}`}
                title={`${CONCERN_QUESTION[c]} ${on ? 'Listed; click to hide.' : 'Hidden; click to list.'}`}
                onClick={() => toggle(c)}
              >
                <span className="problems-filter-mark" aria-hidden>
                  {on ? '✓' : ''}
                </span>
                {c} <span className="problems-filter-count">{count}</span>
              </button>
            );
          })}
        </div>
        {/* Always on the page, so that a screen reader hears it change. */}
        <span className="problems-hidden" role="status" data-testid="problems-hidden">
          {hidden > 0 && `${hidden} of ${plural(rows.length, 'finding')} hidden by the filter`}
          {hiddenErrors.length > 0 && ', '}
          {hiddenErrors.length > 0 && (
            <strong className="problems-hidden-errors" data-testid="problems-hidden-errors">
              including {plural(hiddenErrors.length, 'error')} ({hiddenErrorClasses.join(', ')})
            </strong>
          )}
        </span>
        {hidden > 0 && (
          <button
            type="button"
            className="problems-show-all"
            data-testid="problems-show-all"
            onClick={() => {
              onShownChange(new Set(CONCERNS));
              // This button leaves the page; focus left on <body> would let a
              // reflex Backspace delete the selected element.
              firstToggle.current?.focus();
            }}
          >
            Show all
          </button>
        )}
      </div>
      {rows.length === 0 && <div className="panel-empty">No problems detected.</div>}
      {rows.length > 0 && listed.length === 0 && (
        <div className="panel-empty" data-testid="problems-all-hidden">
          Nothing to list for this filter. The model has {plural(rows.length, 'finding')}, all hidden.
        </div>
      )}
      {listed.map(({ d, concern }) => (
        <div
          key={d.id}
          className="problem-row"
          data-testid="problem-row"
          data-elementid={d.elementId ?? ''}
          data-concern={concern}
          onClick={() => d.elementId && select(d.elementId)}
          title={d.elementId ? 'Select the related element' : undefined}
          // A row is reached and read by keyboard; the arrows go from row to row, Enter or the space bar selects.
          tabIndex={0}
          role={d.elementId ? 'button' : 'note'}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              const next = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
              if (next instanceof HTMLElement && next.classList.contains('problem-row')) next.focus();
            } else if ((e.key === 'Enter' || e.key === ' ') && d.elementId) select(d.elementId);
            else return;
            e.preventDefault();
          }}
        >
          <span className={`problem-sev ${d.severity}`}>
            {icon(d.severity)} {d.severity}
          </span>
          {d.producer && (
            <span className="problem-producer" data-testid="problem-producer">
              {d.producer}
            </span>
          )}
          <span className="problem-msg">{d.message}</span>
          <span className="problem-rule">{d.ruleId}</span>
          <span className="problem-concern" data-testid="problem-concern" title={CONCERN_QUESTION[concern]}>
            {concern}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ───────────────────────────── API console ──────────────────────────────── */

function ApiTab(): JSX.Element {
  const model = useAppStore((s) => s.model);
  const api = useAppStore((s) => s.api);
  const rev = useAppStore((s) => s.rev);
  const selectionId = useAppStore((s) => s.selectionId);
  const runQuery = useAppStore((s) => s.runQuery);
  const queryResult = useAppStore((s) => s.queryResult);
  const select = useAppStore((s) => s.select);

  const [queryText, setQueryText] = useState(CANNED[0].query);
  const [output, setOutput] = useState<Output>({ kind: 'none' });
  // Version history over the live SDK's repository (seeded lazily on first read).
  const [commits, setCommits] = useState<string[]>(() => api.history().map((c) => c.id));

  const currentCommit = commits[commits.length - 1] ?? '';

  const onCommit = () => {
    const snap = api.commit(`Snapshot ${api.history().length}`);
    const ids = api.history().map((c) => c.id);
    setCommits(ids);
    setOutput({ kind: 'json', title: `Committed ${snap.id}`, data: { head: snap.id, history: ids } });
  };

  const onRun = () => {
    let query: Query;
    try {
      query = (queryText.trim() === '' ? {} : JSON.parse(queryText)) as Query;
    } catch (err) {
      setOutput({ kind: 'error', text: `Invalid JSON query: ${(err as Error).message}` });
      return;
    }
    try {
      runQuery(query);
      setOutput({ kind: 'query' });
    } catch (err) {
      setOutput({ kind: 'error', text: `Query failed: ${(err as Error).message}` });
    }
  };

  // Analytics run against the live model (rev keeps the deps honest).
  void rev;
  const onMetrics = () => setOutput({ kind: 'json', title: 'Model metrics', data: modelMetrics(model) });
  const onSatisfaction = () =>
    setOutput({ kind: 'json', title: 'Requirement satisfaction', data: requirementSatisfaction(model) });
  const onWhereUsed = () => {
    if (!selectionId) {
      setOutput({ kind: 'error', text: 'Where-used: select an element first.' });
      return;
    }
    setOutput({ kind: 'json', title: 'Where used', data: whereUsed(model, selectionId) });
  };

  return (
    <div className="api-console">
      <div className="api-console-hint">
        Live SDK on <code>window.sysml</code> — run a JSON query or one-click analytics below.
      </div>

      <div className="api-commit-bar" data-testid="api-commit-bar">
        <button data-testid="api-commit" onClick={onCommit} title="Snapshot the current model into the version history">
          Commit
        </button>
        <span>
          Current commit: <code data-testid="api-commit-id">{currentCommit || '(none)'}</code>
        </span>
        <span className="api-commit-list" data-testid="api-commit-list">
          {commits.join(', ')}
        </span>
      </div>

      <div className="api-console-row">
        <select
          aria-label="Canned queries"
          onChange={(e) => {
            const c = CANNED[Number(e.target.value)];
            if (c) setQueryText(c.query);
          }}
          value=""
        >
          <option value="" disabled>
            Canned queries…
          </option>
          {CANNED.map((c, i) => (
            <option key={c.label} value={i}>
              {c.label}
            </option>
          ))}
        </select>
        <button data-testid="api-run" onClick={onRun}>
          Run query
        </button>
        <button data-testid="api-metrics" onClick={onMetrics}>
          Metrics
        </button>
        <button data-testid="api-satisfaction" onClick={onSatisfaction}>
          Requirement satisfaction
        </button>
        <button data-testid="api-whereused" onClick={onWhereUsed}>
          Where-used (selection)
        </button>
      </div>

      <textarea
        className="api-query"
        data-testid="api-query"
        aria-label="Query, as JSON"
        spellCheck={false}
        value={queryText}
        onChange={(e) => setQueryText(e.target.value)}
        placeholder='{ "constraint": { "property": "@type", "operator": "=", "value": "PartUsage" } }'
      />

      <div className="api-results" data-testid="api-results">
        {output.kind === 'none' && <span className="panel-empty">No results yet.</span>}
        {output.kind === 'error' && <span className="api-error">{output.text}</span>}
        {output.kind === 'json' && (
          <>
            <div className="api-result-title">{output.title}</div>
            {JSON.stringify(output.data, null, 2)}
          </>
        )}
        {output.kind === 'query' &&
          (queryResult && queryResult.elements.length > 0 ? (
            <table className="api-table">
              <thead>
                <tr>
                  <th>id</th>
                  <th>type</th>
                  <th>name</th>
                  <th>qualifiedName</th>
                </tr>
              </thead>
              <tbody>
                {queryResult.elements.map((el) =>
                  isFullQueryElement(el) ? (
                    <tr key={el.id} onClick={() => select(el.id)} title="Select element">
                      <td>{el.id}</td>
                      <td>{el.eClass}</td>
                      <td>{el.declaredName ?? ''}</td>
                      <td>{model.qualifiedName(el.id)}</td>
                    </tr>
                  ) : (
                    // A `select`-projected row: not a live element — show the
                    // projection payload instead of an id-less empty row.
                    <tr key={JSON.stringify(el)}>
                      <td colSpan={4} className="api-projected-row">
                        {JSON.stringify(el)}
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          ) : (
            <span className="panel-empty">
              {queryResult
                ? `0 of ${queryResult.total} elements matched (commit ${queryResult.commitId}).`
                : 'No results yet.'}
            </span>
          ))}
      </div>
    </div>
  );
}

/* ─────────────────────────────── Versions ───────────────────────────────── */

/** Display name for a conflicting element (best-effort across the 3 sides). */
function conflictName(c: MergeConflict): string {
  const rec = c.target ?? c.source ?? c.base;
  return rec?.declaredName ?? rec?.eClass ?? c.id;
}

/** Which side of a merge conflict was kept in the produced snapshot. */
function conflictWinner(c: MergeConflict): string {
  return c.resolution === 'source' ? 'theirs (source) won' : 'ours (target) won';
}

function VersionsTab(): JSX.Element {
  const currentBranchId = useAppStore((s) => s.currentBranchId);
  const branches = useAppStore((s) => s.branches);
  const commits = useAppStore((s) => s.commits);
  const mergeResult = useAppStore((s) => s.mergeResult);
  const refreshVersions = useAppStore((s) => s.refreshVersions);
  const commitVersion = useAppStore((s) => s.commitVersion);
  const createBranchCmd = useAppStore((s) => s.createBranchCmd);
  const switchBranch = useAppStore((s) => s.switchBranch);
  const mergeBranchesCmd = useAppStore((s) => s.mergeBranchesCmd);
  // A switch, and a merge that resolves, load a branch head in place of the
  // working model: with work no save or commit holds — or unsaved changes to
  // an attached Google Drive file — the strip under the toolbar asks first. A
  // merge that meets conflicts (`manual`) loads nothing, and asks nothing.
  const driveGuard = useAppStore((s) => s.driveGuard);

  // Populate the branch/commit lists on first mount (seeds the repository).
  useEffect(() => {
    refreshVersions();
  }, [refreshVersions]);

  const [branchName, setBranchName] = useState('feature');
  const [mergeSource, setMergeSource] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [strategy, setStrategy] = useState<MergeStrategy>('manual');

  // Keep the merge selects pointing at real branches as the list changes.
  useEffect(() => {
    if (branches.length === 0) return;
    setMergeSource((cur) => (branches.some((b) => b.id === cur) ? cur : branches[0].id));
    setMergeTarget((cur) =>
      branches.some((b) => b.id === cur) ? cur : currentBranchId || branches[0].id,
    );
  }, [branches, currentBranchId]);

  const current = branches.find((b) => b.id === currentBranchId);

  return (
    <div className="versions-panel" data-testid="versions-panel" style={{ padding: 8, fontSize: 13 }}>
      <div
        className="versions-header"
        data-testid="version-current"
        style={{ marginBottom: 8 }}
      >
        Branch: <strong>{current?.name ?? '(none)'}</strong> @{' '}
        <code>{current?.headCommitId ?? '(none)'}</code>
      </div>

      <div
        className="versions-actions"
        style={{ display: 'flex', gap: 8, alignItems: 'center' }}
      >
        <button
          data-testid="version-commit-btn"
          onClick={() => commitVersion()}
          title="Snapshot the working model as a commit on the current branch"
        >
          Commit
        </button>
        <input
          data-testid="version-branch-name"
          className="version-branch-name"
          value={branchName}
          onChange={(e) => setBranchName(e.target.value)}
          placeholder="branch name"
          aria-label="New branch name"
        />
        <button
          data-testid="version-branch-new"
          onClick={() => branchName.trim() && createBranchCmd(branchName.trim())}
          title="Create a branch off the current head and switch to it"
        >
          New branch
        </button>
      </div>

      <div className="versions-columns" style={{ display: 'flex', gap: 16, marginTop: 8 }}>
        <div className="versions-col" style={{ flex: 1, minWidth: 0 }}>
          <div className="versions-col-title" style={{ fontWeight: 600, marginBottom: 4 }}>
            Branches
          </div>
          <div className="versions-list" style={{ maxHeight: 160, overflow: 'auto' }}>
            {branches.map((b) => (
              <div
                key={b.id}
                data-testid="version-branch"
                data-branchid={b.id}
                className={`version-branch-row ${b.id === currentBranchId ? 'is-active' : ''}`}
                onClick={() => driveGuard('Switch branch', 'dirty', () => switchBranch(b.id))}
                title="Switch to this branch (loads its head into the workspace)"
                style={{
                  cursor: 'pointer',
                  padding: '2px 4px',
                  fontWeight: b.id === currentBranchId ? 700 : 400,
                }}
              >
                <span className="vb-name">{b.name}</span>
                {b.id === currentBranchId && <span className="vb-current"> (current)</span>}
                <span className="vb-head"> @ {b.headCommitId}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="versions-col" style={{ flex: 1, minWidth: 0 }}>
          <div className="versions-col-title" style={{ fontWeight: 600, marginBottom: 4 }}>
            History ({current?.name ?? '—'})
          </div>
          <div className="versions-list" style={{ maxHeight: 160, overflow: 'auto' }}>
            {commits.map((c) => (
              <div key={c.id} data-testid="version-commit" className="version-commit-row">
                <code>{c.id}</code>
                <span className="vc-desc"> {c.description ?? ''}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="versions-merge" style={{ marginTop: 12 }}>
        <div className="versions-col-title" style={{ fontWeight: 600, marginBottom: 4 }}>
          Merge (3-way)
        </div>
        <div
          className="versions-merge-row"
          style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}
        >
          <label>
            Source (theirs)
            <select
              data-testid="version-merge-source"
              value={mergeSource}
              onChange={(e) => setMergeSource(e.target.value)}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Target (ours)
            <select
              data-testid="version-merge-target"
              value={mergeTarget}
              onChange={(e) => setMergeTarget(e.target.value)}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Strategy
            <select
              data-testid="version-merge-strategy"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as MergeStrategy)}
            >
              <option value="ours">ours</option>
              <option value="theirs">theirs</option>
              <option value="manual">manual</option>
            </select>
          </label>
          <button
            data-testid="version-merge-btn"
            onClick={() => {
              if (!mergeSource || !mergeTarget) return;
              const merge = (): void => mergeBranchesCmd(mergeSource, mergeTarget, strategy);
              if (mergeLoads(mergeSource, mergeTarget, strategy)) driveGuard('Merge', 'dirty', merge);
              else merge();
            }}
          >
            Merge
          </button>
        </div>

        {mergeResult && (
          <div
            className="versions-merge-result"
            data-testid="version-merge-box"
            style={{ marginTop: 8 }}
          >
            <div>
              Merge commit:{' '}
              <code data-testid="version-merge-result">{mergeResult.commitId ?? '(no commit)'}</code>
            </div>
            {mergeResult.conflicts.length === 0 ? (
              <div className="version-noconflict" data-testid="version-noconflict">
                No conflicts.
              </div>
            ) : (
              <div className="version-conflicts">
                <div className="version-conflicts-title">
                  {mergeResult.conflicts.length} conflict(s):
                </div>
                {mergeResult.conflicts.map((c) => (
                  <div key={c.id} data-testid="version-conflict" className="version-conflict-row">
                    <span className="vcf-el">
                      {conflictName(c)} <code>({c.id})</code>
                    </span>
                    <span className="vcf-kind">{c.kind}</span>
                    <span className="vcf-side">{conflictWinner(c)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ──────────────────────────────── Shell ─────────────────────────────────── */

export function BottomPanel(props: { collapsed?: boolean; onToggleCollapsed?: () => void } = {}): JSX.Element {
  const { collapsed = false, onToggleCollapsed } = props;
  const [tab, setTab] = useState<Tab>('problems');
  // Kept here, so that it outlives a look at another tab. Like the open tab and
  // the fold, it does not outlive a reload: every finding is listed again.
  const [shownConcerns, setShownConcerns] = useState<ReadonlySet<Concern>>(() => new Set(CONCERNS));
  const diagnostics = useAppStore((s) => s.diagnostics);
  const problemCount = diagnostics.length;
  // Check and Solve each replace the list wholesale, so the tab never holds
  // both producers' rows: the label is the plain count, and each row carries
  // its producer as a chip.
  const problemsLabel = problemCount === 0 ? 'Problems' : `Problems (${problemCount})`;

  const checkRuns = useChecksStore((s) => s.runs);
  const checkCount = useChecksStore((s) => Object.keys(s.results).length);
  // A run puts its results in front of the person who asked for them.
  useEffect(() => {
    if (checkRuns > 0) setTab('checks');
  }, [checkRuns]);

  const tabs: Array<{ id: Tab; testid: string; label: string }> = [
    { id: 'problems', testid: 'tab-problems', label: problemsLabel },
    { id: 'checks', testid: 'tab-checks', label: `Checks${checkCount ? ` (${checkCount})` : ''}` },
    { id: 'text', testid: 'tab-text', label: 'Text' },
    { id: 'api', testid: 'tab-api', label: 'API Console' },
    { id: 'simulation', testid: 'tab-simulation', label: 'Simulation' },
    { id: 'versions', testid: 'tab-versions', label: 'Versions' },
  ];

  return (
    <>
      <div className="bottom-tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            data-testid={t.testid}
            className={`bottom-tab ${tab === t.id ? 'is-active' : ''}`}
            onClick={() => {
              setTab(t.id);
              // A tab of a folded panel opens it on that tab.
              if (collapsed) onToggleCollapsed?.();
            }}
          >
            {t.label}
          </button>
        ))}
        {onToggleCollapsed && (
          <button
            className="bottom-collapse"
            data-testid="bottom-collapse"
            title={collapsed ? 'Show the panel' : 'Fold the panel down to its tabs, for more diagram'}
            aria-label={collapsed ? 'Show the panel' : 'Fold the panel'}
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
          >
            {collapsed ? '▴' : '▾'}
          </button>
        )}
      </div>
      <div className="bottom-content">
        {tab === 'problems' && <ProblemsTab shown={shownConcerns} onShownChange={setShownConcerns} />}
        {tab === 'checks' && <ChecksTab />}
        {tab === 'text' && <TextEditor />}
        {tab === 'api' && <ApiTab />}
        {tab === 'simulation' && <SimulationTab />}
        {tab === 'versions' && <VersionsTab />}
      </div>
    </>
  );
}

export default BottomPanel;
