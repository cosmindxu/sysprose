/**
 * `connection-compatibility` — do the two ends of a connection agree?
 *
 * WHY. Only `port-direction` existed, and it checks that a direction is
 * DECLARED. `connect battery.powerOut to flightComputer.motorOut` (out→out) and
 * a PowerPort wired to a DataPort both passed silently. Confirmed by execution,
 * Fable advisory 2026-09-02.
 *
 * N-ARY (nary-compat). A connection or interface of three or more ends is judged
 * pair by pair with the binary logic below (§7.12.1 conformance is between two
 * ports; a port "may be connected to one or more other port usages"). Every pair
 * whose ends both resolve to ports is checked once; a pair with an unresolved
 * end is skipped, the others still are. Direction mismatches (out/out, in/in)
 * are not findings there: fan-out and fan-in are legal, and only a pair on opposite
 * sides (`portSide`: one all-in, the other all-out) is judged; two sinks, two
 * sources, or an end with no directed feature are not judged against each other
 * (coordinator fence, wave 11). The binary case is unchanged.
 *
 * WHAT THE ENDS ARE. After the feature-chain pass, `source[0]`/`target[0]` of a
 * connector are the IMPLICIT per-usage port copies (`ensureImplicitFeature`),
 * which carry `direction` but neither the port type nor conjugation; those live
 * on the prototype and are reached through `generalizationsOf` (Redefinition →
 * prototype → FeatureTyping). Two consequences shape this rule:
 *  - findings are anchored on the CONNECTOR, never on an end — `validate()`
 *    drops any diagnostic anchored on an implicit element;
 *  - the type check compares PortDefinition CLOSURES and flags only when they
 *    are disjoint, so a specialised port def still matches its ancestor, and
 *    `T` ↔ `~T` (the canonical compatible pair, same FeatureTyping target) is
 *    never flagged.
 *
 * SEVERITY. Warning. SysML v2 does not forbid out→out at the language level —
 * a Connector relates features, and complementarity is what interfaces and
 * conjugated ports EXPRESS, as a modelling choice. Flagging it as an error
 * would make legal models fail `isValid()`. `--strict` promotes it.
 *
 * Lives in its own module so it can be tested and reviewed on its own; the
 * registry in `rules.ts` lists it.
 */

import { refSegments } from '../core/names';
import { isDefinition, type ElementId, type ElementRecord, type Model } from '@core/index';
import { resolveName } from '../semantics/resolve-names';
import { connectorEndChainsOf, connectorEndsOf, payloadOf } from '../semantics/connectors';
import { generalizationsOf } from '../semantics/inheritance';
import {
  conjugateDirection,
  conjugatedAround,
  conjugationConflict,
  conjugationOf,
  declaredDirection,
  directedFeaturesOf,
  declaredDefinitions,
  directionSeen,
  endMismatches,
  payloadDefinition,
  definitionEndsFor,
  hasLibraryEnds,
  portConjugated,
  portMismatches,
  type PortMismatch,
  mismatchFeatureText,
  portSide,
} from '../semantics/port-conformance';
import type { Diagnostic, ValidationRule } from './types';

const CONNECTOR_KINDS = new Set(['ConnectionUsage', 'InterfaceUsage', 'Connector']);

/**
 * The conjugation the ports BEFORE the last step of an end's chain add to it: none. `~Outer` reverses Outer's directed
 * features (§7.12.3); a port nested in it is undirected, so `b.q.inner` with `q : ~Outer` is still typed by `Inner`
 * and is conjugated only by its own `~` (§8.4.8.1). Kept as a function so every call site states the reading.
 */
function chainConjugation(_model: Model, _connector: ElementRecord, _chain: string | undefined, _endId?: ElementId): boolean {
  return false;
}

/** The thing a port belongs to: its owner, past the ports it is nested in. */
function holderOf(model: Model, portId: ElementId): ElementRecord | undefined {
  const seen = new Set<ElementId>([portId]);
  let cur = model.get(portId)?.ownerId ?? null;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const el = model.get(cur);
    if (el?.eClass !== 'PortUsage') return el;
    cur = el.ownerId;
  }
  return undefined;
}

/**
 * Is one of the two ports a port of a thing, and the other a port of a part INSIDE that thing (`part def Sys { port p : In; part
 * a : A; connect p to a.p; }`)? What comes in at `Sys` is what goes in at `a`, so the two are the same way round, not
 * conjugates: `p` is seen from inside, as a flow sees a port of its own owner ({@link flowEndCompatibility}). The ends are copies
 * under the thing each path goes through, an inherited port's too, save where the part has no name of its own (`part :>> a : A;`,
 * then `connect p to a.p`): that end is A's port, and its path says that it is reached through a part of the connector's owner.
 * A package holds parts side by side, and has no inside.
 */
function delegates(model: Model, connector: ElementRecord, [a, b]: readonly [ElementId, ElementId], paths: readonly [string | undefined, string | undefined]): boolean {
  const inside = (outer: ElementId, inner: ElementId, path: string | undefined): boolean => {
    const holder = holderOf(model, outer);
    if (holder === undefined || holder.eClass === 'Package' || holder.eClass === 'LibraryPackage') return false;
    const steps = path === undefined ? [] : refSegments(path);
    if (steps.length > 1 && holder.id === connector.ownerId) {
      const first = resolveName(model, holder.id, steps[0]!);
      if (first !== undefined && first.eClass !== 'PortUsage' && first.id !== holder.id) return true;
    }
    const seen = new Set<ElementId>();
    for (let cur = holderOf(model, inner)?.ownerId ?? null; cur !== null && !seen.has(cur); cur = model.get(cur)?.ownerId ?? null) {
      if (cur === holder.id) return true;
      seen.add(cur);
    }
    return false;
  };
  return inside(a, b, paths[1]) || inside(b, a, paths[0]);
}

function qualifiedLabel(model: Model, el: ElementRecord): string {
  const parts: string[] = [];
  const visited = new Set<string>();
  let cur: ElementRecord | undefined = el;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    parts.unshift(cur.declaredName ?? cur.declaredShortName ?? `«${cur.eClass}»`);
    cur = cur.ownerId !== null ? model.get(cur.ownerId) : undefined;
  }
  return parts.join('::');
}

