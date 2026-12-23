"""Random state machines, each property pattern decided by an LTL model checker written here from the patterns' formulas.

  python3 scripts/gen-behaviour-oracle.py [seed] [machines] [quiet|guarded|atoms|parallel|timed|regions] > test/fixtures/verification/behaviour-oracle.json

The formulas are Dwyer, Avrunin and Corbett's, one for each pattern and scope; `precedence` after Q is asked of the first
Q. A machine has three to five states, at most one of them composite, competing transitions and completion transitions
that go forward only; a run that nothing moves stays where it is. `quiet` names no events, where `recovery` is decided;
`guarded` has a variable, guards, and entry, exit and transition assignments; `atoms` puts expressions over the variable
in the properties too; `parallel` has two regions with events of their own; `timed` has `accept after n`, decided over clocks
kept here, one for each active state: a composite's runs on while its substates change, and what is due fires.
"""
import collections, itertools, json, random, sys
random.seed(int(sys.argv[1]) if len(sys.argv)>1 else 11); N=int(sys.argv[2]) if len(sys.argv)>2 else 60; QUIET=len(sys.argv)>3 and sys.argv[3]=='quiet'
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
def props_for(init,succ,lab_of,pool,holds,count=9,extra=()):
    """Random properties over the machine `succ`, whose states carry the names `holds` gives, with the oracle's answer."""
    reach={init}; todo=[init]
    while todo:
        for t in succ[todo.pop()]:
            if t not in reach: reach.add(t); todo.append(t)
    S={s:succ[s] for s in reach}; props=[]
    for _ in range(count):
        pat=random.choice(['absence','universality','existence','response','precedence','bounded-existence','cover',*extra]); scope='globally' if pat in('bounded-existence','cover','recovery') else random.choice(['globally','before','after','between','after-until'])
        at=dict(zip('PQRS',random.sample(pool,min(4,len(pool)))+[random.choice(pool)]*4)) if random.random()<0.7 else {x:random.choice(pool) for x in 'PQRS'}
        bn=random.choice([1,2]); lab={s:{x for x,v in at.items() if holds(s,v)} for s in reach}
        def back(s):
            seen={s}; td=[s]
            while td:
                q=td.pop()
                if 'P' in lab[q]: return True
                td+=[t for t in S[q] if t not in seen and not seen.add(t)]
            return False
        truth=any('P' in lab[s] for s in reach) if pat=='cover' else all(back(s) for s in reach) if pat=='recovery' else not exists(init,S,lab,Not(formula(pat,scope,bn)))
        QnR=And(ap('Q'),Not(ap('R')))
        opened={'globally':T,'before':F(ap('R')),'after':F(ap('Q')),'between':F(And(QnR,F(ap('R')))),'after-until':F(QnR)}[scope]
        say=lambda v: v if v.startswith('n ') else f'state {v}'
        spec=f'pattern={pat}, scope={scope}, p={say(at["P"])}'+(f', s={say(at["S"])}' if pat in('response','precedence') else '')+(f', q={say(at["Q"])}' if scope in('after','between','after-until') else '')+(f', r={say(at["R"])}' if scope in('before','between','after-until') else '')+(f', n={bn}' if pat=='bounded-existence' else '')
        props.append({'spec':spec,'pattern':pat,'scope':scope,'truth':truth,'opens':exists(init,S,lab,opened),'pEver':any('P' in lab[s] for s in reach)})
    return props
