/**
 * What is said of one thing and holds for another: the value a step had before another stood in its place, the state a definition
 * reaches from values that no use of it starts from, and the one a default keeps shut where a part gives another value.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { runActionFlow, runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';

const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' })).model;
const id = (m: any, n: string): string => m.all().find((x: any) => x.declaredName === n && x.attrs.isLibrary !== true).id;

describe('the run of an action that states an inherited step anew', () => {
  const run = async (body: string): Promise<{ complete: boolean; at: (n: string) => unknown; has: (n: string) => boolean; unread: string }> => {
    const m = await load(`part h { ${['x', 'y', 'z', 'g'].map((v) => `attribute ${v} : Integer := 0;`).join(' ')} ${body} }`);
    const r = runActionFlow(m, id(m, 'ac'));
    return { complete: r.complete, at: (n) => r.valueStore.get(n), has: (n) => r.valueStore.has(n), unread: (r.unread ?? []).join('; ') };
  };
  const D0 = (out = ':= 0', then = 'action s2 assign z := s1.o;'): string => `action def D0 { action s1 { out o : Integer ${out}; } then ${then} }`;

  it('reads what the step in its place gives, by the path of the first', async () => {
    const r = await run(`${D0()} action ac : D0 { action :>> s1 { assign o := 5; } }`);
    expect([r.complete, r.at('z'), r.at('s1.o')]).toEqual([true, 5, 5]);
  });

  it('and by either name, in a step with steps of its own as well', async () => {
    const r = await run(`${D0(':= 0', 'action s2 { assign z := s1.o; }')} action ac : D0 { action r :>> s1 { assign o := 5; } action t assign y := r.o; first s2 then t; }`);
    expect([r.complete, r.at('z'), r.at('y')]).toEqual([true, 5, 5]);
    expect([r.at('r.o'), r.has('s1.o')], 'one value is shown once').toEqual([5, false]);
  });

  it('and where that step does nothing and only gives another value', async () => {
    const r = await run(`${D0('default := 0')} action ac : D0 { action :>> s1 { out :>> o := 5; } }`);
    expect([r.complete, r.at('z')]).toEqual([true, 5]);
  });

  it('a flow brings no value another step left under the same name', async () => {
    const r = await run('action ac { action s1 { out o : Integer; assign o := 1; } then action s2 { out o : Integer; } then action s3 { in i : Integer; assign z := i; } flow s2.o to s3.i; }');
    expect([r.complete, r.at('z')]).toEqual([false, undefined]);
  });

  it('shows nothing that an `if` may have changed which the step has beside others', async () => {
    const r = await run('action def D0 { action s0 assign g := 1; then action s1 if g == 1 { assign x := 3; } then action s2 assign z := x; } action ac : D0 { action :>> s1 { assign y := 1; } }');
    expect(r.complete).toBe(false);
    expect([r.at('x'), r.at('z')]).toEqual([undefined, undefined]);
    expect([r.at('g'), r.at('y')], 'what it does not touch is told').toEqual([1, 1]);
    expect(r.unread).toContain('nothing says when they are performed, so what `x` is is not told');
  });
});

/** What each row of the walk says: `P::H::st`, or `P::H::st in P::h2`. */
const rows = async (body: string): Promise<Record<string, { reached: string[]; unreachable: string[]; says: string; findings: string[] }>> => {
  const r = reachReport(await load(body));
  return Object.fromEntries(r.machines.map((w) => [`${w.machine.qualifiedName}${w.instance === undefined ? '' : ` in ${w.instance.qualifiedName}`}`, {
    reached: w.states.reachable.map((s) => s.name), unreachable: w.states.unreachable.map((s) => s.name), says: w.qualification,
    findings: r.diagnostics.filter((d) => d.message.startsWith('in `') === (w.instance !== undefined)).map((d) => d.message),
  }]));
};