/**
 * What a connector end tells us once its prototype chain is followed.
 *
 * Exported with {@link portFacets} because it is the ONE correct reading of a
 * port's direction in this tree, and a second reading is how two commands come
 * to disagree about what an `in` port is: `attrs.direction` alone misses the
 * direction a usage inherits from its prototype and misses conjugation
 * entirely, so `~PowerPort` reads as its own opposite. The signature census in
 * `src/api/analytics.ts` asks the same question for the opposite reason — it
 * counts imports and exports rather than judging a pair — and it asks it here.
 */
export interface PortFacets {
  el: ElementRecord;
  /** Declared on the end or inherited from its prototype; undefined if never declared. */
  direction?: string;
  /** Whether its definition is conjugated ({@link portConjugated}). */
  conjugated: boolean;
  /** Every PortDefinition in the end's generalization closure. */
  defs: ElementRecord[];
}

/** The facets of the port `id` names, or `undefined` when it names no port. */
export function portFacets(model: Model, id: ElementId): PortFacets | undefined {
  const el = model.get(id);
  if (!el || el.eClass !== 'PortUsage') return undefined;
  let direction = typeof el.attrs.direction === 'string' ? el.attrs.direction : undefined;
  const closure = generalizationsOf(model, id);
  for (const g of closure) {
    if (direction === undefined && typeof g.attrs.direction === 'string') direction = g.attrs.direction;
  }
  return { el, direction, conjugated: portConjugated(model, id), defs: closure.filter((g) => g.eClass === 'PortDefinition') };
}

