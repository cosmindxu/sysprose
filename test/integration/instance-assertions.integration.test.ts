/** What is asserted of an instance's own value: by every type it has, of every feature it redefines. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Model } from '../../src/core/index';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

/** Every case is a package of one model. */
const MODEL = `
package Redef { private import ScalarValues::*;
  part def H { attribute x : Real default = 2.0; assert constraint { x <= 10.0 } }
  part def H2 :> H { attribute :>> x = 3.0; }
  requirement r { subject s : H2; require constraint { s.x >= 11.0 } }
}
package Valueless { private import ScalarValues::*;
  part def H { attribute x : Real; attribute y : Real; assert constraint { x <= 10.0 } assert constraint { x <= y } }
  part def H2 :> H { attribute :>> x; }
  part def H3 :> H { attribute z :>> x; }
  part def Q { part h : H { attribute :>> x; } }
  requirement r { subject s : H2; require constraint { s.x <= 10.0 } require constraint { s.x <= s.y } }
  requirement r3 { subject s : H3; require constraint { s.z <= 10.0 } }
  requirement rq { subject q : Q; require constraint { q.h.x <= 10.0 } }
  requirement free { subject s : H2; require constraint { s.x >= 0.0 } }
}
package Other { private import ScalarValues::*;
  part def H { attribute x : Real default = 2.0; attribute y : Real = 5.0; assert constraint { x <= y } }
  part def H2 :> H { attribute :>> x default = 3.0; assert constraint { x >= -10.0 } assert constraint { x <= 10.0 } }
  requirement r { subject s : H2; require constraint { s.x <= 5.0 } }
}
package Measure { private import ScalarValues::*;
  part def H { attribute x : Real default = 2.0; assert constraint { x <= 10.0 } assert constraint { x >= -10.0 } }
  part def H2 :> H { assert constraint { x >= 1.0 } }
  part h2 : H2;
  part h : H { attribute :>> x = 3.0; }
}
package Unstated { private import ScalarValues::*;
  part def H { attribute x : Real; assert constraint { x <= 10.0 } assert constraint { x >= -10.0 } }
  part def H2 :> H { assert constraint { x >= 1.0 } }
  part h2 : H2;
  part h1 : H;
  part def Q { part i : H2; assert constraint { i.x <= 4.0 } }
  part q : Q;
}
package Required { private import ScalarValues::*;
  part def H { attribute x : Real; assert constraint { x <= 10.0 } assert constraint { x >= -10.0 } }
  part def H2 :> H { assert constraint { x >= 1.0 } }
  part h2 : H2;
  part h1 : H;
  requirement r { subject s : H; require constraint { s.x <= 8.0 } }
  requirement r2 { subject s : H2; require constraint { s.x <= 7.0 } }
}
package Renamed { private import ScalarValues::*;
  part def H { attribute x : Real; assert constraint { x >= -4.0 } assert constraint { x <= 4.0 } }
  part def H2 :> H { attribute x2 :>> x = 1.0; }
  part def H3 :> H2 { attribute x3 :>> x2; assert constraint { x3 <= 3.0 } }
  part h3 : H3;
  part def HN :> H { attribute xn :>> x; }
}
package Default { private import ScalarValues::*;
  part def H { attribute x : Real default = 2.0; assert constraint { x >= -4.0 } assert constraint { x <= 4.0 } }
  part def H2 :> H { attribute :>> x = 2.0; }
  requirement r { subject s : H2; require constraint { s.x <= 4.0 } }
}
package Bound { private import ScalarValues::*;
  part def H { attribute x : Real = 2.0; assert constraint { x >= -4.0 } assert constraint { x <= 4.0 } }
  part def H2 :> H { attribute :>> x = 2.0; }
  requirement r { subject s : H2; require constraint { s.x <= 3.0 } }
}
package Alone { private import ScalarValues::*;
  part def H { attribute x : Real default = 2.0; assert constraint { x >= -4.0 } assert constraint { x <= 4.0 } }
  part def H2 :> H { attribute :>> x = 2.0; }
}`;

let m: Model;
beforeAll(async () => {
  const { model, report } = await loadModelText(MODEL);
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  m = model!;
}, 60_000);

