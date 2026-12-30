/**
 * `check-behaviour` — what a safety pattern may claim, and the four ways this
 * engine refuses to claim it (plan §3.8).
 *
 * THE MACHINE THE TRUTH IS KNOWN ON. `buildChain` is a straight line —
 * `A -a→ B -b→ C -c→ D` — plus an orphan `E` nothing reaches. Every pattern ×
 * scope answer over it is decidable by reading four state names in order, which
 * is the point: a corpus whose expected verdicts need a model checker to work
 * out cannot catch a model checker that is wrong. The two cases that look
 * identical and are not — `between B and E` (vacuous, because no segment ever
 * closes) and `after B until E` (fail, because a weak until needs no closing) —
 * are the pair that pins Dwyer's two readings apart.
 *
 * THE FOUR REFUSALS, each with a positive control beside it so none of them can
 * pass by refusing everything:
 *
 *  - a LIVENESS pattern is `inconclusive` over any walk that is not whole; over a
 *    whole one its lasso search still stands on the interpreter's product
 *    relation, so a `pass` needs every cut state's monitor state to survive every
 *    continuation, a `before`/`between` run that owes forever is refused, and so
 *    is a row the cut would make vacuous (U1–U6 below);
 *  - a bound hit is `inconclusive`, never `pass`, and a violation found under
 *    the same bound is still a `fail`;
 *  - an unsupported construct is `inconclusive` and the machine is not walked;
 *  - a vacuous property is `vacuous` ⇒ exit 2, with the flag and without it, and
 *    `--strict-vacuity` moves the CODE and not the exit status.
 *
 * AND THE SEMANTIC PROFILE, pinned field by field against the interpreter it
 * describes. `semantics.mc.reach.test.ts` pins that each field cites a symbol
 * that exists; this pins that each field's SENTENCE is true of a run — a
 * provenance that compiles is not the same as a reading that holds, and the
 * profile is printed under every verdict this command reaches.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Model, ModelFactory, type ElementId } from '@core/index';
import { runStateMachine } from '@semantics/index';
import { loadModelText } from '@text/load';
import { serializeModel } from '@text/serializer';
import { MALFORMED_PROPERTY_CODE, UNKNOWN_ATOM_CODE } from '../../src/semantics/mc/atoms';
import { diagnosticCode } from '@text/index';
import {
  COVER_REQUIRED_CODE,
  LIVENESS_CUT_SENTENCE,
  NOT_COVERED_CODE,
  PATTERNS,
  PROPERTY_PATTERN_CODES,
  RECOVERY_BUDGET_CODE,
  TRIGGER_NOT_OFFERED_CODE,
  WITNESS_NOT_REPLAYED_CODE,
  replayWitness,
  SCOPES,
  SEMANTICS_ADMITS,
  WALK_ADMITS,
  behaviourReport,
  checkProperty,
  coverRequiredRefusal,
  exitCodeOf,
  parsePropertyText,
  propertiesOf,
  traceLine,
  type BehaviourOptions,
  type BehaviourReport,
  type PropertyText,
} from '../../src/semantics/mc/patterns';
import {
  DWELL_SENTENCE,
  environmentSentence,
  SIMULATOR_SENTENCE,
} from '../../src/semantics/mc/publishable';
import {
  BEHAVIOUR_UNSUPPORTED_CODE,
  BOUND_EXHAUSTED_CODE,
  COMPLETION_LIVELOCK_CODE,
  COMPLETION_LIVELOCK_WITHHELD_CODE,
  GUARD_UNDETERMINED_CODE,
  exploreMachine,
  livelockWithheldSentence,
  machineAlphabet,
  reachReport,
  stateMachinesIn,
} from '../../src/semantics/mc/explore';
import * as exploreModule from '../../src/semantics/mc/explore';
import { MAX_COMPLETION } from '../../src/semantics/mc/config';
import { SEMANTIC_PROFILE } from '../../src/semantics/mc/profile';
import {
  ELEMENT_REQUIRED_LEAD,
  NO_DEFAULT_MACHINE,
  behaviourLines,
  behaviourMachineFor,
  libraryElementRefusal,
  propertyVerdictLines,
  textOf,
} from '../../src/semantics/mc/report-lines';
import { main as sysproseMain } from '../../scripts/sysprose';

/** `A -a→ B -b→ C -c→ D`, and an orphan `E` no run reaches. */
function buildChain(): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('Chain');
  const a = f.state('A', sm.id);
  const b = f.state('B', sm.id);
  const c = f.state('C', sm.id);
  const d = f.state('D', sm.id);
  f.state('E', sm.id);
  f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'a' });
  f.transition(b.id, c.id, { ownerId: sm.id, trigger: 'b' });
  f.transition(c.id, d.id, { ownerId: sm.id, trigger: 'c' });
  return { model: m, machineId: sm.id };
}

/** A property as a caller writes one, with the two provenance fields filled in. */
function prop(fields: Partial<PropertyText> & { pattern: string; scope: string }): PropertyText {
  return { source: 'flag', carrier: null, ...fields };
}

/**
 * `s0 -→ s1 -→ … -→ s<n-1>`, every transition trigger-less: the machine names no trigger, so its one
 * run is the chase from the opening and the interpreter ends it where the chase budget stops it.
 */
function completionChain(n: number): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('M');
  const states = Array.from({ length: n }, (_, i) => f.state(`s${i}`, sm.id));
  for (let i = 0; i + 1 < n; i++) f.transition(states[i].id, states[i + 1].id, { ownerId: sm.id });
  return { model: m, machineId: sm.id };
}

/**
 * 61 completion states, then a four-state ring back to `s60`, plus an unreachable `Z`: the ring's closing
 * step is the 65th completion step, one past the budget, and its target key is one the search already
 * admitted, so the unkeyed walk drops it after the `seen` test and takes no step at `c4`.
 */
function completionRing(): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('Deep');
  const states = Array.from({ length: 61 }, (_, i) => f.state(`s${i}`, sm.id));
  for (let i = 0; i + 1 < 61; i++) f.transition(states[i].id, states[i + 1].id, { ownerId: sm.id });
  const cycle = Array.from({ length: 4 }, (_, i) => f.state(`c${i + 1}`, sm.id));
  f.transition(states[60].id, cycle[0].id, { ownerId: sm.id });
  for (let i = 0; i + 1 < 4; i++) f.transition(cycle[i].id, cycle[i + 1].id, { ownerId: sm.id });
  f.transition(cycle[3].id, states[60].id, { ownerId: sm.id });
  f.state('Z', sm.id);
  return { model: m, machineId: sm.id };
}

/**
 * `A ⇄ B` on `e`, plus `A → C → D`: the loop keeps a `before`/`between` scope open with the property
 * still owed and never closes it, so the run owes forever without a finite close to violate the scope.
 */
function owedLoopMachine(): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('Between');
  const a = f.state('A', sm.id);
  const b = f.state('B', sm.id);
  const c = f.state('C', sm.id);
  const d = f.state('D', sm.id);
  f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'e' });
  f.transition(b.id, a.id, { ownerId: sm.id, trigger: 'e' });
  f.transition(a.id, c.id, { ownerId: sm.id, trigger: 'e' });
  f.transition(c.id, d.id, { ownerId: sm.id, trigger: 'e' });
  return { model: m, machineId: sm.id };
}

/**
 * One event branch opens `q` (which is also P), another is a 66-state completion chain whose keyed chase
 * the budget cuts. The graph therefore has an activated monitor state somewhere, while the CUT nodes are
 * ones the `after` scope never opened at — the boundary of `monitorSaturated`'s `existence/after` cell.
 */
function branchedAfterMachine(): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('Branch');
  const s0 = f.state('s0', sm.id);
  const q = f.state('q', sm.id);
  const chain = Array.from({ length: 66 }, (_, i) => f.state(`c${i}`, sm.id));
  f.transition(s0.id, q.id, { ownerId: sm.id, trigger: 'go' });
  f.transition(s0.id, chain[0].id, { ownerId: sm.id, trigger: 'work' });
  for (let i = 0; i + 1 < chain.length; i++) f.transition(chain[i].id, chain[i + 1].id, { ownerId: sm.id });
  return { model: m, machineId: sm.id };
}

describe('each safety pattern × scope, on a machine whose truth is known', () => {
  const { model, machineId } = buildChain();
  const claim = (fields: Partial<PropertyText> & { pattern: string; scope: string }) =>
    checkProperty(model, machineId, prop(fields)).claim;

  /**
   * EVERY SAFETY PATTERN × EVERY SCOPE, with the expected claim written out by
   * hand from the four state names.
   *
   * The cases below take the interesting cells one at a time and say WHY each
   * answer is what it is; this table says that no cell is missing. It was added
   * after a review found three defects living in cells nothing exercised — the
   * per-segment `count`/`sSeen` resets and the `pending` establishment were
   * reached through `absence` alone, so a `between` that mis-opened and a
   * `bounded-existence` that counted the wrong thing both survived a green run.
   * One `pass` and one `fail` per cell, because a pattern that answered `fail`
   * everywhere would satisfy a table of passes and vice versa.
   */
  it('answers every safety pattern over every scope, both ways', () => {
    const cells: Array<
      [string, string, Partial<PropertyText> & Record<string, string>, 'pass' | 'fail']
    > = [
      // `absence` — P never holds in the segment.
      ['absence', 'globally', { p: 'state E' }, 'pass'],
      ['absence', 'globally', { p: 'state D' }, 'fail'],
      ['absence', 'before', { p: 'state D', r: 'state C' }, 'pass'],
      ['absence', 'before', { p: 'state B', r: 'state C' }, 'fail'],
      ['absence', 'after', { p: 'state A', q: 'state B' }, 'pass'],
      ['absence', 'after', { p: 'state D', q: 'state B' }, 'fail'],
      ['absence', 'between', { p: 'state A', q: 'state B', r: 'state D' }, 'pass'],
      ['absence', 'between', { p: 'state C', q: 'state B', r: 'state D' }, 'fail'],
      ['absence', 'after-until', { p: 'state A', q: 'state B', r: 'state D' }, 'pass'],
      ['absence', 'after-until', { p: 'state C', q: 'state B', r: 'state D' }, 'fail'],
      // `universality` — P holds at EVERY observation of the segment. The
      // passing globally/before cells use an expression true everywhere,
      // because no state name on a chain holds at two observations.
      ['universality', 'globally', { p: '1 == 1' }, 'pass'],
      ['universality', 'globally', { p: 'state A' }, 'fail'],
      ['universality', 'before', { p: '1 == 1', r: 'state C' }, 'pass'],
      ['universality', 'before', { p: 'state A', r: 'state C' }, 'fail'],
      ['universality', 'after', { p: 'state D', q: 'state D' }, 'pass'],
      ['universality', 'after', { p: 'state B', q: 'state B' }, 'fail'],
      // `between C and D` is the one-observation segment {C}: the D closes the
      // segment before the pattern is tested there.
      ['universality', 'between', { p: 'state C', q: 'state C', r: 'state D' }, 'pass'],
      ['universality', 'between', { p: 'state B', q: 'state B', r: 'state D' }, 'fail'],
      ['universality', 'after-until', { p: 'state C', q: 'state C', r: 'state D' }, 'pass'],
      ['universality', 'after-until', { p: 'state B', q: 'state B', r: 'state D' }, 'fail'],
      // `bounded-existence` — the same segment, one occurrence, n on either
      // side of it.
      ['bounded-existence', 'globally', { p: 'state B', n: '1' }, 'pass'],
      ['bounded-existence', 'globally', { p: 'state B', n: '0' }, 'fail'],
      ['bounded-existence', 'before', { p: 'state B', r: 'state C', n: '1' }, 'pass'],
      ['bounded-existence', 'before', { p: 'state B', r: 'state C', n: '0' }, 'fail'],
      ['bounded-existence', 'after', { p: 'state D', q: 'state B', n: '1' }, 'pass'],
      ['bounded-existence', 'after', { p: 'state D', q: 'state B', n: '0' }, 'fail'],
      ['bounded-existence', 'between', { p: 'state C', q: 'state B', r: 'state D', n: '1' }, 'pass'],
      ['bounded-existence', 'between', { p: 'state C', q: 'state B', r: 'state D', n: '0' }, 'fail'],
      ['bounded-existence', 'after-until', { p: 'state C', q: 'state B', r: 'state D', n: '1' }, 'pass'],
      ['bounded-existence', 'after-until', { p: 'state C', q: 'state B', r: 'state D', n: '0' }, 'fail'],
      // `precedence` — S before P, inside the segment. The failing `between`
      // and `after-until` cells use the orphan `E` as an S that never holds.
      ['precedence', 'globally', { p: 'state D', s: 'state B' }, 'pass'],
      ['precedence', 'globally', { p: 'state B', s: 'state D' }, 'fail'],
      ['precedence', 'before', { p: 'state B', s: 'state A', r: 'state C' }, 'pass'],
      ['precedence', 'before', { p: 'state B', s: 'state C', r: 'state C' }, 'fail'],
      ['precedence', 'after', { p: 'state D', s: 'state C', q: 'state B' }, 'pass'],
      ['precedence', 'after', { p: 'state C', s: 'state D', q: 'state B' }, 'fail'],
      ['precedence', 'between', { p: 'state C', s: 'state B', q: 'state B', r: 'state D' }, 'pass'],
      ['precedence', 'between', { p: 'state C', s: 'state E', q: 'state B', r: 'state D' }, 'fail'],
      ['precedence', 'after-until', { p: 'state C', s: 'state B', q: 'state B', r: 'state D' }, 'pass'],
      ['precedence', 'after-until', { p: 'state C', s: 'state E', q: 'state B', r: 'state D' }, 'fail'],
    ];
    // Every safety cell is present: a pattern or a scope cannot be added to the
    // catalogue and left with no row here.
    const covered = new Set(cells.map(([pattern, scope]) => `${pattern}/${scope}`));
    for (const pattern of PATTERNS.filter((x) => x.kind === 'safety')) {
      for (const scope of SCOPES) {
        expect(covered, `${pattern.name} × ${scope.name} has no case`).toContain(
          `${pattern.name}/${scope.name}`,
        );
      }
    }
    for (const [pattern, scope, fields, expected] of cells) {
      expect(claim({ pattern, scope, ...fields }), `${pattern} × ${scope} ${JSON.stringify(fields)}`).toBe(
        expected,
      );
    }
  });

  it('opens no `between` or `after … until` segment where the CLOSING atom holds too', () => {
    // DWYER'S `Q & !R` CONJUNCT. `between` is `[]((Q & !R & <>R) -> (!P U R))`
    // and `after … until` is `[]((Q & !R) -> (!P W R))`: an observation where
    // the opening and closing atoms hold TOGETHER opens nothing, because there
    // is nothing between a Q and an R that are the same observation. It is not
    // a corner case in a model — a composite state and the substate its entry
    // cascades into hold together at every observation, and so do a trigger and
    // the state it lands in, which is the shape below.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Cycle');
    const start = f.state('Start', sm.id);
    const safe = f.state('Safe', sm.id);
    const fire = f.state('Fire', sm.id);
    f.transition(start.id, safe.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(safe.id, fire.id, { ownerId: sm.id, trigger: 'x' });
    f.transition(fire.id, safe.id, { ownerId: sm.id, trigger: 'arm' });
    for (const scope of ['between', 'after-until'] as const) {
      // `trigger arm` holds only at an observation whose leaf is `Safe`, so Q
      // never holds without R. Under the conjunct the property opens on
      // nothing and is VACUOUS; without it the engine opened a segment, ran
      // into `Fire`, and printed a `fail` with a witness whose own `holds`
      // column showed q and r together at the opening observation.
      const v = checkProperty(
        m,
        sm.id,
        prop({ pattern: 'absence', scope, p: 'state Fire', q: 'trigger arm', r: 'state Safe' }),
      );
      expect(v.claim, `${scope} must not open where R holds`).toBe('vacuous');
      expect(v.witness).toEqual([]);
      // The positive control, one atom apart: a Q that does NOT coincide with
      // the R opens the segment and the same machine is decided.
      expect(
        checkProperty(
          m,
          sm.id,
          prop({ pattern: 'absence', scope, p: 'state Fire', q: 'state Start', r: 'state Safe' }),
        ).claim,
      ).toBe('pass');
      expect(
        checkProperty(
          m,
          sm.id,
          prop({ pattern: 'absence', scope, p: 'state Safe', q: 'state Start', r: 'state Fire' }),
        ).claim,
      ).toBe('fail');
    }
  });

  it('decides `absence` over all five scopes', () => {
    // globally: `D` is entered on the one run this machine has; `E` is not.
    expect(claim({ pattern: 'absence', scope: 'globally', p: 'state D' })).toBe('fail');
    expect(claim({ pattern: 'absence', scope: 'globally', p: 'state E' })).toBe('pass');
    // before C: `B` is entered before it and `D` after it. The C observation
    // itself closes the scope, so a P there would not count — `!P U R` asks for
    // P false STRICTLY before the first R.
    expect(claim({ pattern: 'absence', scope: 'before', p: 'state B', r: 'state C' })).toBe('fail');
    expect(claim({ pattern: 'absence', scope: 'before', p: 'state D', r: 'state C' })).toBe('pass');
    // after B: the scope is inclusive of the Q observation, so `B` itself is in it.
    expect(claim({ pattern: 'absence', scope: 'after', p: 'state D', q: 'state B' })).toBe('fail');
    expect(claim({ pattern: 'absence', scope: 'after', p: 'state A', q: 'state B' })).toBe('pass');
    // between B and D: `C` sits inside that segment, `A` before it.
    expect(
      claim({ pattern: 'absence', scope: 'between', p: 'state C', q: 'state B', r: 'state D' }),
    ).toBe('fail');
    expect(
      claim({ pattern: 'absence', scope: 'between', p: 'state A', q: 'state B', r: 'state D' }),
    ).toBe('pass');
    // after B until D: the same two, and the same answers — the scopes differ
    // only on a run whose closing atom never arrives (the case below).
    expect(
      claim({ pattern: 'absence', scope: 'after-until', p: 'state C', q: 'state B', r: 'state D' }),
    ).toBe('fail');
    expect(
      claim({ pattern: 'absence', scope: 'after-until', p: 'state A', q: 'state B', r: 'state D' }),
    ).toBe('pass');
  });

  it('splits `between` from `after … until` on a segment that never closes', () => {
    // THE PAIR THAT PINS DWYER'S TWO READINGS APART, and the reason `between`
    // carries a `pending` state at all. `E` is reached by no run, so the segment
    // opened at `B` never closes. `between Q and R` speaks only about segments
    // that CLOSE — `[]((Q & !R & <>R) -> (!P U R))` — so there is nothing it
    // says here and the answer is vacuous. `after Q until R` is a WEAK until,
    // so the same trace is a violation.
    const between = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'between', p: 'state C', q: 'state B', r: 'state E' }),
    );
    const until = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'after-until', p: 'state C', q: 'state B', r: 'state E' }),
    );
    expect(between.claim).toBe('vacuous');
    expect(until.claim).toBe('fail');
    expect(until.witness.map((w) => w.leaf?.name)).toEqual(['A', 'B', 'C']);
  });

  it('reads `before R` as EMPTY when the opening configuration is the R', () => {
    // `<>R -> (!P U R)` is satisfied at position 0 when R holds there, and it
    // is satisfied NON-vacuously — the antecedent `<>R` held. So the answer is
    // a pass over an empty segment, not a vacuity, and certainly not a
    // violation from checking P after the R that ended the scope.
    const v = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'before', p: 'state B', r: 'state A' }),
    );
    expect(v.claim).toBe('pass');
    expect(v.activated).toBe(true);
  });

  it('decides `universality`, and reads a configuration nobody left as a violation', () => {
    // After D — the last configuration — `D` holds everywhere, and after B it
    // does not.
    expect(claim({ pattern: 'universality', scope: 'after', p: 'state D', q: 'state D' })).toBe(
      'pass',
    );
    expect(claim({ pattern: 'universality', scope: 'after', p: 'state D', q: 'state B' })).toBe(
      'fail',
    );
    expect(claim({ pattern: 'universality', scope: 'globally', p: 'state A' })).toBe('fail');
  });

  it('decides `bounded-existence`, and counts occurrences rather than states', () => {
    expect(claim({ pattern: 'bounded-existence', scope: 'globally', p: 'state B', n: '1' })).toBe(
      'pass',
    );
    expect(claim({ pattern: 'bounded-existence', scope: 'globally', p: 'state B', n: '0' })).toBe(
      'fail',
    );
    // The witness stops at the occurrence that breaks the bound, not at the end
    // of the run: a bad prefix is a prefix.
    const over = checkProperty(
      model,
      machineId,
      prop({ pattern: 'bounded-existence', scope: 'globally', p: 'state B', n: '0' }),
    );
    expect(over.witness.map((w) => w.leaf?.name)).toEqual(['A', 'B']);
  });

  it('counts an occurrence of P once, however many configurations it spans', () => {
    // OCCURRENCES, NOT CONFIGURATIONS, and on this machine the two numbers
    // differ. `Busy` is composite, so entering it puts BOTH it and the substate
    // its entry cascades into on the active stack, and `state Busy` then holds
    // at every observation until the machine leaves it — which it never does.
    // Dwyer's at-most-N formula counts the maximal intervals in which P holds,
    // so a machine that enters `Busy` exactly once satisfies "at most once".
    // Counting each configuration instead refuted it, with a `verification/
    // refuted` witness whose two steps are one uninterrupted stay.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Job');
    const idle = f.state('idle', sm.id);
    const busy = f.state('Busy', sm.id);
    const s1 = f.state('s1', busy.id);
    const s2 = f.state('s2', busy.id);
    f.transition(idle.id, busy.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(s1.id, s2.id, { ownerId: busy.id, trigger: 'tick' });
    const once = checkProperty(
      m,
      sm.id,
      prop({ pattern: 'bounded-existence', scope: 'globally', p: 'state Busy', n: '1' }),
    );
    expect(once.claim, '`Busy` is entered once and never left').toBe('pass');
    expect(once.witness).toEqual([]);
    // Ground truth that `Busy` really does hold at more than one observation —
    // otherwise the case above would pass for the wrong reason. `state X` reads
    // the whole active STACK, so from the first `Busy` onwards it holds
    // everywhere, and the machine never leaves it.
    expect(
      checkProperty(
        m,
        sm.id,
        prop({ pattern: 'universality', scope: 'after', p: 'state Busy', q: 'state Busy' }),
      ).claim,
    ).toBe('pass');
    expect(m.get(runStateMachine(m, sm.id, ['go', 'tick']).finalState!)?.declaredName).toBe('s2');

    // THE POSITIVE CONTROL, so "count the edges" cannot become "count nothing":
    // a P that is left and re-entered occurs twice, and `n = 1` is refuted.
    const b = new Model();
    const bf = new ModelFactory(b);
    const blink = bf.stateDef('Blink');
    const on = bf.state('on', blink.id);
    const off = bf.state('off', blink.id);
    bf.transition(on.id, off.id, { ownerId: blink.id, trigger: 'x' });
    bf.transition(off.id, on.id, { ownerId: blink.id, trigger: 'y' });
    expect(
      checkProperty(b, blink.id, prop({ pattern: 'bounded-existence', scope: 'globally', p: 'state on', n: '1' }))
        .claim,
    ).toBe('fail');
    expect(
      checkProperty(b, blink.id, prop({ pattern: 'bounded-existence', scope: 'globally', p: 'state on', n: '9' }))
        .claim,
    ).toBe('fail');
  });

  it('decides `precedence`, and allows S and P at the same observation', () => {
    expect(claim({ pattern: 'precedence', scope: 'globally', p: 'state D', s: 'state B' })).toBe(
      'pass',
    );
    expect(claim({ pattern: 'precedence', scope: 'globally', p: 'state B', s: 'state D' })).toBe(
      'fail',
    );
    // `!P U S` asks P to be false strictly before the first S, so S and P
    // holding together is not a violation — here of one state against itself.
    expect(claim({ pattern: 'precedence', scope: 'globally', p: 'state B', s: 'state B' })).toBe(
      'pass',
    );
  });

  it('reads all five atom spellings, and refuses a sixth', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Atoms');
    const idle = f.state('idle', sm.id);
    const busy = f.state('busy', sm.id);
    const t = f.transition(idle.id, busy.id, { ownerId: sm.id, trigger: 'go' });
    m.update(t.id, { declaredName: 'starting' });
    const one = (p: string) =>
      checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p })).claim;
    expect(one('state busy')).toBe('fail');
    expect(one('node busy')).toBe('fail');
    expect(one('trigger go')).toBe('fail');
    expect(one('fires starting')).toBe('fail');
    // An expression, read by the same parser the guards are read with. Nothing
    // in this machine's store is named `busy`, so the interesting expression is
    // one over a literal.
    expect(one('1 == 1')).toBe('fail');
    expect(one('1 == 2')).toBe('pass');
  });
});