export const connectionCompatibility: ValidationRule = {
  id: 'connection-compatibility',
  description: 'Connection ends are both `out` / both `in`, or carry unrelated port types.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const mk = (message: string, elementId: string): Diagnostic => ({
      id: `connection-compatibility#${n++}`,
      ruleId: 'connection-compatibility',
      severity: 'warning',
      message,
      elementId,
    });
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true) continue;
      if (!CONNECTOR_KINDS.has(el.eClass)) continue;
      const allEnds = connectorEndsOf(model, el.id);
      if (allEnds.length < 2) continue; // `connector-endpoints` owns that case
      const name = qualifiedLabel(model, el);
      const nary = allEnds.length > 2;
      const chains = connectorEndChainsOf(model, el.id);
      const along = allEnds.map((e, i) => chainConjugation(model, el, chains.length === allEnds.length ? chains[i] : undefined, e));
      const pairs: [ElementId, ElementId, number, number][] = [];
      for (let i = 0; i < allEnds.length; i++) for (let j = i + 1; j < allEnds.length; j++) pairs.push([allEnds[i], allEnds[j], i, j]);
      for (const [e0, e1, i0, i1] of pairs) {
      const ends: [ElementId, ElementId] = [e0, e1];
      const a = portFacets(model, ends[0]);
      const b = portFacets(model, ends[1]);
      if (!a || !b) continue; // not port-to-port (or unresolved): this pair is not judged
      if (nary && a.el.id === b.el.id) continue;
      // n-ary fence: two ends on the same side (two sinks or two sources of the one exchange: fan-in/fan-out) need not
      // match each other (a source of a type specialising both sinks' types conforms to each), and two ends with no
      // directed feature give no side to tell; only a pair on opposite sides is judged. May under-report; never flags a
      // legal fan.
      if (nary) {
        const sa = portSide(model, ends[0]);
        const sb = portSide(model, ends[1]);
        if (sa === undefined || sb === undefined || sa === sb) continue;
      }

      const delegated = !nary && delegates(model, el, ends, chains.length === 2 ? [chains[0], chains[1]] : [undefined, undefined]);

      // (a) Direction — only when BOTH are declared (a missing one is
      //     port-direction's finding), neither is inout, and conjugation is the
      //     same on both sides (conjugating one side flips its directions).
      if (
        !nary &&
        !delegated &&
        a.direction !== undefined &&
        b.direction !== undefined &&
        a.direction !== 'inout' &&
        b.direction !== 'inout' &&
        a.direction === b.direction &&
        (a.conjugated !== along[i0]) === (b.conjugated !== along[i1])
      ) {
        out.push(
          mk(
            `Connection "${name}" joins two \`${a.direction}\` ports (${qualifiedLabel(model, a.el)} and ${qualifiedLabel(model, b.el)}); one end is normally \`in\` and the other \`out\`.`,
            el.id,
          ),
        );
      }

      // (b) Conformance. Where either port has DIRECTED features, the
      //     question is §7.12.1's: every directed feature of each port needs a
      //     feature of a conforming definition with the conjugate direction on
      //     the other (structural, so two port definitions with matching
      //     features conform, and `T` to `T` with `out` features does not).
      //     Where neither has one, it stays nominal: a port definition in common.
      // An interface definition whose ends are typed by the two says itself that they go together; whether each port is what
      // its end asks for is `interface-end-conformance`'s.
      const stated = declaredDefinitions(model, el.id).some((d) => {
        const typed = definitionEndsFor(model, d.id).map((e) => declaredDefinitions(model, e.id).length > 0);
        return typed.length === allEnds.length && typed.every(Boolean);
      });
      const facing = portMismatches(model, ends[0], ends[1], along[i0], along[i1]);
      // A port passed on to a part inside is the same way round as the part's; two that are conjugates conform by the letter.
      const mismatches = delegated && facing !== undefined && facing.length > 0 ? portMismatches(model, ends[0], ends[1], !along[i0], along[i1]) : facing;
      if (mismatches !== undefined) {
        // n-ary: out/out and in/in are the legal fan-in and fan-out shapes
        const shown = nary ? mismatches.filter((m) => m.reason !== 'direction') : mismatches;
        if (shown.length > 0) {
          // A nested port has no direction (§8.4.8.1), so what goes the same way in two of them is not asked by the letter: what is, is said first.
          const byLetter = (m: PortMismatch): boolean => m.reason === 'direction' && m.path.length > 0;
          const found = shown.find((m) => !byLetter(m)) ?? shown[0];
          // The first end was read turned round: its direction is said as the text has it.
          const turned = mismatches !== facing && found.end === ends[0] && found.feature.direction !== undefined;
          const first = turned ? { ...found, feature: { ...found.feature, direction: conjugateDirection(found.feature.direction!) } } : found;
          const f = `\`${mismatchFeatureText(first, typeSuffix(model, first.feature.el.id))}\``;
          const where = qualifiedLabel(model, model.get(first.reason === 'contradiction' ? first.port : first.end) ?? first.feature.el);
          const otherPort = first.end === ends[0] ? b.el : a.el;
          const why =
            first.reason === 'direction' && first.other
              ? delegated
                ? `\`${first.feature.name}\` of ${where} and \`${first.other.name}\` on ${qualifiedLabel(model, otherPort)} go opposite ways, and a port passed on to a part inside keeps the direction of every feature or of none`
                : `${f} of ${where} meets \`${first.other.direction} ${first.other.name}\` on ${qualifiedLabel(model, otherPort)}, which is not its conjugate (in↔out, inout↔inout)`
              : first.reason === 'contradiction'
                ? `${first.typed === undefined ? where : qualifiedLabel(model, model.get(first.typed)!)} is typed by ${(conjugationConflict(model, first.typed ?? first.port)?.types ?? ['a definition', 'its conjugate']).join(' and by ')}, so \`${[...(first.typed === undefined ? [] : first.path), first.feature.name].join('.')}\` is \`in\` by one and \`out\` by the other and no feature can be said to match it`
              : first.reason === 'undirected'
                ? `${f} of ${where} has no same-named feature of a conforming definition on ${qualifiedLabel(model, otherPort)}`
                : first.reason === 'nested'
                  ? `the nested ${f} of ${where} has no nested port of that name on ${qualifiedLabel(model, otherPort)}`
                  : `${f} of ${where} has no feature of a conforming definition on ${qualifiedLabel(model, otherPort)}`;
          const more = shown.length > 1 ? ` (${shown.length - 1} more unmatched feature${shown.length > 2 ? 's' : ''})` : '';
          // What no flow could carry is worth a warning; what only stands on one side, where a definition pairs the two, is said.
          const flows = shown.some((m) => m.reason === 'direction' || m.reason === 'definition' || m.reason === 'contradiction');
          if (byLetter(first) && !delegated) {
            const others = shown.length > 1 ? ` (${shown.length - 1} more feature${shown.length > 2 ? 's' : ''})` : '';
            out.push(mk(`Connection "${name}" joins ports with nested ports that are not opposite in direction: ${f} of ${where} meets \`${first.other!.direction} ${[...first.path, first.other!.name].join('.')}\` on ${qualifiedLabel(model, otherPort)}${others}. By the letter of the standard they fit, because a nested port has no direction (SysML v2 §8.4.8.1); usually it is a mistake all the same.`, el.id));
            continue;
          }
          // `connect a.p.n to b.q.n` with `q : ~P`: the `~` is one of q, and n has no direction it could turn.
          const around = first.reason === 'direction' && !delegated ? ends.map((e) => conjugatedAround(model, e)).find((x) => x !== undefined) : undefined;
          const note = around === undefined ? '' : ` The \`~\` of ${qualifiedLabel(model, around)} turns its own directed features and not those of a port in it (§7.12.3); write \`~\` on the inner port to turn them.`;
          out.push({ ...mk(`Connection "${name}" joins ports that do not conform (SysML v2 §7.12.1): ${why}${more}.${note}`, el.id), ...(stated && !flows ? { severity: 'info' as const } : {}) });
        }
        // §7.12.1 matches features by definition and direction; how many each carries is no part of it, and is said.
        if (shown.length === 0) {
          const fb = directedFeaturesOf(model, ends[1]);
          for (const f of directedFeaturesOf(model, ends[0])) {
            const g = fb.find((x) => x.name === f.name);
            const [ra, rb] = [f.el.attrs.multiplicity, g?.el.attrs.multiplicity];
            if (g === undefined || g.el.id === f.el.id || (ra ?? '1') === (rb ?? '1')) continue;
            out.push({
              ...mk(`Connection "${name}" joins \`${f.name}\` [${String(ra ?? 1)}] of ${qualifiedLabel(model, a.el)} to \`${g.name}\` [${String(rb ?? 1)}] of ${qualifiedLabel(model, b.el)}: ports conform by definition and direction (§7.12.1), and the numbers are not compared.`, el.id),
              severity: 'info',
            });
          }
        }
      } else if (a.defs.length > 0 && b.defs.length > 0) {
        const shared = a.defs.some((x) => b.defs.some((y) => y.id === x.id));
        if (!shared && !stated) {
          const nameOf = (defs: ElementRecord[]) => defs.map((d) => d.declaredName ?? `«${d.eClass}»`).join('/');
          // Neither has a feature the other lacks, so the two conform (§7.12.1): only their names differ.
          out.push({
            ...mk(`Connection "${name}" joins ${qualifiedLabel(model, a.el)} : ${nameOf(a.defs)} to ${qualifiedLabel(model, b.el)} : ${nameOf(b.defs)}, which share no port definition. Neither says what passes, so nothing but their types tells whether they go together.`, el.id),
          });
        }
      }
      }
    }
    return out;
  },
};

/** ` : Def` for a feature with a declared definition, '' otherwise. */
function typeSuffix(model: Model, id: ElementId): string {
  const defs = declaredDefinitions(model, id);
  return defs.length > 0 ? ` : ${defs.map((d) => d.declaredName ?? `«${d.eClass}»`).join(', ')}` : '';
}

function defNames(defs: ElementRecord[], conjugated: (d: ElementRecord) => boolean = () => false): string {
  return defs.map((d) => `${conjugated(d) && d.eClass === 'PortDefinition' ? '~' : ''}${d.declaredName ?? `«${d.eClass}»`}`).join(', ');
}

