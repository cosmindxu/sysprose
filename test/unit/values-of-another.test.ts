/**
 * What is said of one thing and holds for another: the value a step had before another stood in its place, the state a definition
 * reaches from values that no use of it starts from, and the one a default keeps shut where a part gives another value.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { runActionFlow } from '../../src/semantics/execute';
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