describe('the three sentences this engine refuses to produce', () => {
  it('keeps a liveness pattern inconclusive wherever its walk is not whole — never a bare pass', () => {
    // A bad-prefix search returns no bad prefix for `existence` or `response` on
    // any graph, so "found nothing" must never become the strongest verdict. The
    // lasso search decides it ONLY over a graph the walk saw whole; here the
    // walk is cut at two configurations, so both stay inconclusive, under the
    // behaviour lane's own code, with no flag that lowers them. A whole walk is
    // still not enough by itself: over it the fence layer also refuses a cut
    // state a continuation can still violate, a `before`/`between` run that owes
    // forever, and a row the cut would make vacuous (U1–U6).
    const { model, machineId } = buildChain();
    for (const pattern of PATTERNS.filter((p) => p.kind === 'liveness')) {
      const v = checkProperty(
        model,
        machineId,
        prop({ pattern: pattern.name, scope: 'globally', p: 'state B', s: 'state D' }),
        { maxConfigs: 2 },
      );
      expect(v.claim, `${pattern.name} must not be decided on a cut walk`).toBe('inconclusive');
      expect(v.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
      expect(v.code).not.toBe('verification/unsupported-construct');
      expect(v.detail).toContain('liveness not checked in-process');
      expect(v.detail).toContain('fairness');
      expect(v.patternClass).toBe('liveness');
      expect(v.witness).toEqual([]);
      expect(v.exhaustive).toBe(false);
    }
  });

  it('never passes on a partial walk, and still refutes on one', () => {
    const { model, machineId } = buildChain();
    // A bound that stops the walk before `D`: no bad prefix was found, and the
    // absence of one in part of a graph is not the absence of one.
    const bounded = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'globally', p: 'state D' }),
      { maxConfigs: 2 },
    );
    expect(bounded.claim).toBe('inconclusive');
    expect(bounded.code).toBe(BOUND_EXHAUSTED_CODE);
    expect(bounded.exhaustive).toBe(false);
    expect(bounded.witness).toEqual([]);
    expect(bounded.detail).toContain('not the absence of one');
    // The asymmetry: a violation INSIDE the same bound is still a violation,
    // because the witness is a run this semantics admits. A bound can hide a
    // violation and can never invent one.
    const refuted = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'globally', p: 'state B' }),
      { maxConfigs: 1 },
    );
    expect(refuted.claim).toBe('fail');
    expect(refuted.exhaustive).toBe(false);
    expect(refuted.witness.map((w) => w.leaf?.name)).toEqual(['A', 'B']);
    // And the unbounded run of the same question passes nothing it should not.
    expect(
      checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state D' }))
        .claim,
    ).toBe('fail');
  });

  it('never walks a machine the explorer refuses, and never passes one', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Parallel');
    m.update(sm.id, { attrs: { parallel: true } });
    f.attribute('n', sm.id, { type: 'Integer', value: 0 });
    const r1 = f.state('R1', sm.id);
    const r2 = f.state('R2', sm.id);
    const a1 = f.state('a1', r1.id);
    const a2 = f.state('a2', r1.id);
    const b1 = f.state('b1', r2.id);
    const b2 = f.state('b2', r2.id);
    // The regions are coupled through `n` (one writes it, the other reads it): more than four: the explorer refuses, the interpreter runs
    f.transition(a1.id, a2.id, { ownerId: r1.id, trigger: 'go', effect: 'n = 1' });
    f.transition(b1.id, b2.id, { ownerId: r2.id, trigger: 'go', guard: 'n == 1' });
    // three more readers: five coupled regions are more than the explorer takes every order of
    for (const r of ['R3', 'R4', 'R5']) {
      const reg = f.state(r, sm.id);
      const x = f.state(`${r}a`, reg.id);
      const y = f.state(`${r}b`, reg.id);
      f.transition(x.id, y.id, { ownerId: reg.id, trigger: 'go', guard: 'n == 1' });
    }
    expect(exploreMachine(m, sm.id).unsupported.map((u) => u.construct)).toEqual([
      'parallel-regions',
    ]);
    const v = checkProperty(
      m,
      sm.id,
      prop({ pattern: 'absence', scope: 'globally', p: 'state a2' }),
    );
    expect(v.claim).toBe('inconclusive');
    expect(v.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
    expect(v.exhaustive).toBe(false);
    expect(v.unsupported).toHaveLength(1);
    // `a2` IS entered by a run of the interpreter, so a walk that had gone ahead
    // anyway would have refuted this property. The refusal is not a shortcut
    // around a hard answer; it is a refusal to answer under semantics the
    // report says it does not implement.
    expect(runStateMachine(m, sm.id, ['go']).activeStates).toHaveLength(5);
  });
});

describe('a witness is a run this semantics admits, and never one it does not', () => {
  it('does not cross the priority rule to reach a violation', () => {
    // `inner`'s self-loop on `go` always wins over `Outer -> Sink`, so `Sink`
    // is entered by no run of this semantics at all — `reach` reports it
    // unreachable, and the interpreter never leaves `Outer`. A search that
    // branched on every enabled transition rather than on the innermost level
    // would reach `Sink` and print a "witness" the model does not admit, which
    // is the one way this command could refute a property that holds.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Beaten');
    const outer = f.state('Outer', sm.id);
    const inner = f.state('inner', outer.id);
    const sink = f.state('Sink', sm.id);
    f.transition(inner.id, inner.id, { ownerId: outer.id, trigger: 'go' });
    f.transition(outer.id, sink.id, { ownerId: sm.id, trigger: 'go' });

    // GROUND TRUTH from the interpreter: every `go` sequence up to length 6
    // stays inside `Outer`.
    for (let n = 0; n <= 6; n++) {
      const run = runStateMachine(m, sm.id, Array.from({ length: n }, () => 'go'));
      const seen = new Set(run.visited.map((v) => m.get(v)?.declaredName));
      expect([...seen].sort()).toEqual(['Outer', 'inner']);
    }
    const v = checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p: 'state Sink' }));
    expect(v.claim, 'a witness was drawn from a configuration no run enters').toBe('pass');
    expect(v.witness).toEqual([]);
    // The positive control: the state the runs DO enter is refuted.
    expect(
      checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p: 'state inner' }))
        .claim,
    ).toBe('fail');
  });

  it('does not refute a property over a composite the run has left (docs/06 §8.10)', async () => {
    // `Idle -go-> C0`, `C0 { a -x-> b; b -back-> Idle }`. The step out of `C0`
    // used to exit `b` alone and leave `[C0, Idle]`, so `state C0` held at
    // `Idle`: the absence of `C0` from `back` to the next `go` was refuted
    // (`verification/refuted`, exit 1) by a run that ended at `Idle`, where the
    // step that exits `C0` holds it.
    const text =
      'package Lca1 { state def M { state Idle;\n' +
      '  state C0 { state a; state b; transition ab first a accept x then b; transition bk first b accept back then Idle; }\n' +
      '  transition go first Idle accept go then C0; } }\n';
    const model = (await loadModelText(text, { fileName: 'lca1.sysml', library: 'none' })).model!;
    const machineId = stateMachinesIn(model)[0].id;
    const until = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'after-until', p: 'state C0', q: 'trigger back', r: 'trigger go' }),
    );
    expect(until.claim).toBe('pass');
    expect(until.witness).toEqual([]);
    // From `back` on with no end, `C0` does hold again — on the run that takes
    // `go` back into it, and only there: the witness ends on that entry, and
    // the interpreter takes it.
    const after = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'after', p: 'state C0', q: 'trigger back' }));
    expect(after.claim).toBe('fail');
    expect(after.witness.map((s) => s.event)).toEqual(['-', 'go', 'x', 'back', 'go']);
    expect(after.witness[3].stack.map((s) => s.name)).toEqual(['Idle']);
    expect(replayWitness(model, machineId, after.witness, MAX_COMPLETION).replays).toBe(true);

    // The terminal says the same, with the exit codes a pipeline branches on.
    const dir = mkdtempSync(join(tmpdir(), 'lca1-'));
    try {
      const file = join(dir, 'lca1.sysml');
      writeFileSync(file, text);
      const cli = (pattern: string) => behaviourCli(['check-behaviour', '--element', 'Lca1::M', '--pattern', pattern, file]);
      const held = await cli('pattern=absence, scope=after-until, p=state C0, q=trigger back, r=trigger go');
      expect(held.code, held.stdout).toBe(0);
      expect(held.stdout).toContain('PASS');
      const refuted = await cli('pattern=absence, scope=after, p=state C0, q=trigger back');
      expect(refuted.code, refuted.stdout).toBe(1);
      expect(refuted.stdout).toMatch(/4 {2}on `go` go \(Idle -> C0\) on `go` → Lca1::M::C0::a {2}\[holds p\]/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('replays a witness through a step that enters the states holding its target (docs/06 §8.10)', async () => {
    // A step into a nested state enters its composite first, so the
    // interpreter's `visited` has the composite before the target. The replay
    // took a fire's entries to start at its target, read the composite as a
    // departure, and withheld every such witness as not replayed (exit 2),
    // saying the interpreter entered no state: a correct FAIL or COVERED lost.
    const machines: Array<{ text: string; el: string; p: string; events: string[] }> = [
      {
        // into a nested state from outside
        text:
          'package Dive1 { state def M { state Idle; state C1 { state p; state q; transition pq first p accept x then q; }\n' +
          '  transition dive first Idle accept dive then C1::q; transition go first Idle accept go then C1; } }\n',
        el: 'Dive1::M',
        p: 'state q',
        events: ['-', 'dive'],
      },
      {
        // from a composite to its own substate
        text: 'package Pick1 { state def M { state C0 { state a; state b; } transition pick first C0 accept pick then C0::b; } }\n',
        el: 'Pick1::M',
        p: 'state b',
        events: ['-', 'pick'],
      },
      {
        // from a substate of one composite to a substate of another
        text:
          'package Cz { state def M { state Idle;\n' +
          '  state A { state a1; state a2; state a3; transition x first a1 accept x then a2; }\n' +
          '  state B { state b1; state b2; }\n' +
          '  transition go first Idle accept go then A; transition cross first A::a2 accept cross then B::b2; } }\n',
        el: 'Cz::M',
        p: 'state b2',
        events: ['-', 'go', 'x', 'cross'],
      },
    ];
    for (const c of machines) {
      const model = (await loadModelText(c.text, { fileName: `${c.el}.sysml`, library: 'none' })).model!;
      const machineId = stateMachinesIn(model)[0].id;
      const absent = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: c.p }));
      expect(absent.claim, c.el).toBe('fail');
      expect(absent.code, c.el).not.toBe(WITNESS_NOT_REPLAYED_CODE);
      expect(absent.witness.map((s) => s.event), c.el).toEqual(c.events);
      expect(replayWitness(model, machineId, absent.witness, MAX_COMPLETION), c.el).toMatchObject({ replays: true });
      const cover = checkProperty(model, machineId, prop({ pattern: 'cover', scope: 'globally', p: c.p }));
      expect(cover.claim, c.el).toBe('covered');
      expect(replayWitness(model, machineId, cover.witness, MAX_COMPLETION).replays, c.el).toBe(true);
    }
  });

  it('decides a machine with no composite whose step targets a node written inside a state as the interpreter runs it', async () => {
    // `then b::inner` into `state b { action inner; }`. The step enters `b`
    // and then `inner`; the interpreter's flat path entered `inner` alone, so
    // `b`'s own `x` was never offered there, while the walk stood at `[b,
    // inner]` and took it: absence of `state c` was refuted by a witness the
    // interpreter did not take. Such a machine now runs on the path that
    // drives the step relation (`needsHierarchical`).
    const nd1 =
      'package Nd1 { state def M { state a; state b { action inner; } state c;\n' +
      '  transition t1 first a accept go then b::inner; transition t3 first b accept x then c; } }\n';
    const model = (await loadModelText(nd1, { fileName: 'nd1.sysml', library: 'none' })).model!;
    const machineId = stateMachinesIn(model)[0].id;
    for (const p of ['state b', 'state c']) {
      const v = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p }));
      expect(v.claim, p).toBe('fail');
      expect(replayWitness(model, machineId, v.witness, MAX_COMPLETION).replays, p).toBe(true);
    }
    expect(model.get(runStateMachine(model, machineId, ['go', 'x']).finalState!)?.declaredName).toBe('c');

    // With a trigger-less `first S then Idle`, the step into `S::work` settles
    // back at `Idle`, so `Z` is entered only by an `e` that comes before that
    // step, and the standard does not say that none does (KerML 9.2.11.1). A
    // run takes the step first.
    const flat =
      'package FlatAct { state def M { state Idle; state S { action work; } state Z;\n' +
      '  transition go first Idle accept go then S::work; transition settle first S then Idle;\n' +
      '  transition ez first S::work accept e then Z; } }\n';
    const fm = (await loadModelText(flat, { fileName: 'flat-act.sysml', library: 'none' })).model!;
    const fId = stateMachinesIn(fm)[0].id;
    expect(checkProperty(fm, fId, prop({ pattern: 'absence', scope: 'globally', p: 'state Z' })).claim).toBe('inconclusive');
    const run = runStateMachine(fm, fId, ['go', 'e']);
    expect(run.visited.map((id) => fm.get(id)?.declaredName)).toEqual(['Idle', 'S', 'work', 'Idle']);
    expect(fm.get(run.finalState!)?.declaredName).toBe('Idle');
  });
});

/**
 * The chase budget is part of the semantics (plan O1, C1 and H2). The
 * interpreter chases trigger-less transitions for 64 steps after an event and
 * then takes the next event wherever the chase stopped; a search that did not
 * model it passed absences the interpreter breaks, and — the violation test
 * sitting before the budget gate — covered a state no run enters. Every case
 * is checked against `runStateMachine` itself, and every witness is replayed
 * through it independently of the replay the engine does.
 */
