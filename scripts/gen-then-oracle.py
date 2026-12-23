#!/usr/bin/env python3
"""Random action bodies with the successions SysML v2 §7.17.4 and §7.17.5 give them, worked out from the statements alone.

usage: gen-then-oracle.py <seed> <count>   > cases.json

The source of a `then` is "the nearest occurrence lexically previous to the then": the step (action or control node) written
last before it, or the one a `first x;` names, whichever is later. A succession, guarded or not, is not one. Each case is the
text and its edges `source>target[guard]`; an unnamed step is `#n`, n counting the steps of the body. `none` marks a body
with a `then` that nothing leads to, or a `first x;` that no `then` follows: refused.
"""
import json, random, sys

seed, count = int(sys.argv[1]), int(sys.argv[2])
random.seed(seed)


def case():
    n = random.randint(3, 6)
    names = [f'a{i}' for i in range(n)]
    body, edges, near, none = [], [], None, False   # near: (label, by `first`, used)
    steps = 0
    todo = names[:]

    def lead(target, guard=''):
        nonlocal near, none
        if near is None:
            none = True
            return
        edges.append(f'{near[0]}>{target}{guard}')
        near = (near[0], near[1], True)

    def closed():
        nonlocal none
        if near is not None and near[1] and not near[2]:
            none = True

    while todo or random.random() < 0.55:
        r = random.random()
        if todo and r < 0.45:
            name = todo.pop(0)
            kind = random.choice(['action', 'action', 'fork', 'merge', 'decide', 'join'])
            label = name
            then = near is not None and random.random() < 0.35
            if then:
                lead(label)
            closed()
            body.append(('then ' if then else '') + f'{kind} {name}' + random.choice([';', ';', ' { doc /* n */ }']))
            near = (label, False, False)
            steps += 1
        elif r < 0.52:
            then = near is not None and random.random() < 0.5
            label = f'#{steps}'
            if then:
                lead(label)
            closed()
            body.append(('then ' if then else '') + random.choice(['fork;', 'decide;', 'merge;']))
            near = (label, False, False)
            steps += 1
        elif r < 0.60:
            x = random.choice(names + ['start'])
            closed()
            body.append(f'first {x};')
            near = (x, True, False)
        elif r < 0.70:
            x, y = random.choice(names + ['start']), random.choice(names + ['done'])
            body.append(f'first {x} then {y};')
            edges.append(f'{x}>{y}')
        elif r < 0.86:
            y = random.choice(names + ['done'])
            body.append(f'then {y};')
            lead(y)
        elif r < 0.95:
            y, g = random.choice(names + ['done']), random.choice(['c', 'not c'])
            body.append(f'if {g} then {y};')
            lead(y, f'[{g}]')
        else:
            body.append(random.choice(['doc /* text */', f'attribute k{len(body)} : ScalarValues::Real;']))
    closed()
    text = 'package G { action def M { attribute c : ScalarValues::Boolean; ' + ' '.join(body) + ' } }'
    return {'text': text, 'none': none, 'edges': sorted(edges)}


print(json.dumps({'from': f'scripts/gen-then-oracle.py {seed} {count}', 'cases': [case() for _ in range(count)]}, indent=0))