describe('the row of a machine of a definition', () => {
  const st = (guard: string): string => `exhibit state st { entry; then a; state a; accept E if ${guard} then b; state b; }`;
  const H = `item def E; part def H { attribute g : Integer default := 0; ${st('g == 1')} }`;
  const ONLY = 'for the values read where the machine is written';

  it('says that it is of the values written there where a part gives another', async () => {
    const r = await rows(`${H} part h2 : H { attribute :>> g := 1; }`);
    expect(r['P::H::st']!.unreachable).toEqual(['b']);
    expect(r['P::H::st']!.says).toContain(`${ONLY}, and may be otherwise where another is given: \`P::h2\` gives \`g\` anew`);
    expect(r['P::H::st in P::h2']).toMatchObject({ reached: ['a', 'b'], unreachable: [] });
    expect(r['P::H::st in P::h2']!.says).not.toContain(ONLY);
    for (const f of r['P::H::st']!.findings) expect(f).toContain(ONLY);
  });

  it('says nothing of the kind where no part does, or where it comes to the same there', async () => {
    for (const part of ['part h1 : H;', 'part h1 : H { attribute :>> g := 2; }', 'part h1 : H { attribute k : Integer := 1; }']) {
      const r = await rows(`${H} ${part}`);
      expect(r['P::H::st']!.unreachable, part).toEqual(['b']);
      expect(r['P::H::st']!.says, part).not.toContain(ONLY);
    }
  });

  it('nor is it silent where a binding, a value one step further on, or a subset with a value gives it', async () => {
    const G = `item def E; part def H { attribute g : Integer default = 0; attribute n : Integer = 1; ${st('g == 1')} }`;
    const walked: Record<string, string> = {
      'part h2 : H { bind g = n; }': 'P::h2',
      'part h2 : H { bind n = g; }': 'P::h2',
      'part h2 : H { attribute k : Integer = 1; bind g = k; }': 'P::h2',
      'part h2 : H; attribute k : Integer = 1; bind h2.g = k;': 'P::h2',
      'part o { part h2 : H; attribute k : Integer = 1; bind k = h2.g; }': 'P::o::h2',
      'part o { part i { part h2 : H; } attribute k : Integer = 1; bind i.h2.g = k; }': 'P::o::i::h2',
      'part def K :> H { bind g = n; } part h2 : K;': 'P::K',
      'part def K :> H { attribute k : Integer default = 0; bind g = k; } part h2 : K { attribute :>> k = 1; }': 'P::h2',
      'part def K :> H { attribute k : Integer default = 0; attribute :>> g = k; } part h2 : K { attribute :>> k = 1; }': 'P::h2',
    };
    for (const [part, at] of Object.entries(walked)) {
      const r = await rows(`${G} ${part}`);
      expect(r['P::H::st']!.unreachable, part).toEqual(['b']);
      expect(r['P::H::st']!.says, part).toContain(`${ONLY}, and may be otherwise where another is given: \`${at}\` gives \``);
      expect(r[`P::H::st in ${at}`], part).toMatchObject({ reached: ['a', 'b'], unreachable: [] });
    }
    // A default binds nothing (KerML §8.4.4.11): what subsets a feature of one value and has a value itself gives that one, and it is not read here.
    for (const [part, at] of Object.entries({ 'part h2 : H { attribute k :> g = 1; }': 'P::h2', 'part h2 : H; attribute k :> h2.g = 1;': 'P::h2' })) {
      const r = await rows(`${G} ${part}`);
      expect(r['P::H::st']!.says, part).toContain(`\`${at}\` gives \`g\` anew`);
      expect(r[`P::H::st in ${at}`]?.unreachable ?? [], part).toEqual([]);
    }
    // One that comes to the same, or is of another feature, gives none.
    for (const part of ['part h2 : H { attribute k : Integer = 0; bind g = k; }', 'part h2 : H { attribute l : Integer; bind l = n; }', 'part h2 : H { attribute l : Integer; bind l = g; }', 'part h2 : H { attribute k :> g = 0; }']) {
      const r = await rows(`${G} ${part}`);
      expect([r['P::H::st']!.unreachable, Object.keys(r).length], part).toEqual([['b'], 1]);
      expect(r['P::H::st']!.says, part).not.toContain(ONLY);
    }
  });

  it('and names what another part asserts of a value where the value read there does not agree', async () => {
    const G = `item def E; part def H { attribute g : Integer default = 0; ${st('g == 1')} }`;
    for (const [part, said] of Object.entries({
      'part h2 : H { assert constraint { g == 1 } }': '`P::h2` asserts `g == 1`',
      'part h2 : H; assert constraint { h2.g == 1 }': '`P` asserts `h2.g == 1`',
      'constraint def Eq { in a : Integer; in b : Integer; a == b } part h2 : H { assert constraint c : Eq { in a = g; in b = 1; } }': '`P::h2` asserts `g == 1`',
    })) expect((await rows(`${G} ${part}`))['P::H::st']!.says, part).toContain(`${ONLY}, and may be otherwise where another is given: ${said}`);
    for (const part of ['part h2 : H { assert constraint { g <= 1 } }', 'part h2 : H { assert constraint { h == 1 } attribute h : Integer = 2; }', 'part h2 : H { constraint { g == 1 } }']) expect((await rows(`${G} ${part}`))['P::H::st']!.says, part).not.toContain(ONLY);
  });

  it('leaves an instance out only where the model contradicts itself there', async () => {
    const m = await load(`item def E; part def H { attribute g : Integer = 0; ${st('g == 1')} } part h2 : H { attribute :>> g = 1; } part h3 : H { attribute k : Integer = 1; bind g = k; }`);
    const r = reachReport(m);
    expect(r.machines.map((w) => w.instance?.qualifiedName ?? w.machine.qualifiedName)).toEqual(['P::H::st']);
    expect(r.diagnostics.filter((d) => /is not explored in/.test(d.message)).map((d) => /in `(P::h\d)`.*(contradicts itself)/.exec(d.message)?.slice(1))).toEqual([['P::h2', 'contradicts itself'], ['P::h3', 'contradicts itself']]);
  });

  it('nor is it silent where the tool walks no such part: a part inside, a part that is another one', async () => {
    const inside = await rows(`item def E; part def H { attribute g : Integer default := 0; part p { ${st('g == 1')} } } part h2 : H { attribute :>> g := 1; }`);
    expect(inside['P::H::p::st']!.says).toContain('`P::h2` gives `g` anew');
    const of = await rows(`item def E; part h { attribute g : Integer default := 0; ${st('g == 1')} } part h2 :> h { attribute :>> g := 1; }`);
    expect(of['P::h::st']!.says).toContain('`P::h2` gives `g` anew');
  });

  it('and so does a property that only the values it asks for decide', async () => {
    const m = await load(`item def E; part def H { attribute g : Integer default := 0; ${st('true')} } part h2 : H { attribute :>> g := 1; }`);
    const r = behaviourReport(m, { machineId: id(m, 'st'), pattern: 'pattern=absence, scope=globally, p=g == 1' }).properties;
    expect(r.map((p) => [p.machine.qualifiedName, p.claim])).toEqual([['P::H::st', 'pass'], ['P::H::st in P::h2', 'fail']]);
    expect(r[0]!.detail).toContain(ONLY);
  });

  it('nor is a part passed over where what the value is worked out from is given there by a feature that subsets it', async () => {
    for (const g of ['= m', ':= m', '= m + 0']) {
      const m = await load(`item def E; part def H { attribute m : Integer default = 0; attribute g : Integer ${g}; ${st('g == 1')} } part h1 : H { attribute c :> m = 2; }`);
      const r = behaviourReport(m, { machineId: id(m, 'st'), pattern: 'pattern=absence, scope=globally, p=g == 2' }).properties;
      expect(r.map((p) => [p.machine.qualifiedName, p.claim]), g).toEqual([['P::H::st', 'pass'], ['P::H::st in P::h1', 'inconclusive']]);
      expect(r[0]!.detail, g).toContain(ONLY);
    }
  });

  it('nor where something that need not be there may give what the value is worked out from', async () => {
    const m = await load(`item def E; part def H { attribute m : Integer default = 0; attribute g : Integer = m; ${st('g == 1')} } part h1 : H; attribute one : Integer = 1; part x [0..1] { bind h1.m = one; }`);
    const r = behaviourReport(m, { machineId: id(m, 'st'), pattern: 'pattern=absence, scope=globally, p=g == 1' }).properties;
    expect(r.map((p) => [p.machine.qualifiedName, p.claim])).toEqual([['P::H::st', 'pass'], ['P::H::st in P::h1', 'inconclusive']]);
    expect(r[0]!.detail).toContain(ONLY);
  });

  it('nor where a definition in between has redefined what is subset there', async () => {
    const K = 'part def K :> H { attribute :>> m default = 3; }';
    for (const [parts, at, more] of [
      [`${K} part h1 : K { attribute c :> m = 1; }`, 'P::h1', []],
      [`${K} part def K2 :> K { attribute c :> m = 1; } part h1 : K2;`, 'P::K2', []],
      [`${K} part def K2 :> K { attribute :>> m; } part h1 : K2 { attribute c :> m = 1; }`, 'P::h1', []],
    ] as const) {
      const m = await load(`item def E; part def H { attribute m : Integer default = 0; attribute g : Integer := m; ${st('g == 1')} } ${parts}`);
      const r = behaviourReport(m, { machineId: id(m, 'st'), pattern: 'pattern=absence, scope=globally, p=g == 3' }).properties;
      expect(r.filter((p) => p.machine.qualifiedName.endsWith(at)).map((p) => p.claim), parts).toEqual(['inconclusive', ...more]);
      expect(r.filter((p) => p.machine.qualifiedName.endsWith('P::K')).map((p) => p.claim), parts).toEqual(['fail']);
    }
  });
});