describe('the chase budget, in the search, and every witness replayed through the interpreter', () => {
  async function load(text: string): Promise<{ model: Model; machineId: ElementId; id: (n: string) => ElementId }> {
    const model = (await loadModelText(text, { fileName: 'budget.sysml', library: 'none' })).model!;
    const machineId = stateMachinesIn(model)[0].id;
    const id = (n: string) => model.all().find((e) => e.declaredName === n)!.id;
    return { model, machineId, id };
  }
  /** `s0 -go-> c1 → … → c70` on completion; with `withEscape`, `s0 -jump-> c30` and `c65 accept e then z`. */
  function chain(withEscape: boolean): string {
    const states = ['s0', ...Array.from({ length: 70 }, (_, i) => `c${i + 1}`), ...(withEscape ? ['z'] : [])];
    const lines = states.map((s) => `state ${s};`);
    lines.push('transition go first s0 accept go then c1;');
    if (withEscape) lines.push('transition jump first s0 accept jump then c30;');
    for (let i = 1; i < 70; i++) lines.push(`transition t${i} first c${i} then c${i + 1};`);
    if (withEscape) lines.push('transition esc first c65 accept e then z;');
    return `package Chain { state def M { ${lines.join(' ')} } }`;
  }
  /**
   * The witness, replayed here and not through the engine's own replay: the
   * events into the interpreter, the tie-break the witness's way, and every
   * fired transition compared with the trace.
   */
  function replaysIndependently(model: Model, machineId: ElementId, witness: readonly { event: string; transition: { id: ElementId } | null }[]): boolean {
    const steps = witness.slice(1);
    const run = runStateMachine(
      model,
      machineId,
      steps.filter((s) => s.event !== '').map((s) => s.event),
      { follow: steps.map((s) => s.transition!.id) },
    );
    return steps.every((s, i) => run.fired[i]?.transitionId === s.transition!.id && run.fired[i].trigger === s.event);
  }
  const LIVE_TWO = `package LiveTwo {
    state def M {
      state s0; state a; state b; state c;
      transition go first s0 accept go then a;
      transition ab first a then b;
      transition ba first b then a;
      transition ac first a accept e then c;
    }
  }`;

  it('livelock-two: `state c` is neither refuted nor covered: only an event between two steps without one leads there', async () => {
    const { model, machineId, id } = await load(LIVE_TWO);
    expect(runStateMachine(model, machineId, ['go', 'e']).finalState).toBe(id('c'));
    const absence = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state c' }));
    const cover = checkProperty(model, machineId, prop({ pattern: 'cover', scope: 'globally', p: 'state c' }));
    for (const v of [absence, cover]) {
      expect(v).toMatchObject({ claim: 'inconclusive', exhaustive: false, witness: [] });
      expect(v.detail).toContain('only by an event that comes between two steps that need none');
    }
    expect(checkProperty(model, machineId, prop({ pattern: 'cover', scope: 'globally', p: 'state b' })).claim).toBe('covered');
  });

  it('longchain: absence(z) is not told: a run goes on past c65 to the end of the chase, and an event may come on the way', async () => {
    const { model, machineId, id } = await load(chain(true));
    const r = behaviourReport(model, { machineId, pattern: 'pattern=absence, scope=globally, p=state z' });
    expect(r.properties[0].claim).toBe('inconclusive');
    expect(r.exitCode).toBe(2);
    expect(runStateMachine(model, machineId, ['go', 'e']).finalState).toBe(id('c70'));
  });

  it('chain65: `cover state c66` is covered, as c70 is, on a witness that replays', async () => {
    const { model, machineId } = await load(chain(false));
    for (const opts of [{}, { maxCompletion: 64 }]) {
      for (const p of ['state c65', 'state c66', 'state c70']) {
        const v = checkProperty(model, machineId, prop({ pattern: 'cover', scope: 'globally', p }), opts);
        expect(v.claim, p).toBe('covered');
        expect(replaysIndependently(model, machineId, v.witness), p).toBe(true);
        expect(replayWitness(model, machineId, v.witness, v.bounds.maxCompletion).replays, p).toBe(true);
      }
    }
  });

  it('H2: a violation past the budget the caller gave is found, on a run that replays without it', async () => {
    // No trigger, so the walk carries no position, and it finishes: `x` is
    // first found one step from `s0`. The product search reaches `x` ALSO at
    // the end of the detour through `a1 … a5`, with the `after a3` scope open —
    // as the sixth completion step of a chase the budget (5 here) stops at
    // `a5`, so no run gets to `x` after `a3`. The violation test used to come
    // before the budget gate, and printed `fail` with the witness
    // `s0 a1 a2 a3 a4 a5 x` on it. That run is one of the machine all the
    // same: only the budget keeps the interpreter from it.
    const { model, machineId, id } = await load(`package Ladder {
      state def M {
        state s0; state a1; state a2; state a3; state a4; state a5; state x; state y;
        transition t1 first s0 then a1;
        transition s0 then x;
        transition a1 then a2;
        transition a2 then a3;
        transition a3 then a4;
        transition a4 then a5;
        transition a5 then x;
        transition x then y;
      }
    }`);
    expect(exploreMachine(model, machineId, { maxCompletion: 5 }).chaseKeyed).toBe(false);
    const v = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'after', q: 'state a3', p: 'state x' }),
      { maxCompletion: 5 },
    );
    // The interpreter's own word on it: the chase from `s0` stops at `a5` when
    // it takes the detour, and `x` is entered only by the other branch, before
    // `a3` opens anything.
    const detour = runStateMachine(model, machineId, [], { maxCompletion: 5, follow: [id('t1')] });
    expect(detour.finalState).toBe(id('a5'));
    // Nothing in the text stops there, so the pass this once was is wrong of the machine.
    expect(v.claim).toBe('fail');
    expect(v.boundHit).toBe('none');
    expect(v.bounds.maxCompletion).toBe(6);
    expect(v.witness.map((s) => s.leaf?.name)).toEqual(['s0', 'a1', 'a2', 'a3', 'a4', 'a5', 'x']);
    expect(replaysIndependently(model, machineId, v.witness)).toBe(true);
  });

  it('replayWitness: a run the interpreter does not take is caught, at the step it parts', async () => {
    const { model, machineId, id } = await load(LIVE_TWO);
    const good = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state b' })).witness;
    // Forged: `e` taken at `a` right after `go`, while `ab` is due — the run
    // the walk took before the budget was modelled the other way round.
    const forged = [good[0], good[1], { ...good[2], event: 'e', transition: { ...good[2].transition!, id: id('ac') } }];
    const caught = replayWitness(model, machineId, forged, MAX_COMPLETION);
    expect(caught.replays).toBe(false);
    expect(caught.step).toBe(2);
    expect(caught.reason).toContain('as a completion');
    // A witness that opens somewhere else is caught at the opening.
    const elsewhere = [{ ...good[0], leaf: { id: id('c'), name: 'c', qualifiedName: 'LiveTwo::M::c' } }];
    expect(replayWitness(model, machineId, elsewhere, MAX_COMPLETION).step).toBe(0);
  });

  it('replayWitness: the second branch of a choice replays — the one choice the profile leaves open', async () => {
    const { model, machineId } = await load(`package ChoicePlain {
      state def M {
        state a; state b; state c; state d;
        transition ab first a then b;
        transition ac first a then c;
        transition bd first b accept e then d;
      }
    }`);
    const v = checkProperty(model, machineId, prop({ pattern: 'cover', scope: 'globally', p: 'state c' }));
    expect(v.claim).toBe('covered');
    // The simulator takes `ab`; the witness takes `ac`, and replays.
    expect(replayWitness(model, machineId, v.witness, MAX_COMPLETION).replays).toBe(true);
  });

  /**
   * A machine that names no trigger keeps the relation it states, and every run
   * of it is the one chase from the opening, which the budget stops wherever
   * it is. `s` chooses between `p1` (declared first), `q` and `r`; `q` and `r`
   * join the chain `p1 → … → p70` at `p30` and `p60`, so the walk reaches
   * `p70` and `bad` by the short branch and never cuts a chain — while the
   * declaration-order run goes down the long one and the budget stops it at
   * `p64`.
   */
  function shortcut(): string {
    const lines = ['state s;', ...Array.from({ length: 70 }, (_, i) => `state p${i + 1};`), 'state q; state r; state bad;'];
    lines.push('transition t0 first s then p1; transition tq first s then q; transition tr first s then r;');
    lines.push('transition q30 first q then p30; transition r60 first r then p60;');
    for (let i = 1; i < 70; i++) lines.push(`transition t${i} first p${i} then p${i + 1};`);
    lines.push('transition tbad first p70 then bad;');
    return `package Shortcut { state def M { ${lines.join(' ')} } }`;
  }

  it('shortcut: every run reaches `bad`; with a budget of 64, which stops one at `p64`, it is not decided', async () => {
    const { model, machineId, id } = await load(shortcut());
    const all = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state bad' }));
    expect([all.claim, all.modality?.value]).toEqual(['fail', 'guaranteed']);
    expect(runStateMachine(model, machineId, []).finalState).toBe(id('bad'));
    const budget = { maxCompletion: 64 };
    const walk = exploreMachine(model, machineId, budget);
    expect(walk.chaseKeyed).toBe(false);
    expect(walk.boundHit).toBe('none');
    expect(walk.budgetStops.map((i) => model.get(walk.configLeaves[i]!)?.declaredName)).toEqual(['p64']);
    // The interpreter's own run: declaration order, down the long branch,
    // stopped by the budget with `t64` still due.
    const run = runStateMachine(model, machineId, [], budget);
    expect(run.finalState).toBe(id('p64'));
    expect(run.completionBudgetHit).toBe(true);
    expect(run.visited).not.toContain(id('bad'));
    const v = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state bad' }), budget);
    expect(v.claim).toBe('fail');
    expect(replaysIndependently(model, machineId, v.witness)).toBe(true);
    // THE WRONG ANSWER: `guaranteed — every maximal run of this machine
    // reaches it`, which every path of the relation does and the run above
    // does not.
    expect(v.modality?.value).toBe('not-decided');
    expect(v.modality?.failedClause).toBe('budget');
    expect(v.modality?.sentence).toContain('chase budget');
  });

  it('shortcut-cycle: `every run?` is not decided and `recovery` is withheld — the run the budget stops in `y` never enters `z`', async () => {
    const lines = ['state s;', ...Array.from({ length: 62 }, (_, i) => `state p${i + 1};`), 'state q; state x; state y; state z;'];
    lines.push('transition t0 first s then p1; transition tq first s then q; transition qx first q then x;');
    for (let i = 1; i < 62; i++) lines.push(`transition t${i} first p${i} then p${i + 1};`);
    lines.push('transition t62 first p62 then x; transition xy first x then y; transition yz first y then z; transition zx first z then x;');
    const { model, machineId, id } = await load(`package ShortCycle { state def M { ${lines.join(' ')} } }`);
    const run = runStateMachine(model, machineId, []);
    expect(run.finalState).toBe(id('y'));
    expect(run.visited).not.toContain(id('z'));
    const absence = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state z' }));
    expect(absence.claim).toBe('fail');
    expect(absence.modality?.value).toBe('not-decided');
    expect(absence.modality?.failedClause).toBe('budget');
    // THE WRONG ANSWER: `recoverable`, read along the cycle `x → y → z → x`
    // the run above is stopped on before it gets round it.
    const recovery = checkProperty(model, machineId, prop({ pattern: 'recovery', scope: 'globally', p: 'state z' }));
    expect(recovery.claim).toBe('inconclusive');
    expect(recovery.code).toBe(RECOVERY_BUDGET_CODE);
    expect(recovery.recovery?.refusedByGate).toBe('budget');
    expect(recovery.detail, 'a budget no flag raises was advised as a bound').not.toContain('max-configs');
    expect(recovery.detail).not.toContain('recoverable:');
  });

  /**
   * The branch review's w7: `s0 → p1 → … → pN → a ⇄ b`, declared first, beside
   * `s0 → v → pK`. At N = 70, K = 40 every configuration is within 64 steps of
   * the opening — `a` by way of `v` — but a run that keeps clear of `v` takes
   * the long way to the cycle, and the budget stops it at `p64` first.
   */
  function detour(n: number, k: number): string {
    const lines = ['state s0;', ...Array.from({ length: n }, (_, i) => `state p${i + 1};`), 'state v; state a; state b;'];
    lines.push(`transition t0 first s0 then p1; transition sv first s0 then v; transition va first v then p${k};`);
    for (let i = 1; i < n; i++) lines.push(`transition t${i} first p${i} then p${i + 1};`);
    lines.push(`transition ta first p${n} then a; transition ab first a then b; transition ba first b then a;`);
    return `package Detour { state def M { ${lines.join(' ')} } }`;
  }

  it('detour: `potential` names the run the budget stops — never a cycle no run reaches inside the budget while it avoids `v`', async () => {
    const { model, machineId, id } = await load(detour(70, 40));
    const walk = exploreMachine(model, machineId);
    expect(walk.chaseKeyed).toBe(false);
    expect(walk.budgetStops.length).toBeGreaterThan(0);
    // The interpreter's own run: declaration order, down the long branch,
    // stopped by the budget at `p64` before it gets near the cycle.
    const run = runStateMachine(model, machineId, []);
    expect(run.finalState).toBe(id('p64'));
    expect(run.completionBudgetHit).toBe(true);
    expect(run.visited).not.toContain(id('v'));
    const v = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state v' }));
    expect(v.claim).toBe('fail');
    expect(v.modality?.value).toBe('potential');
    // THE WRONG ANSWER: `the cycle a → b → a never enters v`. Every run that
    // gets to the cycle goes through `v`; the one that avoids `v` is the run above.
    expect(v.modality?.sentence).not.toContain('the cycle');
    expect(v.modality?.sentence).toContain('some run avoids it: the run the chase budget stops in `p64` never enters `v`');
    expect(v.modality?.avoiding?.map((s) => s.name)).toEqual(['p64']);
  });

  it('detour, short: a cycle a path that avoids `v` reaches within the budget is still the run named', async () => {
    const { model, machineId } = await load(detour(20, 10));
    expect(exploreMachine(model, machineId).budgetStops.length).toBeGreaterThan(0);
    const v = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state v' }));
    expect(v.claim).toBe('fail');
    expect(v.modality?.value).toBe('potential');
    expect(v.modality?.sentence).toContain('some run avoids it: the cycle a → b → a never enters `v`');
  });

  it('a count goes on past the chase budget, and a refusal at the depth bound never advises `--max-configs` — no N decides it', async () => {
    // A counting monitor round a trigger-less cycle whose step out of `a` is a
    // dwell — `attrs.after`, set through the API, so the machine still names
    // no trigger. The cycle goes on past the budget, so `b` is entered more
    // than any number of times.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('TlDwell');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    m.create('TransitionUsage', { ownerId: sm.id, attrs: { after: 1 }, source: [a.id], target: [b.id] });
    f.transition(b.id, a.id, { ownerId: sm.id });
    const entries = (events: Parameters<typeof runStateMachine>[2]): number =>
      runStateMachine(m, sm.id, events).visited.filter((s) => s === b.id).length;
    expect(entries([])).toBe(32);
    expect(entries([{ advance: 5 }]), 'a pass at 40 would be false here').toBeGreaterThan(40);
    const counted = checkProperty(m, sm.id, prop({ pattern: 'bounded-existence', scope: 'globally', p: 'state b', n: '40' }));
    expect(counted.claim).toBe('fail');
    expect(counted.boundHit).toBe('none');
    // A run of more than 200 events: `s202` is 202 events out, past the depth
    // bound, which counts events (docs/06 §8.12). (The breach on the step that
    // crosses the bound, at `s201`, is still found: the search reads a step's
    // violation before it gates where the run goes next.)
    const lines = Array.from({ length: 203 }, (_, i) => `state s${i};`);
    for (let i = 0; i < 202; i++) lines.push(`transition t${i} first s${i} accept e then s${i + 1};`);
    const long = await load(`package Events202 { state def M { ${lines.join(' ')} } }`);
    const deep = checkProperty(long.model, long.machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state s202' }));
    expect(deep.claim).toBe('inconclusive');
    expect(deep.boundHit).toBe('depth');
    expect(deep.detail).toContain('No flag raises the depth bound');
    expect(deep.detail).not.toContain('--max-configs');
  });

  it('a counting monitor round a trigger-less cycle goes on past the budget: no number of times is the most', async () => {
    // The interpreter stops its one run after 64 steps, `b` entered 32 times,
    // and says that it was cut off. The machine goes round for ever, so `at
    // most 32` is broken, by a run that is longer than that.
    const { model, machineId, id } = await load('package TlCycle { state def M { state a; state b; transition ab first a then b; transition ba first b then a; } }');
    expect(exploreMachine(model, machineId).chaseKeyed).toBe(false);
    const run = runStateMachine(model, machineId, []);
    expect(run.completionBudgetHit).toBe(true);
    expect(run.visited.filter((s) => s === id('b'))).toHaveLength(32);
    const at = (n: string) => checkProperty(model, machineId, prop({ pattern: 'bounded-existence', scope: 'globally', p: 'state b', n }));
    for (const n of ['32', '40']) {
      const v = at(n);
      expect(v.claim, `at most ${n}`).toBe('fail');
      expect(v.boundHit).toBe('none');
      expect(v.witness).toHaveLength(2 * (Number(n) + 1));
      expect(replayWitness(model, machineId, v.witness, v.bounds.maxCompletion).replays).toBe(true);
    }
    // One fewer than the run's count is broken on the run itself.
    const below = at('31');
    expect(below.claim).toBe('fail');
    expect(below.witness).toHaveLength(64);
    expect(replaysIndependently(model, machineId, below.witness)).toBe(true);
    expect(replayWitness(model, machineId, below.witness, MAX_COMPLETION).replays).toBe(true);
  });

  it('a scope only the step past the budget closes or shows is decided on the runs that take it', async () => {
    // The whole-branch review's cyc65: a trigger-less cycle of 65 states. The
    // interpreter's run is `s0 … s64` and the budget stops it there; the
    // machine goes on to `s0`, and closes the segment that opens at `s64`.
    const n = 65;
    const states = Array.from({ length: n }, (_, i) => `state s${i};`).join(' ');
    const steps = Array.from({ length: n }, (_, i) => `transition t${i} first s${i} then s${(i + 1) % n};`).join(' ');
    const { model, machineId, id } = await load(`package Cyc { state def M { ${states} ${steps} } }`);
    const run = runStateMachine(model, machineId, []);
    expect(run.completionBudgetHit).toBe(true);
    expect(run.visited).toHaveLength(n);
    expect(run.visited.at(-1)).toBe(id('s64'));
    const reach = reachReport(model).machines[0];
    expect(reach.exhaustive).toBe(true);
    expect(reach.transitions.dead).toEqual([]);
    expect(reach.transitions).toMatchObject({ fired: n, enabledNeverFired: [], undecided: [] });
    for (const [claim, p] of [
      ['pass', { pattern: 'absence', scope: 'between', q: 'state s64', r: 'state s0', p: 'state s1' }],
      ['pass', { pattern: 'universality', scope: 'between', q: 'state s64', r: 'state s0', p: 'state s64' }],
      ['pass', { pattern: 'bounded-existence', scope: 'between', q: 'state s64', r: 'state s0', p: 'state s1', n: '0' }],
      ['fail', { pattern: 'precedence', scope: 'after', q: 'state s64', p: 'state s0', s: 'state s3' }],
    ] as const) {
      const v = checkProperty(model, machineId, prop(p));
      expect(v.claim, `${p.pattern} ${p.scope}`).toBe(claim);
      expect(v.exhaustive).toBe(true);
      expect(v.boundHit).toBe('none');
    }
    // One state shorter, the step back to `s0` is the 64th and the run takes
    // it: the same rows are decided on it.
    const short = Array.from({ length: n - 1 }, (_, i) => `transition t${i} first s${i} then s${(i + 1) % (n - 1)};`).join(' ');
    const m64 = await load(`package Cyc { state def M { ${Array.from({ length: n - 1 }, (_, i) => `state s${i};`).join(' ')} ${short} } }`);
    const closes = checkProperty(m64.model, m64.machineId, prop({ pattern: 'absence', scope: 'between', q: 'state s63', r: 'state s0', p: 'state s1' }));
    expect(closes.claim).toBe('pass');
    expect(closes.activated).toBe(true);
    const shows = checkProperty(m64.model, m64.machineId, prop({ pattern: 'precedence', scope: 'after', q: 'state s63', p: 'state s0', s: 'state s3' }));
    expect(shows.claim).toBe('fail');
    expect(replayWitness(m64.model, m64.machineId, shows.witness, MAX_COMPLETION).replays).toBe(true);
  });

  it('four completion cycles stacked one behind another: the depth bound counts events, not chase steps (docs/06 §8.12)', async () => {
    // Each cycle is left on an event, and the budget stops the chase round each
    // after 64 steps, so `z` is 260 steps out on four events. The depth bound
    // counted steps, and `z` sat past it: `reach` stopped at depth 200 and
    // `absence z` was refused. The printed `depth` is still steps, and here it
    // is larger than the `maxDepth` printed beside it.
    const four = await load(`package Depth4 { state def M {
      state a; state b; state c; state d; state f; state g; state h; state i; state z;
      transition ab first a then b; transition ba first b then a;
      transition cd first c then d; transition dc first d then c;
      transition fg first f then g; transition gf first g then f;
      transition hi first h then i; transition ih first i then h;
      transition e1 first a accept e1 then c; transition e2 first c accept e2 then f;
      transition e3 first f accept e3 then h; transition e4 first h accept e4 then z;
    } }`);
    expect(runStateMachine(four.model, four.machineId, ['e1', 'e2', 'e3', 'e4']).finalState).toBe(four.id('z'));
    const deep = checkProperty(four.model, four.machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state z' }));
    // Each of those events is taken while a cycle goes round: SysML does not say that it ever is.
    expect(deep.claim).toBe('inconclusive');
    expect(deep.boundHit).toBe('none');
    const m = reachReport(four.model).machines[0];
    expect(m).toMatchObject({ boundHit: 'none', exhaustive: true, depth: 260 });
    expect(m.bounds.maxDepth).toBe(200);
    expect(m.states.unreachable).toEqual([]);
    expect(m.states.reachable.map((s) => s.name)).toEqual(['a', 'b']);
    expect(m.states.undecided.map((s) => s.name)).toEqual(['c', 'd', 'f', 'g', 'h', 'i', 'z']);
  });

  it('files the machine’s completion livelock once per cycle, in reach’s words, and moves no claim, count or exit code (U1)', async () => {
    // Review B's livelock-two probe, its two carriers included: two
    // properties, one cycle, so one warning — after both property findings.
    const text = `package LiveTwo {
      state def M {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state c"; }
        @SysproseVerification::PropertyPattern { attribute pattern = "cover"; attribute scope = "globally"; attribute p = "state c"; }
        state s0; state a; state b; state c;
        transition go first s0 accept go then a;
        transition ab first a then b;
        transition ba first b then a;
        transition ac first a accept e then c;
      }
    }`;
    const model = (await loadModelText(text, { fileName: 'livelock-two.sysml' })).model!;
    const machineId = stateMachinesIn(model)[0].id;
    const r = behaviourReport(model, { machineId });
    expect(r.properties.map((p) => p.claim)).toEqual(['inconclusive', 'inconclusive']);
    expect(r.exitCode).toBe(2);
    expect(r.diagnostics.map((d) => [d.severity, d.code])).toEqual([
      ['info', BEHAVIOUR_UNSUPPORTED_CODE],
      ['info', BEHAVIOUR_UNSUPPORTED_CODE],
      ['warning', COMPLETION_LIVELOCK_CODE],
    ]);
    const reach = reachReport(model).diagnostics.filter((d) => d.code === COMPLETION_LIVELOCK_CODE);
    expect(r.diagnostics[2].message).toBe(reach[0].message);
    expect(r.diagnostics[2].elementId).toBe(reach[0].elementId);
    // In the text, as the tail's diagnostic line.
    const lines = behaviourLines(r, { name: 'livelock-two.sysml', machineName: 'LiveTwo::M' });
    expect(lines.filter((l) => l.code === COMPLETION_LIVELOCK_CODE).map((l) => [l.kind, l.text])).toEqual([
      ['diagnostic', `  warning verification/completion-livelock  ${reach[0].message}`],
    ]);

    // A property that passes over a machine that never comes to rest still
    // passes, exit 0, with the warning beside it.
    const { model: cyc, machineId: cycId } = await load(
      'package Cyc { state def M { state a; state b; state z; transition ab first a then b; transition ba first b then a; } }',
    );
    const pass = behaviourReport(cyc, { machineId: cycId, pattern: 'pattern=absence, scope=globally, p=state z' });
    expect(pass.properties[0].claim).toBe('pass');
    expect(pass.exitCode).toBe(0);
    expect(pass.diagnostics.map((d) => [d.severity, d.code])).toEqual([['warning', COMPLETION_LIVELOCK_CODE]]);

    // Review B's undet-completion and nested-completion: no cycle, no warning.
    for (const probe of [
      'package UndetCompletion { part def P { attribute x : Integer; state def M { state a; state b; state c; transition ab first a if x > 0 then b; transition ac first a accept e then c; } } }',
      'package NestedCompletion { state def M { state s0; state comp { state i1; state i2; transition i12 first i1 then i2; } state z; transition s0c first s0 accept go then comp; transition cz first comp accept e then z; } }',
    ]) {
      const { model: pm, machineId: pid } = await load(probe);
      const b = behaviourReport(pm, { machineId: pid, pattern: 'pattern=absence, scope=globally, p=state c' });
      expect(b.diagnostics.map((d) => d.code)).not.toContain(COMPLETION_LIVELOCK_CODE);
    }
  }, 120_000);

  it('files a livelock it withholds as its own info finding, in the words of reach’s `withheld` line, and moves no verdict', async () => {
    // A guard nothing decided on a trigger-less way out of the cycle (`store`)
    // and a dwell as the chase's step (`time`): `reach` prints a `withheld`
    // line and `check-behaviour` used to file nothing.
    const { model, machineId } = await load(`package UndetLoop { part def P {
      attribute x : Integer;
      state def M {
        state a; state b; state c;
        transition ab first a then b;
        transition bc first b if x > 0 then c;
        transition ba first b then a;
      }
    } }`);
    const withheld = reachReport(model).machines[0].livelocksWithheld;
    expect(withheld.map((l) => l.clause)).toEqual(['store']);
    const r = behaviourReport(model, { machineId, pattern: 'pattern=absence, scope=globally, p=state c' });
    const filed = r.diagnostics.filter((d) => d.code === COMPLETION_LIVELOCK_WITHHELD_CODE);
    expect(filed.map((d) => [d.severity, d.message])).toEqual([
      ['info', `\`UndetLoop::P::M\`: {a, b} — ${livelockWithheldSentence('store')}`],
    ]);
    expect(r.diagnostics.map((d) => d.code)).not.toContain(COMPLETION_LIVELOCK_CODE);
    // Beside the verdict, never in place of it: the row and the exit code are the property's own.
    expect(r.properties.map((p) => p.claim)).toEqual(['inconclusive']);
    expect(r.exitCode).toBe(2);

    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Dwell');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id });
    m.create('TransitionUsage', { ownerId: sm.id, attrs: { after: 5 }, source: [b.id], target: [a.id] });
    const dwell = behaviourReport(m, { machineId: sm.id, pattern: 'pattern=absence, scope=globally, p=state a' });
    expect(dwell.diagnostics.filter((d) => d.code === COMPLETION_LIVELOCK_WITHHELD_CODE).map((d) => d.message)).toEqual([
      `\`Dwell\`: {a, b} — ${livelockWithheldSentence('time')}`,
    ]);
    // A machine whose livelock is published files no withheld finding.
    const { model: cyc, machineId: cycId } = await load(
      'package Cyc { state def M { state a; state b; state z; transition ab first a then b; transition ba first b then a; } }',
    );
    const pub = behaviourReport(cyc, { machineId: cycId, pattern: 'pattern=absence, scope=globally, p=state z' });
    expect(pub.diagnostics.map((d) => d.code)).toEqual([COMPLETION_LIVELOCK_CODE]);
  });

  it('a witness through a branch of a choice whose row the walk withheld carries the simulator sentence', () => {
    // `Outer -go-> O1` and `Outer -go-> O2` beside a guarded self-loop on a substate with `armed`
    // unvalued: the walk withholds the choice row at `Outer` (the loop may win the priority rule),
    // yet `cover O2` is witnessed through the branch the simulator never takes.
    const build = (armed?: number) => {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Hier');
      if (armed !== undefined) f.attribute('armed', sm.id, { type: 'Integer', value: armed });
      const outer = f.state('Outer', sm.id);
      const inner = f.state('inner', outer.id);
      const o1 = f.state('O1', sm.id);
      const o2 = f.state('O2', sm.id);
      f.transition(inner.id, inner.id, { ownerId: outer.id, trigger: 'go', guard: 'armed == 1' });
      f.transition(outer.id, o1.id, { ownerId: sm.id, trigger: 'go' });
      f.transition(outer.id, o2.id, { ownerId: sm.id, trigger: 'go' });
      const row = behaviourReport(m, { machineId: sm.id, pattern: 'pattern=cover, scope=globally, p=state O2' }).properties[0];
      return { row, walk: exploreMachine(m, sm.id) };
    };
    const hidden = build();
    expect(hidden.walk.nondeterminism).toEqual([]);
    expect(hidden.walk.choiceWithheld).toBe(true);
    expect(hidden.row.claim).toBe('covered');
    expect(hidden.row.detail).toContain(SIMULATOR_SENTENCE);
    // Decided true, the loop wins the priority rule and there is no choice: no sentence.
    const decidedTrue = build(1);
    expect(decidedTrue.walk.choiceWithheld).toBe(false);
    expect(decidedTrue.row.detail).not.toContain(SIMULATOR_SENTENCE);
    // Decided false, the choice is a recorded row, and the sentence stands as it always did.
    const decidedFalse = build(2);
    expect(decidedFalse.walk.choiceWithheld).toBe(false);
    expect(decidedFalse.walk.nondeterminism).toHaveLength(1);
    expect(decidedFalse.row.detail).toContain(SIMULATOR_SENTENCE);
  });

  it('every `fail` and `covered` row goes through the replay before it stands on its witness', () => {
    // The two returns that publish a witness, read off the producer: the
    // replay and its refusal come first, so neither can be reached around it.
    const src = readFileSync(resolve(process.cwd(), 'src/semantics/mc/patterns.ts'), 'utf8');
    const block = src.slice(src.indexOf('if (found.violation !== null) {'), src.indexOf("claim: 'fail',"));
    const replayAt = block.indexOf('replayWitness(model, machineId, witness, bounds.maxCompletion)');
    expect(replayAt).toBeGreaterThan(0);
    expect(block.indexOf('code: WITNESS_NOT_REPLAYED_CODE')).toBeGreaterThan(replayAt);
    expect(block.indexOf("claim: 'covered'")).toBeGreaterThan(block.indexOf('code: WITNESS_NOT_REPLAYED_CODE'));
    expect(PROPERTY_PATTERN_CODES.has(WITNESS_NOT_REPLAYED_CODE)).toBe(true);
  });

  it('the hint on a row that did not replay does not send a reader to the Simulation tab to follow the run', () => {
    // The replay resolves a tie-break the witness's way and the Simulation tab takes the first
    // declared transition, so it cannot follow a witness that took another branch.
    const hint = diagnosticCode(WITNESS_NOT_REPLAYED_CODE)!.hint!;
    expect(hint).not.toContain('with the same events in the Simulation tab');
    expect(hint).toContain('the Simulation tab takes the first declared transition at a tie');
    const src = readFileSync(resolve(process.cwd(), 'src/semantics/mc/patterns.ts'), 'utf8');
    expect(src).toContain(hint.match(/The row names the step.*Report the model\./)![0]);
  });
});

describe('vacuity is surfaced, and no flag launders it', () => {
  const { model, machineId } = buildChain();

  it('calls an antecedent that never holds `vacuous`, in both of its forms', () => {
    // The scope's own antecedent: `E` is reached by no run, so `after E` opens
    // on nothing.
    const scope = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'after', p: 'state D', q: 'state E' }),
    );
    expect(scope.claim).toBe('vacuous');
    expect(scope.activated).toBe(false);
    expect(scope.detail).toContain('antecedent');
    // And `precedence`'s own: "S holds before P ever does" is true of every
    // machine on which P never happens, and says nothing about any of them.
    const prec = checkProperty(
      model,
      machineId,
      prop({ pattern: 'precedence', scope: 'globally', p: 'state E', s: 'state B' }),
    );
    expect(prec.claim).toBe('vacuous');
    // The positive control, one atom away: with a P that DOES happen, the same
    // property is decided.
    expect(
      checkProperty(
        model,
        machineId,
        prop({ pattern: 'precedence', scope: 'globally', p: 'state C', s: 'state B' }),
      ).claim,
    ).toBe('pass');
  });

  it('never calls a bound hit `vacuous`: an antecedent not reached is not one that cannot be', () => {
    // A BOUND HIT MUST NOT MASQUERADE AS A FINDING. "No explored run opens the
    // scope" is a claim of ABSENCE, and a walk that stopped at a bound has not
    // established one — so under `--max-configs 2` the run below is
    // inconclusive, not `vacuous`. Reported as a vacuity it printed "its
    // antecedent is never met" about an antecedent the walk had simply not
    // reached yet, and `--strict-vacuity` filed that as an error against a
    // model that is fine.
    const property = prop({ pattern: 'absence', scope: 'after', p: 'state A', q: 'state D' });
    const bounded = checkProperty(model, machineId, property, { maxConfigs: 2 });
    expect(bounded.claim).not.toBe('vacuous');
    expect(bounded.claim).toBe('inconclusive');
    expect(bounded.code).toBe(BOUND_EXHAUSTED_CODE);
    expect(bounded.detail).toContain('the walk did not finish');
    // THE POSITIVE CONTROL: unbounded, the same property is decided, and `D`
    // IS reachable — so the vacuity sentence would have been false as well as
    // unearned.
    expect(checkProperty(model, machineId, property).claim).toBe('pass');
    // `precedence`'s own vacuity form, under the same bound.
    const prec = prop({ pattern: 'precedence', scope: 'globally', p: 'state D', s: 'state B' });
    expect(checkProperty(model, machineId, prec, { maxConfigs: 2 }).claim).toBe('inconclusive');
    expect(checkProperty(model, machineId, prec).claim).toBe('pass');
    // And nothing is filed against the model: not a vacuity row, and not the
    // error `--strict-vacuity` would have raised from one.
    const report = behaviourReport(model, {
      machineId,
      pattern: 'pattern=absence, scope=after, p=state A, q=state D',
      maxConfigs: 2,
      strictVacuity: true,
    });
    expect(report.counts.vacuous).toBe(0);
    expect(report.exitCode).toBe(2);
    expect(report.diagnostics.map((d) => d.code)).not.toContain('verification/vacuous-property');
    expect(report.diagnostics.map((d) => d.severity)).toEqual(['info']);
  });

  it('exits 2 on a vacuity with `--strict-vacuity` and without it, and only the CODE moves', () => {
    const pattern = 'pattern=absence, scope=after, p=state D, q=state E';
    const plain = behaviourReport(model, { machineId, pattern });
    const strict = behaviourReport(model, { machineId, pattern, strictVacuity: true });

    // BOTH SPELLINGS ASSERTED, so the flag cannot quietly acquire exit
    // semantics §2 does not give it. It changes the code and the severity and
    // nothing else.
    expect(plain.exitCode).toBe(2);
    expect(strict.exitCode).toBe(2);
    expect(plain.counts).toEqual(strict.counts);
    expect(plain.counts.vacuous).toBe(1);
    expect(plain.properties[0].claim).toBe(strict.properties[0].claim);
    expect(plain.properties[0].claim).toBe('vacuous');

    // Without the flag a vacuity is a row and not a finding — visible in the
    // report and in the exit code, and easy to scroll past. That is exactly
    // what the flag exists to change.
    expect(plain.diagnostics.map((d) => d.code)).not.toContain('verification/vacuous-property');
    const raised = strict.diagnostics.filter((d) => d.code === 'verification/vacuous-property');
    expect(raised).toHaveLength(1);
    expect(raised[0].severity).toBe('error');
    expect(strict.strictVacuity).toBe(true);
  });
});

describe('a property nobody can read is inconclusive, never absent and never false', () => {
  const { model, machineId } = buildChain();

  it('refuses a pattern name outside the catalogue, and exits 2', () => {
    const r = behaviourReport(model, {
      machineId,
      pattern: 'pattern=eventually, scope=globally, p=state D',
    });
    expect(r.properties).toHaveLength(1);
    expect(r.properties[0].claim).toBe('inconclusive');
    expect(r.properties[0].code).toBe(MALFORMED_PROPERTY_CODE);
    expect(r.properties[0].detail).toContain('not a pattern in the catalogue');
    expect(r.exitCode).toBe(2);
    // Every name it DOES hold is offered on the row, so the fix is one line.
    for (const p of PATTERNS) expect(r.properties[0].detail).toContain(p.name);
  });

  it('refuses a scope, a missing field and a `bounded-existence` with no bound', () => {
    const one = (fields: Partial<PropertyText> & { pattern: string; scope: string }) =>
      checkProperty(model, machineId, prop(fields));
    expect(one({ pattern: 'absence', scope: 'someday', p: 'state D' }).code).toBe(
      MALFORMED_PROPERTY_CODE,
    );
    for (const s of SCOPES) {
      expect(one({ pattern: 'absence', scope: 'someday', p: 'state D' }).detail).toContain(s.name);
    }
    expect(one({ pattern: 'precedence', scope: 'globally', p: 'state D' }).code).toBe(
      MALFORMED_PROPERTY_CODE,
    );
    // A bound nobody wrote is a bound nobody meant: there is no default.
    expect(one({ pattern: 'bounded-existence', scope: 'globally', p: 'state B' }).code).toBe(
      MALFORMED_PROPERTY_CODE,
    );
    expect(
      one({ pattern: 'bounded-existence', scope: 'globally', p: 'state B', n: 'two' }).code,
    ).toBe(MALFORMED_PROPERTY_CODE);
  });

  it('never fills a placeholder letter with another atom’s text', () => {
    // THE VERDICT SENTENCE IS THE VERDICT. `P`, `S`, `N`, `Q` and `R` are the
    // placeholders in a pattern's reading, and an atom's own text may contain
    // one — a state called `N`, an expression over a feature called `R`.
    // Substituting them one letter at a time re-scanned text that had just been
    // written in, so `absence of state N` was published, in the verdict line
    // and in the `verification/refuted` message, as "`state 0` never holds".
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Letters');
    const names = ['P', 'S', 'N', 'Q', 'R'];
    const st = names.map((n) => f.state(n, sm.id));
    for (let i = 0; i + 1 < st.length; i++) {
      f.transition(st[i].id, st[i + 1].id, { ownerId: sm.id, trigger: `t${i}` });
    }
    const one = (fields: Partial<PropertyText> & { pattern: string; scope: string }) =>
      checkProperty(m, sm.id, prop(fields)).sentence;
    expect(one({ pattern: 'absence', scope: 'globally', p: 'state N' })).toBe(
      '`state N` never holds, over the whole run',
    );
    expect(one({ pattern: 'precedence', scope: 'globally', p: 'state S', s: 'state P' })).toBe(
      '`state P` holds before `state S` ever does, over the whole run',
    );
    expect(
      one({ pattern: 'absence', scope: 'between', p: 'state N', q: 'state R', r: 'state Q' }),
    ).toBe('`state N` never holds, between each `state R` and the next `state Q`');
    // The count still fills `N`, which is the substitution the letters collide
    // with: it is written from `n` and never from an atom.
    expect(
      one({ pattern: 'bounded-existence', scope: 'globally', p: 'state N', n: '2' }),
    ).toBe('`state N` holds at most 2 time(s), over the whole run');
  });

  it('never reads an unresolvable atom as `false`', () => {
    // THE FAILURE THIS RULE EXISTS AGAINST: `absence of state failsafe` passing
    // the moment somebody misspells `failsafe`. The property here is true of
    // the machine if the atom is read as false, and it must not be.
    const v = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'globally', p: 'state Dd' }),
    );
    expect(v.claim).not.toBe('pass');
    expect(v.claim).toBe('inconclusive');
    expect(v.code).toBe(UNKNOWN_ATOM_CODE);
    // AND THE ROW SAYS IT CHECKED NOTHING: a property refused before a walk is
    // paid for must never publish `exhaustive`.
    expect(v.exhaustive).toBe(false);
    expect(v.qualification).toContain('nothing was checked');
    // The row lists what the machine does offer.
    for (const name of ['A', 'B', 'C', 'D', 'E']) expect(v.detail).toContain(`\`${name}\``);
    // A trigger the machine never names, and a transition with no such name.
    expect(
      checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'trigger z' }))
        .code,
    ).toBe(UNKNOWN_ATOM_CODE);
    expect(
      checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'fires t' }))
        .code,
    ).toBe(UNKNOWN_ATOM_CODE);
    // And an expression reading a name nothing in scope offers — which is an
    // unknown atom rather than a malformed property, because the CLAUSE is
    // well-formed and the NAME is not there.
    const late = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'globally', p: 'nothingHere == 3' }),
    );
    expect(late.code).toBe(UNKNOWN_ATOM_CODE);
    // An expression that parses and is not a predicate is the other refusal.
    const notAPredicate = checkProperty(
      model,
      machineId,
      prop({ pattern: 'absence', scope: 'globally', p: '1 + 1' }),
    );
    expect(notAPredicate.code).toBe(MALFORMED_PROPERTY_CODE);
    // BOTH OF THOSE ARE REFUSED MID-WALK, where the atom was offered — and the
    // walk that stopped there decided nothing, so neither row may publish
    // `exhaustive` beside a count that is not the graph's size.
    for (const row of [late, notAPredicate]) {
      expect(row.claim).toBe('inconclusive');
      expect(row.exhaustive).toBe(false);
      expect(row.qualification).toContain('nothing was decided');
    }
  });

  it('refuses a `node N` naming something that can never be a leaf', () => {
    // A machine holds attributes and actions as well as states, and none of
    // them is ever the active leaf. Resolving one would give an atom that holds
    // NOWHERE — and `absence of node speed` would then pass on every machine
    // that declares a `speed`, which is the false-confidence direction this
    // whole module is written against.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('WithData');
    const idle = f.state('idle', sm.id);
    const busy = f.state('busy', sm.id);
    f.transition(idle.id, busy.id, { ownerId: sm.id, trigger: 'go' });
    m.create('AttributeUsage', { declaredName: 'speed', ownerId: sm.id, attrs: { value: '3' } });
    const v = checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p: 'node speed' }));
    expect(v.claim).not.toBe('pass');
    expect(v.code).toBe(UNKNOWN_ATOM_CODE);
    // The states it CAN name still resolve, and still decide.
    expect(
      checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p: 'node busy' })).claim,
    ).toBe('fail');
  });

  it('refuses an ambiguous name rather than resolving it', () => {
    // §3.0's rule for every `REF` this lane takes, applied to an atom: two
    // states with one declared name in different regions, and a property that
    // picked the first would be a claim a reader cannot check.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Twice');
    const outer = f.state('Outer', sm.id);
    const other = f.state('Other', sm.id);
    f.state('idle', outer.id);
    f.state('idle', other.id);
    f.transition(outer.id, other.id, { ownerId: sm.id, trigger: 'go' });
    const v = checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p: 'state idle' }));
    expect(v.code).toBe(UNKNOWN_ATOM_CODE);
    expect(v.detail).toContain('names 2 elements');
    expect(v.claim).toBe('inconclusive');
    // The qualified name resolves, which is what the refusal tells the reader.
    expect(
      checkProperty(
        m,
        sm.id,
        prop({ pattern: 'absence', scope: 'globally', p: 'state Twice::Outer::idle' }),
      ).claim,
    ).toBe('fail');
  });

  it('never drops a `--pattern` that was given, however empty its value', () => {
    // A CI LINE WHOSE SHELL VARIABLE EXPANDED TO NOTHING. Dropped, the run
    // reported on the carriers alone and looked like a clean sweep — the exact
    // silence the flag's own refusal path exists to prevent. `parsePropertyText`
    // already has the right words for it, so it lands as a refused row like any
    // other unreadable spelling.
    for (const given of ['', '   ', ',', ' ; ']) {
      const r = behaviourReport(model, { machineId, pattern: given });
      expect(r.properties, `\`--pattern ${JSON.stringify(given)}\` was dropped`).toHaveLength(1);
      expect(r.properties[0].claim).toBe('inconclusive');
      expect(r.properties[0].code).toBe(MALFORMED_PROPERTY_CODE);
      expect(r.properties[0].detail).toContain('no fields at all');
      expect(r.properties[0].property.source).toBe('flag');
      expect(r.exitCode).toBe(2);
    }
    // And the flag not given at all is still the flag not given: this machine
    // states no property, so there is nothing to decide.
    expect(behaviourReport(model, { machineId }).properties).toEqual([]);
  });

  it('reads the `--pattern` field grammar, and says what is wrong with a bad one', () => {
    expect(parsePropertyText('pattern=absence, scope=globally, p=state D')).toEqual({
      ok: true,
      text: {
        pattern: 'absence',
        scope: 'globally',
        p: 'state D',
        source: 'flag',
        carrier: null,
      },
    });
    // `;` separates too, and the first `=` splits: an expression atom holding
    // `==` keeps it.
    const expr = parsePropertyText('pattern=absence; scope=globally; p=mode == 3');
    expect(expr.ok && expr.text.p).toBe('mode == 3');
    for (const bad of ['absence', 'pattern=absence, nope=1', 'pattern=a, pattern=b', '']) {
      const r = parsePropertyText(bad);
      expect(r.ok, `\`${bad}\` should not parse`).toBe(false);
    }
    // Scope defaults to `globally` — the only field that has a default, because
    // a property with no scope is a property about the whole run.
    const bare = parsePropertyText('pattern=absence, p=state D');
    expect(bare.ok && bare.text.scope).toBe('globally');
  });
});