OPS={'==':lambda a,b:a==b,'<':lambda a,b:a<b,'>':lambda a,b:a>b,'<=':lambda a,b:a<=b,'!=':lambda a,b:a!=b}
def guarded():
    n=random.randint(3,4); names=['a','b','c','d'][:n]; comp=random.choice([None,None]+names[1:]); subs=['x','y'] if comp else []; evs=['E1','E2'][:random.randint(1,2)]; n0=random.randint(0,2)
    g=lambda p:(random.choice(list(OPS)),random.randint(0,2)) if random.random()<p else None
    eff=lambda p:random.choice([('=',0),('=',1),('=',2),('up',0)]) if random.random()<p else None     # `up`: n + 1, taken only below 2
    tr=[]
    for s in names:
        for _ in range(random.choice([1,1,2,2,3])): tr.append((s,random.choice(evs),g(0.5),eff(0.5),random.choice([x for x in names if x!=s])))
    for s in names[:-1]:
        if s!=comp and random.random()<0.3: tr.append((s,None,g(0.7),eff(0.3),random.choice(names[names.index(s)+1:])))
    inner=[('x',random.choice(evs),g(0.4),eff(0.4),'y')]+([('y',random.choice(evs),g(0.4),eff(0.4),'x')] if random.random()<0.5 else []) if comp else []
    tr=[(f,e,('<',2) if x and x[0]=='up' else gd,x,t) for f,e,gd,x,t in tr]; inner=[(f,e,('<',2) if x and x[0]=='up' else gd,x,t) for f,e,gd,x,t in inner]
    ent={s:random.randint(0,2) for s in names+subs if random.random()<0.25}; ext={s:random.randint(0,2) for s in names+subs if random.random()<0.15}
    par=lambda s:comp if s in subs else None; allt=tr+inner
    def fire(leaf,v,f,x,t):
        out_=[leaf]+([comp] if par(leaf) and f==comp else [])      # inner first
        for s in out_: v=ext.get(s,v)
        if x: v=v+1 if x[0]=='up' else x[1]
        for s in ([t]+(['x'] if t==comp else [])): v=ent.get(s,v)
        return ('x' if t==comp else t,v)
    en=lambda gd,v: gd is None or OPS[gd[0]](v,gd[1])
    leafs=[s for s in names if s!=comp]+subs; succ={}
    for s in leafs:
        for v in range(4):
            chain=[s]+([comp] if par(s) else [])
            done=[fire(s,v,f,x,t) for f,e,gd,x,t in allt if f==s and e is None and en(gd,v)]
            nx=set(done)
            if not done:
                for e in evs:
                    for lvl in chain:
                        hit=[fire(s,v,f,x,t) for f,e2,gd,x,t in allt if f==lvl and e2==e and en(gd,v)]
                        if hit: nx|=set(hit); break
            succ[(s,v)]=sorted(nx) or [(s,v)]
    line=lambda f,e,gd,x,t:f'transition first {f} '+(f'accept {e} ' if e else '')+(f'if n {gd[0]} {gd[1]} ' if gd else '')+((f'do assign n := '+('n + 1' if x[0]=='up' else str(x[1]))+' ') if x else '')+f'then {t};'
    acts=lambda s:(f'entry assign n := {ent[s]}; ' if s in ent else '')+(f'exit assign n := {ext[s]}; ' if s in ext else '')
    st=lambda s:f'state {s} {{ {acts(s)}}}' if s!=comp else f'state {s} {{ '+(f'entry assign n := {ent[s]}; ' if s in ent else 'entry; ')+f'then x; '+(f'exit assign n := {ext[s]}; ' if s in ext else '')+f'{st("x")} {st("y")} '+' '.join(line(*q) for q in inner)+' }'
    random.shuffle(tr)
    text='package G { '+' '.join(f'item def {e};' for e in evs)+f' state def M {{ attribute n : ScalarValues::Integer = {n0}; entry; then a; '+' '.join(st(s) for s in names)+' '+' '.join(line(*q) for q in tr)+' } }'
    init=('a',ent.get('a',n0)); pool=names+subs+(['n == 0','n > 1','n < 2'] if ATOMS else [])
    holds=lambda s,v:(OPS[v.split()[1]](s[1],int(v.split()[2])) if v.startswith('n ') else v in(s[0],par(s[0])))
    return {'text':text,'props':props_for(init,succ,None,pool,holds)}
