#!/usr/bin/env python3
"""Coverage — the reference universe of SysML v2 language areas, and how much of it
the tool measurably covers.

Phase 1 (this script) builds the **universe definition** and reports what is measured:

  coverage-universe.json  — rows from the normative clause inventory:
        KERML  the key abstract-syntax metaclasses (KerML 8.3)
        TXT    the textual-notation construct clauses (SysML v2 Part 1 §7)
        GRAPH  the standard view definitions and their graphical clauses (§8.2.3, §9.2.20)
        API    the REST service groups and their clauses (API and Services §7.2, §8.1.3)
        CON    the constraint/parametric classes (docs/CONSTRAINT-CLASSES.md)
  coverage.html           — the matrix page, two weighted headers and the denominators.

The clause inventory lives in `coverage-universe-source.json` (the adopted
2026 SysML v2 / KerML / API documents). Its `rows` are the matrix rows — the ids
the dashboard has always used, kept as the stable aliases so re-keying the
universe does not move the matrix — and its `clauses` name the normative clause
behind each row: a stable id, the clause number and the construct text. A row
with no normative clause is listed under `unclaused` with the reason; no clause
is invented. This replaced the earlier scraping of the illustrative tables in
`docs/02-omg-standard-reference.md` (§2.2 yielded 22 of the 26 metaclass rows).

States are only set where a document *measures* it:
  - CON rows: the class register's level (differential-tested / tested / experimental /
    fenced / unpinned) -> decided / partial / refused.
  - TXT rows: read / partial from a pinned probe under `scripts/todo-dashboard/probes/`,
    run on the four decision surfaces (`checkConstraints`, `checkConstraintsNumeric`,
    `verifyModel --engine literal` and `--engine smt`; `probes/run.ts` is the reporter).
    `read` = the construct reaches a row a surface decides and the evidence quotes the row
    and its sentence; `partial` = only some shapes reach a row, or the construct parses
    and is rendered/traced but no decision row reads it. The corpus weight is still the
    usage count, and corpus.test.ts still proves parse conformance; that is no longer the
    read claim (`measure_txt` holds every TXT row to a probe, and each probe to a file).
  - GRAPH rows: rendered = an E2E spec in `test/e2e/` asserts the view kind's panel
    (`measure_known` names the spec and the assertion).
  - API rows: decided = a conformance test in `test/conformance/` asserts the service
    group's endpoint contract (`measure_known` names the test and the endpoints). A group
    whose endpoints this build does not ship stays `unmeasured` (`measure_known` says why).
  - KERML rows: `unmeasured` (no test pins the metaclass itself).

The two headers, each reported under two weightings (CU-8):
  construct coverage = share of measured rows whose state is read/parsed/decided/rendered
  decision coverage  = share of measured CON rows the solver decides (level >= tested)

Each header shows a corpus/generator-weighted variant and an equal-weight variant, so no
single percentage hides the choice. The weighted variant counts each row's own weight:
corpus usage for a TXT row (the corpus models that use the construct), the class
register's `Rows` column for a CON row, and a floor of 1 where no count exists (API and
GRAPH rows have none, and a TXT construct no corpus model uses still counts once). The
register's `Rows` is a worklist row of the corpus, not a generator model count: no
per-class generator-sweep count is recorded anywhere in this repository, so the corpus
row count stands in for it. The equal-weight variant counts every measured row once.
Each row's weight and its source are named in the Weight column; `weight` itself is left
exactly as the corpus and the register set it.

They are deliberately NOT a single "percent of all SysML": the denominators are stated on the
page (rows defined, rows measured, rows unmeasured) and soundness is reported beside
them, never folded in. Soundness is a per-area count of open wrong-statement signals. Its
two inputs are the dashboard's FALSE tier (`ds_open.json`: open findings, each attributed
to the area of the coverage row id or class name it names) and the class register's `Table
rows against` (the differential-table rows a class has against its hand-computed answer,
counted in the constraint lane). The register's column is per class cell: the census
charges one row against to every class the row rests on, so a row resting on three classes
is three entries, and the page says so rather than reporting them as distinct findings. The
count sits beside each area's row count and never enters a percentage.

CU-9 adds the two things the snapshot lacked. Every measured row carries `evidence_links`:
the repo files its evidence names (the pinned probe for a TXT row, the E2E spec for a GRAPH
row, the conformance test for an API row, the class register for a CON row), checked to
exist so a renamed probe or spec fails the build instead of leaving a dead link. And
`coverage-history.json` records the per-merge trend: one entry per merge of the dashboard's
timeline (`timeline.json`), plus the commits after the timeline's last entry that changed the
coverage snapshot, read from git. Each entry records four numbers — measured rows, unmeasured
rows, decided classes and the open false count — from the snapshot committed at that commit.
A commit before the coverage page existed carries nulls, never zeros: a missing snapshot is
not zero coverage. The false count is a null too until CU-6, where the snapshot first recorded
the tier and the register halves as a measurement; before that it was a hard-coded stub, and
charting that 0 would read as a soundness regression when it is only the count becoming honest.
"""
import json
import os
import re
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
DOC = os.path.join(REPO, 'docs')
OUT_JSON = os.path.join(HERE, 'coverage-universe.json')
OUT_HTML = os.path.join(HERE, 'coverage.html')
OUT_HIST = os.path.join(HERE, 'coverage-history.json')
SOURCE = os.path.join(HERE, 'coverage-universe-source.json')
TIMELINE = os.path.join(HERE, 'timeline.json')
OPEN = os.path.join(HERE, 'ds_open.json')
SNAPSHOT = 'scripts/todo-dashboard/coverage-universe.json'
# The 637 corpus models the textual rows are weighted by; not kept in the repository. `SYSPROSE_CORPUS` names the folder.
CORPUS = os.environ.get('SYSPROSE_CORPUS', os.path.expanduser('~/Work/sysprose-soundness-artifacts/gate-tools/corpus'))


def read(p):
    return open(p, encoding='utf-8').read()


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def table_rows(text, start_marker, end_marker):
    """Pipe-table body rows between two markers (header/separator skipped)."""
    i = text.find(start_marker)
    j = text.find(end_marker, i + 1) if end_marker else -1
    body = text[i:j if j > 0 else len(text)]
    rows = []
    for line in body.split('\n'):
        line = line.strip()
        if not line.startswith('|'):
            continue
        cells = [c.strip() for c in line.strip('|').split('|')]
        if not cells or set(''.join(cells)) <= set('-: '):
            continue
        if cells[0].lower() in ('cell', 'view kind', 'metaclass', 'name'):
            continue
        rows.append(cells)
    return rows


def strip_md(s):
    return re.sub(r'\*\*(.*?)\*\*', r'\1', s).replace('`', '').strip()


def corpus_usage(keywords):
    """How many of the 637 corpus models contain one of the keywords."""
    if not os.path.isdir(CORPUS):
        raise SystemExit(f'coverage.corpus_usage: corpus directory not found: {CORPUS} '
                         '(every TXT weight would silently become 0)')
    files = [f for f in os.listdir(CORPUS) if f.endswith('.sysml')]
    hit = 0
    for f in files:
        try:
            t = read(os.path.join(CORPUS, f))
        except Exception:
            continue
        if any(k in t for k in keywords):
            hit += 1
    return hit, len(files)


def load_source():
    """Read and validate the normative clause inventory.

    `rows` are the matrix rows, keyed by the id the dashboard has always used
    (the stable alias). `clauses` attach normative clause ids to those rows.
    Every row needs at least one clause or an `unclaused` note; every referenced
    row must exist. A stale or duplicated entry is a hard error, so the universe
    cannot silently lose a clause or acquire an invented one.
    """
    src = json.load(open(SOURCE, encoding='utf-8'))
    by_id, order = {}, []
    for r in src.get('rows', []):
        if r['id'] in by_id:
            raise SystemExit(f'coverage.load_source: duplicate row id {r["id"]}')
        by_id[r['id']] = r
        order.append(r['id'])
    for r in src.get('rows', []):
        if r['area'] not in src.get('areas', []):
            raise SystemExit(f'coverage.load_source: row {r["id"]} has area {r["area"]!r} not in areas')
        if not r['id'].startswith(r['kind'] + ':'):
            raise SystemExit(f'coverage.load_source: row {r["id"]} does not match its kind {r["kind"]}')
    clauses_by_row, seen = {}, set()
    for c in src.get('clauses', []):
        if not c.get('clause', '').strip() or not c.get('construct', '').strip():
            raise SystemExit(f'coverage.load_source: clause {c.get("id")} has an empty clause or construct')
        if c['row'] not in by_id:
            raise SystemExit(f'coverage.load_source: clause {c["id"]} names no row: {c["row"]}')
        if c['id'] in seen:
            raise SystemExit(f'coverage.load_source: duplicate clause id {c["id"]}')
        seen.add(c['id'])
        clauses_by_row.setdefault(c['row'], []).append(c)
    unclaused = {}
    for u in src.get('unclaused', []):
        if u['row'] not in by_id:
            raise SystemExit(f'coverage.load_source: unclaused entry names no row: {u["row"]}')
        if u['row'] in unclaused:
            raise SystemExit(f'coverage.load_source: duplicate unclaused entry for {u["row"]}')
        if u['row'] in clauses_by_row:
            raise SystemExit(f'coverage.load_source: {u["row"]} has clauses and an unclaused note')
        unclaused[u['row']] = u['note']
    for g in src.get('gaps', []):
        if not (g.get('area') in src.get('areas', []) and g.get('clause') and g.get('title') and g.get('reason')):
            raise SystemExit(f'coverage.load_source: malformed gap entry: {g}')
    return src, by_id, order, clauses_by_row, unclaused


def append_note(row, extra):
    """Keep a source note (an `unclaused` reason) beside the mechanical one."""
    base = row['note'].rstrip(' ;.')
    row['note'] = f'{base}; {extra}' if base else extra


def load_false_tier():
    """The dashboard's FALSE tier: the open wrong-statement findings in `ds_open.json`.

    `datasets.py` writes one entry per open TODO.md item, with `severity` the class the
    dashboard's classifier gave it; `FALSE` is its name for a known wrong answer. The file
    is an input, not a source of truth: a missing or malformed one is a hard error, so the
    false counts cannot silently read 0.
    """
    if not os.path.exists(OPEN):
        raise SystemExit(f'coverage.load_false_tier: {OPEN} not found '
                         '(every FALSE-tier count would silently become 0)')
    try:
        entries = json.load(open(OPEN, encoding='utf-8'))
    except Exception as e:
        raise SystemExit(f'coverage.load_false_tier: cannot read {OPEN}: {e}')
    if not isinstance(entries, list):
        raise SystemExit(f'coverage.load_false_tier: {OPEN} is not a list of entries')
    return [e for e in entries if isinstance(e, dict) and e.get('severity') == 'FALSE']


DEFECTS = os.path.join(REPO, 'docs', 'constraint-class-defects.json')


def load_register_defects(rows):
    """The class register's open wrong-statement defects, attributed to their classes' area.

    `docs/constraint-class-defects.json` records the defects a class is capped by. One of
    kind `wrong-statement` is an open wrong answer even when the dashboard classes its TODO
    item below FALSE, and the class's "rows against" cell does not count it (it counts
    differential-table rows). It is a third input beside the FALSE tier and the register's
    entries, never merged into either. A missing or malformed file is a hard error.
    """
    if not os.path.exists(DEFECTS):
        raise SystemExit(f'coverage.load_register_defects: {DEFECTS} not found '
                         '(register wrong-statement defects would silently count 0)')
    try:
        defects = json.load(open(DEFECTS, encoding='utf-8')).get('defects')
    except Exception as e:
        raise SystemExit(f'coverage.load_register_defects: cannot read {DEFECTS}: {e}')
    if not isinstance(defects, list):
        raise SystemExit(f'coverage.load_register_defects: {DEFECTS} has no defects list')
    area_of_class = {r['name']: r['area'] for r in rows if r['kind'] == 'CON'}
    out = []
    for d in defects:
        if d.get('kind') != 'wrong-statement':
            continue
        areas = sorted({area_of_class[c] for c in d.get('classes', []) if c in area_of_class})
        out.append({'id': d['id'], 'areas': areas})
    return out


