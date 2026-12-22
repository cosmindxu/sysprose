"""Random contract decompositions with bounds in mixed units (and with `nest`, inside a box) with the answer computed from the definition of refinement, not by Sysprose.

  python3 scripts/gen-refinement-oracle-units.py [seed] [how many] [nest] > test/fixtures/verification/refinement-oracle-units.json

Needs `z3` on the PATH. Each case is a system of two to four parts of one or two types, wired by `bind` and item flows
that name the parts, a contract for each part and one for the system. `verdict` is obligations (3) and (4) of contract
refinement (Cimatti, Tonetta 2015) put to z3 directly over one symbol for each part's feature; `cuts` counts the minimal
sets of one and of two contracts whose loss lets the system contract fail. At most a few cases of each answer are kept.
"""
import collections, itertools, json, random, subprocess, sys
random.seed(int(sys.argv[1]) if len(sys.argv) > 1 else 7); out=[]
def smt(decls,asserts):
    t=''.join(f'(declare-const {d} Real)' for d in decls)+''.join(f'(assert {a})' for a in asserts)+'(check-sat)'
    return subprocess.run(['z3','-in'],input=t,capture_output=True,text=True).stdout.strip()
UN={'m':1,'mm':1000,'km':0.001}
def q(v):
    u=random.choice(list(UN)); x=v*UN[u]; return (repr(round(x,6)) if x%1 else f'{x:.1f}')+f' [{u}]'
NEST=len(sys.argv)>3
for k in range(int(sys.argv[2]) if len(sys.argv) > 2 else 160):
    n=random.randint(2,4); types=[f'T{random.randint(1,2)}' for _ in range(n)]; parts=[f'p{i}' for i in range(n)]
    used=sorted(set(types)); C={}
    for t in used:
        a=random.choice([None,None,1,2]) if t=='T1' else random.randint(1,3)
        g=(random.choice(['>=','>=','>=','<=']),random.randint(2,9),random.choice(['out','out','rel']))
        C[t]=(a,g)
    wires=[]
    for j in range(1,n):
        if random.random()<0.95: wires.append((random.randrange(j),j,random.choice(['bind','flow'])))
    last=random.randrange(n); other=random.choice([None,random.randrange(n),random.randrange(n)]); th=random.randint(1,4); op='>='; sysA=random.randint(2,6)
    W='box.' if NEST else ''
    lines=['package G { private import SI::*;']
    for t in used: lines.append(f'  part def {t} {{ attribute i : ISQ::LengthValue; attribute o : ISQ::LengthValue; }}')
    for t in used:
        a,(gop,c,kind)=C[t]
        lines.append(f'  requirement def C{t} {{ subject x : {t}; '+(f'assume constraint {{ x.i >= {q(a)} }} ' if a else '')+'require constraint { '+(f'x.o {gop} {q(c)}' if kind=='out' else f'x.o >= x.i + {q(c)}')+' } }')
    lines.append('  requirement def Top { subject s : Sys; '+(f'assume constraint {{ s.{W}p0.i >= {q(sysA)} }} ' if sysA else '')+f'require constraint {{ s.{W}p{last}.o {op} {q(th)}'+(f' or s.{W}p{other}.o {op} {q(th)}' if other is not None else '')+' } }')
    lines.append(('  part def Box { ' if NEST else '  part def Sys { ')+' '.join(f'part {p} : {t};' for p,t in zip(parts,types))+' '+' '.join((f'bind p{a}.o = p{b}.i;' if w=='bind' else f'flow from p{a}.o to p{b}.i;') for a,b,w in wires)+' }'+('\n  part def Sys { part box : Box; }' if NEST else ''))
    lines+= [f'  satisfy C{t} by {"Box" if NEST else "Sys"}::{p};' for p,t in zip(parts,types)]+['  satisfy Top by Sys;','}']
    decls=[f'{p}{x}' for p in parts for x in 'io']
    def A(i): a=C[types[i]][0]; return f'(>= p{i}i {a})' if a else None
    def G(i):
        gop,c,kind=C[types[i]][1]; return f'({gop} p{i}o {c})' if kind=='out' else f'(>= p{i}o (+ p{i}i {c}))'
    nf=lambda i: f'(or (not {A(i)}) {G(i)})' if A(i) else G(i)
    eq=[f'(= p{b}i p{a}o)' for a,b,_ in wires]; sA=[f'(>= p0i {sysA})'] if sysA else []; notG=f'(not (or ({op} p{last}o {th}) ({op} p{last if other is None else other}o {th})))'
    top=lambda keep: smt(decls,eq+sA+[nf(i) for i in keep]+[notG])
    every=list(range(n)); vac=smt(decls,eq+sA+[nf(i) for i in every]); o3=top(every)
    o4=[smt(decls,eq+sA+[nf(j) for j in every if j!=i]+[f'(not {A(i)})']) if A(i) else 'unsat' for i in every]
    verdict='vacuous' if vac=='unsat' else 'refined' if o3=='unsat' and all(x=='unsat' for x in o4) else 'not-refined'
    if o3!='unsat': cuts='top-open'
    else:
        one=[i for i in every if top([j for j in every if j!=i])=='sat']
        two=[(i,j) for i,j in itertools.combinations(every,2) if i not in one and j not in one and top([x for x in every if x not in(i,j)])=='sat']
        cuts=[len(one),len(two)]
    out.append({'text':'\n'.join(lines),'verdict':verdict,'cuts':cuts})
kept, seen = [], collections.Counter()
for c in out:
    key = (c['verdict'], str(c['cuts']))
    if seen[key] < 6:
        seen[key] += 1
        kept.append(c)
json.dump(kept, sys.stdout, indent=1)
