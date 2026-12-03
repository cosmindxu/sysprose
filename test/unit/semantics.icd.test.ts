/**
 * The interface control document (src/semantics/icd.ts): one row per
 * connection with its ends, items each way, allocated flows and a status.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { parseModel, resolveConnectorFeatureChains } from '@text/index';
import { preloadFullLibrary, loadFullStandardLibrary } from '../../src/library/full-library';
import { resolveTypeReferences } from '../../src/library/resolve';
import { icdLines, icdReport } from '../../src/semantics/icd';
import {
  LINK_BUDGET_QUALIFIED_CARRIER,
  linkBudgetReport,
  linkBudgetScript,
  validateLinkBudgetOptions,
  LinkBudgetOptionError,
  type LinkBudgetRow,
} from '../../src/semantics/link-budgets';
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
    action def Command { out cmd : Cmd; }
    action def Execute { in cmd : Cmd; out report : Report; }
    action def Show { in report : Report; }
    part def Ground { out port cmdOut : CmdPort; in port reportIn : ~ReportPort; }
    part def Drone { in port cmdIn : ~CmdPort; out port reportOut : ReportPort; }`;

const SYS = `
    action command : Command; action execute : Execute; action show : Show;
    flow cmdFlow of Cmd from command.cmd to execute.cmd;
    flow reportFlow of Report from execute.report to show.report;
    part ground : Ground; part drone : Drone; part other : Ground;
    allocate command to ground; allocate show to ground; allocate execute to drone;
    connection cmdLink connect ground.cmdOut to drone.cmdIn;
    connection reportLink connect drone.reportOut to ground.reportIn;
    connection otherLink connect other.cmdOut to drone.cmdIn;`;

const rep = async (body: string, owner = false) => {
  const m = await bound(`package P { ${DEFS} part sys { ${SYS} ${body} } }`);
  const sys = m.all().find((e) => e.declaredName === 'sys');
  return icdReport(m, owner ? sys!.id : undefined);
};
const status = (r: Awaited<ReturnType<typeof rep>>, name: string) => r.rows.find((x) => x.connection.endsWith(`::${name}`))?.status;

describe('icd', () => {
  beforeAll(async () => {
    await preloadFullLibrary();
  });

  it('reports CONSISTENT, UNCARRIED, UNUSED rows and an unallocated crossing flow', async () => {
    const r = await rep('flow cmdFlow2 of Cmd from command.cmd to execute.cmd; allocate cmdFlow to cmdLink; allocate cmdFlow2 to otherLink;');
    expect(status(r, 'cmdLink')).toBe('CONSISTENT');
    expect(status(r, 'otherLink')).toBe('UNCARRIED');
    expect(status(r, 'reportLink')).toBe('UNUSED');
    expect(r.unallocated.map((u) => u.flow)).toEqual([expect.stringMatching(/reportFlow$/)]);
    expect(r.verdict).toEqual({ uncarried: 1, unallocated: 1, exitCode: 1 });
    const cmd = r.rows.find((x) => x.connection.endsWith('::cmdLink'))!;
    expect(cmd.items).toEqual([{ item: 'cmd', direction: 'A->B' }]);
    expect(cmd.flows[0]).toMatchObject({ item: 'Cmd' });
    expect(cmd.ends[1]).toMatchObject({ portDefinition: 'CmdPort', conjugated: true });
    const rl = r.rows.find((x) => x.connection.endsWith('::reportLink'))!;
    expect(rl.items).toEqual([{ item: 'report', direction: 'A->B' }]);
  });

  it('exits 0 for a model whose every flow is carried by a connection that can carry it', async () => {
    const r = await rep('allocate cmdFlow to cmdLink; allocate reportFlow to reportLink;');
    expect(r.verdict.exitCode).toBe(0);
    expect(status(r, 'otherLink')).toBe('UNUSED');
  });

  it('is silent (UNJUDGED) in a layer that allocates no flows, and a direction-wrong link is UNCARRIED', async () => {
    const quiet = await rep('');
    expect(quiet.rows.every((x) => x.status === 'UNJUDGED')).toBe(true);
    expect(quiet.verdict.exitCode).toBe(0);
    const wrong = await rep('allocate reportFlow to cmdLink; allocate cmdFlow to cmdLink;');
    expect(status(wrong, 'cmdLink')).toBe('UNCARRIED');
  });

  it('scopes to an owner, and exits 2 when there is nothing to read', async () => {
    const r = await rep('allocate cmdFlow to cmdLink;', true);
    expect(r.rows.length).toBe(3);
    const none = icdReport(await bound('package P { part def A; part a : A; }'));
    expect(none.verdict.exitCode).toBe(2);
  });
});

describe('link budgets', () => {
  const BUDGET_PRELUDE = `
    part def A { out port p1; }
    part def B { in port p2; }
    part a : A; part b : B;`;

  async function budget(body: string, noZ3 = true) {
    const prior = process.env.SYSPROSE_NO_Z3;
    if (noZ3) process.env.SYSPROSE_NO_Z3 = '1';
    try {
      return await linkBudgetReport(await bound(`package P { ${BUDGET_PRELUDE} ${body} }`));
    } finally {
      if (prior === undefined) delete process.env.SYSPROSE_NO_Z3;
      else process.env.SYSPROSE_NO_Z3 = prior;
    }
  }

  it('does not sum exchanges that sit in exclusive variants (variant-dependent load is undecided)', async () => {
    const C = LINK_BUDGET_QUALIFIED_CARRIER;
    const r = await budget(
      `part def M;
      variation part mode : M {
        variant part hi : M { flow f1 connect a.p1 to b.p2 { @${C} { attribute demand = 8; } } }
        variant part lo : M { flow f2 connect a.p1 to b.p2 { @${C} { attribute demand = 8; } } }
      }
      connection l connect a.p1 to b.p2 { @${C} { attribute capacity = 10; attribute unit = "kB/s"; } }
      allocate mode::hi::f1 to l;
      allocate mode::lo::f2 to l;`,
      false,
    );
    const row = r.rows.find((x) => /::l$/.test(x.link))!;
    expect(row.verdict).toBe('undecided');
    expect(row.code).toBe('verification/unsupported-construct');
    expect(row.detail).toContain('variant-dependent load');
  });

  describe('variant-dependent load (per configuration)', () => {
    const C = LINK_BUDGET_QUALIFIED_CARRIER;
    const flow = (n: string, d: number) => `flow ${n} connect a.p1 to b.p2 { @${C} { attribute demand = ${d}; } }`;
    const link = (extra = '') => `connection l connect a.p1 to b.p2 { @${C} { attribute capacity = 10; attribute unit = "kB/s"; } ${extra} }`;
    const rowL = (r: Awaited<ReturnType<typeof budget>>) => r.rows.find((x) => /::l$/.test(x.link))!;

    it('proves two exclusive variants of 8 against 10 (each configuration holds 8, never the sum 16)', async () => {
      const r = await budget(
        `part sys { variation part mode { variant part hi { ${flow('f1', 8)} } variant part lo { ${flow('f2', 8)} } } }
        ${link()} allocate sys::mode::hi::f1 to l; allocate sys::mode::lo::f2 to l;`,
        false,
      );
      const row = rowL(r);
      expect(row.verdict).toBe('proved');
      expect(row.configurations).toHaveLength(2);
      expect(row.configurations!.every((c) => c.verdict === 'proved' && c.sum === 8)).toBe(true);
    });

    it('refutes in the configuration selecting the 12', async () => {
      const r = await budget(
        `part sys { variation part mode { variant part hi { ${flow('f1', 12)} } variant part lo { ${flow('f2', 8)} } } }
        ${link()} allocate sys::mode::hi::f1 to l; allocate sys::mode::lo::f2 to l;`,
        false,
      );
      const row = rowL(r);
      expect(row.verdict).toBe('refuted');
      expect(row.detail).toContain('mode = mode::hi');
      expect(row.detail).toContain('12');
    });

    it('adds an unguarded exchange to each configuration: refuted only where 5 + 6 > 10', async () => {
      const r = await budget(
        `part sys { variation part mode { variant part hi { ${flow('f1', 6)} } variant part lo { ${flow('f2', 4)} } } }
        ${flow('g', 5)} ${link()} allocate g to l; allocate sys::mode::hi::f1 to l; allocate sys::mode::lo::f2 to l;`,
        false,
      );
      const row = rowL(r);
      expect(row.verdict).toBe('refuted');
      expect(row.configurations!.map((c) => [c.label.join(','), c.verdict, c.sum])).toEqual(
        expect.arrayContaining([
          ['mode = mode::hi', 'refuted', 11],
          ['mode = mode::lo', 'proved', 9],
        ]),
      );
    });

    it('skips the configurations in which a link inside a variant does not exist', async () => {
      const r = await budget(
        `part sys { variation part mode { variant part hi { ${flow('f1', 8)} connection l connect a.p1 to b.p2 { @${C} { attribute capacity = 10; attribute unit = "kB/s"; } } } variant part lo { } } }
        allocate sys::mode::hi::f1 to sys::mode::hi::l;`,
        false,
      );
      const row = r.rows.find((x) => /::l$/.test(x.link))!;
      expect(row.verdict).toBe('proved');
      expect(row.configurations).toHaveLength(1);
    });

    it('is undecided, never refuted, when the family is not read', async () => {
      const r = await budget(
        `part def M;
        variation part mode : M { variant part hi : M { ${flow('f1', 8)} } variant part lo : M { ${flow('f2', 8)} } }
        ${link()} allocate mode::hi::f1 to l; allocate mode::lo::f2 to l;`,
        false,
      );
      const row = rowL(r);
      expect(row.verdict).toBe('undecided');
      expect(row.detail).toContain('not enumerated');
    });

    describe('values a variant redefines', () => {
      const NET = (bw: string) =>
        `part def Net { attribute bw ${bw}; connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * 1.0; attribute unit = "kB/s"; } } }`;
      const PT = (n: string, x: string, y: string) =>
        `variation part ${n} : Net { variant part fast : Net { attribute :>> bw = ${x}; } variant part slow : Net { attribute :>> bw = ${y}; } }`;
      const netL = (r: Awaited<ReturnType<typeof budget>>) => r.rows.find((x) => /Net::l$/.test(x.link))!;
      const per = (r: LinkBudgetRow) => Object.fromEntries(r.configurations!.map((c) => [c.label.join(', '), c.verdict]));

      it('reads the selected variant\'s capacity: refuted only where the slow variant holds 5 < 8', async () => {
        const row = netL(await budget(`${NET('default 10')} part sys { ${PT('net', '20', '5')} } ${flow('f', 8)} allocate f to Net::l;`));
        expect(row.verdict).toBe('refuted');
        expect(per(row)).toEqual({ 'net = net::fast': 'proved', 'net = net::slow': 'refuted' });
        expect(row.detail).toContain('net::slow');
      });

      it('never reads the declared value when every instance is a redefining variant (a placeholder 1 does not refute)', async () => {
        const row = netL(await budget(`${NET('default 1')} part sys { ${PT('net', '20', '9')} } ${flow('f', 8)} allocate f to Net::l;`));
        expect(row.verdict).toBe('proved');
        expect(row.configurations).toHaveLength(2);
      });

      it('proves an abstract capacity the variants give values to', async () => {
        const row = netL(await budget(`${NET(': Real')} part sys { ${PT('net', '20.0', '9.0')} } ${flow('f', 8)} allocate f to Net::l;`));
        expect(row.verdict).toBe('proved');
      });

      it('still reads the declared value where a plain instance has it', async () => {
        const row = netL(await budget(`${NET('default 10')} part sys { ${PT('net', '20', '30')} part other : Net; } ${flow('f', 12)} allocate f to Net::l;`));
        expect(row.verdict).toBe('refuted');
        expect(row.detail).toContain('as declared');
      });

      it('reads the declared value only in the configurations selecting a variant that does not redefine it', async () => {
        const row = netL(
          await budget(
            `${NET('default 10')} part sys { variation part net : Net { variant part fast : Net { attribute :>> bw = 20; } variant part plain : Net; } } ${flow('f', 12)} allocate f to Net::l;`,
          ),
        );
        expect(per(row)).toEqual({ 'net = net::fast': 'proved', 'net = net::plain': 'refuted' });
      });

      it('reads two points of one definition as two instances', async () => {
        const row = netL(await budget(`${NET('default 10')} part sys { ${PT('net1', '20', '5')} ${PT('net2', '20', '30')} } ${flow('f', 8)} allocate f to Net::l;`));
        expect(row.verdict).toBe('refuted');
        expect(row.configurations!.filter((c) => c.verdict === 'refuted').every((c) => c.label.includes('net1 = net1::slow'))).toBe(true);
      });

      it('reads a link outside the definition through the point (`net.bw`)', async () => {
        const r = await budget(
          `part def Net { attribute bw default 10; }
          part sys { ${PT('net', '20', '5')}
            connection l connect a.p1 to b.p2 { @${C} { attribute capacity = net.bw * 1.0; attribute unit = "kB/s"; } }
            ${flow('f', 8)} allocate f to l; }`,
        );
        expect(per(rowL(r))).toEqual({ 'net = net::fast': 'proved', 'net = net::slow': 'refuted' });
      });

      it('reads a literal named capacity a variant redefines on the link', async () => {
        const row = netL(
          await budget(
            `part def Net { connection l connect a.p1 to b.p2 { attribute cap default 10; @${C} { attribute capacity = cap; attribute unit = "kB/s"; } } }
            part sys { variation part net : Net { variant part fast : Net { connection :>> l { attribute :>> cap = 20; } } variant part slow : Net { connection :>> l { attribute :>> cap = 4; } } } }
            ${flow('f', 8)} allocate f to Net::l;`,
            false,
          ),
        );
        expect(row.verdict).toBe('refuted');
        expect(row.configurations!.map((c) => [c.label.join(','), c.verdict])).toEqual([
          ['net = net::fast', 'proved'],
          ['net = net::slow', 'refuted'],
        ]);
      });

      it('reads a variation attribute as its selected variant', async () => {
        const r = await budget(
          `part sys {
            variation attribute bw : Real { variant attribute hi = 20.0; variant attribute lo = 5.0; }
            connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * 1.0; attribute unit = "kB/s"; } }
            ${flow('f', 8)} allocate f to l; }`,
        );
        expect(per(rowL(r))).toEqual({ 'bw = bw::hi': 'proved', 'bw = bw::lo': 'refuted' });
      });

      it('reads a variant redefining with a default as its value', async () => {
        const row = netL(
          await budget(
            `${NET('default 10')} part sys { variation part net : Net { variant part fast : Net { attribute :>> bw default = 6; } variant part slow : Net { attribute :>> bw = 9; } } } ${flow('f', 8)} allocate f to Net::l;`,
          ),
        );
        expect(per(row)).toEqual({ 'net = net::fast': 'refuted', 'net = net::slow': 'proved' });
      });

      it('gives no verdict where a redefinition contradicts a value bound with `=` (symbolic and literal lanes)', async () => {
        const sym = netL(await budget(`${NET('= 10')} part sys { ${PT('net', '20', '5')} } ${flow('f', 8)} allocate f to Net::l;`));
        expect(sym.verdict).toBe('undecided');
        expect(sym.detail).toContain('contradicts itself');
        const lit = netL(
          await budget(
            `part def Net { connection l connect a.p1 to b.p2 { attribute cap = 10; @${C} { attribute capacity = cap; attribute unit = "kB/s"; } } }
            part sys { variation part net : Net { variant part fast : Net { connection :>> l { attribute :>> cap = 20; } } variant part slow : Net { connection :>> l { attribute :>> cap = 4; } } } }
            ${flow('f', 8)} allocate f to Net::l;`,
            false,
          ),
        );
        expect(lit.verdict).toBe('undecided');
        expect(lit.detail).toContain('contradicts itself');
      });

      it('reads a derived redefinition on the variant\'s own features', async () => {
        const r = await budget(
          `part def Net { attribute base = 10; attribute bw default base; connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * 1.0; attribute unit = "kB/s"; } } }
          part sys { variation part net : Net { variant part fast : Net { attribute :>> bw = base * 2; } variant part slow : Net { attribute :>> bw = base / 2; } } }
          ${flow('f', 8)} allocate f to Net::l;`,
        );
        expect(per(netL(r))).toEqual({ 'net = net::fast': 'proved', 'net = net::slow': 'refuted' });
      });

      it('reads a value derived from one a variant redefines (never the declared base)', async () => {
        const r = await budget(
          `part def Net { attribute base default 10; attribute bw = base; connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * 1.0; attribute unit = "kB/s"; } } }
          part sys { variation part net : Net { variant part fast : Net { attribute :>> base = 20; } variant part slow : Net { attribute :>> base = 5; } } }
          ${flow('f', 8)} allocate f to Net::l;`,
        );
        expect(per(netL(r))).toEqual({ 'net = net::fast': 'proved', 'net = net::slow': 'refuted' });
      });

      it('converts a redefinition stated in another unit (0.02 MB/s is 20 kB/s)', async () => {
        const r = await budget(
          `part def Net { attribute bw default 10 [kB/s]; connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * 1.0; attribute unit = "kB/s"; } } }
          part sys { variation part net : Net { variant part fast : Net { attribute :>> bw = 0.02 [MB/s]; } variant part slow : Net { attribute :>> bw = 5 [kB/s]; } } }
          ${flow('f', 8)} allocate f to Net::l;`,
        );
        expect(per(netL(r))).toEqual({ 'net = net::fast': 'proved', 'net = net::slow': 'refuted' });
      });

      it('reads two variation points of one definition as two instances, whatever each redefines', async () => {
        const r = await budget(
          `part def Net { attribute bw default 10; attribute k default 1; connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * k; attribute unit = "kB/s"; } } }
          part sys { variation part net : Net { variant part fast : Net { attribute :>> bw = 20; } variant part slow : Net { attribute :>> bw = 5; } }
            variation part net2 : Net { variant part x2 : Net { attribute :>> k = 2; } variant part x1 : Net { } } }
          ${flow('f', 8)} allocate f to Net::l;`,
        );
        const row = netL(r);
        expect(row.verdict).toBe('refuted');
        expect(row.configurations!.every((c) => (c.verdict === 'refuted') === c.label.includes('net = net::slow'))).toBe(true);
      });

      it('reads a redefinition outside any variant per instance: a specialised definition, a usage, the plain rest', async () => {
        const N = `part def Net { attribute bw default 10; connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * 1.0; attribute unit = "kB/s"; } } }`;
        const sub = netL(await budget(`${N} part def FastNet :> Net { attribute :>> bw = 20; } part sys { part n : FastNet; } ${flow('f', 12)} allocate f to Net::l;`));
        expect(sub.verdict).toBe('proved');
        expect(sub.configurations).toBeUndefined();
        const use = netL(await budget(`${N} part sys { part n : Net { attribute :>> bw = 20; } } ${flow('f', 12)} allocate f to Net::l;`));
        expect(use.verdict).toBe('proved');
        const rest = netL(await budget(`${N} part sys { part n : Net { attribute :>> bw = 20; } part m : Net; } ${flow('f', 12)} allocate f to Net::l;`));
        expect(rest.verdict).toBe('refuted');
        expect(rest.detail).toContain('as declared');
        const nested = netL(
          await budget(`${N} part def FastNet :> Net { attribute :>> bw default 11; } part sys { part n : FastNet { attribute :>> bw = 30; } part m : FastNet; } ${flow('f', 12)} allocate f to Net::l;`),
        );
        expect(nested.verdict).toBe('refuted');
        expect(nested.detail).toContain('FastNet');
        const nearest = netL(
          await budget(`${N} part def FastNet :> Net { attribute :>> bw default 11; } part sys { part n : FastNet { attribute :>> bw = 30; } } ${flow('f', 12)} allocate f to Net::l;`),
        );
        expect(nearest.verdict).toBe('proved');
      });

      it('reads one link over two variant points together, each through its own path (slow+small 6 < 8, fast+small 21 holds)', async () => {
        for (const defs of ['part def Net { attribute bw default 10; }', 'part def Net { attribute bw default 10; } part def N2 :> Net;']) {
          const t2 = defs.includes('N2') ? 'N2' : 'Net';
          const r = await budget(
            `${defs} part sys {
              variation part net1 : Net { variant part fast : Net { attribute :>> bw = 20; } variant part slow : Net { attribute :>> bw = 5; } }
              variation part net2 : ${t2} { variant part big : ${t2} { attribute :>> bw = 20; } variant part small : ${t2} { attribute :>> bw = 1; } }
              connection l connect a.p1 to b.p2 { @${C} { attribute capacity = net1.bw + net2.bw; attribute unit = "kB/s"; } }
              ${flow('f', 8)} allocate f to l; }`,
          );
          expect(per(rowL(r))).toEqual({
            'net1 = net1::fast, net2 = net2::big': 'proved',
            'net1 = net1::fast, net2 = net2::small': 'proved',
            'net1 = net1::slow, net2 = net2::big': 'proved',
            'net1 = net1::slow, net2 = net2::small': 'refuted',
          });
        }
      });

      it('reads a usage a definition declares in every instance that does not redefine it again', async () => {
        const N = `part def Net { attribute bw default 10; connection l connect a.p1 to b.p2 { @${C} { attribute capacity = bw * 1.0; attribute unit = "kB/s"; } } }`;
        const row = netL(
          await budget(`${N} part def Sys { part n : Net { attribute :>> bw default 5; } } part s1 : Sys; part s2 : Sys { part :>> n { attribute :>> bw = 20; } } ${flow('f', 8)} allocate f to Net::l;`),
        );
        expect(row.verdict).toBe('refuted');
        expect(row.detail).toContain('Sys::n');
      });

      it('reads a link an instance redefines as that instance\'s, in the symbolic and literal lanes alike', async () => {
        for (const cap of ['bw * 1.0', 'bw']) {
          const row = netL(
            await budget(
              `part def Net { connection l connect a.p1 to b.p2 { attribute bw default 10; @${C} { attribute capacity = ${cap}; attribute unit = "kB/s"; } } }
              part sys { part n : Net { connection :>> l { attribute :>> bw = 5; } } } ${flow('f', 8)} allocate f to Net::l;`,
              false,
            ),
          );
          expect(row.verdict).toBe('refuted');
        }
      });

      it('fences a variant redefining a link or exchange it does not inherit (no pass over 10 when a variant writes 4)', async () => {
        for (const body of [
          `connection l connect a.p1 to b.p2 { attribute cap = 10; @${C} { attribute capacity = cap; attribute unit = "kB/s"; } }
           variation part mode { variant part hi { } variant part lo { connection :>> l { attribute :>> cap = 4; } } }
           ${flow('f', 8)} allocate f to l;`,
          `connection l connect a.p1 to b.p2 { @${C} { attribute capacity = 10; attribute unit = "kB/s"; } }
           flow f connect a.p1 to b.p2 { attribute d = 8; @${C} { attribute demand = d; } }
           variation part mode { variant part hi { flow :>> f { attribute :>> d = 12; } } variant part lo { } }
           allocate f to l;`,
        ]) {
          const row = rowL(await budget(`part sys { ${body} }`, false));
          expect(row.verdict).toBe('undecided');
          expect(row.detail).toContain('does not inherit');
        }
      });
    });

    it('leaves a guard-free row without configurations', async () => {
      const r = await budget(`${flow('f', 8)} ${link()} allocate f to l;`, false);
      expect(rowL(r).configurations).toBeUndefined();
    });
  });

  it('reads literal and named quantities through the direct-child rule', async () => {
    const r = await budget(`
      connection l connect a.p1 to b.p2 {
        attribute cap = 100 [kB/s];
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = cap; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        attribute d = 25 [kB/s];
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = d; }
      }
      allocate f to l;`);
    expect(r.rows).toHaveLength(1);
    const row = r.rows[0]!;
    expect(row.link).toMatch(/::l$/);
    expect(row.capacity).toBe(100);
    expect(row.unit).toBe('kB/s');
    expect(row.demands).toEqual([{ exchange: expect.stringMatching(/::f$/), value: 25, unit: 'kB/s' }]);
    expect(row.sum).toBe(25);
    expect(row.code).toBe('verification/tool-absent');
    expect(r.verdict.exitCode).toBe(2);
  });

  it('converts demand units into the link unit and reads only attributed links', async () => {
    const r = await budget(`
      connection plain connect a.p1 to b.p2;
      connection l connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = 100; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = 4 [MB/s]; }
      }
      allocate f to l;`);
    expect(r.rows).toHaveLength(2);
    const row = r.rows.find((x) => x.link.endsWith('::l'))!;
    expect(row.capacity).toBe(100);
    expect(row.demands).toEqual([{ exchange: expect.stringMatching(/::f$/), value: 4000, unit: 'MB/s' }]);
    expect(row.sum).toBe(4000);
    expect(r.rows.find((x) => x.link.endsWith('::plain'))!.verdict).toBe('no-budget');
  });

  it('refuses a bad timeout and writes the exact refutation check', () => {
    expect(() => validateLinkBudgetOptions({ timeoutMs: 0 })).toThrow(LinkBudgetOptionError);
    const script = linkBudgetScript(100, [40, 25]);
    expect(script).toContain('(set-logic QF_LRA)');
    expect(script).toContain('(assert (= cap 100.0))');
    expect(script).toContain('(assert (= dem1 25.0))');
    expect(script).toContain('(assert (> (+ dem0 dem1) cap))');
    expect(script.trimEnd().endsWith('(exit)')).toBe(true);
  });

  it('never turns a missing carrier or an unallocated demand into a pass', async () => {
    const r = await budget(`
      connection plain connect a.p1 to b.p2;
      connection l connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = 100; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2;`);
    const plain = r.rows.find((x) => x.link.endsWith('::plain'))!;
    const attributed = r.rows.find((x) => x.link.endsWith('::l'))!;
    expect(plain.verdict).toBe('no-budget');
    expect(attributed.code).toBe('verification/unsupported-construct');
    expect(attributed.detail).toContain('no-demand: no carried exchange');
    expect(r.verdict.noBudget).toBe(1);
    expect(r.verdict.exitCode).toBe(2);
  });

  it('gives no verdict on a link that carries another link, whose demand is not summed', async () => {
    const r = await budget(`
      connection l connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = 100; attribute unit = "kB/s"; }
      }
      connection logical connect a.p1 to b.p2;
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = 25 [kB/s]; }
      }
      allocate f to l;
      allocate logical to l;`, false);
    const row = r.rows.find((x) => x.link.endsWith('::l'))!;
    expect(row.verdict).toBe('undecided');
    expect(row.code).toBe('verification/unsupported-construct');
    expect(row.detail).toContain('carries the link');
  });

  it('refuses a missing unit, a dimension clash and a name that is not literal', async () => {
    const missing = await budget(`
      connection l connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = 100; }
      }
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = 40; }
      }
      allocate f to l;`);
    expect(missing.rows[0]!.detail).toContain('capacity has no carrier unit');
    expect(missing.verdict.exitCode).toBe(2);

    const clash = await budget(`
      connection l connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = 100; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = 40; attribute unit = "K"; }
      }
      allocate f to l;`);
    expect(clash.rows[0]!.detail).toContain('incompatible dimensions');
    expect(clash.verdict.exitCode).toBe(2);

    const named = await budget(`
      connection l connect a.p1 to b.p2 {
        attribute cap = "not-a-number";
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = cap; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = 40; }
      }
      allocate f to l;`);
    expect(named.rows[0]!.detail).toContain('cap: feature cap is not a literal number');
    expect(named.verdict.exitCode).toBe(2);
  });

  it('judges a symbolic capacity expression over a literal demand', async () => {
    const r = await budget(
      `
      connection l connect a.p1 to b.p2 {
        attribute k = 90;
        attribute add = 10;
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = k + add; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = 100 [kB/s]; }
      }
      allocate f to l;`,
      false,
    );
    const row = r.rows[0]!;
    expect(row.verdict).toBe('proved');
    expect(row.capacity).toBeNull();
    expect(row.capacityExpr).toBe('k + add');
    expect(row.goal).toBe('k + add >= (100)');
    expect(row.code).toBe('verification/proved');
    expect(r.verdict.exitCode).toBe(0);
  });

  it('refutes a symbolic demand whose feature holds more than the capacity', async () => {
    const r = await budget(
      `
      connection l connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = 100 [kB/s]; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        attribute d = 200 [kB/s];
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = d * 1.0; }
      }
      allocate f to l;`,
      false,
    );
    const row = r.rows[0]!;
    expect(row.verdict).toBe('refuted');
    expect(row.code).toBe('verification/refuted');
    expect(row.witness.length).toBeGreaterThan(0);
    expect(r.verdict.exitCode).toBe(1);
  });

  it('never lets a symbolic demand with no model value pass or refute', async () => {
    const r = await budget(
      `
      connection l connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = 100 [kB/s]; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = d; }
      }
      attribute d : Real;
      allocate f to l;`,
      false,
    );
    const row = r.rows[0]!;
    expect(row.verdict).toBe('undecided');
    expect(row.code).toBe('verification/not-evaluable');
    expect(r.verdict.exitCode).toBe(2);
  });

  it('reports a symbolic row as tool-absent when no solver is loaded', async () => {
    const r = await budget(`
      connection l connect a.p1 to b.p2 {
        attribute k = 90;
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute capacity = k + 10.0; attribute unit = "kB/s"; }
      }
      flow f connect a.p1 to b.p2 {
        @${LINK_BUDGET_QUALIFIED_CARRIER} { attribute demand = 100 [kB/s]; }
      }
      allocate f to l;`);
    const row = r.rows[0]!;
    expect(row.capacity).toBeNull();
    expect(row.capacityExpr).toBe('k + 10.0');
    expect(row.code).toBe('verification/tool-absent');
    expect(r.verdict.exitCode).toBe(2);
  });

  it('never reads a magic attribute outside the carrier', async () => {
    const r = await budget(`
      connection l connect a.p1 to b.p2 { attribute bandwidth = 1000; }
      flow f connect a.p1 to b.p2 { attribute demand = 40; }`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.verdict).toBe('no-budget');
    expect(r.rows[0]!.capacity).toBeNull();
    expect(r.verdict.exitCode).toBe(2);
  });
});

describe('icd: a flow carried by a path of connections', () => {
  it('marks each hop (hop i of n) and keeps the existing fields', async () => {
    const m = await bound(`package P { item def M; port def PP { inout item m : M; }
      action def Fa { out m : M; } action def Fc { in m : M; } part def N { port p1 : PP; port p2 : PP; }
      part sys { action fa : Fa; action fc : Fc; flow f of M from fa.m to fc.m;
        part a : N; part b : N; part c : N; allocate fa to a; allocate fc to c;
        connection bc connect b.p2 to c.p1; connection ab connect a.p1 to b.p1;
        allocate f to bc; allocate f to ab; } }`);
    const r = icdReport(m);
    const hop = (n: string) => r.rows.find((x) => x.connection.endsWith(`::${n}`))!.flows[0]!;
    expect(hop('ab')).toMatchObject({ item: 'M', hop: { index: 1, of: 2 } });
    expect(hop('bc')).toMatchObject({ hop: { index: 2, of: 2 } });
    expect(icdLines(r, 'x').join('\n')).toMatch(/hop 1 of 2/);
    expect(r.unallocated).toEqual([]);
  });
});