/**
 * `interface-end-conformance` — does each related feature of a connection typed
 * by a connection or interface definition conform to the end it redefines?
 *
 * KerML §7.4.6.1: a connector end redefines the end of the association typing
 * the connector, and its links relate only things classified by that end's
 * type. A related port of another definition, or with the opposite
 * conjugation, does not conform. It is a warning, not an error: classifiers are
 * not disjoint, so the model is not contradictory, but the interface no longer
 * says what is exchanged across it. Ends pair by the end name written in the
 * connection (`connect sender ::> a.p to …`), else by position.
 */
export const interfaceEndConformance: ValidationRule = {
  id: 'interface-end-conformance',
  description: 'A connection end does not conform to the end of the connection or interface definition that types it.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || !CONNECTOR_KINDS.has(el.eClass)) continue;
      for (const m of endMismatches(model, el.id)) {
        const rel = model.get(m.related);
        if (!rel) continue;
        const endText = `\`${m.end.declaredName ?? '«end»'} : ${defNames(m.required, (d) => conjugationOf(model, m.end.id, d.id) === true)}\``;
        const relText = `${qualifiedLabel(model, rel)} : ${defNames(m.actual, (d) => rel.eClass === 'PortUsage' && conjugationOf(model, rel.id, d.id) === true)}`;
        const why =
          m.reason === 'conjugation'
            ? directedFeaturesOf(model, m.related).length > 0
              ? `the end and the port it relates are conjugated differently, so the directions of the port's features are reversed with respect to the end (§7.12.3)`
              : `the end and the port it relates are conjugated differently: a port typed by a port definition is not classified by its conjugate, and the other way round (§7.12.3, KerML §7.4.6)`
            : `which ${defNames(m.actual)} does not specialise, so the connection can only link something that is both (KerML §7.4.6)`;
        out.push({
          id: `interface-end-conformance#${n++}`,
          ruleId: 'interface-end-conformance',
          severity: 'warning',
          message: `Connection "${qualifiedLabel(model, el)}" relates ${relText} through its end ${endText}${m.reason === 'conjugation' ? ': ' : ', '}${why}.`,
          elementId: el.id,
        });
      }
    }
    return out;
  },
};

/**
 * `flow-end-compatibility` — does a flow's payload conform to the features it
 * flows between, and does it flow from an output to an input?
 *
 * §7.16: a streaming flow takes its payload from an output feature of its
 * source and delivers it to an input feature of its target; §7.12.1: a
 * transfer between ports goes from `out` features to matching `in` features.
 * Directions are read through the conjugation of the ports the end is reached
 * through ({@link directionSeen}, the reading of `icd`): where that is not decided, nothing is said of it here. A payload that does not resolve, or an
 * untyped end, gives no finding.
 */
export const flowEndCompatibility: ValidationRule = {
  id: 'flow-end-compatibility',
  description: 'A flow payload does not conform to its end features, or a flow runs from an input or into an output.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const mk = (message: string, elementId: ElementId): Diagnostic => ({
      id: `flow-end-compatibility#${n++}`,
      ruleId: 'flow-end-compatibility',
      severity: 'warning',
      message,
      elementId,
    });
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true) continue;
      if (el.eClass !== 'Flow' && el.eClass !== 'FlowUsage' && el.eClass !== 'SuccessionFlowUsage') continue;
      const src = el.source?.[0];
      const tgt = el.target?.[0];
      const name = qualifiedLabel(model, el);
      const payload = payloadOf(el);
      const pdef = payload ? payloadDefinition(model, el.id, payload) : undefined;
      if (pdef) {
        for (const [end, role] of [
          [src, 'source'],
          [tgt, 'target'],
        ] as const) {
          if (end === undefined) continue;
          // A message's ends are the events or occurrences it goes between (§7.16.3), not features that hold what it
          // carries: `message of Sig from a to b` between two parts says nothing about a part being a Sig.
          const endFeature = model.get(end);
          if (el.attrs.isMessage === true && endFeature !== undefined && endFeature.eClass !== 'ItemUsage' && declaredDirection(model, end) === undefined) continue;
          const defs = declaredDefinitions(model, end);
          if (defs.length === 0) continue;
          const conforms = defs.some(
            (d) =>
              d.id === pdef.id ||
              generalizationsOf(model, d.id).some((g) => g.id === pdef.id) ||
              generalizationsOf(model, pdef.id).some((g) => g.id === d.id),
          );
          if (!conforms) {
            const endEl = model.get(end);
            out.push(
              mk(
                `Flow "${name}" carries ${pdef.declaredName ?? payload} but its ${role} ${endEl ? qualifiedLabel(model, endEl) : end} is ${defNames(defs)}, and neither specialises the other (SysML v2 §7.16).`,
                el.id,
              ),
            );
          }
        }
      }
      const owned = (id: ElementId | undefined) => {
        const e = id ? model.get(id) : undefined;
        return e !== undefined && e.ownerId !== null && model.get(e.ownerId)?.eClass === 'PortUsage';
      };
      // Only an end reached through a port is judged: an action parameter's
      // direction is relative to the action, and a flow between actions at the
      // same level is out-to-in by the same reading, but a flow into a nested
      // action's parameter from its owner's parameter runs in-to-in legally.
      // A port of the flow's own owner is seen from inside: what it takes `in` goes on to the parts, and what they give
      // leaves through its `out` (`flow fuelInPort.fuel to fuelTank.fuel;` in the vehicle that has the port).
      const ownPort = (id: ElementId, chain: unknown): boolean => {
        const port = model.get(model.get(id)!.ownerId!)!;
        if (port.attrs.isEnd === true || (typeof chain === 'string' && refSegments(chain).length > 2) || el.ownerId === null) return false;
        return port.ownerId === el.ownerId || generalizationsOf(model, el.ownerId).some((g) => g.id === port.ownerId);
      };
      if (src !== undefined && owned(src) && !ownPort(src, el.attrs.sourceChain) && directionSeen(model, src) === 'in') {
        out.push(mk(`Flow "${name}" takes its payload from ${qualifiedLabel(model, model.get(src)!)}, an \`in\` feature of its port; a flow's source is an output (§7.12.1, §7.16).`, el.id));
      }
      if (tgt !== undefined && owned(tgt) && !ownPort(tgt, el.attrs.targetChain) && directionSeen(model, tgt) === 'out') {
        out.push(mk(`Flow "${name}" delivers its payload to ${qualifiedLabel(model, model.get(tgt)!)}, an \`out\` feature of its port; a flow's target is an input (§7.12.1, §7.16).`, el.id));
      }
      // A directed feature OF an occurrence beside the flow (`from a.w`, `w` a feature of the part `a`), not through a
      // port: the flow receives its payload from the source's output and delivers it to the target's input (§7.16), so
      // an `in` source or an `out` target runs the wrong way. A feature of the flow's own owner (`from x` where `x` is
      // the owner's parameter) is a delegation and is not judged here.
      const besideFeature = (id: ElementId | undefined): id is ElementId => {
        if (id === undefined || owned(id)) return false;
        const occ = flowEndOccurrence(model, el, id);
        return occ !== undefined && occ.id !== id;
      };
      if (besideFeature(src) && directionSeen(model, src) === 'in') {
        out.push(mk(`Flow "${name}" takes its payload from ${qualifiedLabel(model, model.get(src)!)}, an \`in\` feature; a flow receives its payload from an output feature of its source (SysML v2 §7.16).`, el.id));
      }
      if (besideFeature(tgt) && directionSeen(model, tgt) === 'out') {
        out.push(mk(`Flow "${name}" delivers its payload to ${qualifiedLabel(model, model.get(tgt)!)}, an \`out\` feature; a flow delivers its payload to an input feature of its target (SysML v2 §7.16).`, el.id));
      }
    }
    return out;
  },
};

