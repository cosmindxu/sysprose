/**
 * The z3 seam: three pinned checks, a bounded one, an absent one, and the
 * packaging rules that keep the solver out of the browser.
 *
 * This is the only suite in the repository that loads `z3-solver`, and it is
 * written so that both of its worlds are real:
 *
 *  - **With the solver installed** (the machine this plan is being built on) it
 *    pins the three probe checks the plan measured before any of this existed —
 *    unsat, negation-unsat, and sat with a witness — plus the two properties a
 *    verdict later stands on: a check is BOUNDED (a hard nonlinear instance
 *    comes back `unknown` with `reasonUnknown() === 'timeout'`, it does not
 *    hang), and a script z3 REFUSES is an `error` rather than an `unknown` that
 *    `--allow-inconclusive` could forgive.
 *  - **With it absent** — `SYSPROSE_NO_Z3=1`, the switch the plan's §5 CI job
 *    uses, or a clone that skipped optional dependencies — `loadZ3()` answers
 *    with a reason and throws nothing. That path is asserted here rather than
 *    assumed, because it is the single most likely thing in this lane to rot
 *    into a silent green.
 *
 * `z3-solver` is an OPTIONAL dependency, so the solver cases are skipped (not
 * failed) where it is missing — and the skip is itself guarded: the absent
 * branch asserts a non-empty reason, so a suite that skipped everything still
 * asserted the honest-absence contract.
 *
 * **The init figure is measured separately from the checks** (§6): the plan
 * carries one number for "init plus three checks" and could not tell which half
 * it was. `resetZ3Cache()` exists for this case alone.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadModelText } from '@text/load';
import type { ConstraintCheck } from '@semantics/evaluate-model';
import { judgeBySmt, type SmtJudgement } from '@semantics/engines/smt';
import { ALLOW_INCONCLUSIVE_CODES, verifyModel } from '@api/index';
import { classLines, levelOf, withLevelSource } from '@semantics/smt/classes';
import { obligationsOf } from '@semantics/obligations';
import { checkConsistency } from '@semantics/consistency';
import {
  DEAD_MODULE_MARGIN_MS,
  DEFAULT_TIMEOUT_MS,
  INIT_BUDGET_MS,
  RANDOM_SEED,
  loadZ3,
  rationalToNumber,
  rereadPoint,
  resetZ3Cache,
  Z3ModuleDeadError,
  z3DeathCount,
  z3Internals,
  z3Disabled,
  type Z3Backend,
} from '@semantics/smt/z3-bridge';
import { encodeRelation, encodeScript, notTerm } from '@semantics/smt/encode';
import { parseExpr } from '@semantics/expr';
import { solverTimeoutFloor } from '../support/z3-timeout-floor';

/**
 * This file has hung a CI run twice, and the log named no case: a worker that stops answering never reports, and no
 * case timeout fires in it. So on CI each case writes its name straight to stderr as it starts; the last name in a
 * hung log is the case that hung (TODO.md, "CI").
 */
beforeEach((ctx) => {
  if (process.env.CI) writeSync(2, `[smt-z3 start] ${ctx.task.name}\n`);
});

/**
 * The forged check (planted bug P9): the SMT engine reads the check's sweep
 * (`checkConstraints`) through this wrapper, which hands it back as the check
 * gave it unless a case forges it — the point the engine's same-point gate
 * holds a witness to.
 */
const forger = vi.hoisted(() => ({ forge: undefined as undefined | ((checks: ConstraintCheck[]) => ConstraintCheck[]) }));
vi.mock('@semantics/evaluate-model', async (importOriginal) => {
  const real = await importOriginal<typeof import('@semantics/evaluate-model')>();
  return {
    ...real,
    checkConstraints: (...args: Parameters<typeof real.checkConstraints>) => {
      const checks = real.checkConstraints(...args);
      return forger.forge ? forger.forge(checks) : checks;
    },
  };
});

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

/** `mtow = 18.5 kg` under a 25 kg limit — the flagship shape, hand-encoded. */
const MTOW = '|UAV::uav::mtow|';
const AXIOM = `(= ${MTOW} (/ 37.0 2.0))`;
const GUARANTEE = `(<= ${MTOW} 25.0)`;

function script(assertions: Array<{ kind: 'axiom' | 'goal'; name: string; term: string }>): string {
  return encodeScript({
    variables: [
      {
        path: 'uav.mtow',
        qualifiedName: 'UAV::uav::mtow',
        sort: 'Real',
        factor: 1,
        offset: 0,
        free: false,
      },
    ],
    assertions,
    nonlinear: false,
  }).text;
}

/**
 * A hard nonlinear INTEGER instance: `x³ + y³ = z³` with `x, y, z ≥ 1`.
 *
 * Nonlinear integer arithmetic is undecidable, so z3 does not return — which is
 * precisely the point. A budget is the only thing between this and a hung gate.
 */
const HARD = [
  '(set-logic QF_NIA)',
  '(declare-fun x () Int)',
  '(declare-fun y () Int)',
  '(declare-fun z () Int)',
  '(assert (and (>= x 1) (>= y 1) (>= z 1)))',
  '(assert (= (+ (* x x x) (* y y y)) (* z z z)))',
].join('\n');

let backend: Z3Backend | undefined;
let absentReason = '';

/**
 * `beforeAll` below is vitest's, noting the largest budget its body hands z3, and `withZ3` notes each case, for the
 * guard at the end of the file: the floor a larger budget or a hook moves, which the declaration check cannot see.
 */
const { beforeAll, note, shortOnes } = solverTimeoutFloor();

/** Is the optional dependency actually on disk? */
const installed = existsSync(resolve(process.cwd(), 'node_modules/z3-solver/package.json'));

beforeAll(async () => {
  const loaded = await loadZ3();
  if (loaded.absent) absentReason = loaded.reason;
  else backend = loaded;
  // The one thing this file must never do is pass by doing nothing. Every
  // solver case below degrades to a SKIP when there is no backend, and a skip
  // that fires on a machine which HAS the package would turn twelve assertions
  // into vacuous green the moment `loadZ3` broke — a z3-solver major bump, an
  // `init()` that throws, a stray env var in CI. So the degradation is itself
  // guarded: where the package is installed and nothing switched it off, a
  // missing backend is a FAILURE, and the reason z3 gave is the message.
  if (!backend && installed && !z3Disabled()) {
    throw new Error(
      '`node_modules/z3-solver` is installed and SYSPROSE_NO_Z3 is unset, so `loadZ3()` must ' +
        `return a backend. It answered: ${absentReason}`,
    );
  }
}, 60_000);

/**
 * The least timeout a solver case may run under: the bridge's death guard plus 5 s.
 *
 * The bridge presumes a module dead {@link DEAD_MODULE_MARGIN_MS} past a check's
 * budget, 35 s for the default one. A case vitest stops sooner reads as a plain
 * timeout instead of as the death the guard would have named (defect D5). The
 * same floor as `test/campaign/verification.test.ts`, 40 s today.
 */
const SOLVER_CASE_TIMEOUT_MS = DEFAULT_TIMEOUT_MS + DEAD_MODULE_MARGIN_MS + 5_000;

/**
 * Skip a solver case where the optional dependency is not installed.
 *
 * `ctx.skip()` rather than an early `return`: a skipped case is reported as a
 * skip, so a run that decided nothing does not read as a run that passed. Only
 * these cases are handed the backend, so the floor is held here, when the case
 * is declared.
 */
const withZ3 = (
  name: string,
  fn: (z3: Z3Backend) => Promise<void>,
  timeout = SOLVER_CASE_TIMEOUT_MS,
) => {
  if (timeout < SOLVER_CASE_TIMEOUT_MS) {
    throw new Error(
      `"${name}" drives z3 under a ${timeout} ms timeout; a solver case needs at least ` +
        `${SOLVER_CASE_TIMEOUT_MS} ms, the death guard plus 5 s (defect D5)`,
    );
  }
  return it(
    name,
    async (ctx) => {
      if (!backend) {
        expect(absentReason.length, 'no backend and no reason either').toBeGreaterThan(20);
        ctx.skip();
        return;
      }
      await note(name, timeout, () => fn(backend!));
    },
    timeout,
  );
};

