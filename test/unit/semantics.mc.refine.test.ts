/**
 * Specialisation conformance (audit S5, `./conformance`): `state def X :> Y` preserves the traces of Y — every run of Y
 * over the events Y names is a run X can follow — decided off both exhaustive walks, never claiming refinement.
 */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '@text/load';
import { runStateMachine } from '@semantics/index';
import { behaviourReport, SPECIALISATION_CODE } from '../../src/semantics/mc/patterns';
import { propertyVerdictLines, textOf } from '../../src/semantics/mc/report-lines';
import { checkConformance } from '../../src/semantics/mc/conformance';
import { checkInterfacePair, interfacesLines, interfacesReport } from '../../src/semantics/mc/interfaces';
import { isKnownCode } from '@text/langium/diagnostic-codes';


const BASE = `
  state def Base {
    entry; then a;
    state a; state b;
    transition t1 first a accept go then b;
  }`;

async function load(body: string) {
  const r = await loadModelText(`package P {${body}\n}\n`, { fileName: 'c.sysml', library: 'none' });
  expect(r.report.diagnostics).toEqual([]);
  const model = r.model!;
  const id = (qn: string) => model.all().find((e) => model.qualifiedName(e.id) === qn)!.id;
  return { model, id };
}
const row = (model: any, machineId: any, extra: object = {}) =>
  behaviourReport(model, { machineId, conformance: true, ...extra }).properties.find((p) => p.property.pattern === 'conformance');

describe('S5 — a specialisation that only adds states and transitions conforms', () => {
  it('p9: Special adds a state and a transition, Base traces are preserved', async () => {
    const { model, id } = await load(`${BASE}
  state def Special :> Base { state c; transition t2 first b accept go then c; }`);
    const r = row(model, id('P::Special'))!;
    expect(r.claim).toBe('pass');
    expect(r.code).toBeNull();
    expect(r.sentence).toBe('`P::Special` preserves the `P::Base` traces over alphabet {go}');
    expect(r.detail).toContain('nothing here claims the specialising machine refines');
    expect(isKnownCode(SPECIALISATION_CODE)).toBe(true);
  });

  it('a machine that specialises nothing gets no row, and the row is off unless asked', async () => {
    const { model, id } = await load(`${BASE}
  state def Special :> Base { state c; transition t2 first b accept go then c; }`);
    expect(row(model, id('P::Base'))).toBeUndefined();
    const plain = behaviourReport(model, { machineId: id('P::Special') });
    expect(plain.properties.find((p) => p.property.pattern === 'conformance')).toBeUndefined();
  });

  it('an added event the general never names is not offered, and does not break conformance', async () => {
    const { model, id } = await load(`${BASE}
  state def Special :> Base { state c; transition t2 first b accept extra then c; }`);
    expect(row(model, id('P::Special'))!.claim).toBe('pass');
  });
});

describe('S5 — a specialisation that changes a step of the general does not', () => {
  const retargeted = `${BASE}
  state def Special :> Base { state c; transition t1 :>> t1 first a accept go then c; }`;

  it('a re-targeted transition fails with a witness that replays on the general machine', async () => {
    const { model, id } = await load(retargeted);
    const r = row(model, id('P::Special'))!;
    expect(r.claim).toBe('fail');
    expect(r.code).toBe(SPECIALISATION_CODE);
    expect(r.witness.map((w) => w.event)).toEqual(['-', 'go']);
    // The witness is a run of Base: the interpreter takes it there and ends where the witness ends.
    const run = runStateMachine(model, id('P::Base'), r.witness.filter((w) => w.event !== '-' && w.event !== '').map((w) => w.event));
    expect(model.qualifiedName(run.finalState!)).toBe(r.witness[r.witness.length - 1].leaf!.qualifiedName);
    // ... and Special does not end there.
    const sp = runStateMachine(model, id('P::Special'), ['go']);
    expect(model.qualifiedName(sp.finalState!)).not.toBe(r.witness[r.witness.length - 1].leaf!.qualifiedName);
    const rep = behaviourReport(model, { machineId: id('P::Special'), conformance: true });
    expect(rep.exitCode).toBe(1);
    expect(rep.diagnostics.some((d) => d.code === SPECIALISATION_CODE && d.severity === 'error')).toBe(true);
    expect(textOf(propertyVerdictLines(r, false, 0))).toContain('from --conformance');
  });

  it('a completion added after the general’s step moves the run on: not preserved', async () => {
    const { model, id } = await load(`${BASE}
  state def Special :> Base { state c; transition t2 first b then c; }`);
    expect(row(model, id('P::Special'))!.claim).toBe('fail');
  });
});

