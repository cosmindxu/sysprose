/**
 * The semantic profile every behaviour report carries (plan §3.8).
 *
 * WHY A REPORT MUST NAME ITS PROFILE. `andre-2023` §2.6 makes the point this
 * module exists for: every published formalisation of state-machine semantics
 * differs on exactly these fields — when a completion transition fires, which
 * of two nested states wins, what history resumes, how regions interleave,
 * whether there is an event pool, what time is. A verdict about a machine is a
 * verdict UNDER a reading of those, and a report that does not say which
 * reading it used is a verdict nobody can reproduce or contest. The seventh is
 * what a step exits and enters (`exits`): UML gives a transition three kinds
 * (internal, local, external) that read it three ways, this tool read it
 * another way until 2026-10-21 (`docs/06` §8.10), and that change moved
 * verdicts the other six fields did not show (`docs/06` §8.13).
 *
 * So the seven fields are data rather than prose, each with the code that decides
 * it, and `reach` prints them beside every figure it publishes. The provenance
 * is a SYMBOL in `src/semantics/execute.ts` (or `./config.ts`, where the
 * relation now lives) rather than a line number, because line numbers rot in a
 * week and a symbol that stops existing is a symbol a test can catch — which is
 * what `test/unit/semantics.mc.reach.test.ts` does with it.
 *
 * This is a DESCRIPTION of what the interpreter does, never a specification of
 * what a state machine ought to do. Nothing here claims conformance with the
 * OMG's execution semantics, with PSSM, or with anybody else's reading.
 */

import { MAX_COMPLETION } from './budget';

/** One field of the profile: what this tool does, and what decides it. */
export interface ProfileField {
  /** The field name a reader can compare against another tool's answer. */
  readonly field: string;
  /** What this tool actually does — one sentence, no hedging. */
  readonly reading: string;
  /** File and symbol that decides it, so the claim can be checked in the code. */
  readonly provenance: string;
}

/**
 * The seven fields, in the order a reader needs them: what fires, which one
 * wins, what a step leaves and enters, what is remembered, how regions compose,
 * what happens to an event nobody wants, and what time is.
 */