describe('the three probe checks, re-pinned', () => {
  withZ3('unsat: an 18.5 kg mass cannot be 30 kg', async (z3) => {
    const r = await z3.check(
      script([
        { kind: 'axiom', name: 'UAV::uav::mtow', term: AXIOM },
        { kind: 'goal', name: 'R-UAV-002', term: `(>= ${MTOW} 30.0)` },
      ]),
    );
    expect(r.status).toBe('unsat');
    expect(r.core).toEqual(['axiom:UAV::uav::mtow', 'goal:R-UAV-002']);
  });

  withZ3('negation-unsat: the guarantee is PROVED under the axiom', async (z3) => {
    // This is the shape of a proof (§3.4 step 1): A ∧ ¬G unsat.
    const r = await z3.check(
      script([
        { kind: 'axiom', name: 'UAV::uav::mtow', term: AXIOM },
        { kind: 'goal', name: 'R-UAV-002', term: notTerm(GUARANTEE) },
      ]),
    );
    expect(r.status).toBe('unsat');
  });

  withZ3('sat with a witness: releasing the value admits a counterexample', async (z3) => {
    const r = await z3.check(
      script([{ kind: 'goal', name: 'R-UAV-002', term: notTerm(GUARANTEE) }]),
      { variables: ['UAV::uav::mtow'] },
    );
    expect(r.status).toBe('sat');
    expect(r.witness).toHaveLength(1);
    expect(r.witness[0].symbol).toBe('UAV::uav::mtow');
    // The witness must actually refute the guarantee, or the encoding is wrong
    // in the direction the plan's re-evaluation gate exists to catch.
    expect(typeof r.witness[0].value === 'number' && r.witness[0].value > 25).toBe(true);
  });

  withZ3('names the variables the caller asked for, and no assertion label', async (z3) => {
    const r = await z3.check(
      script([{ kind: 'goal', name: 'R-UAV-002', term: notTerm(GUARANTEE) }]),
      { variables: ['UAV::uav::mtow'] },
    );
    expect(r.witness.map((w) => w.symbol)).toEqual(['UAV::uav::mtow']);
  });

  /**
   * A caller that reads only the answer — the model-wide axiom check, a goal
   * asked alone — says so (`witness: false`): the model is read and nothing of
   * it printed. The answer, its reason and an unsat core are what they are
   * printed or not, and the next check prints its model as before.
   */
  withZ3('witness: false answers as a printed check does, with no model', async (z3) => {
    const refute = script([{ kind: 'goal', name: 'R-UAV-002', term: notTerm(GUARANTEE) }]);
    const quiet = await z3.check(refute, { variables: ['UAV::uav::mtow'], witness: false });
    expect([quiet.status, quiet.reason, quiet.witness, quiet.completion]).toEqual(['sat', '', [], []]);
    const printed = await z3.check(refute, { variables: ['UAV::uav::mtow'] });
    expect(printed.status).toBe('sat');
    expect(printed.witness.map((w) => w.symbol)).toEqual(['UAV::uav::mtow']);

    const clash = script([
      { kind: 'axiom', name: 'UAV::uav::mtow', term: AXIOM },
      { kind: 'goal', name: 'R-UAV-002', term: `(>= ${MTOW} 30.0)` },
    ]);
    const unsat = await z3.check(clash, { witness: false });
    expect([unsat.status, unsat.core]).toEqual(['unsat', ['axiom:UAV::uav::mtow', 'goal:R-UAV-002']]);
  });
});

describe('every check is bounded, and an unknown says so', () => {
  withZ3('returns unknown on a hard nonlinear instance rather than hanging', async (z3) => {
    const started = Date.now();
    const r = await z3.check(HARD, { timeoutMs: 400 });
    const wall = Date.now() - started;
    expect(r.status).toBe('unknown');
    expect(r.timedOut).toBe(true);
    expect(r.reason).toBe('timeout');
    expect(r.timeoutMs).toBe(400);
    // Generous, because a loaded machine is allowed to be slow — the assertion
    // is that the budget is enforced at all, not how tightly.
    expect(wall, `a 400 ms budget took ${wall} ms`).toBeLessThan(20_000);
  });

  withZ3('refuses a budget that is not one, rather than running unbounded', async (z3) => {
    await expect(z3.check(script([]), { timeoutMs: 0 })).rejects.toThrow(/finite positive/);
    await expect(z3.check(script([]), { timeoutMs: Number.POSITIVE_INFINITY })).rejects.toThrow(
      /finite positive/,
    );
  });

  withZ3('defaults to the declared budget when the caller names none', async (z3) => {
    const r = await z3.check(script([{ kind: 'goal', name: 'R', term: GUARANTEE }]));
    expect(r.timeoutMs).toBe(DEFAULT_TIMEOUT_MS);
  });
});

describe('a script z3 refuses is an error, never an inconclusive', () => {
  withZ3('reports a malformed script as `error`, with z3’s own message', async (z3) => {
    const r = await z3.check('(declare-fun x () Real)\n(assert (bogus x))');
    expect(r.status).toBe('error');
    expect(r.reason).toContain('bogus');
    expect(r.witness).toEqual([]);
  });

  withZ3('reports a logic the assertions do not fit as `error`', async (z3) => {
    // The fragment claim in a verdict line is therefore one z3 CHECKED: a
    // `QF_LRA` script carrying a product of two variables is refused outright.
    const r = await z3.check(
      '(set-logic QF_LRA)\n(declare-fun x () Real)\n(declare-fun y () Real)\n(assert (> (* x y) 1.0))',
    );
    expect(r.status).toBe('error');
    expect(r.reason).toContain('nonlinear');
  });
});

/**
 * The cross-check the two suites were missing.
 *
 * The unit suite asserts what the encoder EMITS and never runs it; this file
 * asserted hand-written scripts and never encoded one. The gap between them is
 * exactly where a `set-logic` line that disagrees with its own assertions
 * lives: z3 refuses such a script outright and the bridge reports `error`,
 * which by its own charter means a defect in our output — so an encoder-built
 * script coming back `error` is a bug, in either half, that nothing else here
 * would see.
 */
describe('every script the ENCODER builds is one z3 accepts', () => {
  const V = (path: string, over: Record<string, unknown> = {}) => ({
    path,
    qualifiedName: `P::${path}`,
    sort: 'Real' as const,
    factor: 1,
    offset: 0,
    free: false,
    ...over,
  });

  const bodies: Array<[string, ReturnType<typeof V>[]]> = [
    // The plan's flagship, with the divisor PINNED — the ordinary no-`--free`
    // case, and the one a free-relative logic line gets wrong.
    ['endurance == capacity * fraction / cruisePower', [V('endurance', { free: true }), V('capacity'), V('fraction'), V('cruisePower')]],
    ['a * b >= 1.0', [V('a'), V('b')]],
    ['open / a >= 1.0', [V('open'), V('a')]],
    ['x ^ 3 <= y', [V('x'), V('y')]],
    ['x ^ -2 <= y', [V('x'), V('y')]],
    ['2.0 * z >= 1.0', [V('z')]],
    ['n <= x', [V('n', { sort: 'Int' }), V('x')]],
    ['(if p then x else y) >= 1.0', [V('p', { sort: 'Bool' }), V('x'), V('y')]],
    // E1: a floor-bearing `Natural`, whose `type:` assertion z3 must accept beside the goal it came for.
    ['n + x >= 1.0', [V('n', { sort: 'Int', restricted: 'Natural', floor: 0 }), V('x')]],
  ];

  for (const [body, variables] of bodies) {
    withZ3(`z3 accepts the script for \`${body}\``, async (z3) => {
      const r = encodeRelation(parseExpr(body), variables);
      expect(r.ok, r.ok ? '' : JSON.stringify(r.refusal)).toBe(true);
      if (!r.ok) return;
      const built = encodeScript({
        variables,
        assertions: [
          { kind: 'goal', name: 'R', term: r.term },
          ...r.sideConditions.map((c, i) => ({ kind: 'side' as const, name: `guard-${i}`, term: c.term })),
        ],
        nonlinear: r.nonlinear,
        syntacticNonlinear: r.syntacticNonlinear,
      });
      const out = await z3.check(built.text);
      expect(out.status, `${built.logic}: ${out.reason}`).not.toBe('error');
      expect(['sat', 'unsat', 'unknown']).toContain(out.status);
    });
  }
});