describe('sm-conf-actions — a specialisation that changes an effect is not preserved', () => {
  const withEffect = async (xEffect: string | null, extra = '') => {
    const { model, id } = await load(`
  state def Y { attribute n : Integer = 0; attribute p : Integer = 1; attribute q : Integer = 2; entry; then a; state a; state b; transition t1 first a accept go then b; }
  state def X :> Y { ${extra} transition t1 :>> t1 first a accept go then b; }`);
    const set = (qn: string, effect: string | null) => {
      const el = model.all().find((e) => e.eClass === 'TransitionUsage' && model.qualifiedName(e.id) === qn)!;
      if (effect !== null) model.setAttrs(el.id, { effect });
    };
    set('P::Y::t1', 'n = 1');
    set('P::X::t1', xEffect);
    return { model, id };
  };

  it('a different effect fails with the action each side performs', async () => {
    const { model, id } = await withEffect('n = 2');
    const r = row(model, id('P::X'))!;
    expect(r.claim).toBe('fail');
    expect(r.detail).toContain('the step under `go` performs `effect n=2` where the general performs `effect n=1`');
  });

  it('the same effect passes', async () => {
    const { model, id } = await withEffect('n = 1');
    expect(row(model, id('P::X'))!.claim).toBe('pass');
  });

  it('the same effect spelled with other spacing passes (canonical text, not a false fail)', async () => {
    const { model, id } = await withEffect('n=1');
    expect(row(model, id('P::X'))!.claim).toBe('pass');
  });

  const setBoth = (model: any, y: string, x: string) => {
    for (const [qn, effect] of [['P::Y::t1', y], ['P::X::t1', x]]) {
      const el = model.all().find((e: any) => e.eClass === 'TransitionUsage' && model.qualifiedName(e.id) === qn)!;
      model.setAttrs(el.id, { effect });
    }
  };
  it('equivalent spellings never fail: 1 + 1 vs 2 and 1.0 vs 1 pass, p + q vs q + p is not decided', async () => {
    for (const [y, x, claim] of [['n = 1 + 1', 'n = 2', 'pass'], ['n = 1.0', 'n = 1', 'pass'], ['n = p + q', 'n = q + p', 'inconclusive'], ['n = p * q', 'n = q * p', 'pass']]) {
      const { model, id } = await withEffect('n = 1');
      setBoth(model, y, x);
      const r = row(model, id('P::X'))!;
      expect(r.claim, `${y} vs ${x}`).toBe(claim);
      if (claim === 'inconclusive') expect(r.detail).toContain('spell differently, and this reading does not decide');
    }
  });

  it('values proved different or other targets still fail', async () => {
    for (const [y, x] of [['n = 1 + 1', 'n = 3'], ['n = 1', 'm = 1']]) {
      const { model, id } = await withEffect('n = 1');
      setBoth(model, y, x);
      expect(row(model, id('P::X'))!.claim, `${y} vs ${x}`).toBe('fail');
    }
  });

  it('an effect dropped is refused by the machine view (not a pass)', async () => {
    const { model, id } = await withEffect(null);
    const r = row(model, id('P::X'))!;
    expect(r.claim).toBe('inconclusive');
    expect(r.detail).toContain('every trigger, guard and effect of the step it replaces');
  });

  it('an action X adds on its own new event is not compared', async () => {
    const { model, id } = await withEffect('n = 1', 'state c; transition t2 first b accept extra then c;');
    const el = model.all().find((e) => e.eClass === 'TransitionUsage' && model.qualifiedName(e.id) === 'P::X::t2')!;
    model.setAttrs(el.id, { effect: 'n = 5' });
    expect(row(model, id('P::X'))!.claim).toBe('pass');
  });

  it('a send in an inherited state action is the same action on both sides: a pass (the walk reads sends in entry actions)', async () => {
    const { model, id } = await load(`
  item def Req; port def PD { out item rq : Req; }
  part def H { port c : PD;
    state def Y { entry; then a; state a { entry action r { send new Req() via c; } } state b; transition t1 first a accept go then b; }
    state def X :> Y { transition t1 :>> t1 first a accept go then b; } }`);
    expect(row(model, id('P::H::X'))!.claim).toBe('pass');
  });

  it('an effect naming an action whose body holds a send is not walked: no verdict, never a pass', async () => {
    const { model, id } = await load(`
  item def Req; port def PD { out item rq : Req; }
  part def H { port c : PD; action ask { send new Req() via c; }
    state def Y { entry; then a; state a; state b; transition t1 first a accept go do ask then b; }
    state def X :> Y { transition t1 :>> t1 first a accept go do ask then b; } }`);
    expect(row(model, id('P::H::X'))!.claim).toBe('inconclusive');
  });

  it('a redefined state of X is refused: an inconclusive row, not silence', async () => {
    const { model, id } = await load(`
  state def Y { attribute n : Integer = 0; entry; then a; state a { entry assign n := 1; } state b; transition t1 first a accept go then b; }
  state def X :> Y { state a :>> a { entry assign n := 2; } }`);
    const r = row(model, id('P::X'))!;
    expect(r.claim).toBe('inconclusive');
  });
});

describe('S5 — what is not claimed', () => {
  it('a cut walk is inconclusive, never a pass', async () => {
    const { model, id } = await load(`${BASE}
  state def Special :> Base { state c; transition t2 first b accept go then c; }`);
    const r = row(model, id('P::Special'), { maxConfigs: 2 })!;
    expect(r.claim).toBe('inconclusive');
    expect(r.detail).toContain('no conformance claimed');
    expect(r.detail).toContain('did not finish');
  });

  it('a general with a dwell is inconclusive: the walk has no clock', async () => {
    const { model, id } = await load(`
  state def B2 { entry; then a; state a; state b; transition t1 first a accept after 5 then b; }
  state def S2 :> B2 { state c; transition t2 first b accept go then c; }`);
    const out = checkConformance(model, id('P::S2'));
    expect(out.kind).toBe('inconclusive');
    expect(row(model, id('P::S2'))!.detail).toContain('dwell');
  });
});

