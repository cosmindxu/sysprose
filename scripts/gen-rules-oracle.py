"""Random models with the well-formedness findings each should have, worked out from the declarations drawn, not from the text.

  python3 scripts/gen-rules-oracle.py [seed] [models] [ports|features|kinds|links|basics|ends|shape] > test/fixtures/verification/rules-oracle.json

Each finding is `rule element`. Type conformance is reachability over the specialisations drawn (KerML §8.4.3.2); a
redefinition may narrow a multiplicity and not widen it, and a subset may not allow more than the feature it subsets,
whose multiplicity is [1..1] where it writes none (SysML v2 §7.6.3); a subset's type may be the more general one; bound ends conform one way or the other and share a cardinality (SysML v2 §7.13.3); a variation owns variants
only, specialises no variation (§7.6.7); a transition joins no two regions, and a state has one action of a kind (§7.18.2).

`ports` draws port definitions that inherit, conjugated usages, connections, typed interfaces and flows. Two ports conform
where each directed feature of one meets, on the other, one of a conforming definition and the conjugate direction
(§7.12.1); an interface's ends are ports (§7.14.2), and a port is classified by the end it stands at, conjugation included
(KerML §7.4.6); a flow runs from an output to an input and carries what both ends may hold (§7.16); a connection
definition has two ends unless it is abstract (§7.13.2).

`features` draws inheritance over few names, values against multiplicities, enumerated values, guards and kinds: inherited
names are distinct unless redefined (§7.6.2), a feature redefines only what its owner inherits, a value list fits its
feature (§7.6.3), an enumerated value is one of its type's (§7.8.2), a guard is Boolean (§7.18.3), and a definition
specialises one of its own line of kinds (§8.3).

`kinds` draws what a variation, a connector, an enumeration, a definition, an assignment and a disjoint set may be: a
variant has its variation's kind and type (§7.6.7, §8.4.2.3), a connector is typed by its own kind (§7.13.2, §7.14.2),
disjoint subsets fit their superset together (§7.6.1), and a constant is not assigned (§8.3.6).

`basics` draws names declared twice, specialisations that close a loop, values against their types, names nothing declares,
and a connection's cross multiplicities against its definition's and its parts' (§7.13.2).

`shape` draws connections with and without their ends, flows that name none, multiplicities given by numbers and names,
ports with and without a direction, and what a send sends; its findings carry their severity.

`ends` draws connections of two and three ends, bindings and flows that name a definition or a feature of one, and
individuals, time slices, enumerated values and typings.

`links` draws flow definitions and the flows they type (§7.16.2), message ends (§7.16.3) and accepted payloads (§7.17.8).
"""
import json,random,sys
random.seed(int(sys.argv[1]) if len(sys.argv)>1 else 3); N=int(sys.argv[2]) if len(sys.argv)>2 else 300; INF=10**9; out=[]
def mult(p=0.7):
    if random.random()>p: return None
    a=random.randint(0,3); k=random.random()
    return (a,a) if k<0.3 and a else (a,INF) if k<0.5 else (a,random.randint(max(a-1,0),4))
