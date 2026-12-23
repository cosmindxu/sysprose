#!/usr/bin/env python3
"""Random structured actions with the steps a run of them performs, worked out from the structure and the values.

usage: gen-action-run-oracle.py <seed> <count>   > cases.json

A body is a sequence of blocks: a step, a `decide` whose guarded branches (and `else`) meet at a `merge`, or a `fork` whose
branches meet at a `join`. Guards are over Booleans with a value, or one that has none. `steps` are the actions performed,
sorted; `stuck` marks a run that comes to a decision it cannot make: a guard with no value, no guard that holds and no
`else`, or two that hold. (SysML v2 §7.17.3 a decide node takes exactly one way on; §7.17.4, §7.17.5 for the shorthands.)
"""
import json, random, sys

seed, count = int(sys.argv[1]), int(sys.argv[2])
random.seed(seed)


def case():
    vals = {f'v{i}': random.choice([True, False]) for i in range(3)}
    vals['u'] = None
    n = [0]
    text = []

    def fresh(k):
        n[0] += 1
        return f'{k}{n[0]}'

    def value(g):
        neg = g.startswith('not ')
        v = vals[g[4:] if neg else g]
        return None if v is None else v != neg

    def block(depth, entry):
        """Writes a block led to by `entry` ('then ' or ''), and returns (name of its last node, how to run it)."""
        kind = random.choice(['step', 'step', 'decide', 'fork']) if depth < 2 else 'step'
        if kind == 'step':
            a = fresh('a')
            text.append(f'{entry}action {a};')
            return a, lambda ran: ran.append(a) or True
        k = random.randint(2, 3)
        node, end = fresh('d' if kind == 'decide' else 'f'), fresh('m' if kind == 'decide' else 'j')
        text.append(f"{entry}{'decide' if kind == 'decide' else 'fork'} {node};")
        firsts = [fresh('b') for _ in range(k)]
        guards = None
        if kind == 'decide':
            x = random.choice(['v0', 'v1', 'v2'] + (['u'] if random.random() < 0.15 else []))
            y = random.choice(['v0', 'v1', 'v2'])
            guards = random.choice([[x, f'not {x}', 'else'], [x, 'else', None], [x, y, 'else']])[:k]
            if k == 3 and guards[2] is None:
                guards = [x, y, 'else']
            for g, b in zip(guards, firsts):
                text.append(f'else {b};' if g == 'else' else f'if {g} then {b};')
        else:
            for b in firsts:
                text.append(f'then {b};')
        runs = []
        for b in firsts:
            text.append(f'action {b};')
            if random.random() < 0.4:
                last, r = block(depth + 1, 'then ')
                runs.append((b, r))
            else:
                runs.append((b, None))
            text.append(f'then {end};')
        text.append(f"{'merge' if kind == 'decide' else 'join'} {end};")

        def branch(i, ran):
            ran.append(runs[i][0])
            return runs[i][1](ran) if runs[i][1] else True

        def go(ran):
            if kind == 'fork':
                return all([branch(i, ran) for i in range(k)])
            vs = [value(g) for g in guards if g != 'else']
            if any(v is None for v in vs):
                return False
            holds = [i for i, g in enumerate(guards) if g != 'else' and value(g)]
            if len(holds) > 1:
                return False
            if not holds and 'else' not in guards:
                return False
            return branch(holds[0] if holds else guards.index('else'), ran)
        return end, go

    blocks = []
    text.append('first start;')
    for _ in range(random.randint(1, 3)):
        blocks.append(block(0, 'then ')[1])
    text.append('then done;')
    ran, ok = [], True
    for b in blocks:
        ok = b(ran)
        if not ok:
            break
    attrs = ' '.join(f'attribute {k} : ScalarValues::Boolean{"" if v is None else " = " + str(v).lower()};' for k, v in vals.items())
    return {'text': f'package G {{ action M {{ {attrs} {" ".join(text)} }} }}', 'stuck': not ok, 'steps': sorted(ran)}


print(json.dumps({'from': f'scripts/gen-action-run-oracle.py {seed} {count}', 'cases': [case() for _ in range(count)]}, indent=0))