/**
 * E1, end to end: the floor is an axiom the engine reads, not a refusal it hands back.
 *
 * `Natural` is declared `Int`, so the floor has to come from somewhere — the gate's `type:` assertion. Where the
 * floor decides a relation the lane used to abstain on, the claim is a proof; where a stated value contradicts
 * the floor, the axiom set cannot be satisfied and the floor is named in the core.
 */
describe('a Natural/Positive type floor is carried as a `type:` axiom (E1)', () => {
  const load = async (text: string) => (await loadModelText(text, { library: 'full' })).model!;
  const rowOf = async (text: string, clause: string) =>
    (await verifyModel(await load(text), { engine: 'smt' })).results.find((r) => r.clause.qualifiedName === clause);

  withZ3('proves a relation the floor decides, and reads a Natural off its floor as a contradiction', async () => {
    const nat1 = `package NAT1 { attribute k : Natural = 3; attribute x : Real = 5.0; constraint t { x <= k * 2.0 } }`;
    const neg = `package NATNEG3 { attribute k : Natural = -3; attribute x : Real = 5.0; constraint t { k == -3 } }`;
    // T/T/T/? before E1: the relation could not be read at all.
    const proved = await rowOf(nat1, 'NAT1::t');
    expect([proved?.claim, proved?.code]).toEqual(['proved', null]);
    // `k : Natural = -3` states a value the type forbids, so the model contradicts itself (decision 1) — and the
    // core names the floor that contradicts it.
    const contradicted = await rowOf(neg, 'NATNEG3::t');
    expect([contradicted?.claim, contradicted?.code]).toEqual(['inconclusive', 'verification/inconsistent-axioms']);
    expect(contradicted?.detail).toContain('type:NATNEG3::k');
  });
});

describe('the backend names itself, and answers the same way twice', () => {
  withZ3('captures a non-empty version', async (z3) => {
    expect(z3.version.length).toBeGreaterThan(0);
    expect(z3.version).toMatch(/^\d+\.\d+/);
    expect(z3.fullVersion.length).toBeGreaterThan(z3.version.length);
    expect(z3.seed).toBe(RANDOM_SEED);
  });

  withZ3('gives the same answer and the same witness on a second run', async (z3) => {
    const s = script([{ kind: 'goal', name: 'R', term: notTerm(GUARANTEE) }]);
    const a = await z3.check(s, { variables: ['UAV::uav::mtow'] });
    const b = await z3.check(s, { variables: ['UAV::uav::mtow'] });
    expect(a.status).toBe(b.status);
    expect(a.witness).toEqual(b.witness);
  });
});

/**
 * z3's model is PARTIAL, and the re-readers read it completed.
 *
 * A constant whose value no assertion turns on is left out of the model, and
 * which ones are depends on what else ran on the shared context — so a re-read
 * over the bare model found a premise unreadable or not according to unrelated
 * scripts (measured on v9: three consistency subjects `inconclusive` in a fresh
 * process for exactly that). `completion` carries every declaration the
 * witness does not, at z3's own value or its model-completion value, and
 * `rereadPoint` is what the gates read; the printed witness is untouched.
 */
describe('a partial model is completed for the re-read, never for print', () => {
  // Every constant but `x` and `spare part` appears only under a tautology
  // z3's rewriter folds to `true`, so no model it returns assigns them — one
  // of each sort the encoder declares, and one `declare-const` beside the
  // encoder's `declare-fun`. `spare part` is assigned and simply not asked
  // for; its quoted name carries the space a qualified name may.
  const PARTIAL = [
    '(set-logic QF_LIRA)',
    '(declare-fun |P::x| () Real)',
    '(declare-fun |P::idle| () Real)',
    '(declare-fun |P::count| () Int)',
    '(declare-fun |P::mode| () Bool)',
    '(declare-const |P::spare part| Real)',
    '(assert (>= |P::x| 3.5))',
    '(assert (or (>= |P::idle| 0.0) (< |P::idle| 0.0)))',
    '(assert (or (>= |P::count| 0) (< |P::count| 0)))',
    '(assert (or |P::mode| (not |P::mode|)))',
    '(assert (= |P::spare part| 2.0))',
    '',
  ].join('\n');
  const DECLARED = ['P::count', 'P::idle', 'P::mode', 'P::spare part', 'P::x'];
  const ASKED = ['P::x', 'P::idle', 'P::count', 'P::mode'];

  withZ3('carries every declaration the witness leaves out, and prints none of them', async (z3) => {
    const r = await z3.check(PARTIAL, { variables: ASKED });
    expect(r.status).toBe('sat');
    const printed = r.witness.map((w) => w.symbol);
    const completed = r.completion.map((w) => w.symbol);
    // NOT VACUOUS: the model really was partial. If a z3 release starts
    // assigning these, this case no longer exercises the completion and has to
    // find another constant z3 leaves out.
    expect(printed, 'z3 assigned a constant only a tautology reads').toEqual(['P::x']);
    // Every declaration is in exactly one of the two lists.
    expect([...printed, ...completed].sort()).toEqual(DECLARED);
    expect(completed.filter((s) => printed.includes(s)), 'a printed symbol was completed again').toEqual([]);
    const point = rereadPoint(r);
    expect([...point.keys()].sort(), 'the re-read point misses a declaration').toEqual(DECLARED);
    // Each at a value of its own sort, and a constant z3 DID assign at z3's value.
    expect(typeof point.get('P::idle')).toBe('number');
    expect(Number.isInteger(point.get('P::count'))).toBe(true);
    expect(typeof point.get('P::mode')).toBe('boolean');
    expect(point.get('P::spare part'), 'an assigned constant was completed, not read').toBe(2);
    expect(point.get('P::x')).toBe(r.witness[0].value);
  });

  withZ3('completes the optimiser’s point too, and nothing where there is no model', async (z3) => {
    const o = await z3.optimize(`${PARTIAL}(minimize |P::x|)\n`, 'min', { variables: ['P::x'] });
    expect(o.status).toBe('sat');
    expect(o.bound?.value).toBe(3.5);
    expect(o.witness.map((w) => w.symbol)).toEqual(['P::x']);
    expect(o.completion.map((w) => w.symbol).sort()).toEqual(DECLARED.filter((s) => s !== 'P::x'));
    const unsat = await z3.check(`${PARTIAL}(assert (< |P::x| 0.0))\n`);
    expect(unsat.status).toBe('unsat');
    expect(unsat.completion).toEqual([]);
    const refused = await z3.check('(declare-fun x () Real)\n(assert (bogus x))');
    expect(refused.status).toBe('error');
    expect(refused.completion).toEqual([]);
  });
});

/**
 * The measurement §6 asks for, taken here rather than remembered.
 *
 * The plan carries "init plus three checks measured once at 343 ms" and could
 * not say which half that was. This splits them and prints both, so the figure
 * registered in the ledger is one this suite reproduces.
 */