def mt(m): return '' if m is None else f' [{m[0]}]' if m[0]==m[1] else f' [{m[0]}..{"*" if m[1]==INF else m[1]}]'
eff=lambda m:(1,1) if m is None else m
RULES=['redefinition-conformance','subset-type-conformance','multiplicity-conformance','binding-conformance','variation-variant-outside','variation-member-not-variant','variation-specializes-variation','transition-in-parallel-state','state-action-duplicate','port-typing','usage-typing-kind']
def ports():
    t=[]; want=set(); up={k:([random.randrange(k)] if k and random.random()<0.5 else []) for k in range(4)}; pup={k:([random.randrange(k)] if k and random.random()<0.4 else []) for k in range(4)}
    reach=lambda g,a,b: a==b or any(reach(g,x,b) for x in g[a]); near=lambda a,b: reach(up,a,b) or reach(up,b,a); flip={'in':'out','out':'in','inout':'inout'}
    own={k:[(f'f{k}{i}',random.choice(['in','out','in','out','inout']),random.randrange(4)) for i in range(random.randint(0 if pup[k] else 1,2))] for k in range(4)}
    feats=lambda k:own[k]+[f for x in pup[k] for f in feats(x)]; seen=lambda p:[(n,flip[d] if p[1] else d,i) for n,d,i in feats(p[0])]
    t+=[f'item def I{k}'+''.join(f' :> I{x}' for x in up[k])+';' for k in up]
    t+=[f'port def P{k}'+''.join(f' :> P{x}' for x in pup[k])+' { '+' '.join(f'{d} item {n} : I{i};' for n,d,i in own[k])+' }' for k in pup]
    port=lambda:(random.randrange(4),random.random()<0.5); say=lambda p:('~' if p[1] else '')+f'P{p[0]}'
    def conform(a,b): return all(any(near(i,j) and e==flip[d] for _,e,j in seen(y)) for x,y in((a,b),(b,a)) for _,d,i in seen(x))
    for j in range(3):
        a=port(); b=(a[0],not a[1]) if random.random()<0.3 else port(); ends=[port() if random.random()<0.6 else x for x in(a,b)]; kind=random.choice(['connection','interface'])
        t.append(f'interface def N{j} {{ end port s : {say(ends[0])}; end port r : {say(ends[1])}; }} part def A{j} {{ port p : {say(a)}; }} part def B{j} {{ port q : {say(b)}; }}')
        fa,fb=random.choice(seen(a)),random.choice(seen(b)); pay=random.randrange(4)
        t.append(f'part def S{j} {{ part x : A{j}; part y : B{j}; '+('connection c' if kind=='connection' else f'interface c : N{j}')+f' connect x.p to y.q; flow w of I{pay} from x.p.{fa[0]} to y.q.{fb[0]}; }}')
        if not conform(a,b): want.add(f'connection-compatibility G::S{j}::c')
        if kind=='interface' and any(not reach(pup,x[0],e[0]) or x[1]!=e[1] for x,e in zip((a,b),ends)): want.add(f'interface-end-conformance G::S{j}::c')
        if fa[1]=='in' or fb[1]=='out' or not near(pay,fa[2]) or not near(pay,fb[2]): want.add(f'flow-end-compatibility G::S{j}::w')
    t.append('part def K; part def H { part m : K; port n : P0; }')
    e=random.choice(['part','port']); t.append(f'interface def E1 {{ end port s : P0; end {e} r : {"K" if e=="part" else "P1"}; }}')
    if e=='part': want.add('interface-end-not-port G::E1::r')
    if random.random()<0.5: t.append('part def Z { part x : H; part y : H; interface c connect x.m to y.n; }'); want.add('interface-end-not-port G::Z::c')
    k,ab=random.randint(0,3),random.random()<0.3; base=random.randint(0,2) if random.random()<0.4 else None
    if base is not None: t.append('abstract connection def C0 { '+' '.join(f'end part b{i} : K;' for i in range(base))+' }')
    k=min(k,2-base) if base is not None else k
    t.append(f'{"abstract " if ab else ""}connection def C1{" :> C0" if base is not None else ""} {{ '+' '.join(f'end part e{i} : K;' for i in range(k))+' }')
    if not ab and k+(base or 0)<2: want.add('connection-definition-ends G::C1')
    return {'text':'package G { '+' '.join(t)+' }','want':sorted(want)}