describe('a property in the file, and a run with nothing to decide', () => {
  const SRC = `package Modes {
    state def FlightModes {
        @SysproseVerification::PropertyPattern {
            attribute pattern = "absence";
            attribute scope = "globally";
            attribute p = "state failsafe";
        }
        state standby;
        state manual;
        state failsafe;
        transition standby -> manual;
        transition manual -> standby;
    }
}
`;

  it('reads a `@PropertyPattern` carrier, and round-trips it idempotently from the second save', async () => {
    const first = await loadModelText(SRC, { fileName: 'p.sysml', library: 'none' });
    expect(first.report.diagnostics.map((d) => d.code)).toEqual(['mapper/transition-arrow']);
    const machines = stateMachinesIn(first.model!);
    expect(machines.map((m) => m.declaredName)).toEqual(['FlightModes']);
    expect(propertiesOf(first.model!, machines[0].id)).toEqual([
      {
        pattern: 'absence',
        scope: 'globally',
        p: 'state failsafe',
        source: 'model',
        carrier: 'Modes::FlightModes',
      },
    ]);

    // IDEMPOTENT FROM THE SECOND SAVE, which is what this plan asserts
    // everywhere and is not the same as byte-identical from arbitrary input:
    // the first save canonicalises `transition a -> b` to `transition first a
    // then b`, and nothing after it moves.
    const once = serializeModel(first.model!);
    const second = await loadModelText(once, { fileName: 'p.sysml', library: 'none' });
    expect(serializeModel(second.model!)).toBe(once);
    expect(once).toContain('@SysproseVerification::PropertyPattern');
    expect(once).toContain('attribute p = "state failsafe";');
    // And the carrier still reads as the same property after the round trip.
    const reloaded = stateMachinesIn(second.model!)[0];
    expect(propertiesOf(second.model!, reloaded.id)[0].p).toBe('state failsafe');

    // The verdict it produces: `failsafe` is declared and nothing reaches it.
    const r = behaviourReport(first.model!, { machineId: machines[0].id });
    expect(r.properties.map((p) => p.claim)).toEqual(['pass']);
    expect(r.exitCode).toBe(0);
    expect(r.properties[0].property.source).toBe('model');
  });

  it('refuses a carrier attribute that is not a property field, rather than skipping it', async () => {
    // `scope` IS THE ONE FIELD WITH A DEFAULT, which is what turns a dropped
    // cell into a different property. Read without the misspelled `scpoe` this
    // carrier says `absence of state manual, over the whole run` — which this
    // machine refutes, with a witness, exiting 1 on a claim nobody made. The
    // `--pattern` grammar refuses an unknown key; the carrier now does too.
    const src = SRC.replace('attribute scope = "globally";', 'attribute scpoe = "after";').replace(
      'attribute p = "state failsafe";',
      'attribute p = "state manual";\n            attribute q = "state failsafe";',
    );
    const loaded = await loadModelText(src, { fileName: 'p.sysml', library: 'none' });
    expect(loaded.report.diagnostics.map((d) => d.code)).toEqual(['mapper/transition-arrow']);
    const machineId = stateMachinesIn(loaded.model!)[0].id;
    expect(propertiesOf(loaded.model!, machineId)[0].unknownFields).toEqual(['scpoe']);
    const r = behaviourReport(loaded.model!, { machineId });
    expect(r.properties[0].claim).not.toBe('fail');
    expect(r.properties[0].claim).toBe('inconclusive');
    expect(r.properties[0].code).toBe(MALFORMED_PROPERTY_CODE);
    expect(r.properties[0].detail).toContain('`scpoe`');
    expect(r.exitCode).toBe(2);
    // The positive control: spelled correctly, the same carrier is decided.
    const fixed = await loadModelText(src.replace('scpoe', 'scope'), {
      fileName: 'p.sysml',
      library: 'none',
    });
    const fixedId = stateMachinesIn(fixed.model!)[0].id;
    expect(propertiesOf(fixed.model!, fixedId)[0].unknownFields).toBeUndefined();
    expect(behaviourReport(fixed.model!, { machineId: fixedId }).properties[0].claim).toBe(
      'vacuous',
    );
  });

  it('refutes a `response` CARRIER on a graph with no bad prefix in it, and names the run', async () => {
    // The same decision as the flag path, through the door a model actually
    // uses. `standby` and `manual` alternate forever here, so no finite prefix
    // refutes "every standby is followed by a failsafe" — which is exactly the
    // shape where a bad-prefix search finds nothing and a naive engine would
    // call it a pass. A trigger-less completion livelock is a lasso the engine
    // takes; it is the trigger-bearing one that stays undecided (U5).
    const src = SRC.replace('"absence"', '"response"').replace(
      'attribute p = "state failsafe";',
      'attribute p = "state standby";\n            attribute s = "state failsafe";',
    );
    const loaded = await loadModelText(src, { fileName: 'p.sysml', library: 'none' });
    expect(loaded.report.diagnostics.map((d) => d.code)).toEqual(['mapper/transition-arrow']);
    const machineId = stateMachinesIn(loaded.model!)[0].id;
    const r = behaviourReport(loaded.model!, { machineId });
    expect(r.properties).toHaveLength(1);
    expect(r.properties[0].property.source).toBe('model');
    // `standby` and `manual` alternate forever by trigger-less transitions: the
    // run is a lasso the interpreter takes too (it is replayed at the user's
    // budget), so the carrier names it instead of refusing.
    expect(r.properties[0].claim, 'the lasso the engine takes is a refutation').toBe('fail');
    expect(r.properties[0].code).toBe('verification/refuted');
    expect(r.properties[0].lasso).toEqual({ prefixSteps: 0, cycleSteps: 2, stutter: false });
    expect(r.properties[0].detail).toContain('lasso counterexample');
    expect(replayWitness(loaded.model!, machineId, r.properties[0].witness, 64).replays).toBe(true);
    expect(r.exitCode).toBe(1);
    // The same machine with the alternation driven by events is decided: a cycle, no pass.
    const driven = await loadModelText(
      src.replace('transition standby -> manual;', 'transition standby -> manual;').replace(
        /transition standby -> manual;\s*transition manual -> standby;/,
        'transition s1 first standby accept go then manual;\n        transition s2 first manual accept back then standby;',
      ),
      { fileName: 'p.sysml', library: 'none' },
    );
    expect(driven.report.diagnostics).toEqual([]);
    const r2 = behaviourReport(driven.model!, { machineId: stateMachinesIn(driven.model!)[0].id });
    expect(r2.properties[0].claim).toBe('fail');
    expect(r2.properties[0].lasso?.cycleSteps).toBe(2);
    expect(r2.exitCode).toBe(1);
  });

  it('exits 2 on a machine that states no property at all', async () => {
    const bare = SRC.split('\n')
      .filter((l) => !l.includes('@SysproseVerification') && !l.includes('attribute '))
      .join('\n')
      .replace(/\{\n\s*\}\n/, '');
    const loaded = await loadModelText(bare, { fileName: 'p.sysml', library: 'none' });
    const machineId = stateMachinesIn(loaded.model!)[0].id;
    const r = behaviourReport(loaded.model!, { machineId });
    // NOT exit 0. Exit 0 says every property was shown to hold, and a machine
    // that states none has been shown nothing — the same rule VERIFY_EXIT_CODES
    // states for a model with no obligation in it.
    expect(r.properties).toEqual([]);
    expect(r.exitCode).toBe(2);
  });

  it('checks a `--pattern` BESIDE the carriers, never instead of them', async () => {
    const loaded = await loadModelText(SRC, { fileName: 'p.sysml', library: 'none' });
    const machineId = stateMachinesIn(loaded.model!)[0].id;
    const r = behaviourReport(loaded.model!, {
      machineId,
      pattern: 'pattern=absence, scope=globally, p=state manual',
    });
    expect(r.properties.map((p) => `${p.property.source}:${p.claim}`)).toEqual([
      'model:pass',
      'flag:fail',
    ]);
    // One fail decides the run, whatever passed beside it.
    expect(r.exitCode).toBe(1);
  });
});

/**
 * The profile, field by field, against the interpreter it describes.
 *
 * Every verdict this command reaches is printed under these seven sentences, so
 * each one is a claim about `execute.ts` that a reader is invited to rely on.
 * `andre-2023` §2.6's point is that every published formalisation differs on
 * exactly these, which is why a report that does not name its reading is a
 * verdict nobody can reproduce — and a reading nothing checks is a verdict
 * nobody can trust either.
 */
describe('the semantic profile is a description of what the interpreter does', () => {
  const field = (name: string) => {
    const f = SEMANTIC_PROFILE.find((p) => p.field === name);
    expect(f, `the profile no longer declares \`${name}\``).toBeDefined();
    return f!;
  };

  it('run-to-completion: a chase goes to its end, and a run stopped at 64 says so', () => {
    expect(field('run-to-completion').reading).toContain(`${MAX_COMPLETION} chase steps`);
    const chain = (n: number): { model: Model; machineId: ElementId } => {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Chain');
      const states = Array.from({ length: n + 1 }, (_, i) => f.state(`s${i}`, sm.id));
      for (let i = 0; i < n; i++) f.transition(states[i].id, states[i + 1].id, { ownerId: sm.id });
      return { model: m, machineId: sm.id };
    };
    const long = chain(MAX_COMPLETION + 6);
    const whole = runStateMachine(long.model, long.machineId, []);
    expect([whole.completionBudgetHit, long.model.get(whole.finalState!)?.declaredName]).toEqual([false, `s${MAX_COMPLETION + 6}`]);
    const run = runStateMachine(long.model, long.machineId, [], { maxCompletion: MAX_COMPLETION });
    expect(run.completionBudgetHit, 'a 70-step chain must spend the budget').toBe(true);
    expect(long.model.get(run.finalState!)?.declaredName).toBe(`s${MAX_COMPLETION}`);
    const short = chain(3);
    expect(runStateMachine(short.model, short.machineId, []).completionBudgetHit).toBe(false);
  });

  it('priority: the innermost active substate wins', () => {
    expect(field('priority').reading).toContain('innermost active substate first');
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('P');
    const outer = f.state('Outer', sm.id);
    const inner = f.state('inner', outer.id);
    const it = f.state('innerTarget', outer.id);
    const ot = f.state('OuterTarget', sm.id);
    f.transition(inner.id, it.id, { ownerId: outer.id, trigger: 'go' });
    f.transition(outer.id, ot.id, { ownerId: sm.id, trigger: 'go' });
    const run = runStateMachine(m, sm.id, ['go']);
    expect(m.get(run.finalState!)?.declaredName).toBe('innerTarget');
  });

  it('exits: to the least common ancestor, every transition external, and the walk steps the same way', () => {
    // The field the TODO "Print the exits choice in the semantic profile" adds:
    // the reading `docs/06` §8.10 moved verdicts with, printed nowhere until then.
    expect(field('exits').reading).toContain('least common ancestor');
    expect(field('exits').reading).toContain('every transition is external');
    // `Idle -go-> C0`, `C0 { a -x-> b; b -back-> Idle }`, and `C0`'s own `C0 -esc-> Z`
    // and `C0 -again-> C0`.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('X');
    const idle = f.state('Idle', sm.id);
    const c0 = f.state('C0', sm.id);
    const a = f.state('a', c0.id);
    const b = f.state('b', c0.id);
    const z = f.state('Z', sm.id);
    f.transition(idle.id, c0.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(a.id, b.id, { ownerId: c0.id, trigger: 'x' });
    f.transition(b.id, idle.id, { ownerId: c0.id, trigger: 'back' });
    f.transition(c0.id, z.id, { ownerId: sm.id, trigger: 'esc' });
    f.transition(c0.id, c0.id, { ownerId: sm.id, trigger: 'again' });
    const name = (id: ElementId | null) => (id === null ? null : m.get(id)?.declaredName);
    // A step out of a composite leaves it: at `Idle`, `C0`'s own `esc` is not offered.
    const out = runStateMachine(m, sm.id, ['go', 'x', 'back', 'esc']);
    expect(name(out.finalState)).toBe('Idle');
    expect(out.fired.map((x) => x.trigger)).toEqual(['go', 'x', 'back']);
    // A self-transition on a composite exits it and enters it again, at its initial substate.
    const again = runStateMachine(m, sm.id, ['go', 'x', 'again']);
    expect(name(again.finalState)).toBe('a');
    // The walk steps the same way: from `back` until the next `go`, no run is
    // in `C0`, so neither `state C0` holds nor `esc` takes a run into `Z`. Under
    // the old step, which left `[C0, Idle]`, both were FAIL.
    for (const p of ['state C0', 'state Z']) {
      const row = checkProperty(
        m,
        sm.id,
        prop({ pattern: 'absence', scope: 'after-until', p, q: 'trigger back', r: 'trigger go' }),
      );
      expect(row.claim, p).toBe('pass');
    }
    // And a run does reach `Z`, through `C0`: the pass above is not a walk that never left `Idle`.
    expect(checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p: 'state Z' })).claim).toBe('fail');

    // A COMPOSITE'S STEP INTO ITS OWN SUBSTATE, the one shape where UML's local
    // and external readings differ: `C` holds `b`, so a local step keeps `C`,
    // and an external one exits it and enters it again. The field's first
    // wording ("the active states that do not also hold the target are
    // exited") read it as local; the step reads it as external, and so must the
    // field.
    expect(field('exits').reading).toContain('a step from a composite into one of its own substates exits that state and enters it again');
    const k = new Model();
    const g = new ModelFactory(k);
    const ks = g.stateDef('X');
    k.create('AttributeUsage', { ownerId: ks.id, declaredName: 'left', attrs: { value: '0' } });
    const kIdle = g.state('Idle', ks.id);
    const kc = g.state('C', ks.id);
    g.state('a', kc.id);
    const kb = g.state('b', kc.id);
    g.transition(kIdle.id, kc.id, { ownerId: ks.id, trigger: 'go' });
    g.transition(kc.id, kb.id, { ownerId: ks.id, trigger: 'jump' });
    k.create('ActionUsage', { ownerId: kc.id, declaredName: 'enterC', attrs: { stateSubaction: 'entry' } });
    k.create('ActionUsage', { ownerId: kc.id, declaredName: 'leaveC', attrs: { stateSubaction: 'exit', effect: 'left = 1' } });
    const kName = (id: ElementId | null) => (id === null ? null : k.get(id)?.declaredName);
    const sub = runStateMachine(k, ks.id, ['go', 'jump']);
    expect(sub.visited.map(kName)).toEqual(['Idle', 'C', 'a', 'C', 'b']);
    expect(sub.performed.map((x) => x.name)).toEqual(['enterC', 'leaveC', 'enterC']);
    expect(sub.valueStore.get('left')).toBe(1);
    // The walk agrees: `C`'s exit action runs on `jump`, the only step out of
    // `C`, so a run reaches `left == 1`. Read as local, nothing ever exits `C`
    // and the absence would pass.
    const leftOnce = checkProperty(k, ks.id, prop({ pattern: 'absence', scope: 'globally', p: 'left == 1' }));
    expect(leftOnce.claim).toBe('fail');
    expect(leftOnce.witness.map((w) => [w.event, w.stack.map((x) => x.name)])).toEqual([
      ['-', ['Idle']],
      ['go', ['C', 'a']],
      ['jump', ['C', 'b']],
    ]);
  });

  it('history: shallow, and only where the composite is marked as one', () => {
    expect(field('history').reading).toContain('shallow');
    const build = (history: boolean) => {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('H');
      const outer = f.state('Outer', sm.id);
      if (history) m.update(outer.id, { attrs: { ...outer.attrs, history: true } });
      const i1 = f.state('i1', outer.id);
      const i2 = f.state('i2', outer.id);
      const away = f.state('Away', sm.id);
      f.transition(i1.id, i2.id, { ownerId: outer.id, trigger: 'x' });
      f.transition(outer.id, away.id, { ownerId: sm.id, trigger: 'out' });
      f.transition(away.id, outer.id, { ownerId: sm.id, trigger: 'back' });
      const run = runStateMachine(m, sm.id, ['x', 'out', 'back']);
      return m.get(run.finalState!)?.declaredName;
    };
    expect(build(true), 'a history composite resumes its last-active child').toBe('i2');
    expect(build(false), 'an ordinary composite re-enters its initial child').toBe('i1');
  });

  it('regions: a parallel state and a parallel machine root are performed concurrently, regions together', () => {
    expect(field('regions').reading).toContain('performed concurrently');
    expect(field('regions').reading).toContain('MACHINE ROOT');
    expect(field('regions').reading).not.toContain('over the whole script in turn');
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('R');
    m.update(sm.id, { attrs: { parallel: true } });
    const r1 = f.state('R1', sm.id);
    const r2 = f.state('R2', sm.id);
    const a1 = f.state('a1', r1.id);
    const a2 = f.state('a2', r1.id);
    const b1 = f.state('b1', r2.id);
    const b2 = f.state('b2', r2.id);
    f.transition(a1.id, a2.id, { ownerId: r1.id, trigger: 'go' });
    f.transition(b1.id, b2.id, { ownerId: r2.id, trigger: 'go' });
    const run = runStateMachine(m, sm.id, ['go', 'go']);
    // Both regions are entered, then each takes an event (one takes each, KerML 9.2.11.1): the visits interleave (a1, b1, a2, b2) where concatenated
    // regions would have visited a1, a2, b1, b2.
    expect(run.visited.map((v) => m.get(v)?.declaredName)).toEqual(['R1', 'a1', 'R2', 'b1', 'a2', 'b2']);
    expect(exploreMachine(m, sm.id).exhaustive).toBe(true);
  });

  it('deferred events: none — an event nothing accepts is dropped where it was offered', () => {
    expect(field('deferred events').reading).toContain('no event pool');
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('D');
    const a = f.state('A', sm.id);
    const b = f.state('B', sm.id);
    const c = f.state('C', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'a' });
    f.transition(b.id, c.id, { ownerId: sm.id, trigger: 'b' });
    // `b` is offered at `A`, where nothing accepts it, and `a` after it. With
    // an event pool the deferred `b` would fire from `B` and the run would end
    // at `C`; there is no pool, so it ends at `B`.
    const run = runStateMachine(m, sm.id, ['b', 'a']);
    expect(m.get(run.finalState!)?.declaredName).toBe('B');
  });

  it('time: discrete, and the walk offers each `after(n)` label rather than a clock', () => {
    expect(field('time').reading).toContain('discrete');
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('T');
    const a = f.state('A', sm.id);
    const b = f.state('B', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'after(2)' });
    // The interpreter advances no clock on its own, so an undriven run stays.
    expect(m.get(runStateMachine(m, sm.id, []).finalState!)?.declaredName).toBe('A');
    // The walk offers the label as a named event, which OVER-approximates time:
    // `B` counts as reachable. An over-approximation can only shrink an absence
    // claim, so this direction is the safe one — and it is why `absence of
    // state B` here is a fail rather than a pass.
    expect(machineAlphabet(m, sm.id)).toEqual(['after(2)']);
    expect(
      checkProperty(m, sm.id, prop({ pattern: 'absence', scope: 'globally', p: 'state B' })).claim,
    ).toBe('fail');
  });
});

describe('a search the walk cut short with no bound hit has its own code (M2)', () => {
  // THE CLAUSE NO REAL MODEL FALSIFIES: `exploreMachine` offers the whole
  // alphabet wherever it can decide that the interpreter takes its next event,
  // so on a finished walk `offered` is the alphabet. The walk is therefore
  // made to forget one trigger, which is what the clause is defensive against.
  function forgetful(): { model: Model; machineId: ElementId } {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Modes');
    const idle = f.state('idle', sm.id);
    const hazard = f.state('hazard', sm.id);
    f.transition(hazard.id, idle.id, { ownerId: sm.id, trigger: 'go' });
    return { model: m, machineId: sm.id };
  }

  it('files `trigger-not-offered`, names the trigger, and advises no bound', () => {
    const { model, machineId } = forgetful();
    const real = exploreMachine;
    const spy = vi
      .spyOn(exploreModule, 'exploreMachine')
      .mockImplementation((...args) => ({ ...real(...args), offered: new Set<string>() }));
    try {
      for (const pattern of ['absence', 'cover']) {
        const row = checkProperty(model, machineId, prop({ pattern, scope: 'globally', p: 'state hazard' }));
        expect(row.claim, pattern).toBe('inconclusive');
        expect(row.code, pattern).toBe(TRIGGER_NOT_OFFERED_CODE);
        expect(row.boundHit, pattern).toBe('none');
        expect(row.detail, pattern).toContain('never offered `go`');
        expect(row.detail, pattern).not.toContain('max-configs');
        expect(row.detail, pattern).not.toContain('bound exhausted');
        expect(row.witness, pattern).toEqual([]);
      }
    } finally {
      spy.mockRestore();
    }
    // The control: the same machine, un-mocked, is decided.
    expect(checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state hazard' })).code).not.toBe(
      TRIGGER_NOT_OFFERED_CODE,
    );
  });

  it('leaves a bound hit on its own code, with the bound advice', () => {
    const { model, machineId } = buildChain();
    const row = checkProperty(model, machineId, prop({ pattern: 'absence', scope: 'globally', p: 'state D' }), { maxConfigs: 1 });
    expect(row.code).toBe(BOUND_EXHAUSTED_CODE);
    expect(row.detail).toContain('max-configs');
  });

  it('lists both codes among the ones this command can raise', () => {
    expect(PROPERTY_PATTERN_CODES.has(TRIGGER_NOT_OFFERED_CODE)).toBe(true);
    expect(PROPERTY_PATTERN_CODES.has(RECOVERY_BUDGET_CODE)).toBe(true);
  });
});

/**
 * The fifth publishability condition, on THIS command.
 *
 * `reach` withholding its absence lists over a guard nothing decided while
 * `check-behaviour` wrote `pass` and `exhaustive` over the same machine was the
 * tool contradicting itself between two commands on one file — and a `pass`
 * with no reason to doubt it is the worse half of the contradiction, because it
 * is the one somebody acts on. Both halves are pinned here: the gate, and the
 * two controls that stop it firing where the walk DID decide.
 */