def parallel():
    """Two regions with events of their own: every interleaving, each event moving one region."""
    R=[]
    for r,(nm,ev) in enumerate((('a','E'),('b','F'))):
        names=[f'{nm}{i}' for i in range(random.randint(2,3))]; tr=[(s,random.choice([ev+'1',ev+'2']),t) for s in names for t in random.sample([x for x in names if x!=s],random.randint(0,len(names)-1))]; R.append((names,tr))
    (A,ta),(B,tb)=R; succ={(p,q):sorted({(t,q) for f,_,t in ta if f==p}|{(p,t) for f,_,t in tb if f==q}) or [(p,q)] for p in A for q in B}
    reg=lambda nm,names,tr:f'state {nm} {{ entry; then {names[0]}; '+' '.join(f'state {s};' for s in names)+' '+' '.join(f'transition first {f} accept {e} then {t};' for f,e,t in tr)+' }'
    text='package G { item def E1; item def E2; item def F1; item def F2; state def M parallel { '+reg('ra',A,ta)+' '+reg('rb',B,tb)+' } }'
    return {'text':text,'props':props_for((A[0],B[0]),succ,None,A+B,lambda s,v:v in s)}
def timed():
    """Clocks in half units. A property whose answer hangs on which of two transitions due at one instant goes first is left out."""
    n=random.randint(3,4); names=['a','b','c','d'][:n]; comp=random.choice([None]+names); subs=['x','y'] if comp else []; evs=['E1'] if random.random()<0.6 else []
    trig=lambda pe:random.choice(evs) if evs and random.random()<pe else random.randint(1,4)
    tr=[(s,trig(0.3),random.choice([x for x in names if x!=s])) for s in names for _ in range(random.choice([0,1,1,2]))]
    inner=[('x',trig(0.3),'y')]+([('y',trig(0.3),'x')] if random.random()<0.7 else []) if comp else []
    tr=list(dict.fromkeys(tr)); allt=tr+inner; par=lambda s:comp if s in subs else None; dwell=lambda s:[2*e for f,e,_ in allt if f==s and isinstance(e,int)]
    def go(leaf,cl,cc,f,t,d):
        if f==leaf and par(leaf) and t in subs: return (t,0,cc+d if dwell(comp) else 0)      # inside: the composite's clock runs on
        return ('x' if t==comp else t,0,0)
    def graph(inner_first):
        init=('x' if comp=='a' else 'a',0,0); succ={}; todo=[init]
        while todo:
            q=todo.pop()
            if q in succ: continue
            leaf,cl,cc=q; lv=[(leaf,cl)]+([(comp,cc)] if par(leaf) else []); due=[2*e-c for s,c in lv for f,e,_ in allt if f==s and isinstance(e,int)]; m=min(due) if due else None; nx=set()
            for s,c in lv:
                hit=[go(leaf,cl,cc,f,t,m) for f,e,t in allt if f==s and isinstance(e,int) and 2*e-c==m]
                nx|=set(hit)
                if hit and inner_first: break
            for e in evs:
                for s,_ in lv:
                    hit=[go(leaf,cl,cc,f,t,d) for f,g,t in allt if f==s and g==e for d in (range(m+1) if m is not None else [0])]
                    if hit: nx|=set(hit); break
            succ[q]=sorted(nx) or [q]; todo+=succ[q]
        return init,succ
    line=lambda f,e,t:f'transition first {f} accept '+(f'after {e}' if isinstance(e,int) else e)+f' then {t};'
    text='package G { '+' '.join(f'item def {e};' for e in evs)+' state def M { entry; then a; '+' '.join(f'state {s};' if s!=comp else f'state {s} {{ entry; then x; state x; state y; '+' '.join(line(*q) for q in inner)+' }' for s in names)+' '+' '.join(line(*q) for q in tr)+' } }'
    holds=lambda s,v:v in(s[0],par(s[0])); st=random.getstate(); A=props_for(*graph(True),None,names+subs,holds,extra=('recovery',)); random.setstate(st); B=props_for(*graph(False),None,names+subs,holds,extra=('recovery',))
    return {'text':text,'props':[x for x,y in zip(A,B) if x==y]}