def features():
    t=['part def U { attribute z : ScalarValues::Integer; }']; want=set(); up={}; own={}; live={}
    above=lambda k:set(up[k])|{y for x in up[k] for y in above(x)}
    for k in range(5):                                    # live[k]: the features of T{k} no other of its features redefines, (owner, name)
        up[k]=sorted(random.sample(range(k),min(k,random.choice([0,1,1,2])))); own[k]=[]; red=set(); body=[]
        inh={f for x in up[k] for f in live[x]}
        for x in above(k): inh-={r for _,_,r in own[x] if r}
        for i,nm in enumerate(random.sample('abc',random.randint(0,2))):
            same=[f for f in inh if f[1]==nm]
            if len(same)==1 and random.random()<0.6: own[k].append((k,nm,same[0])); body.append(f'attribute :>> {nm};')
            elif random.random()<0.1: own[k].append((k,f'u{k}{i}',None)); body.append(f'attribute u{k}{i} :>> U::z;'); want.add(f'redefinition-not-inherited G::T{k}::u{k}{i}')
            else: own[k].append((k,nm,None)); body.append(f'attribute {nm} : ScalarValues::Integer;')
        red={r for _,_,r in own[k] if r}; rest=inh-red; rel=lambda a,b:a==b or a in above(b) or b in above(a)
        if any(f[1]==g[1] and not rel(f[0],g[0]) for f in rest for g in rest) or any(o[1]==f[1] for o in own[k] for f in rest): want.add(f'inherited-name-conflict G::T{k}')
        live[k]=rest|{(k,nm) for _,nm,_ in own[k]}
        t.append(f'part def T{k}'+(' :> '+', '.join(f'T{x}' for x in up[k]) if up[k] else '')+' { '+' '.join(body)+' }')
    t.append('enum def E1 { enum r; enum g; } enum def E2 { enum g; enum b; } part def V { '); b=[]
    for i in range(4):
        m=mult(0.8); m=None if m and m[0]>m[1] else m; c=random.randint(1,4); lo,hi=eff(m); dflt=random.random()<0.3; v=str(1) if c==1 else '('+', '.join(str(x+1) for x in range(c))+')'
        b.append(f'attribute v{i} : ScalarValues::Integer{mt(m)} {"default " if dflt else ""}= {v};')
        if c>hi or (c<lo and not dflt): want.add(f'value-multiplicity-mismatch G::V::v{i}')
    for i in range(2):
        v,ok=random.choice([('E1::r',1),('E1::g',1),('E2::g',0),('E2::b',0),('E1::b',0),('3',0)]); b.append(f'attribute e{i} : E1 = {v};')
        if not ok: want.add(f'enum-value-not-member G::V::e{i}')
    t.append(' '.join(b)+' }'); g=[]
    for i in range(3):
        e,ok=random.choice([('n > 0',1),('b',1),('not b',1),('n > 0 and b',1),('true',1),('n',0),('n + 1',0),('3',0),('b and n > r',1),('r * 2.0',0),('s',0),('b or not (n == 2)',1)])
        g.append(f'transition tr{i} first p{i} if {e} then p{i+1};')
        if not ok: want.add(f'guard-not-boolean G::S::tr{i}')
    t.append('state def S { attribute n : ScalarValues::Integer = 1; attribute b : ScalarValues::Boolean = true; attribute r : ScalarValues::Real = 1.0; attribute s : ScalarValues::String = "x"; entry; then p0; '+' '.join(f'state p{i};' for i in range(4))+' '+' '.join(g)+' }')
    sup={'item':'occurrence','part':'item','port':'occurrence','action':'occurrence','state':'action','connection':'part','interface':'connection','attribute':None,'occurrence':None}
    def line(a,b):
        while a and a!=b: a=sup[a]
        return a==b
    ks=['item','part','port','action','state','attribute','occurrence']
    for i in range(3):
        x,y=random.choice(ks),random.choice(ks); t.append(f'{y} def W{i}; {x} def X{i} :> W{i};')
        if not line(x,y) and not line(y,x): want.add(f'specialization-kind-incompatible G::X{i}')
    if random.random()<0.5: t.append('part def Y { part u : U; } part def Y1 :> Y::u;'); want.add('specialization-target-kind G::Y1')
    return {'text':'package G { '+' '.join(t)+' }','want':sorted(want)}