def areas_of_finding(finding, rows):
    """The coverage areas whose rows a FALSE-tier finding names.

    A row id (`TXT:parts-attributes`, `API:commits`) is distinctive; a CON class name
    (`bind-equality`, `fence/unsupported-operator`) is matched only as code in the title or
    as a word in the tag, so a short class name in passing prose does not attribute it. A finding that names no row
    is reported unattributed by its caller, never dropped into an area.
    """
    title, tag = finding.get('title', ''), finding.get('tag', '')
    text = f"{title} {tag}"
    areas = set()
    for r in rows:
        names = [r['id']]
        if r['kind'] == 'CON':
            names.append(r['name'])
        for n in names:
            if not n:
                continue
            if ':' in n:
                if re.search(re.escape(n), text):
                    areas.add(r['area'])
                continue
            # A CON class name is a common word (`units`, `ground`, `bool`): it names the class
            # only when written as code in the title or as a word in the tag, never in prose.
            word = r'(?<![A-Za-z0-9_/:-])' + re.escape(n) + r'(?![A-Za-z0-9_/:-])'
            if re.search('`' + re.escape(n) + '`', title) or re.search(word, tag):
                areas.add(r['area'])
    return areas


def apply_false_counts(rows):
    """Join the dashboard's FALSE tier with the class register's "Table rows against".

    Both inputs are open wrong-statement signals, and both are attributed to the area of
    the coverage rows they touch. A CON row carries the register's per-class count in
    `rows_against`. A FALSE-tier finding is counted once per area whose row it names; one
    that names no row is listed as unattributed so nothing is silently lost.

    The two inputs are not the same unit. A finding is one finding; the register's column
    is per class cell, and the census charges one differential-table row against to every
    class the row rests on, so a row resting on three classes is three entries. The return
    value keeps them apart (`by_area_tier`, `by_area_register`) and the page labels the
    register half as entries, never as distinct findings.
    """
    findings = load_false_tier()
    tier_by_area, register_by_area, register_by_class = {}, {}, {}
    for r in rows:
        tier_by_area.setdefault(r['area'], 0)
        if r.get('rows_against'):
            register_by_area[r['area']] = register_by_area.get(r['area'], 0) + r['rows_against']
            register_by_class[r['name']] = r['rows_against']
    defects = load_register_defects(rows)
    defects_by_area = {}
    for d in defects:
        for a in d['areas']:
            defects_by_area[a] = defects_by_area.get(a, 0) + 1
    touched, unattributed = {}, []
    for f in findings:
        areas = areas_of_finding(f, rows)
        if not areas:
            unattributed.append(f.get('id'))
            continue
        for a in sorted(areas):
            touched[a] = touched.get(a, 0) + 1
    for a, n in touched.items():
        tier_by_area[a] = tier_by_area.get(a, 0) + n
    # Sorted, because `areas_of_finding` returns a set: an unordered key order here would
    # make the written JSON depend on PYTHONHASHSEED and a regenerate-and-diff guard flaky.
    by_area = {a: tier_by_area.get(a, 0) + register_by_area.get(a, 0) + defects_by_area.get(a, 0)
               for a in sorted(set(tier_by_area) | set(register_by_area) | set(defects_by_area))}
    return {
        'by_area': by_area,
        'by_area_tier': tier_by_area,
        'by_area_register': register_by_area,
        'by_area_defects': defects_by_area,
        'defect_count': len(defects),
        'defect_ids': [d['id'] for d in defects],
        'defect_unattributed': [d['id'] for d in defects if not d['areas']],
        'tier_count': len(findings),
        'tier_ids': [f.get('id') for f in findings],
        'tier_unattributed': unattributed,
        'tier_touched': touched,
        'register_entries': sum(r.get('rows_against', 0) for r in rows),
        'register_by_area': register_by_area,
        'register_by_class': register_by_class,
    }


# What each row's weight counts. TXT is corpus usage (of the 637-model corpus); CON is
# the class register's counted worklist rows; API and GRAPH rows have no corpus or
# generator count, so they carry the floor of 1, the same weight as equal-weight.
WEIGHT_SOURCE = {'TXT': 'corpus usage', 'CON': 'counted rows', 'API': 'equal',
                 'GRAPH': 'equal', 'KERML': 'equal', 'VAR': 'equal', 'IF': 'equal',
                 'BD': 'equal', 'SM': 'equal'}


def weight_of(row):
    """The weight a measured row carries in the corpus/generator-weighted variant.

    A zero count keeps a floor of 1, as `max(1, weight)` did before CU-8, so a measured
    row never vanishes from the denominator (a TXT construct no corpus model uses counts
    once, not zero).
    """
    return max(1, row['weight'])


def apply_weights(rows):
    """Name each row's weight and its source, for the Weight column and the JSON.

    `weight` is left exactly as the corpus and the class register set it. `weight_used`
    is the weight the weighted variant counts (the floor at 1) and `weight_source` says
    what that weight counts. An unmeasured row is in no denominator, so it has neither.
    """
    for r in rows:
        if r['state'] == 'unmeasured':
            r['weight_used'] = None
            r['weight_source'] = 'unmeasured'
            continue
        r['weight_used'] = weight_of(r)
        if r['kind'] == 'TXT' and r['weight'] == 0:
            r['weight_source'] = 'floor (no corpus use)'
        else:
            r['weight_source'] = WEIGHT_SOURCE.get(r['kind'], 'equal')


def build_universe():
    src, by_id, order, clauses_by_row, unclaused = load_source()
    rows = []

    def add(row_id, area, kind, name, source, note=''):
        rows.append({'id': row_id, 'area': area, 'kind': kind, 'name': name,
                     'source': source, 'note': note, 'state': 'unmeasured',
                     'evidence': '', 'weight': 0, 'clause_ids': [], 'clauses': []})

    for row_id in order:
        spec = by_id[row_id]
        clauses = clauses_by_row.get(row_id, [])
        if not clauses and row_id not in unclaused:
            raise SystemExit(f'coverage: row {row_id} has no clause and no unclaused note')
        add(row_id, spec['area'], spec['kind'], spec['name'],
            '; '.join(c['clause'] for c in clauses), unclaused.get(row_id, ''))
        rows[-1]['clause_ids'] = [c['id'] for c in clauses]
        rows[-1]['clauses'] = [{'id': c['id'], 'clause': c['clause'], 'construct': c['construct']}
                               for c in clauses]
        if spec['kind'] == 'TXT':
            hit, total = corpus_usage(spec.get('keywords', []))
            rows[-1]['weight'] = hit
            append_note(rows[-1], f'used by {hit} of {total} corpus models; '
                                   f'parse conformance proven by corpus.test.ts')

    areas = list(src.get('areas', []))
    for area in areas:
        if area == 'Constraints & parametrics':
            continue
        if not any(r['area'] == area and r['clause_ids'] for r in rows):
            raise SystemExit(f'coverage: area {area!r} has no clause-numbered row')

    # Constraint/parametric classes (the class register — not a clause list)
    classes_doc = read(os.path.join(DOC, 'CONSTRAINT-CLASSES.md'))
    level_map = {'differential-tested': 'decided', 'tested': 'decided', 'experimental': 'partial',
                 'fenced': 'refused', 'unpinned': 'refused'}
    for cells in table_rows(classes_doc, '## The facts behind each level', '##'):
        name = strip_md(cells[0])
        level = strip_md(cells[-1])
        if not name or not re.match(r'^[a-z0-9][a-z0-9/_ -]*$', name):
            continue
        add(f'CON:{slug(name)}', 'Constraints & parametrics', 'CON', name,
            'docs/CONSTRAINT-CLASSES.md (class register)')
        rows[-1]['state'] = level_map.get(level, 'partial')
        rows[-1]['evidence'] = f'class level `{level}`; counted facts: rows {cells[1] if len(cells) > 1 else "?"}'
        try:
            rows[-1]['weight'] = int(cells[1])
        except Exception:
            rows[-1]['weight'] = 0
        # The register's "Table rows against": differential-table rows this class has
        # against its hand-computed answer, charged once to every class a row rests on.
        # It belongs to the CON area (the constraint lane). A fence carries "—", hence 0.
        try:
            rows[-1]['rows_against'] = int(cells[6]) if len(cells) > 6 else 0
        except Exception:
            rows[-1]['rows_against'] = 0
    if 'Constraints & parametrics' not in areas:
        areas.append('Constraints & parametrics')

    # Area notes from the conformance scorecard (recorded beside the states)
    notes = {
        'KerML kernel': 'the 26 metaclass rows are the KerML 8.3 abstract-syntax metaclasses this tool '
                        'stands on; where SysML v2 Part 1 §7 defines the same construct, its textual clause '
                        'is attached beside the KerML clause (and one row, ItemFlow, cites KerML Flow beside SysML 7.16.2). The four annotation primitives the earlier 02 §2.2 '
                        'extraction dropped are rows here (8.3.2.3.3–8.3.2.3.6). No test pins a metaclass '
                        'itself, so the rows stay unmeasured (CU-4 is their probe)',
        'Textual notation': 'each TXT row is read or partial from a pinned probe under '
                            'scripts/todo-dashboard/probes/ (reported by probes/run.ts over the four '
                            'decision surfaces); a construct that files no row, or only a structural read, '
                            'says so and is partial, never read',
        'Graphical notation': 'the 11 view rows cover 11 of the app\'s 17 views; each is rendered where '
                              'an E2E spec asserts its panel (test/e2e/), and each cites a SysML v2 Part 1 '
                              'Standard View Definition (9.2.20) and/or a graphical clause (8.2.3) where '
                              'one exists',
        'Variability': 'one row per variation construct (SysML v2 Part 1 7.6.7), probed again by the 2026-12-21 adversarial audit (test/unit/fv-coverage-audit.test.ts: configurations through a subtype, a definition, nesting or subsetting are judged); a row is decided where a test or a probe shows a wrong selection or a broken configuration answered, and refused where the tool itself reports what it does not read (a coded diagnostic naming the reason), never a refusal written only here',
        'Interfaces': 'ports, connections, bindings, successions, interfaces, flows and allocations (7.12 to 7.16), probed again by the 2026-12-21 adversarial audit (fv-coverage-audit.test.ts); every row is decided or refused, and a refused row names the coded diagnostic or no-verdict line the tool prints for the shape it does not read',
        'Block diagrams (structure)': 'probed again by the 2026-12-21 adversarial audit (fv-coverage-audit.test.ts: usage-only keywords on a definition, enumeration bodies, inherited name conflicts, specialisation target kinds, redefined values); the structural constructs the validation rules read (parts, attributes, items, references, multiplicity, specialisation, subsetting, redefinition, values, enumerations, units, individuals, time slices); every row is decided or refused with its reason',
        'State machines': 'states, transitions, triggers, guards, effects, parallel and composite states, exhibit and specialisation (7.18), probed again by the 2026-12-21 adversarial audit (a typed composite substate, a shadowed attribute and a non-state target refuse the walk with the reason); refused shapes (`accept at`, `accept when`, `do send`) are refused by a coded diagnostic and refuse the walk, and a body send the walk does not deliver is said on the machine\'s `sends:` line',
        'API & services': 'the service groups are decided where the API conformance tests assert '
                          'their contracts (CONFORMANCE §3); the "Other" group\'s POST /transform '
                          'and /validate are not shipped here and have no clause in the API and Services '
                          'specification, so it stays unmeasured; the OSLC PSM has its own suite '
                          '(CONFORMANCE §4, test/conformance/oslc-conformance.test.ts)',
    }
    data = {'meta': {'generated': '', 'sources': ['scripts/todo-dashboard/coverage-universe-source.json', 'docs/CONFORMANCE.md',
                                                    'docs/CONSTRAINT-CLASSES.md', 'scripts/todo-dashboard/ds_open.json (the dashboard\'s FALSE tier)',
                                                    'corpus (637 models)',
                                                    'test/conformance/', 'test/e2e/', 'scripts/todo-dashboard/probes/',
                                                    'scripts/todo-dashboard/timeline.json (the merge list)',
                                                    'scripts/todo-dashboard/coverage-history.json'],
                     'standards': src.get('standards', []),
                     'areas': areas, 'notes': notes, 'gaps': src.get('gaps', [])},
            'rows': rows}
    measure_txt(rows)
    measure_known(rows)
    measure_matrix(rows)
    apply_evidence_links(rows)
    apply_weights(rows)
    data['meta']['false'] = apply_false_counts(rows)
    return data


# The TXT rows' probe evidence, keyed by row id. Each entry names the pinned
# model under `scripts/todo-dashboard/probes/` and the row(s) the four surfaces
# (`probes/run.ts`) read over it. `read` is only for a construct that reaches a
# row a surface decides; a construct that files no row, or whose only reads are
# structural (a direction, a connector, an annotation, a transition graph), is
# `partial` and the sentence says what is missing. The path is checked to exist,
# so a renamed probe fails the build rather than leaving stale evidence. Eight of
# these probes reconstruct shapes recorded when CU-2 was drafted (the header of
# each says so; the two that needed a read added say so); the other six are
# constructed here. A `partial` whose sentence begins "the construct itself reaches
# no row" means the surfaces read nothing of the construct, not that some shapes are decided.
# TXT rows added by CU-3 that no probe reads yet: they stay `unmeasured` with this sentence.
UNPROBED_TXT = {
    'TXT:cases': 'no probe yet: the case, analysis, verification and use-case constructs (7.22-7.25) are '
                 'not read on any surface; CU-2 probed the 14 original textual rows only',
}