describe('a pass needs every guard decided, not only every bound unspent', () => {
  /** `s0 -go-> s1` under a guard, and `mode` valued or not. */
  function guarded(value?: number): { model: Model; machineId: ElementId } {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Modes');
    if (value !== undefined) f.attribute('mode', sm.id, { type: 'Integer', value });
    const idle = f.state('idle', sm.id);
    const hazard = f.state('hazard', sm.id);
    f.transition(idle.id, hazard.id, { ownerId: sm.id, guard: 'mode == 3' });
    return { model: m, machineId: sm.id };
  }
  const absence = prop({ pattern: 'absence', scope: 'globally', p: 'state hazard' });

  it('reports inconclusive rather than pass, and never prints `exhaustive`', () => {
    const { model, machineId } = guarded();
    const row = checkProperty(model, machineId, absence);
    expect(row.claim).toBe('inconclusive');
    expect(row.code).toBe(GUARD_UNDETERMINED_CODE);
    expect(row.exhaustive).toBe(false);
    expect(row.qualification).toContain('undetermined under');
    expect(row.qualification, 'a walk that decided nothing was called exhaustive').not.toContain(
      'exhaustive',
    );
    // The sentence has to name the guard and the missing name, and say it is
    // not a pass — a reader who is only told "inconclusive" raises a bound.
    expect(row.detail).toContain('mode == 3');
    expect(row.detail).toContain('`mode`');
    expect(row.detail).toContain('NOT a pass');
    expect(row.witness).toEqual([]);
  });

  it('is NOT the bound row: the two are fixed differently and say so', () => {
    const { model, machineId } = guarded();
    const row = checkProperty(model, machineId, absence);
    expect(row.code).not.toBe(BOUND_EXHAUSTED_CODE);
    expect(row.boundHit).toBe('none');
    // `--allow-inconclusive` is scoped to timeout and unsupported-construct, so
    // naming this row `verification/bound-exhausted` would not have laundered
    // it — but it would have sent an author to raise `--max-configs` over a
    // walk that finished.
    expect(row.detail).not.toContain('--max-configs');
  });

  it('a guard that is genuinely false still passes, exhaustively', () => {
    // The over-firing control. `mode = 4` decides `mode == 3` FALSE, so `hazard`
    // really is never entered and the pass is earned.
    const { model, machineId } = guarded(4);
    const row = checkProperty(model, machineId, absence);
    expect(row.claim).toBe('pass');
    expect(row.exhaustive).toBe(true);
    expect(row.qualification).toContain('exhaustive under');
  });

  it('a guard that holds refutes it, with a witness', () => {
    const { model, machineId } = guarded(3);
    const row = checkProperty(model, machineId, absence);
    expect(row.claim).toBe('fail');
    expect(row.witness.length).toBeGreaterThan(1);
  });

  it('the report counts it undecided and exits 2, and the row reaches a reader', () => {
    const { model, machineId } = guarded();
    const rep = behaviourReport(model, {
      machineId,
      pattern: 'pattern=absence, scope=globally, p=state hazard',
    });
    expect(rep.counts).toMatchObject({ passed: 0, failed: 0, vacuous: 0, inconclusive: 1 });
    // Inconclusive is exit 2 by the lane's contract, and no flag lowers this
    // one: `--allow-inconclusive` is scoped to `verification/timeout` and
    // `verification/unsupported-construct`.
    expect(rep.exitCode).toBe(2);
    expect(rep.diagnostics.map((d) => d.code)).toContain(GUARD_UNDETERMINED_CODE);
  });
});

/* ═══════════ `cover` — the guarantee class, and the polarity it fixes ═══════════ */

/** One corpus model, loaded with the standard library so the fixture reads as a file would. */
async function loadFixture(name: string): Promise<{ model: Model; machineOf: (qname: string) => ElementId }> {
  const file = `test/fixtures/verification/models/${name}`;
  const text = readFileSync(resolve(process.cwd(), file), 'utf8');
  const r = await loadModelText(text, { fileName: file, library: 'none' });
  expect(r.report.diagnostics, `${file} does not load cleanly`).toEqual([]);
  const model = r.model!;
  return {
    model,
    machineOf: (qname) => {
      const m = stateMachinesIn(model).find((el) => model.qualifiedName(el.id) === qname);
      expect(m, `${file} declares no machine ${qname}`).toBeDefined();
      return m!.id;
    },
  };
}

describe('`cover` — a positive reachability intent gets a claim word of its own', () => {
  const cover = prop({ pattern: 'cover', scope: 'globally', p: 'state failsafe' });
  const absence = prop({ pattern: 'absence', scope: 'globally', p: 'state failsafe' });

  it('THE POLARITY REGRESSION: the design that reaches failsafe is `covered`, the one that cannot is `not-covered` — and `absence` says the opposite of both', async () => {
    // Before this commit the only spelling of "can this design reach
    // failsafe?" was `absence of state failsafe`, which is red on the design
    // that satisfies the intent and green on the one that violates it. Both
    // polarities in one case, so a rename that kept the inversion is red here.
    const reachable = await loadFixture('cover-reachable.sysml');
    const sealed = await loadFixture('cover-sealed.sysml');
    const rId = reachable.machineOf('CoverProbe::Reachable::Modes');
    const sId = sealed.machineOf('CoverProbe::Sealed::Modes');

    const covered = checkProperty(reachable.model, rId, cover);
    expect(covered.claim).toBe('covered');
    expect(covered.code).toBeNull();
    expect(covered.patternClass).toBe('guarantee');
    expect(covered.witness.map((w) => w.leaf!.name)).toEqual(['idle', 'armed', 'failsafe']);
    expect(covered.detail).toContain('covered — witness trace of 2 step(s)');

    const notCovered = checkProperty(sealed.model, sId, cover);
    expect(notCovered.claim).toBe('not-covered');
    expect(notCovered.code).toBe('verification/not-covered');
    expect(notCovered.witness).toEqual([]);
    expect(notCovered.detail).toContain('not covered under {maxConfigs 10000');

    // The inverse, asserted in the same case: `absence` refutes the reachable
    // design and passes the sealed one.
    expect(checkProperty(reachable.model, rId, absence).claim).toBe('fail');
    expect(checkProperty(sealed.model, sId, absence).claim).toBe('pass');
  });

  it('never routes `not-covered` through the `fail` branch, and never exits 1 without the flag', async () => {
    const sealed = await loadFixture('cover-sealed.sysml');
    const machineId = sealed.machineOf('CoverProbe::Sealed::Modes');
    const plain = behaviourReport(sealed.model, {
      machineId,
      pattern: 'pattern=cover, scope=globally, p=state failsafe',
    });
    expect(plain.counts).toMatchObject({ failed: 0, notCovered: 1, covered: 0, inconclusive: 0 });
    expect(plain.exitCode).toBe(2);
    expect(plain.properties[0].claim).toBe('not-covered');
    expect(plain.properties[0].code).not.toBe('verification/refuted');
    expect(plain.diagnostics.map((d) => `${d.severity} ${d.code}`)).toEqual([`info ${NOT_COVERED_CODE}`]);
    // And `covered` is never laundered into `pass`.
    const reachable = await loadFixture('cover-reachable.sysml');
    const green = behaviourReport(reachable.model, {
      machineId: reachable.machineOf('CoverProbe::Reachable::Modes'),
      pattern: 'pattern=cover, scope=globally, p=state failsafe',
    });
    expect(green.counts).toMatchObject({ passed: 0, covered: 1, failed: 0 });
    expect(green.exitCode).toBe(0);
    expect(green.diagnostics).toEqual([]);
  });

  it('`--cover-required` raises the exit code and never the claim: byte-identical words, 1 vs 2, two findings', async () => {
    const sealed = await loadFixture('cover-sealed.sysml');
    const machineId = sealed.machineOf('CoverProbe::Sealed::Modes');
    const pattern = 'pattern=cover, scope=globally, p=state failsafe';
    const plain = behaviourReport(sealed.model, { machineId, pattern });
    const required = behaviourReport(sealed.model, { machineId, pattern, coverRequired: true });
    expect(plain.exitCode).toBe(2);
    expect(required.exitCode).toBe(1);
    expect(required.coverRequired).toBe(true);
    // Same claim word, same code, same detail, same sentence — the flag moved
    // the exit code and added one error, and nothing else.
    expect(required.properties[0].claim).toBe(plain.properties[0].claim);
    expect(required.properties[0].claim).toBe('not-covered');
    expect(required.properties[0].code).toBe(plain.properties[0].code);
    expect(required.properties[0].detail).toBe(plain.properties[0].detail);
    expect(required.counts).toEqual(plain.counts);
    // TWO findings on the flagged run, not a substitution: the info row the
    // plain run prints survives, and the error is ADDED beside it. Promoting
    // the row to `fail` would have printed `verification/refuted` about a
    // design that violates nothing.
    expect(plain.diagnostics.map((d) => `${d.severity} ${d.code}`)).toEqual([`info ${NOT_COVERED_CODE}`]);
    expect(required.diagnostics.map((d) => `${d.severity} ${d.code}`)).toEqual([
      `error ${COVER_REQUIRED_CODE}`,
      `info ${NOT_COVERED_CODE}`,
    ]);
    expect(required.diagnostics.map((d) => d.code)).not.toContain('verification/refuted');
    // And the flag turns nothing ELSE red: a `covered` row is still exit 0.
    const reachable = await loadFixture('cover-reachable.sysml');
    const green = behaviourReport(reachable.model, {
      machineId: reachable.machineOf('CoverProbe::Reachable::Modes'),
      pattern,
      coverRequired: true,
    });
    expect(green.exitCode).toBe(0);
    expect(green.diagnostics).toEqual([]);
  });

  it('the bound frontier, from both sides: a witness at depth d needs maxConfigs ≥ d, and the sealed machine is never `not-covered` below exhaustion', async () => {
    const reachable = await loadFixture('cover-reachable.sysml');
    const rId = reachable.machineOf('CoverProbe::Reachable::Modes');
    // The witness is 2 steps deep. The violation check runs on a freshly
    // stepped successor, but that successor is only enqueued past the config
    // bound, and `seen` starts holding the root — so `--max-configs 1` never
    // reaches the second step and `2` does. Asserted from both sides rather
    // than assumed: the draft's "`--max-configs 1` keeps `covered`" was false.
    const atD = checkProperty(reachable.model, rId, cover, { maxConfigs: 2 });
    expect(atD.claim).toBe('covered');
    expect(atD.witness).toHaveLength(3);
    // `covered` STANDS ON A PARTIAL WALK, for the reason `fail` does: a bound
    // can hide a witness and can never invent one. The row reads no member of
    // the bound family, and says so in its qualification.
    expect(atD.exhaustive).toBe(false);
    expect(atD.qualification).toContain('partial under {maxConfigs 2');
    const below = checkProperty(reachable.model, rId, cover, { maxConfigs: 1 });
    expect(below.claim).toBe('inconclusive');
    expect(below.code).toBe(BOUND_EXHAUSTED_CODE);
    expect(below.witness).toEqual([]);

    // The sealed machine below exhaustion is INCONCLUSIVE, not `not-covered`:
    // A5 is a decreasing absence and is withheld exactly where `pass` is.
    const sealed = await loadFixture('cover-sealed.sysml');
    const sId = sealed.machineOf('CoverProbe::Sealed::Modes');
    const partial = checkProperty(sealed.model, sId, cover, { maxConfigs: 1 });
    expect(partial.claim).toBe('inconclusive');
    expect(partial.code).toBe(BOUND_EXHAUSTED_CODE);
    expect(partial.detail).toContain('the not-covered claim is not made');
    expect(partial.detail).not.toContain('not covered under');
    expect(checkProperty(sealed.model, sId, cover).claim).toBe('not-covered');
  });

  it('publishes two LABELLED counts, equal only where they should be', async () => {
    // `configs` is the product states seen UP TO the witness — the search
    // returns at the first breach — and `machineConfigs` is the walk's own
    // count. On the reachable probe the witness is found before the product
    // space is spanned, so the two differ; on the sealed one the search ran to
    // exhaustion and they agree. Neither sentence quotes `configs` as a total.
    const reachable = await loadFixture('cover-reachable.sysml');
    const r = checkProperty(reachable.model, reachable.machineOf('CoverProbe::Reachable::Modes'), cover);
    expect(r.machineConfigs).toBe(3);
    expect(r.configs).toBe(2);
    expect(r.configs).not.toBe(r.machineConfigs);
    const sealed = await loadFixture('cover-sealed.sysml');
    const s = checkProperty(sealed.model, sealed.machineOf('CoverProbe::Sealed::Modes'), cover);
    expect(s.machineConfigs).toBe(2);
    expect(s.configs).toBe(2);
    expect(s.detail).toContain(`over ${s.machineConfigs} configuration(s)`);
    // The row that reached no walk carries the field too, at zero.
    const refused = checkProperty(sealed.model, sealed.machineOf('CoverProbe::Sealed::Modes'), prop({ pattern: 'nope', scope: 'globally', p: 'state failsafe' }));
    expect(refused.machineConfigs).toBe(0);
  });

  /** `{after(5)} idle → A` declared BEFORE `{after(10)} idle → B`: the interpreter never enters `B`. */
  function twoDwell(guard?: string): { model: Model; machineId: ElementId } {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Dwells');
    const idle = f.state('idle', sm.id);
    const a = f.state('A', sm.id);
    const b = f.state('B', sm.id);
    f.transition(idle.id, a.id, { ownerId: sm.id, trigger: 'after(5)', ...(guard === undefined ? {} : { guard }) });
    f.transition(idle.id, b.id, { ownerId: sm.id, trigger: 'after(10)' });
    return { model: m, machineId: sm.id };
  }

  it('the two-dwell machine (sm-clock): B is entered on no run; a witness that does not replay on the abstract clock is no cover; A replays', () => {
    // `after(5)`, which has no guard, always fires before `after(10)`: B is entered on NO run, and the walk says so.
    const plain = twoDwell();
    expect(checkProperty(plain.model, plain.machineId, prop({ pattern: 'cover', scope: 'globally', p: 'state B' })).claim).toBe('not-covered');
    // With a guard on it, which the rule does not look into, the walk offers `after(10)` as an event and finds a one-step witness
    // into `B`; the interpreter's tick clock fires `after(5)` first, so the cover is withheld.
    const { model, machineId } = twoDwell('true');
    expect(exploreMachine(model, machineId).timedTransitions.size).toBeGreaterThan(0);
    const row = checkProperty(model, machineId, prop({ pattern: 'cover', scope: 'globally', p: 'state B' }));
    expect(row.claim).toBe('inconclusive');
    expect(row.code).toBe('verification/witness-not-replayed');
    expect(row.witness).toEqual([]);
    const ok = checkProperty(model, machineId, prop({ pattern: 'cover', scope: 'globally', p: 'state A' }));
    expect(ok.claim).toBe('covered');
  });

  it('the row-1 disjunction: a timed machine whose witness fired no dwell keeps the bare wording, with the environment sentence beside it', () => {
    // `timedLabels` is non-empty here — `after(5)` leaves `target` — but the
    // witness into `target` fired `abort`, not a dwell. The draft's two rows
    // left this shape matched by neither; the disjunction puts it on row 1.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Mixed');
    const idle = f.state('idle', sm.id);
    const target = f.state('target', sm.id);
    const sink = f.state('sink', sm.id);
    f.transition(idle.id, target.id, { ownerId: sm.id, trigger: 'abort' });
    f.transition(target.id, sink.id, { ownerId: sm.id, trigger: 'after(5)' });
    const walk = exploreMachine(m, sm.id);
    expect(walk.timedLabels.has('after(5)')).toBe(true);
    const row = checkProperty(m, sm.id, prop({ pattern: 'cover', scope: 'globally', p: 'state target' }));
    expect(row.claim).toBe('covered');
    expect(row.witness.map((w) => w.event)).toEqual(['-', 'abort']);
    expect(row.detail).toContain(SEMANTICS_ADMITS);
    expect(row.detail, 'the walk-admits wording on a witness that crossed no dwell').not.toContain(WALK_ADMITS);
    // The witness consumed a trigger, so "reachable" is never said bare: the
    // environment sentence prints beside it, naming the trigger it consumed.
    expect(row.detail).toContain(environmentSentence(['abort']));
    expect(row.detail).not.toContain(DWELL_SENTENCE);
    // And the sink, entered only across the dwell, is row 2.
    const viaDwell = checkProperty(m, sm.id, prop({ pattern: 'cover', scope: 'globally', p: 'state sink' }));
    expect(viaDwell.claim).toBe('covered');
    expect(viaDwell.detail).toContain(WALK_ADMITS);
    expect(viaDwell.detail).toContain(environmentSentence(['abort']));
    expect(viaDwell.detail).toContain(DWELL_SENTENCE);
  });

  it('names the triggers a witness consumed in trace order, each once, and never a dwell', () => {
    // The rider builds its list leaf-first and reverses it, deduplicating —
    // a branch no corpus machine reached, because none yields a cover witness
    // that consumes two triggers or one twice. Two factory machines do: the
    // sentence must read `go` then `abort` (the order the trace fired them,
    // not the order the backward walk met them), and a trigger consumed at
    // two steps is named once, because the sentence is about the environment
    // that offered it, not about the steps.
    const two = new Model();
    const tf = new ModelFactory(two);
    const tsm = tf.stateDef('TwoTriggers');
    const tIdle = tf.state('idle', tsm.id);
    const tMid = tf.state('mid', tsm.id);
    const tDone = tf.state('done', tsm.id);
    tf.transition(tIdle.id, tMid.id, { ownerId: tsm.id, trigger: 'go' });
    tf.transition(tMid.id, tDone.id, { ownerId: tsm.id, trigger: 'abort' });
    const ordered = checkProperty(two, tsm.id, prop({ pattern: 'cover', scope: 'globally', p: 'state done' }));
    expect(ordered.claim).toBe('covered');
    expect(ordered.witness.map((w) => w.event)).toEqual(['-', 'go', 'abort']);
    expect(ordered.detail).toContain(environmentSentence(['go', 'abort']));
    expect(ordered.detail, 'the backward walk’s order, printed').not.toContain(environmentSentence(['abort', 'go']));

    const twice = new Model();
    const wf = new ModelFactory(twice);
    const wsm = wf.stateDef('Twice');
    const wIdle = wf.state('idle', wsm.id);
    const wMid = wf.state('mid', wsm.id);
    const wDone = wf.state('done', wsm.id);
    wf.transition(wIdle.id, wMid.id, { ownerId: wsm.id, trigger: 'go' });
    wf.transition(wMid.id, wDone.id, { ownerId: wsm.id, trigger: 'go' });
    const once = checkProperty(twice, wsm.id, prop({ pattern: 'cover', scope: 'globally', p: 'state done' }));
    expect(once.claim).toBe('covered');
    expect(once.witness.map((w) => w.event)).toEqual(['-', 'go', 'go']);
    expect(once.detail).toContain(environmentSentence(['go']));
    expect(once.detail, 'a trigger consumed twice, named twice').not.toContain(environmentSentence(['go', 'go']));
  });

  it('prints the simulator sentence beside every `covered` on a machine with a choice point, and nowhere else', async () => {
    // `FlightModes` has two completion transitions enabled at `autonomous`;
    // the simulator takes the first and never enters `failsafe`. The cover is
    // witnessed on the machine's semantics, and the row says the run may be
    // one `simulate` never produces.
    const text = readFileSync(resolve(process.cwd(), 'examples/uav-isr.sysml'), 'utf8');
    const r = await loadModelText(text, { fileName: 'examples/uav-isr.sysml' });
    const fm = stateMachinesIn(r.model!).find((el) => el.declaredName === 'FlightModes')!;
    const row = checkProperty(r.model!, fm.id, cover);
    expect(row.claim).toBe('covered');
    expect(row.detail).toContain(SIMULATOR_SENTENCE);
    // The probe has no choice point, so the sentence is absent there.
    const reachable = await loadFixture('cover-reachable.sysml');
    const plain = checkProperty(reachable.model, reachable.machineOf('CoverProbe::Reachable::Modes'), cover);
    expect(plain.detail).not.toContain(SIMULATOR_SENTENCE);
  });

  it('the unset-guard fixture: `inconclusive` under the guard code, the census counts the exposure, and the flag spends no 1', async () => {
    // §3.1's prose says `not covered`; the tree says otherwise, and the
    // register wins: the `!guardsDecided` branch fires first and A5 reads
    // `decreasingOk`, which includes `guardsDetermined`. So the honest row is
    // inconclusive / guard-undetermined / exit 2 — flag or no flag — with the
    // exposure COUNTED on the census rather than argued about.
    const g = await loadFixture('guard-undetermined.sysml');
    const ctrl = g.machineOf('GuardProbe::Ctrl::Modes');
    const hazard = prop({ pattern: 'cover', scope: 'globally', p: 'state hazard' });
    const withheld = checkProperty(g.model, ctrl, hazard);
    expect(withheld.claim).toBe('inconclusive');
    expect(withheld.code).toBe(GUARD_UNDETERMINED_CODE);
    expect(withheld.claim).not.toBe('not-covered');
    expect(withheld.cover).toEqual({ atomKind: 'state', scope: 'globally', coverUnreached: 1, coverUnreachedBehindUndefinedGuard: 1 });
    const required = behaviourReport(g.model, {
      machineId: ctrl,
      pattern: 'pattern=cover, scope=globally, p=state hazard',
      coverRequired: true,
    });
    expect(required.exitCode).toBe(2);
    expect(required.counts).toMatchObject({ inconclusive: 1, notCovered: 0 });
    expect(required.diagnostics.map((d) => d.code)).not.toContain(COVER_REQUIRED_CODE);
    // The mirror: `= 3` gives a bare `covered`, so clause (d) tracks the
    // declared literal and not the guard text.
    const fires = checkProperty(g.model, g.machineOf('GuardProbe::Fires::Modes'), hazard);
    expect(fires.claim).toBe('covered');
    expect(fires.detail).toContain(SEMANTICS_ADMITS);
    expect(fires.cover).toMatchObject({ coverUnreached: 0, coverUnreachedBehindUndefinedGuard: 0 });
    // And the sealed probe's exposure is zero: its unreached state has an
    // inbound edge nobody guards.
    const sealed = await loadFixture('cover-sealed.sysml');
    const s = checkProperty(sealed.model, sealed.machineOf('CoverProbe::Sealed::Modes'), cover);
    expect(s.cover).toMatchObject({ coverUnreached: 1, coverUnreachedBehindUndefinedGuard: 0 });
  });

  it('the refusal sentence is counted, not universal: a state behind a DECIDED guard, an unguarded edge or nothing at all is not behind an undecided one', () => {
    // `mode` has no value, so `if mode == 3` is undecided; `k = 4` decides
    // `if k == 3` FALSE; `downstream` sits behind an unguarded edge out of
    // `hazard`; `orphan` has no inbound edge. Four unreached states, ONE of
    // them behind an undecided guard — and the sentence used to say "every
    // unreached state of this cover sits behind" one, a universal nothing
    // computed. The census carries both numbers so the sentence is a fraction
    // a reader can check against the model.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Modes');
    f.attribute('k', sm.id, { type: 'Integer', value: 4 });
    const idle = f.state('idle', sm.id);
    const hazard = f.state('hazard', sm.id);
    const downstream = f.state('downstream', sm.id);
    const sealed = f.state('sealed', sm.id);
    f.state('orphan', sm.id);
    f.transition(idle.id, hazard.id, { ownerId: sm.id, guard: 'mode == 3' });
    f.transition(hazard.id, downstream.id, { ownerId: sm.id });
    f.transition(idle.id, sealed.id, { ownerId: sm.id, guard: 'k == 3' });
    const row = checkProperty(m, sm.id, prop({ pattern: 'cover', scope: 'globally', p: 'state hazard' }));
    expect(row.claim).toBe('inconclusive');
    expect(row.code).toBe(GUARD_UNDETERMINED_CODE);
    expect(row.cover).toEqual({ atomKind: 'state', scope: 'globally', coverUnreached: 4, coverUnreachedBehindUndefinedGuard: 1 });
    const sentence = coverRequiredRefusal(row.cover!);
    expect(sentence).toContain(
      '--cover-required not applied: this cover is inconclusive under verification/guard-undetermined, not `not covered`',
    );
    expect(sentence).toContain('1 of its 4 unreached state(s) sits behind a guard over an attribute with no declared value');
    expect(sentence, 'a universal nothing computed').not.toContain('every unreached state');
    expect(sentence).toContain('exit 2, not 1');

    // The census-0 shape: the undecided edge leads back to a state the walk
    // reached anyway, and the cover names an orphan. The flag declined on this
    // row exactly as on the one above, and the sentence says so at `0 of 1`
    // rather than printing nothing.
    const m2 = new Model();
    const f2 = new ModelFactory(m2);
    const sm2 = f2.stateDef('Modes');
    const idle2 = f2.state('idle', sm2.id);
    const hazard2 = f2.state('hazard', sm2.id);
    f2.state('orphan', sm2.id);
    f2.transition(idle2.id, hazard2.id, { ownerId: sm2.id });
    const back = f2.transition(hazard2.id, idle2.id, { ownerId: sm2.id, guard: 'mode == 3' });
    m2.update(back.id, { declaredName: 'back' });
    const zero = checkProperty(m2, sm2.id, prop({ pattern: 'cover', scope: 'globally', p: 'state orphan' }));
    expect(zero.claim).toBe('inconclusive');
    expect(zero.code).toBe(GUARD_UNDETERMINED_CODE);
    expect(zero.cover).toEqual({ atomKind: 'state', scope: 'globally', coverUnreached: 1, coverUnreachedBehindUndefinedGuard: 0 });
    expect(coverRequiredRefusal(zero.cover!)).toContain('0 of its 1 unreached state(s) sit behind');

    // And nothing unreached at all — the atom is the undecided transition
    // itself, which never fired: the sentence still reads as a sentence.
    const fires = checkProperty(m2, sm2.id, prop({ pattern: 'cover', scope: 'globally', p: 'fires back' }));
    expect(fires.claim).toBe('inconclusive');
    expect(fires.code).toBe(GUARD_UNDETERMINED_CODE);
    expect(fires.cover).toMatchObject({ atomKind: 'fires', coverUnreached: 1, coverUnreachedBehindUndefinedGuard: 0 });
    const sm3 = f2.stateDef('Tight');
    const i3 = f2.state('idle', sm3.id);
    const h3 = f2.state('hazard', sm3.id);
    f2.transition(i3.id, h3.id, { ownerId: sm3.id });
    const back3 = f2.transition(h3.id, i3.id, { ownerId: sm3.id, guard: 'mode == 3' });
    m2.update(back3.id, { declaredName: 'back' });
    const none = checkProperty(m2, sm3.id, prop({ pattern: 'cover', scope: 'globally', p: 'fires back' }));
    expect(none.claim).toBe('inconclusive');
    expect(none.cover).toMatchObject({ coverUnreached: 0, coverUnreachedBehindUndefinedGuard: 0 });
    expect(coverRequiredRefusal(none.cover!)).toContain('no state of this machine is unreached');
  });

  it('covers a `fires T` atom, an expression atom, and a `between` scope — the shapes `reach` cannot answer', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Atoms');
    const idle = f.state('idle', sm.id);
    const busy = f.state('busy', sm.id);
    const t = f.transition(idle.id, busy.id, { ownerId: sm.id, trigger: 'go' });
    m.update(t.id, { declaredName: 'starting' });
    const one = (p: string) => checkProperty(m, sm.id, prop({ pattern: 'cover', scope: 'globally', p }));
    expect(one('fires starting').claim).toBe('covered');
    expect(one('fires starting').cover!.atomKind).toBe('fires');
    expect(one('1 == 1').claim).toBe('covered');
    expect(one('1 == 1').witness).toHaveLength(1);
    expect(one('1 == 1').cover!.atomKind).toBe('expression');
    expect(one('1 == 2').claim).toBe('not-covered');

    // A cover under `between`: the witness EXTENDS TO THE CLOSING R, because
    // `between` establishes nothing until the segment closes (Dwyer's
    // reading, shared with `absence`). Recorded in CONFORMANCE §8.5.
    const { model, machineId } = buildChain();
    const between = checkProperty(
      model,
      machineId,
      prop({ pattern: 'cover', scope: 'between', p: 'state C', q: 'state B', r: 'state D' }),
    );
    expect(between.claim).toBe('covered');
    expect(between.cover!.scope).toBe('between');
    expect(between.witness.map((w) => w.leaf!.name)).toEqual(['A', 'B', 'C', 'D']);
    // A `between` whose segment never closes is vacuous, exactly as for
    // `absence`: nothing was witnessed and nothing was decided.
    const open = checkProperty(
      model,
      machineId,
      prop({ pattern: 'cover', scope: 'between', p: 'state C', q: 'state B', r: 'state E' }),
    );
    expect(open.claim).toBe('vacuous');
  });

  it('reads a `pattern = "cover"` carrier, and round-trips it idempotently from the second save', async () => {
    const SRC = `package Modes {
    state def M {
        @SysproseVerification::PropertyPattern {
            attribute pattern = "cover";
            attribute scope = "globally";
            attribute p = "state failsafe";
        }
        state standby;
        state failsafe;
        transition standby -> failsafe;
    }
}
`;
    const first = await loadModelText(SRC, { fileName: 'c.sysml', library: 'none' });
    expect(first.report.diagnostics.map((d) => d.code)).toEqual(['mapper/transition-arrow']);
    const machineId = stateMachinesIn(first.model!)[0].id;
    expect(propertiesOf(first.model!, machineId)[0]).toMatchObject({ pattern: 'cover', source: 'model' });
    const rep = behaviourReport(first.model!, { machineId });
    expect(rep.properties[0].claim).toBe('covered');
    expect(rep.properties[0].property.source).toBe('model');
    expect(rep.exitCode).toBe(0);
    const once = serializeModel(first.model!);
    const second = await loadModelText(once, { fileName: 'c.sysml', library: 'none' });
    expect(serializeModel(second.model!)).toBe(once);
    expect(once).toContain('attribute pattern = "cover";');
  });

  /** Every behaviour run this file's cover cases make, for the two cross-cutting guards below. */
  async function everyBehaviourRun(): Promise<BehaviourReport[]> {
    const runs: BehaviourReport[] = [];
    const push = (model: Model, opts: BehaviourOptions) => runs.push(behaviourReport(model, opts));
    const reachable = await loadFixture('cover-reachable.sysml');
    const sealed = await loadFixture('cover-sealed.sysml');
    const guard = await loadFixture('guard-undetermined.sysml');
    const chain = buildChain();
    const dwell = twoDwell();
    const c = 'pattern=cover, scope=globally, p=state failsafe';
    const rId = reachable.machineOf('CoverProbe::Reachable::Modes');
    const sId = sealed.machineOf('CoverProbe::Sealed::Modes');
    for (const coverRequired of [false, true]) {
      for (const strictVacuity of [false, true]) {
        push(reachable.model, { machineId: rId, pattern: c, coverRequired, strictVacuity });
        push(reachable.model, { machineId: rId, pattern: c, coverRequired, strictVacuity, maxConfigs: 1 });
        push(reachable.model, { machineId: rId, pattern: 'pattern=absence, scope=globally, p=state failsafe', coverRequired, strictVacuity });
        push(sealed.model, { machineId: sId, pattern: c, coverRequired, strictVacuity });
        push(sealed.model, { machineId: sId, pattern: c, coverRequired, strictVacuity, maxConfigs: 1 });
        push(sealed.model, { machineId: sId, pattern: 'pattern=absence, scope=globally, p=state failsafe', coverRequired, strictVacuity });
        push(sealed.model, { machineId: sId, pattern: 'pattern=cover, scope=before, p=state armed, r=state failsafe', coverRequired, strictVacuity });
        push(sealed.model, { machineId: sId, pattern: 'pattern=existence, scope=globally, p=state failsafe', coverRequired, strictVacuity });
        push(sealed.model, { machineId: sId, pattern: 'pattern=nope, scope=globally, p=state failsafe', coverRequired, strictVacuity });
        push(sealed.model, { machineId: sId, pattern: 'pattern=cover, scope=globally, p=state nowhere', coverRequired, strictVacuity });
        push(sealed.model, { machineId: sId, coverRequired, strictVacuity });
        for (const part of ['Ctrl', 'Decided', 'Fires']) {
          push(guard.model, { machineId: guard.machineOf(`GuardProbe::${part}::Modes`), pattern: 'pattern=cover, scope=globally, p=state hazard', coverRequired, strictVacuity });
        }
        push(chain.model, { machineId: chain.machineId, pattern: 'pattern=cover, scope=between, p=state C, q=state B, r=state E', coverRequired, strictVacuity });
        push(chain.model, { machineId: chain.machineId, pattern: 'pattern=precedence, scope=globally, p=state E, s=state B', coverRequired, strictVacuity });
        push(dwell.model, { machineId: dwell.machineId, pattern: 'pattern=cover, scope=globally, p=state B', coverRequired, strictVacuity });
      }
    }
    return runs;
  }

  it('THE COUNTS-SUM GUARD: the six buckets sum to the row count on every behaviour run', async () => {
    // A word added to `PropertyClaim` and to no bucket leaves every count at
    // zero with rows present, which falls through the exit ternary to 0 — a
    // green run that decided nothing. Every claim word this file reaches is
    // exercised above, with and without both flags.
    const runs = await everyBehaviourRun();
    const claims = new Set<string>();
    for (const r of runs) {
      const { passed, failed, vacuous, inconclusive, covered, notCovered } = r.counts;
      expect(passed + failed + vacuous + inconclusive + covered + notCovered, JSON.stringify(r.counts)).toBe(r.properties.length);
      for (const p of r.properties) claims.add(p.claim);
      // And the exit code is a function of the buckets alone (§2.2).
      const want =
        failed > 0 ? 1 : r.coverRequired && notCovered > 0 ? 1 : vacuous > 0 || inconclusive > 0 || notCovered > 0 || r.properties.length === 0 ? 2 : 0;
      expect(r.exitCode, JSON.stringify(r.counts)).toBe(want);
    }
    expect([...claims].sort()).toEqual(['covered', 'fail', 'inconclusive', 'not-covered', 'pass', 'vacuous']);
  });

  it('THE EMITTED-SEVERITY GUARD: every diagnostic a behaviour run emits carries the catalogue’s severity for its code', async () => {
    // §2.2 assumed this assertion existed; it did not. The findings loop used
    // to derive severity from the CLAIM with per-branch overrides, so a code
    // catalogued `error` could be emitted `info` — and the catalogue guard
    // compares two constants, never an emitted diagnostic. Now it does.
    const runs = await everyBehaviourRun();
    const seen = new Set<string>();
    for (const r of runs) {
      for (const d of r.diagnostics) {
        expect(d.code, 'a behaviour finding carries no code').toBeDefined();
        const entry = diagnosticCode(d.code!);
        expect(entry, `${d.code} is not in the catalogue`).toBeDefined();
        expect(d.severity, `${d.code} emitted at the wrong severity`).toBe(entry!.severity);
        seen.add(`${d.severity} ${d.code}`);
      }
    }
    // The case the plan names: a `--cover-required` run prints the error, not
    // an info line — and the guard-undetermined row is the WARNING the
    // catalogue says it is.
    expect(seen).toContain(`error ${COVER_REQUIRED_CODE}`);
    expect(seen).not.toContain(`info ${COVER_REQUIRED_CODE}`);
    expect(seen).toContain(`info ${NOT_COVERED_CODE}`);
    expect(seen).toContain(`warning ${GUARD_UNDETERMINED_CODE}`);
    expect(seen).toContain('error verification/refuted');
    expect(seen).toContain('error verification/vacuous-property');
  });

  it('`verification/malformed-property` names every catalogue pattern and nothing outside it', () => {
    // The catalogue entry hand-copies the pattern names — `diagnostic-codes.ts`
    // imports nothing from the semantics layer — so a pattern added to
    // `PATTERNS` and not to the `when` would tell a reader, in the generated
    // reference, that it lies outside the catalogue.
    const entry = diagnosticCode('verification/malformed-property')!;
    const listed = /outside the catalogue \(([^)]*)\)/.exec(entry.when);
    expect(listed, 'the `when` no longer lists the catalogue').not.toBeNull();
    const names = [...listed![1].matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
    expect(names).toEqual(PATTERNS.map((p) => p.name));
    // And the hint offers the guarantee spelling beside the safety one.
    expect(entry.hint).toContain('pattern=cover');
  });

  it('the `covered` warrant reads the relation half and the per-step alternative, and no member of the bound family — by reflection', () => {
    // W1's condition, read off the producer's source: `relationIsTheMachines`
    // OR the per-step check on `afterDuration` (of the step's TRANSITION, never
    // its label) and `undeterminedGuards`. Nothing from the bound family, so
    // this and the frontier case above cannot become mutually unsatisfiable.
    const src = readFileSync(resolve(process.cwd(), 'src/semantics/mc/patterns.ts'), 'utf8');
    const body = /function coverWarrant\([\s\S]*?\n}\n/.exec(src);
    expect(body, 'patterns.ts no longer declares coverWarrant').not.toBeNull();
    const fn = body![0];
    expect(fn).toContain('.relationIsTheMachines');
    expect(fn).toContain('afterDuration(tr)');
    expect(fn).toContain('undeterminedGuards');
    expect(fn).not.toMatch(/afterDuration\([^)]*event/);
    for (const banned of ['decreasingOk', 'seenWhole', 'searchComplete', 'boundHit', 'walkIsExact:', '.exhaustive']) {
      expect(fn, `coverWarrant reads \`${banned}\``).not.toContain(banned);
    }
    // And the `cover` catalogue row is a guarantee sitting before the
    // liveness pair — with `recovery`, the branching row, between it and the
    // pair — so the "last two are liveness" guard stays green.
    expect(PATTERNS.map((p) => p.name)).toEqual([
      'absence',
      'universality',
      'bounded-existence',
      'precedence',
      'cover',
      'recovery',
      'existence',
      'response',
    ]);
    expect(PATTERNS.find((p) => p.name === 'cover')!.kind).toBe('guarantee');
  });
});