describe('init is measured separately from the checks', () => {
  withZ3(
    'pays init once, and a check is a small fraction of it',
    async () => {
      resetZ3Cache();
      const t0 = performance.now();
      const loaded = await loadZ3();
      const initWall = performance.now() - t0;
      expect(loaded.absent).toBe(false);
      if (loaded.absent) return;

      const s = [
        script([
          { kind: 'axiom', name: 'UAV::uav::mtow', term: AXIOM },
          { kind: 'goal', name: 'R', term: `(>= ${MTOW} 30.0)` },
        ]),
        script([
          { kind: 'axiom', name: 'UAV::uav::mtow', term: AXIOM },
          { kind: 'goal', name: 'R', term: notTerm(GUARANTEE) },
        ]),
        script([{ kind: 'goal', name: 'R', term: notTerm(GUARANTEE) }]),
      ];
      const t1 = performance.now();
      for (const one of s) await loaded.check(one);
      const checksWall = performance.now() - t1;

      console.log(
        `[smt] z3 ${loaded.fullVersion}: init ${initWall.toFixed(0)} ms ` +
          `(reported ${loaded.initMs.toFixed(0)} ms), three checks ${checksWall.toFixed(0)} ms`,
      );
      expect(loaded.initMs).toBeGreaterThan(0);
      // Bounds a person would notice breaking, not a benchmark: the figure that
      // matters is the one printed above and registered in the ledger.
      expect(initWall, 'z3 init').toBeLessThan(30_000);
      expect(checksWall, 'three checks').toBeLessThan(10_000);
    },
    120_000,
  );
});

/**
 * The check loop has to survive the call counts this lane is being built for.
 *
 * `z3.Context(…)` allocates in the WASM heap and nothing in the JS API gives it
 * back, so a context per check grew the heap by ~9 MB EVERY TIME — 185 MB after
 * init, 2 GB after 400 checks. No case in either suite ran more than a handful,
 * so nothing noticed; a fault tree's Σ C(n,k) checks or the explorer's 10 000
 * configurations would have exhausted memory instead of answering. One context
 * lives beside the cached module and only the solver is fresh.
 */
describe('a long run of checks does not grow the heap without bound', () => {
  withZ3(
    'runs 200 checks inside a bounded working set',
    async (z3) => {
      const one = (k: number): string =>
        `(set-logic QF_LRA)\n(declare-fun x () Real)\n(assert (> x ${k}.0))\n(assert (< x ${k + 2}.0))`;
      // Warm up first: the baseline has to be taken after the WASM heap has
      // reached its steady size, or it measures init rather than the loop.
      for (let i = 0; i < 20; i += 1) await z3.check(one(i));
      const before = process.memoryUsage().rss;
      for (let i = 0; i < 200; i += 1) await z3.check(one(i));
      const grew = (process.memoryUsage().rss - before) / 1e6;
      // A context per check cost ~1800 MB over these 200; one context costs
      // tens. The bound is loose on purpose — it is a leak detector, not a
      // benchmark, and JS garbage the collector has not run on is allowed.
      expect(grew, `200 checks grew RSS by ${grew.toFixed(0)} MB`).toBeLessThan(400);
    },
    120_000,
  );
});

/**
 * A check abandoned on a terminated module. Before 5.3.1 `z3-solver` ran every
 * check of every module under ONE process-wide async mutex and had no way to
 * end a call whose thread was gone: the abandoned check held that lock for
 * good, the fresh module's first check waited on it past its budget plus the
 * 30 s margin and was counted a second death (measured: `Z3ModuleDeadError`
 * after 32.6 s; 0.5 s with the lock released by hand), and the process stayed
 * up on the call's 600 s keep-alive timer. Now each module has its own lock and
 * the bridge cancels the abandoned call with its threads (`async_cancel`): the
 * orphan rejects at once, as the death it is, the fresh module is not held up,
 * and nothing keeps the process alive.
 *
 * The abandoned check is {@link HARD}, which z3 cannot decide, under a budget
 * no part of this file outlasts — the investigation's probe used a nonlinear
 * real script that answers in ~0.3 s here, too close to the reset to be sure it
 * was still running. The file's own `backend` is left alone: the module that is
 * terminated is a fresh one, made after a plain reset kept the shared one alive.
 */
describe('a terminated module’s abandoned check is cancelled and does not hold up the next module', () => {
  withZ3(
    'the orphan rejects as a death, a fresh module answers within 5 s, and only the terminated module is counted dead',
    async () => {
      resetZ3Cache();
      const a = await loadZ3();
      if (a.absent) throw new Error(a.reason);
      let orphanOutcome: unknown = 'pending';
      const orphan = a.check(HARD, { timeoutMs: 60_000 }).then(
        () => (orphanOutcome = 'answered'),
        (err: unknown) => (orphanOutcome = err),
      );
      await new Promise((r) => setTimeout(r, 300));
      expect(orphanOutcome, 'the undecidable check answered: nothing was abandoned').toBe('pending');
      const deaths = z3DeathCount();
      // The real library's clean-up calls `_free` when the call is cancelled. With the stopped thread holding the
      // allocator's lock that call never returned, and this file hung (2026-12-23): it must not reach the module.
      const em = (z3Internals()!.z3 as unknown as { em: { _free: (at: number) => void } }).em;
      let freed = 0;
      const free = em._free;
      em._free = (at) => {
        freed += 1;
        free(at);
      };
      resetZ3Cache({ terminate: true });

      const b = await loadZ3();
      if (b.absent) throw new Error(b.reason);
      const trivial = script([
        { kind: 'axiom', name: 'UAV::uav::mtow', term: AXIOM },
        { kind: 'goal', name: 'R', term: `(>= ${MTOW} 30.0)` },
      ]);
      const t0 = performance.now();
      const r = await b.check(trivial, { timeoutMs: 5000 });
      const wall = performance.now() - t0;
      expect(r.status).toBe('unsat');
      expect(wall, 'the fresh module waited on the abandoned check').toBeLessThan(5000);

      await orphan;
      expect(freed, 'the terminated module was asked to free').toBe(0);
      expect(orphanOutcome, 'the abandoned check was left hanging or read as an `error` outcome').toBeInstanceOf(
        Z3ModuleDeadError,
      );
      expect(z3DeathCount(), 'the terminated module is one death; the fresh one is none').toBe(deaths + 1);
      // The shared `backend` is a third module, kept by the plain reset, and it still answers.
      if (backend) expect((await backend.check(trivial)).status).toBe('unsat');
    },
    // The case ends in seconds, but the orphan was handed a 60 s budget, and the guard at the end of the file holds a
    // case to the largest budget it handed z3 plus the margin plus 5 s: the floor for that budget is 95 s.
    100_000,
  );
});

/*
 * The same-point gate (F5): where the check read a name per instance, a counterexample the solver found is
 * printed refuted only if it is the check's own point there — the same symbol, the same exact value. The
 * gate had no test of its own: with it switched off (P9) only two rows of the per-instance table moved. Here
 * the check's reading of q2's p is forged, and the witness z3 finds (q2's p's load at 20) must no longer be
 * confirmed by it.
 */
