#!/usr/bin/env python3
"""Random functions on components, the flows between them and what carries those, with the findings worked out apart.

usage: gen-exchange-oracle.py <seed> <count>   > cases.json

Every function has the same definition, and so has every component, so nothing but the usage says which is which. The rules
are Arcadia's as src/validation/rules-allocation.ts states them:
 exchange-allocation       a flow is carried by one connection between the components its two functions run on, leaving
                           through an `out` and arriving through an `in` of its item; or by a chain of them, end to end.
 exchange-unallocated      where some flow is allocated, one between functions on two components is.
 function-port-allocation  a parameter is carried by a port of its function's component, of its item and its direction.
A finding on any allocation of a flow is the flow's. `cross-subsetting-crossed-feature` (SysML v2 §8.4.9.1): what an end of a
binary connection crosses starts with the other end. For a typed flow, `wrong` lists those whose end does not fit the
definition: it has a finding, or is said not to be judged.
"""
import json, random, sys

seed, count = int(sys.argv[1]), int(sys.argv[2])
random.seed(seed)
HEAD = ('item def I; item def J; port def PI { out item i : I; } port def PJ { out item j : J; } '
        'part def C { port oi : PI; port ii : ~PI; port oj : PJ; port ij : ~PJ; } part c0 : C; part c1 : C; part c2 : C; '
        'action def F { out item oi : I; in item ii : I; out item oj : J; in item ij : J; }')


def case():
    t, want = [HEAD], set()
    host = {}
    for k in range(4):
        host[k] = random.randrange(3)
        t.append(f'action f{k} : F; allocate f{k} to c{host[k]};')
    links = []
    for k in range(random.randint(2, 5)):
        a, b = random.sample(range(3), 2)
        x = random.choice('ij')
        links.append((a, b, x))
        t.append(f'connection l{k} connect c{a}.o{x} to c{b}.i{x};')
    flows, carried = [], {}
    for k in range(random.randint(1, 4)):
        a, b = random.sample(range(4), 2)
        x = random.choice('ij')
        flows.append((a, b, x))
        t.append(f'flow w{k} of {x.upper()} from f{a}.o{x} to f{b}.i{x};')
        n = random.choice([0, 1, 1, 1, 2])
        carried[k] = random.sample(range(len(links)), min(n, len(links)))
        for l in carried[k]:
            t.append(f'allocation z{k}_{l} allocate w{k} to l{l};')
    opted = any(carried.values())
    for k, (a, b, x) in enumerate(flows):
        ha, hb = host[a], host[b]
        c = carried[k]
        if not c:
            if opted and ha != hb:
                want.add(f'exchange-unallocated w{k}')
            continue
        fits = False
        if len(c) == 1:
            fits = links[c[0]] == (ha, hb, x)
        else:
            for p, q in (c, c[::-1]):
                (a1, b1, x1), (a2, b2, x2) = links[p], links[q]
                fits = fits or (a1 == ha and b1 == a2 and b2 == hb and x1 == x2 == x and ha != hb)
        if not fits:
            want.add(f'exchange-allocation w{k}')
    for k in range(random.randint(0, 3)):
        f, d, x = random.randrange(4), random.choice('oi'), random.choice('ij')
        c, e, y = random.randrange(3) if random.random() < 0.5 else host[f], random.choice([d, d, 'o', 'i']), random.choice([x, x, 'i', 'j'])
        t.append(f'allocation y{k} allocate f{f}.{d}{x} to c{c}.{e}{y};')
        if (c, e, y) != (host[f], d, x):
            want.add(f'function-port-allocation y{k}')
    t.append('part def H { part toD : Dv; } part def Dv { part toH : H; }')
    for k in range(2):
        p, q = random.choice(['dv', 'hub', 'z']), random.choice(['hub', 'dv', 'z'])
        member = {'dv': 'toH', 'hub': 'toD', 'z': 'toH'}
        t.append(f'connection def K{k} {{ end part hub : H crosses {p}.{member[p]}; end part dv : Dv crosses {q}.{member[q]}; part z : Dv; }}')
        if p != 'dv':
            want.add(f'cross-subsetting-crossed-feature K{k}::hub')
        if q != 'hub':
            want.add(f'cross-subsetting-crossed-feature K{k}::dv')
    t.append('part def Tank { out item w : I; } part def Pump { in item w : I; } flow def WF { end src : Tank; end dst : Pump; }')
    wrong, right = [], []
    for k in range(2):
        s, d = random.choice(['Tank', 'Tank', 'Other']), random.choice(['Pump', 'Pump', 'Sink'])
        body = f'part a : {s}; part b : {d};'
        flow = f'flow g{k} : WF from a.w to b.w;'
        t.append(f'part def S{k} {{ {body} {flow} }}' if random.random() < 0.5 else f'part def B{k} {{ {body} }} part def S{k} :> B{k} {{ {flow} }}')
        (right if (s, d) == ('Tank', 'Pump') else wrong).append(f'S{k}::g{k}')
    t.append('part def Other { out item w : I; } part def Sink { in item w : I; }')
    return {'text': 'package G { ' + ' '.join(t) + ' }', 'want': sorted(want), 'wrong': wrong, 'right': right}


print(json.dumps({'from': f'scripts/gen-exchange-oracle.py {seed} {count}', 'cases': [case() for _ in range(count)]}, indent=0))
