/**
 * FMI co-simulation MASTER — orchestrate several {@link Fmi3Instance}s on one
 * shared clock, exchanging connected port values each step (a fixed-step Jacobi
 * master, the common FMI co-simulation scheme).
 *
 * An `Fmi3Instance` is the abstraction every co-simulated participant implements —
 * `set` inputs, `doStep(t, dt)`, `get` outputs, and optionally report whether its
 * last evaluation `converged`. Two participant kinds ship here:
 *  - {@link sysmlBlockInstance} — a SysML block driven by the parametric solver
 *    (its input ports are held while `solve` derives the outputs), so a SysML
 *    model co-simulates as a first-class FMU; and
 *  - {@link analyticFmu} — an in-TS FMU defined by a step function, for tests and
 *    for lightweight analytic components.
 *
 * A WebAssembly-compiled fmi3 FMU is the third kind: wrap its exported fmi3
 * functions (fmi3DoStep / fmi3GetFloat64 / fmi3SetFloat64) behind this same
 * `Fmi3Instance` interface and `add()` it to the master. That bridge is not
 * bundled — a browser cannot run the NATIVE binaries inside a standard `.fmu`
 * (only a wasm-compiled FMU has runnable code), so it requires a wasm FMU asset;
 * the interface below is the integration point for one.
 *
 * Semantics notes:
 *  - Coupling is Jacobi: within a step every instance advances on the inputs set
 *    by the PREVIOUS exchange, then outputs are propagated into inputs. Coupled
 *    signals therefore carry the standard one-step Jacobi lag between producer and
 *    consumer. Each captured sample is nonetheless internally self-consistent — a
 *    block's outputs always match the inputs recorded alongside them.
 *  - The clock accumulates `dt`; with non-power-of-two steps floating-point
 *    rounding can make an intermediate clock read e.g. 0.30000000000000004. `run`
 *    lands its final sample exactly on `until`.
 */

import { pathValuesNested } from '@semantics/path-values';
import { reportedValue } from '@semantics/run-value';
import { type ElementId, type Model } from '@core/index';
import { solve } from '@semantics/index';
import { valueTurnsOn } from '@semantics/solver';
import { convert as convertUnit, dimEqual, resolveUnit } from '@semantics/units';
import { fmiVariablesOf, type FmiVariable } from './model-description';

/** A co-simulated FMU instance (the fmi3 co-simulation subset this master uses). */
export interface Fmi3Instance {
  readonly name: string;
  /** The instance's variables (name ↔ valueReference ↔ causality). */
  readonly variables: FmiVariable[];
  /** Enter/exit initialization: compute a consistent initial output set. */
  initialize(): void;
  /** Advance internal state from `currentTime` by `stepSize`. */
  doStep(currentTime: number, stepSize: number): void;
  /** Read a real-valued variable by value reference. */
  getReal(valueReference: number): number;
  /** Set a real-valued input/parameter by value reference. */
  setReal(valueReference: number, value: number): void;
  /**
   * Whether the instance's current values are a valid (converged) evaluation.
   * Optional — a participant without a solve step is always considered converged.
   */
  converged?(): boolean;
  /** Free the instance. */
  terminate(): void;
}

/** A directed value coupling: `from` instance's output → `to` instance's input. */
export interface CoSimConnection {
  fromInstance: string;
  fromVr: number;
  toInstance: string;
  toVr: number;
  /** Takes a value from the unit of the output to the unit of the input, where the two differ. */
  convert?: (value: number) => number;
}

/** One co-simulation time sample: every instance's variable values. */
export interface CoSimSample {
  step: number;
  clock: number;
  /** False if any instance reported a non-converged evaluation for this sample. */
  ok: boolean;
  /** instanceName → (variableName → value). */
  values: Record<string, Record<string, number>>;
  /** The values above that are no finite number, in words by instance and variable: JSON writes `null` for each. Absent where there is none. */
  notFinite?: Record<string, Record<string, string>>;
}

export interface CoSimTrace {
  instances: string[];
  samples: CoSimSample[];
}

/** Deep-copy a sample so callers never alias the master's internal history. */
function cloneSample(s: CoSimSample): CoSimSample {
  const values: Record<string, Record<string, number>> = {};
  for (const k of Object.keys(s.values)) values[k] = { ...s.values[k] };
  return { ...s, values, ...(s.notFinite === undefined ? {} : { notFinite: Object.fromEntries(Object.entries(s.notFinite).map(([k, v]) => [k, { ...v }])) }) };
}

/**
 * How a value goes from an output in the unit `from` to an input in `to`: copied as it stood, 7 of an output in kg was 7 of an
 * input in g. `undefined` where there is nothing to convert: one unit, or a side that is a plain number. Two units of different
 * dimensions, or two of which one is not known here, are no coupling.
 */