def kinds():
    t=['part def A; part def B :> A; part def C; attribute def AT; port def PD; item def IT;']; want=set(); coin=lambda p=0.5:random.random()<p
    for j in range(2):                                    # a variation usage, its type and its variants
        base,kind=random.choice(['A','C']),'part'; b=[]
        for i in range(2):
            k,ty=random.choice([('part','A'),('part','B'),('part','C'),('attribute','AT'),('port','PD'),('item','IT')])
            b.append(f'variant {k} w{i} : {ty};')
            if k not in('part','item'): want.add(f'variation-variant-kind G::V{j}::v::w{i}')
            if not(ty==base or (ty,base)==('B','A')): want.add(f'variation-variant-not-specializing G::V{j}::v::w{i}')
        ab=coin(0.3); t.append(f'part def V{j} {{ {"abstract " if ab else ""}variation part v : {base} {{ '+' '.join(b)+' } }')
        if ab: want.add(f'variation-abstract-keyword G::V{j}::v')
    vb=coin(); t.append(f'variation part def VD {{ variant part a : A; }} part def VU {{ variation part u : {"VD" if vb else "A"} {{ variant part b : {"VD" if vb else "A"}; }} }}')
    if vb: want.add('variation-usage-typed-by-variation G::VU::u')
    ty=dict(connection='connection def KC { end part a : A; end part b : A; }',interface='interface def KI { end port a : PD; end port b : PD; }',part='')
    t+=[x for x in ty.values() if x]; k=random.choice(['connection','interface']); d=random.choice(['KC','KI','C'])
    t.append(f'part def J {{ {"part x : A; part y : A;" if k=="connection" and d!="KI" else "port x : PD; port y : PD;"} {k} l : {d} connect x to y; }}')
    if d=='C' or (k=='interface' and d=='KC'): want.add('connector-typing-kind G::J::l')
    h=mult(); h=None if h and h[0]>h[1] else h; hi=eff(h)[1]; lows=[random.randint(0,2) for _ in range(3)]; pairs=[q for q in((0,1),(0,2),(1,2)) if coin(0.6)]
    t.append(f'part def Z {{ part f : A{mt(h)}; '+' '.join(f'part s{i} : A [{lo}..{max(lo,1)}] :> f;' for i,lo in enumerate(lows))+' '+' '.join(f'disjoint s{i} from s{j};' for i,j in pairs)+' }')
    want|={f'multiplicity-conformance G::Z::s{i}' for i,lo in enumerate(lows) if max(lo,1)>hi}     # one that is too many by itself
    if any(sum(lows[i] for i in q)>hi and min(lows[i] for i in q)>0 for q in pairs) or (len(pairs)==3 and sum(lows)>hi and sum(lo>0 for lo in lows)>1): want.add('disjoint-sum-exceeds G::Z')     # reported on one of the subsets
    nu,nv,how=coin(),coin(),random.choice([':>',':>>']); t.append(f'part def N0 {{ part a : A [0..4]{" nonunique" if nu else ""}; }} part def N1 :> N0 {{ part b : A [0..4]{" nonunique" if nv else ""} {how} a; }}')
    if nv and not nu: want.add('nonunique-over-unique G::N1::b')
    vals=[random.randint(1,3) for _ in range(3)]; nn=coin(0.4); t.append(f'part def R {{ attribute r : ScalarValues::Integer [3]{" nonunique" if nn else ""} = ({", ".join(map(str,vals))}); }}')
    if len(set(vals))<3 and not nn: want.add('unique-value-repeated G::R::r')
    m=random.choice(['enum z;','attribute z;','part z : A;']); t.append(f'enum def E {{ enum a; {m} }}')
    if not m.startswith('enum'): want.add('enumeration-members G::E::z'); want|={'referential-features G::E::z'} if m.startswith('part') else set()   # an enumeration definition is an attribute definition
    q=random.choice(['','abstract ','in ','derived ','ref ']); mm=random.choice(['',' [2]']); t.append(f'{q}part def DP{mm};')
    if q not in('','abstract ') or mm: want.add('definition-usage-prefix G::DP')
    o,k,r=random.choice(['attribute','port','part']),random.choice(['part','item','attribute']),coin(0.4); t.append(f'{o} def RF {{ {"ref " if r else ""}{k} g : {dict(part="A",item="IT",attribute="AT")[k]}; }}')
    if o!='part' and k!='attribute' and not r: want.add('referential-features G::RF::g')
    c=random.choice(['','constant ','readonly ']); t.append(f'state def Q {{ {c}attribute n : ScalarValues::Integer = 1; entry; then p; state p {{ entry assign n := 2; }} }}')
    if c: want.add('assignment-to-constant G::Q::p::«ActionUsage»::n')
    e=random.choice(['part','attribute']); t.append(f'part def SU {{ action a1; {e if e=="attribute" else "action"} a2; succession sc first a1 then a2; }}')
    if e=='attribute': want.add('succession-non-occurrence G::SU::sc')
    return {'text':'package G { '+' '.join(t)+' }','want':sorted(want)}