/**
 * Interface protocol compatibility (`--interfaces`, `../../src/semantics/mc/interfaces`): the two connected parts'
 * machines composed on the items their ports carry (de Alfaro & Henzinger 2001).
 */
describe('interface automata — check-behaviour --interfaces', () => {
  const HEAD = `
  item def Req; item def Resp;
  port def ClientP { out item rq : Req; in item rs : Resp; }
  port def ServerP { in item rq : Req; out item rs : Resp; }`;
  const CLIENT = `
  part def Client { port c : ClientP;
    action ask { send new Req() via c; }
    exhibit state m { entry; then idle; state idle; state wait;
      transition t1 first idle accept go do ask then wait;
      transition t2 first wait accept Resp via c then idle; } }`;
  const SYS = `part sys { part cl : Client; part sv : Server; connect cl.c to sv.s; }`;

  async function run(body: string) {
    const r = await loadModelText(`package P {${HEAD}${body}\n}\n`, { fileName: 'i.sysml', library: 'none' });
    expect(r.report.diagnostics).toEqual([]);
    const out = interfacesReport(r.model!);
    expect(out.pairs).toHaveLength(1);
    return { out: out.pairs[0], text: interfacesLines(r.model!, out).join('\n'), model: r.model! };
  }

  it('a compatible request/response pair is compatible, and the flag is off by default', async () => {
    const { out, text } = await run(`${CLIENT}
  part def Server { port s : ServerP;
    action reply { send new Resp() via s; }
    exhibit state m { entry; then idle; state idle; state busy;
      transition t1 first idle accept Req via s then busy;
      transition t2 first busy accept done do reply then idle; } }
  ${SYS}`);
    expect(out.kind).toBe('compatible');
    expect(text).toContain('are compatible over');
    expect(text).toContain('untimed');
  });

  it('an unspecified reception: the server has no transition taking the request, with the product trace', async () => {
    const { out } = await run(`${CLIENT}
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state busy;
      transition t1 first idle accept ping then busy; } }
  ${SYS}`);
    // Not forced: the environment avoids it by withholding \`go\`, so the pair is compatible (de Alfaro-Henzinger) and the
    // reception is reported as a finding a helpful environment reaches.
    expect(out.kind).toBe('compatible');
    if (out.kind !== 'compatible') return;
    const f = out.findings.find((x) => x.kind === 'unspecified-reception')!;
    expect(f.item).toBe('rq');
    expect(f.sender).toBe('A');
    expect(f.forced).toBe(false); // reachable only when the environment offers `go`
    expect(f.witness.map((s) => s.label)).toEqual(['open', 'A: go / send rq via c; B: no transition accepting rq']);
  });

  it('a send nothing triggers is forced: no environment choice avoids the unspecified reception', async () => {
    const { out } = await run(`
  part def Client { port c : ClientP;
    action ask { send new Req() via c; }
    exhibit state m { entry; then idle; state idle; state wait;
      transition t1 first idle do ask then wait; } }
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state busy; transition t1 first idle accept ping then busy; } }
  ${SYS}`);
    expect(out.kind).toBe('incompatible');
    if (out.kind === 'incompatible') expect(out.findings[0]).toMatchObject({ kind: 'unspecified-reception', forced: true });
  });

  it('a deadlock: both machines wait for the other and nothing is enabled', async () => {
    const { out } = await run(`
  part def Client { port c : ClientP;
    exhibit state m { entry; then idle; state idle; state done;
      transition t first idle accept Resp via c then done; } }
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state done;
      transition t first idle accept Req via s then done; } }
  ${SYS}`);
    // A deadlock is reported, never a verdict of incompatibility.
    expect(out.kind).toBe('compatible');
    if (out.kind !== 'compatible') return;
    const d = out.findings.find((x) => x.kind === 'deadlock')!;
    expect(d.forced).toBe(true);
    expect(d.witness.map((s) => s.label)).toEqual(['open']);
  });

  it('discloses a root machine do-send that the protocol walk drops', async () => {
    const r = await loadModelText(`package P {
      ${HEAD}
      part def Client { port c : ClientP;
        exhibit state m { entry; then idle; do action r { send new Req() via c; }
          state idle; state wait; transition t first idle accept go then wait; } }
      part def Server { port s : ServerP;
        exhibit state m { entry; then idle; state idle; state busy;
          transition t first idle accept ping then busy; } }
      ${SYS}
    }`, { fileName: 'root-do.sysml', library: 'none' });
    expect(r.report.diagnostics).toEqual([]);
    const out = interfacesReport(r.model!);
    expect(out.pairs).toHaveLength(1);
    expect(out.pairs[0].kind).toBe('no-verdict');
    if (out.pairs[0].kind === 'no-verdict') expect(out.pairs[0].reason).toContain('root entry/do/exit action');
  });

  it('refuses a shared port whose connections have different owners', async () => {
    const r = await loadModelText(`package P {
      ${HEAD}
      part def Client { port c : ClientP; exhibit state m { entry; then idle; state idle; state done; transition t first idle accept go then done; } }
      part def Server { port s : ServerP; exhibit state m { entry; then idle; state idle; state done; transition t first idle accept ping then done; } }
      part sys { part cl : Client; part peer : Server; connect cl.c to peer.s;
        part nested { part other : Server; connect cl.c to other.s; }
      }
    }`, { fileName: 'cross-owner-shared-port.sysml', library: 'none' });
    expect(r.report.diagnostics).toEqual([]);
    const out = interfacesReport(r.model!);
    expect(out.pairs).toHaveLength(2);
    expect(out.pairs.every((p) => p.kind === 'no-verdict')).toBe(true);
    expect(out.pairs.every((p) => p.kind === 'no-verdict' && p.reason.includes('different levels'))).toBe(true);
  });

  it('refuses composition when a connected machine carries a load-refused step marker', async () => {
    const r = await loadModelText(`package P {
      ${HEAD}
      part def Client { port c : ClientP; exhibit state m { entry; then idle; state idle; state done; transition t first idle accept go then done; } }
      part def Server { port s : ServerP; exhibit state m { entry; then idle; state idle; state done; transition t first idle accept ping then done; } }
      ${SYS}
    }`, { fileName: 'refused-step.sysml', library: 'none' });
    const machine = r.model!.all().find((e) => e.eClass === 'ExhibitStateUsage' && e.declaredName === 'm')!;
    r.model!.setAttrs(machine.id, { stateFormRefused: 'mapper/state-form-unread' });
    const out = interfacesReport(r.model!);
    expect(out.pairs).toHaveLength(1);
    expect(out.pairs[0]!.kind).toBe('no-verdict');
    if (out.pairs[0]!.kind === 'no-verdict') expect(out.pairs[0]!.reason).toContain('load-refused state step');
  });

  it('a send the walk cannot attribute to a port gives no verdict, with the reason', async () => {
    const { out } = await run(`
  part def Client { port c : ClientP;
    action ask { send new Req(); }
    exhibit state m { entry; then idle; state idle; state wait;
      transition t1 first idle accept go do ask then wait; } }
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state busy;
      transition t1 first idle accept Req via s then busy; } }
  ${SYS}`);
    expect(out.kind).toBe('no-verdict');
    if (out.kind === 'no-verdict') expect(out.reason).toContain('without a port');
  });

  it('a guard gives no verdict; a cut walk is undecided, never compatible', async () => {
    const guarded = await run(`
  part def Client { port c : ClientP; attribute n : Integer = 0;
    exhibit state m { entry; then idle; state idle; state wait;
      transition t1 first idle accept go if n > 1 then wait; } }
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state busy; transition t1 first idle accept ping then busy; } }
  ${SYS}`);
    expect(guarded.out.kind).toBe('no-verdict');
    const r = await loadModelText(`package P {${HEAD}${CLIENT}
  part def Server { port s : ServerP;
    action reply { send new Resp() via s; }
    exhibit state m { entry; then idle; state idle; state busy;
      transition t1 first idle accept Req via s then busy;
      transition t2 first busy accept done do reply then idle; } }
  ${SYS}
}`, { fileName: 'i.sysml', library: 'none' });
    const conn = r.model!.all().find((e) => e.eClass === 'ConnectionUsage')!;
    expect(checkInterfacePair(r.model!, conn.id, { maxStates: 1 }).kind).toBe('undecided');
  });

  // if-automata2: composite states flattened to their leaves, and sends in entry/exit actions and several sends in one step.
  const TWO = `
  item def Ack;
  port def CP2 { out item rq : Req; in item rs : Resp; in item ak : Ack; }
  port def SP2 { in item rq : Req; out item rs : Resp; out item ak : Ack; }`;

  it('hierarchy: a transition of a composite state applies in every substate (compatible), and a substate without one is a forced reception', async () => {
    const eager = `
  part def Client { port c : ClientP;
    action ask { send new Req() via c; }
    exhibit state m { entry; then s0; state s0; state s1; state s2;
      transition t1 first s0 do ask then s1; transition t2 first s1 do ask then s2; } }`;
    const ok = await run(`${eager}
  part def Server { port s : ServerP;
    exhibit state m { entry; then up; state up { entry; then a; state a; state b; transition t first a accept ping then b; }
      transition outer first up accept Req via s then up; } }
  ${SYS}`);
    expect(ok.out.kind).toBe('compatible');
    const bad = await run(`${eager}
  part def Server { port s : ServerP;
    exhibit state m { entry; then up; state up { entry; then a; state a; state b;
      transition t first a accept Req via s then b; } } }
  ${SYS}`);
    expect(bad.out.kind).toBe('incompatible');
    if (bad.out.kind !== 'incompatible') return;
    expect(bad.out.findings[0]).toMatchObject({ kind: 'unspecified-reception', sender: 'A', forced: true });
    expect(bad.out.findings[0].witness.at(-1)!.b).toBe('b'); // the leaf the composite's step left the server in
  });

  it('hierarchy: a completion of a composite and clashing priorities stay no-verdict', async () => {
    const server = (body: string) => `
  part def Server { port s : ServerP; exhibit state m { entry; then up; ${body} } }
  ${SYS}`;
    const nested = await run(`${CLIENT} ${server(`state up { entry; then a; state a; state b; transition t first a accept Req via s then b; }
      transition done first up then up;`)}`);
    expect(nested.out.kind).toBe('no-verdict');
    if (nested.out.kind === 'no-verdict') expect(nested.out.reason).toContain('completion transition of a composite');
    const clash = await run(`${CLIENT} ${server(`state up { entry; then a; state a; state b; transition t first a accept Req via s then b; }
      transition o first up accept Req via s then up;`)}`);
    expect(clash.out.kind).toBe('no-verdict');
    if (clash.out.kind === 'no-verdict') expect(clash.out.reason).toContain('priority');
  });

  it('an entry action that sends: the receiver must be ready in the state the sender then is in (compatible / forced reception)', async () => {
    const server = `
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state busy { entry action r { send new Resp() via s; } }
      transition t1 first idle accept Req via s then busy; transition t2 first busy accept done then idle; } }
  ${SYS}`;
    const ok = await run(`${CLIENT} ${server}`);
    expect(ok.out.kind).toBe('compatible');
    const eager = `
  part def Client { port c : ClientP;
    action ask { send new Req() via c; }
    exhibit state m { entry; then idle; state idle; state wait;
      transition t1 first idle do ask then wait; transition t2 first wait accept other then idle; } }`;
    const bad = await run(`${eager} ${server}`);
    expect(bad.out.kind).toBe('incompatible');
    if (bad.out.kind !== 'incompatible') return;
    const f = bad.out.findings.find((x) => x.kind === 'unspecified-reception')!;
    expect(f).toMatchObject({ item: 'rs', sender: 'B', forced: true });
    expect(f.witness.at(-1)!.label).toContain('B: send rs via s; A: no transition accepting rs');
  });

  it('an effect that sends inside an `if` or a loop has no verdict: how often it sends is not said', async () => {
    const server = `
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state busy { entry action r { send new Resp() via s; } }
      transition t1 first idle accept Req via s then busy; } }
  ${SYS}`;
    const client = (ask: string) => `
  part def Client { port c : ClientP; ${ask}
    exhibit state m { entry; then idle; state idle; state wait; state fin;
      transition t1 first idle do ask then wait; transition t2 first wait accept Resp via c then fin; } }`;
    expect((await run(`${client('action ask { send new Req() via c; }')} ${server}`)).out.kind).toBe('compatible');
    for (const ask of ['action ask { if true { send new Req() via c; } }', 'action ask loop { send new Req() via c; } until true;']) {
      const { out } = await run(`${client(ask)} ${server}`);
      expect(out.kind, ask).toBe('no-verdict');
      if (out.kind === 'no-verdict') expect(out.reason, ask).toContain('sends inside an `if` or a loop');
    }
  });

  it('an exit action and an effect that send, in order: the first output meets a receiver that cannot take it', async () => {
    const server = (body: string) => `${TWO}
  part def Server { port s : SP2;
    action reply { send new Ack() via s; send new Resp() via s; }
    exhibit state m { entry; then idle; state idle { exit action bye { send new Ack() via s; } } state busy;
      transition t1 first idle accept Req via s do reply then busy; ${body} } }`;
    const client = (acc: string) => `
  part def Client { port c : CP2;
    action ask { send new Req() via c; }
    exhibit state m { entry; then idle; state idle; state w1; state w2; state w3; state fin;
      transition t1 first idle do ask then w1; ${acc} } }`;
    const sys = `part sys { part cl : Client; part sv : Server; connect cl.c to sv.s; }`;
    // exit Ack, effect Ack, effect Resp: three outputs in order
    const ok = await run(`${client('transition a1 first w1 accept Ack via c then w2; transition a2 first w2 accept Ack via c then w3; transition a3 first w3 accept Resp via c then fin;')}
  ${server('')} ${sys}`);
    expect(ok.out.kind).toBe('compatible');
    const bad = await run(`${client('transition a1 first w1 accept Ack via c then w2; transition a3 first w2 accept Resp via c then fin;')}
  ${server('')} ${sys}`);
    expect(bad.out.kind).toBe('incompatible');
    if (bad.out.kind === 'incompatible') {
      expect(bad.out.findings.some((f) => f.kind === 'unspecified-reception' && f.item === 'ak' && f.sender === 'B' && f.forced === true)).toBe(true);
    }
  });

  it('a send in a do action stays no-verdict', async () => {
    const { out } = await run(`${CLIENT}
  part def Server { port s : ServerP;
    exhibit state m { entry; then idle; state idle; state busy { do action r { send new Resp() via s; } }
      transition t1 first idle accept Req via s then busy; } }
  ${SYS}`);
    expect(out.kind).toBe('no-verdict');
    if (out.kind === 'no-verdict') expect(out.reason).toContain('do action');
  });

  // if-multi: several connected parts as one system (P1), and asynchronous bounded queues (P2).
  const MSG = `
  item def Msg;
  port def OutP { out item m : Msg; }
  port def InP { in item m : Msg; }`;
  const partA = (trig: string) => `
  part def A { port o : OutP; action snd { send new Msg() via o; }
    exhibit state m { entry; then s0; state s0; state s1; transition t first s0 ${trig} do snd then s1; } }`;
  const partB = `
  part def B { port i : InP; port o : OutP; action fwd { send new Msg() via o; }
    exhibit state m { entry; then s0; state s0; state s1; transition t first s0 accept Msg via i do fwd then s1; } }`;
  const partC = (acc: string) => `
  part def C { port i : InP; exhibit state m { entry; then s0; state s0; state s1; transition t first s0 ${acc} then s1; } }`;

  async function runSys(body: string, opts: { queue?: number; warn?: boolean } = {}) {
    const r = await loadModelText(`package P {${MSG}${body}\n}\n`, { fileName: 'i.sysml', library: 'none' });
    // a relay hop's own port conformance is connection-compatibility's warning, not this reading's
    if (opts.warn !== true) expect(r.report.diagnostics).toEqual([]);
    const rep = interfacesReport(r.model!, opts);
    return { rep, text: interfacesLines(r.model!, rep).join('\n'), model: r.model! };
  }
  const chain = `part sys { part a : A; part b : B; part c : C; connect a.o to b.i; connect b.o to c.i; }`;

  it('a three-part chain is composed as one system, compatible when each link is ready', async () => {
    const { rep, text } = await runSys(`${partA('accept go')} ${partB} ${partC('accept Msg via i')} ${chain}`);
    expect(rep.pairs).toHaveLength(0);
    expect(rep.systems).toHaveLength(1);
    const o = rep.systems[0];
    expect(o.kind).toBe('compatible');
    expect(text).toContain('system `P::sys`');
    expect(text).toContain('are compatible');
  });

  it('a forced reception on the second link is named with its connection and the product witness', async () => {
    const { rep, model } = await runSys(`${partA('')} ${partB} ${partC('accept ping')} ${chain}`);
    const o = rep.systems[0];
    expect(o.kind).toBe('incompatible');
    if (o.kind !== 'incompatible') return;
    const f = o.findings.find((x) => x.kind === 'unspecified-reception')!;
    expect(f).toMatchObject({ item: 'm', sender: 'P::sys::b', receiver: 'P::sys::c', forced: true });
    expect(model.qualifiedName(f.connection!)).toContain('sys');
    expect(f.witness.at(-1)!.label).toContain('no transition accepting m');
  });

  it('the same chain stays compatible when the first send waits on an environment event (not forced), listing the finding', async () => {
    const { rep } = await runSys(`${partA('accept go')} ${partB} ${partC('accept ping')} ${chain}`);
    const o = rep.systems[0];
    expect(o.kind).toBe('compatible');
    if (o.kind === 'compatible') expect(o.findings.some((x) => x.kind === 'unspecified-reception' && x.forced === false)).toBe(true);
  });

  it('a port that ends two connections is ambiguous routing: no verdict', async () => {
    const { rep, text } = await runSys(`${partA('accept go')} ${partB} ${partC('accept Msg via i')}
  part sys { part a : A; part b : B; part c : C; connect a.o to b.i; connect a.o to c.i; }`);
    expect(rep.systems[0].kind).toBe('no-verdict');
    expect(text).toContain('ambiguous');
  });

  it('two independent connections of one part stay separate pairs, as without the system reading', async () => {
    const { rep } = await runSys(`${partA('accept go')} ${partB}
  part def B2 { port i : InP; exhibit state m { entry; then s0; state s0; } }
  part sys { part a : A; part b : B2; connect a.o to b.i; }`);
    expect(rep.pairs).toHaveLength(1);
    expect(rep.systems).toHaveLength(0);
  });

  // Sender emits two items in a row; the receiver needs an environment event between them.
  const PAIR2 = `
  part def Snd { port o : OutP; action snd { send new Msg() via o; }
    exhibit state m { entry; then s0; state s0; state s1; state s2; transition t1 first s0 do snd then s1; transition t2 first s1 do snd then s2; } }
  part def Rcv { port i : InP;
    exhibit state m { entry; then s0; state s0; state s1; state s2; state s3;
      transition t1 first s0 accept Msg via i then s1; transition t2 first s1 accept tick then s2; transition t3 first s2 accept Msg via i then s3; } }
  part sys { part x : Snd; part y : Rcv; connect x.o to y.i; }`;

  // if-relay: delegation through an enclosing part's port.
  const relaySys = (accept: string, extra = '') => `${partA('accept go')} ${partC(accept)}
  part sys { port p : OutP; part a : A; part b : C; ${extra} connect a.o to sys.p; connect sys.p to b.i; }`;

  it('relay mismatch: a through sys.p to b is composed as a direct connection, finding names both parts and the relay', async () => {
    const { rep, text } = await runSys(relaySys('accept ping'), { warn: true });
    expect(rep.pairs).toHaveLength(1);
    const o = rep.pairs[0];
    expect(o.kind).toBe('compatible');
    expect(text).toContain('relay through `P::sys::p`');
    expect(text).toContain('P::sys::a and P::sys::b');
    expect(text).toContain('unspecified reception');
  });

  it('relay compatible: nothing to report', async () => {
    const { rep, text } = await runSys(relaySys('accept Msg via i'), { warn: true });
    expect(rep.pairs[0].kind).toBe('compatible');
    expect(text).not.toContain('unspecified reception:');
  });

  it('relay with a forced mismatch is incompatible, as the direct connection is', async () => {
    const forced = await runSys(`${partA('')} ${partC('accept ping')}
  part sys { port p : OutP; part a : A; part b : C; connect a.o to sys.p; connect sys.p to b.i; }`, { warn: true });
    expect(forced.rep.pairs[0].kind).toBe('incompatible');
    const direct = await runSys(`${partA('')} ${partC('accept ping')}
  part sys { part a : A; part b : C; connect a.o to b.i; }`, { warn: true });
    expect(direct.rep.pairs[0].kind).toBe('incompatible');
    expect(direct.text).not.toContain('relay');
  });

  it('a fan-out relay port is no verdict with its reason, never silence', async () => {
    const { rep, text } = await runSys(`${partA('accept go')} ${partC('accept Msg via i')}
  part sys { port p : OutP; part a : A; part b : C; part c : C; connect a.o to sys.p; connect sys.p to b.i; connect sys.p to c.i; }`, { warn: true });
    expect(rep.pairs).toHaveLength(0);
    expect(rep.relays[0].reason).toMatch(/3 connections/);
    expect(text).toContain('no verdict, 3 connections on the delegating port');
  });

  // if-relay2: a chain of delegating ports (a.o -> sub.p -> sys.q -> b.i).
  const chainSys = (accept: string, mid = '', trig = 'accept go') => `${partA(trig)} ${partC(accept)}
  part sys { port q : OutP; part sub { port p : OutP; part a : A; connect a.o to p; } part b : C; ${mid}
    connect sub.p to q; connect q to b.i; }`;

  it('a chain of two delegating ports: a forced mismatch is found at the two far ends', async () => {
    const { rep, text } = await runSys(chainSys('accept ping', '', ''), { warn: true });
    expect(rep.pairs).toHaveLength(1);
    expect(rep.pairs[0].kind).toBe('incompatible');
    expect(text).toContain('P::sys::sub::a and P::sys::b');
    expect(rep.relays.every((r) => r.reason === undefined)).toBe(true);
  });

  it('a chain of two delegating ports: compatible ends pass, with no unspecified reception', async () => {
    const { rep, text } = await runSys(chainSys('accept Msg via i', '', ''), { warn: true });
    expect(rep.pairs[0].kind).toBe('compatible');
    expect(text).not.toContain('unspecified reception:');
  });

  it('a chain with a fan-out in the middle stays no verdict, with the reason', async () => {
    const { rep } = await runSys(chainSys('accept ping', 'part c : C; connect q to c.i;', ''), { warn: true });
    expect(rep.pairs).toHaveLength(0);
    expect(rep.relays.length).toBeGreaterThan(0);
    expect(rep.relays.every((r) => r.reason !== undefined)).toBe(true);
    expect(rep.relays.some((r) => /3 connections/.test(r.reason!))).toBe(true);
  });

  it('a relay whose far end is a part inside a nested part is followed; a longer path is followed too', async () => {
    const nested = await runSys(`${partA('')} ${partC('accept ping')}
  part sys { part sub { port q : OutP; part a : A; connect a.o to q; } part b : C; connect sub.q to b.i; }`, { warn: true });
    expect(nested.rep.pairs[0].kind).toBe('incompatible');
    const path = await runSys(`${partA('')} ${partC('accept ping')}
  part sys { part sub { part a : A; } part b : C; connect sub.a.o to b.i; }`, { warn: true });
    expect(path.rep.pairs[0].kind).toBe('incompatible');
  });

  it('queue bound 1 and 2 differ: n=1 overflows on the second send, n=2 does not; synchronous is a forced reception', async () => {
    const sync = await runSys(PAIR2);
    expect(sync.rep.pairs[0].kind).toBe('incompatible');
    const q1 = await runSys(PAIR2, { queue: 1 });
    const o1 = q1.rep.systems[0];
    expect(o1.kind).toBe('compatible');
    if (o1.kind !== 'compatible') return;
    const ov = o1.findings.find((x) => x.kind === 'queue-overflow')!;
    expect(ov).toMatchObject({ item: 'm', sender: 'P::sys::x', receiver: 'P::sys::y' });
    expect(ov.witness.length).toBeGreaterThan(1);
    expect(q1.text).toContain('queue overflow at bound 1');
    expect(q1.text).toContain('holds at bound 1 only and a larger bound may differ');
    const q2 = await runSys(PAIR2, { queue: 2 });
    const o2 = q2.rep.systems[0];
    expect(o2.kind).toBe('compatible');
    if (o2.kind === 'compatible') expect(o2.findings.some((x) => x.kind === 'queue-overflow')).toBe(false);
  });

  it('a queued head the receiver can never accept is an unspecified reception (forced), whatever the bound', async () => {
    const { rep } = await runSys(`
  part def Snd { port o : OutP; action snd { send new Msg() via o; }
    exhibit state m { entry; then s0; state s0; state s1; transition t1 first s0 do snd then s1; } }
  part def Rcv { port i : InP; exhibit state m { entry; then s0; state s0; state s1; transition t1 first s0 accept ping then s1; } }
  part sys { part x : Snd; part y : Rcv; connect x.o to y.i; }`, { queue: 2 });
    const o = rep.systems[0];
    expect(o.kind).toBe('incompatible');
    if (o.kind === 'incompatible') expect(o.findings.find((x) => x.kind === 'unspecified-reception')).toMatchObject({ forced: true, receiver: 'P::sys::y' });
  });

  it('a head the receiver reaches an accepting state for on its own steps is not an unspecified reception', async () => {
    const { rep } = await runSys(`
  part def Snd { port o : OutP; action snd { send new Msg() via o; }
    exhibit state m { entry; then s0; state s0; state s1; transition t1 first s0 do snd then s1; } }
  part def Rcv { port i : InP; exhibit state m { entry; then s0; state s0; state s1; state s2;
    transition t0 first s0 accept wake then s1; transition t1 first s1 accept Msg via i then s2; } }
  part sys { part x : Snd; part y : Rcv; connect x.o to y.i; }`, { queue: 1 });
    const o = rep.systems[0];
    expect(o.kind).toBe('compatible');
    if (o.kind === 'compatible') expect(o.findings.some((x) => x.kind === 'unspecified-reception')).toBe(false);
  });
});