export const SEMANTIC_PROFILE: readonly ProfileField[] = [
  {
    field: 'start',
    reading:
      'the target of the succession from the entry action, or of an `initial` node. SysML v2 §7.18.2 names no default: ' +
      'where the text names none, a machine starts, and a composite state is entered, at the first state it declares, ' +
      'and a `start:` line names each place that was assumed. The machine\u2019s own entry is performed once, before its ' +
      'first state is entered, and its own exit once, when it ends: at `done` or a final state of its own, which nothing ' +
      'leaves. Its own `do` overlaps its states, so a machine whose `do` changes a value is refused.',
    provenance: 'src/semantics/mc/config.ts — regionStart, openRoot, endRoot, rootRefusal',
  },
  {
    field: 'run-to-completion',
    reading:
      `a fired transition is followed by trigger-less (completion) transitions until none is ` +
      `enabled, however many they are. Where they go round for ever, a run is stopped after ${MAX_COMPLETION} chase steps and says so, and ` +
      `takes the next event there. A run takes the steps that need no event before the next event. The library does not say that it must (StatePerformances, KerML 9.2.11.1), ` +
      `so what only an event between two such steps leads to is told neither reached nor unreachable, and a property that depends on one is undecided. A trigger-less transition out of a ` +
      `composite state is enabled only once its own region has come to its end, ‘then done’ (a composite inside it that ends does not end it, and a state named ‘final’ is a state like another; SysML v2 Part 1 §9.2.11.2.1: ` +
      `completion follows the substates); a simple state completes after its entry/do. An event may come before a do action is done (§7.18.2): a run performs ` +
      `the action at once, and the walk follows the event too.`,
    provenance: 'src/semantics/execute.ts — chaseHierCompletion, RunStateOptions.maxCompletion',
  },
  {
    field: 'priority',
    reading:
      'innermost active substate first — the enabled transition leaving the deepest state on the ' +
      'active stack wins; within one state, declaration order. The explorer keeps the rule and ' +
      'branches only on the tie-break it does not decide: every transition enabled at that ' +
      'innermost level, never one an inner state beats.',
    provenance: 'src/semantics/mc/config.ts — enabledTransitions; src/semantics/mc/explore.ts — exploreMachine',
  },
  {
    field: 'exits',
    reading:
      'to the least common ancestor of the source and the target, and every transition is external: ' +
      'the source and every active state below it are exited, then each state above the source that ' +
      'does not also hold the target, innermost first; the effect runs; then the states that hold the ' +
      'target and did not stay active are entered, outermost first, down to the target and its ' +
      'initial substate. So a step out of a composite leaves it, and a self-transition, a step to an ' +
      'ancestor, or a step from a composite into one of its own substates exits that state and enters ' +
      'it again. A step whose target sits in no chain ' +
      "of the machine's states — its own root, or a node under an action — has no such ancestor and " +
      'is taken by neither side: the explorer refuses the machine and the interpreter stops before ' +
      "the step. So is a step across the machine's boundary — into a nested `state def`, into " +
      'another machine, or out of one.',
    provenance: 'src/semantics/mc/config.ts — stepConfig, hierarchyPath, stepOutsideStates, stepAcrossBoundary',
  },
  {
    field: 'history',
    reading:
      'shallow, and by parent map: leaving a composite state records its last-active child, and ' +
      're-entry resumes that child only where the composite is marked as a history state.',
    provenance: 'src/semantics/mc/config.ts — exitTo, isHistoryComposite',
  },
  {
    field: 'regions',
    reading:
      'a parallel STATE nested in an ordinary machine, and a parallel MACHINE ROOT (the machine itself marked ' +
      'parallel, whose child states are its regions), are performed concurrently (SysML v2 §7.18.2), by the ' +
      'interpreter and by the explorer alike: every region is entered at its own start, and leaving the parallel state exits every region. ONE EVENT IS TAKEN BY ONE REGION ' +
      'of the whole machine, at whatever depth (KerML 9.2.11.1, StatePerformances: `isDispatch` is true and `dispatchScope` the machine, unless the model says otherwise, which is refused). ' +
      'Which one the library does not say: the explorer follows each that has a transition enabled on it (every enabled one of the innermost level), a run gives it to the first one written and names those that missed it, ' +
      'and an event no region can take is dropped. Machines of two parts, or two machines of one part, each take their own. The end of a wait (`accept after`, `accept when`) is each region\'s own, each seeing the store the ' +
      'previous one left. The completions come AFTER the event in a run: only once it is taken are the trigger-less (completion) transitions chased, regions in declaration order, nested regions before the region that holds them, so a region\'s completion never shows in the view another region has of the same event (SysML v2 performs the regions concurrently within one step). A region that is itself a parallel state has no states of its own: its substates are regions of it, entered at once. A region whose active states end in a parallel state of its own enters that state\'s regions too, so the active regions form a tree, and the declaration order is FLATTENED depth first: a region, then the regions of the parallel state it ends in, then its next sibling (a region\'s own transitions and its nested regions never both take one event, which is refused); leaving a nested parallel state exits its regions before it. The interpreter applies the regions in ONE fixed declaration order, where the specification fixes none, so the explorer, where the regions are COUPLED (one writes an attribute another reads or writes), explores EVERY order of them (each alternative explored; identical results merged; at most 4 regions, more are refused), and in every order what the regions do as the machine opens and on being entered, left and stepped, one action beside another (each assignment is one step, and no entry falls inside a transition: SysML v2 §7.17.1, KerML 9.2.11.1). There a region does not wait for another to come to rest: it may take a transition that needs no event while another is between two of its actions, or wait. What it does not follow it says, with the two regions and the value, and then claims nothing unreachable, dead or never: an action of several steps that another region may come between, a region that may go on with no event while the state around it is being left, a guard another region\'s entry changes before the states inside its source are left, and more than 1,000 states of one step, or 20,000 over the steps of one walk, where the walk ends. An event may also come to one region while another is between two of its actions: what only that leads to is undecided, like an event between two steps that need none. A run in declaration order that another order would end otherwise says so too. The result of the walk is there a superset of the interpreter\'s runs, and a witness is replayed through the interpreter (the transitions each event fires, in declaration order, and the leaves it ends in) and published only if it replays: a witness whose path applies coupled regions in another order is withheld, with that reason. Uncoupled regions give the same result in every order, so one order is explored. A refusal in one region (a step the interpreter does not take) stops the whole run, as the regions are ' +
      'performed together, and a run is complete when every region stands at a final state. A parallel state is complete when every one of its regions stands at a final state of its own, and a trigger-less transition out of it (a parallel machine root: out of the machine, to one of its states) is then taken, after every region is exited, with its guard read at that moment; before then it is not taken. Also refused, with a ' +
      'reason: a history state inside, a transition between ' +
      'regions, a step into a region, an entry action naming ' +
      'a start, an event taken both by a region and by a transition leaving the parallel state, and a timed ' +
      'transition in a region — all verification/behaviour-unsupported-construct, never exhaustive.',
    provenance:
      'src/semantics/execute.ts — runHierRegion, runHierMachine, nestedParallelRefusal; src/semantics/mc/parallel.ts — parallelRefusal, candidatesOf, advanceConfig',
  },
  {
    field: 'deferred events',
    reading:
      'none. There is no event pool: `triggerEquals` is an exact string match, and an event no ' +
      'enabled transition accepts is dropped at the step that offered it. A change trigger ' +
      '(`accept when c`, SysML v2 §7.17.8, offered as `when c`) is an event that arrives only where `c` holds, ' +
      'at once where it holds on entry; any other event may come before it. It is read only where nothing can ' +
      'change `c` during the wait: not out of a state with states of its own, nor beside another region.',
    provenance: 'src/semantics/mc/config.ts — triggerEquals',
  },
  {
    field: 'time',
    reading:
      'discrete. `after(n)` is a dwell measured against an integer clock that only an explicit ' +
      'time step advances. The explorer advances no clock: it offers each `after(n)` label, and each ' +
      'SysML v2 §7.18.3 time trigger (`accept after 5`, `accept after 5[min]`, offered as `after 5`, ' +
      '`after 5[min]`), as a named event at any time, which over-approximates time, ' +
      'so the unreachable and dead lists stay lower bounds, and every ' +
      'report of such a machine carries a `timing` line saying so. A dwell that a shorter one without a guard, out of ' +
      'the same state or one around it, always comes before is not offered: it never fires. `reach` tells a state or a transition ' +
      'behind a dwell reached only where nothing else can end its wait first, or a run with its time counted comes there, and names it undecided elsewhere. A safety pass holds under every timing. ' +
      'The interpreter runs a literal positive-integer dwell on an abstract tick (a state\u2019s counter resets on ' +
      'every entry, `after n` fires once n ticks have passed in it), and a cover, a refutation or a liveness ' +
      'witness through such a dwell is published only where it replays on that clock, ticks inserted; a dwell ' +
      'of any other duration, and an instant (`accept at t`, offered as `at t`), is not run and no liveness verdict is made over it. No durations or real time are claimed.',
    provenance: 'src/semantics/mc/config.ts — afterDuration, advanceClock',
  },
];

/** The profile as printable lines, longest field name padded. */
export function profileLines(indent = '  '): string[] {
  const width = Math.max(...SEMANTIC_PROFILE.map((f) => f.field.length));
  return SEMANTIC_PROFILE.map((f) => `${indent}${f.field.padEnd(width)}  ${f.reading}`);
}