describe('a state definition whose every use begins later', () => {
  const Q = 'state def Q { entry; then c; state c; accept E if g == 0 then d; state d; }';
  const part = (held: string, more = ''): string => `item def E; item def F; part h { attribute g : Integer := 0; ${Q} ${more} exhibit state st { entry; then a; state a; accept F do assign g := 2 then b; ${held} } }`;

  it('is not said to reach what only the values at the start open', async () => {
    for (const held of ['state b { part p { exhibit state q : Q; } }', 'state b : Q;']) {
      const r = (await rows(part(held)))['P::h::Q']!;
      expect(r.reached, held).toEqual(['c']);
      expect(r.unreachable, held).toEqual([]);
      expect(r.says, held).toContain('every use of it is in a state or an action');
    }
  });

  it('is where one use is there from the start', async () => {
    for (const more of ['part q { exhibit state w : Q; }', 'exhibit state w : Q;']) expect((await rows(part('state b : Q;', more)))['P::h::Q']!.reached, more).toEqual(['c', 'd']);
    // the state the machine opens in is there from the start too
    const first = `item def E; item def F; part h { attribute g : Integer := 0; ${Q} exhibit state st { entry; then b; state b { part p { exhibit state q : Q; } } accept F do assign g := 2 then a; state a; } }`;
    expect((await rows(first))['P::h::Q']!.reached).toEqual(['c', 'd']);
  });

  it('does not lose what a second time in the state opens, whichever machine has the way back', async () => {
    const Q2 = 'state def Q { entry; then c; state c; state d; state e; transition t first c accept E if g == 1 then d; transition u first c accept F do assign g := 1 then e; }';
    const steps = 'entry; then a; state a; state b : Q; transition v first a accept E then b;';
    const back = (from = 'b'): string => `transition w first ${from} accept E then a;`;
    const inOne = async (uses: string): Promise<{ unreachable: string[]; findings: string[] }> => (await rows(`item def E; item def F; part def H { attribute g : Integer := 0; ${Q2} ${uses} }`))['P::H::Q']!;
    for (const uses of [
      `exhibit state st { ${steps} ${back()} }`,
      `state def D { ${steps} } state def MD :> D { ${back()} } exhibit state st : MD;`,
      `state def D { ${steps} } state def MD :> D { state bb :>> b; ${back('bb')} } exhibit state st : MD;`,
      `state def D { ${steps} } exhibit state st : D { ${back()} }`,
      `exhibit state st { ${steps} } } part def K :> H { exhibit state :>> st { ${back()} }`,
    ]) {
      const r = await inOne(uses);
      expect(r.unreachable, uses).toEqual([]);
      // It never runs beside itself there, and the reason does not say so.
      expect(r.findings.join('\n'), uses).toContain('`P::H::Q` changes `g` itself and may be entered again, starting then from what it left');
      expect(r.findings.join('\n'), uses).not.toContain('another instance');
    }
    // With no way back in any of them, it is entered once.
    for (const uses of [`exhibit state st { ${steps} }`, `state def D { ${steps} } state def MD :> D { state z; transition w first b accept E then z; } exhibit state st : MD;`]) expect((await inOne(uses)).unreachable, uses).toEqual(['d']);
  });
});