describe("the machines' own entry and exit (SysML v2 §7.18.2) are actions the comparison reads", () => {
  const G = (entry: string): string => `state def G { attribute n : Integer := 0; ${entry} then a; state a; state b; transition t1 first a accept go then b; }`;
  const MORE = 'state c; transition t2 first b accept go then c;';
  const claim = async (body: string): Promise<[string, string]> => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`);
    const r = row(model, model!.all().find((e) => model!.qualifiedName(e.id) === 'P::S')!.id)!;
    return [r.claim, r.detail];
  };

  it('an entry it has from its general is the same entry', async () => {
    expect((await claim(`${G('entry assign n := 1;')} state def S :> G { ${MORE} }`))[0]).toBe('pass');
    expect((await claim(`${G('entry;')} state def S :> G { ${MORE} }`))[0]).toBe('pass');
  });

  it('an entry that acts, added over a general that has none, is an action the general does not perform', async () => {
    const [c, detail] = await claim(`state def G { attribute n : Integer := 0; state a; state b; transition t1 first a accept go then b; } state def S :> G { entry action { assign n := 1; } ${MORE} }`);
    expect([c, detail]).toEqual(['fail', expect.stringContaining('entry of the machine')]);
  });

  it('an action with nothing in it is none, in the opening and in a step', async () => {
    const g = 'state def G { attribute n : Integer := 0; entry; then a; state a; state b; transition t1 first a accept go then b; transition t2 first b accept F then done; }';
    for (const more of ['exit action bye;', 'exit action bye; do action watch;', 'exit;']) {
      expect((await claim(`item def F; ${g} state def S :> G { ${more} state c; transition t3 first b accept go then c; }`))[0], more).toBe('pass');
    }
    expect((await claim(`item def F; ${g} state def S :> G { exit assign n := 1; state c; transition t3 first b accept go then c; }`))[0]).toBe('fail');
  });

  it('the same element performed by both is the same, whatever it holds', async () => {
    const g = 'action up { attribute k : Integer := 0; assign k := 1; }';
    expect((await claim(`${g} ${G('entry up;')} state def S :> G { ${MORE} }`))[0]).toBe('pass');
  });

  it('two entries that act are not compared', async () => {
    expect((await claim(`${G('entry assign n := 1;')} state def S :> G { entry assign n := 2; ${MORE} }`))[0]).toBe('inconclusive');
  });

  it('a send in the entry a machine only names, or has from its general, gives its connection no verdict', async () => {
    for (const [machine, beside] of [
      ['action hello { send M via p; } state m { entry hello; then s; state s; state t; transition first s then t; }', ''],
      ['state m : G2 { state u; transition first t then u; }', 'state def G2 { entry action { send M via p; } then s; state s; state t; transition first s then t; }'],
    ]) {
      const { model } = await loadModelText(`package P { item def M; port def PM { out item M : M; } ${beside} part def A { port p : PM; ${machine} } part def B { port q : ~PM; state k { entry; then w; state w; transition first w accept M via q then w; } }
        part sys { part x : A; part y : B; connect x.p to y.q; } }`);
      const out = interfacesReport(model!, { machineId: model!.all().find((e) => e.declaredName === 'm' && e.attrs.isLibrary !== true)!.id });
      expect(out.pairs.map((p) => [p.kind, 'reason' in p ? p.reason : '']), machine).toEqual([['no-verdict', expect.stringContaining('root entry')]]);
    }
  });
});
