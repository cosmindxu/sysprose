#!/usr/bin/env python3
"""How severe each open item of TODO.md is: FALSE (a known wrong answer), WEAKER, POLISH or HELD.

One reading for all who count them. `series2.py` classes the open items of the dashboard with it, and
`npm run metrics` runs this file for the number of known wrong answers, so the two say the same of the
same TODO.md. An item is one `- [ ] **title**` bullet; one bullet may name several faults.

usage: severity.py [TODO.md]     one JSON line: {"FALSE": n, "WEAKER": n, "POLISH": n, "HELD": n, "items": {"FALSE": [titles], ...}}

The class of an item, first match:
  1. the labels given by hand or by a pass, by the entry's id: `label_overrides.json`, `labels_extra.json`,
     `classified.json`. The id of a title is the one of the last refresh (`entries_final.json`); a title
     written anew since keeps the id of the one it replaces, matched as `entries.py` matches them;
  2. the section it stands in (`FALSE_SECTIONS`): what an independent reading found is a wrong answer;
  3. a keyword rule. Items classed by it are reported as `provisional` by `refresh.py`.
"""
import difflib, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
CLASSES = ('FALSE', 'WEAKER', 'POLISH', 'HELD')
# Every open item of a section whose heading starts so is a wrong answer; keep other work out of it.
FALSE_SECTIONS = ('Wrong answers an independent reading found',)


def norm(s):
    s = re.sub(r'`', '', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s.rstrip('.').strip()


def parse(text):
    """The open items of a TODO.md: title -> {body, tag, section}."""
    out = {}
    lines = text.split('\n')
    sec = ''
    i = 0
    while i < len(lines):
        if lines[i].startswith('## '):
            sec = lines[i][3:].strip()
        m = re.match(r'^- \[( |x|X)\] \*\*(.*)$', lines[i])
        if m:
            checked = m.group(1) != ' '
            rest = m.group(2)
            j = i
            while '**' not in rest and j + 1 < len(lines) and not lines[j + 1].startswith('- ['):
                j += 1
                rest += ' ' + lines[j].strip()
            title = norm(rest.split('**', 1)[0])
            k = i + 1
            body = [lines[i]]
            while k < len(lines) and not lines[k].startswith('- [') and not lines[k].startswith('## '):
                body.append(lines[k]); k += 1
            btxt = re.sub(r'\s+', ' ', ' '.join(body)).strip()
            tags = re.findall(r'\[([^\]\[]{3,70})\]\s*$', btxt)
            if not checked:
                out[title] = dict(body=btxt, tag=tags[-1] if tags else '', section=sec)
            i = k
        else:
            i += 1
    return out


def likeness(old, old_tag, new, new_tag):
    """How alike two titles are; REWRITTEN and more is one item written anew."""
    return difflib.SequenceMatcher(None, old.lower(), new.lower()).ratio() + (0.15 if old_tag and old_tag == new_tag else 0)


REWRITTEN = 0.62


def by_rule(title, body, section):
    """The class of an item no pass has labelled: its section, else its words."""
    if section.startswith(FALSE_SECTIONS):
        return 'FALSE'
    t = (title + ' ' + body[:1800]).lower()
    if re.search(r'false verdict|known_false|known-false|false witness|false pass|wrong answer|loses |overwrit|silently|hangs|livelock|crash|differs from (its|the) saved|page and (the )?file|reads t where f|reads f where t', t):
        return 'FALSE'
    if re.search(r'awaits (user )?decision|hold:|parked|waits on', t):
        return 'HELD'
    if re.search(r'abstain|sound[, ]+(but )?(only )?weaker|unknown where|inconclusive|loud', t) and 'optional' not in title.lower():
        return 'WEAKER'
    return 'POLISH'


def load(name, default):
    p = os.path.join(HERE, name)
    return json.load(open(p, encoding='utf-8')) if os.path.exists(p) else default


def by_label(eid):
    """The class a pass or a person gave the entry `eid`, or None."""
    over = load('label_overrides.json', {}).get(str(eid), {})
    if 'cls_last' in over:
        return over['cls_last']
    extra = load('labels_extra.json', {}).get(str(eid))
    final = {x['id']: x for x in load('classified.json', {'final': []})['final']}
    return final[eid]['cls_last'] if eid in final else extra['cls_last'] if extra else None


def known_ids(titles, entries):
    """title -> entry of the last refresh, for the items that are one of its open entries, rewritten or not."""
    left = {e['title']: e for e in entries if e['closed_idx'] is None}
    out = {}
    for t in titles:
        if t[:140] in left:
            out[t] = left.pop(t[:140])
    for old, e in list(left.items()):
        best = max((t for t in titles if t not in out), key=lambda t: likeness(old, e['tag'], t, titles[t]['tag']), default=None)
        if best is not None and likeness(old, e['tag'], best, titles[best]['tag']) >= REWRITTEN:
            out[best] = e
    return out


def severities(text):
    """title -> class, for every open item of a TODO.md."""
    items = parse(text)
    known = known_ids(items, load('entries_final.json', []))
    out = {}
    for title, x in items.items():
        e = known.get(title)
        # what the last refresh settled by a label or a narrowing is in the entry; a rule's answer is worked out again
        label = by_label(e.get('split_from') or e['id']) if e else None
        out[title] = label or (e['cls_last'] if e and not e['provisional'] else by_rule(title, x['body'], x['section']))
    return out


if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', '..', 'TODO.md')
    got = severities(open(path, encoding='utf-8').read())
    items = {c: [t for t, k in got.items() if k == c] for c in CLASSES}
    print(json.dumps({**{c: len(items[c]) for c in CLASSES}, 'items': items}))