TXT_PROBES = {
    'TXT:packages-imports': ('read', 'scripts/todo-dashboard/probes/packages-imports.sysml',
                             '`Use::SizeLimit::«ConstraintUsage»` reads `a.w.size <= a.limit`, '
                             'satisfied on the check, numeric, literal and SMT surfaces; `Widget` resolves '
                             'only through `import Base::*`, so the import is on the read path'),
    'TXT:parts-attributes': ('read', 'scripts/todo-dashboard/probes/parts-attributes.sysml',
                             '`ProbePartsAttributes::MassCeiling::«ConstraintUsage»` reads '
                             '`v.mass <= 2000.0` through a part-typed usage, satisfied on all four surfaces'),
    'TXT:items': ('read', 'scripts/todo-dashboard/probes/items.sysml',
                  '`ProbeItems::FuelCeiling::«ConstraintUsage»` reads `v.fuel.mass <= 5.0` over an item '
                  'usage, satisfied on all four surfaces'),
    'TXT:ports-direction': ('partial', 'scripts/todo-dashboard/probes/ports-direction.sysml',
                            'a port usage is a feature, and `ProbePorts::FlowCeiling::«ConstraintUsage»` '
                            'reads its member value (`e.fuelOut.flowRate <= 15.0`, satisfied on all four '
                            'surfaces), but the `out` direction is structural and no surface reads it'),
    'TXT:interfaces-connections': ('partial', 'scripts/todo-dashboard/probes/interfaces-connections.sysml',
                                   'the source port\'s member value reaches a row (`a.source.tx.rate <= '
                                   '10.0`, satisfied on all four surfaces); the `connection` itself files no '
                                   'row — a bare connect is an equality only under '
                                   '`--connections-as-equalities`'),
    'TXT:actions-control-nodes': ('partial', 'scripts/todo-dashboard/probes/actions-control-nodes.sysml',
                                  "the action definition's attribute reaches a row (`x.rate <= x.limit`, "
                                  'satisfied on all four surfaces); `first`/`then` control nodes file no row '
                                  '— the model-checking lane owns them'),
    'TXT:states-transitions': ('partial', 'scripts/todo-dashboard/probes/states-transitions.sysml',
                               "a state definition's attribute reaches a row (`v.modes.load <= v.limit`, "
                               'satisfied on all four surfaces); the transition graph files no row — the '
                               'model-checking lane owns it'),
    'TXT:calculations-constraints': ('partial', 'scripts/todo-dashboard/probes/calculations-constraints.sysml',
                                     'the asserted constraint usage is read over its parameter bound to the '
                                     'design: the check reads `vehicle.mass <= 2000` and reports `Constraint '
                                     'satisfied (MassOk : MassCeiling, with v = vehicle)`, and the numeric '
                                     'surface agrees; the literal and SMT surfaces file no obligation for it, '
                                     'and no `calc` definition or usage is probed'),
    'TXT:requirements': ('read', 'scripts/todo-dashboard/probes/requirements.sysml',
                         '`ProbeRequirements::massCeiling::«ConstraintUsage»` reads `v.mass <= 2000.0` '
                         'through the requirement subject, satisfied on all four surfaces'),
    'TXT:allocation': ('partial', 'scripts/todo-dashboard/probes/allocation.sysml',
                       'the construct itself reaches no row: `allocate Supply::volts to Load::volts` files no '
                       "row on any surface; the neighbouring `LoadVolts` is decided at the load's own value "
                       '(`l.volts >= 20.0`, `3 vs 20`)'),
    'TXT:views-viewpoints-rendering': ('partial', 'scripts/todo-dashboard/probes/views.sysml',
                                       'the construct itself reaches no row: `view` and `viewpoint` parse '
                                       '(9 elements) and file no decision row on any surface; the GRAPH rows '
                                       'carry the rendering evidence'),
    'TXT:enumerations': ('partial', 'scripts/todo-dashboard/probes/enumerations.sysml',
                         'the construct itself reaches no row, every surface refuses it: `Mode::on` — the check reports "Could not evaluate: the body names '
                         '`Mode::on`, which this lane reads only where the feature states an `=` literal", '
                         'and the literal and SMT engines abstain with the unresolved-name sentence'),
    'TXT:occurrences': ('partial', 'scripts/todo-dashboard/probes/occurrences.sysml',
                        '`Occurrences::DurationLimit::«ConstraintUsage»` reads `t.duration <= t.limit` '
                        'over an occurrence usage, satisfied on all four surfaces; an attribute read only — '
                        'lifetime, time slices and snapshots are not read'),
    'TXT:metadata': ('partial', 'scripts/todo-dashboard/probes/metadata.sysml',
                     'the construct itself reaches no row: the part\'s own `s.mass <= s.limit` is read, but the '
                     '`@Safety` metadata usage is an annotation no decision surface reads'),
}


def measure_txt(rows):
    """Apply the TXT probes; every TXT row must carry one, and every probe must exist.

    This is the read claim's mechanical half: a missing probe, a stale row id or a
    probe file that was renamed is a hard error, and a TXT row with no entry can never
    keep the old parse-only `parsed` state by default. The corpus `note` (usage count
    and corpus.test.ts parse evidence) is kept beside the probe sentence.
    """
    by_id = {r['id']: r for r in rows}
    txt = [r['id'] for r in rows if r['kind'] == 'TXT']
    stale = [k for k in TXT_PROBES if k not in by_id]
    if stale:
        raise SystemExit(f'coverage.measure_txt: ids with no row: {sorted(stale)}')
    stale_un = [k for k in UNPROBED_TXT if k not in by_id]
    if stale_un:
        raise SystemExit(f'coverage.measure_txt: unprobed ids with no row: {sorted(stale_un)}')
    for rid, why in UNPROBED_TXT.items():
        append_note(by_id[rid], why)
    missing = [rid for rid in txt if rid not in TXT_PROBES and rid not in UNPROBED_TXT]
    if missing:
        raise SystemExit(f'coverage.measure_txt: TXT rows with no probe: {sorted(missing)}')
    for rid, (state, probe, sentence) in TXT_PROBES.items():
        if not os.path.exists(os.path.join(REPO, probe)):
            raise SystemExit(f'coverage.measure_txt: probe file missing: {probe}')
        r = by_id[rid]
        r['state'] = state
        r['evidence'] = f'{state} (probe {probe}): {sentence}'


# The GRAPH and API rows' mechanical evidence, keyed by row id. A row appears only where
# an existing test asserts the thing: an API group is `decided` only where a conformance
# test validates its endpoints, a view kind `rendered` only where an E2E spec asserts its
# panel. A row with no entry here stays `unmeasured`; no evidence is invented.
KNOWN = {
    # ── API & services: docs/CONFORMANCE.md §3 (test/conformance/api-contract.test.ts) ──
    'API:projects': ('decided', 'test/conformance/api-contract.test.ts',
                     'GET /api/projects and /api/projects/{id} validate against Project; '
                     'project PUT rename + DELETE lifecycle (201/200/204/404)'),
    'API:branches': ('decided', 'test/conformance/api-contract.test.ts',
                     'GET .../branches validates against Branch[]; branch DELETE (204), '
                     'default-branch DELETE (409)'),
    'API:tags': ('decided', 'test/conformance/api-contract.test.ts',
                 'GET .../tags is routed by the OpenAPI-coverage sweep; tag create + DELETE (204) '
                 'lifecycle'),
    'API:commits': ('decided', 'test/conformance/api-contract.test.ts',
                    'GET .../commits validates against Commit[]; POST .../commits returns 201 with an @id'),
    'API:elements-read-at-a-commit': ('decided', 'test/conformance/api-contract.test.ts',
                                      'elements page validates against ElementsPage, one element against '
                                      'Element, relationships against RelationshipsResult; the ?type= filter '
                                      'returns only that type'),
    'API:queries': ('decided', 'test/conformance/api-contract.test.ts',
                    'POST /api/queries validates against QueryResult; stored-query CRUD + results '
                    'lifecycle validates against StoredQuery/QueryResult'),

    # ── Graphical notation: SysML v2 Part 1 §9.2.20/§8.2.3 standard views (test/e2e/) ──
    'GRAPH:general-view-definition-view': ('rendered', 'test/e2e/diagram-notation.spec.ts',
                                           'general-view nodes draw their SysML notation (adornments, '
                                           'derived names, compartments, port symbols)'),
    'GRAPH:interconnection-view-internal-view': ('rendered', 'test/e2e/interface-tags-subject.spec.ts',
                                                 'an interface is drawn port to port, on the ports the parts '
                                                 'have through their type'),
    'GRAPH:action-flow-view-activity': ('rendered', 'test/e2e/diagram-control-nodes.spec.ts',
                                        'every control-node kind draws its prescribed flow symbol'),
    'GRAPH:state-transition-view': ('rendered', 'test/e2e/palette-per-view.spec.ts',
                                    'the state view renders a StateUsage node and its TransitionUsage is '
                                    'wired between the chosen endpoints'),
    'GRAPH:sequence-view': ('rendered', 'test/e2e/diagram-tables-content.spec.ts',
                            'one lifeline per participant and one message per succession'),
    'GRAPH:requirement-view': ('rendered', 'test/e2e/diagram-edges.spec.ts',
                               'an edge renders in the requirement view (the palette spec wires a Satisfy)'),
    'GRAPH:case-analysis-view': ('rendered', 'test/e2e/diagram-views3.spec.ts, test/e2e/graph-analysis.spec.ts',
                                 'the case view draws its React Flow canvas; the analysis view draws its '
                                 'graph and DSM'),
    'GRAPH:allocation-matrix': ('rendered', 'test/e2e/diagram-views2.spec.ts',
                                'the dedicated allocation matrix table (matrix-view) is visible'),
    'GRAPH:package-tree-browser-view': ('rendered', 'test/e2e/diagram-edges.spec.ts',
                                        'an edge renders in the tree view (containment)'),
    'GRAPH:grid-view': ('rendered', 'test/e2e/diagram-tables-content.spec.ts',
                        'grid cells carry each element\'s real metaclass, type and value'),
    'GRAPH:geometry-view': ('rendered', 'test/e2e/geometry3d.spec.ts',
                            'the geometry view renders a real WebGL canvas and handles clicks'),
}

# Rows the universe defines but no test asserts, so they stay `unmeasured`; the note names
# what is missing. Keeping them here (rather than in KNOWN) means no state is invented.
UNMEASURED_NOTES = {
    'API:other': 'this build ships neither endpoint (no such path in src/server/openapi.ts) and no '
                 'conformance test asserts them, so the group stays unmeasured',
    'API:external-relationships': 'the ExternalRelationshipService endpoints are not shipped in '
                                  'src/server/openapi.ts and no conformance test asserts them, so the '
                                  'service stays unmeasured',
    'API:project-usage': 'the ProjectUsageService endpoints are not shipped in src/server/openapi.ts '
                         'and no conformance test asserts them, so the service stays unmeasured',
}


def measure_known(rows):
    """Set the states a test *measures* (see KNOWN); leave the rest unmeasured.

    A stale KNOWN or UNMEASURED_NOTES id (no such row) is a hard error: an entry that
    silently stopped applying would let the page regress with nothing noticing. A row
    with no KNOWN entry is reported, not invented.
    """
    by_id = {r['id']: r for r in rows}
    stale = [k for k in (*KNOWN, *UNMEASURED_NOTES) if k not in by_id]
    if stale:
        raise SystemExit(f'coverage.measure_known: ids with no row: {sorted(stale)}')
    for rid, (state, evidence, note) in KNOWN.items():
        r = by_id[rid]
        r['state'], r['evidence'], r['note'] = state, evidence, note
    for rid, note in UNMEASURED_NOTES.items():
        append_note(by_id[rid], note)
    unmeasured = [r['id'] for r in rows if r['kind'] in ('API', 'GRAPH') and r['state'] == 'unmeasured']
    if unmeasured:
        print(f'coverage: no asserting test yet, left unmeasured: {unmeasured}')