/** The answers of `verify` to the clauses of the requirement `name`, in the order written. */
const asked = async (name: string, free: string[] = []): Promise<string[]> =>
  (await verifyModel(m, { engine: 'smt', ...(free.length > 0 ? { free } : {}) })).results.filter((r) => r.requirement?.qualifiedName === name).map((r) => r.claim);

describe('what a general type asserts holds of a feature redefined', () => {
  it('without a value, in a definition, under another name, and in a part', async () => {
    expect(await asked('Valueless::r')).toEqual(['proved', 'proved']);
    expect(await asked('Valueless::r3')).toEqual(['proved']);
    expect(await asked('Valueless::rq')).toEqual(['proved']);
    expect(await asked('Valueless::free')).toEqual(['inconclusive']); // Not proved; with no value to confirm it at, not refuted.
  }, 60_000);

  it('with its value released', async () => {
    expect(await asked('Other::r', ['Other::H2::x', 'Other::H::x'])).toEqual(['proved']);
    expect(await asked('Default::r', ['Default::H2::x'])).toEqual(['proved']);
    expect(await asked('Bound::r', ['Bound::H2::x'])).toEqual(['proved']);
    expect(await asked('Bound::r', ['Bound::H2::x', 'Bound::H::x'])).not.toEqual(['proved']);
    const { groups } = await consistencyReport(m, {});
    expect(groups.filter((r) => r.subject?.typeQualifiedName === 'Redef::H2').map((r) => r.outcome)).toEqual(['inconsistent']);
  }, 60_000);
});

describe('a bound is of the instance asked for', () => {
  it.each([
    ['Measure::h.x', 'max', [], true, 10],
    ['Measure::h.x', 'min', [], true, -10],
    ['Measure::h2.x', 'min', ['Measure::H::x'], false, 1],
    ['Measure::h2.x', 'max', ['Measure::H::x'], false, 10],
    ['Measure::H::x', 'min', ['Measure::H::x'], false, -10],
    ['Unstated::h2.x', 'min', [], false, 1],
    ['Unstated::h1.x', 'min', [], false, -10],
    ['Unstated::q.i.x', 'max', [], false, 4],
    ['Unstated::q.i.x', 'min', [], false, 1],
    ['Unstated::Q::i.x', 'max', [], false, 4],
    // A type's own feature, read by no relation under its name: what the general asserts is of it.
    ['Renamed::H2::x2', 'max', [], true, 4],
    ['Renamed::H2::x2', 'min', ['Renamed::H2::x2'], false, -4],
    ['Renamed::H3::x3', 'max', [], true, 3],
    ['Renamed::h3.x3', 'max', [], true, 3],
    ['Renamed::HN::xn', 'max', [], false, 4],
    // Released alone, over a general whose own value is not.
    ['Default::H2::x', 'max', ['Default::H2::x'], false, 4],
    ['Default::H2::x', 'min', ['Default::H2::x'], false, -4],
    ['Alone::H2::x', 'max', ['Alone::H2::x'], false, 4],
    // What the general binds, with `=` and no `default`, holds of every special: released is what the special states.
    ['Bound::H2::x', 'max', ['Bound::H2::x'], false, 2],
    ['Bound::H2::x', 'min', ['Bound::H2::x'], false, 2],
    ['Bound::H2::x', 'max', ['Bound::H2::x', 'Bound::H::x'], false, 4],
  ] as const)('%s %s, %j released', async (measure, sense, free, freeAll, value) => {
    const { bounds } = await boundsReport(m, { measure, sense, free: [...free], ...(freeAll ? { freeAll } : {}) });
    expect(bounds.map((b) => [b.outcome, b.value])).toEqual([['optimum', value]]);
  }, 60_000);

  it('with the requirements on its type and on its special', async () => {
    const of = async (measure: string): Promise<unknown[]> => (await boundsReport(m, { measure, sense: 'both', withRequirements: true })).bounds.map((b) => b.value).sort((a, b) => Number(a) - Number(b));
    expect([await of('Required::h2.x'), await of('Required::h1.x')]).toEqual([[1, 7], [-10, 8]]);
  }, 60_000);
});