describe('a value that starts from another when what has it begins', () => {
  const st = (guard = 'q == 1', own = ''): string => `exhibit state st { ${own} entry; then c; state c; accept E if ${guard} then d; state d; }`;
  const Q = 'attribute q : Integer := x;';
  /** A machine that changes `x` on the way into the state that holds `held`. */
  const top = (held: string, act = 'do assign x := 1', more = ''): string => `exhibit state top { entry; then a; state a; accept F ${act} then b; state b { ${held} } ${more} }`;
  const z = (body: string): string => `item def E; item def F; item def G; part z { attribute x : Integer := 0; ${body} }`;
  const never = async (body: string, p = 'state d'): Promise<string[]> => {
    const m = await load(body);
    return reachReport(m).machines.filter((w) => ['st', 'SD'].includes(w.machine.name)).flatMap((w) => behaviourReport(m, { machineId: w.machine.id, pattern: `pattern=absence, scope=globally, p=${p}` }).properties.map((x) => x.claim));
  };
  const of = async (body: string): Promise<{ reached: string[]; unreachable: string[]; findings: string[] }[]> => Object.entries(await rows(body)).filter(([n]) => /::(st|SD)\b/.test(n)).map(([, r]) => r);

  it('is not said to be what it would be at the start, where that has changed before', async () => {
    const later: Record<string, string> = {
      'a part in the state': z(top(`part p { ${Q} ${st()} }`)),
      'a default': z(top(`part p { attribute q : Integer default := x; ${st()} }`)),
      'the machine itself': z(top(`part p { ${st('q == 1', Q)} }`)),
      'a part of a definition': z(`part def PD { ${Q} ${st()} } ${top('part p : PD;')}`),
      'worked out': z(top(`part p { attribute q : Integer := x + 0; ${st()} }`)),
      'what rests on it': z(top(`part p { ${Q} attribute r : Integer = q; ${st('r == 1')} }`)),
      'from another that starts so': z(top(`part p { attribute r : Integer := x; attribute q : Integer := r; ${st()} }`)),
      'from one held to it': z(top(`part p { attribute r : Integer = x; attribute q : Integer := r; ${st()} }`)),
      'by a path': `item def E; item def F; part w { attribute x : Integer := 0; } part z { ${top(`part p { attribute q : Integer := w.x; ${st()} }`, 'do assign w.x := 1')} }`,
      'as the state is entered': z(top(`entry assign x := 1; part p { ${Q} ${st()} }`, '')),
      'entered again': z(`exhibit state top { entry; then b; state b { part p { ${Q} ${st()} } } accept F do assign x := 1 then a; state a; accept F then b; }`),
      'a state definition in a part': z(`state def SD { ${Q} entry; then c; state c; accept E if q == 1 then d; state d; } ${top('part p { exhibit state s : SD; }')}`),
      'a state definition of the state': z(`state def SD { ${Q} entry; then c; state c; accept E if q == 1 then d; state d; } ${top('').replace('state b { }', 'state b : SD;').replace('state b {  }', 'state b : SD;')}`),
    };
    for (const [form, text] of Object.entries(later)) {
      const all = await of(text);
      expect(all.length, form).toBeGreaterThan(0);
      for (const r of all) expect(r.unreachable, form).toEqual([]);
      expect(all[0]!.findings.join('\n'), form).toContain('`P::z::top` changes `x`');
      expect(await never(text), form).toEqual(all.map(() => 'inconclusive'));
    }
    expect(await never(z(top(`part p { ${Q} ${st('true')} }`)), 'q == 1'), 'a property that alone reads it').toEqual(['inconclusive']);
  });

  it('nor where a part of a definition gives the value by it', async () => {
    // The row of the definition is for the values written there, and says so; the one of the part is not told.
    for (const [form, text] of Object.entries({
      'a start value stated anew': z(`part def PD { attribute q : Integer default := 0; ${st()} } ${top('part p : PD { attribute :>> q := x; }')}`),
      'a value held to it': z(`part def PD { attribute k : Integer default = 0; ${st('k == 1')} } ${top('part p : PD { attribute :>> k = x; }')}`),
    })) {
      const at = await rows(text);
      expect(at['P::z::PD::st']!.unreachable, form).toEqual(['d']);
      expect(at['P::z::PD::st']!.says, form).toContain('`P::z::top::b::p` gives');
      expect(at['P::z::PD::st in P::z::top::b::p']!.unreachable, form).toEqual([]);
    }
    // One part has the machine from the start, and one gives a value of its own and begins later: nothing of the first holds for it.
    const both = await of(z(`part def PD { attribute k : Integer default := 0; ${st('x == 0 and k == 1')} } part p0 : PD; ${top('part p : PD { attribute :>> k := 1; }')}`));
    for (const r of both) expect([r.reached.includes('d'), r.unreachable]).toEqual([false, []]);
  });

  it('a state entered again has its own values anew, and neither the walk nor the run goes by what it was left with', async () => {
    // s is entered with q = 0 each time: left at q = 1 with x = 1, and entered again, it goes to d.
    const text = (q: string): string => `item def E; item def F; item def G; part z { attribute x : Integer := 0; exhibit state st { entry; then s; state s { ${q} entry; then c; state c; accept E if x == 0 do assign q := 1 then c1; transition t first c accept E if x == 1 and q == 0 then d; state c1; accept F do assign x := 1 then c2; state c2; state d; } accept G if x == 1 then a; state a; accept G then s; } }`;
    for (const q of ['attribute q : Integer := 0;', 'attribute q : Integer default := 0;', 'attribute q : Integer := x - x;']) {
      expect((await of(text(q)))[0]!.unreachable, q).toEqual([]);
      const m = await load(text(q));
      const r = runStateMachine(m, id(m, 'st'), ['E', 'F', 'G', 'G', 'E']);
      expect(r.undecided?.join(), q).toContain('`q` starts anew each time `P::z::st::s` is entered');
    }
  });

  it('and is where every such beginning comes before a change', async () => {
    for (const [form, text] of Object.entries({
      'there from the start': z(`${top('')} part p { ${Q} ${st()} }`),
      'the state it opens in, once': z(`exhibit state top { entry; then b; state b { part p { ${Q} ${st()} } } accept F do assign x := 1 then a; state a; }`),
      'nothing changes it': z(top(`part p { ${Q} ${st()} }`, '')),
      'changed only after': z(top(`part p { ${Q} ${st()} }`, '', 'state e; transition t first b accept F do assign x := 1 then e;')),
      'changed while it is there': z(top(`part p { ${Q} ${st()} } entry; then b1; state b1; accept G do assign x := 1 then b2; state b2;`, '')),
      'and further in': z(top(`entry; then b1; state b1 { part p { ${Q} ${st()} } } state b2; transition t first b1 accept G do assign x := 1 then b2;`, '')),
    })) {
      expect((await of(text)).map((r) => r.unreachable), form).toEqual([['d']]);
      expect(await never(text), form).toEqual(['pass']);
      expect(await never(text, 'q == 1'), form).toEqual(['pass']);
    }
  });
});