# Rows of the four focus areas (Variability, Interfaces, Block diagrams, State machines), keyed by row id.
# One entry per construct: its state and the evidence it rests on. `decided` names a test (file and title)
# that shows the construct read AND a wrong model answered with a finding; `partial` names the shapes that are
# refused, undecided or silent; `refused` cites the refusal text; `unmeasured` cites the probe that loaded clean
# and found no wrong answer to give. A `SILENT PASS` in a note is a probe model that is wrong for that construct
# and that no command says anything about; none is fixed here (TODO.md lists them). Evidence is checked by
# apply_evidence_links, so a renamed test or probe fails the build.
MATRIX = {
    'VAR:variation-definition': ('decided',
        "test/unit/semantics.variability.test.ts 'extracts points, nesting and the variation-definition variants'; test/unit/validation.variability.test.ts 'a variation specializing a variation'",
        'the family report enumerates the variants; a variation specialising a variation is a validation error'),
    'VAR:variation-usage': ('decided',
        "test/unit/semantics.variability.test.ts 'family: 3 valid of 6 structural, nothing core or dead, sunroof left out'; probe scripts/todo-dashboard/probes/cov-var-item.sysml (VIOLATED configuration, dead variant, exit 1)",
        ''),
    'VAR:variant-usage': ('decided',
        "test/unit/semantics.variability.test.ts 'a name that is no variant, or a variant of another point, is invalid'",
        ''),
    'VAR:variant-placement': ('decided',
        "test/unit/validation.variability.test.ts 'variant outside a variation'; 'a member of a variation that is not a variant'; probe scripts/todo-dashboard/probes/cov-var-misplaced.sysml (two errors)",
        ''),
    'VAR:variant-reference-form': ('decided',
        "test/unit/semantics.variability.test.ts 'a variant reference form takes the referenced name'; test/unit/text.variability.test.ts 'relates the variant to the declared usage by reference subsetting'",
        ''),
    'VAR:nested-variation-points': ('decided',
        "test/unit/semantics.variability.test.ts 'a selection under an unselected variant is invalid (P3)'; probe scripts/todo-dashboard/probes/cov-var-nested.sysml (inactive selection INVALID)",
        ''),
    'VAR:variation-multiplicity': ('refused',
        "test/unit/semantics.variability.test.ts 'refuses a point with a multiplicity that allows several variants'; probe scripts/todo-dashboard/probes/cov-var-multiplicity.sysml (verification/variability-owner-not-read, exit 2)",
        'none, [1], [1..1] and [0..1] are read (the own written multiplicity, else the intersection of the declared ranges the point subsets or redefines; no declared range anywhere is the profile\'s exactly-one rule, not §7.6.3\'s implicit default for attributes/parts/ports). Any other effective multiplicity is refused with `verification/variability-owner-not-read`, naming the point, the multiplicity and, when inherited, the feature: an upper bound above one admits several variants at one point at once — a configuration selects a variant for each variation (§7.6.1) and several choices or per-instance choices at one point are not modelled — and an upper bound of 0 or an empty intersection admits none. This is a stated profile limit, not a clause violation (§7.6.7 does not constrain a point\'s multiplicity), and `[2]` with exactly two variants is not read as \'both\': the variants are alternatives of one point; the shared-choice reading of a container is separate (a point under a feature whose effective multiplicity is above 1 is one shared choice for every instance).'),
    'VAR:configuration-selection': ('decided',
        "test/unit/semantics.variability.test.ts '4Cyl + automatic is VIOLATED'; '4Cyl alone is PARTIAL, completes, forced manual'",
        ''),
    'VAR:selection-constraint': ('refused',
        "test/unit/semantics.variability.test.ts 'refuses constraint shapes it does not read, with the reason'; '4Cyl + automatic is VIOLATED'; 'a constraint that kills a variant makes it dead; one that forces it makes it core'; 'a constraint over a point written outside the superset owner body is reported and never leaves a silent HOLDS'; probe scripts/todo-dashboard/probes/cov-var-activity.sysml (constraint NOT READ, exit 2)",
        'read in two lanes: an `assert constraint` written directly in the superset owner\'s body whose body is a Boolean combination of `p == p::v` / `p == Def::v` atoms feeds the family formula (a violated selection is VIOLATED, error, exit 1), and any other assert constraint of the owner that names a point is evaluated in every enumerated configuration over the selected variant\'s `point.attribute` values (§7.6.7; informative A.12); every other body or placement is reported NOT READ with its reason (`verification/variability-constraint-not-read`, info) and the family count becomes an upper bound — a clause in a configuration body withholds that configuration\'s verdict, and a clause in a variant body, on an enclosing element, in another nested element of the owner, or as `require`/`assume` widens the family count; `p != p::v` and `assert not constraint` are refused although the equivalent `not (p == p::v)` is read; the full constraint-expression language (value chains past `point.attribute`, units regimes, temporal atoms, calls, string/enum values) is not read; the scan classifies every candidate totally — a clause written in a sibling element, in any other subtree of an enclosing element, or in another package is reported as an enclosing element with its holder named, never skipped — a skipped clause that names one of the owner\'s points would be a silent pass; the mention test is name-based and model-wide, so any two variability owners in the loaded model that share a point name (in any packages or files) each report the other\'s direct `assert` as displaced — an accepted false refusal in the sound direction, which widens a count and never hides a clause.'),
    'VAR:variation-keyword-fences': ('decided',
        "test/unit/validation.variability.test.ts 'abstract with variation (p1) is flagged; variation alone and abstract alone are silent'; 'a keyword on an enumeration (p5) is flagged; a plain enum def is silent'; probe scripts/todo-dashboard/probes/cov-var-abstract-enum.sysml",
        ''),
    'VAR:variation-point-kinds': ('decided',
        "test/unit/semantics.variability.test.ts 'the point kind does not gate the reading: ten kinds answer a violated selection'; test/unit/validation.variability.test.ts 'a `variation interface` point carries no ends of its own'; probes scripts/todo-dashboard/probes/cov-var-item.sysml, scripts/todo-dashboard/probes/cov-var-port.sysml, scripts/todo-dashboard/probes/cov-var-interface.sysml and scripts/todo-dashboard/probes/cov-var-enum-usage.sysml",
        'the analysis has no kind gate: the ten measured usage kinds — part, attribute, item, port, action, state, requirement, calc, constraint, use case — written `variation` are enumerated, their selection constraints are read, and a wrong selection is answered (`verification/variability-constraint-violated`, error, exit 1; test \'the point kind does not gate the reading: ten kinds answer a violated selection\'; probes cov-var-item.sysml, cov-var-port.sysml); a kind enters only where a reading is kind-specific (port conformance for a port point\'s connectors, a state machine for a state variant) and `variation-variant-kind` is the only kind rule (§7.6.7; §7.6.1 \'Variation can apply to any kind of definition or usage\'); a variation interface/connection point carries no ends of its own and is no longer a `connector-endpoints` error; each variant is a connector judged by the connection rules (`interface-end-conformance`, `connection-compatibility`; test \'a `variation interface` point carries no ends of its own: no connector-endpoints error, its variants are judged\'; probe cov-var-interface.sysml), and a `variation enum` usage is warned (`variation-enum-keyword`, §7.6.1 excludes enumeration; test \'a `variation enum` usage is flagged\'; probe cov-var-enum-usage.sysml) while the analysis still reads it, which the warning says.'),
    'VAR:variation-state': ('decided',
        "test/unit/semantics.variability.test.ts 'a variation state: a state reached only through one variant is unreachable where the other is chosen'; 'a variation state no machine holds claims nothing, and a variant state machine is reported only where selected'; probe scripts/todo-dashboard/probes/cov-var-state.sysml (a variation state walked per configuration: an unreachable state in one configuration, warning; a variation state no machine holds: nothing claimed, exit 0)",
        "a variation state whose variants are states is walked per configuration whenever a machine holds the point (an element at or above it directly owns a transition): the unselected variant states are removed from a copy and the variation state's own members are inherited by the chosen variant, and a state unreachable only in one configuration is `verification/variability-behaviour-dead` (warning) naming the configuration (test 'a variation state: a state reached only through one variant is unreachable where the other is chosen'; probe cov-var-state.sysml); §7.18.1 exactly one substate active, §7.6.1 one variant per configuration. A machine a variant state owns is reported only for the configurations that select it; where no machine holds the point nothing is claimed ('no state machine holds the variation state …'), and a variant that adds or redefines behaviour outside the variation state, or a walk that is not exhaustive or over the walk budget, keeps the superset-only line with its reason — never silence."),
    'VAR:variant-connection-typing': ('decided',
        "test/unit/semantics.variability.test.ts 'a variant retyping a port to an incompatible type breaks the connection in that configuration only'; probe scripts/todo-dashboard/probes/cov-var-conn.sysml (CONNECTION BROKEN, exit 1)",
        ''),
    'VAR:variant-value-redefinition': ('decided',
        "test/unit/semantics.icd.test.ts 'reads the selected variant\\'s capacity: refuted only where the slow variant holds 5 < 8'",
        ''),
    'VAR:variation-requirement-satisfy': ('decided',
        "test/unit/semantics.variability.test.ts 'a requirement satisfied through the point is decided per configuration'",
        ''),
    'IF:port-definition-usage': ('decided',
        "test/unit/validation.interfaces.test.ts 'G1: an interface whose related ports are of another port definition'; 'port-typing: a port typed by an item definition (§7.12.2)'",
        ''),
    'IF:port-direction': ('decided',
        "test/unit/validation.rules.test.ts 'rule 5 — port-direction'; test/unit/validation.interfaces.test.ts 'a keyword-less `out x : T;` in a port definition is one of its directed features (§7.12.1)'",
        ''),
    'IF:conjugated-port': ('decided',
        "test/unit/validation.connection.test.ts 'accepts the canonical conjugate pair T ↔ ~T, out → in'; test/unit/validation.interfaces.test.ts 'G2: an interface connected the wrong way round (conjugation disagrees with the end)'; probe scripts/todo-dashboard/probes/cov-if-conjugate.sysml (two unconjugated ends flagged)",
        ''),
    'IF:nested-ports': ('decided',
        "test/unit/validation.connection.test.ts 'flags a nested port missing on the other end, naming the path'",
        ''),
    'IF:port-delegation': ('decided',
        "test/unit/validation.exchange-allocation.test.ts 'a path ending on the delegating port of the enclosing component reaches the inner component (silent)'; 'a wrong far component is still found'; probe scripts/todo-dashboard/probes/cov-if-delegation.sysml (binding-conformance warning)",
        ''),
    'IF:connection-binary': ('decided',
        "test/unit/validation.connection.test.ts 'flags out→out and a type mismatch, on the connector'; probe scripts/todo-dashboard/probes/cov-if-conn-ends.sysml (interface-end-conformance warning)",
        ''),
    'IF:connection-nary': ('decided',
        "test/unit/validation.interfaces.test.ts 'n-ary connection: the third end is checked against the definition end of its position'; probe scripts/todo-dashboard/probes/cov-if-nary.sysml (interface-end-conformance warning on the third end)",
        ''),
    'IF:binding-connector': ('decided',
        "test/unit/validation.rules.test.ts 'multiplicity-conformance and binding-conformance (BD2, BD4)'; probe scripts/todo-dashboard/probes/cov-if-binding.sysml (binding-conformance warning)",
        ''),
    'IF:succession-usage': ('decided',
        "test/unit/validation.interfaces.test.ts 'succession-non-occurrence: first x then y over attributes; actions stay silent'; probe scripts/todo-dashboard/probes/cov-if-succession.sysml (succession-non-occurrence warning)",
        ''),
    'IF:interface-definition-usage': ('decided',
        "test/unit/validation.interfaces.test.ts 'interface-end-not-port: part-typed definition ends and an interface joining parts; ports stay silent'; probe scripts/todo-dashboard/probes/cov-if-interface-ends.sysml (interface-end-not-port warnings)",
        ''),
    'IF:interface-protocol': ('refused',
        'test/unit/semantics.mc.refine.test.ts (check-behaviour --interfaces: unspecified reception, deadlock; `discloses a root machine do-send that the protocol walk drops` now requires no verdict; `refuses a shared port whose connections have different owners`; `refuses composition when a connected machine carries a load-refused step marker`); probe scripts/todo-dashboard/probes/cov-if-protocol.sysml (root-action refusal)',
        'The protocol walk is only sound for the measured binary port-to-port subset. Root entry/do/exit sends explicitly refuse the pair; shared-port connections under different owners explicitly refuse both pairs; machines marked with load-refused steps refuse composition. Other unread forms are reported as inconclusive with their reason; no incomplete walk establishes compatibility.'),
    'IF:flow-payload': ('decided',
        "test/unit/validation.interfaces.test.ts 'G4: a flow whose payload conforms to neither end feature'",
        ''),
    'IF:flow-definition': ('decided',
        "test/unit/validation.interfaces.test.ts 'flow-definition-conformance: end count, usage ends against definition ends, and the payload (§7.16.2)'; 'flow-definition-unread: an end not reached through the flow\'s own scope is said, not judged'; probe scripts/todo-dashboard/probes/cov-if-flowdef.sysml (zero, one and three ends warned, abstract silent; a usage relating occurrences of the wrong end types warned at both ends; a payload the definition constrains to Water delivered to an Oil feature warned)",
        'decided by `flow-definition-conformance` (warning): more than two ends (validateFlowDefinitionFlowEnds) or a non-abstract definition without exactly two, counting inherited ends (§7.16.2); a usage typed by a binary flow definition whose source/target occurrence does not specialise the definition end of that position (KerML §7.4.6); a payload the definition constrains (`ref item :>> payload : T;`, now bound to the library payload instead of an unresolved-reference warning) on a disjoint line from the usage\'s `of T` or its end features. An untyped end, occurrence or payload is unconstrained and gives no finding; an end the rule cannot locate in the flow\'s scope is said by `flow-definition-unread` (info), never skipped.'),
    'IF:message': ('decided',
        'probe scripts/todo-dashboard/probes/cov-if-message.sysml (flow-end-compatibility warning on a message whose payload matches neither end)',
        ''),
    'IF:allocation-exchange': ('decided',
        "test/unit/validation.exchange-allocation.test.ts 'flags a flow put on a link between other components (§20.4)'; 'I1: one allocated and one not gives exactly one finding'",
        ''),
    'IF:allocation-function-port': ('decided',
        "test/unit/validation.exchange-allocation.test.ts 'I2: a port on another component is flagged'; 'I2: wrong direction and wrong item are flagged'",
        ''),
    'IF:allocation-path': ('decided',
        "test/unit/validation.exchange-allocation.test.ts 'flags a gap'; 'flags a branch'; 'flags a cycle'",
        ''),
    'IF:allocation-keywords': ('refused',
        "test/unit/text.roundtrip.test.ts 'IF allocation declaration fence' (both declarations produce mapper/unsupported-keyword and survive a stable save); probe scripts/todo-dashboard/probes/cov-if-allocdef.sysml; bare `allocate x to y;` remains read under IF:allocation-exchange",
        'The declared allocation forms in SysML v2 §7.15.2 are not modelled and are refused as unsupported declaration keywords. The bare `allocate x to y;` shorthand is read.'),
    'IF:allocation-other-kinds': ('refused',
        "test/campaign/cli.sysprose.test.ts 'trace lists arbitrary allocation pairs without judging their kinds' (the report prints `kinds not judged:` with the reason, and `--json` carries `kindsJudged: false`); probe scripts/todo-dashboard/probes/cov-if-allocation.sysml",
        'SysML v2 §§7.15.1 and 8.4.11.1 prescribe no kind-compatibility rule for arbitrary allocation pairs. Only flow→link/interface, link→link, and function-parameter→port pairs have the existing Arcadia-oriented judging rules; other pairs are listed but not judged, and `trace --relation allocate` says so on its `kinds not judged:` line.'),
    'IF:usage-definition-kind': ('decided',
        "test/unit/validation.interfaces.test.ts 'connector-typing-kind: interface typed by a connection def, connection by a part def, flow by an item def'; probe scripts/todo-dashboard/probes/cov-if-typing-kind.sysml (connector-typing-kind warnings)",
        ''),
    'IF:connector-end-multiplicity': ('decided',
        "test/unit/validation.rules.test.ts 'BD5 connector-end-multiplicity'; 'flags an end multiplicity above the connected part'",
        ''),
    'BD:part-usage-definition': ('decided',
        "test/unit/validation.rules.test.ts 'negative: two siblings with the same name are flagged, and a name a refused clause swallowed is none'; 'referential-features: composite features of an attribute or a port are flagged; ref, directed, end and nested ports are not (§8.3.7, §7.12.2)'; probes scripts/todo-dashboard/probes/cov-bd-duplicate.sysml and scripts/todo-dashboard/probes/cov-bd-referential.sysml (a composite part in an attribute definition and an undirected item in a port definition warned)",
        ''),
    'BD:usage-typing-kind': ('decided',
        "test/unit/validation.rules.test.ts 'usage-typing-kind and unique-value-repeated (SysML v2 §7.9.2, §7.10.2, §7.11.1, §7.17.2, §7.18, §7.6.3)'; 'occurrence and enumeration usages: the kind and the single enumeration definition (§7.9.2, §7.8.1)'; probes scripts/todo-dashboard/probes/cov-bd-typing-kind.sysml (4 usage-typing-kind warnings) and scripts/todo-dashboard/probes/cov-bd-occ-enum-typing.sysml (an occurrence typed by an attribute definition, an enumeration typed by a part definition and one typed by two enumeration definitions); a part may also be defined by an item definition (7.11.1)",
        ''),
    'BD:attribute-value-typing': ('decided',
        "test/unit/semantics.conformance.test.ts 'flags a non-integer value on an Integer feature as mismatch'; probe scripts/todo-dashboard/probes/cov-bd-value.sysml (value-type-mismatch on a string for an Integer and on 3 for a Boolean)",
        ''),
    'BD:reference-usage': ('decided',
        "test/unit/validation.rules.test.ts 'BD3 subset-type-conformance: flags a subsetter whose type does not specialise the subsetted type'; probe scripts/todo-dashboard/probes/cov-bd-ref-usage.sysml",
        ''),
    'BD:multiplicity': ('decided',
        "test/unit/validation.rules.test.ts 'flags lower above upper, a subset above its superset, a widening redefinition'; probe scripts/todo-dashboard/probes/cov-bd-multiplicity.sysml",
        ''),
    'BD:specialization-cycle': ('decided',
        "test/unit/validation.rules.test.ts 'rule 10b — specialization-cycle (finding H8)'; probe scripts/todo-dashboard/probes/cov-bd-cycles.sysml",
        ''),
    'BD:specialization-kind': ('decided',
        "test/unit/validation.rules.test.ts 'BD9 specialization-kind-incompatible: flags item def :> attribute def, part def :> port def, enum :> enum'",
        ''),
    'BD:subsetting': ('decided',
        "test/unit/validation.rules.test.ts 'BD3 subset-type-conformance: flags a subsetter whose type does not specialise the subsetted type'; probe scripts/todo-dashboard/probes/cov-bd-redef-mult.sysml (a subset above its superset)",
        ''),
    'BD:redefinition': ('decided',
        "test/unit/validation.rules.test.ts 'negative: a redefinition with a missing target is flagged'; probe scripts/todo-dashboard/probes/cov-bd-duplicate.sysml (a redefinition of nothing)",
        ''),
    'BD:redefinition-multiplicity': ('decided',
        "test/unit/validation.rules.test.ts 'flags lower above upper, a subset above its superset, a widening redefinition'; probe scripts/todo-dashboard/probes/cov-bd-redef-mult.sysml",
        ''),
    'BD:feature-value-multiplicity': ('decided',
        "test/unit/validation.rules.test.ts 'BD8 value-multiplicity-mismatch: flags a list over a [1], and a literal below the lower bound'; probe scripts/todo-dashboard/probes/cov-bd-value.sysml",
        ''),
    'BD:value-contradiction': ('decided',
        "test/unit/validation.rules.test.ts 'rule 15 — constraint-violation'; probe scripts/todo-dashboard/probes/cov-bd-readonly-derived.sysml (constraint-violation warning)",
        ''),
    'BD:enumeration': ('decided',
        "test/unit/validation.rules.test.ts 'BD7 enum-value-not-member: flags a literal the enum lacks, another enum literal, a number'; probe scripts/todo-dashboard/probes/cov-bd-enum.sysml",
        ''),
    'BD:quantity-units': ('decided',
        "test/unit/validation.rules.test.ts 'rule 16 — unknown-unit'; 'rule 17 — derived-dimension-mismatch'; probe scripts/todo-dashboard/probes/cov-bd-units.sysml (dimension mismatch and two unknown units)",
        ''),
    'BD:ordered-nonunique': ('decided',
        "test/unit/validation.rules.test.ts 'usage-typing-kind and unique-value-repeated (SysML v2 §7.9.2, §7.10.2, §7.11.1, §7.17.2, §7.18, §7.6.3)' (unique-value-repeated); probe scripts/todo-dashboard/probes/cov-bd-ordered.sysml (the repeated list (1.0, 1.0) on a unique feature is warned; the nonunique one is silent)",
        ''),
    'BD:abstract': ('decided',
        "test/unit/validation.interfaces.test.ts 'connection-definition-ends: a non-abstract connection or interface definition has two ends, inherited counted; abstract is exempt (§7.13.2)'; 'flow-definition-conformance: end count, usage ends against definition ends, and the payload (§7.16.2)'; test/unit/validation.variability.test.ts 'abstract with variation (p1) is flagged; variation alone and abstract alone are silent'; 'a keyword on an enumeration (p5) is flagged; a plain enum def is silent'; probe scripts/todo-dashboard/probes/cov-bd-abstract.sysml",
        'abstract is read wherever a clause turns on it: a non-abstract connection or interface definition needs two ends (`connection-definition-ends`, §7.13.2) and an abstract connection usage is not asked for endpoints (`connector-endpoints`); a non-abstract flow definition needs exactly two (`flow-definition-conformance`, §7.16.2); `abstract` on a variation or an enumeration definition is warned (§7.6.7, §7.8.2). An abstract definition typing a concrete usage is legal (§7.6.2 constrains the instances, and no command enumerates an instance population), so it draws nothing.'),
    'BD:individual': ('decided',
        "test/unit/validation.rules.test.ts 'BD individual and time-slice/snapshot conformance' (unique usage [3] over an individual definition warns; plain-typed and untyped individual usages warn; two distinct individual types warn, a repeated type does not; timeslice kind and nonunique / abstract / bounded controls stay silent; an unresolved declared specialization withholds the multiplicity claim); probe scripts/todo-dashboard/probes/cov-bd-individual.sysml",
        ''),
    'BD:time-slice-snapshot': ('decided',
        "test/unit/validation.rules.test.ts 'BD individual and time-slice/snapshot conformance' (bare reference forms inside occurrences stay silent; package-root and definition markers warn; non-occurrence typed usages are rejected); probe scripts/todo-dashboard/probes/cov-bd-occurrence.sysml (placement limits and legal any-kind controls)",
        ''),
    'BD:constant-readonly': ('decided',
        "test/unit/fv-coverage-audit.test.ts 'an assignment to a constant or readonly feature is warned, from an action, an entry action and an effect (§8.3.17.5)'; probe scripts/todo-dashboard/probes/cov-bd-constant.sysml (three assignment-to-constant warnings; the assignment to a plain attribute is silent); probe scripts/todo-dashboard/probes/cov-bd-readonly-derived.sysml (a readonly value re-valued by a redefinition: constraint-violation)",
        'decided by `assignment-to-constant` (warning, SysML v2 §8.3.17.5 validateAssignmentActionUsage) for `assign x := …` in an action, `entry assign …` in a state and a transition\'s `do assign …`, and by `constraint-violation` for a readonly value re-bound by a redefinition; `readonly` or `ref` on a definition is `definition-usage-prefix`\'s'),
    'BD:unread-modifiers': ('refused',
        "test/unit/fv-coverage-audit.test.ts 'portion, derived, var, event, member and all are said as unread, and all survives Save'; probe scripts/todo-dashboard/probes/cov-bd-modifiers.sysml (one modifier-not-read info per keyword)",
        '`portion`, `derived`, `var`, `event`, `member` and `all` are kept and saved but no check or analysis reads them, so each draws `modifier-not-read` (info) naming the keyword and saying no verdict takes it into account; `all` was silently dropped before 2026-12-21 and is now stored and written back'),
    'SM:state-definition-usage': ('decided',
        "test/unit/semantics.mc.reach.test.ts 'walks the machine to exhaustion: 4 of 4 states reachable, 0 dead transitions'; probe scripts/todo-dashboard/probes/cov-sm-nondet.sysml (an unreachable state is named)",
        ''),
    'SM:entry-do-exit': ('decided',
        "test/unit/diagnostic-codes.test.ts 'state-action-duplicate: two entry actions; silent for one of each' (a duplicate on an exhibit state usage warns once, like a state definition and a state usage); test/unit/semantics.state-effects.test.ts 'a step: exit s (x*2), the effect (+5), entry t (x*3), do t (+1)'; test/unit/text.spec-7-18.test.ts 'Exercising: loads clean; entry, do (with its two steps) and exit actions kept with their types; run and walk' (a state action typed by an action definition with a body is refused by the run and the walk); probe scripts/todo-dashboard/probes/cov-sm-two-entries.sysml (warning validation/state-action-duplicate on the second entry; the walk refuses the machine: edge-not-walked, no absence claimed)",
        "entry, do and exit actions read as declarations, assignments, references and typed/effect actions, on state definitions, plain/composite/parallel state usages and exhibit state usages; the at-most-one rule warns on all of them (a reference subaction included), and the walk and the interpreter refuse a two-entry machine; a state action typed by a non-empty action definition is refused by both, not skipped; an inherited (redefined) action is not counted, because the clause counts the body"),
    'SM:transition-usage': ('decided',
        "test/unit/semantics.mc.reach.test.ts 'reports the nondeterministic choice at `autonomous`, with no invented trigger label'; test/unit/text.target-transition.test.ts 'reads OnOff5-style `state off; accept TurnOn via commPort then on;` as a transition off -> on'",
        ''),
    'SM:accept-trigger': ('decided',
        "test/unit/text.target-transition.test.ts 'reads OnOff5-style `state off; accept TurnOn via commPort then on;` as a transition off -> on'; probe scripts/todo-dashboard/probes/cov-sm-accept-type.sysml (accept of an undeclared type, accept via an unresolved port: no diagnostic, 2 of 2 transitions fired)",
        ''),
    'SM:time-trigger-after': ('decided',
        "test/unit/semantics.mc.after.test.ts 'the machine is walked to exhaustion, the dwell edge fires, and the timing is stated'; 'a duration that is not a positive whole number keeps the old reading: no liveness verdict, interpreter refuses'",
        'a discrete tick clock; no real time is claimed'),
    'SM:time-trigger-at-when': ('refused',
        "test/unit/text.time-trigger.test.ts 'refuses a payload name followed by a delay: the expression would be dropped' (`accept at 10[s]` and `accept when flag`: one mapper/accept-trigger-kind-unread each, naming SysML v2 §7.17.8, and no TransitionUsage is mapped; a mixed machine with one readable step is refused, not walked, so no absence row is published); probe scripts/todo-dashboard/probes/cov-sm-at-when.sysml (7:31 and 8:31 accept-trigger-kind-unread, 0 parse errors, 0 state machine(s))",
        "`at` (the §7.17.8 absolute-time trigger over a TimeInstantValue) and `when` (the §7.17.8 change trigger over an expression's false→true ChangeSignal) are trigger kinds this tool does not read: it has no clock and no change monitor, so there is no readable equivalent trigger and the transition is refused whole and not mapped (never a trigger-less completion edge), and Save writes a `// Not saved:` note carrying the statement and its code in its place; the compound spellings `accept when n > 5` and `accept at Iso8601DateTime(…)` are a parse/no-viable-alt error as well; `accept after <duration>` is read"),
    'SM:guard': ('decided',
        "test/unit/text.state-forms.test.ts 'the walk refuses the machine over the guarded start'; probe scripts/todo-dashboard/probes/cov-sm-nonbool-guard.sysml (guards `if 3` and `if nosuch > 1`: one `guard-not-boolean` warning each; reach treats each as undetermined and withholds the dead and unreachable lists)",
        ''),
    'SM:transition-effect': ('refused',
        "test/unit/text.spec-7-18.test.ts 'OnOff5: the transition out of off keeps accepter, via, guard, typed effect and its `then on;` target; the one out of on (do send) is refused whole'; test/unit/text.forms-7-18-rest.test.ts 'stays refused (state-form-unread), as an entry/do/exit action and as a transition effect'; test/unit/semantics.state-effects.test.ts '`send` stays refused'; test/unit/semantics.mc.reach.test.ts 'reach says that a send in a state action is not delivered by the walk (SysML v2 §7.17.7, §7.18.2)'; probes scripts/todo-dashboard/probes/cov-sm-body-send.sysml and scripts/todo-dashboard/probes/cov-sm-send-effect.sysml (one mapper/state-form-unread on the `do send new Sig() via p` effect; no TransitionUsage mapped, and a mixed machine is refused, not walked)",
        "`do assign`, `do action X : T` and `do X` are read; `do send new T() [via p|to p]` is refused whole, and Save writes a `// Not saved:` note for it (§7.17.7/§7.18.3: where the payload goes is not walked, and a send to the machine's own port can trigger one of its own `accept … via p` transitions); `do accept …`, `do perform …`, `do;` and `do effect action …` are parse errors (named, not coded); a bare `send X via p;` inside an entry/do/exit action body is mapped, and the walk does not deliver its event — it offers every alphabet event from an open environment, so the absence rows stay sound — and says so on the machine's `sends:` line (`MachineReach.sendNote`; test \'reach says that a send in a state action is not delivered by the walk\'; probe cov-sm-body-send.sysml)"),
    'SM:parallel-state': ('decided',
        "test/unit/semantics.parallel-root.test.ts 'reach decides it: every state of every region reachable, none dead, exhaustive'; test/unit/validation.rules.test.ts 'validation — transition-in-parallel-state (the 29th rule)'; probe scripts/todo-dashboard/probes/cov-sm-cross-region.sysml (error plus the walk refused)",
        ''),
    'SM:composite-state': ('decided',
        "test/unit/semantics.composite-completion.test.ts 'a final substate lets the composite complete'; probe scripts/todo-dashboard/probes/cov-sm-composite.sysml (a transition out of and into a nested state, 3 of 3 fired)",
        ''),
    'SM:exhibit-state': ('decided',
        "test/unit/semantics.parallel-root.test.ts 'exhibit state m parallel { … } is performed and explored the same way'; test/unit/validation.rules.test.ts 'usage-typing-kind and unique-value-repeated (SysML v2 §7.9.2, §7.10.2, §7.11.1, §7.17.2, §7.18, §7.6.3)'; probe scripts/todo-dashboard/probes/cov-sm-exhibit-nonstate.sysml (an exhibit state typed by a part definition: usage-typing-kind warning)",
        ''),
    'SM:state-specialization': ('decided',
        "test/unit/semantics.mc.refine.test.ts 'a re-targeted transition fails with a witness that replays on the general machine'; probe scripts/todo-dashboard/probes/cov-sm-state-spec.sysml (check-behaviour --conformance: PASS)",
        'a redefined state of the specialising machine is an inconclusive row, not silence'),
    'SM:initial-state': ('decided',
        "test/unit/text.state-forms.test.ts 'is read as a guarded succession from the entry action'; probe scripts/todo-dashboard/probes/cov-sm-no-entry.sysml (no entry succession: reach prints a start note, no validation finding)",
        ''),
    'SM:transition-target-resolution': ('decided',
        'probe scripts/todo-dashboard/probes/cov-sm-unresolved.sysml (ref/unresolved-transition-end warning; the walk is withheld, not a verdict)',
        ''),
}