/**
 * `port-typing` — §7.12.2: "A port usage must only be defined by port
 * definitions." A port typed by an item, part or attribute definition says what
 * passes but not as a port: it has no conjugate, and its features are the
 * item's, not directed features of a port. A warning while models that write
 * this form are brought to the spec's.
 */
export const portTyping: ValidationRule = {
  id: 'port-typing',
  description: 'A port usage is typed by a definition that is not a port definition.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true || el.eClass !== 'PortUsage') continue;
      const defs = declaredDefinitions(model, el.id).filter((d) => d.attrs.isLibrary !== true);
      const wrong = defs.filter((d) => d.eClass !== 'PortDefinition');
      if (wrong.length === 0) continue;
      out.push({
        id: `port-typing#${n++}`,
        ruleId: 'port-typing',
        severity: 'warning',
        message: `Port "${qualifiedLabel(model, el)}" is typed by ${wrong.map((d) => `${d.declaredName ?? '«def»'} (${d.eClass})`).join(', ')}; a port usage is defined only by port definitions (SysML v2 §7.12.2).`,
        elementId: el.id,
      });
    }
    return out;
  },
};

const CONNECTION_DEF_KINDS = new Set(['ConnectionDefinition', 'InterfaceDefinition', 'AllocationDefinition', 'FlowDefinition']);

/**
 * `connector-typing-kind` — SysML v2 §7.13.2: "A connection usage must only be defined by connection definitions (of
 * any kind) or KerML association structures"; §7.14.2: "An interface usage must only be defined by interface
 * definitions"; §7.16.2: "A flow usage must only be defined by flow definitions or KerML interactions".
 * A connection usage typed by a part definition, an interface usage typed by a plain connection definition, or a flow
 * usage typed by an item definition is not what the spec says it may be; the typing makes the usage a link of
 * something that is not an association, and its ends are never read. Only a typing target that is a SysML
 * definition of the wrong kind is judged; a KerML library classifier (structure, association, interaction) is not.
 * (A flow definition and an allocation definition are kinds of connection definition, and an interface definition is
 * too, so a connection usage may be typed by any of them.) Warning.
 */
export const connectorTypingKind: ValidationRule = {
  id: 'connector-typing-kind',
  description: 'A connection, interface or flow usage is typed by a definition of a kind the spec does not allow.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
      let allowed: Set<string>;
      let kind: string;
      let clause: string;
      if (el.eClass === 'ConnectionUsage') {
        allowed = CONNECTION_DEF_KINDS;
        kind = 'connection';
        clause = '§7.13.2: a connection usage is defined only by connection definitions';
      } else if (el.eClass === 'InterfaceUsage') {
        allowed = new Set(['InterfaceDefinition']);
        kind = 'interface';
        clause = '§7.14.2: an interface usage is defined only by interface definitions';
      } else if (el.eClass === 'Flow' || el.eClass === 'FlowUsage' || el.eClass === 'SuccessionFlowUsage') {
        allowed = new Set(['FlowDefinition']);
        kind = 'flow';
        clause = '§7.16.2: a flow usage is defined only by flow definitions';
      } else continue;
      const typed = declaredDefinitions(model, el.id);
      // A `Flow` (written with `from … to …`) is a relationship: its typing is the names it was written with.
      if (typeof el.attrs.definedBy === 'string') {
        for (const nm of el.attrs.definedBy.split(', ')) {
          const hit = resolveFrom(model, el.ownerId, nm);
          if (hit !== undefined && isDefinition(hit.eClass)) typed.push(hit);
        }
      }
      const wrong = typed.filter(
        (d) => d.attrs.isLibrary !== true && d.eClass.endsWith('Definition') && !allowed.has(d.eClass),
      );
      if (wrong.length === 0) continue;
      out.push({
        id: `connector-typing-kind#${n++}`,
        ruleId: 'connector-typing-kind',
        severity: 'warning',
        message: `The ${kind} usage "${qualifiedLabel(model, el)}" is typed by ${wrong.map((d) => `${d.declaredName ?? '«def»'} (${d.eClass})`).join(', ')} (SysML v2 ${clause}).`,
        elementId: el.id,
      });
    }
    return out;
  },
};