describe('a value a step of an action begins with', () => {
  /** What `z` is at the end of the run of `ac`, `open` where the run says it does not tell it. */
  const ends = async (body: string): Promise<unknown> => {
    const m = await load(`part h { attribute x : Integer := 0; attribute z : Integer := 9; ${body} }`);
    const r = runActionFlow(m, id(m, 'ac'));
    if (r.valueStore.get('z') === undefined) expect(r.complete, body).toBe(false);
    return r.valueStore.get('z') ?? 'open';
  };
  const each = async (forms: Record<string, [body: string, z: unknown]>): Promise<void> => {
    for (const [form, [body, z]] of Object.entries(forms)) expect(await ends(body), form).toBe(z);
  };
  const after = (step: string, more = ''): string => `action ac { action s1 assign x := 1; then ${step} ${more} }`;
  const thrice = (body: string): string => `action ac { attribute n : Integer := 0; ${body} }`;
  const PASS = 'then action c3 assign n := n + 1;';

  it('is worked out as the step begins, wherever it is written (KerML §7.4.11)', async () => {
    await each({
      'a step with steps': [after('action s2 { attribute q : Integer := x; assign z := q; }'), 1],
      'by default': [after('action s2 { attribute q : Integer default := x; assign z := q; }'), 1],
      'and stays that': [after('action s2 { attribute q : Integer := x; action c1 assign x := 2; then action c2 assign z := q; }'), 1],
      'from another that begins with it': [after('action s2 { attribute r : Integer := q + 1; attribute q : Integer := x; assign z := r; }'), 2],
      'from what a step before left': ['action ac { action s1 { out o : Integer; assign o := 4; } then action s2 { attribute q : Integer := s1.o; assign z := q; } }', 4],
      'an output of a step that does nothing': [after('action s2 { out q : Integer := x; }', 'then action s4 assign x := 5; then action s3 assign z := s2.q;'), 1],
      'in what is performed': [`action def B { attribute q : Integer := x; assign z := q; } ${after('action s2 : B;')}`, 1],
      'given by who performs it': [`action def B { in q : Integer default := 7; assign z := q; } ${after('action s2 : B { in :>> q := x; }')}`, 1],
      'in a step that stands in the place of another': ['action def D { action s1 assign x := 1; then action s2 { out o : Integer default := 7; } then action s3 assign z := s2.o; } action ac : D { action :>> s2 { out :>> o := x; } }', 1],
      'in a branch': [after('if x == 1 { attribute q : Integer := x; assign z := q; }'), 1],
      'of the action itself': ['action ac { attribute q : Integer := x; action s1 assign x := 1; then action s2 assign z := q; }', 0],
      'in a part of the step': [after('action s2 { part p { attribute q : Integer := x; } assign z := p.q; }'), 'open'],
    });
  });

  it('is there anew with each pass of a loop, and each time a step is gone to', async () => {
    const twice = (step: string): string => thrice(`first start; then merge m; then ${step} then action s4 assign n := n + 1; then decide k; if n < 3 then m; if n >= 3 then done;`);
    await each({
      'a number': [thrice(`loop action b { attribute q : Integer := 0; action c1 assign q := q + 1; then action c2 assign z := q; ${PASS} } until n == 3;`), 1],
      'a loop with a name': [thrice(`action b while n < 3 { attribute q : Integer := 0; action c1 assign q := q + 1; then action c2 assign z := q; ${PASS} }`), 1],
      'worked out': [thrice(`while n < 3 { attribute q : Integer := n; action c2 assign z := q; ${PASS} }`), 2],
      'from the item': ['action ac { for i in (1, 2, 3) { attribute q : Integer := i * 2; action c1 assign q := q + 1; then action c2 assign z := q; } }', 7],
      'none': ['action ac { for i in (1, 2, 3) { attribute q : Integer; if i == 1 { assign q := 5; } then action c2 assign z := q; } }', 'open'],
      'a loop in a loop': [thrice(`loop { attribute m : Integer := 0; loop { attribute q : Integer := m; action c1 assign z := q; then action c2 assign m := m + 1; } until m == 2; ${PASS} } until n == 2;`), 1],
      'a branch in a loop': [thrice(`loop { if n < 9 { attribute q : Integer := 0; action c1 assign q := q + 1; then action c2 assign z := q; } then assign n := n + 1; } until n == 3;`), 1],
      'a loop that who performs it gives a number': ['action def D { attribute n : Integer := 0; action l loop { attribute q : Integer default := 0; action c1 assign q := q + 1; then action c2 assign z := q; then action c3 assign n := n + 1; } until n == 3; } action ac : D { action :>> l { attribute :>> q := 5; } }', 6],
      'and a value that a pass changes': ['action def D { attribute n : Integer := 0; action l loop { in q : Integer default = 0; action c2 assign z := q; then action c3 assign n := n + 1; } until n == 3; } action ac : D { action :>> l { in :>> q = n; } }', 'open'],
      'brought by a flow': [thrice(`action s1 { out o : Integer; assign o := 4; } then action b loop { inout q : Integer; action c1 assign q := q + 1; then action c2 assign z := q; ${PASS} } until n == 3; flow s1.o to b.q;`), 5],
      'a step gone to again': [twice('action s2 { attribute q : Integer := n; assign z := q; }'), 2],
      'and given a value by its place': [`action def B { in q : Integer; assign z := q; } ${twice('action s2 : B { in q = n; }')}`, 2],
    });
  });

  it('is one of its own beside another of its name, and what rests on that one is not told while it is hidden', async () => {
    const own = 'attribute q : Integer := 0; action c1 assign q := q + 5;';
    await each({
      'the one around, after a loop': [thrice(`attribute q : Integer := 7; loop action b { ${own} ${PASS} } until n == 3; then action s3 assign z := q;`), 7],
      'its own, by the path of the loop': [thrice(`attribute q : Integer := 7; action b loop { ${own} ${PASS} } until n == 3; then action s3 assign z := b.q;`), 5],
      'the one around, after a branch': ['action ac { attribute q : Integer := 7; if x == 0 action b { attribute q : Integer := 0; action c1 assign q := q + 5; } then action s3 assign z := q; }', 7],
      'the branch not taken has one': ['action ac { attribute b : Integer := 0; action s1 assign b := 1; then if x == 0 { assign z := b; } else { attribute b : Integer := 7; assign z := b; } }', 'open'],
      'the branch taken has it second': ['action ac { if x == 1 { attribute b : Integer := 3; assign z := b; } else { attribute b : Integer := 7; assign z := b; } }', 'open'],
      'what rests on the one around': [`action ac { attribute q : Integer := 7; attribute r : Integer = q + 1; action s0 assign q := 1; then action s2 { ${own} then action c2 assign z := r; } }`, 'open'],
      'and where that was not changed': [`action ac { attribute q : Integer := 7; attribute r : Integer = q + 1; action s2 { ${own} then action c2 assign z := r; } }`, 8],
      'and after it': [`action ac { attribute q : Integer := 7; attribute r : Integer = q + 1; action s0 assign q := 1; then action s2 { ${own} } then action s3 assign z := r; }`, 2],
      'and what its own holds': [`action ac { attribute q : Integer := 7; action s0 assign q := 1; then action s2 { ${own} attribute s : Integer = q * 2; then action c2 assign z := s; } }`, 10],
    });
  });

  it('and a condition is not one of a body: what an `if` or a loop asks is not told where the body has its own of that name', async () => {
    const own = (v: number): string => `attribute g : Integer := ${v};`;
    await each({
      'an `if`': [`action ac { ${own(0)} action i1 if g == 0 { ${own(5)} assign z := g; } else { assign z := 1; } }`, 'open'],
      'asked before each pass': [thrice(`${own(0)} action l while n < 3 + g { ${own(5)} assign n := n + 1; } then assign z := n;`), 'open'],
      'asked after it': [thrice(`${own(0)} loop { ${own(5)} assign n := n + 1; } until n > g; then assign z := n;`), 'open'],
      'the bound of a range': [`action ac { ${own(3)} action l for i in 1..g { ${own(0)} assign z := i; } }`, 'open'],
      'of a name that is only its own': [thrice(`loop { ${own(5)} assign n := n + 1; } until n > g - 3; then assign z := n;`), 3],
      'and of one only around it': [thrice(`${own(3)} loop { attribute q : Integer := 5; assign n := n + 1; } until n == g; then assign z := n;`), 3],
    });
  });

  it('and a run that stops at a guard it cannot evaluate does not show what the steps after it may change', async () => {
    const ac = (then: string): string => `attribute k : Integer; action ac { first start; then assign z := 1; then decide d; if k > 1 then p; else q; action p { first start; then assign ${then} := 7; then done; } action q { first start; then done; } }`;
    await each({ 'what one of them changes': [ac('z'), 'open'], 'what none changes': [ac('x'), 1] });
  });

  it('a value held to another is not told in a step that changes that one', async () => {
    const B = 'action def B { in q : Integer; action c1 assign x := 2; then action c2 assign z := q; }';
    await each({
      'given with `=`': [`${B} ${after('action s2 : B { in q = x; }')}`, 'open'],
      'given with `:=`': [`${B} ${after('action s2 : B { in q := x; }')}`, 1],
      'stated in the step': [after('action s2 { in q : Integer = x; action c1 assign x := 2; then action c2 assign z := q; }'), 2],
    });
  });

  it('and one the caller of the run gives is what the rest of the action starts from', async () => {
    const m = await load('part h { attribute x : Integer := 0; attribute z : Integer := 9; action ac { in n : Integer := 0; attribute q : Integer := n + 1; assign z := q; } }');
    expect(runActionFlow(m, id(m, 'ac'), { store: { n: 4 } }).valueStore.get('z')).toBe(5);
    expect(runActionFlow(m, id(m, 'ac')).valueStore.get('z')).toBe(1);
  });
});

