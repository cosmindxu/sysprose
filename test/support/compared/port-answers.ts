/**
 * What `check`, `icd`, `connectivity` and `links --budget` say of ports in ports, against ../independent/port-models.
 *
 * Where the readings of a port in a port differ (two questions left open in TODO.md) the answer is counted and not judged. A
 * port with nothing joined to it that `connectivity` does not name (it says that its list is not complete) is an answer it does not give.
 */
import { connectivityReport } from '../../../src/api/analytics';
import { icdReport } from '../../../src/semantics/icd';
import { linkBudgetReport } from '../../../src/semantics/link-budgets';
import { validate } from '../../../src/validation/validate';
import { drawPorts } from '../independent/port-models';
import { Tally, loaded, packageOf, type Compared, type Seeds } from './compared';

export async function comparePorts(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('nested ports');
  for await (const { model, drawn, idOf } of loaded(seeds, 20, drawPorts, tally)) {
    const found = new Map<string, string>();
    for (const x of validate(model)) if (x.elementId) found.set(`${x.ruleId} ${x.severity} ${x.elementId}`, x.message);
    const icd = new Map(icdReport(model).rows.map((r) => [r.connection, r]));
    const wiring = connectivityReport(model);
    const loose = new Set(wiring.unconnectedPortUsages.map((o) => `${o.part.qualifiedName} ${o.port.qualifiedName}`));
    const never = new Set(wiring.unconnectedPorts.map((x) => x.qualifiedName));
    const budgets = new Map((await linkBudgetReport(model)).rows.map((r) => [r.link, r]));
    for (const [seed, m] of drawn) {
      const p = packageOf(seed);
      const wrong = (kind: string, detail: string): void => tally.wrong(seed, kind, detail, m.text);
      for (const j of m.joined) {
        const k = `${p}::${j.connection}`;
        // Where a definition pairs the two, a feature that stands on one side only is said as advice.
        const clash = found.get(`connection-compatibility warning ${idOf(k)}`) ?? (j.ends === undefined ? undefined : found.get(`connection-compatibility info ${idOf(k)}`));
        if (j.ends !== undefined) {
          const ends = found.get(`interface-end-conformance warning ${idOf(k)}`);
          tally.definite(`check: ends that ${ends ? 'do not fit' : 'fit'}`);
          if (j.ends === (ends !== undefined)) wrong('ENDS OF AN INTERFACE', `${j.connection}: ${ends ?? 'nothing said'}`);
        }
        if (j.conform !== undefined) {
          const { letter, own, all } = j.conform;
          if (letter !== own || own !== all) tally.open(`check: ${clash ? 'a clash' : 'no clash'}, where the readings of a port in a port differ`);
          else {
            tally.definite(`check: ${clash ? 'a clash' : 'no clash'}`);
            if (own === (clash !== undefined)) wrong(own ? 'A CLASH THAT IS NONE' : 'A CLASH NOT SAID', `${j.connection}: ${clash ?? 'nothing said'}`);
          }
        }
        const row = icd.get(k);
        if (row === undefined) { tally.definite('icd: no row'); wrong('A CONNECTION LEFT OUT', j.connection); continue; }
        const items = [...new Set(row.items.map((i) => `${i.item} ${i.direction}`))].sort();
        tally.definite('icd: the items of a connection');
        if (items.join() !== j.items.join()) wrong('OTHER ITEMS', `${j.connection}: icd lists ${items.join(', ') || 'none'}; the ports have ${j.items.join(', ') || 'none'}`);
        const unsaid = (row.undecided ?? []).flatMap((u) => /^item (.*?): /.exec(u)?.[1] ?? []).sort();
        if (unsaid.join() !== j.open.join()) wrong('OTHER OPEN ITEMS', `${j.connection}: icd leaves open ${unsaid.join(', ') || 'none'}; the readings differ on ${j.open.join(', ') || 'none'}`);
        if (j.open.length > 0) tally.bump('icd: a connection with an item whose way the readings differ on, said so');
        if (j.flow !== undefined) {
          const f = `${p}::${j.flow.name}`;
          const flowSays = [...found].filter(([key]) => key === `flow-end-compatibility warning ${idOf(f)}`).map(([, v]) => v);
          if (j.flow.leaves === undefined || j.flow.arrives === undefined) tally.open('check: a flow, where the readings of a port in a port differ');
          else {
            tally.definite('check: a flow');
            if ((j.flow.leaves && j.flow.arrives) !== (flowSays.length === 0)) wrong('A FLOW END', `${j.flow.name}: ${flowSays.join(' ') || 'nothing said'}; it ${j.flow.leaves ? 'leaves' : 'does not leave'} and ${j.flow.arrives ? 'arrives' : 'does not arrive'}`);
          }
          if (row.status === 'UNJUDGED') { tally.open(`icd: a flow not judged, ${j.flow.carried === undefined ? 'where the readings differ' : 'and it is known'}`); if (j.flow.carried !== undefined) tally.bump('icd: lost'); }
          else if (j.flow.carried === undefined) tally.open('icd: a flow, where the readings differ or another item goes its way');
          else {
            tally.definite(`icd: ${row.status}`);
            if ((row.status === 'CONSISTENT') !== j.flow.carried) wrong(j.flow.carried ? 'CARRIED, AND SAID NOT TO BE' : 'NOT CARRIED, AND SAID TO BE', `${j.connection} is ${row.status}${j.flow.within ? ', the flow at a port in a port' : ''}: ${row.findings.join(' ')}`);
          }
          const b = budgets.get(k);
          if (b?.verdict !== 'proved' && b?.verdict !== 'refuted') tally.open(`links: ${b?.verdict}`);
          else {
            tally.definite(`links: ${b.verdict}`);
            if ((b.verdict === 'proved') !== (j.flow.demand <= j.capacity)) wrong('A BUDGET', `${j.connection}: ${b.verdict}, ${j.flow.demand} of ${j.capacity}`);
          }
        }
        for (const w of j.wired) {
          const said = loose.has(`${p}::${w.part} ${p}::${w.port}`);
          tally.definite(`connectivity: ${w.joined ? 'a joined port' : 'an idle port'}`);
          tally.bump(`connectivity, ${w.how}: ${said === w.joined ? 'lost' : 'answered'}`);
          if (w.joined && (said || never.has(`${p}::${w.port}`))) wrong('JOINED, AND SAID NOT TO BE', `${w.part} :: ${w.port} (${w.how})${never.has(`${p}::${w.port}`) ? ', and so in every usage' : ''}`);
        }
      }
      for (const [port, has] of Object.entries(m.directed)) {
        const said = found.has(`port-direction info ${idOf(`${p}::${port}`)}`);
        tally.definite('check: a port with no direction, or one');
        if (said === has) wrong('A PORT WITH NO DIRECTION', `${port}: ${said ? 'said to have none' : 'nothing said'}`);
      }
    }
  }
  return tally.result;
}