/**
 * `interface-end-not-port` — SysML v2 §7.14.2: "All the end features of an interface definition or usage must be port
 * usages." An end of an interface definition that is not a port usage and is typed by definitions none of which is a
 * port definition, or an interface usage joining a feature that is not a port (a part, an item, an attribute), says
 * what is related but not through a port. A keyword-less end typed by a port definition IS a port (the `port` keyword is
 * optional there), and an untyped end or one reaching an unresolved feature is not judged. Warning.
 */
export const interfaceEndNotPort: ValidationRule = {
  id: 'interface-end-not-port',
  description: 'An end of an interface definition or usage is not a port usage.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const push = (el: ElementRecord, text: string) =>
      out.push({
        id: `interface-end-not-port#${n++}`,
        ruleId: 'interface-end-not-port',
        severity: 'warning',
        message: `${text} (SysML v2 §7.14.2: all the end features of an interface definition or usage must be port usages).`,
        elementId: el.id,
      });
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
      if (el.eClass === 'InterfaceDefinition') {
        for (const end of model.children(el.id)) {
          if (end.attrs.isEnd !== true || end.eClass === 'PortUsage' || end.attrs.isLibrary === true) continue;
          const defs = declaredDefinitions(model, end.id).filter((d) => d.attrs.isLibrary !== true);
          if (defs.length === 0 || defs.some((d) => d.eClass === 'PortDefinition')) continue;
          push(end, `The end "${qualifiedLabel(model, end)}" of the interface definition is typed by ${defNames(defs)}, not a port definition`);
        }
      } else if (el.eClass === 'InterfaceUsage') {
        for (const id of connectorEndsOf(model, el.id)) {
          const end = model.get(id);
          if (!end || end.eClass === 'PortUsage' || end.eClass === 'ReferenceUsage' || !end.eClass.endsWith('Usage')) continue;
          const shown = end.attrs.implicit === true && end.ownerId !== null ? model.get(end.ownerId) : end;
          push(el, `The interface usage "${qualifiedLabel(model, el)}" joins ${shown ? qualifiedLabel(model, shown) : id}, a ${end.eClass.replace(/Usage$/, '').toLowerCase()} rather than a port`);
        }
      }
    }
    return out;
  },
};

const NON_OCCURRENCE_KINDS = new Set(['AttributeUsage', 'EnumerationUsage']);

/**
 * `succession-non-occurrence` — SysML v2 §7.13.5: a succession usage "is a kind of connection usage ... that
 * relates occurrences in time"; its ends are occurrence usages. `first x then y` where `x` or `y` is an attribute
 * (a value, not an occurrence) orders nothing in time. Only an end that resolves to an attribute or enumeration usage
 * is judged; a plain reference whose kind is not read is not. Warning.
 */
export const successionNonOccurrence: ValidationRule = {
  id: 'succession-non-occurrence',
  description: 'A succession relates an attribute, which is not an occurrence.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true || el.eClass !== 'Succession') continue;
      for (const id of [...(el.source ?? []), ...(el.target ?? [])]) {
        const end = model.get(id);
        if (!end || !NON_OCCURRENCE_KINDS.has(end.eClass)) continue;
        out.push({
          id: `succession-non-occurrence#${n++}`,
          ruleId: 'succession-non-occurrence',
          severity: 'warning',
          message: `The succession "${qualifiedLabel(model, el)}" relates ${qualifiedLabel(model, end)}, an ${end.eClass.replace(/Usage$/, '').toLowerCase()} usage, which is not an occurrence (SysML v2 §7.13.5: a succession relates occurrences in time).`,
          elementId: el.id,
        });
      }
    }
    return out;
  },
};

/**
 * `message-non-occurrence` — SysML v2 §7.16.3 and §8.4.9: a message's ends are its source and target EVENTS
 * (`MessageEvent : EventOccurrenceUsage`), and an event occurrence usage references an occurrence
 * (validateEventOccurrenceUsageReference: "the featureTarget of the referencedFeature must be an OccurrenceUsage").
 * `message from a.x to b.y` where `x` or `y` is an attribute or enumeration usage (a value, not an occurrence) names no
 * event. Only an end that resolves to such a usage is judged. Warning.
 */
export const messageNonOccurrence: ValidationRule = {
  id: 'message-non-occurrence',
  description: 'A message goes from or to an attribute, which is not an occurrence.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true || el.attrs.isMessage !== true) continue;
      for (const [role, id] of [['from', el.source?.[0]], ['to', el.target?.[0]]] as const) {
        const end = id !== undefined ? model.get(id) : undefined;
        if (!end || !NON_OCCURRENCE_KINDS.has(end.eClass)) continue;
        out.push({
          id: `message-non-occurrence#${n++}`,
          ruleId: 'message-non-occurrence',
          severity: 'warning',
          message: `The message "${qualifiedLabel(model, el)}" goes ${role} ${qualifiedLabel(model, end)}, an ${end.eClass.replace(/Usage$/, '').toLowerCase()} usage, which is not an occurrence: a message's ends are events, and an event references an occurrence (SysML v2 §7.16.3, validateEventOccurrenceUsageReference).`,
          elementId: el.id,
        });
      }
    }
    return out;
  },
};

/** The element a name written inside `scope` denotes, looked up outward through the owners. */
function resolveFrom(model: Model, scope: ElementId | null, name: string): ElementRecord | undefined {
  const seen = new Set<ElementId>();
  let cur = scope;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const hit = resolveName(model, cur, name);
    if (hit) return hit;
    cur = model.get(cur)?.ownerId ?? null;
  }
  return resolveName(model, null, name);
}

const FLOW_USAGE_KINDS = new Set(['Flow', 'FlowUsage', 'SuccessionFlowUsage', 'MessageUsage']);

/** The flow definitions a flow usage is typed by: its typing edges, and for a `Flow` relationship the names it was written with. */
function flowDefinitionsOf(model: Model, el: ElementRecord): ElementRecord[] {
  const typed = declaredDefinitions(model, el.id).filter((d) => d.eClass === 'FlowDefinition');
  if (typeof el.attrs.definedBy === 'string') {
    for (const nm of el.attrs.definedBy.split(', ')) {
      const hit = resolveFrom(model, el.ownerId, nm);
      if (hit?.eClass === 'FlowDefinition' && !typed.some((t) => t.id === hit.id)) typed.push(hit);
    }
  }
  return typed;
}

