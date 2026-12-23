/** The comparison `scripts/construct-audit.ts` prints and `test/unit/construct-audit.test.ts` holds: see the former. */
import { loadModelText } from '../../src/text/load';
import { reachReport, stateMachinesIn } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { interfacesReport } from '../../src/semantics/mc/interfaces';
import { variabilityReport } from '../../src/semantics/variability';
import { connectivityReport, executionReport } from '../../src/api/analytics';
import { verifyModel } from '../../src/api/verification';
import type { Construct } from './constructs';

/** A report without what differs between any two loads: ids, digests, positions, counts of elements. */
const plain = (value: unknown, names: ReadonlyMap<string, string>): string =>
  JSON.stringify(value, (key, v: unknown) =>
    /^(id|.*Id|.*Ids|digest|.*Digest|modelVersion|range|line|column|records|elementCount|nodeCount|producedBy|sourceText)$/.test(key) ? undefined : v,
  ).replace(/[0-9a-f]{8}-[0-9a-f-]{27}|[a-z]+-[0-9a-f]{8,}/g, (id) => names.get(id) ?? '·');

async function said(text: string): Promise<{ messages: string[]; reports: Record<string, string>; error: boolean }> {
  const { model, report } = await loadModelText(text);
  const messages = report.diagnostics.map((d) => `${d.severity}: ${d.message}`).sort();
  const error = report.diagnostics.some((d) => d.severity === 'error');
  const reports: Record<string, string> = {};
  if (model === undefined || model === null) return { messages, reports, error };
  const names = new Map(model.all().map((e) => [e.id, model.qualifiedName(e.id)]));
  const put = (name: string, make: () => unknown): void => {
    try { reports[name] = plain(make(), names); } catch (e) { reports[name] = `threw ${(e as Error).message.slice(0, 80)}`; }
  };
  put('reach', () => reachReport(model));
  for (const m of stateMachinesIn(model))
    for (const p of ['pattern=absence, scope=globally, p=state b', 'pattern=existence, scope=globally, p=state b', 'pattern=cover, scope=globally, p=state c'])
      put(`behaviour ${p}`, () => behaviourReport(model, { machineId: m.id, pattern: p }));
  put('interfaces', () => interfacesReport(model, {}));
  put('variability', () => variabilityReport(model));
  put('connectivity', () => connectivityReport(model));
  put('execution', () => executionReport(model));
  const v = await verifyModel(model, { engine: 'literal' });
  reports.verify = plain(v.results.map((r) => [r.requirement?.qualifiedName, r.expression, r.claim]), names);
  return { messages, reports, error };
}

export type Outcome = 'decided' | 'said' | 'refused' | 'neutral' | 'SILENT' | 'BAD ROW';

/** What the tool makes of one construct, with what shows it: the reports that differ, or the message. */
export async function auditConstruct(c: Construct): Promise<{ outcome: Outcome; shown: string }> {
  const w = await said(`package G { ${c.with} }`);
  const o = await said(`package G { ${c.without} }`);
  const differ = Object.keys({ ...w.reports, ...o.reports }).filter((k) => w.reports[k] !== o.reports[k]);
  const own = w.messages.filter((m) => !o.messages.includes(m));
  const gone = o.messages.filter((m) => !w.messages.includes(m));
  if (o.error) return { outcome: 'BAD ROW', shown: o.messages[0] ?? '' };
  if (w.error) return { outcome: 'refused', shown: own.find((m) => m.startsWith('error')) ?? '' };
  if (differ.length > 0) return { outcome: 'decided', shown: differ.join(', ') };
  if (own.length + gone.length > 0) return { outcome: 'said', shown: own[0] ?? gone[0] ?? '' };
  return c.why !== undefined ? { outcome: 'neutral', shown: c.why } : { outcome: 'SILENT', shown: '' };
}