describe('a witness that is not the check’s own point confirms nothing (the same-point gate)', () => {
  afterEach(() => {
    forger.forge = undefined;
  });
  const GROUP = `package SP {
    part def P { attribute x : ScalarValues::Real default = 3.0; attribute load : ScalarValues::Real default = 1.0; constraint c { load + x <= 10.0 } }
    part def Q { attribute L : ScalarValues::Real default = 1.0; part p : P; bind p.load = L; }
    part q1 : Q { attribute :>> L = 2.0; }
    part q2 : Q { attribute :>> L = 20.0; }
  }`;
  /** The SMT outcome and detail of `SP::P::c in SP::q2::p`, with the check's read of q2's p's load forged. */
  const q2Row = async (z3: Z3Backend, forge?: (read: NonNullable<ConstraintCheck['reads']>[number]) => object) => {
    const { model } = await loadModelText(GROUP);
    forger.forge =
      forge &&
      ((checks) =>
        checks.map((c) =>
          !c.instances
            ? c
            : {
                ...c,
                instances: c.instances.map((i) =>
                  i.instance !== 'SP::q2::p'
                    ? i
                    : { ...i, reads: (i.reads ?? []).map((r) => (r.path === 'load' ? forge(r) : r)) },
                ),
              },
        ) as ConstraintCheck[]);
    const results = await judgeBySmt(model!, obligationsOf(model!), { backend: z3 });
    const row = results.find((r) => r.row.element.qualifiedName === 'SP::P::c in SP::q2::p')!;
    return [row.judgement.outcome, row.judgement.detail] as const;
  };

  withZ3('confirms the witness at the check’s own point, and nowhere else', async (z3) => {
    // Not vacuous: unforged, the counterexample IS the check's point (q2's p's load is 20, 20 + 3 > 10).
    expect((await q2Row(z3))[0]).toBe('refuted');
    // Another value at the same symbol.
    const value = await q2Row(z3, (r) => ({ ...r, value: 21, exact: '21/1' }));
    expect(value[0]).toBe('witness-unconfirmed');
    expect(value[1]).toContain("the witness is not the model's point at `load` (20/1 vs 21/1)");
    // The same value, read at another instance's symbol.
    const symbol = await q2Row(z3, (r) => ({ ...r, symbol: 'SP::q1::p::load' }));
    expect(symbol[0]).toBe('witness-unconfirmed');
    expect(symbol[1]).toContain("the witness is not the model's point at `load` (SP::q2::p::load vs SP::q1::p::load)");
    // A reading at another path, and none at this one.
    const none = await q2Row(z3, (r) => ({ ...r, path: 'extra', symbol: 'SP::q2::p::extra' }));
    expect(none[0]).toBe('witness-unconfirmed');
    expect(none[1]).toContain('the check reads no value at `load`');
  });
});

/* ───────────── the constraint class of a judgement (CC-20, CC-40..46): a label read off the trace ───────────── */