/** Does some definition of `actual` equal or specialise some definition of `required`? */
function specialisesAny(model: Model, actual: readonly ElementRecord[], required: readonly ElementRecord[]): boolean {
  return actual.some((a) => required.some((r) => a.id === r.id || generalizationsOf(model, a.id).some((g) => g.id === r.id)));
}

/** The payload feature a flow definition (or what it specialises) redefines: `ref item :>> payload : Fuel;` (§7.16.2). */
function definitionPayloadOf(model: Model, defId: ElementId): ElementRecord | undefined {
  const seen = new Set<ElementId>();
  const queue: ElementId[] = [defId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const d = model.get(id);
    if (d === undefined || d.attrs.isLibrary === true) continue;
    for (const c of model.children(id)) {
      const redefinesPayload =
        (Array.isArray(c.attrs.redefines) && c.attrs.redefines.includes('payload')) ||
        model.relationshipsFrom(c.id).some((r) => r.eClass === 'Redefinition' && (r.target ?? []).some((t) => {
          const tgt = model.get(t);
          return tgt?.attrs.isLibrary === true && tgt.declaredName === 'payload';
        }));
      if (redefinesPayload) return c;
    }
    for (const g of generalizationsOf(model, id)) queue.push(g.id);
  }
  return undefined;
}

/**
 * The occurrence a flow end is written on: for `from t.p.f` the feature `t.p`, whose output `f` carries the payload (§8.2.2.16
 * FlowEndSubsetting: all of the chain but its last step); for `from x` the feature `x` itself. Undefined when the walk up from
 * the related feature never meets the flow's owner.
 */
function flowEndOccurrence(model: Model, flow: ElementRecord, featureId: ElementId): ElementRecord | undefined {
  const seen = new Set<ElementId>();
  let cur = model.get(featureId);
  while (cur !== undefined && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.ownerId === flow.ownerId) return cur.id === featureId ? cur : model.get(model.get(featureId)!.ownerId!);
    cur = cur.ownerId !== null ? model.get(cur.ownerId) : undefined;
  }
  return undefined;
}

/**
 * `flow-definition-conformance` — SysML v2 §7.16.2 and the FlowDefinition constraint `validateFlowDefinitionFlowEnds`:
 *
 * - a flow definition may not have more than two end features, and a non-abstract one has exactly two ("A non-abstract
 *   flow definition is always binary, having exactly two end features. An abstract flow definition may have less than
 *   two end features"), counting the ends it inherits;
 * - a flow usage typed by a binary flow definition relates, at its source and its target, an occurrence that conforms to
 *   the definition's first and second end (KerML §7.4.6.1: a connector end redefines the end of its association);
 * - the payload a flow definition constrains (`ref item :>> payload : Fuel;`) agrees with what the usage carries — its
 *   own `of T`, and the features it flows from and to: a finding where neither specialises the other.
 *
 * An untyped end, an untyped related occurrence or an untyped payload is unconstrained and gives no finding. A related
 * occurrence this rule cannot locate is reported by `flow-definition-unread`, never skipped. Warning.
 */
export const flowDefinitionConformance: ValidationRule = {
  id: 'flow-definition-conformance',
  description: 'A flow definition has the wrong number of ends, or a flow usage does not conform to the ends or payload of its flow definition.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const mk = (message: string, elementId: ElementId): Diagnostic => ({
      id: `flow-definition-conformance#${n++}`,
      ruleId: 'flow-definition-conformance',
      severity: 'warning',
      message,
      elementId,
    });
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
      if (el.eClass === 'FlowDefinition') {
        const ends = definitionEndsFor(model, el.id);
        if (ends.length > 2) {
          out.push(mk(`Flow definition "${qualifiedLabel(model, el)}" has ${ends.length} end features; a flow definition may not have more than two (SysML v2 §7.16.2, validateFlowDefinitionFlowEnds).`, el.id));
        } else if (ends.length !== 2 && el.attrs.isAbstract !== true) {
          out.push(mk(`Flow definition "${qualifiedLabel(model, el)}" has ${ends.length} end feature(s); a non-abstract flow definition is always binary, with exactly two ends (SysML v2 §7.16.2). Declare two ends, or make it abstract.`, el.id));
        }
        continue;
      }
      if (!FLOW_USAGE_KINDS.has(el.eClass)) continue;
      const name = qualifiedLabel(model, el);
      const isMessage = el.eClass === 'MessageUsage' || el.attrs.isMessage === true;
      for (const def of flowDefinitionsOf(model, el)) {
        const ends = definitionEndsFor(model, def.id);
        if (isMessage && ends.length > 0) {
          // §8.4.9: a message owns no flow ends, so it "should only be defined by FlowDefinitions that are abstract and
          // have no flowEnds"; otherwise it inherits ends from both and has more than two (validateConnectorBinarySpecialization).
          out.push(mk(`Message "${name}" is defined by the flow definition ${def.declaredName ?? '«def»'}, which has ${ends.length} end feature(s); a message owns no flow ends, so it is defined only by an abstract flow definition with none, else it inherits more than two ends (SysML v2 §8.4.9, KerML validateConnectorBinarySpecialization).`, el.id));
          continue;
        }
        const related = [['source', el.source?.[0]], ['target', el.target?.[0]]] as const;
        if (ends.length === 2) {
          related.forEach(([role, featureId], i) => {
            if (featureId === undefined) return;
            const occ = flowEndOccurrence(model, el, featureId);
            if (occ === undefined) return; // reported by flow-definition-unread
            const required = declaredDefinitions(model, ends[i]!.id);
            const actual = declaredDefinitions(model, occ.id);
            if (required.length === 0 || actual.length === 0 || specialisesAny(model, actual, required)) return;
            out.push(mk(`Flow "${name}" relates ${qualifiedLabel(model, occ)} : ${defNames(actual)} at its ${role}, but the ${role} end \`${ends[i]!.declaredName ?? '«end»'} : ${defNames(required)}\` of its flow definition ${def.declaredName ?? '«def»'} requires ${defNames(required)}, which ${defNames(actual)} does not specialise (SysML v2 §7.16.2, KerML §7.4.6).`, el.id));
          });
        }
        const dp = definitionPayloadOf(model, def.id);
        const dpDefs = dp ? declaredDefinitions(model, dp.id) : [];
        if (dpDefs.length === 0) continue;
        const own = payloadOf(el);
        const ownDef = own ? payloadDefinition(model, el.id, own) : undefined;
        const disjoint = (defs: readonly ElementRecord[]) =>
          defs.length > 0 && !specialisesAny(model, defs, dpDefs) && !specialisesAny(model, dpDefs, defs);
        if (ownDef && disjoint([ownDef])) {
          out.push(mk(`Flow "${name}" carries ${ownDef.declaredName ?? own} but its flow definition ${def.declaredName ?? '«def»'} constrains the payload to ${defNames(dpDefs)}, and neither specialises the other (SysML v2 §7.16.2).`, el.id));
        }
        for (const [role, featureId] of related) {
          if (featureId === undefined) continue;
          const defs = declaredDefinitions(model, featureId);
          if (!disjoint(defs)) continue;
          out.push(mk(`Flow "${name}" ${role === 'source' ? 'takes' : 'delivers'} its payload ${role === 'source' ? 'from' : 'to'} ${qualifiedLabel(model, model.get(featureId)!)} : ${defNames(defs)}, but its flow definition ${def.declaredName ?? '«def»'} constrains the payload to ${defNames(dpDefs)}, and neither specialises the other (SysML v2 §7.16.2).`, el.id));
        }
      }
    }
    return out;
  },
};