def links():
    t=['item def M; item def M1 :> M; item def Z; part def A { out item o : M; in item i : M; } part def B :> A; part def C { out item o : M; in item i : M; attribute q : ScalarValues::Real; }']; want=set(); coin=lambda p=0.5:random.random()<p
    sp=lambda a,b:a==b or (a,b) in(('B','A'),('M1','M')); near=lambda a,b:sp(a,b) or sp(b,a)
    k=random.randint(0,3); ab=coin(0.4); t.append(f'{"abstract " if ab else ""}flow def F0 {{ '+' '.join(f'end part e{i} : A;' for i in range(k))+' }')
    if k>2 or (k<2 and not ab): want.add('flow-definition-conformance G::F0')
    for j in range(2):
        ea,eb=random.choice('ABC'),random.choice('ABC'); pay=random.choice([None,'M','M1','Z']); a,b=random.choice('ABC'),random.choice('ABC'); car=random.choice([None,'M','M1','Z'])
        t.append(f'flow def D{j} {{ '+(f'ref item :>> payload : {pay}; ' if pay else '')+f'end part s : {ea}; end part r : {eb}; }} part def S{j} {{ part x : {a}; part y : {b}; flow f : D{j} {f"of {car} " if car else ""}from x.o to y.i; }}')
        if not sp(a,ea) or not sp(b,eb) or (pay and (not near(pay,'M') or (car and not near(car,pay)))): want.add(f'flow-definition-conformance G::S{j}::f')
    q=coin(); t.append(f'part def S9 {{ part x : A; part y : C; message m of M from x.o to y.{"q" if q else "i"}; }}')
    if q: want.add('message-non-occurrence G::S9::m')
    known,named,port=coin(),coin(),random.choice([None,'p','nop']); ty='M' if known else 'Ghost'
    t.append(f'port def PD {{ in item g : M; }} state def T {{ port p : PD; entry; then a; state a; state b; transition t1 first a accept {"n : " if named else ""}{ty}{" via "+port if port else ""} then b; }}')
    if (named and not known) or port=='nop': want.add('accept-payload-unresolved G::T::t1')
    if not named and not known: want.add('trigger-not-declared G::T::t1')
    sib=coin(); t.append('part def Q0 { attribute m : ScalarValues::Real; } part def Q :> Q0 { '+('attribute w : ScalarValues::Real; attribute v :>> w;' if sib else 'attribute v :>> m;')+' }')
    if sib: want.add('redefinition-own-sibling G::Q::v')
    return {'text':'package G { '+' '.join(t)+' }','want':sorted(want)}
def basics():
    t=['part def A { part n : B; } part def B { attribute m : ScalarValues::Real; }']; want=set(); coin=lambda p=0.5:random.random()<p
    names=[random.choice(['u','v','w']) for _ in range(3)]; t.append('part def Dn { '+' '.join(f'part {n} : A;' for n in names)+' }')
    want|={f'duplicate-name G::Dn::{n}' for n in names if names.count(n)>1}
    up={k:[x for x in range(4) if x!=k and coin(0.3)][:1] for k in range(4)}; t+=[f'part def Y{k}'+''.join(f' :> Y{x}' for x in up[k])+';' for k in range(4)]
    def loops(k):
        seen=set(); c=k
        while up[c] and c not in seen: seen.add(c); c=up[c][0]
        return c==k and bool(up[k])
    if any(loops(k) for k in range(4)): want.add('specialization-cycle G')
    V={'Real':['1.5','2','"x"','true'],'Integer':['3','1.5','"x"','true'],'Boolean':['true','3','"x"'],'String':['"x"','3','true']}
    ok={'Real':{'1.5','2'},'Integer':{'3'},'Boolean':{'true'},'String':{'"x"'}}
    for i in range(3):
        ty=random.choice(list(V)); v=random.choice(V[ty]); t.append(f'part def W{i} {{ attribute a : ScalarValues::{ty} = {v}; }}')
        if v not in ok[ty]: want.add(f'value-type-mismatch G::W{i}::a')
    g=random.choice(['A','Ghost']); t.append(f'part def Q {{ part r : {g}; }}')
    if g=='Ghost': want.add('unresolved-type-ref G::Q::r')
    c=random.choice(['p.n.m','p.n.zz','p.zz.m']); t.append(f'part def X {{ part p : A; attribute a : ScalarValues::Real = {c}; }}')
    if 'zz' in c: want.add('unresolved-value-chain G::X::a')
    h=random.choice(['k','ghost + 1.0']); t.append(f'part def X2 {{ attribute k : ScalarValues::Real = 1.0; attribute a : ScalarValues::Real = {h}; }}')
    if 'ghost' in h: want.add('value-name-unresolved G::X2::a')
    kw=random.choice(['','derived ','portion ']); 
    if kw!='portion ': t.append(f'part def X3 {{ {kw}attribute a : ScalarValues::Real; }}'); want|={'modifier-not-read G::X3::a'} if kw else set()
    kw=random.choice(['','abstract ','variation ']); t.append(f'{kw}enum def E {{ enum r; }}')
    if kw: want.add('variation-enum-keyword G::E')
    lo=random.randint(0,2); hi=random.randint(max(lo,1),3); a=random.randint(0,2); b=random.randint(max(a,1),4)
    t.append(f'part def N1; part def N2; connection def L {{ end [{lo}..{hi}] part x : N1; end [1] part y : N2; }} part def Z {{ part i : N1; part j : N2; connection l : L connect [{a}..{b}] i to j; }}')
    if a<lo or b>hi or a>1: want.add('connector-end-multiplicity G::Z::l')
    return {'text':'package G { '+' '.join(t)+' }','want':sorted(want)}
