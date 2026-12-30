/** The panels of the app say what `whereUsed` says: a connection to a port from the type of a part, and where a name is not found. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseModel } from '../../src/text';
import { CHECKS, runCheck, type CheckContext } from '../../src/ui/checks';
import { ImpactGraph } from '../../src/ui/panels/ImpactGraph';

const WIRED = 'package P { port def Pt; part def W { port p : Pt; } part def V { port q; } part h { part a : W; part b : V; connect a.p to b.q; } }';
const KEPT = 'package P { part def W { attribute m : Real = 2.0; } part w : W; part x { constraint c { v.m <= 3.0 } } }';

function check(text: string, name: string) {
  const model = parseModel(text).model!;
  const spec = CHECKS.find((c) => c.id === 'where-used')!;
  return runCheck(spec, { model, selectionId: model.resolveQualifiedName(name)!.id, selectionName: name, fileName: 'm.sysml' } as unknown as CheckContext);
}

describe('where-used in the app', () => {
  it('the graph shows the port at the other end of a connection and what holds it', () => {
    const model = parseModel(WIRED).model!;
    const focusId = model.resolveQualifiedName('P::W::p')!.id;
    const html = renderToStaticMarkup(createElement(ImpactGraph, { model, focusId, rev: 0, onSelect: () => {} }));
    for (const name of ['Pt', 'q', 'h']) expect(html).toContain(`>${name}<`);
  });

  it('the check names each user, and is undecided where a name leads nowhere', () => {
    const wired = check(WIRED, 'P::W::p');
    expect(wired.verdict).toBe('holds');
    expect(wired.rows.map((r) => r.message)).toEqual(['Pt (PortDefinition)', 'q (PortUsage)', 'h (PartUsage)']);
    const kept = check(KEPT, 'P::W::m');
    expect(kept.verdict).toBe('undecided');
    expect(kept.rows[0]!.message).toBe('`v.m` in P::x::c names nothing this tool finds');
  });
});
