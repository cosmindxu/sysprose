"""Systems of three connected protocol machines, judged here by a walk written from the definitions.

  python3 scripts/gen-interface-system-oracle.py [seed] [systems] > test/fixtures/verification/interface-system-oracle.json

`queue` 0 is the synchronous product (de Alfaro, Henzinger 2001): an item leaves its sender and enters its receiver in one
step, and a send the receiver takes nowhere is an unspecified reception. `queue` n puts a FIFO of n at each receiving port
(Brand, Zafiropulo 1983): a send into a full one is an overflow and is not taken, and a head is an unspecified reception
where the receiver, by any steps that do not read that queue, comes to no state that takes it. A system is compatible when
sends and silent steps alone, the environment withholding every event, come to no unspecified reception.
"""
import json,random,sys
random.seed(int(sys.argv[1]) if len(sys.argv)>1 else 5); N=int(sys.argv[2]) if len(sys.argv)>2 else 300; out=[]
for _ in range(N):
    links=[(0,1),(1,2)]+([(0,2)] if random.random()<0.4 else []); Q=random.choice([0,0,1,2])
    items={}                                              # item -> (link, sender, receiver)
    for c,(a,b) in enumerate(links): items[f'i{c}f']=(c,a,b); items[f'i{c}r']=(c,b,a)
    ty=lambda i:'T'+i[1:]; M=[]
    for k in range(3):
        names=[f'{"abc"[k]}{j}' for j in range(random.randint(2,3))]; ins=[i for i,(c,s,r) in items.items() if r==k]; outs=[i for i,(c,s,r) in items.items() if s==k]; mv={s:[] for s in names}; g=0
        for s in names:
            if random.random()<0.3: t=random.choice([x for x in names if x!=s]); mv[s].append(('out',random.choice(outs),t) if random.random()<0.8 else ('int',None,t)); continue
            for kind,x in random.sample([('in',i) for i in ins]*2+[('env',f'e{k}')]+[('tout',i) for i in outs],random.randint(1,3)):
                if any(m[:2]==(kind,x) for m in mv[s]): continue
                g+=kind=='tout'; mv[s].append((kind,x,random.choice(names),f'g{k}{g}'))
        M.append((names,mv))
    def takes(k,s,i): return [m[2] for m in M[k][1][s] if m[0]=='in' and m[1]==i]
    def ever(k,s,i):
        seen={s}; td=[s]
        while td:
            q=td.pop()
            if takes(k,q,i): return True
            for m in M[k][1][q]:
                if m[0]=='in' and items[m[1]][0]==items[i][0]: continue
                if m[2] not in seen: seen.add(m[2]); td.append(m[2])
        return False
    put=lambda st,k,t:st[:k]+(t,)+st[k+1:]
    def look(node):
        """(steps, bad, overflow): steps are (by the parts alone?, node); bad and overflow are (item, by the parts alone?)"""
        st,qs=node; q=dict(qs); steps=[]; bad=set(); over=set(); pack=lambda d:tuple(sorted((x,y) for x,y in d.items() if y))
        for k in range(3):
            for m in M[k][1][st[k]]:
                own=m[0]!='env' and m[0]!='tout'
                if m[0] in('int','env'): steps.append((own,(put(st,k,m[2]),qs)))
                elif m[0]=='in':
                    ch=(items[m[1]][0],k)
                    if Q and q.get(ch,())[:1]==(m[1],): steps.append((True,(put(st,k,m[2]),pack({**q,ch:q[ch][1:]}))))
                else:
                    c,_,r=items[m[1]]; ch=(c,r)
                    if Q:
                        if len(q.get(ch,()))>=Q: over.add((m[1],own))
                        else: steps.append((own,(put(st,k,m[2]),pack({**q,ch:q.get(ch,())+(m[1],)}))))
                    else:
                        T=takes(r,st[r],m[1])
                        if not T: bad.add((m[1],own))
                        steps+=[(own,(put(put(st,k,m[2]),r,t),qs)) for t in T]
        for (c,r),w in q.items():
            if not ever(r,st[r],w[0]): bad.add((w[0],True))
        return steps,bad,over
    init=(tuple(M[k][0][0] for k in range(3)),())
    def closure(own_only):
        seen={init:look(init)}; td=[init]
        while td:
            for own,t in seen[td.pop()][0]:
                if (own or not own_only) and t not in seen: seen[t]=look(t); td.append(t)
        return seen
    A=closure(False); O=closure(True)
    forced=sorted({i for s,b,o in O.values() for i,own in b if own}); found=sorted({i for s,b,o in A.values() for i,_ in b}); over=sorted({i for s,b,o in A.values() for i,_ in o})
    dead=any(not s and not b and not o for s,b,o in A.values())
    t=['item def '+ty(i)+';' for i in items]
    for c,(a,b) in enumerate(links): t+=[f'port def D{c}a {{ out item i{c}f : T{c}f; in item i{c}r : T{c}r; }}',f'port def D{c}b {{ in item i{c}f : T{c}f; out item i{c}r : T{c}r; }}']
    for k in range(3):
        names,mv=M[k]; r=[]
        for s in names:
            for m in mv[s]:
                p='p'+str(items[m[1]][0]) if m[1] in items else ''
                r.append(f'transition first {s} '+{'out':f'do snd_{m[1]} ','int':'','tout':f'accept {m[-1]} do snd_{m[1]} ','in':f'accept {ty(m[1])+" via "+p if p else ""} ','env':f'accept {m[1]} '}[m[0]]+f'then {m[2]};')
        t.append(f'part def P{k} {{ '+' '.join(f'port p{c} : D{c}{"a" if a==k else "b"};' for c,(a,b) in enumerate(links) if k in(a,b))+' '+' '.join(f'action snd_{i} {{ send new {ty(i)}() via p{c}; }}' for i,(c,s,_) in items.items() if s==k)+f' exhibit state m {{ entry; then {names[0]}; '+' '.join(f'state {s};' for s in names)+' '+' '.join(r)+' } }')
    t.append('part sys { part x : P0; part y : P1; part z : P2; '+' '.join(f'connect {"xyz"[a]}.p{c} to {"xyz"[b]}.p{c};' for c,(a,b) in enumerate(links))+' }')
    out.append({'text':'package G { '+' '.join(t)+' }','queue':Q,'compatible':not forced,'found':found,'overflow':over,'dead':dead})
json.dump(out,sys.stdout)