/* ═════════ the text of `check-behaviour` is composed beside the engine, and the terminal prints it ═════════ */

/** The command in-process with stdout and stderr kept apart. */
async function behaviourCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const realOut = process.stdout.write;
  const realErr = process.stderr.write;
  process.stdout.write = ((c: unknown) => (out.push(String(c)), true)) as typeof process.stdout.write;
  process.stderr.write = ((c: unknown) => (err.push(String(c)), true)) as typeof process.stderr.write;
  let code: number;
  try {
    code = await sysproseMain(args);
  } finally {
    process.stdout.write = realOut;
    process.stderr.write = realErr;
  }
  return { code, stdout: out.join(''), stderr: err.join('') };
}

describe('`check-behaviour` prints the lines the composer returns, byte for byte', () => {
  interface GoldenRow {
    file: string;
    machine: string;
    pattern: string;
  }
  const golden: GoldenRow[] = JSON.parse(
    readFileSync(resolve(process.cwd(), 'test/fixtures/verification/behaviour-golden-b97f391.json'), 'utf8'),
  );
  const models = new Map<string, Model>();
  async function modelOf(file: string): Promise<Model> {
    const have = models.get(file);
    if (have) return have;
    const loaded = await loadModelText(readFileSync(resolve(process.cwd(), file), 'utf8'), { fileName: file });
    expect(loaded.model, `${file} did not load`).toBeDefined();
    models.set(file, loaded.model!);
    return loaded.model!;
  }
  const machineIn = (model: Model, qn: string): ElementId => {
    const el = model.all().find((e) => model.qualifiedName(e.id) === qn);
    expect(el, `no element named ${qn}`).toBeDefined();
    return el!.id;
  };

  it('prints every golden row exactly as behaviourLines composes it', async () => {
    expect(golden).toHaveLength(84);
    for (const want of golden) {
      const model = await modelOf(want.file);
      const r = behaviourReport(model, { machineId: machineIn(model, want.machine), pattern: want.pattern });
      const got = await behaviourCli([
        'check-behaviour',
        want.file,
        '--element',
        want.machine,
        '--pattern',
        want.pattern,
      ]);
      const label = `${want.file} :: ${want.machine} :: ${want.pattern}`;
      expect(got.stdout, label).toBe(`${textOf(behaviourLines(r, { name: want.file, machineName: want.machine }))}\n`);
      expect(got.code, label).toBe(r.exitCode);
    }
  }, 300_000);

  it('prints the flag trailers and the cover-required disclosure exactly as composed', async () => {
    const file = 'test/fixtures/verification/models/guard-undetermined.sysml';
    const text = readFileSync(resolve(process.cwd(), file), 'utf8');
    const model = (await loadModelText(text, { fileName: file, library: 'none' })).model!;
    const qn = 'GuardProbe::Ctrl::Modes';
    const machineId = model.all().find((e) => model.qualifiedName(e.id) === qn)!.id;
    const pattern = 'pattern=cover, scope=globally, p=state hazard';
    const r = behaviourReport(model, { machineId, pattern, coverRequired: true, strictVacuity: true });
    const lines = behaviourLines(r, { name: file, machineName: qn });
    const got = await behaviourCli([
      'check-behaviour', file, '--no-library', '--element', qn, '--pattern', pattern, '--cover-required', '--strict-vacuity',
    ]);
    expect(got.stdout).toBe(`${textOf(lines)}\n`);
    // Both trailers and the withheld-cover sentence are lines of their own, and
    // the last of them says an answer was withheld.
    expect(lines.filter((l) => l.kind === 'flag-note').map((l) => l.text.trim().split(':')[0])).toEqual([
      '--strict-vacuity',
      '--cover-required',
    ]);
    const disclosure = lines.find((l) => l.kind === 'cover-required');
    expect(disclosure, 'no --cover-required disclosure on a cover withheld under an undecided guard').toBeDefined();
    expect(disclosure!.text).toBe(`    ${coverRequiredRefusal(r.properties[0].cover!)}`);
    expect(disclosure!.withholds).toBe(true);
  });

  it('the witness head is the CLI’s: the warrant the detail names, one line, then one line per step', async () => {
    const uav = await modelOf('examples/uav-isr.sysml');
    // A machine whose only way into `B` is a dwell the walk offers as an event:
    // factory-built, because no `.sysml` spelling exists (see the `cover` cases).
    const dwell = new Model();
    const f = new ModelFactory(dwell);
    const sm = f.stateDef('Dwells');
    const idle = f.state('idle', sm.id);
    f.transition(idle.id, f.state('B', sm.id).id, { ownerId: sm.id, trigger: 'after(10)' });
    const cases: Array<{ model: Model; machineId: ElementId; pattern: string }> = [
      { model: uav, machineId: machineIn(uav, 'UAVSurveillanceSystem::FlightModes'), pattern: 'pattern=absence, scope=globally, p=state failsafe' },
      { model: uav, machineId: machineIn(uav, 'UAVSurveillanceSystem::FlightModes'), pattern: 'pattern=cover, scope=globally, p=state failsafe' },
      { model: dwell, machineId: sm.id, pattern: 'pattern=cover, scope=globally, p=state B' },
    ];
    const seen = new Set<string>();
    for (const { model, machineId, pattern } of cases) {
      const v = behaviourReport(model, { machineId, pattern }).properties[0];
      expect(v.witness.length, pattern).toBeGreaterThan(0);
      const lines = propertyVerdictLines(v, false, 1);
      const head = lines.filter((l) => l.kind === 'witness-head');
      const warrant = v.detail.includes(WALK_ADMITS) ? WALK_ADMITS : SEMANTICS_ADMITS;
      seen.add(warrant);
      expect(head.map((l) => l.text), pattern).toEqual([`    witness — ${warrant}:`]);
      const steps = lines.filter((l) => l.kind === 'witness-step');
      expect(steps.map((l) => l.text), pattern).toEqual(v.witness.map((w) => `      ${traceLine(w)}`));
      expect(steps.map((l) => l.step), pattern).toEqual(v.witness.map((w) => w.index));
      expect(steps.map((l) => l.elementId), pattern).toEqual(v.witness.map((w) => w.leaf?.id ?? null));
      // The head sits immediately before the first step.
      expect(lines.indexOf(steps[0]) - lines.indexOf(head[0])).toBe(1);
    }
    // One run per warrant, so neither branch of the choice is unexercised.
    expect([...seen].sort()).toEqual([SEMANTICS_ADMITS, WALK_ADMITS].sort());
  });

  it('tags a line as withholding exactly where the claim says nothing was decided', async () => {
    const seen = new Set<string>();
    for (const want of golden) {
      const model = await modelOf(want.file);
      const r = behaviourReport(model, { machineId: machineIn(model, want.machine), pattern: want.pattern });
      const v = r.properties[0];
      const lines = propertyVerdictLines(v, false, 1);
      const undecided = v.claim === 'inconclusive' || v.claim === 'vacuous';
      seen.add(v.claim);
      for (const l of lines.filter((x) => x.kind === 'property' || x.kind === 'detail')) {
        expect(l.withholds, `${want.pattern} :: ${l.kind}`).toBe(undecided);
      }
      expect(lines[0].code).toBe(v.code);
      for (const l of lines.filter((x) => x.kind === 'every-run')) {
        expect(l.withholds).toBe(v.modality!.value === 'not-decided');
      }
      // Nothing else on a property block withholds, but the cover-required line.
      for (const l of lines.filter((x) => !['property', 'detail', 'every-run', 'cover-required'].includes(x.kind))) {
        expect(l.withholds, `${want.pattern} :: ${l.kind}`).toBe(false);
      }
      expect(new Set(lines.map((l) => l.block))).toEqual(new Set([1]));
    }
    // The corpus carries a decided and an undecided word, so the equivalence is not vacuous.
    expect(seen.has('inconclusive') && (seen.has('fail') || seen.has('pass'))).toBe(true);
  });

  it('exitCodeOf is the report’s arithmetic, with the flag both ways', async () => {
    const inline = [
      'test/fixtures/verification/models/cover-sealed.sysml',
      'test/fixtures/verification/models/cover-reachable.sysml',
      'test/fixtures/verification/models/guard-undetermined.sysml',
    ];
    for (const want of golden) {
      const model = await modelOf(want.file);
      for (const coverRequired of [false, true]) {
        const b = behaviourReport(model, { machineId: machineIn(model, want.machine), pattern: want.pattern, coverRequired });
        expect(exitCodeOf(b.counts, b.properties.length, coverRequired), `${want.pattern} cr=${coverRequired}`).toBe(
          b.exitCode,
        );
      }
    }
    // The inline models of this file: a carrier that is covered, and a run
    // that states nothing at all.
    const none = 'package Bare { state def M { state a; state b; transition a -> b; } }';
    const carried = `package Modes { state def M {
      @SysproseVerification::PropertyPattern { attribute pattern = "cover"; attribute scope = "globally"; attribute p = "state b"; }
      state a; state b; transition a -> b; } }`;
    for (const src of [none, carried]) {
      const loaded = await loadModelText(src, { fileName: 'x.sysml', library: 'none' });
      const machineId = stateMachinesIn(loaded.model!)[0].id;
      for (const coverRequired of [false, true]) {
        const b = behaviourReport(loaded.model!, { machineId, coverRequired });
        expect(exitCodeOf(b.counts, b.properties.length, coverRequired)).toBe(b.exitCode);
      }
    }
    for (const file of inline) {
      const loaded = await loadModelText(readFileSync(resolve(process.cwd(), file), 'utf8'), { fileName: file, library: 'none' });
      for (const m of stateMachinesIn(loaded.model!)) {
        for (const coverRequired of [false, true]) {
          const b = behaviourReport(loaded.model!, {
            machineId: m.id,
            pattern: 'pattern=cover, scope=globally, p=state failsafe',
            coverRequired,
          });
          expect(exitCodeOf(b.counts, b.properties.length, coverRequired), `${file} cr=${coverRequired}`).toBe(b.exitCode);
        }
      }
    }
    // And the table itself, so a re-ordered ternary is red without a model.
    const zero = { passed: 0, failed: 0, vacuous: 0, inconclusive: 0, covered: 0, notCovered: 0 };
    expect(exitCodeOf({ ...zero, passed: 2, covered: 1 }, 3, false)).toBe(0);
    expect(exitCodeOf({ ...zero, failed: 1, inconclusive: 3 }, 4, false)).toBe(1);
    expect(exitCodeOf({ ...zero, vacuous: 1, passed: 1 }, 2, false)).toBe(2);
    expect(exitCodeOf({ ...zero, inconclusive: 1 }, 1, false)).toBe(2);
    expect(exitCodeOf({ ...zero, notCovered: 1 }, 1, false)).toBe(2);
    expect(exitCodeOf({ ...zero, notCovered: 1 }, 1, true)).toBe(1);
    expect(exitCodeOf({ ...zero, passed: 1 }, 1, true)).toBe(0);
    expect(exitCodeOf(zero, 0, false), 'a run that checked nothing has not passed').toBe(2);
    expect(exitCodeOf(zero, 0, true)).toBe(2);
  }, 300_000);

  it('checks a property a general machine carries on the general, and says how many the specialisation does not check', async () => {
    const loaded = await loadModelText(
      `package Pg {
        state def Base {
          @SysproseVerification::PropertyPattern { attribute pattern = "cover"; attribute scope = "globally"; attribute p = "state b"; }
          state a; state b; state c;
          transition ab first a accept go then b;
        }
        state def Derived :> Base { transition bc first b accept more then c; }
      }`,
      { fileName: 'pg.sysml', library: 'none' },
    );
    const model = loaded.model!;
    const idOf = (qn: string) => model.all().find((e) => model.qualifiedName(e.id) === qn)!.id;
    const onBase = behaviourReport(model, { machineId: idOf('Pg::Base') });
    expect(onBase.properties.map((v) => [v.pattern, v.claim])).toEqual([['cover', 'covered']]);
    expect(onBase.diagnostics.map((d) => d.message)).not.toContainEqual(expect.stringContaining('not checked in'));
    const onDerived = behaviourReport(model, { machineId: idOf('Pg::Derived') });
    expect(onDerived.properties).toEqual([]);
    expect(onDerived.diagnostics.map((d) => [d.severity, d.message])).toContainEqual([
      'info',
      '`Pg::Derived`: 1 property of `Pg::Base` not checked in `Pg::Derived`.',
    ]);
  });

  describe('the inline carrier models and the refusals', () => {
    let dir: string;
    const file = (name: string) => join(dir, name);
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'sysprose-lines-'));
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    const ABSENCE = `package Modes {
    state def FlightModes {
        @SysproseVerification::PropertyPattern {
            attribute pattern = "absence";
            attribute scope = "globally";
            attribute p = "state failsafe";
        }
        state standby;
        state manual;
        state failsafe;
        transition standby -> manual;
        transition manual -> standby;
    }
}
`;
    const COVER = ABSENCE.replace('"absence"', '"cover"').replace('transition manual -> standby;', 'transition manual -> failsafe;');
    const NO_PROPERTY = 'package Bare {\n    state def M { state a; state b; transition a -> b; }\n}\n';

    it('prints the carrier models, the bare machine and the vacuous run as composed', async () => {
      const cases: Array<{ name: string; text: string; machine: string; extra: string[]; opts: Partial<BehaviourOptions> }> = [
        { name: 'absence.sysml', text: ABSENCE, machine: 'Modes::FlightModes', extra: [], opts: {} },
        { name: 'cover.sysml', text: COVER, machine: 'Modes::FlightModes', extra: [], opts: {} },
        { name: 'bare.sysml', text: NO_PROPERTY, machine: 'Bare::M', extra: [], opts: {} },
        {
          name: 'vacuous.sysml',
          text: ABSENCE,
          machine: 'Modes::FlightModes',
          extra: ['--pattern', 'pattern=absence, scope=after, p=state manual, q=state failsafe', '--strict-vacuity'],
          opts: { pattern: 'pattern=absence, scope=after, p=state manual, q=state failsafe', strictVacuity: true },
        },
      ];
      for (const c of cases) {
        writeFileSync(file(c.name), c.text);
        const loaded = await loadModelText(c.text, { fileName: file(c.name), library: 'none' });
        const machineId = stateMachinesIn(loaded.model!)[0].id;
        const r = behaviourReport(loaded.model!, { machineId, ...c.opts });
        const got = await behaviourCli(['check-behaviour', file(c.name), '--no-library', '--element', c.machine, ...c.extra]);
        const lines = behaviourLines(r, { name: file(c.name), machineName: c.machine });
        expect(got.stdout, c.name).toBe(`${textOf(lines)}\n`);
        expect(got.code, c.name).toBe(r.exitCode);
      }
      // A machine that states nothing prints its two sentences as `empty` lines.
      const bare = behaviourLines(
        behaviourReport(
          (await loadModelText(NO_PROPERTY, { fileName: 'b.sysml', library: 'none' })).model!,
          { machineId: stateMachinesIn((await loadModelText(NO_PROPERTY, { fileName: 'b.sysml', library: 'none' })).model!)[0].id },
        ),
        { name: 'b.sysml', machineName: 'Bare::M' },
      );
      expect(bare.filter((l) => l.kind === 'empty')).toHaveLength(2);
    }, 120_000);

    it('refusals are the CLI’s: the composer’s message appears in stderr as one block', async () => {
      const MODEL = `package Refusals {
    part def Holder;
    state def Alpha { state a; state b; transition a -> b; }
    state def Beta { state c; state d; transition c -> d; }
}
`;
      writeFileSync(file('refusals.sysml'), MODEL);
      const model = (await loadModelText(MODEL, { fileName: file('refusals.sysml') })).model!;
      const idOf = (qn: string) => model.all().find((e) => model.qualifiedName(e.id) === qn)!.id;
      const cases: Array<{ element: string; message: string; holder: ElementId | null; candidates: number }> = [];
      for (const element of ['Refusals::Alpha::a', 'Refusals', 'Refusals::Holder']) {
        const found = behaviourMachineFor(model, idOf(element));
        expect(found.ok, element).toBe(false);
        if (!found.ok) cases.push({ element, message: found.message, holder: found.holder, candidates: found.candidates.length });
      }
      // The three refusals the composer makes, with what each carries.
      expect(cases[0].message).toBe('`Refusals::Alpha::a` holds no state machine — it is inside `Refusals::Alpha`, which is one');
      expect(cases[0].holder).toBe(idOf('Refusals::Alpha'));
      expect(cases[1].message.split('\n')).toEqual([
        '`Refusals` holds 2 state machines:',
        '    Refusals::Alpha [StateDefinition]',
        '    Refusals::Beta [StateDefinition]',
        '  name one of them — a property is a claim about one machine.',
      ]);
      expect(cases[1].candidates).toBe(2);
      expect(cases[2]).toMatchObject({ message: '`Refusals::Holder` holds no state machine', holder: null });
      // And the terminal says exactly those words, as one block, exit 2.
      for (const c of cases) {
        const got = await behaviourCli(['check-behaviour', file('refusals.sysml'), '--element', c.element]);
        expect(got.code, c.element).toBe(2);
        expect(got.stdout, c.element).toBe('');
        expect(got.stderr, c.element).toContain(`sysprose check-behaviour: ${c.message}\n`);
      }
      // A library element is refused with the library sentence.
      const lib = await behaviourCli(['check-behaviour', file('refusals.sysml'), '--element', 'ScalarValues']);
      expect(lib.code).toBe(2);
      expect(lib.stderr).toContain(`sysprose check-behaviour: ${libraryElementRefusal('ScalarValues')}\n`);
      // No `--element` at all: the lead and the reason, in the words the composer exports.
      const none = await behaviourCli(['check-behaviour', file('refusals.sysml')]);
      expect(none.code).toBe(2);
      expect(none.stderr).toContain(`sysprose check-behaviour: ${ELEMENT_REQUIRED_LEAD}${NO_DEFAULT_MACHINE}\n`);
      // One machine is the positive control: the composer accepts it.
      expect(behaviourMachineFor(model, idOf('Refusals::Alpha')).ok).toBe(true);
    }, 120_000);
  });
});