function converterOf(from: string | undefined, to: string | undefined, what: string): ((value: number) => number) | undefined {
  if (from === undefined || to === undefined || from === to) return undefined;
  const a = resolveUnit(from);
  const b = resolveUnit(to);
  if (a === undefined || b === undefined || !dimEqual(a.dimension, b.dimension)) throw new Error(`${what}: a value in "${from}" does not convert to "${to}".`);
  if (a.factorToSI === b.factorToSI && (a.offsetSI ?? 0) === (b.offsetSI ?? 0)) return undefined;
  return (value) => convertUnit(value, a, b);
}

/* ─────────────────────────────── master ──────────────────────────────── */

export class CoSimMaster {
  private readonly instances = new Map<string, Fmi3Instance>();
  private readonly connections: CoSimConnection[] = [];
  private clockT = 0;
  private stepCount = 0;
  private samples: CoSimSample[] = [];

  /** Register an instance; its `name` must be unique across the master. */
  add(instance: Fmi3Instance): this {
    if (this.instances.has(instance.name))
      throw new Error(`A co-sim instance named "${instance.name}" is already registered.`);
    this.instances.set(instance.name, instance);
    return this;
  }

  /** Couple `fromInstance.fromVar` (an output) to `toInstance.toVar` (an input). */
  connect(fromInstance: string, fromVar: string, toInstance: string, toVar: string): this {
    const from = this.varOf(fromInstance, fromVar);
    const to = this.varOf(toInstance, toVar);
    if (from.causality !== 'output' && from.causality !== 'local')
      throw new Error(
        `connect: source "${fromInstance}.${fromVar}" must be an output (is "${from.causality}").`,
      );
    if (to.causality !== 'input' && to.causality !== 'parameter')
      throw new Error(
        `connect: target "${toInstance}.${toVar}" must be an input (is "${to.causality}").`,
      );
    if (this.connections.some((c) => c.toInstance === toInstance && c.toVr === to.valueReference))
      throw new Error(`connect: input "${toInstance}.${toVar}" already has a driver.`);
    const convert = converterOf(from.unit, to.unit, `connect: "${fromInstance}.${fromVar}" to "${toInstance}.${toVar}"`);
    this.connections.push({ fromInstance, fromVr: from.valueReference, toInstance, toVr: to.valueReference, ...(convert ? { convert } : {}) });
    return this;
  }

  /** Initialize every instance, propagate initial values, and capture sample 0. */
  reset(): CoSimSample {
    this.clockT = 0;
    this.stepCount = 0;
    this.samples = [];
    for (const inst of this.instances.values()) inst.initialize();
    this.propagate();
    return this.capture();
  }

  /** Advance all instances by `dt`, propagate coupled values, capture a sample. */
  step(dt = 1): CoSimSample {
    if (!Number.isFinite(dt) || dt <= 0)
      throw new Error(`step: dt must be a positive finite number (got ${dt}).`);
    for (const inst of this.instances.values()) inst.doStep(this.clockT, dt);
    this.clockT += dt;
    this.stepCount += 1;
    this.propagate();
    return this.capture();
  }

  /** Run from a fresh reset to exactly `until` in steps of `dt`, returning the series. */
  run(until: number, dt = 1): CoSimTrace {
    if (!Number.isFinite(dt) || dt <= 0)
      throw new Error(`run: dt must be a positive finite number (got ${dt}).`);
    if (!Number.isFinite(until) || until < 0)
      throw new Error(`run: until must be a non-negative finite number (got ${until}).`);
    this.reset();
    // Tolerance scaled by the window (not dt alone) so a huge dt cannot swallow
    // the whole horizon; the last full-ish step is clamped to `remaining` so the
    // final sample lands exactly on `until` even for decimal step sizes.
    const eps = Math.max(Math.abs(until), dt) * 1e-12;
    while (until - this.clockT > eps) {
      const remaining = until - this.clockT;
      this.step(remaining <= dt + eps ? remaining : dt);
    }
    return this.trace();
  }

  get clock(): number {
    return this.clockT;
  }

  trace(): CoSimTrace {
    return { instances: [...this.instances.keys()], samples: this.samples.map(cloneSample) };
  }

  /** Resolve a variable by name on an instance (unique-name checked). */
  private varOf(instanceName: string, varName: string): FmiVariable {
    const inst = this.instances.get(instanceName);
    if (!inst) throw new Error(`No co-sim instance named "${instanceName}".`);
    const matches = inst.variables.filter((x) => x.name === varName);
    if (matches.length === 0)
      throw new Error(`Instance "${instanceName}" has no variable "${varName}".`);
    if (matches.length > 1)
      throw new Error(`Instance "${instanceName}" has ${matches.length} variables named "${varName}" (ambiguous).`);
    return matches[0];
  }