def regions():
    """Two regions with dwells and events of their own, a clock for the state each is in. Dwells due at one instant are taken
    together and one at a time; a property the two readings answer differently is left out."""
    R=[]
    for nm,ev in(('a','E'),('b','F')):
        names=[f'{nm}{i}' for i in range(random.randint(2,3))]; evs=[ev+'1'] if random.random()<0.4 else []
        tr=[(x,random.choice(evs) if evs and random.random()<0.35 else random.randint(1,3),random.choice([y for y in names if y!=x])) for x in names for _ in range(random.choice([0,1,1,2]))]; R.append((names,list(dict.fromkeys(tr)),evs))
    left=lambda r,s,c:[2*e-c for f,e,_ in R[r][1] if f==s and isinstance(e,int)]; run=lambda r,s,c,d:c+d if left(r,s,0) else 0
    def graph(together):
        init=(R[0][0][0],0,R[1][0][0],0); succ={}; todo=[init]
        while todo:
            q=todo.pop()
            if q in succ: continue
            at=((q[0],q[1]),(q[2],q[3])); due=[min(left(r,*at[r]),default=None) for r in(0,1)]; ms=[d for d in due if d is not None]; m=min(ms) if ms else None; nx=set()
            fire=lambda r,d:[t for f,e,t in R[r][1] if f==at[r][0] and isinstance(e,int) and 2*e-at[r][1]==d]
            now=[r for r in(0,1) if m is not None and due[r]==m]
            if len(now)==2 and together: nx|={(t,0,u,0) for t in fire(0,m) for u in fire(1,m)}
            else:
                for r in now:
                    for t in fire(r,m):
                        o=at[1-r]; oc=(o[0],run(1-r,*o,m)); nx.add((t,0)+oc if r==0 else oc+(t,0))
            for r in(0,1):
                for f,e,t in R[r][1]:
                    if f==at[r][0] and isinstance(e,str):
                        for d in(range(m+1) if m is not None else [0]): o=at[1-r]; oc=(o[0],run(1-r,*o,d)); nx.add((t,0)+oc if r==0 else oc+(t,0))
            succ[q]=sorted(nx) or [q]; todo+=succ[q]
        return init,succ
    reg=lambda nm,r:f'state {nm} {{ entry; then {R[r][0][0]}; '+' '.join(f'state {x};' for x in R[r][0])+' '+' '.join(f'transition first {f} accept {"after " if isinstance(e,int) else ""}{e} then {t};' for f,e,t in R[r][1])+' }'
    text='package G { item def E1; item def F1; state def M parallel { '+reg('ra',0)+' '+reg('rb',1)+' } }'
    pool=R[0][0]+R[1][0]; holds=lambda s,v:v in(s[0],s[2]); st=random.getstate(); A=props_for(*graph(True),None,pool,holds,extra=('recovery',)); random.setstate(st); B=props_for(*graph(False),None,pool,holds,extra=('recovery',))
    return {'text':text,'props':[x for x,y in zip(A,B) if x==y]}
def spelled(cases):
    """A start is written `entry; then a;` or `first start then a;` (SysML v2 §7.18.2), a composite's too."""
    for c in cases: c['text']=''.join(p if i==0 else random.choice(['entry; then','first start then'])+p for i,p in enumerate(c['text'].split('entry; then')))
    return cases
KIND=sys.argv[3] if len(sys.argv)>3 else ''; ATOMS=KIND=='atoms'
if KIND in('guarded','atoms','parallel','timed','regions'):
    json.dump(spelled([{'parallel':parallel,'timed':timed,'regions':regions}.get(KIND,guarded)() for _ in range(N)]),sys.stdout); sys.exit()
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
json.dump(spelled(out),sys.stdout)
