"""Random state machines, each property pattern decided by an LTL model checker written here from the patterns' formulas.

  python3 scripts/gen-behaviour-oracle.py [seed] [machines] [quiet] > test/fixtures/verification/behaviour-oracle.json

The formulas are Dwyer, Avrunin and Corbett's, one for each pattern and scope; `precedence` after Q is asked of the first
Q. A machine has three to five states, at most one of them composite, competing transitions and completion transitions
that go forward only; a run that nothing moves stays where it is. `quiet` names no events, where `recovery` is decided.
"""
import collections, itertools, json, random, sys
random.seed(int(sys.argv[1]) if len(sys.argv)>1 else 11); N=int(sys.argv[2]) if len(sys.argv)>2 else 60; QUIET=len(sys.argv)>3
# formulas: ('ap',x) ('not',f) ('and',f,g) ('U',f,g); the rest is defined from them
T=('ap',True); Not=lambda f:('not',f); And=lambda f,g:('and',f,g); Or=lambda f,g:Not(And(Not(f),Not(g))); Imp=lambda f,g:Or(Not(f),g)
U=lambda f,g:('U',f,g); F=lambda f:U(T,f); G=lambda f:Not(F(Not(f))); W=lambda f,g:Or(G(f),U(f,g)); ap=lambda x:('ap',x)
def untils(f,acc):
    if f[0]=='ap': return acc
    for x in f[1:]: untils(x,acc)
    if f[0]=='U' and f not in acc: acc.append(f)
    return acc
def ev(f,lab,v):
    k=f[0]
    if k=='ap': return f[1] is True or f[1] in lab
    if k=='not': return not ev(f[1],lab,v)
    if k=='and': return ev(f[1],lab,v) and ev(f[2],lab,v)
    return v[f]
def exists(init,succ,label,f):
    """Is there an infinite run from init that satisfies f?  (closure automaton, fair strongly connected component)"""
    us=untils(f,[]); vecs=[dict(zip(us,b)) for b in itertools.product([False,True],repeat=len(us))]
    def ok(s,v):   # an until that holds needs its right side now, or its left side now; one that fails must not have it now
        return all((ev(u[2],label[s],v) or ev(u[1],label[s],v)) if v[u] else not ev(u[2],label[s],v) for u in us)
    nodes=[(s,i) for s in label for i,v in enumerate(vecs) if ok(s,v)]; good=set(nodes)
    def nxt(n):
        s,i=n; v=vecs[i]
        for t in succ[s]:
            for j,w in enumerate(vecs):
                if (t,j) in good and all(v[u]==(ev(u[2],label[s],v) or (ev(u[1],label[s],v) and w[u])) for u in us): yield (t,j)
    start=[n for n in nodes if n[0]==init and ev(f,label[init],vecs[n[1]])]
    E={}; todo=list(start)
    while todo:
        n=todo.pop()
        if n in E: continue
        E[n]=list(nxt(n)); todo+=E[n]
    idx={}; low={}; st=[]; on=set(); comps=[]
    sys.setrecursionlimit(100000)
    def scc(n):
        idx[n]=low[n]=len(idx); st.append(n); on.add(n)
        for m in E[n]:
            if m not in idx: scc(m); low[n]=min(low[n],low[m])
            elif m in on: low[n]=min(low[n],idx[m])
        if low[n]==idx[n]:
            c=[]
            while True:
                m=st.pop(); on.discard(m); c.append(m)
                if m==n: break
            comps.append(c)
    for n in list(E):
        if n not in idx: scc(n)
    for c in comps:
        cs=set(c)
        if not any(m in cs for n in c for m in E[n]): continue
        if all(any(not vecs[i][u] or ev(u[2],label[s],vecs[i]) for s,i in c) for u in us): return True
    return False
def formula(pat,scope,n=1):
    P,Q,R,S=map(ap,'PQRS'); nR=Not(R); QnR=And(Q,nR)
    if pat in('absence','universality'):
        X=Not(P) if pat=='absence' else P
        return {'globally':G(X),'before':Imp(F(R),U(X,R)),'after':G(Imp(Q,G(X))),'between':G(Imp(And(QnR,F(R)),U(X,R))),'after-until':G(Imp(QnR,W(X,R)))}[scope]
    if pat=='existence':
        return {'globally':F(P),'before':W(nR,And(P,nR)),'after':Or(G(Not(Q)),F(And(Q,F(P)))),'between':G(Imp(QnR,W(nR,And(P,nR)))),'after-until':G(Imp(QnR,U(nR,And(P,nR))))}[scope]
    if pat=='response':
        inR=Imp(P,U(nR,And(S,nR)))
        return {'globally':G(Imp(P,F(S))),'before':Imp(F(R),U(inR,R)),'after':G(Imp(Q,G(Imp(P,F(S))))),'between':G(Imp(And(QnR,F(R)),U(inR,R))),'after-until':G(Imp(QnR,W(inR,R)))}[scope]
    if pat=='precedence':
        return {'globally':W(Not(P),S),'before':Imp(F(R),U(Not(P),Or(S,R))),'after':W(Not(Q),And(Q,W(Not(P),S))),'between':G(Imp(And(QnR,F(R)),U(Not(P),Or(S,R)))),'after-until':G(Imp(QnR,W(Not(P),Or(S,R))))}[scope]
    if pat=='bounded-existence':
        f=G(Not(P))
        for _ in range(n): f=W(Not(P),And(P,W(P,And(Not(P),f))))
        return f