  /** Copy each connected output into its coupled input (Jacobi exchange). */
  private propagate(): void {
    // Two-phase: read every coupled output from the pre-exchange state first,
    // then apply them — so a chain through a lazily-solved block settles the same
    // way regardless of the order connections were declared in.
    const pending: Array<{ to: Fmi3Instance; vr: number; value: number }> = [];
    for (const c of this.connections) {
      const from = this.instances.get(c.fromInstance);
      const to = this.instances.get(c.toInstance);
      if (from && to) pending.push({ to, vr: c.toVr, value: c.convert ? c.convert(from.getReal(c.fromVr)) : from.getReal(c.fromVr) });
    }
    for (const p of pending) p.to.setReal(p.vr, p.value);
  }

  private capture(): CoSimSample {
    const values: Record<string, Record<string, number>> = {};
    const notFinite: Record<string, Record<string, string>> = {};
    let ok = true;
    for (const inst of this.instances.values()) {
      const row: Record<string, number> = {};
      for (const v of inst.variables) row[v.name] = inst.getReal(v.valueReference);
      values[inst.name] = row;
      const words = Object.entries(row).filter(([, v]) => !Number.isFinite(v));
      if (words.length > 0) notFinite[inst.name] = Object.fromEntries(words.map(([name, v]) => [name, String(reportedValue(v))]));
      if (inst.converged && !inst.converged()) ok = false;
    }
    const sample: CoSimSample = { step: this.stepCount, clock: this.clockT, ok, values, ...(Object.keys(notFinite).length === 0 ? {} : { notFinite }) };
    this.samples.push(sample);
    return cloneSample(sample);
  }
}

/* ─────────────────────────── SysML block FMU ─────────────────────────── */

/**
 * Wrap a SysML block as an {@link Fmi3Instance} driven by the parametric solver:
 * input/parameter variables are held constant and {@link solve} derives the
 * outputs over the block's own constraint network. The block is algebraic (no
 * internal state), so outputs are re-solved lazily whenever a held input changes
 * — every read is consistent with the current inputs, and `converged()` reports
 * whether the last solve actually satisfied the constraints and determined
 * every exposed variable. An output the constraints leave free (`y + z = u`
 * with only `u` held) reads back as NaN, never as the split the solve happened
 * to stop at. This lets a SysML model co-simulate alongside external FMUs on
 * one clock.
 *
 * Only numeric (Float64/Int64) ports form the co-simulation surface — Boolean and
 * String features cannot be numerically co-simulated, so they are not exposed as
 * co-sim variables (a numeric solve would otherwise launder their starts).
 */
export function sysmlBlockInstance(model: Model, blockId: ElementId): Fmi3Instance {
  model = pathValuesNested(model);
  // The solve is of the equations in the block, so what it inherits is not among the variables here. A value worked out from
  // others is one the caller may set, as before.
  const variables = fmiVariablesOf(model, blockId)
    .filter((v) => (v.type === 'Float64' || v.type === 'Int64') && model.get(v.featureId)?.ownerId === blockId)
    .map((v): FmiVariable => (v.initial === 'approx' || v.causality === 'calculatedParameter' ? { ...v, causality: 'parameter', variability: 'fixed', initial: undefined } : v));
  const byVr = new Map(variables.map((v) => [v.valueReference, v]));
  const inputs = new Map<ElementId, number>(); // featureId → held value
  const given = new Set<ElementId>(); // the features the caller has set since the start
  let solved = new Map<ElementId, number>();
  let held = inputs;
  let solvedOk = true;
  let dirty = true;

  /**
   * The values the solve holds: those the caller set, and the starts none of them moves. The start of a parameter was computed
   * from the values the model states: held at it, `x = b * 2.0` stayed at 2 with b set to 5.
   */
  const heldValues = (): Map<ElementId, number> => {
    if (given.size === 0) return inputs;
    const parameters = new Set(variables.filter((v) => v.causality === 'parameter').map((v) => v.featureId));
    return new Map([...inputs].filter(([id]) => given.has(id) || !parameters.has(id) || !valueTurnsOn(model, id, given)));
  };

  const seedInputs = (): void => {
    inputs.clear();
    given.clear();
    for (const v of variables) {
      // A start the model does not state (two asserted equations give the feature two values, or it gives none) is the
      // type's default and no value to hold: the solve leaves such a feature free, and its outputs read back as NaN.
      if ((v.causality === 'input' || v.causality === 'parameter') && v.start !== undefined && !v.startWithheld && !v.startDefaulted) {
        const n = Number(v.start);
        if (Number.isFinite(n)) inputs.set(v.featureId, n);
      }
    }
    dirty = true;
  };

  const ensureSolved = (): void => {
    if (!dirty) return;
    held = heldValues();
    // A non-finite held input cannot be a fixed override (solve filters it out),
    // which would silently launder into fabricated finite outputs — so flag the
    // step as non-converged and let those outputs read back as NaN.
    const hasNonFinite = [...inputs.values()].some((v) => !Number.isFinite(v));
    if (hasNonFinite) {
      solved = new Map();
      solvedOk = false;
    } else {
      const r = solve(model, { fixed: held, scopeId: blockId });
      solved = r.values;
      // An output the equations leave free has no value to hand on: it is not
      // in `r.values`, so it reads back as NaN, and the step is no evaluation.
      const free = new Set(r.free);
      solvedOk = r.converged && !variables.some((v) => free.has(v.featureId));
    }
    dirty = false;
  };

  seedInputs();

  return {
    name: model.get(blockId)?.declaredName || String(blockId),
    variables,
    initialize() {
      seedInputs(); // restore declared start values so re-runs restart cleanly
      ensureSolved();
    },
    doStep() {
      ensureSolved();
    },
    setReal(vr, value) {
      const v = byVr.get(vr);
      if (v && (v.causality === 'input' || v.causality === 'parameter')) {
        inputs.set(v.featureId, value);
        given.add(v.featureId);
        dirty = true;
      }
    },
    getReal(vr) {
      const v = byVr.get(vr);
      if (!v) return NaN;
      ensureSolved();
      if (held.has(v.featureId)) return held.get(v.featureId)!;
      return solved.get(v.featureId) ?? NaN;
    },
    converged() {
      ensureSolved();
      return solvedOk;
    },
    terminate() {
      inputs.clear();
      held = inputs;
      solved = new Map();
    },
  };
}