def ends():
    t=['item def It; part def T { out item o : It; in item i : It; } part def V { part a : T; part b : T; } part x : T; part y : T; part v : V; package Pk { } individual part def I1; individual part def I2; part def J :> I1; enum def E2 { enum z; }']; want=set(); coin=lambda p=0.5:random.random()<p
    for k in range(5):
        where=random.choice(['package','def','usage']); own={'package':'','def':f'part def W{k} :> V ','usage':f'part w{k} : V '}[where]
        path={'package':'G::','def':f'G::W{k}::','usage':f'G::w{k}::'}[where]
        form=random.choice(['connect','list','body','bind','flow']); n=3 if form=='list' else 2; e=[]
        for _ in range(n): e.append(random.choice(['x','y','v.a','V::a','V::b']+(['T'] if form in ('connect','list','body') else [])))
        body={'connect':f'connection c{k} connect {e[0]} to {e[1]};','list':f'connection c{k} connect ({", ".join(e)});','body':f'connection c{k} {{ end ::> {e[0]}; end ::> {e[-1]}; }}','bind':f'binding c{k} bind {e[0]} = {e[1]};','flow':f'flow c{k} from {e[0]}.o to {e[1]}.i;'}[form]
        t.append(body if where=='package' else own+'{ '+body+' }')
        if 'T' in e: want.add(f'connector-end-not-feature {path}c{k}')
        if where=='package' and any(q.startswith('V::') for q in e): want.add(f'feature-not-accessible {path}c{k}')
    for k in range(4):
        ind=coin(); types=random.sample(['T','I1','I2','J'],random.randint(0,2)); lo=random.choice([None,None,0,1,2]); hi=random.randint(max(lo or 1,1),3)
        t.append(('individual ' if ind else '')+f'part p{k}'+(f' [{lo}..{hi}]' if lo is not None else '')+(' : '+', '.join(types) if types else '')+';')
        I=[q for q in types if q in ('I1','I2')]
        if len(I)>1 or (ind and not I) or ((lo or 0)>1 and any(q!='T' for q in types)): want.add(f'individual-conformance G::p{k}')
    for k in range(3):
        kw=random.choice(['timeslice','snapshot']); o=random.choice(['part def','item def','action def','attribute def','']); t.append(f'{kw} part s{k} : T;' if not o else f'{o} O{k} {{ {kw} part s{k} : T; }}')
        if o in ('','attribute def'): want.add('timeslice-snapshot-placement '+(f'G::O{k}::' if o else 'G::')+f's{k}')
    m=[]
    for k in range(3):
        q=random.choice(['enum e%d;','abstract enum e%d;','enum e%d : E2;','attribute e%d : ScalarValues::Real;','derived enum e%d;','e%d;'])
        m.append(q%k)
        if q not in ('enum e%d;','e%d;'): want.add(f'enumeration-members G::E::e{k}')
    t.append('enum def E { '+' '.join(m)+' }')
    g=random.choice(['T','Pk']); t.append(f'part q : {g};')
    if g=='Pk': want.add('feature-typing-non-type G::q')
    return {'text':'package G { '+' '.join(t)+' }','want':sorted(want)}