describe('a use of a machine that gives a parameter without `:>>`', () => {
  const machine = 'state def M { in k : Integer default = 0; in g : Integer default = 0; entry; then a; state a; transition t1 first a accept e if g == 1 then b; state b; }';
  it.each([
    ['by its name and place', 'in k = 0; in g = 1;', 'gives `g` anew'],
    ['by its place, under another name', 'in k = 0; in other = 1;', 'gives `g` anew'],
  ])('%s', async (_, given, said) => {
    const all = await rows(`${machine} part h { exhibit state m : M { ${given} } }`);
    expect(all['P::M']!.unreachable).toEqual(['b']);
    expect(all['P::M']!.says).toContain(said);
  });
  it('and nothing is said of one that gives the same', async () => {
    const all = await rows(`${machine} part h { exhibit state m : M { in k = 0; in g = 0; } }`);
    expect(all['P::M']!.says).not.toContain('anew');
  });
  it('and a special that gives it by its place is not walked at the default of the general', async () => {
    const m = await load('state def M { in g : Integer default = 0; entry; then a; state a; transition t1 first a accept e if g == 1 then b; state b; } state def M1 :> M { in x : Integer = 1; state c; transition t3 first b accept e then c; }');
    const walk = reachReport(m).machines.find((w) => w.machine.qualifiedName === 'P::M1')!;
    expect(walk.states.unreachable).toEqual([]);
    expect(JSON.stringify(walk)).toContain('P::M1::x is by its place the parameter P::M::g of its general machine');
    const [row] = behaviourReport(m, { machineId: id(m, 'M1'), pattern: 'pattern=absence, scope=globally, p=state b' }).properties;
    expect(row!.claim).toBe('inconclusive');
  });
});