MATRIX_KINDS = ('VAR', 'IF', 'BD', 'SM')


def measure_matrix(rows):
    """Set the states of the four focus areas from MATRIX; every such row must have an entry.

    A stale id or a missing entry is a hard error, so a row cannot sit in these areas with no
    evidence and no stated reason. An `unmeasured` entry keeps the state and puts its probe
    sentence in the note, so the row says what was tried.
    """
    by_id = {r['id']: r for r in rows}
    stale = [k for k in MATRIX if k not in by_id]
    if stale:
        raise SystemExit(f'coverage.measure_matrix: ids with no row: {sorted(stale)}')
    missing = [r['id'] for r in rows if r['kind'] in MATRIX_KINDS and r['id'] not in MATRIX]
    if missing:
        raise SystemExit(f'coverage.measure_matrix: rows with no MATRIX entry: {missing}')
    for rid, (state, evidence, note) in MATRIX.items():
        r = by_id[rid]
        if state == 'unmeasured':
            append_note(r, f'{evidence}' + (f'; {note}' if note else ''))
            continue
        r['state'], r['evidence'] = state, f'{state} ({evidence})'
        if note:
            r['note'] = note
        elif r['note']:
            r['note'] = ''


# The repo-relative paths a row's evidence can name. The lookbehind keeps a fragment like
# `test/e2e/x.spec.ts` from also matching inside a longer path; the character class stops at
# the punctuation that ends a path in prose.
EVIDENCE_PATH = re.compile(
    r'(?<![\w/.-])((?:scripts|test|docs)/[A-Za-z0-9_./-]+\.(?:ts|tsx|py|sysml|md|json))')