describe('a judgement carries the constraint class of what it stood on', () => {
  const SHAPES = `package Sh {
    part def S {
      attribute on : ScalarValues::Boolean = true;
      attribute off : ScalarValues::Boolean = false;
      attribute a : ScalarValues::Real = 2.0;
      attribute b : ScalarValues::Real = 3.0;
      attribute n : ScalarValues::Integer = 4;
      attribute k : ScalarValues::Real = 1.0;
    }
    part s : S;
    requirement def R {
      subject u : S;
      require constraint cBool { u.on and not u.off }
      require constraint cLra { u.a + u.b <= 6.0 }
      require constraint cLira { u.n >= 3 }
      require constraint cPoly { u.a * u.b >= 5.0 }
      require constraint cDiv { u.a / u.b <= 1.0 }
      require constraint cIte { (if u.a > 1.0 then u.b else u.k) >= 1.0 }
      require constraint cNira { u.n * u.a >= 3.0 }
    }
    satisfy R by s;
  }`;
  /** A goal-less script cell: an Integer `a`, a Real `c` and a product of the two that is not an Integer row. */
  const M1 = `package M1 {
    part def P {
      attribute n : ScalarValues::Integer = 6;
      attribute a : ScalarValues::Real = n / 2.0;
      attribute b : ScalarValues::Real = 4.0;
      attribute c : ScalarValues::Real = 2.0;
    }
    part p : P;
    requirement def R { subject s : P; require constraint cMul { s.a * s.b >= 5.0 } }
    satisfy R by p;
  }`;
  /** A refused premise beside a satisfiable one that the model's value makes false (`Rvac`), and one it makes true (`Rok`). */
  const M4 = `package M4 {
    part def P { attribute x : ScalarValues::Real = 5.0; attribute y : ScalarValues::Real = 1.0; }
    part p : P;
    requirement def Rvac {
      subject s : P;
      assume constraint a1 { s.x % 4.0 >= 3.5 }
      assume constraint a2 { s.x >= 5.0 and s.x <= 5.5 }
      require constraint g1 { s.y <= 2.0 }
    }
    requirement def Rok {
      subject s : P;
      assume constraint a1 { s.x % 4.0 >= 0.5 }
      require constraint g1 { s.y <= 2.0 }
    }
    satisfy Rvac by p;
    satisfy Rok by p;
  }`;
  const M6 = `package M6 {
    part def P {
      attribute a : ScalarValues::String = "bus";
      attribute b : ScalarValues::String = "car";
      attribute m : ScalarValues::Real = 4.0;
    }
    part p : P;
    requirement def R { subject s : P; require constraint g1 { s.a == s.b } require constraint g2 { s.m <= 5.0 } }
    satisfy R by p;
  }`;
  /** `k = 0` in an axiom (M7) and in the goal alone (M8). */
  const M7 = `package M7 {
    part def P {
      attribute d : ScalarValues::Real = 8.0;
      attribute k : ScalarValues::Real = 0.0;
      attribute r : ScalarValues::Real = 3.0;
      attribute q : ScalarValues::Real = d / k;
    }
    part p : P;
    requirement def R { subject s : P; require constraint g1 { s.d / s.k <= 5.0 } require constraint g2 { s.r >= 1.0 } require constraint g3 { s.q >= 1.0 } }
    satisfy R by p;
  }`;
  const M8 = `package M8 {
    part def P {
      attribute d : ScalarValues::Real = 8.0;
      attribute k : ScalarValues::Real = 0.0;
      attribute r : ScalarValues::Real = 3.0;
    }
    part p : P;
    requirement def R { subject s : P; require constraint g1 { s.d / s.k <= 5.0 } require constraint g2 { s.r >= 1.0 } }
    satisfy R by p;
  }`;
  const M10 = `package M10 {
    part def Bus { attribute seats : ScalarValues::Integer = 13; }
    part b : Bus;
    requirement def R { subject s : Bus; require constraint even { s.seats % 2 == 0 } }
    satisfy R by b;
  }`;
  /** One goal of every refusal that reaches the engine, and the two in the fragment beside them. */
  const FENCES = `package Fn {
    part def F {
      attribute v : ScalarValues::Real = 5.0;
      attribute n : ScalarValues::Real = 2.0;
      attribute s : ScalarValues::String = "bus";
      attribute t1 : ISQ::TemperatureValue = 20.0 ['°C'];
      attribute t2 : ISQ::TemperatureValue = 30.0 ['°C'];
      attribute z : ScalarValues::Real = 0.0;
    }
    part f : F;
    requirement def R {
      subject u : F;
      require constraint rem { u.v % 2.0 == 1.0 }
      require constraint varExp { u.v ^ u.n >= 1.0 }
      require constraint fracExp { u.v ^ 0.5 >= 1.0 }
      require constraint zeroDiv { u.v / 0.0 > 1.0 }
      require constraint bigExp { u.v ^ 40 > 1.0 }
      require constraint str { u.s == "bus" }
      require constraint offs { u.t1 + u.t2 >= 1.0 }
      require constraint divz { u.v / u.z > 1.0 }
      require constraint inFragment { u.v >= 1.0 }
    }
    requirement def Prose { subject u : F; doc /* only prose */ }
    satisfy R by f;
    satisfy Prose by f;
  }`;

  /** Every obligation of `text`, judged by the engine, beside the verdict the report gives the same row. */
  async function classed(z3: Z3Backend, text: string, allowInconclusive = false) {
    const { model } = await loadModelText(text, { library: 'full' });
    const rows = obligationsOf(model!);
    const judged = (await judgeBySmt(model!, rows, { backend: z3 })).filter((r) => r.row.role === 'obligation');
    const report = await verifyModel(model!, { engine: 'smt', allowInconclusive });
    expect(report.results, 'the report and the engine judged different rows').toHaveLength(judged.length);
    const by = new Map<string, { judgement: SmtJudgement; code: string | null; exitCode: number; expression: string }>();
    judged.forEach((r, i) => {
      expect(report.results[i]!.expression).toBe(r.row.expression);
      by.set(r.row.element.qualifiedName, { judgement: r.judgement, code: report.results[i]!.code, exitCode: report.exitCode, expression: r.row.expression });
    });
    return { model: model!, rows, judged, report, by };
  }
  const classesOf = async (z3: Z3Backend, text: string, name: string) => {
    const j = (await classed(z3, text)).by.get(name);
    if (!j) throw new Error(`no row ${name}`);
    return j.judgement;
  };

  withZ3('sorts the six shapes and the nira probe, and pins the verdict beside each (CC-40)', async (z3) => {
    const { by } = await classed(z3, SHAPES);
    const got = Object.fromEntries(
      [...by].map(([name, { judgement: j }]) => [
        name.replace('Sh::R::', ''),
        [j.outcome, j.classes.goal.shape, j.classes.goal.search ?? null, j.classes.goal.modifiers.join(), j.classes.script?.shape, j.classes.logic, j.classes.basis, j.classes.scope],
      ]),
    );
    expect(got).toEqual({
      cBool: ['proved', 'bool', null, '', 'bool', 'QF_LRA', 'solver', 'proof'],
      cLra: ['proved', 'lra', null, '', 'lra', 'QF_LRA', 'solver', 'proof'],
      cLira: ['proved', 'lira', null, '', 'lira', 'QF_LIRA', 'solver', 'proof'],
      cPoly: ['proved', 'nra-poly', 'pinned', '', 'nra-poly', 'QF_NRA', 'solver', 'proof'],
      cDiv: ['proved', 'nra-div', 'pinned', '', 'nra-div', 'QF_NRA', 'solver', 'proof'],
      cIte: ['proved', 'lra', null, 'ite', 'lra', 'QF_LRA', 'solver', 'proof'],
      cNira: ['proved', 'nira', 'pinned', '', 'nira', 'QF_NIRA', 'solver', 'proof'],
    });
    // The script cell is the logic line the verdict names, for every row.
    for (const { judgement: j } of by.values()) expect(j.classes.logic).toBe(j.logic);
  });

  withZ3('reads a run-wide verdict over every axiom of the run, not over the proof’s footprint (CC-41)', async (z3) => {
    const text = `package Inc {
      part def P {
        attribute m : ScalarValues::Real = 5.0;
        attribute other : ScalarValues::Real = 9.0;
        assert constraint clash { m == 6.0 }
      }
      part p : P;
      requirement def R { subject s : P; require constraint cap { s.m <= 10.0 } }
      satisfy R by p;
    }`;
    const { by, rows } = await classed(z3, text);
    const j = by.get('Inc::R::cap')!.judgement;
    expect(j.outcome).toBe('axioms-inconsistent');
    expect(j.classes.scope).toBe('run');
    expect(j.classes.basis).toBe('solver');
    const axioms = rows.filter((r) => r.role === 'axiom');
    // Step 0 asserted all of them, `other` (which the goal never reads) included.
    expect(axioms.length).toBeGreaterThanOrEqual(3);
    expect(j.classes.shape.reduce((n, s) => n + s.rows, 0)).toBe(axioms.length);
    expect(j.classes.reading.map((r) => r.id)).toEqual(['stated-value', 'asserted-fact']);
    // The goal is named beside the run's cells, and is not one of them.
    expect(j.classes.goal.shape).toBe('lra');
  });

  withZ3('calls a refused relation read violated at the model’s values a point evaluation, which no flag forgives (CC-42)', async (z3) => {
    for (const allow of [false, true]) {
      const { by } = await classed(z3, M10, allow);
      const j = by.get('M10::R::even')!;
      expect(j.judgement.outcome).toBe('refuted');
      expect(j.exitCode, `allow-inconclusive ${allow}`).toBe(1);
      const c = j.judgement.classes;
      expect([c.basis, c.script, c.goal.shape, c.goal.fence]).toEqual(['point-evaluation', null, null, { id: 'fence/unsupported-operator', layer: 'gate', forgiven: false }]);
      expect(classLines(c).join('\n')).toContain('no flag forgives it');
    }
  });

  withZ3('reads the basis off the trace and not off the verdict word (CC-42b)', async (z3) => {
    const m4 = (await classed(z3, M4)).by;
    // Rvac: z3 proved the entailment, and the numeric surface found the antecedent false at the model's values.
    const vac = m4.get('M4::Rvac::g1')!.judgement;
    expect([vac.outcome, vac.classes.basis, vac.classes.modifiers.map((m) => m.id), vac.classes.fenced.map((f) => `${f.id}/${f.layer}`)]).toEqual([
      'vacuous',
      'numeric-surface',
      ['partial-context'],
      ['fence/unsupported-operator/gate'],
    ]);
    // Rok: the same refused premise, held at the model's values, and the proof stands on z3's entailment.
    const ok = m4.get('M4::Rok::g1')!.judgement;
    expect([ok.outcome, ok.classes.basis, ok.classes.modifiers.map((m) => m.id)]).toEqual(['proved', 'solver+numeric', ['partial-context']]);
    // m6: a relation over a String is refused at the gate (F5); its violation at the model's values is the point evaluation's.
    const m6 = (await classed(z3, M6)).by;
    const text = m6.get('M6::R::g1')!.judgement;
    expect([text.outcome, text.classes.basis, text.classes.modifiers.map((m) => m.id)]).toEqual(['refuted', 'point-evaluation', ['text-as-real']]);
    expect(classLines(text.classes).join('\n')).toContain('basis: point-evaluation');
    // …and the numeric row beside it is an ordinary proof.
    expect(m6.get('M6::R::g2')!.judgement.classes.basis).toBe('solver');
  });

  withZ3('lists a refused kept axiom under `fenced` and marks the context partial (CC-43)', async (z3) => {
    const relevant = read('test/fixtures/verification/models/refused-axiom-relevant.sysml');
    const j = (await classed(z3, relevant)).by.get('RefusedAxiomRelevant::MassLimit::«ConstraintUsage»')!.judgement;
    expect(j.outcome).toBe('witness-unconfirmed');
    expect(j.classes.fenced).toEqual([{ id: 'fence/unsupported-operator', layer: 'gate', rows: 1 }]);
    expect(j.classes.modifiers.map((m) => m.id)).toContain('partial-context');
    expect(j.classes.basis).toBe('none');
    // One that shares no symbol with the goal is nothing this proof stood on, so it is not listed.
    const irrelevant = read('test/fixtures/verification/models/refused-axiom-irrelevant.sysml');
    const i = [...(await classed(z3, irrelevant)).by.values()][0]!.judgement;
    expect(i.classes.fenced).toEqual([]);
    expect(i.classes.modifiers.map((m) => m.id)).not.toContain('partial-context');
  });

  withZ3('forgives a fenced goal exactly where its code is forgiven, for every refusal that reaches the engine (CC-44)', async (z3) => {
    const { by } = await classed(z3, FENCES);
    const want: Record<string, [string, string, string, boolean]> = {
      rem: ['unsupported', 'fence/unsupported-operator', 'gate', true],
      varExp: ['unsupported', 'fence/unsupported-operator', 'gate', true],
      fracExp: ['not-evaluable', 'fence/unsupported-operator', 'encoder', false],
      zeroDiv: ['not-evaluable', 'fence/unsupported-operator', 'encoder', false],
      bigExp: ['not-evaluable', 'fence/unsupported-operator', 'encoder', false],
      str: ['unsupported', 'fence/non-numeric-operand', 'gate', true],
      offs: ['unsupported', 'fence/offset-arithmetic', 'gate', true],
    };
    let fenced = 0;
    for (const [name, { judgement: j, code }] of by) {
      const fence = j.classes.goal.fence;
      if (fence === undefined) continue;
      fenced++;
      // The parity itself: the flag forgives a code, and the class says what the code says.
      expect(fence.forgiven, name).toBe(ALLOW_INCONCLUSIVE_CODES.has(code ?? ''));
      const short = name.split('::')[2]!;
      if (short in want) expect([j.outcome, fence.id, fence.layer, fence.forgiven], name).toEqual(want[short]);
      else expect(fence.id, name).toBe('fence/no-formal-clause');
    }
    expect(fenced).toBe(Object.keys(want).length + 1);
    // `divz` and `inFragment` are encoded: no fence on either.
    expect(by.get('Fn::R::divz')!.judgement.classes.goal.fence).toBeUndefined();
    // A refused PREMISE (Rvac) is context, with no forgiveness field and a code no flag forgives.
    const m4 = (await classed(z3, M4)).by.get('M4::Rvac::g1')!;
    expect(ALLOW_INCONCLUSIVE_CODES.has(m4.code ?? '')).toBe(false);
    expect(m4.judgement.classes.goal.fence).toBeUndefined();
    expect(m4.judgement.classes.fenced.every((f) => !('forgiven' in f))).toBe(true);
  });

  withZ3('reads the script cell off the script, not off the rows: no row is `nira` and the proof is (CC-45)', async (z3) => {
    const j = await classesOf(z3, M1, 'M1::R::cMul');
    expect(j.outcome).toBe('proved');
    expect(j.classes.logic).toBe('QF_NIRA');
    expect(j.classes.script).toEqual({ shape: 'nira', search: 'pinned' });
    expect(j.classes.shape.map((s) => s.id)).not.toContain('nira');
    expect(j.classes.weakest?.cell).toBe('nira/pinned');
  });

  withZ3('does not call a division by a zero value a proof, and says so in the class (CC-46)', async (z3) => {
    // M7: the division is an AXIOM (`q = d / k`), so step 0 finds the axioms inconsistent: a run-wide word.
    const m7 = (await classed(z3, M7)).by;
    for (const g of ['g1', 'g2', 'g3']) {
      const j = m7.get(`M7::R::${g}`)!.judgement;
      expect([j.outcome, j.classes.scope, j.classes.script?.shape], g).toEqual(['axioms-inconsistent', 'run', 'nra-div']);
    }
    // M8: the division is in the GOAL and its `d != 0` guard contradicts `k = 0`. The core is the axioms and that
    // guard alone, and the axioms hold without it, so the goal is undefined wherever they hold: not-evaluable (a5 F4).
    const m8 = (await classed(z3, M8)).by;
    const g1 = m8.get('M8::R::g1')!.judgement;
    expect([g1.outcome, g1.classes.goal.shape, g1.classes.script?.shape, g1.classes.basis]).toEqual(['not-evaluable', 'nra-div', 'nra-div', 'none']);
    expect(g1.detail).toMatch(/^not evaluable at the model's values: the relation divides by `.*k`, which the axioms fix at 0 wherever they hold \(core: axiom:.*side:M8::R::g1\)$/);
    expect(m8.get('M8::R::g2')!.judgement.outcome).toBe('proved');
    // …but a division by a pinned NONZERO value is a proof, in QF_NRA: the card says "when the divisor is pinned to zero".
    const nonzero = (await classed(z3, M8.replace('package M8', 'package M8b').replace('k : ScalarValues::Real = 0.0', 'k : ScalarValues::Real = 2.0'))).by;
    const ok = nonzero.get('M8b::R::g1')!.judgement;
    expect([ok.outcome, ok.classes.goal.shape, ok.classes.script?.shape, ok.classes.logic]).toEqual(['proved', 'nra-div', 'nra-div', 'QF_NRA']);
  });

  withZ3('proves a division KerML never evaluates: the guard holds only on its path (a5 F4a)', async (z3) => {
    // `y == 0.0 or x / y >= 1.0` with y = 0: the right operand is not evaluated, so its guard is not assumed. It was
    // unconditional, contradicted the axiom, and the proofs were vacuous.
    const by = (await classed(z3, `package VACOR {
  attribute x : ScalarValues::Real = 3.0; attribute y : ScalarValues::Real;
  assert constraint a { y == 0.0 }
  requirement def R {
    require constraint g { y == 0.0 or x / y >= 1.0 }
    require constraint h { y != 0.0 implies x / y >= 1.0 }
    require constraint k { x / y >= 1.0 }
  }
}`)).by;
    expect(['g', 'h', 'k'].map((c) => by.get(`VACOR::R::${c}`)!.judgement.outcome)).toEqual(['proved', 'proved', 'not-evaluable']);
  });

  withZ3('moves no verdict when every level is replaced, or when the classifier throws (CC-20)', async (z3) => {
    const strip = (rs: Array<{ judgement: SmtJudgement }>) => rs.map((r) => ({ ...r.judgement, classes: undefined }));
    const { model } = await loadModelText(M4, { library: 'full' });
    const rows = obligationsOf(model!);
    const plain = await judgeBySmt(model!, rows, { backend: z3 });
    let seed = 11;
    const rnd = () => (['unrated', 'experimental', 'tested', 'differential-tested', 'battery-backed'] as const)[(seed = (seed * 1103515245 + 12345) % 2147483648) % 5]!;
    const random = await withLevelSource(() => rnd(), () => judgeBySmt(model!, rows, { backend: z3 }));
    expect(strip(random)).toEqual(strip(plain));
    // Not vacuous: the stubbed source did reach the statements.
    expect(random.some((r, i) => JSON.stringify(r.judgement.classes.levels) !== JSON.stringify(plain[i]!.judgement.classes.levels))).toBe(true);
    expect(plain.every((r) => r.judgement.classes.status === 'ok')).toBe(true);
    // A level source that throws is a classifier failure: `unclassified`, and the verdict is the one it was.
    const thrown = await withLevelSource(() => { throw new Error('a gap in the register'); }, () => judgeBySmt(model!, rows, { backend: z3 }));
    expect(strip(thrown)).toEqual(strip(plain));
    expect(thrown.filter((r) => r.row.role === 'obligation').every((r) => r.judgement.classes.status === 'unclassified')).toBe(true);
    expect(levelOf('lra')).not.toBe('battery-backed');
  });
});

describe('an asserted conjunction a gate refuses whole is read as its conjuncts (a5 K2)', () => {
  const text = (mode: string, split = false) => `package B {
    part def P {
      attribute mode : String = "auto";
      attribute x : ScalarValues::Real;
      ${split ? `assert constraint c1 { x == 2.0 } assert constraint c2 { mode == "${mode}" }` : `assert constraint c { x == 2.0 and mode == "${mode}" }`}
    }
    part p : P;
    constraint k { p.x <= 3.0 }
    requirement def R { subject s : P; require constraint { s.x <= 3.0 } }
    requirement r : R { subject s = p; }
  }`;
  const load = async (t: string) => (await loadModelText(t, { library: 'full' })).model!;

  withZ3('files each conjunct as the axiom it would be written alone, and proves what the split twin proves', async (z3) => {
    const model = await load(text('auto'));
    const axioms = obligationsOf(model).filter((r) => r.role === 'axiom' && r.source === 'assert');
    expect(axioms.map((r) => [r.element.qualifiedName, r.expression, r.encodable === true])).toEqual([
      ['B::P::c#0', 'x == 2.0', true],
      ['B::P::c#1', 'mode == "auto"', false],
    ]);
    for (const m of [model, await load(text('auto', true))]) {
      const k = (await verifyModel(m, { engine: 'smt' })).results.find((r) => r.clause.qualifiedName === 'B::k');
      expect(k?.claim).toBe('proved');
    }
    const held = await checkConsistency(model, { backend: z3, withValues: true });
    expect(held.groups.map((g) => g.outcome)).toContain('consistent');
  });

  withZ3('reports a refused conjunct the check reads violated as the contradiction it is, on verify and consistency', async (z3) => {
    for (const split of [false, true]) {
      const model = await load(text('manual', split));
      const k = (await verifyModel(model, { engine: 'smt' })).results.find((r) => r.clause.qualifiedName === 'B::k');
      // Before K2 the split twin read `proved`, "assumptions satisfiable", beside the check's violated `mode == "manual"`.
      expect([k?.claim, k?.code], String(split)).toEqual(['inconclusive', 'verification/inconsistent-axioms']);
      expect(k?.detail).toContain('`mode == "manual"`');
      const set = await checkConsistency(model, { backend: z3, withValues: true });
      expect(set.groups.map((g) => g.outcome), String(split)).not.toContain('consistent');
    }
  });

  withZ3('does not blame a true refused conjunct for a false sibling that reads a released feature', async () => {
    const t = (split: boolean) => `package B {
      part def P {
        attribute mode : String = "auto";
        attribute y : ScalarValues::Real = 1.0;
        ${split ? 'assert constraint c1 { mode == "auto" } assert constraint c2 { y == 5.0 }' : 'assert constraint c { mode == "auto" and y == 5.0 }'}
      }
      part p : P;
      constraint k { p.y <= 6.0 }
    }`;
    const claims = [];
    for (const split of [false, true]) {
      const k = (await verifyModel(await load(t(split)), { engine: 'smt', free: ['B::P::y'] })).results.find((r) => r.clause.qualifiedName === 'B::k');
      expect(k?.detail ?? '', String(split)).not.toContain('`mode == "auto"`');
      claims.push(k?.claim);
    }
    expect(claims[0]).toBe(claims[1]);
  });
});

describe('the absent path is a first-class answer', () => {
  it('gives up on a module whose start never settles, inside its init budget', async () => {
    // The two CI hangs this file caused were a `resetZ3Cache()` + `loadZ3()`
    // re-init that never came back: `init()` starts Emscripten's WASM and its
    // thread pool, and a wedge there returns neither an answer nor an error, so
    // no case timeout fires and the worker stops answering (TODO.md "CI").
    // `withInitBudget` is the only thing between that and a job-limit wait; the
    // budget is 120 s, which no test may spend, so the fence is asserted on the
    // exported constant and on the sentence a budgeted timeout produces, and
    // the real start below still succeeds under the same wrapper.
    expect(INIT_BUDGET_MS, 'the init budget is a bound a runner can wait out').toBeLessThanOrEqual(120_000);
    expect(INIT_BUDGET_MS, 'the init budget leaves a real cold start room').toBeGreaterThan(60_000);
    const real = await loadZ3();
    expect(real.absent, 'a real start under the budget').toBe(false);
  });

  it('reports a reason, and throws nothing, under SYSPROSE_NO_Z3', async () => {
    const before = process.env.SYSPROSE_NO_Z3;
    process.env.SYSPROSE_NO_Z3 = '1';
    try {
      expect(z3Disabled()).toBe(true);
      const loaded = await loadZ3();
      expect(loaded.absent).toBe(true);
      if (!loaded.absent) return;
      expect(loaded.disabled).toBe(true);
      expect(loaded.reason).toContain('SYSPROSE_NO_Z3');
    } finally {
      if (before === undefined) delete process.env.SYSPROSE_NO_Z3;
      else process.env.SYSPROSE_NO_Z3 = before;
    }
  });

  it('reads the switch exactly as `src/api/verification.ts` does', () => {
    const before = process.env.SYSPROSE_NO_Z3;
    try {
      for (const [value, off] of [
        ['1', true],
        ['true', true],
        ['0', false],
        ['', false],
      ] as Array<[string, boolean]>) {
        process.env.SYSPROSE_NO_Z3 = value;
        expect(z3Disabled(), `SYSPROSE_NO_Z3=${JSON.stringify(value)}`).toBe(off);
      }
      delete process.env.SYSPROSE_NO_Z3;
      expect(z3Disabled()).toBe(false);
    } finally {
      if (before === undefined) delete process.env.SYSPROSE_NO_Z3;
      else process.env.SYSPROSE_NO_Z3 = before;
    }
  });

  it('reads z3’s own value renderings, including the ones that are not doubles', () => {
    expect(rationalToNumber('(/ 11.0 4.0)')).toBe(2.75);
    expect(rationalToNumber('(- 3.0)')).toBe(-3);
    expect(rationalToNumber('4')).toBe(4);
    expect(rationalToNumber('true')).toBe(true);
    // An algebraic number has no decimal reading, and `null` says so rather
    // than a rounded number a witness would then be printed with.
    expect(rationalToNumber('(root-obj (+ (^ x 2) (- 2)) 2)')).toBeNull();
  });
});

/**
 * The packaging rules, which no run-time assertion can reach.
 *
 * "The browser bundle does not carry the WASM" is a property of the config and
 * of how the import is written, and both are asserted as text — a build would
 * prove it too, but only on a machine where the optional dependency is present,
 * which is exactly the machine that cannot tell the difference.
 */
describe('the solver stays out of the browser build', () => {
  it('is an OPTIONAL dependency, never a plain one', () => {
    const pkg = JSON.parse(read('package.json')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    expect(pkg.optionalDependencies?.['z3-solver']).toBeDefined();
    expect(pkg.dependencies['z3-solver']).toBeUndefined();
    expect(pkg.devDependencies['z3-solver']).toBeUndefined();
  });

  it('is excluded by the bundler, in both the dev and the build path', () => {
    const config = read('vite.config.ts');
    expect(config).toMatch(/optimizeDeps:\s*\{\s*exclude:\s*\['z3-solver'\]\s*\}/);
    expect(config).toMatch(/external:\s*\['z3-solver'\]/);
  });

  it('is never imported statically anywhere in src/', () => {
    // A static `import … from 'z3-solver'` ANYWHERE in `src/` puts the package
    // into the module graph the bundler walks, whatever the config says — so
    // this walks the tree rather than the two files that happen to be new. The
    // bridge reaches it through a variable specifier; nothing else reaches it.
    const files = walk(resolve(process.cwd(), 'src'));
    expect(files.length, 'the walk found no sources at all').toBeGreaterThan(50);
    const mentions: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (!text.includes('z3-solver')) continue;
      mentions.push(file);
      // Anchored at the start of a line, so the bridge's own doc comment —
      // which QUOTES the import it refuses to write — is not a false positive.
      for (const forbidden of [
        /^\s*(?:import|export)\b[^\n]*\bfrom\s*['"]z3-solver['"]/m,
        /^\s*import\s*['"]z3-solver['"]/m,
        /\brequire\s*\(\s*['"]z3-solver['"]\s*\)/,
      ]) {
        expect(text, `${file} imports z3-solver statically (${String(forbidden)})`).not.toMatch(
          forbidden,
        );
      }
    }
    // …and the two places that name it at all do so behind a variable specifier.
    for (const file of mentions) {
      expect(readFileSync(file, 'utf8'), `${file} names z3-solver`).toContain(
        "const spec = 'z3-solver'",
      );
    }
    const bridge = read('src/semantics/smt/z3-bridge.ts');
    expect(bridge).toContain("const spec = 'z3-solver'");
    expect(bridge).toContain('@vite-ignore');
    expect(read('src/semantics/smt/encode.ts')).not.toContain('z3-solver');
  });

  it('fails the BUILD if a specifier ever survives into an emitted chunk', () => {
    // `external` alone points the wrong way for an import: it leaves a bare
    // `z3-solver` specifier in the chunk, which builds green and then breaks the
    // published page in a browser, silently. The guard is a build plugin, so
    // this asserts it is wired rather than re-running vite here.
    const config = read('vite.config.ts');
    expect(config).toContain('refuse-bundled-z3');
    expect(config).toMatch(/plugins:\s*\[[^\]]*refuseBundledZ3\(\)/);
    expect(config).toContain('generateBundle');
  });
});

describe('D5 — every hook and case that drives z3 outlasts the death guard', () => {
  it('names no hook or case that handed z3 a check under a timeout shorter than its budget plus the guard', (ctx) => {
    if (!backend) {
      expect(absentReason.length, 'no backend and no reason either').toBeGreaterThan(20);
      ctx.skip();
      return;
    }
    const { cases, hooks, caseCount, undeclared } = shortOnes();
    expect.soft(cases, 'these cases drive z3 under a timeout shorter than the budget they handed it plus the margin plus 5 s').toEqual([]);
    expect.soft(hooks, 'these hooks hand z3 a check under a timeout shorter than the budget plus the margin plus 5 s').toEqual([]);
    expect.soft(undeclared, 'these cases hand z3 a check without the wrapper, so under vitest’s 5 s default').toEqual([]);
    expect.soft(caseCount, 'no case was recorded: the record is broken').toBeGreaterThan(5);
  });
});

/** Every `.ts`/`.tsx` file under a directory, generated code included. */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}