def shape():
    t=['item def I; port def PD { in item i : I; } part def A { port p : PD; } part def B; part a : A; part b : B; connection def L { end part x : A; end part y : B; } abstract connection def L0;']; want=set(); coin=lambda p=0.5:random.random()<p
    for k in range(4):
        typed=random.choice(['',' : L']); ends=random.choice([0,1,2]); ab=coin(0.2); body=' '.join(['end ::> a;','end ::> b;'][:ends])
        t.append(('abstract ' if ab else '')+f'connection c{k}{typed} {{ {body} }}')
        if ends<2 and not ab: want.add(f"connector-endpoints {'info' if typed else 'error'} G::c{k}")
    for k in range(3):
        kw=random.choice(['flow','message']); t.append(f'{kw} f{k};'); want.add(f'connector-endpoints info G::f{k}')
    for k in range(4):
        m=random.choice(['2','0..1','1..*','*','n','1..n','n..4','1.5','*..2']); t.append(f'part q{k} : B [{m}];')
        if 'n' in m: want.add(f'malformed-multiplicity warning G::q{k}')
        elif m in ('1.5','*..2'): want.add(f'malformed-multiplicity error G::q{k}')
    t.append('attribute n : ScalarValues::Integer = 2; attribute w : ScalarValues::Real = 5.0;')
    for k in range(4):
        d=random.choice(['','in ']); body,said=random.choice([(';',False),(' : PD;',True),(' { out item o : I; }',True),(' { attribute z : ScalarValues::Real; }',False),(' { port inner : PD; }',True)])
        t.append(f'{d}port r{k}{body}')
        if not d and not said: want.add(f'port-direction info G::r{k}')
    for k in range(3):
        s=random.choice(['I','new I()','v']); t.append(f'action M{k} {{ item v : I; action s send {s} via a.p; }}')
        if s=='I': want.add(f'send-payload-is-type info G::M{k}::s')
    for k in range(3):
        kind,cls=random.choice([('part','PartUsage'),('item','ItemUsage'),('ref','ReferenceUsage')]); tail=random.choice([';',' :> a;',' : B;',' { doc /* n */ }',' [2];']) if kind!='item' else ';'
        t.append(f'part def S{k} {{ {kind}{tail} }}')
        if tail in (';',' [2];'): want.add(f'split-declaration warning G::S{k}::«{cls}»')
        u=random.choice(['send v to a','send v via a.p','accept v2 : I']); t.append(f'action N{k} {{ item v : I; action s {u}; }}')
        if ' to ' in u: want.add(f'setting-not-read info G::N{k}::s')
    return {'text':'package G { '+' '.join(t)+' }','want':sorted(want)}
SETS={'shape':(shape,['connector-endpoints','malformed-multiplicity','port-direction','send-payload-is-type','split-declaration','setting-not-read']),
      'ends':(ends,['connector-end-not-feature','feature-not-accessible','individual-conformance','timeslice-snapshot-placement','enumeration-members','feature-typing-non-type']),
      'basics':(basics,['duplicate-name','specialization-cycle','value-type-mismatch','unresolved-type-ref','unresolved-value-chain','value-name-unresolved','modifier-not-read','variation-enum-keyword','connector-end-multiplicity']),
      'links':(links,['flow-definition-conformance','message-non-occurrence','accept-payload-unresolved','trigger-not-declared','redefinition-own-sibling']),
      'kinds':(kinds,['variation-variant-kind','variation-variant-not-specializing','variation-abstract-keyword','variation-usage-typed-by-variation','connector-typing-kind','disjoint-sum-exceeds','multiplicity-conformance','nonunique-over-unique','unique-value-repeated','enumeration-members','definition-usage-prefix','referential-features','assignment-to-constant','succession-non-occurrence']),
      'ports':(ports,['connection-compatibility','interface-end-conformance','flow-end-compatibility','interface-end-not-port','connection-definition-ends']),
      'features':(features,['inherited-name-conflict','redefinition-not-inherited','value-multiplicity-mismatch','enum-value-not-member','guard-not-boolean','specialization-kind-incompatible','specialization-target-kind'])}