/* ───────────────────────────── analytic FMU ──────────────────────────── */

export interface AnalyticSpec {
  inputs?: string[];
  outputs?: string[];
  parameters?: Record<string, number>;
  /** Initial values (name → value); missing entries default to 0. */
  initial?: Record<string, number>;
  /**
   * Advance the internal state by `dt` at time `t`; read/write any variable by
   * name through `v`. Outputs must be written here (or in `initial`).
   */
  doStep: (v: Map<string, number>, dt: number, t: number) => void;
}

/**
 * An in-TS {@link Fmi3Instance} defined by a step function — for tests and for
 * lightweight analytic co-simulation components (e.g. an integrator).
 */
export function analyticFmu(name: string, spec: AnalyticSpec): Fmi3Instance {
  const inNames = spec.inputs ?? [];
  const outNames = spec.outputs ?? [];
  const paramNames = Object.keys(spec.parameters ?? {});
  const allNames = [...paramNames, ...inNames, ...outNames];
  const dup = allNames.find((n, i) => allNames.indexOf(n) !== i);
  if (dup) throw new Error(`analyticFmu "${name}": duplicate variable name "${dup}".`);

  const values = new Map<string, number>();

  // Sequential value references over parameters, inputs, then outputs.
  const variables: FmiVariable[] = [];
  let vr = 0;
  const add = (n: string, causality: FmiVariable['causality']): void => {
    variables.push({
      featureId: `${name}.${n}`,
      name: n,
      valueReference: vr++,
      type: 'Float64',
      causality,
      variability: causality === 'parameter' ? 'fixed' : 'continuous',
    });
  };
  for (const n of paramNames) add(n, 'parameter');
  for (const n of inNames) add(n, 'input');
  for (const n of outNames) add(n, 'output');
  const byVr = new Map(variables.map((v) => [v.valueReference, v]));
  const paramOverrides = new Map<string, number>(); // parameters set via setReal survive re-seed

  const seed = (): void => {
    values.clear();
    for (const [n, val] of Object.entries(spec.parameters ?? {})) values.set(n, val);
    for (const [n, val] of Object.entries(spec.initial ?? {})) values.set(n, val);
    for (const v of variables) if (!values.has(v.name)) values.set(v.name, 0);
    for (const [n, val] of paramOverrides) values.set(n, val);
  };
  seed();

  return {
    name,
    variables,
    initialize() {
      seed();
    },
    doStep(t, dt) {
      spec.doStep(values, dt, t);
    },
    getReal(ref) {
      const v = byVr.get(ref);
      return v ? values.get(v.name) ?? NaN : NaN;
    },
    setReal(ref, value) {
      const v = byVr.get(ref);
      if (!v) return;
      if (v.causality === 'input' || v.causality === 'parameter') {
        values.set(v.name, value);
        if (v.causality === 'parameter') paramOverrides.set(v.name, value);
      }
    },
    terminate() {
      values.clear();
      paramOverrides.clear();
    },
  };
}