describe('liveness: `existence` and `response` over a graph the walk saw whole (docs/04 non-goal 4)', () => {
  const { model, machineId } = buildChain();
  const row = (fields: Partial<PropertyText> & { pattern: string; scope: string }, opts = {}) =>
    checkProperty(model, machineId, prop(fields), opts);
  const chainRow = (
    n: number,
    fields: Partial<PropertyText> & { pattern: string; scope: string },
    opts = {},
  ) => {
    const chain = completionChain(n);
    return checkProperty(chain.model, chain.machineId, prop(fields), opts);
  };

  it('decides existence and response on the chain, in both directions, under a stated fairness', () => {
    const holds = row({ pattern: 'existence', scope: 'globally', p: 'state D' });
    expect(holds.claim).toBe('pass');
    expect(holds.detail).toContain('no fairness');
    expect(holds.exhaustive).toBe(true);
    expect(row({ pattern: 'response', scope: 'globally', p: 'state B', s: 'state D' }).claim).toBe('pass');
    // E is an orphan: every run stays in D forever without it.
    const miss = row({ pattern: 'existence', scope: 'globally', p: 'state E' });
    expect(miss.claim).toBe('fail');
    expect(miss.code).toBe('verification/refuted');
    expect(miss.detail).toContain('no fairness');
    expect(miss.lasso).toEqual({ prefixSteps: 3, cycleSteps: 0, stutter: true });
    // D never gets a B after it.
    const late = row({ pattern: 'response', scope: 'globally', p: 'state D', s: 'state B' });
    expect(late.claim).toBe('fail');
    expect(late.lasso?.stutter).toBe(true);
  });

  it('the lasso witness is replayed through the interpreter, like a safety witness', () => {
    const v = row({ pattern: 'existence', scope: 'globally', p: 'state E' });
    expect(replayWitness(model, machineId, v.witness, MAX_COMPLETION).replays).toBe(true);
    expect(v.witness.every((t) => t.cycle !== true)).toBe(true);
  });

  it('after Q, before R: the scopes read Dwyer, strictly', () => {
    // after C, B never holds again; before C, B holds; before B, C cannot hold.
    expect(row({ pattern: 'existence', scope: 'after', q: 'state C', p: 'state B' }).claim).toBe('fail');
    expect(row({ pattern: 'existence', scope: 'after', q: 'state B', p: 'state D' }).claim).toBe('pass');
    expect(row({ pattern: 'existence', scope: 'before', r: 'state C', p: 'state B' }).claim).toBe('pass');
    const early = row({ pattern: 'existence', scope: 'before', r: 'state B', p: 'state C' });
    expect(early.claim).toBe('fail');
    // A finite violation needs no cycle and no fairness.
    expect(early.lasso).toBeUndefined();
    expect(early.detail).toContain('no fairness assumption is needed');
    // between needs its R: a Q with no R after it says nothing.
    expect(row({ pattern: 'existence', scope: 'between', q: 'state B', r: 'state E', p: 'state D' }).claim).toBe('vacuous');
    expect(row({ pattern: 'response', scope: 'after', q: 'state A', p: 'state C', s: 'state B' }).claim).toBe('fail');
    expect(row({ pattern: 'response', scope: 'after', q: 'state A', p: 'state B', s: 'state C' }).claim).toBe('pass');
  });

  it('vacuous when nothing is ever owed, never a pass', () => {
    // E is never reached, so no P ever opens the obligation.
    expect(row({ pattern: 'response', scope: 'globally', p: 'state E', s: 'state D' }).claim).toBe('vacuous');
    // An `after` whose Q no run meets.
    expect(row({ pattern: 'existence', scope: 'after', q: 'state E', p: 'state D' }).claim).toBe('vacuous');
  });

  it('a cycle with a way out is a violation under no fairness, and the cycle is in the witness', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Ring');
    const a = f.state('A', sm.id);
    const b = f.state('B', sm.id);
    const c = f.state('C', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 't' });
    f.transition(b.id, a.id, { ownerId: sm.id, trigger: 'u' });
    f.transition(b.id, c.id, { ownerId: sm.id, trigger: 'x' });
    const v = checkProperty(m, sm.id, prop({ pattern: 'existence', scope: 'globally', p: 'state C' }));
    expect(v.claim).toBe('fail');
    expect(v.lasso).toEqual({ prefixSteps: 0, cycleSteps: 2, stutter: false });
    expect(v.witness.map((t) => t.cycle === true)).toEqual([false, true, true]);
    expect(replayWitness(m, sm.id, v.witness, MAX_COMPLETION).replays).toBe(true);
    // The way out being enabled does not rescue it: that is the "no fairness" reading, and the text says so.
    expect(v.detail).toContain('no fairness');
    // And the same machine where the cycle is forced out of (a completion exit) is decided the other way.
    const m2 = new Model();
    const f2 = new ModelFactory(m2);
    const sm2 = f2.stateDef('Line');
    const x = f2.state('X', sm2.id);
    const y = f2.state('Y', sm2.id);
    f2.transition(x.id, y.id, { ownerId: sm2.id });
    const ok = checkProperty(m2, sm2.id, prop({ pattern: 'existence', scope: 'globally', p: 'state Y' }));
    expect(ok.claim).toBe('pass');
  });

  it('decides a trigger-less completion livelock in both directions (U5)', () => {
    // THE LIFT. A trigger-less completion cycle is a lasso BOTH readings take: the interpreter's chase
    // goes round it too, and the witness replays at the user's budget. So the coarse refusal that used
    // to hide these rows is gone, and the ordinary lasso / violation / pass branches decide them. It is
    // the TRIGGER-BEARING completion cycle (a keyed walk whose chase the budget can stop) that stays
    // undecided, because the keyed walk cannot close it — asserted at the end of this case.
    const ring = () => {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Ring');
      const a = f.state('A', sm.id);
      const b = f.state('B', sm.id);
      f.transition(a.id, b.id, { ownerId: sm.id });
      f.transition(b.id, a.id, { ownerId: sm.id });
      return { model: m, machineId: sm.id };
    };
    // `A ⇄ B`, `existence B`: the cycle delivers B on its first step, and it is a lasso of the run set.
    {
      const plain = ring();
      expect(
        checkProperty(plain.model, plain.machineId, prop({ pattern: 'existence', scope: 'globally', p: 'state B' })).claim,
      ).toBe('pass');
    }
    // The response over the same cycle: every A is followed by a B.
    {
      const plain = ring();
      const resp = checkProperty(plain.model, plain.machineId, prop({ pattern: 'response', scope: 'globally', p: 'state A', s: 'state B' }));
      expect(resp.claim).toBe('pass');
    }
    // The rings the design table names, in BOTH directions: a prefix→ring passes at the state on the
    // ring, a 3-ring passes, an orphan beside a ring is refuted by the ring itself.
    {
      const m3 = new Model();
      const f3 = new ModelFactory(m3);
      const pre = f3.stateDef('Pre');
      const p0 = f3.state('P0', pre.id);
      const p1 = f3.state('P1', pre.id);
      const p2 = f3.state('P2', pre.id);
      const p3 = f3.state('P3', pre.id);
      f3.transition(p0.id, p1.id, { ownerId: pre.id });
      f3.transition(p1.id, p2.id, { ownerId: pre.id });
      f3.transition(p2.id, p3.id, { ownerId: pre.id });
      f3.transition(p3.id, p2.id, { ownerId: pre.id });
      expect(checkProperty(m3, pre.id, prop({ pattern: 'existence', scope: 'globally', p: 'state P2' })).claim).toBe('pass');
    }
    {
      const m3 = new Model();
      const f3 = new ModelFactory(m3);
      const tri = f3.stateDef('Tri');
      const t0 = f3.state('T0', tri.id);
      const t1 = f3.state('T1', tri.id);
      const t2 = f3.state('T2', tri.id);
      f3.transition(t0.id, t1.id, { ownerId: tri.id });
      f3.transition(t1.id, t2.id, { ownerId: tri.id });
      f3.transition(t2.id, t0.id, { ownerId: tri.id });
      expect(checkProperty(m3, tri.id, prop({ pattern: 'existence', scope: 'globally', p: 'state T1' })).claim).toBe('pass');
    }
    {
      // `A ⇄ B` plus an unreachable `C`: the ring runs forever without C, so `existence C` is refuted
      // by a lasso over the ring — the letter the deleted coarse refusal used to withhold.
      const model = new Model();
      const fac = new ModelFactory(model);
      const orb = fac.stateDef('Orb');
      const o0 = fac.state('A', orb.id);
      const o1 = fac.state('B', orb.id);
      fac.state('C', orb.id);
      fac.transition(o0.id, o1.id, { ownerId: orb.id });
      fac.transition(o1.id, o0.id, { ownerId: orb.id });
      const v = checkProperty(model, orb.id, prop({ pattern: 'existence', scope: 'globally', p: 'state C' }));
      expect(v.claim).toBe('fail');
      expect(v.code).toBe('verification/refuted');
      expect(v.lasso).toEqual({ prefixSteps: 0, cycleSteps: 2, stutter: false });
      expect(replayWitness(model, orb.id, v.witness, v.bounds.maxCompletion).replays).toBe(true);
    }
    // A trigger-less self-loop is a cycle of one step, and a completion self-loop beside a target no
    // run reaches refutes it.
    {
      const m4 = new Model();
      const f4 = new ModelFactory(m4);
      const spin = f4.stateDef('Spin');
      const s0 = f4.state('A', spin.id);
      f4.state('B', spin.id);
      f4.transition(s0.id, s0.id, { ownerId: spin.id });
      const v = checkProperty(m4, spin.id, prop({ pattern: 'existence', scope: 'globally', p: 'state B' }));
      expect(v.claim).toBe('fail');
      expect(v.lasso).toEqual({ prefixSteps: 0, cycleSteps: 1, stutter: false });
      expect(replayWitness(m4, spin.id, v.witness, v.bounds.maxCompletion).replays).toBe(true);
    }
    // The carrier's own machine, through the flag door: the `standby ⇄ manual` alternation exits 1.
    {
      const m5 = new Model();
      const f5 = new ModelFactory(m5);
      const modes = f5.stateDef('FlightModes');
      const standby = f5.state('standby', modes.id);
      const manual = f5.state('manual', modes.id);
      f5.state('failsafe', modes.id);
      f5.transition(standby.id, manual.id, { ownerId: modes.id });
      f5.transition(manual.id, standby.id, { ownerId: modes.id });
      const v = checkProperty(
        m5,
        modes.id,
        prop({ pattern: 'response', scope: 'globally', p: 'state standby', s: 'state failsafe' }),
      );
      expect(v.claim).toBe('fail');
      expect(v.lasso).toEqual({ prefixSteps: 0, cycleSteps: 2, stutter: false });
      expect(replayWitness(m5, modes.id, v.witness, v.bounds.maxCompletion).replays).toBe(true);
    }
    // The 61+4 ring at the raised budget: the whole ring fits, so the run is refuted by a five-step
    // cycle — and its witness does not replay at the DEFAULT budget, which U8 pins.
    {
      const ring614 = completionRing();
      expect(
        checkProperty(ring614.model, ring614.machineId, prop({ pattern: 'existence', scope: 'globally', p: 'state Z' }), {
          maxCompletion: 100,
        }),
      ).toMatchObject({ claim: 'fail', lasso: { prefixSteps: 60, cycleSteps: 5, stutter: false } });
    }
    // ... and a property whose obligated state IS on the ring is decided INSIDE the budget (one state
    // fenced at the chase budget, `existence c4`).
    {
      const ring614 = completionRing();
      const v = checkProperty(ring614.model, ring614.machineId, prop({ pattern: 'existence', scope: 'globally', p: 'state c4' }));
      expect(v.claim).toBe('pass');
      expect(v.qualification).toContain('1 state(s) fenced at the chase budget');
    }
    // A trigger-less chain longer than the budget is NOT a completion livelock the engine may pass or
    // refute: the interpreter stops at step 64, so "stuck, nothing enabled" would be false. The CUT
    // fence refuses it now (the coarse refusal that used to print the livelock sentence is gone).
    const long = completionChain(70);
    expect(checkProperty(long.model, long.machineId, prop({ pattern: 'existence', scope: 'globally', p: 'state s69' })).claim).toBe('pass');
    const cut = checkProperty(long.model, long.machineId, prop({ pattern: 'existence', scope: 'globally', p: 'state s69' }), { maxCompletion: 64 });
    expect(cut.claim).toBe('inconclusive');
    expect(cut.detail).toContain(LIVENESS_CUT_SENTENCE);
    expect(cut.detail).not.toContain('completion livelock');
    expect(cut.qualification).toBe(
      'nothing was decided: the product search’s run relation is the interpreter’s, and the chase budget cuts it',
    );
    // THE KEYED LIMIT. A completion cycle plus a trigger exit (`A ⇄ B`, `A → Out` on `e`) is a walk the
    // interpreter's chase budget can stop, so the keyed product cannot close the cycle: refused at the
    // cut, never passed or refuted. This is the case S2 deliberately does NOT decide.
    {
      const mk = new Model();
      const fk = new ModelFactory(mk);
      const keyed = fk.stateDef('Keyed');
      const ka = fk.state('A', keyed.id);
      const kb = fk.state('B', keyed.id);
      const out = fk.state('Out', keyed.id);
      fk.transition(ka.id, kb.id, { ownerId: keyed.id });
      fk.transition(kb.id, ka.id, { ownerId: keyed.id });
      fk.transition(ka.id, out.id, { ownerId: keyed.id, trigger: 'e' });
      const v = checkProperty(mk, keyed.id, prop({ pattern: 'existence', scope: 'globally', p: 'state Out' }));
      expect(v.claim).toBe('inconclusive');
      expect(v.detail).toContain(LIVENESS_CUT_SENTENCE);
    }
  });

  it('a self-loop is a cycle of one step', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Spin');
    const a = f.state('A', sm.id);
    const b = f.state('B', sm.id);
    f.transition(a.id, a.id, { ownerId: sm.id, trigger: 'tick' });
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    const v = checkProperty(m, sm.id, prop({ pattern: 'existence', scope: 'globally', p: 'state B' }));
    expect(v.claim).toBe('fail');
    expect(v.lasso?.cycleSteps).toBe(1);
  });

  it('stays inconclusive on a cut walk, a guard nothing decides, and an unsupported construct — and decides once the walk is whole', () => {
    const cut = row({ pattern: 'existence', scope: 'globally', p: 'state D' }, { maxConfigs: 2 });
    expect(cut.claim).toBe('inconclusive');
    expect(cut.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
    expect(row({ pattern: 'existence', scope: 'globally', p: 'state D' }).claim).toBe('pass');
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Modes');
    const idle = f.state('idle', sm.id);
    const hazard = f.state('hazard', sm.id);
    f.transition(idle.id, hazard.id, { ownerId: sm.id, guard: 'mode == 3' });
    const g = checkProperty(m, sm.id, prop({ pattern: 'existence', scope: 'globally', p: 'state hazard' }));
    expect(g.claim, 'an undecided guard must not decide liveness').toBe('inconclusive');
    expect(g.detail).toContain('liveness not checked in-process');
  });

  it('fences a cut whose monitor a continuation can still violate (U1)', () => {
    // A trigger-less 70-state chain names no trigger, so the walk carries the chase position: the search
    // stops its chase at `s64` with a completion step still due, and the specification's run goes on to
    // `s69`, past the cut. A cut state whose monitor still owes the property is one no continuation is
    // known to deliver it from, so neither verdict is claimed.
    // (The budget is the caller's: without one a chase that ends is followed to its end.)
    const seventy = completionChain(70);
    const at = (fields: Partial<PropertyText> & { pattern: string; scope: string }) =>
      checkProperty(seventy.model, seventy.machineId, prop(fields), { maxCompletion: 64 });
    // S2 lifts the coarse refusal, so a property whose obligation is DELIVERED inside the budget is no
    // longer fenced: the cut state carries a monitor state no continuation can violate (`s3` has held).
    const delivered = at({ pattern: 'existence', scope: 'globally', p: 'state s3' });
    expect(delivered.claim).toBe('pass');
    expect(delivered.qualification).toContain('1 state(s) fenced at the chase budget');
    expect(delivered.detail).toContain('every cut state carries a monitor state no continuation can violate');
    for (const fields of [
      { pattern: 'existence', scope: 'globally', p: 'state s69' },
      { pattern: 'response', scope: 'globally', p: 'state s60', s: 'state s61' },
    ]) {
      const v = at(fields);
      expect(v.claim, JSON.stringify(fields)).toBe('inconclusive');
      expect(v.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
      expect(v.exhaustive).toBe(false);
      expect(v.witness).toEqual([]);
      // S2: the coarse refusal is gone, so the CUT fence is what refuses these rows — its own sentence,
      // not the walk-not-whole one (the walk is whole; the product relation is not).
      expect(v.detail).toContain(LIVENESS_CUT_SENTENCE);
      expect(v.detail).not.toContain('liveness not checked in-process');
    }
    // The same walk decides a property whose answer lies INSIDE the budget (not a blanket refusal), and
    // a 66-state chain's cut reaches `s64` with `s65`, one state past it, still owed.
    expect(chainRow(65, { pattern: 'existence', scope: 'globally', p: 'state s64' }).claim).toBe('pass');
    expect(chainRow(66, { pattern: 'existence', scope: 'globally', p: 'state s65' }).claim).toBe('pass');
    const owed66 = chainRow(66, { pattern: 'existence', scope: 'globally', p: 'state s65' }, { maxCompletion: 64 });
    expect(owed66.claim).toBe('inconclusive');
    expect(owed66.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
    // The fence ON ITS OWN, on the row the layer moves: HEAD passed this at 64 because the state that
    // answers the obligation (`s65`) is past the cut, and a cut state whose monitor can still be
    // re-armed cannot be read as one no continuation breaks.
    const unsaturated = at({ pattern: 'response', scope: 'globally', p: 'state s1 or state s65', s: 'state s1' });
    expect(unsaturated.claim).toBe('inconclusive');
    expect(unsaturated.detail).toContain(LIVENESS_CUT_SENTENCE);
  });

  it('never publishes a stutter where the budget dropped the completion edge (U2)', () => {
    // 61 chain states, then a four-state ring back to `s60`: the closing step is the 65th completion step,
    // one past the budget, and its target key is one the search has already admitted. The budget gate sits
    // AFTER the `seen` test, so the step was dropped without a mark: the search read `c4` as a node with
    // nothing enabled and printed "nothing is enabled there" — false, because `c4 → s60` is an enabled
    // completion step the interpreter's chase budget (not the machine) leaves untaken.
    const ring = completionRing();
    const v = checkProperty(ring.model, ring.machineId, prop({ pattern: 'existence', scope: 'globally', p: 'state Z' }), {
      maxCompletion: 64,
    });
    expect(v.claim).toBe('inconclusive');
    expect(v.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
    expect(v.detail).not.toContain('nothing is enabled there');
    expect(v.witness).toEqual([]);
    // The positive control: a configuration the MACHINE leaves with nothing enabled is still a stutter fail.
    const stuck = row({ pattern: 'existence', scope: 'globally', p: 'state E' });
    expect(stuck.claim).toBe('fail');
    expect(stuck.lasso).toEqual({ prefixSteps: 3, cycleSteps: 0, stutter: true });
    expect(stuck.detail).toContain('nothing is enabled there');
  });

  it('the wrong pass and the wrong vacuity on a truncated graph are gone (U3)', () => {
    const seventy = completionChain(70);
    const at = (
      fields: Partial<PropertyText> & { pattern: string; scope: string },
      opts = { maxCompletion: 64 },
    ) => checkProperty(seventy.model, seventy.machineId, prop(fields), opts);
    // HEAD passed these two at 64 because the state that answers them lies past the cut; at 100 the same
    // rows are decided the other way round. Over the cut relation neither letter may stand.
    for (const fields of [
      { pattern: 'response', scope: 'globally', p: 'state s1 or state s65', s: 'state s1' },
      { pattern: 'existence', scope: 'after-until', q: 'state s1 or state s65', p: 'state s1', r: 'state s2' },
    ]) {
      const v = at(fields);
      expect(v.claim, JSON.stringify(fields)).toBe('inconclusive');
      expect(v.detail).toContain(LIVENESS_CUT_SENTENCE);
      expect(v.exhaustive).toBe(false);
    }
    // HEAD's false vacuity: the antecedent (or the P) lies past the cut, so "never met" is a claim about a
    // machine the search did not see whole.
    for (const fields of [
      { pattern: 'existence', scope: 'after', q: 'state s65', p: 'state s0' },
      { pattern: 'response', scope: 'globally', p: 'state s66', s: 'state s67' },
    ]) {
      const v = at(fields);
      expect(v.claim, JSON.stringify(fields)).toBe('inconclusive');
      expect(v.detail).toContain(LIVENESS_CUT_SENTENCE);
    }
    // The review-1 machine: `existence before p=s3 r=s69` is refused at 64 and passes at 100, where the
    // whole chain is inside the budget — the cell a wrong vacuity turned green at 64.
    const review = at({ pattern: 'existence', scope: 'before', p: 'state s3', r: 'state s69' });
    expect(review.claim).toBe('inconclusive');
    expect(at({ pattern: 'existence', scope: 'before', p: 'state s3', r: 'state s69' }, { maxCompletion: 100 }).claim).toBe('pass');
    // The vacuity-fence form: `p=s0` holds at the opening, so the monitor owes nothing and the row would be
    // `vacuous` (the R closes no scope inside the budget) — a claim the cut cannot support.
    const vacuity = at({ pattern: 'existence', scope: 'before', p: 'state s0', r: 'state s69' });
    expect(vacuity.claim).toBe('inconclusive');
    expect(vacuity.detail).toContain('would be vacuous');
    expect(vacuity.detail).toContain(LIVENESS_CUT_SENTENCE);
    expect(at({ pattern: 'existence', scope: 'before', p: 'state s0', r: 'state s69' }, { maxCompletion: 100 }).claim).toBe('pass');
    // The control: a property decided INSIDE the budget is still a `pass`, so the fences are not a blanket refusal.
    expect(at({ pattern: 'existence', scope: 'after', q: 'state s1 or state s65', p: 'state s1' }).claim).toBe('pass');
  });

  it('one cell of the cut-saturation table, both directions (U4)', () => {
    // (a) SATURATED cells: the monitor state at the cut is one no continuation can break (P has held and
    // the scope cannot re-arm). The row is decided at 64 over a cut graph — one state fenced — and decided
    // the same way at 100, where the walk is cut-free: the letter does not depend on the budget.
    const saturated: Array<[string, Partial<PropertyText> & { pattern: string; scope: string }]> = [
      ['existence/globally', { pattern: 'existence', scope: 'globally', p: 'state s0' }],
      ['existence/before', { pattern: 'existence', scope: 'before', p: 'state s0', r: 'state s63' }],
      ['existence/after', { pattern: 'existence', scope: 'after', q: 'state s0', p: 'state s0' }],
      ['response/before', { pattern: 'response', scope: 'before', p: 'state s1', s: 'state s1', r: 'state s2' }],
    ];
    for (const [cell, fields] of saturated) {
      const cut = chainRow(70, fields, { maxCompletion: 64 });
      expect(cut.claim, cell).toBe('pass');
      expect(cut.qualification, cell).toContain('1 state(s) fenced at the chase budget');
      expect(cut.detail, cell).toContain('the chase budget cut 1 state(s) of it');
      expect(cut.detail, cell).toContain('every cut state carries a monitor state no continuation can violate');
      const whole = chainRow(70, fields, { maxCompletion: 100 });
      expect(whole.claim, cell).toBe('pass');
      expect(whole.qualification, cell).not.toContain('fenced at the chase budget');
      expect(whole.detail, cell).toContain('a graph the walk saw whole');
    }
    // (b) EMPTY cells: the monitor state at the cut can still be broken by a continuation, so the row is
    // refused at 64; the mc-100 control decides the same question, which is what makes the refusal a
    // property of the cut and not of the property.
    const empty: Array<[string, Partial<PropertyText> & { pattern: string; scope: string }]> = [
      ['existence/between', { pattern: 'existence', scope: 'between', q: 'state s1', p: 'state s1', r: 'state s2' }],
      ['existence/after-until', { pattern: 'existence', scope: 'after-until', q: 'state s1', p: 'state s1', r: 'state s2' }],
      ['response/globally', { pattern: 'response', scope: 'globally', p: 'state s5', s: 'state s5' }],
      ['response/after', { pattern: 'response', scope: 'after', q: 'state s1', p: 'state s2', s: 'state s2' }],
      ['response/after-until', { pattern: 'response', scope: 'after-until', q: 'state s1', p: 'state s2', s: 'state s2', r: 'state s3' }],
      ['response/between', { pattern: 'response', scope: 'between', q: 'state s1', p: 'state s2', s: 'state s2', r: 'state s3' }],
    ];
    for (const [cell, fields] of empty) {
      const cut = chainRow(70, fields, { maxCompletion: 64 });
      expect(cut.claim, cell).toBe('inconclusive');
      expect(cut.code, cell).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
      expect(cut.detail, cell).toContain(LIVENESS_CUT_SENTENCE);
      expect(cut.qualification, cell).toBe(
        'nothing was decided: the product search’s run relation is the interpreter’s, and the chase budget cuts it',
      );
      const whole = chainRow(70, fields, { maxCompletion: 100 });
      expect(whole.claim, cell).toBe('pass');
      expect(whole.detail, cell).toContain('a graph the walk saw whole');
    }
    // The existence/after cell's OWN boundary: a cut node whose monitor has not opened the scope
    // (`activated` false) is not saturated even though another branch of the same graph does open it —
    // `!pending` alone is not the conjunct, and a row the specification's run may still violate past
    // the cut must not stand.
    const branched = branchedAfterMachine();
    const afterCell = checkProperty(
      branched.model,
      branched.machineId,
      prop({ pattern: 'existence', scope: 'after', q: 'state q', p: 'state q' }),
      { maxCompletion: 64 },
    );
    expect(afterCell.claim, 'existence/after').toBe('inconclusive');
    expect(afterCell.detail, 'existence/after').toContain(LIVENESS_CUT_SENTENCE);
  });

  it('a before/between run that owes forever is not passed (U6)', () => {
    // `A ⇄ B` on `e`, with `A → C → D`: the loop keeps the scope open with the property still owed and
    // never closes it. `lassoOf` is `null` for these scopes (their violation is a finite close met while
    // owed), so the ordinary lasso search passed them on the strength of a sentence that claims no run owes
    // forever, which this graph contradicts.
    const { model: loop, machineId: loopId } = owedLoopMachine();
    for (const fields of [
      { pattern: 'existence', scope: 'between', q: 'state A', p: 'state C', r: 'state D' },
      { pattern: 'existence', scope: 'before', p: 'state C', r: 'state D' },
    ]) {
      const v = checkProperty(loop, loopId, prop(fields));
      expect(v.claim, JSON.stringify(fields)).toBe('inconclusive');
      expect(v.code).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
      expect(v.detail).toContain(`keeps the \`${fields.scope}\` scope`);
      expect(v.detail).toContain('owes forever');
      expect(v.detail).toContain('Neither verdict is claimed');
      expect(v.qualification).toBe(
        'nothing was decided: a run of this machine owes the property forever without closing the scope',
      );
      expect(v.witness).toEqual([]);
    }
    // Controls, one per direction: a `before` whose P has held and whose R never arrives is a pass; a
    // `between` no run ever opens is still VACUOUS (the fence is about an owed run, not about vacuity);
    // and a finite close met while owed is still a `fail`, not a refusal.
    expect(row({ pattern: 'existence', scope: 'before', r: 'state C', p: 'state B' }).claim).toBe('pass');
    expect(row({ pattern: 'existence', scope: 'between', q: 'state B', r: 'state E', p: 'state D' }).claim).toBe('vacuous');
    const early = row({ pattern: 'existence', scope: 'before', r: 'state B', p: 'state C' });
    expect(early.claim).toBe('fail');
    expect(early.lasso).toBeUndefined();
  });

  it('a decided letter at k is not contradicted at a larger k (U7)', () => {
    // The budget monotonicity I9 states, over the machines U1–U6 use (including U2's 61+4 ring and U4's
    // branched-after boundary): a `pass` at `k` is a `pass` at every larger `k`; a `fail` at `k` is a `fail`
    // or a refusal; and no larger budget turns a decided letter into its opposite. (A smaller budget MAY
    // turn a decided row into a refusal — that is the allowed direction.)
    const cases: Array<{ name: string; model: Model; machineId: ElementId; fields: Partial<PropertyText> & { pattern: string; scope: string } }> = [];
    const seventy = completionChain(70);
    for (const fields of [
      { pattern: 'existence', scope: 'globally', p: 'state s3' },
      { pattern: 'existence', scope: 'globally', p: 'state s0' },
      { pattern: 'existence', scope: 'globally', p: 'state s64' },
      { pattern: 'existence', scope: 'globally', p: 'state s69' },
      { pattern: 'response', scope: 'globally', p: 'state s60', s: 'state s61' },
      { pattern: 'response', scope: 'globally', p: 'state s1 or state s65', s: 'state s1' },
      { pattern: 'response', scope: 'globally', p: 'state s66', s: 'state s67' },
      { pattern: 'response', scope: 'globally', p: 'state s65', s: 'state s0' },
      { pattern: 'existence', scope: 'after', q: 'state s65', p: 'state s0' },
      { pattern: 'existence', scope: 'after', q: 'state s0', p: 'state s0' },
      { pattern: 'existence', scope: 'after', q: 'state s1 or state s65', p: 'state s1' },
      { pattern: 'existence', scope: 'after-until', q: 'state s1 or state s65', p: 'state s1', r: 'state s2' },
      { pattern: 'existence', scope: 'between', q: 'state s1', p: 'state s1', r: 'state s2' },
      { pattern: 'existence', scope: 'before', p: 'state s3', r: 'state s69' },
      { pattern: 'existence', scope: 'before', p: 'state s0', r: 'state s63' },
      { pattern: 'response', scope: 'before', p: 'state s1', s: 'state s2', r: 'state s3' },
      { pattern: 'response', scope: 'before', p: 'state s1', s: 'state s1', r: 'state s2' },
      { pattern: 'response', scope: 'after', q: 'state s1', p: 'state s2', s: 'state s2' },
      { pattern: 'response', scope: 'between', q: 'state s1', p: 'state s2', s: 'state s2', r: 'state s3' },
    ] as Array<Partial<PropertyText> & { pattern: string; scope: string }>) {
      cases.push({ name: `70 ${fields.pattern}/${fields.scope}`, model: seventy.model, machineId: seventy.machineId, fields });
    }
    for (const [n, fields] of [
      [65, { pattern: 'existence', scope: 'globally', p: 'state s64' }],
      [66, { pattern: 'existence', scope: 'globally', p: 'state s64' }],
      [66, { pattern: 'existence', scope: 'globally', p: 'state s65' }],
    ] as Array<[number, Partial<PropertyText> & { pattern: string; scope: string }]>) {
      const chain = completionChain(n);
      cases.push({ name: `${n} ${fields.pattern}`, model: chain.model, machineId: chain.machineId, fields });
    }
    const ring = completionRing();
    for (const fields of [
      { pattern: 'existence', scope: 'globally', p: 'state Z' },
      { pattern: 'existence', scope: 'globally', p: 'state c4' },
      { pattern: 'response', scope: 'globally', p: 'state s60', s: 'state s61' },
    ] as Array<Partial<PropertyText> & { pattern: string; scope: string }>) {
      cases.push({ name: `61+4 ${fields.pattern}/${fields.scope}`, model: ring.model, machineId: ring.machineId, fields });
    }
    const branched = branchedAfterMachine();
    cases.push({
      name: 'branched existence/after',
      model: branched.model,
      machineId: branched.machineId,
      fields: { pattern: 'existence', scope: 'after', q: 'state q', p: 'state q' },
    });
    const { model: loop, machineId: loopId } = owedLoopMachine();
    for (const fields of [
      { pattern: 'existence', scope: 'between', q: 'state A', p: 'state C', r: 'state D' },
      { pattern: 'existence', scope: 'before', p: 'state C', r: 'state D' },
    ] as Array<Partial<PropertyText> & { pattern: string; scope: string }>) {
      cases.push({ name: `owed-loop ${fields.scope}`, model: loop, machineId: loopId, fields });
    }
    for (const [name, fields] of [
      ['chain existence D', { pattern: 'existence', scope: 'globally', p: 'state D' }],
      ['chain existence E', { pattern: 'existence', scope: 'globally', p: 'state E' }],
      ['chain before r=C p=B', { pattern: 'existence', scope: 'before', r: 'state C', p: 'state B' }],
      ['chain between q=B r=E p=D', { pattern: 'existence', scope: 'between', q: 'state B', r: 'state E', p: 'state D' }],
      ['chain before r=B p=C', { pattern: 'existence', scope: 'before', r: 'state B', p: 'state C' }],
    ] as Array<[string, Partial<PropertyText> & { pattern: string; scope: string }]>) {
      cases.push({ name, model, machineId, fields });
    }
    for (const c of cases) {
      let sawPass = false;
      let sawFail = false;
      for (const maxCompletion of [0, 1, 2, 3, 5, 63, 64, 100]) {
        const v = checkProperty(c.model, c.machineId, prop(c.fields), { maxCompletion });
        const label = `${c.name} @ maxCompletion ${maxCompletion}`;
        if (sawPass) expect(v.claim, `${label}: a pass at a smaller budget must stay a pass`).toBe('pass');
        if (sawFail) expect(v.claim, `${label}: a fail at a smaller budget is a fail or a refusal`).not.toBe('pass');
        if (v.claim === 'pass') sawPass = true;
        if (v.claim === 'fail') sawFail = true;
      }
    }
  });

  it('a liveness fail always names a run the interpreter takes (U8)', () => {
    // THE INVARIANT both witness branches stand on: a `fail` names a run the interpreter takes, replayed
    // at the USER's `maxCompletion` — a run it does not take refutes nothing. The cases are this
    // describe's machines, so a fence that stopped replaying, or a replay driven at a budget the row was
    // not decided under, reddens here rather than in a reader's hands.
    type Case = {
      name: string;
      model: Model;
      machineId: ElementId;
      fields: Partial<PropertyText> & { pattern: string; scope: string };
      opts?: { maxCompletion?: number };
    };
    const cases: Case[] = [];
    const { model, machineId } = buildChain();
    for (const [name, fields] of [
      ['chain existence E', { pattern: 'existence', scope: 'globally', p: 'state E' }],
      ['chain response D->B', { pattern: 'response', scope: 'globally', p: 'state D', s: 'state B' }],
      ['chain before r=B p=C', { pattern: 'existence', scope: 'before', r: 'state B', p: 'state C' }],
    ] as Array<[string, Partial<PropertyText> & { pattern: string; scope: string }]>) {
      cases.push({ name, model, machineId, fields });
    }
    const seventy = completionChain(70);
    for (const fields of [
      { pattern: 'existence', scope: 'globally', p: 'state s3' },
      { pattern: 'existence', scope: 'globally', p: 'state s64' },
      { pattern: 'response', scope: 'globally', p: 'state s1 or state s65', s: 'state s1' },
    ] as Array<Partial<PropertyText> & { pattern: string; scope: string }>) {
      cases.push({ name: `70 ${fields.pattern}/${fields.p}`, model: seventy.model, machineId: seventy.machineId, fields, opts: { maxCompletion: 64 } });
      cases.push({ name: `70 ${fields.pattern}/${fields.p} @100`, model: seventy.model, machineId: seventy.machineId, fields, opts: { maxCompletion: 100 } });
    }
    {
      // The ring with an orphan: the fail's run is the ring itself.
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Orb');
      const a = f.state('A', sm.id);
      const b = f.state('B', sm.id);
      f.state('C', sm.id);
      f.transition(a.id, b.id, { ownerId: sm.id });
      f.transition(b.id, a.id, { ownerId: sm.id });
      cases.push({ name: 'ring+orphan existence C', model: m, machineId: sm.id, fields: { pattern: 'existence', scope: 'globally', p: 'state C' } });
    }
    {
      // The 61+4 ring at the raised budget: the only fail whose witness does not fit the DEFAULT budget.
      const ring = completionRing();
      cases.push({
        name: '61+4 existence Z @100',
        model: ring.model,
        machineId: ring.machineId,
        fields: { pattern: 'existence', scope: 'globally', p: 'state Z' },
        opts: { maxCompletion: 100 },
      });
    }
    let fails = 0;
    for (const c of cases) {
      const v = checkProperty(c.model, c.machineId, prop(c.fields), c.opts ?? {});
      const label = `${c.name} @ maxCompletion ${v.bounds.maxCompletion}`;
      if (v.claim !== 'fail') continue;
      fails += 1;
      expect(v.witness.length, `${label}: a fail carries the run it stands on`).toBeGreaterThan(0);
      expect(
        replayWitness(c.model, c.machineId, v.witness, v.bounds.maxCompletion),
        `${label}: the published run does not replay at the user's budget`,
      ).toMatchObject({ replays: true });
    }
    expect(fails, 'the cases must include fail rows, or the invariant is vacuous').toBeGreaterThanOrEqual(5);
    // THE BUDGET IS THE USER'S, NOT A CONSTANT. The 61+4 ring at 100 is refuted by a run of 60 + 5
    // steps; it does NOT replay at the default 64 (the interpreter's chase stops one step short of the
    // cycle), so a replay driven at any fixed smaller budget would withhold a legitimate fail.
    const ring = completionRing();
    const raised = checkProperty(ring.model, ring.machineId, prop({ pattern: 'existence', scope: 'globally', p: 'state Z' }), {
      maxCompletion: 100,
    });
    expect(raised.claim).toBe('fail');
    expect(raised.bounds.maxCompletion).toBe(100);
    expect(replayWitness(ring.model, ring.machineId, raised.witness, raised.bounds.maxCompletion).replays).toBe(true);
    expect(replayWitness(ring.model, ring.machineId, raised.witness, MAX_COMPLETION).replays).toBe(false);
    // AND NO FAIL IS PUBLISHED OVER A RUN THE INTERPRETER CANNOT TAKE. A dwelling cycle whose longer
    // dwell the clocked interpreter never fires (a shorter dwell pre-empts it) is found by the untimed
    // walk and cannot be replayed: it is withheld (`verification/witness-not-replayed`), never printed
    // as a fail. Without the replay gate this machine is a `fail` on a run no run takes. (The shorter dwell has a guard:
    // without one the walk itself leaves the longer one out, and the fail stands on the run that waits in A.)
    {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Dwells');
      const idle = f.state('idle', sm.id);
      const a = f.state('A', sm.id);
      const b = f.state('B', sm.id);
      f.state('Z', sm.id);
      f.transition(idle.id, a.id, { ownerId: sm.id, trigger: 'after(5)', guard: 'true' });
      f.transition(idle.id, b.id, { ownerId: sm.id, trigger: 'after(10)' });
      f.transition(b.id, idle.id, { ownerId: sm.id, trigger: 'back' });
      const v = checkProperty(m, sm.id, prop({ pattern: 'existence', scope: 'globally', p: 'state Z' }));
      expect(v.claim).toBe('inconclusive');
      expect(v.code).toBe(WITNESS_NOT_REPLAYED_CODE);
      expect(v.witness).toEqual([]);
    }
  });

  it('the design table’s S2 letters, row by row (U7 part 2)', () => {
    // THE S2 COLUMN OF THE DESIGN TABLE, as data: the letter the lift must produce on each shape, with
    // the lasso shape where the letter is `fail`. The file-level rows (the UAV `FlightModes` and the
    // model carrier) are pinned by the golden fixture and the carrier case, not here; this matrix is
    // factory machines, and the shape names are the design's row numbers so a moved letter names a row.
    type Row = {
      row: string;
      name: string;
      model: Model;
      machineId: ElementId;
      fields: Partial<PropertyText> & { pattern: string; scope: string };
      mc?: number;
      claim: string;
      lasso?: { prefixSteps: number; cycleSteps: number; stutter: boolean };
    };
    const rows: Row[] = [];
    const chain = buildChain();
    rows.push({ row: '1', name: 'acyclic existence D', model: chain.model, machineId: chain.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state D' }, claim: 'pass' });
    const ring = (extra: boolean, name: string): { model: Model; machineId: ElementId } => {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef(name);
      const a = f.state('A', sm.id);
      const b = f.state('B', sm.id);
      if (extra) f.state('C', sm.id);
      f.transition(a.id, b.id, { ownerId: sm.id });
      f.transition(b.id, a.id, { ownerId: sm.id });
      return { model: m, machineId: sm.id };
    };
    {
      // Row 2: a triggered ring with an exit — a bad-prefix search still refutes it.
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Triggered');
      const a = f.state('A', sm.id);
      const b = f.state('B', sm.id);
      const c = f.state('C', sm.id);
      f.transition(a.id, b.id, { ownerId: sm.id, trigger: 't' });
      f.transition(b.id, a.id, { ownerId: sm.id, trigger: 'u' });
      f.transition(b.id, c.id, { ownerId: sm.id, trigger: 'x' });
      rows.push({ row: '2', name: 'triggered ring existence C', model: m, machineId: sm.id, fields: { pattern: 'existence', scope: 'globally', p: 'state C' }, claim: 'fail', lasso: { prefixSteps: 0, cycleSteps: 2, stutter: false } });
    }
    {
      const plain = ring(false, 'Ring');
      rows.push({ row: '3', name: 'A<=>B existence B', model: plain.model, machineId: plain.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state B' }, claim: 'pass' });
      rows.push({ row: '4', name: 'A<=>B response A->B', model: plain.model, machineId: plain.machineId, fields: { pattern: 'response', scope: 'globally', p: 'state A', s: 'state B' }, claim: 'pass' });
      rows.push({ row: '5', name: 'A<=>B existence A', model: plain.model, machineId: plain.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state A' }, claim: 'pass' });
      const orphan = ring(true, 'Orb');
      rows.push({ row: '6', name: 'A<=>B+orphan existence C', model: orphan.model, machineId: orphan.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state C' }, claim: 'fail', lasso: { prefixSteps: 0, cycleSteps: 2, stutter: false } });
    }
    {
      // Row 7: a 3-ring, and a prefix→ring that passes at the state on the ring.
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Tri');
      const a = f.state('A', sm.id);
      const b = f.state('B', sm.id);
      const c = f.state('C', sm.id);
      f.transition(a.id, b.id, { ownerId: sm.id });
      f.transition(b.id, c.id, { ownerId: sm.id });
      f.transition(c.id, a.id, { ownerId: sm.id });
      rows.push({ row: '7', name: '3-ring existence B', model: m, machineId: sm.id, fields: { pattern: 'existence', scope: 'globally', p: 'state B' }, claim: 'pass' });
      const m2 = new Model();
      const f2 = new ModelFactory(m2);
      const sm2 = f2.stateDef('PrefixRing');
      const p0 = f2.state('P0', sm2.id);
      const p1 = f2.state('P1', sm2.id);
      const p2 = f2.state('P2', sm2.id);
      const p3 = f2.state('P3', sm2.id);
      f2.transition(p0.id, p1.id, { ownerId: sm2.id });
      f2.transition(p1.id, p2.id, { ownerId: sm2.id });
      f2.transition(p2.id, p3.id, { ownerId: sm2.id });
      f2.transition(p3.id, p2.id, { ownerId: sm2.id });
      rows.push({ row: '7', name: 'A->B->C<=>D existence C', model: m2, machineId: sm2.id, fields: { pattern: 'existence', scope: 'globally', p: 'state P2' }, claim: 'pass' });
    }
    {
      // Row 8: a trigger-less self-loop beside a state no run reaches.
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Spin');
      const a = f.state('A', sm.id);
      f.state('B', sm.id);
      f.transition(a.id, a.id, { ownerId: sm.id });
      rows.push({ row: '8', name: 'self-loop existence B', model: m, machineId: sm.id, fields: { pattern: 'existence', scope: 'globally', p: 'state B' }, claim: 'fail', lasso: { prefixSteps: 0, cycleSteps: 1, stutter: false } });
    }
    {
      const seventy = completionChain(70);
      const at = (row: string, fields: Partial<PropertyText> & { pattern: string; scope: string }, mc: number, claim: string, lasso?: { prefixSteps: number; cycleSteps: number; stutter: boolean }) =>
        rows.push({ row, name: fields.p!, model: seventy.model, machineId: seventy.machineId, fields, mc, claim, lasso });
      at('11', { pattern: 'existence', scope: 'globally', p: 'state s3' }, 64, 'pass');
      at('12', { pattern: 'existence', scope: 'globally', p: 'state s69' }, 64, 'inconclusive');
      at('13', { pattern: 'response', scope: 'globally', p: 'state s60', s: 'state s61' }, 64, 'inconclusive');
      at('18', { pattern: 'existence', scope: 'before', p: 'state s3', r: 'state s69' }, 64, 'inconclusive');
      at('18', { pattern: 'existence', scope: 'before', p: 'state s3', r: 'state s69' }, 100, 'pass');
      at('26', { pattern: 'response', scope: 'before', p: 'state s1', s: 'state s2', r: 'state s3' }, 64, 'pass');
    }
    {
      for (const [n, claim, lasso] of [
        [65, 'pass', undefined],
        [66, 'pass', undefined],
      ] as Array<[number, string, { prefixSteps: number; cycleSteps: number; stutter: boolean } | undefined]>) {
        const c = completionChain(n);
        rows.push({ row: '20', name: `${n}-chain existence s64`, model: c.model, machineId: c.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state s64' }, claim, lasso });
      }
      const owed = completionChain(66);
      rows.push({ row: '20', name: '66-chain existence s65', model: owed.model, machineId: owed.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state s65' }, mc: 64, claim: 'inconclusive' });
      rows.push({ row: '20', name: '66-chain existence s65, no budget', model: owed.model, machineId: owed.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state s65' }, claim: 'pass' });
    }
    {
      const ring614 = completionRing();
      rows.push({ row: '21', name: '61+4 existence Z', model: ring614.model, machineId: ring614.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state Z' }, claim: 'inconclusive' });
      rows.push({ row: '21', name: '61+4 existence Z @100', model: ring614.model, machineId: ring614.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state Z' }, mc: 100, claim: 'fail', lasso: { prefixSteps: 60, cycleSteps: 5, stutter: false } });
      rows.push({ row: '22', name: '61+4 existence c4', model: ring614.model, machineId: ring614.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state c4' }, claim: 'pass' });
    }
    {
      // Row 23: the trigger-bearing completion cycle is the case S2 leaves undecided.
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Keyed');
      const a = f.state('A', sm.id);
      const b = f.state('B', sm.id);
      const out = f.state('Out', sm.id);
      f.transition(a.id, b.id, { ownerId: sm.id });
      f.transition(b.id, a.id, { ownerId: sm.id });
      f.transition(a.id, out.id, { ownerId: sm.id, trigger: 'e' });
      rows.push({ row: '23', name: 'keyed completion cycle existence Out', model: m, machineId: sm.id, fields: { pattern: 'existence', scope: 'globally', p: 'state Out' }, claim: 'inconclusive' });
    }
    {
      // Row 25: the orphan refuted by a stutter, and the scopes read by the closing atom.
      rows.push({ row: '25', name: 'orphan E', model: chain.model, machineId: chain.machineId, fields: { pattern: 'existence', scope: 'globally', p: 'state E' }, claim: 'fail', lasso: { prefixSteps: 3, cycleSteps: 0, stutter: true } });
      rows.push({ row: '25', name: 'before r=C p=B', model: chain.model, machineId: chain.machineId, fields: { pattern: 'existence', scope: 'before', r: 'state C', p: 'state B' }, claim: 'pass' });
      rows.push({ row: '25', name: 'between q=B r=E p=D', model: chain.model, machineId: chain.machineId, fields: { pattern: 'existence', scope: 'between', q: 'state B', r: 'state E', p: 'state D' }, claim: 'vacuous' });
    }
    for (const r of rows) {
      const v = checkProperty(r.model, r.machineId, prop(r.fields), r.mc === undefined ? {} : { maxCompletion: r.mc });
      const label = `row ${r.row} ${r.name}${r.mc === undefined ? '' : ` @ ${r.mc}`}`;
      expect(v.claim, label).toBe(r.claim);
      if (r.lasso !== undefined) expect(v.lasso, label).toEqual(r.lasso);
    }
  });
});

describe('a verdict that reads a `default` says so, and `=` earns no note', () => {
  const src = (op: string) => `package P {
  state def M {
    attribute n : Integer ${op} 0;
    entry; then a;
    state a; state b; state c;
    transition t1 first a accept go if n > 5 then b;
    transition t2 first a accept go if n <= 5 then c;
  }
}
`;
  async function verdict(op: string, fields: Partial<PropertyText> & { pattern: string; scope: string }) {
    const loaded = await loadModelText(src(op), { fileName: 'd.sysml', library: 'none' });
    expect(loaded.report.diagnostics).toEqual([]);
    const id = stateMachinesIn(loaded.model!)[0].id;
    return checkProperty(loaded.model!, id, prop(fields));
  }

  it('names the default on a pass, a fail, a cover and an expression atom — and moves none of them', async () => {
    const absent = await verdict('default', { pattern: 'absence', scope: 'globally', p: 'state b' });
    expect(absent.claim).toBe('pass');
    expect(absent.defaults).toEqual(['n = 0 (default, redefinable)']);
    expect(absent.detail).toContain('Holds for n = 0 (default, redefinable).');
    const fail = await verdict('default', { pattern: 'absence', scope: 'globally', p: 'state c' });
    expect(fail.claim).toBe('fail');
    expect(fail.detail).toContain('Refuted for n = 0 (default, redefinable).');
    const cov = await verdict('default', { pattern: 'cover', scope: 'globally', p: 'state b' });
    expect(cov.claim).toBe('not-covered');
    expect(cov.detail).toContain('Not covered for n = 0 (default, redefinable).');
    // The expression atom of the property itself counts as a read.
    const atom = await verdict('default', { pattern: 'absence', scope: 'globally', p: 'n > 5' });
    expect(atom.claim).toBe('pass');
    expect(atom.defaults).toEqual(['n = 0 (default, redefinable)']);
  });

  it('is silent for `=`, and the verdict is the same word', async () => {
    const fixed = await verdict('=', { pattern: 'absence', scope: 'globally', p: 'state b' });
    expect(fixed.claim).toBe('pass');
    expect(fixed.defaults).toBeUndefined();
    expect(fixed.detail).not.toContain('redefinable');
  });

  it('is silent where no guard or atom reads the attribute', async () => {
    const loaded = await loadModelText(
      'package P { state def M { attribute n : Integer default 0; entry; then a; state a; state b; transition t first a accept go then b; } }',
      { fileName: 'd.sysml', library: 'none' },
    );
    const id = stateMachinesIn(loaded.model!)[0].id;
    const v = checkProperty(loaded.model!, id, prop({ pattern: 'absence', scope: 'globally', p: 'state b' }));
    expect(v.claim).toBe('fail');
    expect(v.defaults).toBeUndefined();
  });

  it('`reach` qualifies the machine with the default its guards read, and only for `default`', async () => {
    const lines = async (op: string) => {
      const loaded = await loadModelText(src(op), { fileName: 'd.sysml', library: 'none' });
      return reachReport(loaded.model!).machines[0].qualification;
    };
    expect(await lines('default')).toContain('the guards read n = 0 (default, redefinable)');
    expect(await lines('=')).not.toContain('redefinable');
  });
});