if len(sys.argv)>3:
    draw,rules=SETS[sys.argv[3]]; json.dump({'rules':rules,'cases':[draw() for _ in range(N)]},sys.stdout); sys.exit()
for _ in range(N):
    n=5; up={k:sorted(random.sample(range(k),random.choice([0,1,1,2]) if k>1 else min(k,1))) for k in range(n)}; t=[]; want=set()
    def reach(a,b): return a==b or any(reach(x,b) for x in up[a])
    t+=[f'part def D{k}'+(' :> '+', '.join(f'D{x}' for x in up[k]) if up[k] else '')+';' for k in range(n)]
    lt=lambda m:m is not None and m[0]>m[1]
    for j in range(3):                                   # a feature, and one that redefines or subsets it below
        T,U=random.randrange(n),random.randrange(n); a,b=mult(),mult(); how=random.choice([':>>',':>'])
        t.append(f'part def H{j} {{ part f{j} : D{T}{mt(a)}; }} part def L{j} :> H{j} {{ part g{j} : D{U}{mt(b)} {how} f{j}; }}')
        if not reach(U,T) and (how==':>>' or not reach(T,U)): want.add(('redefinition-conformance' if how==':>>' else 'subset-type-conformance')+f' G::L{j}::g{j}')
        if lt(a): want.add(f'multiplicity-conformance G::H{j}::f{j}')
        if lt(b): want.add(f'multiplicity-conformance G::L{j}::g{j}')
        elif not lt(a) and b is not None and (b[1]>eff(a)[1] or (how==':>>' and b[0]<eff(a)[0])): want.add(f'multiplicity-conformance G::L{j}::g{j}')
    for j in range(2):                                   # a binding between two parts
        T,U=random.randrange(n),random.randrange(n); a,b=mult(0.5),mult(0.5)
        a,b=(None if lt(a) else a),(None if lt(b) else b)
        t.append(f'part def B{j} {{ part u : D{T}{mt(a)}; part v : D{U}{mt(b)}; binding w bind u = v; }}')
        (p,q),(r,s)=eff(a),eff(b)
        if not(reach(T,U) or reach(U,T)) or max(p,r)>min(q,s): want.add(f'binding-conformance G::B{j}::w')
    v0=random.random()<0.5; vs=random.random()<0.5; body=[]
    for j in range(3):
        if random.random()<0.7: body.append(f'variant part a{j} : D0;')
        else: body.append(f'part a{j} : D0;'); want.add(f'variation-member-not-variant G::V::a{j}')
    t.append(f'{"variation " if v0 else ""}part def W; variation part def V{" :> W" if vs else ""} {{ '+' '.join(body)+' }')
    if v0 and vs: want.add('variation-specializes-variation G::V')
    if random.random()<0.5: t.append('part def O { variant part o : D0; }'); want.add('variation-variant-outside G::O::o')
    par=random.random()<0.6; acts=[random.choice(['entry','do','exit']) for _ in range(random.randint(0,3))]
    body=' '.join(f'{k} action z{i};' for i,k in enumerate(acts)); x,y=random.sample(['p','q','r'],2); cross=random.random()<0.6
    t.append(f'state def S{" parallel" if par else ""} {{ {body} state p; state q; state r; '+(f'transition tr first {x} then {y};' if cross else '')+' }')
    if par and cross: want.add('transition-in-parallel-state G::S::tr')
    want|={f'state-action-duplicate G::S::z{i}' for i,k in enumerate(acts) if k in acts[:i]}
    kind=random.choice(['part','port','attribute']); t.append(f'part def K; port def KP; attribute def KA; part def Q {{ port k : {dict(part="K",port="KP",attribute="KA")[kind]}; part m : {random.choice(["K"]) if (ok:=random.random()<0.5) else "KA"}; }}')
    if kind!='port': want.add('port-typing G::Q::k')
    if not ok: want.add('usage-typing-kind G::Q::m')
    out.append({'text':'package G { '+' '.join(t)+' }','want':sorted(want)})
json.dump({'rules':RULES,'cases':out},sys.stdout)
