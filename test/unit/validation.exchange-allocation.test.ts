/**
 * Exchange allocation across layers (Arcadia, Voirin 2018: §19.10–19.11,
 * §20.4, §21.9; SysML v2 §7.15 sets no consistency rule on an allocation).
 * Before this rule every fault below passed `check` with no finding.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { parseModel, resolveConnectorFeatureChains } from '@text/index';
import { preloadFullLibrary, loadFullStandardLibrary } from '../../src/library/full-library';
import { resolveTypeReferences } from '../../src/library/resolve';
import { exchangeAllocation, exchangeUnallocated, functionPortAllocation } from '../../src/validation/rules-allocation';
import { RULES_BY_ID } from '@validation/index';
import type { Model } from '@core/index';

async function bound(src: string): Promise<Model> {
  const { model } = parseModel(src);
  await preloadFullLibrary();
  loadFullStandardLibrary(model);
  resolveTypeReferences(model);
  resolveConnectorFeatureChains(model);
  return model;
}

const DEFS = `
    item def Cmd; item def Report;
    port def CmdPort { out item cmd : Cmd; }
    port def ReportPort { out item report : Report; }
    port def RfPort;
    action def Command { out cmd : Cmd; }
    action def Execute { in cmd : Cmd; out report : Report; }
    action def Show { in report : Report; }
    part def Ground { out port cmdOut : CmdPort; in port reportIn : ~ReportPort; }
    part def Drone { in port cmdIn : ~CmdPort; out port reportOut : ReportPort; }
    part def Node { inout port rf : RfPort; }`;

const SYS = `
        action command : Command; action execute : Execute; action show : Show;
        flow cmdFlow of Cmd from command.cmd to execute.cmd;
        flow reportFlow of Report from execute.report to show.report;
        part ground : Ground; part drone : Drone; part other : Ground;
        allocate command to ground; allocate show to ground; allocate execute to drone;
        connection cmdLink connect ground.cmdOut to drone.cmdIn;
        connection reportLink connect drone.reportOut to ground.reportIn;
        connection otherLink connect other.cmdOut to drone.cmdIn;
        part gNode : Node; part dNode : Node; part xNode : Node;
        allocate ground to gNode; allocate drone to dNode; allocate other to xNode;
        connection rfLink connect gNode.rf to dNode.rf;`;

const run = async (body: string, defs = DEFS) =>
  exchangeAllocation.run(await bound(`package P { ${defs} part sys { ${SYS} ${body} } }`)).map((d) => d.message);

describe('exchange-allocation', () => {
  beforeAll(async () => {
    await preloadFullLibrary();
  });

  it('is registered as a warning', () => {
    expect(RULES_BY_ID.get('exchange-allocation')?.severity).toBe('warning');
  });

  it('accepts flows on the links between their functions\' components, and links on the link between their nodes', async () => {
    expect(await run('allocate cmdFlow to cmdLink; allocate reportFlow to reportLink; allocate cmdLink to rfLink; allocate reportLink to rfLink;')).toEqual([]);
  });

  it('flags a flow put on a link between other components (§20.4)', async () => {
    const m = await run('flow cmdFlow2 of Cmd from command.cmd to execute.cmd; allocate cmdFlow2 to otherLink;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/runs from a function on .*ground to one on .*drone, but the link joins .*other and .*drone.*§20\.4/);
  });

  it('flags a flow whose item the link\'s ports do not carry (§21.9), once', async () => {
    const m = await run('allocate reportFlow to cmdLink;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/carries Report, but port .* has no feature of that kind.*§21\.9/);
  });

  it('flags a flow that runs against the direction of the item on the link (§7.12.1)', async () => {
    const m = await run('action echo : Command; allocate echo to drone; action take : Execute; allocate take to ground; flow back of Cmd from echo.cmd to take.cmd; allocate back to cmdLink;');
    expect(m.length).toBeGreaterThan(0);
    expect(m[0]).toMatch(/leaves through port .*cmdIn, where cmd is `in`; it must be `out`/);
  });

  it('flags a link put on a physical link between nodes its components are not deployed on (§19.10–19.11)', async () => {
    const m = await run('allocate otherLink to rfLink;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/joins .*other and .*drone, but the link joins .*gNode and .*dNode.*§19\.10/);
  });

  it('accepts a physical link in either order (a physical port is not oriented)', async () => {
    expect(await run('connection rfBack connect dNode.rf to gNode.rf; allocate cmdLink to rfBack;')).toEqual([]);
  });

  it('flags a flow allocated to two exchanges (one and only one, §20.4)', async () => {
    const m = await run('allocate cmdFlow to cmdLink; flow dup of Cmd from command.cmd to execute.cmd; allocate cmdFlow to otherLink;');
    expect(m.some((x) => /allocated to 2 exchanges .*one and only one/.test(x))).toBe(true);
  });

  it('reads `perform` as hosting, and a member that subsets its fleet as that fleet', async () => {
    const defs = `${DEFS}
    part def Swarm { part fleet : Drone [4]; part a :> fleet; part b :> fleet; }`;
    const body = `part ops : Ground { perform command; }
        part swarm : Swarm;
        allocate execute to swarm.fleet;
        connection opsLink connect ops.cmdOut to swarm.a.cmdIn;
        flow f2 of Cmd from command.cmd to execute.cmd;
        allocate f2 to opsLink;`;
    // command is allocated to ground AND performed by ops: either host matches.
    expect(await run(body, defs)).toEqual([]);
  });

  it('does not judge a flow whose functions are allocated nowhere', async () => {
    expect(await run('action loose : Command; action loose2 : Execute; flow f3 of Cmd from loose.cmd to loose2.cmd; allocate f3 to otherLink;')).toEqual([]);
  });
});

describe('exchange-unallocated and function-port-allocation', () => {
  const runR = async (rule: typeof exchangeUnallocated, body: string) =>
    rule.run(await bound(`package P { ${DEFS} part sys { ${SYS} ${body} } }`)).map((d) => d.message);

  it('are registered as warnings', () => {
    expect(RULES_BY_ID.get('exchange-unallocated')?.severity).toBe('warning');
    expect(RULES_BY_ID.get('function-port-allocation')?.severity).toBe('warning');
  });

  it('I1: silent when no flow is allocated anywhere (opt-in)', async () => {
    expect(await runR(exchangeUnallocated, '')).toEqual([]);
  });

  it('I1: one allocated and one not gives exactly one finding', async () => {
    const m = await runR(exchangeUnallocated, 'allocate cmdFlow to cmdLink;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/reportFlow.*crosses from .*drone to .*ground and no connection carries it.*§20\.4/);
  });

  it('I1: all allocated is silent; a same-host flow is silent', async () => {
    expect(await runR(exchangeUnallocated, 'allocate cmdFlow to cmdLink; allocate reportFlow to reportLink;')).toEqual([]);
    expect(await runR(exchangeUnallocated, 'allocate cmdFlow to cmdLink; allocate reportFlow to reportLink; action echo : Show; allocate echo to ground; flow local of Report from show.report to echo.report;')).toEqual([]);
  });

  it('I1: a host through perform counts', async () => {
    const m = await runR(exchangeUnallocated, 'part ops : Drone { perform execute; } allocate cmdFlow to cmdLink; action act2 : Show; part g2 : Ground { perform act2; } flow viaPerform of Report from execute.report to act2.report;');
    expect(m.some((x) => /viaPerform/.test(x))).toBe(true);
  });

  it('I1: a function on a sub-component of the other host is not a crossing (delegation, not an exchange)', async () => {
    // `ctl.sub` resolves to `Ctl::sub`, owned by the definition typing `ctl`: inside it, read through typing.
    const inside = `package P {
  item def Cmd; item def Rep;
  port def CmdPort { out item c : Cmd; }
  part def Ctl { out port o : CmdPort; part sub : Sub; }
  part def Sub;
  part def Act { in port i : ~CmdPort; }
  action def Send { out c : Cmd; }
  action def Recv { in c : Cmd; }
  part sys {
    part ctl : Ctl; part act : Act; part act2 : Act;
    connection link connect ctl.o to act.i;
    action send : Send; action recv : Recv; action recv2 : Recv; action other : Recv;
    flow f1 of Cmd from send.c to recv.c;
    flow f3 of Cmd from send.c to other.c; allocate f1 to link;
    allocate send to ctl; allocate recv to act; allocate recv2 to act2; allocate other to ctl.sub;
  }
}`;
    expect(exchangeUnallocated.run(await bound(inside)).map((x) => x.message)).toEqual([]);
    const across = `package P {
  item def Cmd; item def Rep;
  port def CmdPort { out item c : Cmd; }
  part def Ctl { out port o : CmdPort; part sub : Sub; }
  part def Sub;
  part def Act { in port i : ~CmdPort; }
  action def Send { out c : Cmd; }
  action def Recv { in c : Cmd; }
  part sys {
    part ctl : Ctl; part act : Act; part act2 : Act;
    connection link connect ctl.o to act.i;
    action send : Send; action recv : Recv; action recv2 : Recv; action other : Recv;
    flow f1 of Cmd from send.c to recv.c;
    allocate f1 to link; flow f2 of Cmd from send.c to recv2.c;
    allocate send to ctl; allocate recv to act; allocate recv2 to act2; allocate other to ctl;
  }
}`;
    expect(exchangeUnallocated.run(await bound(across)).map((x) => x.message)).toHaveLength(1);
  });

  it('I1: a flow with an unhosted end is silent', async () => {
    expect(await runR(exchangeUnallocated, 'allocate cmdFlow to cmdLink; allocate reportFlow to reportLink; action loose : Show; flow lf of Report from execute.report to loose.report;')).toEqual([]);
  });

  it('I2: a parameter allocated to the right port is silent', async () => {
    expect(await runR(functionPortAllocation, 'allocate command.cmd to ground.cmdOut; allocate execute.cmd to drone.cmdIn; allocate execute.report to drone.reportOut;')).toEqual([]);
  });

  it('I2: a port on another component is flagged', async () => {
    const m = await runR(functionPortAllocation, 'allocate execute.cmd to ground.cmdOut;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/port is on .*ground, but the function runs on .*drone.*§20\.3/);
  });

  it('I2: wrong direction and wrong item are flagged', async () => {
    const d = await runR(functionPortAllocation, 'allocate execute.cmd to drone.reportOut;');
    expect(d).toHaveLength(1);
    expect(d[0]).toMatch(/has no feature of that kind/);
    const dir = await runR(functionPortAllocation, 'allocate execute.report to drone.reportOut; allocate command.cmd to ground.cmdOut; action sink : Show; allocate sink to ground; allocate sink.report to ground.cmdOut;');
    expect(dir.length).toBeGreaterThan(0);
    const o = await runR(functionPortAllocation, 'allocate execute.cmd to drone.cmdIn;');
    expect(o).toEqual([]);
  });

  it('I2: an out parameter on an in port is flagged', async () => {
    const m = await runR(functionPortAllocation, 'action cmdIn2 : Command; allocate cmdIn2 to drone; allocate cmdIn2.cmd to drone.cmdIn;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/parameter is `out` but cmd is `in`/);
  });
});

describe('exchange-allocation: a flow carried by a path of connections (Arcadia §20.5, §19.12)', () => {
  const PDEFS = `item def M; port def PP { inout item m : M; } port def Pin { in item m : M; } port def Pout { out item m : M; }
    action def Fa { out m : M; } action def Fc { in m : M; }
    part def N { port p1 : PP; port p2 : PP; port p3 : PP; }
    part def S { out port o : Pout; port q : PP; } part def T { in port i : Pin; port q : PP; }`;
  const base = `action fa : Fa; action fc : Fc; flow f of M from fa.m to fc.m;
    part a : N; part b : N; part c : N; part d : N;
    allocate fa to a; allocate fc to c;
    connection ab connect a.p1 to b.p1; connection bc connect b.p2 to c.p1;
    connection cd connect c.p2 to d.p1; connection bd connect b.p3 to d.p2; connection ac connect a.p2 to c.p3;
    connection ac2 connect a.p3 to c.p3; connection da connect d.p3 to a.p3;`;
  const go = async (body: string) =>
    (exchangeAllocation.run(await bound(`package P { ${PDEFS} part sys { ${base} ${body} } }`))).map((d) => d.message);
  const un = async (body: string) =>
    exchangeUnallocated.run(await bound(`package P { ${PDEFS} part sys { ${base} ${body} } }`)).map((d) => d.message);

  it('accepts a simple path A-B-C (no finding, not unallocated)', async () => {
    expect(await go('allocate f to ab; allocate f to bc;')).toEqual([]);
    expect(await go('allocate f to bc; allocate f to ab;')).toEqual([]);
    expect(await un('allocate f to ab; allocate f to bc;')).toEqual([]);
  });
  it('flags a gap', async () => {
    const m = await go('allocate f to ab; allocate f to cd;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/leave a gap.*§20\.5/);
  });
  it('flags a branch', async () => {
    const m = await go('allocate f to ab; allocate f to bc; allocate f to bd;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/a branch/);
  });
  it('flags a cycle', async () => {
    const m = await go('allocate f to ab; allocate f to bc; allocate f to cd; allocate f to da;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/close a cycle/);
  });
  it('flags a path whose ends are not the functions\' components', async () => {
    const m = await go('allocate f to bc; allocate f to cd;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/ends of the path must be the components its functions are allocated to/);
  });
  it('keeps two direct A-C connections as "more than one", and one direct connection silent', async () => {
    const m = await go('allocate f to ac; allocate f to ac2;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/one and only one exchange/);
    expect(await go('allocate f to ac;')).toEqual([]);
  });
  it('checks the item direction hop by hop (a flow against the item direction is a finding)', async () => {
    const src = (fa: string, fc: string) => `package P { ${PDEFS} part sys { action fa : Fa; action fc : Fc; flow f of M from fa.m to fc.m;
      part s : S; part b : N; part t : T; allocate fa to ${fa}; allocate fc to ${fc};
      connection h1 connect s.o to b.p1; connection h2 connect b.p2 to t.i; allocate f to h1; allocate f to h2; } }`;
    expect(exchangeAllocation.run(await bound(src('s', 't'))).map((d) => d.message)).toEqual([]);
    const bad = exchangeAllocation.run(await bound(src('t', 's'))).map((d) => d.message);
    expect(bad.length).toBeGreaterThan(0);
    expect(bad[0]).toMatch(/hop \d of 2/);
  });
});

describe('exchange-allocation: an end on an enclosing component that delegates to an inner one (Arcadia §20.5; SysML v2 §7.12.2)', () => {
  const D = `item def M; port def PP { inout item m : M; }
    action def Fa { out m : M; } action def Fc { in m : M; }
    part def N { port p1 : PP; port p2 : PP; }`;
  const src = (body: string) => `package P { ${D} part sys { action fa : Fa; action fc : Fc; flow f of M from fa.m to fc.m;
    part a : N; part b : N;
    part big { port q : PP; part inner : N; connect q to inner.p1; part other : N; }
    allocate fa to a; ${body} } }`;
  const go = async (body: string) => exchangeAllocation.run(await bound(src(body))).map((d) => d.message);

  it('a path ending on the delegating port of the enclosing component reaches the inner component (silent)', async () => {
    expect(await go('allocate fc to big::inner; connection ab connect a.p1 to b.p1; connection bq connect b.p2 to big.q; allocate f to ab; allocate f to bq;')).toEqual([]);
  });
  it('a single exchange to the delegating port is silent too', async () => {
    expect(await go('allocate fc to big::inner; connection aq connect a.p1 to big.q; allocate f to aq;')).toEqual([]);
  });
  it('a wrong far component is still found', async () => {
    // fc on a sibling inside `big` that q does not delegate to: the path reaches `inner`, not `other`
    const m = await go('allocate fc to big::other; connection aq connect a.p1 to big.q; allocate f to aq;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/the link joins .*a and .*inner/);
  });
  it('a single exchange to a component outside is still found', async () => {
    const m = await go('allocate fc to b; connection aq connect a.p1 to big.q; allocate f to aq;');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/implemented by an exchange between the components/);
  });
});
