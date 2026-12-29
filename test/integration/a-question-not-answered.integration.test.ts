/**
 * A question the solver does not answer is never taken as answered: `verify` and `consistency` ask several of one relation or set,
 * and whichever of them runs out of time, or fails, nothing definite is said that the answered run does not say.
 */
import { describe, expect, it } from 'vitest';
import { checkConsistency } from '../../src/semantics/consistency';
import { judgeBySmt } from '../../src/semantics/engines/smt';
import { obligationsOf } from '../../src/semantics/obligations';
import { loadZ3, type CheckOutcome, type Z3Backend } from '../../src/semantics/smt/z3-bridge';
import { load } from '../support/asked-of-systems';

const loaded = await loadZ3();
if (loaded.absent) throw new Error('no solver');
const z3: Z3Backend = loaded;

/** The solver, but for its question number `n`, which has `status`; and how many it was asked. */
function but(n: number, status: CheckOutcome['status']): { backend: Z3Backend; asked: () => number } {
  let asked = 0;
  const check: Z3Backend['check'] = async (...args) => {
    const got = await z3.check(...args);
    return (asked += 1) === n ? { ...got, status, reason: status === 'unknown' ? 'timeout' : 'made to fail', core: [], witness: [] } : got;
  };
  return { backend: { ...z3, check }, asked: () => asked };
}

/** What `run` says with each of its questions unanswered in turn. */
async function eachUnanswered(run: (z: Z3Backend) => Promise<string>, status: CheckOutcome['status']): Promise<string[]> {
  const first = but(0, status);
  await run(first.backend);
  const said: string[] = [];
  for (let n = 1; n <= first.asked(); n++) said.push(await run(but(n, status).backend));
  return said;
}

const P = 'part def P { attribute x : Real; attribute y : Real; attribute a : Real = 1.0; attribute b : Real = 2.0; }';

describe.each(['unknown', 'error'] as const)('a question of the solver that ends in `%s`', (status) => {
  const verify = async (body: string) => {
    const model = await load(`${P} ${body}`);
    return async (backend: Z3Backend) => {
      const rows = (await judgeBySmt(model, obligationsOf(model), { backend })).map((r) => r.judgement);
      return rows.map((r) => (r.tautology ? 'true of every model' : r.outcome)).join();
    };
  };
  const consistency = async (body: string) => {
    const model = await load(`${P} ${body}`);
    return async (backend: Z3Backend) => (await checkConsistency(model, { backend })).groups.map((g) => g.outcome).join();
  };

  it('leaves no relation proved that says nothing about the design', async () => {
    const run = await verify('requirement def R { subject p : P; require constraint { p.a * p.a + p.b * p.b >= 2.0 * p.a * p.b } } part p1 : P; satisfy requirement r : R by p1;');
    expect(await run(z3)).toBe('true of every model');
    const said = await eachUnanswered(run, status);
    expect(said.length).toBeGreaterThan(1);
    expect(said).not.toContain('proved');
  });

  it('leaves no set consistent of which a requirement may apply nowhere', async () => {
    const run = await consistency('requirement hot { subject p : P; assume constraint { p.x >= 10.0 } require constraint { p.y >= 1.0 } } requirement cold { subject p : P; require constraint { p.x <= 5.0 } }');
    expect(await run(z3)).toBe('inconclusive');
    const said = await eachUnanswered(run, status);
    expect(said.length).toBeGreaterThan(1);
    expect(said).not.toContain('consistent');
  });

  it('and takes nothing from what is answered', async () => {
    const proof = await verify('requirement def R { subject p : P; require constraint { p.a <= p.b } } part p1 : P; satisfy requirement r : R by p1;');
    expect(await proof(z3)).toBe('proved');
    const set = await consistency('requirement hot { subject p : P; assume constraint { p.x >= 10.0 } require constraint { p.y >= 1.0 } }');
    expect(await set(z3)).toBe('consistent');
  });
});