describe('a guard over a text', () => {
  const st = 'attribute nm : String default = "a"; exhibit state st { entry; then as1; state as1; transition t4 first as1 accept go if nm == "b" then bs; state bs; }';
  it('is read in a part that gives the text anew, as one over a number is', async () => {
    const m = await load(`item def go; part def GS { ${st} } part g4 : GS { attribute :>> nm = "b"; }`);
    const walks = reachReport(m).machines;
    expect(walks.map((w) => [w.machine.qualifiedName, w.states.unreachable.length])).toEqual([['P::GS::st', 1], ['P::GS::st', 0]]);
    expect(JSON.stringify(walks[0])).toContain('gives `nm` anew');
  });
});

describe('how often a step happens', () => {
  const claim = async (body: string, p: string, n: number): Promise<string> => {
    const m = await load(`item def e; item def f; part h { ${body} }`);
    return behaviourReport(m, { machineId: id(m, 'st'), pattern: `pattern=bounded-existence, scope=globally, p=${p}, n=${n}` }).properties[0]!.claim;
  };
  const ROW = 'exhibit state st { entry; then a; state a; state b; state c; transition t1 first a accept e then b; transition t2 first b accept e then c; }';
  const LOOP = 'attribute k : Integer := 0; exhibit state st { entry; then a; state a; transition t first a accept e if k < 3 do assign k := k + 1 then a; }';
  const CHAIN = 'exhibit state st { entry; then a; state a; state b; state c; state d; transition t1 first a accept e then b; transition t2 first b then c; transition t3 first c then d; }';
  it.each([
    ['one event twice in a row', ROW, 'trigger e', 1],
    ['a transition three times in a row', LOOP, 'fires t', 2],
  ])('counts %s as often as it is', async (_, body, p, n) => {
    expect(await claim(body, p, n)).toBe('fail');
    expect(await claim(body, p, n + 1)).toBe('pass');
  });
  it('and one event once, whatever follows of itself', async () => {
    expect(await claim(CHAIN, 'trigger e', 1)).toBe('pass');
    expect(await claim(CHAIN, 'fires t2', 1)).toBe('pass');
  });
  it('and a state that lasts once', async () => {
    expect(await claim('exhibit state st { entry; then a; state a { entry; then x; state x; state y; transition first x accept e then y; } state b; transition first a accept f then b; }', 'state a', 1)).toBe('pass');
  });
});
