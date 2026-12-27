/**
 * Notation that loaded and was not saved as it was read, or was read as something else, found with models written by other
 * people (2026-12-25). The models here are this project's own.
 */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '@text/load';
import { serializeElement } from '@text/serializer';
import { saveRoundTripLosses } from '@text/save-roundtrip';
import { executeModel, runActionFlow, runStateMachine } from '@semantics/execute';
import { SimulationSession } from '@semantics/index';
import { reachReport } from '@semantics/mc/explore';

const load = async (text: string) => {
  const l = await loadModelText(text, { fileName: 'n.sysml' });
  const m = l.model!;
  const saved = m.roots().filter((r) => r.attrs.isLibrary !== true).map((r) => serializeElement(m, r.id)).join(' ').replace(/\s+/g, ' ');
  const errors = l.report.diagnostics.filter((x) => x.severity === 'error').map((x) => x.message);
  return { m, d: l.report.diagnostics, errors, saved };
};

/** Read with no error and no detail left out, and nothing lost on a save; the texts the save must hold. */
const kept = async (text: string, ...written: string[]) => {
  const { m, d, errors, saved } = await load(text);
  expect(errors).toEqual([]);
  expect(d.filter((x) => x.code === 'mapper/parsed-detail-unread').map((x) => x.message)).toEqual([]);
  for (const w of written) expect(saved).toContain(w);
  expect(await saveRoundTripLosses(m)).toEqual([]);
};

describe('the `until` of a loop that has a name (§7.17.6)', () => {
  it.each([
    ['named', 'action a loop { action x; } until n == 1;'],
    ['typed', 'action a : T loop { action x; } until n == 1 or n > 7;'],
    ['after a `then`', 'action b; then action a loop { action x; } until n == 1;'],
    ['with an empty body', 'action a loop { } until n == 1;'],
    ['a while', 'while n < 5 { action x; } until n == 1;'],
    ['with no name', 'loop { action x; } until n == 1;'],
  ])('%s: the condition is in the save', async (_name, body) => {
    await kept(`package P { action def T; action def A { attribute n = 0; ${body} } }`, body);
  });
});

describe('the multiplicity of a flow (§7.16.2)', () => {
  it('is kept, beside a type, a payload and a body', async () => {
    const flows = ['flow f [3] from a.x to b.x;', 'flow g : F [2..*] of T from a.x to b.x;', 'message m [*] of T from a to b;'];
    await kept(`package P { item def T; abstract flow def F; part def A { item x : T; } part a : A; part b : A; ${flows.join(' ')} }`, ...flows);
  });
});

describe('an alias is not saved as a name for itself (KerML §7.2.5.3)', () => {
  it.each([
    ['of the name of what it stands for', 'package L { part def W; } package Q { alias W for L::W; }', ['alias W for L::W;']],
    ['whose short name is that', 'package L { part def X; } package Q { alias <X> Z for L::X; }', ['alias <X> Z for L::X;']],
    ['beside a public import of it', 'package L { part def W; } package Q { public import L::*; alias W for L::W; }', ['alias W for L::W;']],
    ['of a member of a package beside it', 'package Q { package S { part def T; } alias T for S::T; }', ['alias T for S::T;']],
    ['a second alias, by the name the first gives', 'package L { part def W; } package Q { alias W for L::W; alias V for W; }', ['alias W for L::W;', 'alias V for W;']],
  ])('%s', async (_name, text, written) => {
    await kept(text, ...written);
  });

  it('what is typed by the alias keeps its type', async () => {
    const { m } = await load('package L { part def W; } package Q { alias W for L::W; } package R { private import Q::*; part p : W; }');
    const again = await loadModelText(m.roots().filter((r) => r.attrs.isLibrary !== true).map((r) => serializeElement(m, r.id)).join('\n'));
    const p = again.model!.all().find((e) => e.declaredName === 'p')!;
    expect(again.model!.typesOf(p.id).map((t) => again.model!.qualifiedName(t.id))).toContain('L::W');
  });
});