def evidence_paths(row):
    """The repo files a measured row's evidence names, plus the register for a CON row."""
    paths = []
    for p in EVIDENCE_PATH.findall(row.get('evidence', '')):
        p = p.rstrip('.,;:)')
        if p not in paths:
            paths.append(p)
    if row['kind'] == 'CON' and 'docs/CONSTRAINT-CLASSES.md' not in paths:
        paths.insert(0, 'docs/CONSTRAINT-CLASSES.md')
    return paths


def apply_evidence_links(rows):
    """Link every measured row to the file that measures it (CU-9).

    A measured row whose evidence names no file, or names one that no longer exists, is a
    hard error: the page must not carry a state with a dead or invented link, and a renamed
    probe or spec has to fail the build rather than silently leave the claim unlinked. The
    href is relative to this script's directory, where the page is written: the links to
    files under this folder (the probes) also work when the page is served alone, the
    links into `test/` and `docs/` resolve in a full checkout only. A file that exists but
    is git-ignored is rejected: it would not ship, so the link would be dead for everyone else.
    """
    for r in rows:
        r['evidence_links'] = []
        if r['state'] == 'unmeasured':
            continue
        paths = evidence_paths(r)
        if not paths:
            raise SystemExit(f'coverage.apply_evidence_links: measured row {r["id"]} names no evidence file')
        for p in paths:
            full = os.path.join(REPO, p)
            if not os.path.exists(full):
                raise SystemExit(f'coverage.apply_evidence_links: {r["id"]} names a missing file: {p}')
            if subprocess.run(['git', '-C', REPO, 'check-ignore', '-q', p]).returncode == 0:
                raise SystemExit(f'coverage.apply_evidence_links: {r["id"]} names a git-ignored file: {p}')
            r['evidence_links'].append({'path': p, 'href': os.path.relpath(full, HERE).replace(os.sep, '/')})


COVERED_STATES = ('read', 'parsed', 'decided', 'rendered')


def pct(n, d):
    return round(100 * n / d, 1) if d else None   # an empty measurement is n/a, never 0.0%


def metrics(data):
    rows = data['rows']
    measured = [r for r in rows if r['state'] != 'unmeasured']
    covered = [r for r in measured if r['state'] in COVERED_STATES]
    w_measured = sum(r['weight_used'] for r in measured)
    w_cov = sum(r['weight_used'] for r in covered)
    con = [r for r in rows if r['kind'] == 'CON' and r['state'] != 'unmeasured']
    con_decided = [r for r in con if r['state'] == 'decided']
    w_con = sum(r['weight_used'] for r in con)
    w_con_decided = sum(r['weight_used'] for r in con_decided)
    false_meta = data['meta'].get('false', {})
    # CU-8: the two headers are each reported under both weightings. The weighted
    # variant uses each row's named weight (corpus usage / counted rows / floor 1);
    # the equal variant counts every measured row once. The old key names keep their
    # old meaning (`construct_coverage` was weighted, `decision_coverage` equal) so
    # the dataset's existing figures do not move.
    return {
        'rows': len(rows),
        'measured': len(measured),
        'unmeasured': len(rows) - len(measured),
        'construct_weighted': pct(w_cov, w_measured),
        'construct_equal': pct(len(covered), len(measured)),
        'construct_covered_rows': len(covered),
        'construct_measured_rows': len(measured),
        'construct_weighted_num': w_cov,
        'construct_weighted_den': w_measured,
        'decision_weighted': pct(w_con_decided, w_con),
        'decision_equal': pct(len(con_decided), len(con)),
        'decision_weighted_num': w_con_decided,
        'decision_weighted_den': w_con,
        'construct_coverage': pct(w_cov, w_measured),
        'decision_rows': len(con),
        'decision_decided': len(con_decided),
        'decision_coverage': pct(len(con_decided), len(con)),
        # Soundness, reported beside coverage and never in its percentages: each FALSE-tier
        # finding once, plus the class register's per-class row-against entries (the same
        # differential row is charged to every class it rests on, so this is not a count of
        # distinct findings; the page says so).
        'false': (false_meta.get('tier_count', 0) + false_meta.get('register_entries', 0)
                  + false_meta.get('defect_count', 0)),
        'false_defects': false_meta.get('defect_count', 0),
        'false_defect_ids': false_meta.get('defect_ids', []),
        'false_by_area_defects': false_meta.get('by_area_defects', {}),
        'false_tier': false_meta.get('tier_count', 0),
        'false_register_entries': false_meta.get('register_entries', 0),
        'false_unattributed': len(false_meta.get('tier_unattributed', [])),
        'false_by_area': false_meta.get('by_area', {}),
        'false_by_area_tier': false_meta.get('by_area_tier', {}),
        'false_by_area_register': false_meta.get('by_area_register', {}),
        'false_register_by_class': false_meta.get('register_by_class', {}),
    }


