"""Pairs of random protocol machines, compatibility computed from interface automata (de Alfaro, Henzinger 2001).

  python3 scripts/gen-interface-oracle.py [seed] [pairs] > test/fixtures/verification/interface-oracle.json

A pair is compatible when the two machines cannot reach, by their own sends and silent steps alone, a state where one
sends what the other does not accept: the environment withholds every event, those that trigger a send included.
"""
import json,random,sys
random.seed(int(sys.argv[1]) if len(sys.argv)>1 else 3); N=int(sys.argv[2]) if len(sys.argv)>2 else 400
ITEMS={'A':['ra','rb'],'B':['sa','sb']}; TYPE={'ra':'Ra','rb':'Rb','sa':'Sa','sb':'Sb'}   # what each side sends
out=[]
def machine(side):
    other='B' if side=='A' else 'A'; n=random.randint(2,4); names=[f'{side.lower()}{i}' for i in range(n)]; mv={s:[] for s in names}
    for s in names:
        k=random.random()
        if k<0.3:                                       # leaves on its own: a send, or a silent step
            t=random.choice([x for x in names if x!=s]); mv[s].append(('out',random.choice(ITEMS[side]),t) if random.random()<0.75 else ('int',None,t))
        elif k<0.92:
            labels=random.sample([('in',i) for i in ITEMS[other]]+[('env',f'e{side}1'),('env',f'e{side}2')]+[('tout',i) for i in ITEMS[side]],random.randint(1,3)); used=0
            for kind,x in labels:
                t=random.choice(names)
                if kind=='tout': used+=1; mv[s].append(('tout',x,t,f'g{side}{used}'))
                else: mv[s].append((kind,x,t))
    return names,mv
def text(side,names,mv):
    p='pa' if side=='A' else 'pb'; r=[]
    for s in names:
        for m in mv[s]:
            if m[0]=='out': r.append(f'transition first {s} do snd_{m[1]} then {m[2]};')
            elif m[0]=='tout': r.append(f'transition first {s} accept {m[3]} do snd_{m[1]} then {m[2]};')
            elif m[0]=='int': r.append(f'transition first {s} then {m[2]};')
            elif m[0]=='in': r.append(f'transition first {s} accept {TYPE[m[1]]} via {p} then {m[2]};')
            else: r.append(f'transition first {s} accept {m[1]} then {m[2]};')
    return f'part def P{side} {{ port {p} : D{side}; '+' '.join(f'action snd_{i} {{ send new {TYPE[i]}() via {p}; }}' for i in ITEMS[side])+f' exhibit state m {{ entry; then {names[0]}; '+' '.join(f'state {s};' for s in names)+' '+' '.join(r)+' } }'
for _ in range(N):
    na,ma=machine('A'); nb,mb=machine('B')
    accepts=lambda mv,s,i:[m[2] for m in mv[s] if m[0]=='in' and m[1]==i]
    def steps(a,b):
        for me,mv,you,ov,wrap in((a,ma,b,mb,lambda x,y:(x,y)),(b,mb,a,ma,lambda x,y:(y,x))):
            for m in mv[me]:
                if m[0]=='int': yield 'auto',wrap(m[2],you)
                elif m[0]=='env': yield 'env',wrap(m[2],you)
                elif m[0] in('out','tout'):
                    for t in accepts(ov,you,m[1]): yield ('auto' if m[0]=='out' else 'env'),wrap(m[2],t)
    def bad(a,b): return {(m[1],m[0]=='out') for me,mv,you,ov in((a,ma,b,mb),(b,mb,a,ma)) for m in mv[me] if m[0] in('out','tout') and not accepts(ov,you,m[1])}
    def closure(kinds):
        seen={(na[0],nb[0])}; td=list(seen)
        while td:
            for k,t in steps(*td.pop()):
                if k in kinds and t not in seen: seen.add(t); td.append(t)
        return seen
    allS=closure(('auto','env')); own=closure(('auto',))
    forced=sorted({i for s in own for i,auto in bad(*s) if auto}); found=sorted({i for s in allS for i,_ in bad(*s)})
    dead=any(not list(steps(*s)) and not bad(*s) for s in allS)
    body='package G { '+' '.join(f'item def {t};' for t in TYPE.values())+' port def DA { '+' '.join(f'out item {i} : {TYPE[i]};' for i in ITEMS['A'])+' '+' '.join(f'in item {i} : {TYPE[i]};' for i in ITEMS['B'])+' } port def DB { '+' '.join(f'in item {i} : {TYPE[i]};' for i in ITEMS['A'])+' '+' '.join(f'out item {i} : {TYPE[i]};' for i in ITEMS['B'])+' } '+text('A',na,ma)+' '+text('B',nb,mb)+' part sys { part x : PA; part y : PB; connect x.pa to y.pb; } }'
    out.append({'text':body,'compatible':not forced,'forced':forced,'found':found,'dead':dead})
json.dump(out,sys.stdout)