describe('what a returned feature holds in its body is read (BNF ReturnParameterMember)', () => {
  it.each([
    ['a feature', 'calc def C { return r { attribute limit = 3; } }', 'return r { attribute limit = 3; }'],
    ['a note', 'calc def C { return r : ScalarValues::Real { doc /* why */ } }', '{ doc /* why */ }'],
  ])('%s', async (_name, body, written) => {
    await kept(`package P { ${body} }`, written);
  });
});

describe('`first start; then …` in a file with a syntax error before it', () => {
  // The succession had the range of the use case around it, so the use case's body was given to the succession: its
  // subject and steps were in no use case, the save dropped them, and each `then done;` had "1 endpoint(s)".
  const USE = (n: number) => `use case u${n} { subject c : Car; first start; then action a${n} : Go { in v = ${n}; } then done; }`;
  const text = (bad: string) => `package P { part def Car; action def Go { in v; } ${bad} ${USE(1)} ${USE(2)} }`;

  it('the body stays with its use case, and only the syntax error is reported', async () => {
    const { m, d, errors, saved } = await load(text('part broken { return a <= b; }'));
    expect(errors.length).toBeGreaterThan(0);
    expect(d.filter((x) => x.severity === 'error' && !x.code?.startsWith('parse/')).map((x) => x.message)).toEqual([]);
    for (const n of [1, 2]) {
      const u = m.all().find((e) => e.declaredName === `u${n}`)!;
      expect(m.children(u.id).filter((c) => c.declaredName).map((c) => c.declaredName)).toEqual(['c', `a${n}`]);
      expect(m.children(m.all().find((e) => e.declaredName === `a${n}`)!.id).some((c) => c.declaredName === 'v')).toBe(true);
      expect(saved).toContain(USE(n));
    }
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it('a `first` that names nothing is still reported', async () => {
    const { d } = await load('package P { action def A { action a; first nosuch then a; } }');
    expect(d.some((x) => x.code === 'ref/unresolved-reference')).toBe(true);
  });
});

describe('a name read from the global namespace, `$::A::B` (KerML BNF QualifiedName)', () => {
  // `Q::P` hides the root `P`, and has a `W` of its own.
  const LIB = 'package P { part def W { attribute rate; port q; } part big { part w : W; } requirement def R; }';
  const hidden = (body: string) => `${LIB} package Q { package P { part def W; } ${body} }`;

  it.each([
    ['a type', 'part a : $::P::W;', 'part a : $::P::W;'],
    ['a general', 'part def B :> $::P::W;', 'part def B :> $::P::W;'],
    ['an alias', 'alias Z for $::P::W;', 'alias Z for $::P::W;'],
    ['a type of the library', 'attribute m : $::ISQ::MassValue;', 'attribute m : $::ISQ::MassValue;'],
    ['the end of a relation', 'requirement r : P::R; satisfy r by $::P::big.w;', 'by $::P::big.w;'],
    ['a value', 'attribute e = $::P::big.w.rate;', 'attribute e = $::P::big.w.rate;'],
  ])('%s', async (_name, body, written) => {
    await kept(hidden(body), written);
  });

  it('is the element at the root, not the nearer one of the name', async () => {
    const { m } = await load(hidden('part near : P::W; part far : $::P::W; connect $::P::big.w.q to far.q;'));
    const typeOf = (n: string) => m.typesOf(m.all().find((e) => e.declaredName === n)!.id).filter((t) => t.attrs.isLibrary !== true).map((t) => m.qualifiedName(t.id));
    expect(typeOf('near')).toEqual(['Q::P::W']);
    expect(typeOf('far')).toEqual(['P::W']);
  });

  it('an import from it finds the root namespace', async () => {
    const { m, errors } = await load(`${LIB} package Q { package P { } private import $::P::*; part x : W; }`);
    expect(errors).toEqual([]);
    expect(m.typesOf(m.all().find((e) => e.declaredName === 'x')!.id).map((t) => m.qualifiedName(t.id))).toContain('P::W');
  });

  it('as a step of a chain it is the feature the chain has', async () => {
    const S = `${LIB} package Q { part def W2 :> P::W { attribute :>> rate; } part def Sys { part s : P::W; part t : W2; }`;
    const target = async (written: string) => {
      const { m, errors, saved } = await load(`${S} part y : Sys { :>> ${written} = 0.5; } }`);
      expect(errors).toEqual([]);
      expect(await saveRoundTripLosses(m)).toEqual([]);
      const y = m.all().find((e) => e.declaredName === 'y')!;
      const red = m.children(y.id).flatMap((c) => m.relationshipsFrom(c.id)).find((r) => r.eClass === 'Redefinition')!;
      return { at: m.qualifiedName(red.target![0]!), chain: red.attrs.chain, saved };
    };
    for (const step of ['s', 't']) {
      const plain = await target(`${step}.rate`);
      expect(await target(`${step}.$::P::W::rate`)).toEqual(plain);
      // W2 redefines it without a name, and has its own.
      expect(plain).toMatchObject({ at: step === 's' ? 'P::W::rate' : 'Q::W2::«AttributeUsage»', chain: `${step}.rate` });
      expect(plain.saved).toContain(`:>> ${step}.rate = 0.5;`);
    }
  });

  it.each([
    ['a root that is not there', 'part a : $::Nope::X;', '$::Nope::X'],
    ['a name that is nearer and not at the root', 'part def Near; part a : $::Near;', '$::Near'],
    ['a name of the library that is not at the root', 'part a : $::Part;', '$::Part'],
    ['a step to a feature the chain does not have', 'part def V { attribute rate; } part def Sys { part s : $::P::W; } part y : Sys { :>> s.$::Q::V::rate = 1; }', 's.$::Q::V::rate'],
  ])('%s is still an error', async (_name, body, ref) => {
    const { errors, saved } = await load(hidden(body));
    expect(errors.join('\n')).toContain(`"${ref}"`);
    expect(saved).toContain(ref);
  });
});

describe('a loop is one loop, with a name or without (§7.17.6, BNF WhileLoopNode, ForLoopNode, ActionBodyParameter)', () => {
  const UP = 'assign n := n + 1;';
  // [text, what `n` is after it from 0, worked out by hand; undefined where no run can tell]
  const LOOPS: readonly [body: string, n: number | undefined][] = [
    [`action a1 loop { ${UP} } until n == 5;`, 5],
    [`action a1 while n < 5 { ${UP} }`, 5],
    ['action a1 for i in (1, 2, 5) { assign n := i; }', 5],
    [`private action a1 loop { ${UP} } until n == 5;`, 5],
    [`action loop { ${UP} } until n == 5;`, 5],
    [`loop action b { ${UP} } until n == 5;`, 5],
    [`while n < 5 action b { ${UP} }`, 5],
    ['for i in (1, 2, 5) action b { assign n := i; }', 5],
    [`action a1 loop action b { ${UP} } until n == 5;`, 5],
    [`while n < 9 { ${UP} } until n == 5;`, 5],
    [`action a1 while n < 5 { ${UP} } until n == 9;`, 5],
    [`first start; then loop { ${UP} } until n == 5; then done;`, 5],
    [`first start; then action a1 loop { ${UP} } until n == 5; then done;`, 5],
    ['if n == 0 action b { assign n := 5; } else action c { assign n := 4; }', 5],
    ['if n == 1 action b { assign n := 4; } else action c { assign n := 5; }', 5],
    [`action a1 loop { ${UP} }`, undefined],
    [`action a1 while n >= 0 { ${UP} }`, undefined],
    [`action a1 : T loop { ${UP} } until n == 5;`, undefined],
    [`loop action b { attribute k := 9; assign k := 1; ${UP} } until b.k > 5;`, undefined],
  ];
  const T = 'action def T { attribute q := 0; assign q := 1; }';
  const N = 'attribute n : ScalarValues::Integer := 0;';
  const machine = (inside: string, effect = '', own = '') => `package P { ${T} state def S { ${N} ${own} entry; then a; state a; state b { ${inside} } state yes; state no;
    transition t0 first a ${effect} then b; transition t1 first b if n == 5 then yes; transition t2 first b if n != 5 then no; } }`;

  it.each(LOOPS)('%s', async (body, n) => {
    const text = `package P { ${T} action def M { ${N} ${body} } }`;
    await kept(text, body.replace(/ else .*/, ''));
    const { m } = await load(text);
    const r = runActionFlow(m, m.all().find((e) => e.declaredName === 'M')!.id);
    expect(r.complete, String(r.unread)).toBe(n !== undefined);
    if (n !== undefined) expect(r.valueStore.get('n')).toBe(n);
    for (const t of [machine(`entry action { ${body} }`), machine(`do action { ${body} }`), machine('', `do action { ${body} }`)]) await walked(t, n === 5);
  });

  /** The machine ends in `yes` on every surface, or where it cannot be run, in no state and in no claim. */
  const walked = async (text: string, runs: boolean) => {
    const { m, errors } = await load(text);
    expect(errors).toEqual([]);
    const s = m.all().find((e) => e.declaredName === 'S')!.id;
    const ends = [runStateMachine(m, s, []).visited, new SimulationSession(m, s).toTrace().finalStates].map((ids) => m.get([...ids].at(-1) ?? '')?.declaredName);
    expect(ends).toEqual(runs ? ['yes', 'yes'] : [undefined, undefined]);
    const reach = reachReport(m).machines[0]!;
    expect(reach.exhaustive, reach.unsupported.map((u) => u.detail).join()).toBe(runs);
    if (runs) expect(reach.states.unreachable.map((x) => x.name)).toEqual(['no']);
  };

  it.each(['perform lp;', 'action z :> lp;', 'action z ::> lp;', 'perform action z :> lp;', 'action y { perform lp; }'])('who performs a named loop goes round with it: %s', async (by) => {
    for (const lp of [`action lp loop { ${UP} } until n == 5;`, `action lp while n < 5 { ${UP} }`]) {
      const { m } = await load(`package P { part h { ${N} ${lp} action M { ${by} } } }`);
      const r = runActionFlow(m, m.all().find((e) => e.declaredName === 'M')!.id);
      expect([r.valueStore.get('n'), r.complete]).toEqual([5, true]);
      await walked(machine(`entry action { ${by} }`, '', lp), true);
      await walked(machine('entry lp;', '', lp), true);
      await walked(machine('', 'do lp', lp), true);
    }
  });

  it('a named loop that stands alone is run by itself', async () => {
    const { m } = await load(`package P { ${N} action lone loop { ${UP} } until n == 5; }`);
    const t = executeModel(m).traces.find((x) => x.name === 'lone')!;
    expect([t.action!.valueStore.get('n'), t.action!.complete]).toEqual([5, true]);
  });

  it('a named loop that an earlier version stored as a plain action is not run once', async () => {
    const { m } = await load(`package P { action def M { ${N} action a1 loop { ${UP} } until n == 5; } }`);
    m.update(m.all().find((e) => e.declaredName === 'a1')!.id, { eClass: 'ActionUsage' });
    expect(runActionFlow(m, m.all().find((e) => e.declaredName === 'M')!.id).complete).toBe(false);
  });

  it.each([
    ['an until after a for', `action def M { ${N} for i in (1, 2) { ${UP} } until n == 9; }`],
    ['a loop with no body', `action def M { ${N} while n < 5 action b; }`],
    ['a part that loops', `part p loop { ${N} }`],
    ['a loop in place of an entry body', `state def S { ${N} entry; then a; state a { entry action e loop { ${UP} } until n == 5; } }`],
  ])('%s is an error', async (_name, body) => {
    expect((await load(`package P { ${body} }`)).errors).not.toEqual([]);
  });
});

describe('a returned usage of any kind is one element (BNF ReturnParameterMember)', () => {
  it.each([
    ['return attribute r : ScalarValues::Real = 2.0;', 'AttributeUsage', 'r'],
    ['return part p { attribute w; }', 'PartUsage', 'p'],
    ['return ref part p [2];', 'PartUsage', 'p'],
    ['return attribute;', 'AttributeUsage', undefined],
    ['return r = 2.0;', 'ReferenceUsage', 'r'],
  ])('%s', async (body, eClass, name) => {
    const text = `package P { calc def C { ${body} } }`;
    await kept(text, body);
    const { m } = await load(text);
    const own = m.children(m.all().find((e) => e.declaredName === 'C')!.id);
    expect(own.map((e) => [e.eClass, e.declaredName, e.attrs.featureRole])).toEqual([[eClass, name, 'return']]);
  });
});