# CU-9: the four numbers the per-merge trend records. They are the coverage page's own
# numbers — how wide the measured matrix is (measured, unmeasured), how deep the constraint
# lane reads (decided classes) and how sound it is (the open false count) — so the chart
# moves when the page's claims move and not otherwise.
HISTORY_NUMBERS = ('measured', 'unmeasured', 'decided_classes', 'false')


def snapshot_numbers(sha):
    """The numbers of the coverage snapshot committed at `sha`, or None if there is none.

    The trend is read from the metrics committed at the merge, never recomputed against
    today's rules and never carried backwards. A commit before the coverage dataset existed
    has no snapshot (None, not zeros). A snapshot that exists but is malformed is a hard
    error, so a broken point cannot be skipped silently. A commit object missing from this
    checkout is a hard error too: in a shallow or otherwise truncated history every old
    point would otherwise chart as "predates the coverage page" instead of failing.
    """
    def have(spec):
        return subprocess.run(['git', '-C', REPO, 'cat-file', '-e', spec],
                              capture_output=True, text=True).returncode == 0

    if not have(f'{sha}:{SNAPSHOT}'):
        # The path is absent. Tell that apart from the commit being absent: only the
        # former is a legitimate "the dataset did not exist yet".
        if not have(f'{sha}^{{commit}}'):
            raise SystemExit(
                f'coverage.snapshot_numbers: commit {sha} is not in this checkout; a shallow or '
                'otherwise truncated history cannot chart the coverage trend (fetch the full history)')
        return None
    r = subprocess.run(['git', '-C', REPO, 'show', f'{sha}:{SNAPSHOT}'],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f'coverage.snapshot_numbers: git show {sha}:{SNAPSHOT} failed: '
                         f'{r.stderr.strip()}')
    try:
        m = json.loads(r.stdout).get('metrics')
    except Exception as e:
        raise SystemExit(f'coverage.snapshot_numbers: cannot read {sha}:{SNAPSHOT}: {e}')
    if not m:
        raise SystemExit(f'coverage.snapshot_numbers: {sha}:{SNAPSHOT} has no metrics')
    # Before CU-6 `false` was a hard-coded 0, not a measurement, while the class register's
    # rows-against was already 6. Only a snapshot that recorded both halves (the FALSE tier
    # and the register entries) measured it; an earlier one is a gap, never a false zero.
    measured_false = 'false_tier' in m and 'false_register_entries' in m
    return {
        'rows': m.get('rows'),
        'measured': m.get('measured'),
        'unmeasured': m.get('unmeasured'),
        'decided_classes': m.get('decision_decided'),
        'false': m.get('false', 0) if measured_false else None,
        'construct_coverage': m.get('construct_coverage'),
        'decision_coverage': m.get('decision_coverage'),
    }


def history_entry(idx, sha, day, subject, source, nums):
    e = {'idx': idx, 'day': day, 'sha': sha, 'subject': subject, 'source': source, 'snapshot': None}
    if nums is None:
        for k in HISTORY_NUMBERS:
            e[k] = None
    else:
        e.update(nums)
        e['snapshot'] = sha
    return e


def build_history():
    """Per-merge coverage trend: the timeline's merge list, then the snapshot commits after it.

    The merge list is `timeline.json`'s (the dashboard's timeline). Its last entry predates
    the coverage dataset, so the commits after it that changed `coverage-universe.json` are
    appended from git; a sha already in the timeline is not repeated. The full reachable
    history is scanned, not just the first parent: the snapshot changes made on a feature
    branch must survive the no-ff merge into main, and on main the first-parent chain names
    the merge instead of the commit that made the change. Each entry carries the four numbers
    of the snapshot committed at that commit. A trailing snapshot that leaves the four numbers
    unchanged (the same state re-committed) is dropped, so regenerating after a commit is
    byte-identical instead of growing a point for the regeneration itself.
    """
    try:
        T = json.load(open(TIMELINE, encoding='utf-8'))
    except Exception as e:
        raise SystemExit(f'coverage.build_history: cannot read {TIMELINE}: {e}')
    if not isinstance(T, list) or not T:
        raise SystemExit('coverage.build_history: timeline.json is empty')
    entries = []
    for r in T:
        entries.append(history_entry(r['idx'], r['sha'], r['day'], r['subject'],
                                     'timeline', snapshot_numbers(r['sha'])))
    seen = {r['sha'] for r in T}
    log = subprocess.run(['git', '-C', REPO, 'log', '--format=%h%x09%ad%x09%s',
                          '--date=short', 'HEAD', '--', SNAPSHOT],
                         capture_output=True, text=True)
    if log.returncode != 0:
        raise SystemExit(f'coverage.build_history: git log failed: {log.stderr.strip()}')
    ext = []
    for line in reversed(log.stdout.splitlines()):
        sha, day, subject = line.split('\t', 2)
        if sha in seen:
            continue
        nums = snapshot_numbers(sha)
        if nums is None:
            continue
        ext.append(history_entry(len(entries) + len(ext), sha, day, subject, 'coverage-snapshot', nums))

    def four(e):
        return tuple(e[k] for k in HISTORY_NUMBERS)

    while len(ext) > 1 and four(ext[-1]) == four(ext[-2]):
        ext.pop()
    return {
        'note': ('Per-merge coverage trend. The merge list is scripts/todo-dashboard/timeline.json '
                 '(the dashboard\'s timeline); after its last entry, the commits in the full reachable history '
                 'that changed scripts/todo-dashboard/coverage-universe.json are appended from git. Each entry '
                 'records the four numbers this page charts — measured rows, unmeasured rows, decided classes '
                 'and the open false count — read from the metrics committed at that commit. A commit before '
                 'the coverage page existed carries nulls, never zeros: a missing snapshot is not zero coverage. '
                 'The false count is also null before CU-6, where the snapshot first measured its tier and '
                 'register halves; the earlier value was a stub, not a zero. A trailing re-commit that leaves the '
                 'four numbers unchanged is not repeated.'),
        'numbers': list(HISTORY_NUMBERS),
        'snapshot_path': SNAPSHOT,
        'merges': entries + ext,
    }


def write_history():
    hist = build_history()
    json.dump(hist, open(OUT_HIST, 'w'), indent=1)
    return hist


def esc(s):
    return str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def sparkline(points, key, label, color):
    """One small inline SVG line for a series of the trend (no script, no external asset).

    A None is a gap, not a zero: a number the snapshot did not measure is skipped, so an
    unmeasured point is never drawn as a measurement.
    """
    recorded = [(i, p[key]) for i, p in enumerate(points) if p[key] is not None]
    if not recorded:
        return (f'<div class="spark"><div class="k">{label}</div>'
                f'<div class="sub">no measured value in this series yet</div></div>')
    vals = [v for _, v in recorded]
    W, H, pad = 220, 60, 6
    lo, hi = min(vals), max(vals)
    n = len(points)
    xs = [pad + (W - 2 * pad) * (i / (n - 1) if n > 1 else 0.5) for i, _ in recorded]
    ys = [(H / 2 if hi == lo else H - pad - (H - 2 * pad) * (v - lo) / (hi - lo)) for v in vals]
    line = ' '.join(f'{x:.1f},{y:.1f}' for x, y in zip(xs, ys))
    dots = ''.join(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.5" fill="{color}"/>'
                   for x, y in zip(xs, ys))
    span = f'{vals[0]} → {vals[-1]}' if len(vals) > 1 else f'{vals[0]} only'
    return (f'<div class="spark"><div class="k">{label}</div>'
            f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="{label}: {vals[0]} to {vals[-1]}">'
            f'<polyline points="{line}" fill="none" stroke="{color}" stroke-width="2"/>{dots}</svg>'
            f'<div class="k"><b>{vals[-1]}</b> <span class="sub">{span} across {len(vals)} of '
            f'{n}; min {lo}, max {hi}</span></div></div>')


def history_html(history):
    """The trend chart and its recorded points (CU-9)."""
    entries = history['merges']
    points = [e for e in entries if e['measured'] is not None]
    if not points:
        return ('<div class="note"><b>Coverage trend.</b> No coverage snapshot is recorded yet, so '
                'there is nothing to chart; the file appears with the first coverage snapshot.</div>')
    sparks = ''.join([
        sparkline(points, 'measured', 'Measured rows', '#1e6b24'),
        sparkline(points, 'unmeasured', 'Unmeasured rows', '#a3560b'),
        sparkline(points, 'decided_classes', 'Decided classes', '#1d4ed8'),
        sparkline(points, 'false', 'False signals', '#b42318'),
    ])
    rows = ''.join(
        f'<tr><td>{esc(e["day"])}</td><td><code>{esc(e["sha"])}</code></td>'
        f'<td>{esc(e["subject"])}</td><td class="n">{e["rows"]}</td>'
        f'<td class="n">{e["measured"]}</td><td class="n">{e["unmeasured"]}</td>'
        f'<td class="n">{e["decided_classes"]}</td>'
        f'<td class="n">{"—" if e["false"] is None else e["false"]}</td></tr>'
        for e in points)
    n_timeline = sum(1 for e in entries if e['source'] == 'timeline')
    n_ext = sum(1 for e in entries if e['source'] == 'coverage-snapshot')
    n_blank = len(entries) - len(points)
    false_points = [e for e in points if e['false'] is not None]
    false_from = ('' if not false_points else
                  f' The false series begins at <code>{esc(false_points[0]["sha"])}</code>, '
                  f'where the snapshot first recorded both the FALSE tier and the register entries; '
                  f'before that the count was a hard-coded stub, so it is a dash, not a zero.')
    return f"""<div class="note"><b>Coverage trend (CU-9).</b> One point per timeline merge, plus each
commit after the last one that changed the coverage snapshot, from
<i>scripts/todo-dashboard/coverage-history.json</i>, charting the same four numbers: measured rows,
unmeasured rows, decided classes and the open false count. The dashboard's timeline (<i>timeline.json</i>)
lists {n_timeline} merge{'' if n_timeline == 1 else 's'}; {n_ext} snapshot-changing commit{'' if n_ext == 1 else 's'}
after its last entry are appended from git (a trailing re-commit that leaves the four charted numbers
unchanged is not repeated, so this is fewer than <code>git log</code> finds for the file). {len(points)}
entries have a snapshot; the other {n_blank} predate the coverage page and carry no numbers — a missing
snapshot is not zero coverage.{false_from}</div>
<div class="trend">{sparks}</div>
<table class="small"><thead><tr><th>Day</th><th>Commit</th><th>Subject</th><th class="n">Rows</th>
<th class="n">Measured</th><th class="n">Unmeasured</th><th class="n">Decided classes</th>
<th class="n">False</th></tr></thead><tbody>{rows}</tbody></table>
"""