out=[]
for k in range(N):
    n=random.randint(3,5); names=['a','b','c','d','e'][:n]; comp=random.choice([None,None]+names[1:]); subs=['x','y'] if comp else []
    evs=['E1','E2','E3'][:random.randint(1,3)]; tr=[]
    for s in names:
        for _ in range(random.choice([0,1,1,2,2,3])):
            t=random.choice([x for x in names if x!=s]); e=random.choice(evs)
            tr.append((s,e,t)) if not QUIET else None
    for s in names:                      # completion transitions go forward only: no chase can cycle
        if s!=comp and s!=names[-1] and random.random()<(0.85 if QUIET else 0.25): tr.extend((s,None,random.choice(names[names.index(s)+1:])) for _ in range(2 if QUIET else 1))
    inner=[]
    if comp:
        inner.append(('x',random.choice(evs+[None]) if not QUIET else None,'y'))
        if random.random()<0.5 and not QUIET: inner.append(('y',random.choice(evs),'x'))
    tr=list(dict.fromkeys(tr)); random.shuffle(tr); allt=tr+inner
    leafs=[s for s in names if s!=comp]+subs; opens=lambda t:'x' if t==comp else t; par=lambda s:comp if s in subs else None
    succ={}
    for s in leafs:
        chain=[s]+([comp] if s in subs else [])
        done=[opens(t) for (f,e,t) in allt if f==s and e is None]
        if done: succ[s]=sorted(set(done)); continue
        nx=set()
        for e in evs:
            for lvl in chain:
                hit=[opens(t) for (f,g,t) in allt if f==lvl and g==e]
                if hit: nx|=set(hit); break
        succ[s]=sorted(nx) or [s]        # nothing enabled: the run ends, read as staying there
    top=[f'transition first {f} {"accept "+e+" " if e else ""}then {t};' for f,e,t in tr]; low=[f'transition first {f} {"accept "+e+" " if e else ""}then {t};' for f,e,t in inner]
    body='entry; then a; '+' '.join(f'state {s};' if s!=comp else f'state {s} {{ entry; then x; state x; state y; {" ".join(low)} }}' for s in names)+' '+' '.join(top)
    text='package G { '+' '.join(f'item def {e};' for e in evs)+f' state def M {{ {body} }} }}'
    reach={'a'}; todo=['a']
    while todo:
        for t in succ[todo.pop()]:
            if t not in reach: reach.add(t); todo.append(t)
    props=[]
    for _ in range(9):
        pat=random.choice(['absence','universality','existence','response','precedence','bounded-existence','cover','recovery']); scope='globally' if pat in('bounded-existence','cover','recovery') else random.choice(['globally','before','after','between','after-until'])
        pool=names+subs; at={x:random.choice(pool) for x in 'PQRS'}
        if len(set(at.values()))<4 and random.random()<0.7: at=dict(zip('PQRS',random.sample(pool,min(4,len(pool)))+[random.choice(pool)]*4))
        bn=random.choice([1,2]); lab={s:{x for x,v in at.items() if v==s or v==par(s)} for s in leafs}
        if pat=='cover': truth=any('P' in lab[s] for s in reach)
        elif pat=='recovery':
            def back(s):
                seen={s}; td=[s]
                while td:
                    q=td.pop()
                    if 'P' in lab[q]: return True
                    td+=[t for t in succ[q] if t not in seen and not seen.add(t)]
                return False
            truth=all(back(s) for s in reach)
        else: truth=not exists('a',succ,lab,Not(formula(pat,scope,bn)))
        QnR=And(ap('Q'),Not(ap('R')))
        opened={'globally':T,'before':F(ap('R')),'after':F(ap('Q')),'between':F(And(QnR,F(ap('R')))),'after-until':F(QnR)}[scope]
        spec=f'pattern={pat}, scope={scope}, p=state {at["P"]}'+(f', s=state {at["S"]}' if pat in('response','precedence') else '')+(f', q=state {at["Q"]}' if scope in('after','between','after-until') else '')+(f', r=state {at["R"]}' if scope in('before','between','after-until') else '')+(f', n={bn}' if pat=='bounded-existence' else '')
        props.append({'spec':spec,'pattern':pat,'scope':scope,'truth':truth,'opens':exists('a',succ,lab,opened),'pEver':any('P' in lab[s] for s in reach)})
    out.append({'text':text,'props':props})
json.dump(out,sys.stdout)