/**
 * `flow-definition-unread` — the flow-definition shapes `flow-definition-conformance` does not decide, each said rather
 * than passed: a flow usage typed by a binary flow definition whose related occurrence is not a feature of the flow's
 * own scope (an end reached through an inherited or out-of-scope chain), so its end conformance is not judged. Info.
 */
export const flowDefinitionUnread: ValidationRule = {
  id: 'flow-definition-unread',
  description: 'A flow usage end whose conformance to its flow definition is not judged, with the reason.',
  severity: 'info',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true || !FLOW_USAGE_KINDS.has(el.eClass)) continue;
      for (const def of flowDefinitionsOf(model, el)) {
        if (definitionEndsFor(model, def.id).length !== 2) continue;
        for (const [role, featureId] of [['source', el.source?.[0]], ['target', el.target?.[0]]] as const) {
          if (featureId === undefined || flowEndOccurrence(model, el, featureId) !== undefined) continue;
          const f = model.get(featureId);
          out.push({
            id: `flow-definition-unread#${n++}`,
            ruleId: 'flow-definition-unread',
            severity: 'info',
            message: `Flow "${qualifiedLabel(model, el)}": the ${role} ${f ? qualifiedLabel(model, f) : featureId} is not reached through a feature of the flow's own scope, so its conformance to the ${role} end of ${def.declaredName ?? '«def»'} is not judged (SysML v2 §7.16.2).`,
            elementId: el.id,
          });
        }
      }
    }
    return out;
  },
};

/**
 * `connection-definition-ends` — SysML v2 §7.13.2: "Unless it is abstract, a connection definition or usage must have
 * at least two end features (which may be owned or inherited)". A non-abstract connection or interface definition with
 * fewer than two ends, counting the ends it inherits, classifies no connection. (A usage is `connector-endpoints`; a flow
 * definition is `flow-definition-conformance`, whose clause asks for exactly two; an allocation definition is refused
 * at load.) Warning.
 */
export const connectionDefinitionEnds: ValidationRule = {
  id: 'connection-definition-ends',
  description: 'A non-abstract connection or interface definition has fewer than two end features, or a usage has more ends than its binary definition.',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
      if (el.eClass !== 'ConnectionDefinition' && el.eClass !== 'InterfaceDefinition') continue;
      if (el.attrs.isAbstract === true) continue;
      const ends = definitionEndsFor(model, el.id).length;
      if (ends >= 2 || hasLibraryEnds(model, el.id)) continue;
      out.push({
        id: `connection-definition-ends#${out.length}`,
        ruleId: 'connection-definition-ends',
        severity: 'warning',
        message: `${el.eClass === 'InterfaceDefinition' ? 'Interface' : 'Connection'} definition "${qualifiedLabel(model, el)}" has ${ends} end feature(s); unless it is abstract, a connection definition has at least two (SysML v2 §7.13.2). Declare its ends, or make it abstract.`,
        elementId: el.id,
      });
    }
    // A usage written with more ends than its binary definition (`connection c : L connect (x, y, z)`, L with two ends):
    // a binary definition specialises BinaryConnection, and a connector with more than two ends may not (KerML
    // validateConnectorBinarySpecialization, cited by SysML v2 §8.4.9).
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
      if (el.eClass !== 'ConnectionUsage' && el.eClass !== 'InterfaceUsage') continue;
      const own = model.children(el.id).filter((c) => c.attrs.isEnd === true).length;
      if (own <= 2) continue;
      for (const def of declaredDefinitions(model, el.id)) {
        if (def.eClass !== 'ConnectionDefinition' && def.eClass !== 'InterfaceDefinition') continue;
        const defEnds = definitionEndsFor(model, def.id).length;
        if (defEnds !== 2) continue;
        out.push({
          id: `connection-definition-ends#${out.length}`,
          ruleId: 'connection-definition-ends',
          severity: 'warning',
          message: `${el.eClass === 'InterfaceUsage' ? 'Interface' : 'Connection'} "${qualifiedLabel(model, el)}" connects ${own} ends but is defined by the binary ${def.declaredName ?? '«def»'}, which has two; a connector with more than two ends may not specialise a binary connection (KerML validateConnectorBinarySpecialization, SysML v2 §8.4.9).`,
          elementId: el.id,
        });
      }
    }
    return out;
  },
};