def write_html(data, m, history):
    by_area = {}
    for r in data['rows']:
        by_area.setdefault(r['area'], []).append(r)
    pill = {'read': 'read', 'parsed': 'parsed', 'decided': 'decided', 'rendered': 'rendered', 'partial': 'partial',
            'refused': 'refused', 'unmeasured': 'unmeasured'}
    gaps = data['meta'].get('gaps', [])
    gaps_html = ''
    if gaps:
        items = ''.join(f"<li><b>{g['area']}</b> — {g['clause']}: {g['title']} <i>({g['reason']})</i></li>"
                        for g in gaps)
        gaps_html = ('<div class="note"><b>Known gaps in the universe.</b> Clauses the inventory names '
                     'but gives no row of its own, so they carry no state here; they are listed, not hidden:'
                     f'<ul>{items}</ul></div>')
    body_rows = []
    def pc(v):
        return 'n/a' if v is None else f'{v}%'
    false_by_area = m.get('false_by_area', {})
    tier_by_area = m.get('false_by_area_tier', {})
    register_by_area = m.get('false_by_area_register', {})
    defects_by_area = m.get('false_by_area_defects', {})
    for area, rs in by_area.items():
        measured = sum(1 for r in rs if r['state'] != 'unmeasured')
        n_tier = tier_by_area.get(area, 0)
        n_register = register_by_area.get(area, 0)
        n_defect = defects_by_area.get(area, 0)
        body_rows.append(f'<tr class="area"><td colspan="6"><b>{area}</b> — {len(rs)} rows, '
                         f'{measured} with measured evidence, {sum(1 for r in rs if r["state"] == "unmeasured")} unmeasured, '
                         f'<b>soundness {false_by_area.get(area, 0)}</b> ({n_tier} FALSE-tier '
                         f'finding{"" if n_tier == 1 else "s"} + {n_register} class-register '
                         f'row-against entr{"y" if n_register == 1 else "ies"} + {n_defect} register wrong-statement '
                         f'defect{"" if n_defect == 1 else "s"})</td></tr>')
        for r in rs:
            st = pill.get(r['state'], r['state'])
            ev = r['evidence'] or ''
            if r['note'] and r['note'] != r['evidence']:
                ev = f'{ev}<br><span class="sub">{r["note"]}</span>' if ev else r['note']
            if r.get('evidence_links'):
                links = '<br>' + ' · '.join(
                    f'<a class="lnk" href="{esc(l["href"])}">{esc(l["path"])}</a>'
                    for l in r['evidence_links'])
                ev = f'{ev}{links}' if ev else links
            if r['clauses']:
                cl = '<br>'.join(f'<span class="cid">{c["id"]}</span> '
                                 f'<span class="cno">{c["clause"]}</span>' for c in r['clauses'])
            elif r['kind'] == 'CON':
                cl = '<span class="cno">class register</span>'
            else:
                cl = '<span class="cno">no normative clause</span>'
            if r['weight_used'] is None:
                wt = '—'
            else:
                wt = f'{r["weight_used"]} <span class="sub">· {r["weight_source"]}</span>'
            body_rows.append(f'<tr><td class="n">{r["kind"]}</td><td>{r["name"]}</td><td class="cl">{cl}</td>'
                             f'<td><span class="pill {r["state"]}">{st}</span></td>'
                             f'<td class="n">{wt}</td><td class="ev">{ev}</td></tr>')
    false_src = (f"{m['false_tier']} open FALSE-tier finding{'' if m['false_tier'] == 1 else 's'} in the dashboard"
                 if m['false_tier'] else "the dashboard's FALSE tier is empty today")
    if m['false_unattributed']:
        false_src += f"; {m['false_unattributed']} finding(s) name no coverage row and are not attributed"
    reg_by_class = m.get('false_register_by_class', {})
    reg_parts = ', '.join(f"`{name}` {n}" for name, n in sorted(reg_by_class.items()) if n) or '0'
    false_rule = ('A <i>soundness</i> count beside an area\'s row count joins two inputs and never '
                  'enters a percentage. The dashboard\'s <i>FALSE</i> tier '
                  '(<i>scripts/todo-dashboard/ds_open.json</i>) is open wrong-statement findings, '
                  'each counted once in every area whose coverage row id or CON class name it '
                  'names; one that names no row is reported as unattributed. A finding naming '
                  'rows in more than one area is therefore counted in each of their headers but '
                  'once in the card total, so the headers can sum above it. The class register\'s '
                  '<i>Table rows against</i> is the differential-table rows a class has against '
                  'its hand-computed answer, and its column is per class cell: the census charges '
                  'one row against to every class the row rests on, so a row resting on three '
                  'classes is three entries. The register half is therefore an entry count, not a '
                  'count of distinct findings. The register\'s own open wrong-statement defects '
                  '(<i>docs/constraint-class-defects.json</i>, kind <i>wrong-statement</i>) are a third '
                  f'input, counted once in the area of the classes they cap ({m["false_defects"]} today: '
                  f'{", ".join(m["false_defect_ids"]) or "none"}). '
                  f'{false_src[0].upper()}{false_src[1:]}; the register\'s entries are {reg_parts}. '
                  'Soundness is shown beside coverage and never folded into a percentage. ')
    html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>SysML v2 coverage — Sysprose</title>
<style>
body{{font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;padding:24px;background:#faf9f5;color:#1f1e1d}}
h1{{font-size:26px;margin:0 0 4px}} .lead{{color:#6e6a63;margin:0 0 18px}}
.cards{{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:0 0 16px}}
.card{{background:#fff;border:1px solid #e8e5dc;border-radius:8px;padding:14px 16px}}
.card .k{{color:#6e6a63;font-size:12.5px}} .card .v{{font-size:26px;font-weight:600;margin-top:2px}}
.card .v.eq{{font-weight:600}} .card .vs{{font-size:12.5px;font-weight:500;color:#6e6a63}}
table{{border-collapse:collapse;width:100%}} th,td{{text-align:left;padding:5px 8px;border-bottom:1px solid #f0ede5;vertical-align:top}}
th{{font-size:12.5px;color:#6e6a63;font-weight:600}} td.n,th.n{{text-align:right;white-space:nowrap}}
tr.area td{{background:#fcfbf8;padding-top:10px;border-bottom:1px solid #e8e5dc}}
.pill{{display:inline-block;padding:1px 7px;border-radius:9px;font-size:11.5px;font-weight:600}}
.pill.read{{background:#e7f4e8;color:#1e6b24}} .pill.parsed{{background:#eef6ee;color:#3d6b41}} .pill.decided{{background:#dff3e2;color:#14532d}}
.pill.rendered{{background:#e6f0fb;color:#1d4ed8}}
.pill.partial{{background:#fff4e5;color:#a3560b}} .pill.refused{{background:#f2f0ff;color:#5925dc}}
.pill.unmeasured{{background:#f4f2ee;color:#6e6a63}}
.ev{{color:#6e6a63;font-size:12.5px}} .sub{{color:#8a857c}}
.ev a.lnk{{color:#1d4ed8;text-decoration:none}} .ev a.lnk:hover{{text-decoration:underline}}
.trend{{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}}
.spark{{background:#fff;border:1px solid #e8e5dc;border-radius:8px;padding:10px 12px;min-width:200px}}
.spark svg{{width:100%;height:60px;display:block}} .spark .k{{font-size:12.5px;color:#6e6a63}}
table.small td,table.small th{{font-size:12.5px}}
.cid{{font-weight:600;color:#3d3a35}} .cno{{color:#6e6a63;font-size:12.5px}}
.note{{background:#fff;border:1px solid #e8e5dc;border-radius:8px;padding:14px 16px;margin-top:16px;color:#3d3a35;font-size:13.5px}}
</style></head><body>
<h1>SysML v2 coverage</h1>
<p class="lead">The reference universe of the SysML v2 areas and what is <b>measurably</b> covered.
The denominators are stated: {m['rows']} rows defined, <b>{m['measured']}</b> measured,
<b>{m['unmeasured']}</b> unmeasured. <a href="standalone.html">← back to the dashboard</a></p>
<div class="cards">
  <div class="card"><div class="k">Construct coverage — two weights</div>
    <div class="v">{pc(m['construct_weighted'])} <span class="vs">weighted</span></div>
    <div class="v eq">{pc(m['construct_equal'])} <span class="vs">equal</span></div>
    <div class="k">read / parsed / decided / rendered over the {m['construct_measured_rows']} measured rows. Weighted uses each row's named weight (corpus usage / counted rows, floor 1: {m['construct_weighted_num']} of {m['construct_weighted_den']}); equal counts every measured row once ({m['construct_covered_rows']} of {m['construct_measured_rows']}). The weighted total adds corpus models (TXT rows), counted worklist rows (CON rows) and floors of 1 (API, GRAPH), so it mixes units; the equal figure counts rows only.</div></div>
  <div class="card"><div class="k">Decision coverage (constraint lane) — two weights</div>
    <div class="v">{pc(m['decision_weighted'])} <span class="vs">weighted</span></div>
    <div class="v eq">{pc(m['decision_equal'])} <span class="vs">equal</span></div>
    <div class="k">decided of the {m['decision_rows']} measured constraint classes (level ≥ tested). Weighted uses the register's counted rows ({m['decision_weighted_num']} of {m['decision_weighted_den']}); equal counts every class once ({m['decision_decided']} of {m['decision_rows']}).</div></div>
  <div class="card"><div class="k">Soundness signals (not folded in)</div><div class="v">{m['false']}</div>
    <div class="k">{m['false_tier']} FALSE-tier finding(s) + {m['false_register_entries']} register row-against entries + {m['false_defects']} register wrong-statement defect(s) = {m['false']}; entries are not distinct findings. Soundness not folded in: {false_src}, plus {m['false_register_entries']} per-class row-against entries in the class register (a differential-table row against is charged once for every class cell it rests on, so this half counts entries, not distinct findings); a FALSE-tier finding naming rows in two areas counts in both headers but once here; shown beside each area's row count, never in a percentage</div></div>
  <div class="card"><div class="k">Unmeasured</div><div class="v">{m['unmeasured']}</div>
    <div class="k">rows with no mechanical evidence yet (pinned probes fill them as they land)</div></div>
</div>
{history_html(history)}
<table>
<thead><tr><th class="n">Kind</th><th>Construct / class</th><th>Clause</th><th>State</th><th class="n">Weight (source)</th><th>Evidence</th></tr></thead>
<tbody>{''.join(body_rows)}</tbody></table>
<div class="note"><b>How this was computed.</b> Rows come from
<i>scripts/todo-dashboard/coverage-universe-source.json</i>, the normative clause inventory: KerML 8.3
metaclasses, SysML v2 Part 1 §7 textual construct clauses, §8.2.3 / §9.2.20 standard view definitions,
and the Systems Modeling API and Services §7.2 / §8.1.3 service clauses; the class register
(<i>docs/CONSTRAINT-CLASSES.md</i>) supplies the CON rows. Each clause-bearing row cites its clause id and
number in the <i>Clause</i> column; the CON rows name the class register, and an unclaused row says so. The
row ids are the aliases the matrix has always used, so re-keying the universe to the clauses did not move a
row's state. A row with no clause in the adopted documents (the <i>Other</i>
API group's POST /transform and /validate; no rendering clause for the Browser, Grid and Geometry views) says so
and is never given an invented clause. A TXT row is <i>read</i> where a pinned probe
(<i>scripts/todo-dashboard/probes/</i>, run by <i>probes/run.ts</i> over the four decision surfaces) reaches a
row and quotes its sentence — the corpus usage count and <i>corpus.test.ts</i>'s parse evidence are kept beside
it, not substituted for it; a construct that files no row or only a structural read is <i>partial</i>, and a <i>partial</i> row is measured but is not in the construct-coverage numerator, so a row that was only parsed before drops out of it. A CON
row is <i>decided</i> when its class level is
<i>differential-tested</i> or <i>tested</i>, <i>partial</i> when <i>experimental</i>, <i>refused</i> when
<i>fenced</i>/<i>unpinned</i>; a GRAPH row is <i>rendered</i> where an E2E spec asserts the view kind's
panel (<i>test/e2e/</i>); an API row is <i>decided</i> where a conformance test asserts the group's
endpoints (<i>test/conformance/</i>, CONFORMANCE §3–4). <b>Weights are named per row.</b> The Weight
column carries the weight the weighted variant counts and its source: a TXT row is weighted by
<i>corpus usage</i> (the models of the 637-model corpus that use the construct; a construct no corpus
model uses keeps a floor of 1, so a measured row never vanishes from the denominator); a CON row is
weighted by the class register's <i>Rows</i> column (<i>counted rows</i> — a worklist row of the
corpus; no per-class generator model count is recorded in this repository, so the corpus row count
stands in for it); an API or GRAPH row has no such count, so it counts 1. Both headers report two
variants so no single percentage hides the choice: <i>weighted</i> uses each row's named weight, and
<i>equal</i> counts every measured row once. {false_rule}KERML rows stay unmeasured here: no test pins the metaclass itself, and an API group whose
endpoints this build does not ship stays unmeasured too (the <i>Other</i> group: POST /transform and
/validate). The app's 17 views include the 11 standard view rows here; the four annotation primitives the
earlier 02 §2.2 extraction dropped now have rows of their own. Pinned probes fill the remaining unmeasured
rows as they land.</div>
{gaps_html}
</body></html>"""
    open(OUT_HTML, 'w', encoding='utf-8').write(html)


def build():
    data = build_universe()
    data['meta']['generated'] = os.popen('date -Is').read().strip()
    data['metrics'] = metrics(data)
    history = write_history()
    json.dump(data, open(OUT_JSON, 'w'), indent=1)
    write_html(data, data['metrics'], history)
    m = data['metrics']
    points = [e for e in history['merges'] if e['measured'] is not None]
    trend = (f'; trend {len(points)} point{"" if len(points) == 1 else "s"} of '
             f'{len(history["merges"])} entries ({points[0]["measured"]} -> {points[-1]["measured"]} measured rows)'
             if points else '; trend has no snapshot yet')
    print(f'universe: {m["rows"]} rows in {len(data["meta"]["areas"])} areas — measured {m["measured"]}, '
          f'unmeasured {m["unmeasured"]}; construct coverage {m["construct_weighted"]}% weighted / '
          f'{m["construct_equal"]}% equal; decision coverage {m["decision_weighted"]}% weighted / '
          f'{m["decision_equal"]}% equal ({m["decision_decided"]}/{m["decision_rows"]} constraint classes)'
          f'{trend}')


if __name__ == '__main__':
    build()
