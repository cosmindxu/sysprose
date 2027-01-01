/**
 * The validation rule registry.
 *
 * Each rule is a small, dependency-light checker over the {@link Model} graph.
 * Rules are pure and side-effect free; they emit precise {@link Diagnostic}s
 * carrying the offending `elementId` wherever one applies. The set below covers
 * the structural well-formedness constraints called out in the build plan
 * (naming, endpoints, typing, multiplicity, requirements, containment).
 *
 * Diagnostic id scheme: `<ruleId>#<n>` where `n` is a per-rule running index.
 * Because every rule id is unique, diagnostic ids are unique model-wide.
 */

import { isStringLiteral as isString } from '@core/strings';
import { ownUnitsPutIn, ownUnitWritten } from '@semantics/own-units';
import { pathValuesNested, writtenElement, writtenModel } from '@semantics/path-values';
import { said, withWritten } from '@semantics/written-text';
import { withheldChecksSteps } from '@semantics/withheld';
import { drain, isStatementLabel, type Steps } from '@core/index';
import { takenForAnother } from '@semantics/requirement-clauses';
import {
  type AttrValue,
  type ElementId,
  type ElementRecord,
  type Model,
  isRelationship,
  isUsage,
  isRequirement,
  isSpecialization,
} from '@core/index';
import { findLibraryType, resolveDeclaredTypeName } from '../library/resolve';
import { renderHint } from '../text/langium/diagnostic-codes';
import {
  checkConstraintsSteps,
  type ConstraintCheck,
  conforms,
  effectiveFeatures,
  effectiveNameOf,
  evaluateFeatureValue,
  generalizationsWithImplicit,
  inheritedNameClashes,
  isFeatureMetaclass,
  isKindOf,
  ownFeatures,
  redefinedClosure,
  resolveFullName,
  resolveQualifiedNameFull,
  resolveRedefinedFeature,
  isNonNormativeStatement,
  statementKindOf,
  valueConformsToType,
  isWritableNoteBody,
  NOTE_BODY_TERMINATOR,
  anchorFor,
  instanceRollup,
  sourceOrder,
  quotePath,
  foldVerdictWords,
  foldByVerdictAndCause,
  TARGET_CONTEXT_FOLD,
  runsParallel,
  type SpecialisationInstance,
} from '../semantics/index';
import { dimEqual, dimToString } from '../semantics/units';
import { evaluate, parseExpr, type ExprNode } from '../semantics/expr';
import { asKept } from '../semantics/numbers-put-in';
import {
  dimensionClaimDetail,
  dimensionalFacets,
  resolveUnitRef,
  unitRefsIn,
  type DerivationMemo,
} from '../semantics/units-eval';
import type { Diagnostic, Severity, ValidationRule } from './types';
import { conjugationConflict, definitionEndsFor, hasDirectedFeatureDeep, hasLibraryEnds } from '../semantics/port-conformance';
import { borrowedGenerals, inheritsNamed, namesPayload, specialisesImplied } from '../semantics/bind';
import { generalizationsOf } from '../semantics/inheritance';
import { namesOne } from '../semantics/constraint-generals';
import { endsInheritedFrom } from '../semantics/connectors';
import { referencedFeatures } from '../semantics/resolve-names';
import {
  bindingConformance,
  definitionUsagePrefix,
  enumerationMembers,
  specializationTargetKind,
  inheritedNameConflict,
  assignmentToConstant,
  modifierNotRead,
  constraintValueNotRead,
  settingNotRead,
  libraryNameNotImported,
  importVisibility,
  nonuniqueOverUnique,
  valueTypeNotFound,
  triggerNotDeclared,
  valueNameUnresolved,
  featureNotAccessible,
  sendPayloadIsType,
  connectorEndMultiplicity,
  individualConformance,
  timesliceSnapshotPlacement,
  referentialFeatures,
  crossSubsettingCrossedFeature,
  disjointSumExceeds,
  enumValueNotMember,
  multiplicityConformance,
  specializationKindIncompatible,
  subsetTypeConformance,
  unresolvedValueChain,
  valueMultiplicityMismatch,
} from './rules-structure';
import { nameLooksAlike } from './rules-names';
import { connectionCompatibility, connectionDefinitionEnds, messageNonOccurrence, connectorTypingKind, flowDefinitionConformance, flowDefinitionUnread, flowEndCompatibility, interfaceEndConformance, interfaceEndNotPort, portTyping, successionNonOccurrence } from './rules-connection';
import { stateActionDuplicate, acceptPayloadUnresolved, guardNotBoolean } from './rules-state';
import { exchangeAllocation, exchangeUnallocated, functionPortAllocation } from './rules-allocation';
// The one import this layer makes of `src/api`, and it is deliberate rather
// than accidental. The evidence carrier and the canonical model digest are
// declared once, in `src/api/evidence.ts`, because that is where the RECORD is
// defined and a second reading of either would be a second answer to "is this
// verdict still about this model". Nothing cycles: `src/api` reaches back into
// `src/validation` for `@validation/types` alone, which is types-only and
// erased at build time, so this edge exists in one direction at runtime.
import {
  EVIDENCE_SLICE_DEPTH,
  askedWorklist,
  evidenceHolders,
  liveEvidence,
  modelVersionOf,
  reworded,
  scopedStaleness,
  type EvidenceRecord,
  type ScopedStaleness,
} from '../api/evidence';
import { collapsedText } from '../text/visible-text';
import { askedReadingSteps, isAskedElsewhere, satisfiedByStrangers } from '../semantics/asked-of';
import type { Obligation } from '../semantics/obligations';
import { decidedSelectionConstraints } from '../semantics/variability';
import { answerOfConstraint } from '../semantics/answer';
import { answerOfCheck, answerOfSelection, asAsked, countKinds, kindOfCheck, NOTHING_SAID, type ConstraintsSaid } from '../semantics/constraint-standing';
import { impactClosure } from '../api/analytics';

/* ───────────────────────────── small helpers ───────────────────────────── */

/** Read an attribute as a string, or undefined when absent/non-string. */
function asString(v: AttrValue | undefined): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/**
 * Best-effort, cycle-safe qualified label for an element in messages.
 *
 * We compute the owner path ourselves with a `visited` guard rather than using
 * `Model.qualifiedName`, because a malformed model (self-ownership / containment
 * cycle — exactly what some rules detect) would send the core walker into an
 * infinite loop.
 */
function label(model: Model, el: ElementRecord): string {
  const parts: string[] = [];
  const visited = new Set<string>();
  let cur: ElementRecord | undefined = el;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    parts.unshift(cur.declaredName ?? cur.declaredShortName ?? `«${cur.eClass}»`);
    cur = cur.ownerId !== null ? model.get(cur.ownerId) : undefined;
  }
  return parts.length ? parts.join('::') : `«${el.eClass}» ${el.id}`;
}

/** A factory that builds uniquely-id'd diagnostics for one rule run. */
function diagBuilder(ruleId: string, defaultSeverity: Severity) {
  let n = 0;
  return (message: string, elementId?: string, severity?: Severity): Diagnostic => ({
    id: `${ruleId}#${n++}`,
    ruleId,
    severity: severity ?? defaultSeverity,
    message,
    elementId,
  });
}

/** Endpoint count (source + target) for an edge-bearing element. */
function endpointCount(el: ElementRecord): number {
  return (el.source?.length ?? 0) + (el.target?.length ?? 0);
}

/** Owned end features of a connector that each relate one element (`end part x references a`). */
function relatedOwnedEnds(model: Model, id: ElementId): number {
  return model
    .children(id)
    .filter((c) => c.attrs.isEnd === true)
    .filter((c) =>
      model
        .relationshipsFrom(c.id)
        .some((r) => ['ReferenceSubsetting', 'Subsetting'].includes(r.eClass) && (r.target?.length ?? 0) > 0 && r.target!.every((t) => model.get(t) !== undefined)),
    ).length;
}

/** True for bundled standard-library content (never flagged by semantic rules). */
function isLibraryElement(el: ElementRecord): boolean {
  return el.attrs.isLibrary === true;
}

/**
 * Resolve the id of a feature's declared TYPE element, for conformance checks:
 * an `attrs.type`/`attrs.typeRef` name (resolved against the standard library or
 * a user qualified name) or the target of an owned FeatureTyping. Returns
 * `undefined` when the type is absent or cannot be resolved (→ no judgement).
 */
function declaredTypeElementId(model: Model, featureId: ElementId): ElementId | undefined {
  const el = model.get(featureId);
  if (!el) return undefined;
  const name = asString(el.attrs.type) ?? asString(el.attrs.typeRef);
  if (name && name.trim() !== '') {
    const lib = findLibraryType(model, name);
    if (lib) return lib.id;
    // Full KerML scoping (owned/inherited/imported), so an imported qualified
    // type name resolves for the conformance check.
    const q = resolveQualifiedNameFull(model, name);
    if (q) return q.id;
  }
  for (const r of model.relationshipsFrom(featureId)) {
    if (r.eClass === 'FeatureTyping') {
      const t = r.target?.[0];
      if (t && model.has(t)) return t;
    }
  }
  return undefined;
}

/* ─────────────────────────── constant catalogues ───────────────────────── */

const VALID_DIRECTIONS = new Set(['in', 'out', 'inout']);

/** Multiplicity tokens accepted by the textual notation. */
const MULTIPLICITY_RE = /^\d+(\.\.(\d+|\*))?$/;

/**
 * Connector-like metaclasses that require ≥2 endpoints. Includes the
 * flow/succession family (Succession, SuccessionFlow, Flow, FlowUsage) whose
 * `first…then` / `from…to` clauses need both endpoints (finding H10).
 */
const CONNECTOR_KINDS = new Set([
  'ConnectionUsage',
  'InterfaceUsage',
  'Connector',
  'BindingConnectorAsUsage',
  'Succession',
  'SuccessionFlow',
  'Flow',
  'FlowUsage',
]);

/**
 * Annotation metaclasses whose `body` the serializer writes between note
 * delimiters — the three branches at the top of `serializeElement`.
 */
const NOTE_BODY_KINDS = new Set(['Documentation', 'Comment', 'TextualRepresentation']);

/** Requirement metaclasses that must carry a subject. */
const REQUIREMENT_KINDS = new Set(['RequirementUsage', 'RequirementDefinition']);

/** Specialization metaclasses whose target must resolve. */
const REDEF_SUBSET_KINDS = new Set(['Redefinition', 'Subsetting', 'ReferenceSubsetting']);

/* ─────────────────────────────────  rules  ─────────────────────────────── */

/** (1) Two sibling elements declaring the same name in one namespace. */
const duplicateName: ValidationRule = {
  id: 'duplicate-name',
  description: 'Duplicate declaredName within the same owner/namespace.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    // group: ownerId → (name → element ids)
    const groups = new Map<string, Map<string, ElementRecord[]>>();
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue; // trusted, well-formed library content
      // `assign w := 1;` carries the name of the feature it assigns (its referent, §7.17.5), not a declaration of its own.
      // `accept Go;` and `send Sig;` likewise carry their payload's type (§7.17.8).
      if (isStatementLabel(el)) continue;
      // `state m : M; exhibit m;`: the second names the first (§7.18.4).
      if (el.attrs.byName === true) continue;
      // `assert c { … }`, `verify r;`: the word names a constraint or requirement written elsewhere, perhaps beside it (§7.20.2).
      const role = el.attrs.requirementRole;
      if ((role === 'verify' || role === 'frame') && el.attrs.declares === undefined) continue;
      if (namesOne(model, el)) continue;
      const name = el.declaredName;
      if (name === undefined || name.trim() === '') continue;
      const ownerKey = el.ownerId ?? '\0root';
      let byName = groups.get(ownerKey);
      if (!byName) groups.set(ownerKey, (byName = new Map()));
      const list = byName.get(name);
      if (list) list.push(el);
      else byName.set(name, [el]);
    }
    for (const byName of groups.values()) {
      for (const [name, els] of byName) {
        if (els.length < 2) continue;
        for (const el of els) {
          out.push(
            mk(
              `Duplicate name "${name}" within ${
                el.ownerId ? label(model, model.require(el.ownerId)) : 'the root namespace'
              }.`,
              el.id,
            ),
          );
        }
      }
    }
    return out;
  },
};

/** (2) A named element whose declaredName is present but blank. */
const blankName: ValidationRule = {
  id: 'blank-name',
  description: 'Named element with an empty or whitespace-only declaredName.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (el.declaredName !== undefined && el.declaredName.trim() === '') {
        out.push(mk(`Element «${el.eClass}» has a blank name.`, el.id));
      }
    }
    return out;
  },
};

/** (3) A relationship/edge endpoint referencing a non-existent element. */
const danglingEndpoint: ValidationRule = {
  id: 'dangling-endpoint',
  description: 'Relationship source/target id not present in the model.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      const source = el.source ?? [];
      const target = el.target ?? [];
      for (const ref of source) {
        if (!model.has(ref)) {
          out.push(mk(`Dangling source endpoint "${ref}" on «${el.eClass}».`, el.id));
        }
      }
      for (const ref of target) {
        if (!model.has(ref)) {
          out.push(mk(`Dangling target endpoint "${ref}" on «${el.eClass}».`, el.id));
        }
      }
    }
    return out;
  },
};

/** The specialization-family attributes the mapper leaves behind as TEXT. */
const TEXTUAL_REF_KEYS = ['typeRef', 'specializes', 'redefines', 'references'];

/** Every still-textual type/specialization reference an element carries. */
function textualRefsOf(el: ElementRecord): Array<{ key: string; ref: string }> {
  const out: Array<{ key: string; ref: string }> = [];
  for (const key of TEXTUAL_REF_KEYS) {
    const v = el.attrs[key];
    if (typeof v === 'string') {
      if (v.trim() !== '') out.push({ key, ref: v });
    } else if (Array.isArray(v)) {
      for (const x of v) if (typeof x === 'string' && x.trim() !== '') out.push({ key, ref: x });
    }
  }
  return out;
}

/**
 * Does one textual reference denote something? The rule's own predicate,
 * factored out so {@link scopeMembersIncomplete} asks the identical question
 * about the SCOPES a reference is judged in.
 *
 * A reference is not a defect when it resolves FROM THE ELEMENT'S OWN SCOPE —
 * the same walk the parser and the binder use, so this rule agrees with them by
 * construction — or, failing that, against the loaded library.
 */
function referenceResolves(
  model: Model,
  el: ElementRecord,
  key: string,
  ref: string,
): boolean {
  if (model.has(ref)) return true;
  // KerML §8.2.3.5.1 gives a redefinition its own rule: the generals of the
  // owning type are searched first.
  const scoped =
    key === 'redefines'
      ? resolveRedefinedFeature(model, ref, el.id, el.ownerId)
      : resolveFullName(model, ref, el.ownerId, { exclude: el.id });
  if (scoped) return true;
  // The binder reads an inherited name as the feature that redefines it here (`needs.low`, `low` declared in `:>> needs { … }`).
  if (key !== 'redefines' && resolveFullName(model, ref, el.ownerId, { exclude: el.id, current: true })) return true;
  if (key === 'redefines' && inheritsNamed(model, el, ref)) return true;
  // Library fallbacks, but only for a NON-FEATURE library element.
  // `findLibraryType` matches an unqualified name against every library
  // element, so short names hit function parameters and unit symbols — `w` resolves to
  // `VectorFunctions::+::w`, `W` to `SI::watt`, `B` to `SI::byte`. That
  // silently blessed every dangling `:>> w`. Bare library DEFINITIONS
  // (`:> Part`) still count: naming one without an import is leniency this
  // tool chooses to keep.
  const lib = findLibraryType(model, ref) ?? resolveQualifiedNameFull(model, ref);
  return lib !== undefined && !(lib.attrs.isLibrary === true && isFeatureMetaclass(lib.eClass));
}

/**
 * Is the namespace a reference is judged in INCOMPLETE — i.e. does some scope
 * it resolves through carry a type or general that does not resolve either?
 *
 * A reference is only "dangling" if the tool could have enumerated the members
 * it might have named. When an enclosing type's own supertype is unresolved,
 * its inherited members are unknown, so calling a `:>>` of one an ERROR asserts
 * something the tool cannot know. That is the ordinary case for a file that
 * cites library content the bundled subset does not carry:
 * `attribute def MyValue :> ScalarQuantityValue { attribute :>> num : Real; }`
 * loses `ScalarQuantityValue` (warned separately) and then reported `num` as a
 * hard error — 348 of them in one library file, 2 155 → 4 882 over the 309-file
 * corpus. The unresolved GENERAL is the finding worth reading; everything
 * downstream of it is noise.
 *
 * The test is whether the scope's own declarations BOUND, not whether their
 * names could be resolved — different questions here, because this rule is
 * lenient about a bare library definition while the BINDER is not. `attribute
 * def SpeedOfLightInAMediumValue :> ScalarQuantityValue` in `ISQLight.sysml`
 * keeps `attrs.specializes` and has NO general in the model, yet the name
 * itself "resolves" under that leniency — asking the name put 3 288 of the
 * errors straight back.
 *
 * The element's own refs are not consulted: those are what is being judged.
 */
function scopeMembersIncomplete(model: Model, el: ElementRecord): boolean {
  const unbound = (e: ElementRecord): boolean => {
    // The specialization-family attributes are pure RESIDUE — the mapper writes
    // them only where nothing bound, and the library binder clears them when it
    // succeeds — so their PRESENCE is the hole.
    if (textualRefsOf(e).length > 0) return true;
    // `attrs.type` is different: it is the silent fallback for an unresolved
    // `:` on an Attribute*, but a RESOLVED typing leaves it in place for the
    // serializer to re-emit, so it counts only when nothing bound.
    const t = asString(e.attrs.type);
    return t !== undefined && t.trim() !== '' && model.typesOf(e.id).length === 0;
  };
  let scope = el.ownerId;
  const seen = new Set<ElementId>();
  while (scope != null && !seen.has(scope)) {
    seen.add(scope);
    const scopeEl = model.get(scope);
    if (!scopeEl) break;
    if (unbound(scopeEl)) return true;
    // Transitively: a resolved general whose OWN general is unresolved leaves
    // the same hole.
    for (const g of generalizationsWithImplicit(model, scope)) {
      if (g.attrs.isLibrary !== true && unbound(g)) return true;
    }
    scope = scopeEl.ownerId;
  }
  return false;
}

/**
 * The ends of a connector that are written, name something, and are bound to nothing: a feature every flow or action has from
 * the library (`first call.start then ack.done;`), or the payload of an accept (`flow from trigger.cmd to run.cmd;`). The
 * connector has them, as the standard counts; no check follows them.
 */
function textualEnds(model: Model, el: ElementRecord): number {
  let n = 0;
  for (const [key, slot] of [['sourceRef', el.source], ['targetRef', el.target]] as const) {
    const ref = asString(el.attrs[key]);
    if (ref === undefined || (slot ?? []).some((id) => model.has(id))) continue;
    if (resolveFullName(model, ref, el.ownerId, { exclude: el.id, current: true }) !== undefined || namesPayload(model, el, ref)) n++;
  }
  return n;
}

/** (4) Unresolved type/specialization references (attrs.typeRef + node-level
 * `specializes`/`redefines`/`references` keys — finding H9). */
const unresolvedTypeRef: ValidationRule = {
  id: 'unresolved-type-ref',
  description: 'Type/specialization reference does not resolve to any element.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      // `attrs.typeRef` (an unresolved `:` FeatureTyping) plus the node-level
      // keys the parser fills when an inline `:>`/`:>>`/`::>` target cannot be
      // resolved. `attrs.type` — the SILENT fallback for an unresolved `:` on
      // an Attribute* — is deliberately no error (`value-type-not-found` says
      // it as an info), though it does count as a
      // hole for the scope test below.
      for (const { key, ref } of textualRefsOf(el)) {
        if (referenceResolves(model, el, key, ref)) continue;
        // Refusing a library FEATURE is what unmasks a dangling `:>> w`. It
        // must not also turn every redefinition of an inherited feature into an
        // error when the inheritance itself is broken: with a supertype the
        // tool could not bind, it has no basis for the claim.
        if (scopeMembersIncomplete(model, el)) continue;
        out.push(mk(`Unresolved type reference "${ref}" on ${label(model, el)}.`, el.id));
        const withheld = withheldLibraryName(model, el, ref);
        if (withheld) out.push(withheld);
      }
      // `attrs.type` stays unjudged when it merely does not resolve (above); withheld by visibility it is reported.
      const type = el.attrs.type;
      if (
        (el.eClass === 'AttributeUsage' || el.eClass === 'AttributeDefinition') &&
        typeof type === 'string' &&
        !model.relationshipsFrom(el.id).some((r) => r.eClass === 'FeatureTyping') &&
        resolveDeclaredTypeName(model, type, el.ownerId, el.id) === undefined
      ) {
        const withheld = withheldLibraryName(model, el, type);
        if (withheld) out.push(withheld);
      }
    }
    return out;
  },
};

/**
 * The finding for a written LIBRARY name that only import visibility withholds (SH1). The mapper reports a withheld
 * name of the file's own, but it runs before the library is merged and cannot see these: unreported, a value type
 * written this way (`attribute r : A::Real`) lost its typing in silence. Only a qualified name can be withheld, since a
 * bare library name binds by itself; a hit on a user element is left to the mapper, so nothing is said twice.
 */
function withheldLibraryName(model: Model, el: ElementRecord, ref: string): Diagnostic | undefined {
  if (!model.hasLibrary || !ref.includes('::')) return undefined;
  const hit = resolveFullName(model, ref, el.ownerId, { exclude: el.id, allowNonPublicImports: true });
  if (hit?.attrs.isLibrary !== true) return undefined;
  const code = 'mapper/import-visibility';
  return {
    id: `import-visibility#${el.id} ${ref}`,
    ruleId: 'unresolved-type-ref',
    severity: 'warning',
    code,
    source: 'mapper',
    hint: renderHint(code, { found: ref }),
    message: `'${ref}' is not visible here: it is reachable only through an import that is not \`public\`, so the namespace that imports it does not re-export it (SysML v2 §7.5.3: a bare \`import\` is private).`,
    elementId: el.id,
  };
}

/** (5) PortUsage with a missing or invalid direction. */
const portDirection: ValidationRule = {
  id: 'port-direction',
  description: 'PortUsage direction missing, not one of in/out/inout, or contradicted by its types.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.ofKind('PortUsage')) {
      if (isLibraryElement(el)) continue;
      const dir = asString(el.attrs.direction);
      // §7.12.1: direction belongs to a port's FEATURES; a port usage's own
      // direction is optional. Only a port that says nothing about direction at
      // all — neither on itself nor on any feature, conjugation applied — is
      // reported.
      // Typed by a port definition and by its conjugate, or redefining a port of the one by the other, it has the features
      // both ways (§7.12.3). Said where it comes about, not at each port that inherits it.
      const conflict = el.attrs.implicit === true ? undefined : conjugationConflict(model, el.id);
      if (conflict !== undefined && !generalizationsOf(model, el.id).some((g) => g.eClass === 'PortUsage' && conjugationConflict(model, g.id) !== undefined)) {
        out.push(mk(`Port "${label(model, el)}" is typed by ${conflict.types.join(' and by ')}, so \`${conflict.feature}\` is \`in\` by one and \`out\` by the other (SysML v2 §7.12.3): no check can say which way it goes. A port that redefines another has the types of both; write the same \`~\` on the two.`, el.id, 'warning'));
      }
      // A port whose direction is on the features of the ports nested in it says something too.
      if (dir === undefined && hasDirectedFeatureDeep(model, el.id)) continue;
      if (dir === undefined) {
        // Legal (§7.12.1: a feature of a port MAY be directed; the §7.14.2 example declares `port clientPort;`), so
        // this is said, not warned: a connection over it has no direction for the compatibility checks to compare.
        out.push(mk(`Port "${label(model, el)}" declares no direction, on itself or any feature (legal, SysML v2 §7.12.1), so a connection over it has no direction for the connection checks to compare.`, el.id, 'info'));
      } else if (!VALID_DIRECTIONS.has(dir)) {
        out.push(mk(`Port "${label(model, el)}" has invalid direction "${dir}".`, el.id));
      }
    }
    return out;
  },
};

/** (6) A multiplicity string that does not match the accepted grammar. */
/**
 * A declaration that parsed to nothing but a keyword.
 *
 * `port in in a : Pt;` or `port foo bar;` splits into a bare keyword-only
 * member plus a second member, because a usage's name and terminator are both
 * optional in the grammar. The bare member becomes a nameless element with no
 * type, no value, no body and no specialization — something no author writes
 * on purpose. It used to render as a phantom port handle with no diagnostic.
 */
const splitDeclaration: ValidationRule = {
  id: 'split-declaration',
  description: 'A keyword-only declaration with no name, type, value, body or specialization.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (isRelationship(el.eClass)) continue;
      if (el.attrs.implicit === true) continue;
      if (el.declaredName !== undefined || el.declaredShortName !== undefined) continue;
      // Anonymous elements the language legitimately has: comments, docs,
      // control nodes, connectors, requirement clauses, expressions, imports.
      if (!SPLIT_CANDIDATE_KINDS.has(el.eClass)) continue;
      const attrs = el.attrs;
      const hasSubstance =
        // An element that carries its own unparsed source (a syntax residue,
        // or a grammar-legal keyword this tool models no metaclass for) is not
        // a split declaration — it is a declaration this tool could not read,
        // already reported once by the parser or the mapper. Reporting it
        // again here pointed the author at a completely different repair.
        attrs.unparsedText !== undefined ||
        // `entry;` (and `do;`, `exit;`) is the spec's EMPTY state action (SysML v2 §7.18.2, BNF `StateActionUsage`:
        // `EmptyActionUsage ';'`), the source an initial-state `then` succession leaves from — written on purpose.
        attrs.stateSubaction !== undefined ||
        // So are `subject;` and `objective;` (§7.21.2, the one inherited), `terminate;` (§7.17.10) and a `return` with no name.
        attrs.requirementRole !== undefined ||
        attrs.actionKind !== undefined ||
        attrs.featureRole !== undefined ||
        // `in item;` is a parameter with no name (§7.17.2), `requirement;` in a requirement one with nothing said of it yet.
        attrs.direction !== undefined ||
        (isRequirement(el.eClass) && el.ownerId !== null && isRequirement(model.get(el.ownerId)?.eClass ?? '')) ||
        attrs.type !== undefined ||
        attrs.typeRef !== undefined ||
        attrs.value !== undefined ||
        attrs.expression !== undefined ||
        attrs.specializes !== undefined ||
        attrs.redefines !== undefined ||
        attrs.references !== undefined ||
        model.children(el.id).length > 0;
      if (hasSubstance) continue;
      out.push(
        mk(
          `A bare «${el.eClass}» with no name, type, value or body — this declaration was probably split by a misplaced keyword.`,
          el.id,
        ),
      );
    }
    return out;
  },
};

/** Metaclasses a stray keyword can produce; anonymous forms of these are never intentional. */
const SPLIT_CANDIDATE_KINDS = new Set([
  'PartUsage',
  'PartDefinition',
  'PortUsage',
  'PortDefinition',
  'AttributeUsage',
  'AttributeDefinition',
  'ItemUsage',
  'ItemDefinition',
  'ActionUsage',
  'ActionDefinition',
  'StateUsage',
  'StateDefinition',
  'RequirementUsage',
  'RequirementDefinition',
  'ReferenceUsage',
  'ConstraintDefinition',
  'InterfaceDefinition',
  'ConnectionDefinition',
  'Package',
]);

const malformedMultiplicity: ValidationRule = {
  id: 'malformed-multiplicity',
  description: 'A multiplicity this tool cannot read: malformed, or legal with a bound given by a name.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      const m = asString(el.attrs.multiplicity);
      if (m === undefined) continue;
      if (m === '*' || MULTIPLICITY_RE.test(m)) continue;
      // The parser stores a trailing unit (e.g. `= 1500 [kg]`) in attrs.multiplicity
      // as a bare identifier. A real multiplicity always contains a digit or `*`,
      // so a purely-alphabetic value is a unit, not a malformed multiplicity.
      if (/^[A-Za-z]\w*$/.test(m) && el.attrs.value !== undefined) continue;
      // `[n]`, `[1..n]`: a bound may name a feature (SysML v2 §7.6.3, BNF MultiplicityExpressionMember). Legal, not read.
      const bound = String.raw`(?:\d+|\*|[A-Za-z_]\w*(?:(?:::|\.)[A-Za-z_]\w*)*)`;
      if (new RegExp(`^${bound}(?:\\.\\.${bound})?$`).test(m) && !m.startsWith('*..')) {
        out.push({
          ...mk(`The multiplicity [${m}] of ${label(model, el)} is given by a name (legal, §7.6.3), and this tool reads numbers only: no check counts by it.`, el.id),
          severity: 'info',
        });
        continue;
      }
      out.push(mk(`Malformed multiplicity "${m}" on ${label(model, el)}.`, el.id));
    }
    return out;
  },
};

/** (7) A connection/connector with fewer than two endpoints. */
const connectorEndpoints: ValidationRule = {
  id: 'connector-endpoints',
  description: 'Connection/connector must have at least two endpoints.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (!CONNECTOR_KINDS.has(el.eClass) && el.eClass !== 'MessageUsage') continue;
      // A `variation connection` is the point, not a link: its variants carry the ends, and a configuration
      // selects one of them (SysML v2 §7.6.7; each variant is checked here as a connector of its own).
      if (el.attrs.isVariation === true) continue;
      // §7.13.2: "Unless it is abstract, a connection definition or usage must have at least two end features".
      if (el.attrs.isAbstract === true) continue;
      // `connection c : L { end part hub references h; end part dev references d; }` (§8.2.2.13): the ends are
      // owned end features, each related to its part by the reference subsetting it writes, not `connect` ends.
      // With none of its own, it has those of the connection it redefines or subsets ("which may be owned or inherited").
      const count = Math.max(endpointCount(el) + textualEnds(model, el), relatedOwnedEnds(model, endsInheritedFrom(model, el)?.id ?? el.id));
      if (count < 2) {
        // "at least two end features (which may be owned or inherited)" (§7.13.2): `connection c : L;` has L's. A flow or a
        // message has the two of `Flows::Message`, and may name neither (§7.16.3). Legal, and it links nothing here.
        // The library's too (`connection causes : Causation [*];`).
        const inherited = Math.max(definitionEndsFor(model, el.id).length, hasLibraryEnds(model, el.id) ? 2 : 0);
        const flow = count === 0 && ['Flow', 'FlowUsage', 'MessageUsage'].includes(el.eClass);
        if (inherited >= 2 || flow) {
          out.push({
            ...mk(`"${label(model, el)}" ${flow ? 'names no source and no target' : `names ${count === 0 ? 'none' : count} of its ${inherited} ends`}: legal, and no check reads it as a link between two things.`, el.id),
            severity: 'info',
          });
          continue;
        }
        out.push(
          mk(`Connector "${label(model, el)}" has ${count} endpoint(s); at least 2 are required.`, el.id),
        );
      }
    }
    return out;
  },
};

/**
 * (8) A requirement with no subject.
 *
 * NORMATIVE statements only. A subject is what a requirement constrains, which
 * makes "what is this about?" a fair question to ask of a rule and a
 * meaningless one to ask of an explanation or of guidance written for an agent
 * — both of which are written in requirement shape here and tagged with a
 * `#prose` / `#prompt` keyword. Without the filter, every paragraph of prose in
 * a model bought a warning, so the tool would have argued with its own feature.
 */
const requirementSubject: ValidationRule = {
  id: 'requirement-subject',
  description:
    'Requirement has no subject (attribute, subject feature declared or inherited, or satisfy/verify).',
  severity: 'warning',
  run(model) {
    // One finding for all of a file, at the first: a definition without one and its usages are one thing to mend.
    const without = [...model.all()].filter((el) => lacksSubject(model, el));
    if (without.length === 0) return [];
    const names = without.map((el) => `"${label(model, el)}"`);
    const said = names.length === 1 ? `Requirement ${names[0]} has no subject.` : `${names.length} requirements have no subject: ${names.join(', ')}.`;
    return [diagBuilder(this.id, this.severity)(said, without[0]!.id)];
  },
};

/** `requirement r { subject a : A; subject b : B; }`: there is one subject at most (SysML v2 §8.3.21.8, §8.3.21.9, §8.3.22.2). */
const oneSubject: ValidationRule = {
  id: 'one-subject',
  description: 'A requirement or a case declares more than one subject.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const own = new Map<ElementId, ElementRecord[]>();
    for (const el of model.userAll()) {
      if (el.attrs.requirementRole === 'subject' && el.ownerId !== null && !isLibraryElement(el)) own.set(el.ownerId, [...(own.get(el.ownerId) ?? []), el]);
    }
    return [...own].flatMap(([id, subjects]) =>
      subjects.length < 2
        ? []
        : [mk(`${label(model, model.require(id))} declares ${subjects.length} subjects (${subjects.map((s) => `\`${effectiveNameOf(model, s) ?? 'one with no name'}\``).join(', ')}), and it may have one.`, subjects[1]!.id)],
    );
  },
};

/** `satisfy p by a;` where p is a part: only a requirement can be satisfied (SysML v2 §8.3.21.10). */
const satisfiesNoRequirement: ValidationRule = {
  id: 'satisfy-no-requirement',
  description: 'A satisfy statement names something that is not a requirement.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    return model.ofKind('Satisfy').flatMap((el) => {
      const named = model.get((el.target ?? [])[0] ?? '');
      if (isLibraryElement(el) || named === undefined || isKindOf(named.eClass, 'RequirementUsage') || isKindOf(named.eClass, 'RequirementDefinition')) return [];
      return [mk(`\`${label(model, named)}\` is no requirement, so nothing is satisfied by this statement.`, el.id)];
    });
  },
};

/** True when {@link requirementSubject} names this element: the missing subject is its own to mend. */
function lacksSubject(model: Model, el: ElementRecord): boolean {
  // A subrequirement takes its container's subject (§7.21.2), so where the container is without one, that is said once.
  const container = containingRequirement(model, el);
  return missesSubject(model, el) && !(container !== undefined && missesSubject(model, container));
}

/** A normative requirement with no subject that is not another element's to mend. */
function missesSubject(model: Model, el: ElementRecord): boolean {
  if (isLibraryElement(el) || !REQUIREMENT_KINDS.has(el.eClass) || !isNormative(model, el)) return false;
  return !hasSubject(model, el) && !leavesItToAnother(model, el);
}

/**
 * True when what is missing is said elsewhere: a reference that is not resolved has its own finding, and a requirement
 * referred to that has no subject and refers no further is reported itself. A circle of references leads to none.
 */
function leavesItToAnother(model: Model, el: ElementRecord): boolean {
  const unresolved = (r: ElementRecord): boolean => Array.isArray(r.attrs.references) && r.attrs.references.length > 0;
  return (
    unresolved(el) ||
    subsettedByReference(model, el).some(
      (r) => unresolved(r) || (REQUIREMENT_KINDS.has(r.eClass) && referencedFeatures(model, r.id).length === 0),
    )
  );
}

/** What this element, or a type it specializes, refers to by reference subsetting, transitively. */
function subsettedByReference(model: Model, el: ElementRecord): ElementRecord[] {
  return [el, ...generalizationsOf(model, el.id)]
    .filter((g) => model.relationshipsFrom(g.id).some((r) => r.eClass === 'ReferenceSubsetting'))
    .flatMap((g) => referencedFeatures(model, g.id))
    .filter((r) => r.id !== el.id);
}

/** The requirement, or the objective of a case, that a composite requirement usage is a subrequirement of. */
function containingRequirement(model: Model, req: ElementRecord): ElementRecord | undefined {
  if (req.eClass !== 'RequirementUsage' || req.attrs.isRef === true || req.ownerId === null) return undefined;
  const container = model.get(req.ownerId);
  if (container === undefined) return undefined;
  return REQUIREMENT_KINDS.has(container.eClass) || container.attrs.requirementRole === 'objective' ? container : undefined;
}

/**
 * True when this statement is the kind that binds — the only kind a requirement
 * rule has anything to say about.
 *
 * An untagged requirement is normative: `statementKindOf` answers from the
 * metaclass when no keyword says otherwise, so a model written before statement
 * kinds existed is checked exactly as it was. One predicate, so every
 * requirement rule added later asks the question the same way.
 *
 * A rule that also judges plain CONSTRAINTS cannot use this one — a
 * `constraint c { … }` has no statement kind, so it would fail this test and be
 * skipped. That rule asks {@link isNonNormativeStatement} instead, which
 * exempts only what an author explicitly tagged.
 */
function isNormative(model: Model, el: ElementRecord): boolean {
  return statementKindOf(model, el.id) === 'requirement';
}

/**
 * True when a feature plays the SUBJECT role of the requirement that owns it.
 *
 * The textual `subject v : Vehicle;` clause maps to a child ReferenceUsage
 * tagged `attrs.requirementRole = 'subject'` (the grammar's `kind='subject'`,
 * sysml.langium:279). That form was not checked here, so a requirement with a
 * perfectly good subject was reported as having none — a false positive on the
 * most idiomatic way to write one. `SubjectMembership` and the bare name cover
 * models built programmatically, which carry no clause tag.
 *
 * The same predicate judges own and inherited candidates, but the two candidate
 * SETS differ: only the first two forms can ever be inherited, because the
 * inherited set is Usages only (see {@link hasSubject}). A `SubjectMembership`
 * is not a Usage, so that disjunct answers for the element that owns it and for
 * no other — measured, not assumed.
 */
function isSubjectFeature(c: ElementRecord): boolean {
  return (
    c.attrs.requirementRole === 'subject' ||
    c.declaredName === 'subject' ||
    c.eClass === 'SubjectMembership'
  );
}

/**
 * True when a requirement element carries a subject by any supported means.
 *
 * A subject may be stated once, on the definition, and inherited by every usage
 * of it: `requirement r : MassLimit;` is the shape the OMG's own published
 * models are written in, and reading only the usage's OWN children asked the
 * author to repeat the subject on every usage and warned when they did not. So
 * the inherited feature set is asked too, and the same role test is applied.
 *
 * The query is {@link effectiveFeatures}, which follows DECLARED generals only,
 * and deliberately not `effectiveFeaturesWithLibrary`, which also follows the
 * implicit library base. The rule asks what the AUTHOR said this requirement is
 * about, and an implicit base is not something the author said. The wider walk
 * is NOT equivalent: measured, `effectiveFeaturesWithLibrary` of a bare
 * `requirement Naked;` already returns nine features of the implicit base
 * `Requirements::RequirementCheck`, one of them a subject reference — it is
 * spelled `subj`, so only its NAME keeps that walk harmless today. Two rule
 * tests hold the line: one asserts the shape of that difference, the other
 * plants a subject-shaped feature on the implicit base and asserts the rule
 * still fires, which is the assertion that goes red the day this query is
 * widened.
 *
 * Two boundaries of the inherited path, both pinned by tests rather than left
 * to be rediscovered:
 *  - The inherited candidates are USAGES only ({@link effectiveFeatures} →
 *    `ownFeatures`, `src/semantics/inheritance.ts`:50). A `SubjectMembership`
 *    or any other non-Usage child therefore answers on the own-children line
 *    below and never through inheritance.
 *  - `effectiveFeatures` masks an inherited feature by REDEFINITION or by its
 *    effective name (KerML: a redefined feature is not inherited). An own
 *    feature that redefines the inherited subject or shares its name hides it,
 *    and unless it is a subject itself the requirement has no subject. That is
 *    the inheritance semantics the whole codebase shares, recorded here.
 */
function hasSubject(model: Model, req: ElementRecord, seen: ReadonlySet<ElementId> = new Set()): boolean {
  const subj = req.attrs.subject;
  if (subj !== undefined && subj !== null && subj !== '') return true;
  if (model.children(req.id).some(isSubjectFeature)) return true;
  if (effectiveFeatures(model, req.id).some(isSubjectFeature)) return true;
  // A `satisfy R by X;` / `verify R by X;` names the thing being checked against
  // the requirement, which is the subject in all but name. A SOURCE-LESS verify
  // does not: the bare `verify R;` clause inside a case objective says only
  // WHICH requirement the case checks, never who or what it checks it on, so it
  // must not silence a requirement that still has no subject. A source-less
  // `satisfy R;` in a definition or a usage does: "the satisfying feature is
  // considered to be given by the containing definition or usage" (§7.21.4).
  const named = model.relationshipsTo(req.id).some((r) => {
    if (r.eClass !== 'Satisfy' && r.eClass !== 'Verify') return false;
    if ((r.source ?? []).length > 0 || typeof r.attrs.sourceRef === 'string') return true;
    const holder = r.eClass === 'Satisfy' && r.ownerId !== null ? model.get(r.ownerId) : undefined;
    return holder !== undefined && isDefOrUsage(holder.eClass);
  });
  if (named) return true;
  const visited = new Set([...seen, req.id]);
  if (subsettedByReference(model, req).some((r) => !visited.has(r.id) && hasSubject(model, r, visited))) return true;
  // An objective's subject is its case's (§7.22).
  if (req.attrs.requirementRole === 'objective') {
    const owner = req.ownerId !== null ? model.get(req.ownerId) : undefined;
    if (owner !== undefined && /Case(Definition|Usage)$/.test(owner.eClass) && !visited.has(owner.id) && hasSubject(model, owner, visited)) return true;
  }
  // §7.21.2: a composite requirement usage in a requirement is a subrequirement, and "if a subject parameter is not explicitly
  // declared for a subrequirement, it is assumed to have the same subject as its containing requirement". A `ref` is none.
  const container = containingRequirement(model, req);
  return container !== undefined && !visited.has(container.id) && hasSubject(model, container, visited);
}

/** (9) A redefinition/subsetting whose target is missing or unresolved. */
const redefinitionTarget: ValidationRule = {
  id: 'redefinition-target-missing',
  description: 'Redefinition/subsetting/reference-subsetting target is missing or unresolved.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (!REDEF_SUBSET_KINDS.has(el.eClass)) continue;
      const targets = el.target ?? [];
      if (targets.length === 0) {
        out.push(mk(`«${el.eClass}» on ${label(model, el)} has no target.`, el.id));
        continue;
      }
      for (const t of targets) {
        if (!model.has(t)) {
          out.push(mk(`«${el.eClass}» target "${t}" does not exist.`, el.id));
        }
      }
    }
    return out;
  },
};

/** (10) Self-ownership or a containment cycle. */
const containmentCycle: ValidationRule = {
  id: 'containment-cycle',
  description: 'Element owns itself or participates in a containment cycle.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      const visited = new Set<string>([el.id]);
      let cur: ElementRecord | undefined = el;
      while (cur && cur.ownerId !== null) {
        if (cur.ownerId === el.id) {
          out.push(
            mk(
              el.ownerId === el.id
                ? `Element ${label(model, el)} owns itself.`
                : `Containment cycle through ${label(model, el)}.`,
              el.id,
            ),
          );
          break;
        }
        // Cycle that does not pass through `el`: it will be reported from one of
        // its own members; stop here to avoid duplicate findings.
        if (visited.has(cur.ownerId)) break;
        visited.add(cur.ownerId);
        cur = model.get(cur.ownerId);
      }
    }
    return out;
  },
};

/**
 * (10b) A specialization-family cycle (Subsetting/Subclassification/
 * FeatureTyping/Redefinition/ReferenceSubsetting/Conjugation forming a loop,
 * e.g. `A :> B :> A`). `typesOf`/`generalizationsOf`/`conforms` walk these
 * edges, so a cycle makes type resolution self-referential and can hang the
 * BFS walks (finding H8). A cycle that does not pass through the start element
 * is reported from one of its own members.
 */
const specializationCycle: ValidationRule = {
  id: 'specialization-cycle',
  description: 'Specialization-family relationships form a cycle.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    const known = new Map<ElementId, ElementId[]>();
    const edges = (id: ElementId): ElementId[] => {
      let list = known.get(id);
      if (list === undefined) {
        list = model
          .relationshipsFrom(id)
          .filter((r) => isSpecialization(r.eClass))
          .map((r) => r.target?.[0])
          .filter((t): t is string => t !== undefined && model.has(t));
        known.set(id, list);
      }
      return list;
    };
    // The strongly connected components of the specialization graph (Tarjan, iterative), over what the elements
    // of the user's reach. An element is on a cycle exactly when its component holds another element or it
    // specializes itself. A walk of every simple path from each element (which this rule once was) is
    // exponential on a layered diamond or a DAG of subsettings.
    const index = new Map<ElementId, number>();
    const low = new Map<ElementId, number>();
    const component = new Map<ElementId, number>();
    let components = 0;
    const open: ElementId[] = [];
    const onOpen = new Set<ElementId>();
    for (const root of model.userAll()) {
      if (isLibraryElement(root) || index.has(root.id)) continue;
      const work: Array<{ id: ElementId; idx: number }> = [{ id: root.id, idx: 0 }];
      index.set(root.id, index.size);
      low.set(root.id, index.get(root.id)!);
      open.push(root.id);
      onOpen.add(root.id);
      while (work.length) {
        const frame = work[work.length - 1];
        const next = edges(frame.id);
        if (frame.idx < next.length) {
          const t = next[frame.idx++];
          if (!index.has(t)) {
            index.set(t, index.size);
            low.set(t, index.get(t)!);
            open.push(t);
            onOpen.add(t);
            work.push({ id: t, idx: 0 });
          } else if (onOpen.has(t)) {
            low.set(frame.id, Math.min(low.get(frame.id)!, index.get(t)!));
          }
          continue;
        }
        work.pop();
        if (work.length) {
          const up = work[work.length - 1].id;
          low.set(up, Math.min(low.get(up)!, low.get(frame.id)!));
        }
        if (low.get(frame.id) !== index.get(frame.id)) continue;
        const id = components++;
        for (;;) {
          const m = open.pop()!;
          onOpen.delete(m);
          component.set(m, id);
          if (m === frame.id) break;
        }
      }
    }
    for (const start of model.userAll()) {
      if (isLibraryElement(start)) continue;
      const mine = component.get(start.id);
      const next = edges(start.id);
      // What the walk reported for the first edge that closes a cycle, in the order the element lists its edges: a
      // self-loop reads "specializes itself" unless an earlier edge leads back to the element through others.
      const self = next.indexOf(start.id);
      const back = next.findIndex((t) => t !== start.id && component.get(t) === mine);
      if (self < 0 && back < 0) continue;
      const found = mk(
        self >= 0 && (back < 0 || self < back)
          ? `Element ${label(model, start)} specializes itself.`
          : `Specialization cycle through ${label(model, start)}.`,
        start.id,
      );
      // Features that subset one another in a ring are legal: each has the same values as the next (KerML §7.3.2.3). It is
      // rarely meant, and says nothing that `part p1; part p2 :> p1;` does not.
      const round = model.relationshipsFrom(start.id).filter((r) => (r.target ?? []).some((t) => component.get(t) === mine));
      const legal = isUsage(start.eClass) && round.every((r) => r.eClass === 'Subsetting' && (r.target ?? []).every((t) => isUsage(model.get(t)?.eClass ?? '')));
      out.push(legal ? { ...found, severity: 'warning', message: `${found.message} The features of such a ring have the same values (KerML §7.3.2.3): legal, and rarely meant.` } : found);
    }
    return out;
  },
};

/**
 * A transition between the concurrent substates of a parallel state.
 *
 * SysML v2 §7.18.2 says it in one sentence: "However, no transitions are
 * allowed between the concurrent states nested in a parallel state." The
 * regions of a parallel state are performed concurrently, so a step from one
 * to the other has no reading this grammar's semantics defines. §7.18.3 adds
 * the complementary half (a parallel state "is not allowed to have transitions
 * to or from its substates"); that half is not reported here yet.
 *
 * Only `parallel` (lowered to `attrs.isParallel`, or the API's `attrs.parallel`)
 * makes an element a parallel state, and the check is the same predicate the
 * explorer uses (`runsParallel`). Endpoints the binder did not resolve are left
 * to `dangling-endpoint`.
 */
const transitionInParallelState: ValidationRule = {
  id: 'transition-in-parallel-state',
  description: 'A transition joins two concurrent substates of a parallel state.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    const transitions = model.ofKind('TransitionUsage', 'TransitionFeature');
    for (const p of model.userAll()) {
      if (p.attrs.isLibrary === true || (p.eClass !== 'StateUsage' && p.eClass !== 'StateDefinition')) continue;
      if (!runsParallel(model, p.id)) continue;
      // Every transition in the model, not only the ones written INSIDE the
      // parallel state: `transition M::a accept x then M::b;` at the enclosing
      // machine's level joins two concurrent substates just the same (§7.18.2
      // does not qualify where the step is written), and `regionChildOf`
      // filters out every transition that does not cross this state's regions.
      for (const tr of transitions) {
        const fromId = tr.source?.[0];
        const toId = tr.target?.[0];
        if (fromId === undefined || toId === undefined) continue;
        const fromRegions = regionChildOf(model, p.id, fromId);
        const toRegions = regionChildOf(model, p.id, toId);
        if (!fromRegions || !toRegions || fromRegions.id === toRegions.id) continue;
        const from = model.get(fromId);
        const to = model.get(toId);
        out.push(
          mk(
            `${label(model, p)} is a parallel state, and the transition from ${
              from ? label(model, from) : String(fromId)
            } to ${to ? label(model, to) : String(toId)} joins two of its concurrent substates — ` +
              'SysML v2 §7.18.2: no transitions are allowed between the concurrent states nested in a parallel state.',
            tr.id,
          ),
        );
      }
    }
    return out;
  },
};

/**
 * The child of `ownerId` that holds `id` (the REGION of a parallel state `id`
 * sits in), or `undefined` when `id` is `ownerId` itself or lies outside it.
 */
function regionChildOf(model: Model, ownerId: ElementId, id: ElementId): ElementRecord | undefined {
  const seen = new Set<ElementId>();
  let cur: ElementRecord | undefined = model.get(id);
  let child: ElementRecord | undefined;
  while (cur && cur.id !== ownerId && !seen.has(cur.id)) {
    seen.add(cur.id);
    child = cur;
    cur = cur.ownerId === null ? undefined : model.get(cur.ownerId);
  }
  return cur?.id === ownerId ? child : undefined;
}

/**
 * The relationships that say something of what they are written in. Any other may stand at the root of a file (`satisfy r by a;`,
 * `connect a.o to b.i;`, an import), which is a namespace (§8.2.2.5.1) and here no element.
 */
const OF_ITS_SPECIFIC: ReadonlySet<string> = new Set([
  ...['Specialization', 'Subclassification', 'FeatureTyping', 'Subsetting', 'Redefinition', 'ReferenceSubsetting', 'CrossSubsetting', 'Conjugation'],
  ...['TransitionFeature', 'Verify', 'Expose', 'FeatureValue', 'ResultExpressionMembership', 'VariantMembership'],
]);

/** (11) A relationship element with no owner. */
const orphanRelationship: ValidationRule = {
  id: 'orphan-relationship',
  description: 'Relationship element is not owned by any element.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (el.ownerId === null && OF_ITS_SPECIFIC.has(el.eClass)) {
        out.push(mk(`Orphan «${el.eClass}» relationship is not owned.`, el.id));
      }
    }
    return out;
  },
};

/**
 * (12) A FeatureTyping whose target is not a KerML `Type`.
 *
 * KerML says a FeatureTyping's general end must be a `Type` — and every
 * Classifier AND Feature (hence every SysML Definition AND Usage) is a `Type`.
 * We therefore trust any target whose metaclass {@link isKindOf} `'Type'`
 * (Definitions, library `DataType`/`Class`/`Classifier`/`Function`/…, and even a
 * Usage used as a type), and flag only targets whose metaclass is genuinely NOT
 * a type — e.g. a `Package`/`Namespace`, an annotation, or a relationship. Using
 * the metaclass lattice (rather than the SysML-Definition-only check) removes the
 * former false positives on library types and on feature-as-type references.
 * Library-content targets are additionally trusted as a defensive fallback for
 * any metaclass outside the encoded lattice.
 */
const featureTypingNonType: ValidationRule = {
  id: 'feature-typing-non-type',
  description: 'Feature is typed by a non-type element (FeatureTyping target metaclass is not a Type).',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.ofKind('FeatureTyping')) {
      if (isLibraryElement(el)) continue;
      for (const t of el.target ?? []) {
        const target = model.get(t);
        // Missing targets are handled by dangling-endpoint; only flag wrong kind.
        if (target && !isLibraryElement(target) && !isKindOf(target.eClass, 'Type')) {
          out.push(
            mk(
              `Feature typed by non-type «${target.eClass}» ${label(model, target)}.`,
              el.source?.[0] ?? el.id,
            ),
          );
        }
      }
    }
    return out;
  },
};

/**
 * (12a) `usage-typing-kind` — a usage defined by a definition of a kind its own
 * kind may not be defined by. SysML v2 Part 1 clauses, read from the text:
 * §7.9.2 (attribute usage "may only be defined by attribute definitions or KerML
 * data types"), §7.10.2 (item usage "must only be defined by item definitions (of
 * any kind)"), §7.11.1 (a part usage is a usage of part definitions, "but may
 * also be a usage of item definitions that are not part definitions"),
 * §7.17.2 (action usage "must only be defined by action definitions (of any
 * kind) or KerML behaviors") and §7.18.1/§7.18.4 (a state usage is a usage of a
 * state definition; an exhibit state usage is a state usage). Ports are
 * `port-typing`; connection/interface/flow usages are another branch's. Only a
 * Definition target outside the library is judged (library and KerML types are
 * allowed as the spec allows), only the usage's own typing is read, and only
 * the exact usage kinds below, so a specialised kind is never over-fenced.
 */
const USAGE_TYPING_ALLOWED: Record<string, { by: string[]; text: string }> = {
  AttributeUsage: { by: ['AttributeDefinition'], text: 'attribute definitions or data types (§7.9.2)' },
  ItemUsage: { by: ['ItemDefinition'], text: 'item definitions (§7.10.2)' },
  PartUsage: { by: ['ItemDefinition'], text: 'part or item definitions (§7.11.1)' },
  ActionUsage: { by: ['ActionDefinition'], text: 'action definitions (§7.17.2)' },
  StateUsage: { by: ['StateDefinition'], text: 'state definitions (§7.18.1)' },
  ExhibitStateUsage: { by: ['StateDefinition'], text: 'state definitions (§7.18.4: the exhibited state is a state usage)' },
  CalculationUsage: { by: ['CalculationDefinition'], text: 'calculation definitions (§7.19)' },
  ConstraintUsage: { by: ['ConstraintDefinition'], text: 'constraint definitions (§7.20)' },
  RequirementUsage: { by: ['RequirementDefinition'], text: 'requirement definitions (§7.21)' },
  CaseUsage: { by: ['CaseDefinition'], text: 'case definitions (§7.22)' },
  ViewUsage: { by: ['ViewDefinition'], text: 'view definitions (§7.23)' },
  OccurrenceUsage: { by: ['OccurrenceDefinition'], text: 'occurrence definitions or KerML classes (§7.9.2)' },
  EnumerationUsage: { by: ['EnumerationDefinition'], text: 'a single enumeration definition (§7.8.1)' },
};
const KIND_PHRASE: Record<string, string> = {
  AttributeUsage: 'an attribute usage',
  ItemUsage: 'an item usage',
  PartUsage: 'a part usage',
  ActionUsage: 'an action usage',
  StateUsage: 'a state usage',
  ExhibitStateUsage: 'an exhibit state usage',
  CalculationUsage: 'a calculation usage',
  ConstraintUsage: 'a constraint usage',
  RequirementUsage: 'a requirement usage',
  CaseUsage: 'a case usage',
  ViewUsage: 'a view usage',
  OccurrenceUsage: 'an occurrence usage',
  EnumerationUsage: 'an enumeration usage',
};
const usageTypingKind: ValidationRule = {
  id: 'usage-typing-kind',
  description: 'A usage is defined by a definition of a kind its usage kind may not be defined by.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      const rule = USAGE_TYPING_ALLOWED[el.eClass];
      if (!rule || isLibraryElement(el) || el.attrs.implicit === true) continue;
      // `actor a : Person;`, `stakeholder s : Engineer;` are part usages (§7.21.3, §7.25): held as clauses here, typed as parts.
      const role = el.attrs.requirementRole;
      if (role === 'actor' || role === 'stakeholder') continue;
      for (const r of model.relationshipsFrom(el.id)) {
        if (r.eClass !== 'FeatureTyping') continue;
        for (const t of r.target ?? []) {
          const d = model.get(t);
          if (!d || isLibraryElement(d) || !d.eClass.endsWith('Definition')) continue;
          if (rule.by.some((k) => isKindOf(d.eClass, k))) continue;
          out.push(
            mk(
              `«${el.eClass}» ${label(model, el)} is defined by «${d.eClass}» ${label(model, d)}; ${KIND_PHRASE[el.eClass]} is defined only by ${rule.text}.`,
              el.id,
            ),
          );
        }
      }
      // §7.8.1: "An enumeration usage is an attribute usage that is required to have a single definition that is an
      // enumeration definition" (EnumerationUsage::enumerationDefinition [1..1], §8.3.8). Two enumeration definitions
      // are two; an enumerated value (owned by an enumeration definition or by an enumeration usage's body) and a usage
      // that inherits its typing through a specialization are not read here.
      if (el.eClass === 'EnumerationUsage') {
        const owner = el.ownerId !== null ? model.get(el.ownerId) : undefined;
        if (owner !== undefined && owner.eClass.startsWith('Enumeration')) continue;
        const enumDefs = new Set(
          model
            .relationshipsFrom(el.id)
            .filter((r) => r.eClass === 'FeatureTyping')
            .flatMap((r) => r.target ?? [])
            .filter((t) => model.get(t)?.eClass === 'EnumerationDefinition'),
        );
        if (enumDefs.size > 1) {
          out.push(mk(`«EnumerationUsage» ${label(model, el)} is defined by ${enumDefs.size} enumeration definitions; an enumeration usage has a single definition that is an enumeration definition (§7.8.1).`, el.id));
        }
      }
    }
    return out;
  },
};

/**
 * (12c) `unique-value-repeated` — SysML v2 Part 1 §7.6.3: "The default is that
 * the usage is unique, meaning that no two values of the usage may be the same";
 * `nonunique` lifts that. A literal value list `(a, a)` on a unique feature
 * repeats a value. Only a feature that specialises nothing is read (a
 * redefinition may inherit `nonunique`, and this rule follows that chain).
 * Items are read as constant expressions, and an item naming a feature is read as the single value the model states
 * of that feature. Numbers compare by value (`1` and `1.0` are the same).
 */
/** Does the feature inherit `nonunique` through a chain of redefinitions? */
function inheritsNonunique(model: Model, id: ElementId): boolean {
  const seen = new Set<ElementId>([id]);
  const queue: ElementId[] = [id];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const r of model.relationshipsFrom(cur)) {
      if (r.eClass !== 'Redefinition') continue;
      for (const t of r.target ?? []) {
        if (seen.has(t)) continue;
        seen.add(t);
        const d = model.get(t);
        if (!d) continue;
        const mods = d.attrs.modifiers;
        if (Array.isArray(mods) && mods.includes('nonunique')) return true;
        queue.push(t);
      }
    }
  }
  return false;
}

/** The key one value contributes to the comparison, or undefined when it is not a single finite number, string or Boolean. */
function valueKey(value: unknown): string | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? `n${value}`
    : typeof value === 'string'
      ? `s${value}`
      : typeof value === 'boolean'
        ? `b${value}`
        : undefined;
}

/**
 * The feature whose stated value a plain item name contributes, read the way the value readers read the name in the
 * scope its value list is written in: the model's own resolution, upgraded to the ONE feature the item's scope gives
 * the name when that feature redefines the resolved one — an unnamed `:>> base = 3.0` in the owner is that scope's
 * `base`, and the general's `default` is not the value the model states in the subtype (the check reads 3.0 there). A
 * scope that states two features under the name ({@link inheritedNameClashes}, a duplicate declaration) states no one
 * value, so the item stays unread rather than take a guess.
 */
function statedFeatureNamed(model: Model, name: string, ownerId: ElementId | null): ElementRecord | undefined {
  const resolved = resolveFullName(model, name, ownerId);
  let named: ElementRecord | undefined;
  for (let scope = ownerId; scope !== null; scope = model.get(scope)?.ownerId ?? null) {
    const features: ElementRecord[] = [];
    const seen = new Set<ElementId>();
    for (const f of [...ownFeatures(model, scope), ...effectiveFeatures(model, scope)]) {
      if (seen.has(f.id) || f.attrs.implicit === true) continue;
      seen.add(f.id);
      if (effectiveNameOf(model, f) === name) features.push(f);
    }
    // Two unrelated lines state the name in this scope: unread where that is what the name resolves to.
    const clash = inheritedNameClashes(model, scope).get(name);
    if (clash !== undefined && (resolved === undefined || clash.some((f) => f.id === resolved.id))) return undefined;
    if (features.length > 1) return undefined;
    if (features.length === 1) {
      named = features[0];
      break;
    }
  }
  if (named === undefined) return resolved;
  // A named feature off the resolved feature's redefinition line is another one the resolution shadowed (or found in a
  // nearer scope, through an import or an alias): the name is what resolution found.
  if (resolved !== undefined && resolved.id !== named.id && !redefinedClosure(model, named).some((g) => g.id === resolved.id)) {
    return resolved;
  }
  // A redefinition that states no value of its own keeps the one it redefines, which the value readers read through it.
  if (named.attrs.value === undefined && resolved !== undefined && resolved.id !== named.id) return resolved;
  return named;
}

/**
 * The key a value-list item contributes, or undefined when the item is unread. A constant expression evaluates to one
 * value; a plain name is read as the single value the model states of the one feature it names in the scope its value
 * list is written in (`=` / `:=` / `default` of a literal or constant expression). Everything else stays unread: a
 * qualified name or a chain read through a part (`p.base`), a name that names no one feature, a feature with no stated
 * value, a list or a unit-bearing value, and a value that is itself a name. An item that is this feature's OWN name
 * names the list itself, so it is a list and stays unread rather than reading a shadowed feature of the same name.
 */
function itemKey(model: Model, el: ElementRecord, text: string): string | undefined {
  let node: ExprNode;
  try {
    node = parseExpr(text);
  } catch {
    return undefined;
  }
  try {
    const r = evaluate(node, () => undefined);
    if ('value' in r) return valueKey(r.value);
  } catch {
    // Not a constant expression: it may still name a feature, read below.
  }
  if (node.kind !== 'ref' || node.path.length !== 1 || node.qualifier !== undefined) return undefined;
  // Deliberately no `exclude: el.id`: an item that is this feature's own name resolves to this feature, whose stated
  // value is the list, so it reads nothing. Excluding it would walk outward and read a shadowed feature of the same
  // name — a warning for a model that states no repetition.
  const hit = statedFeatureNamed(model, node.path[0]!, el.ownerId);
  if (!hit || !isKindOf(hit.eClass, 'Usage') || hit.attrs.unit !== undefined) return undefined;
  const stated = hit.attrs.value;
  // A `default` that gives way to a binding, or a value two equations tear, is not the value the feature has.
  if (!('value' in evaluateFeatureValue(model, hit.id))) return undefined;
  if (typeof stated === 'number' || typeof stated === 'boolean') return valueKey(stated);
  if (typeof stated !== 'string') return undefined;
  try {
    const r = evaluate(parseExpr(stated), () => undefined);
    return 'value' in r ? valueKey(r.value) : undefined;
  } catch {
    return undefined;
  }
}

const uniqueValueRepeated: ValidationRule = {
  id: 'unique-value-repeated',
  description: 'A literal value list repeats a value on a feature that is not nonunique.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el) || el.attrs.implicit === true || !isKindOf(el.eClass, 'Usage')) continue;
      const v = el.attrs.value;
      if (typeof v !== 'string') continue;
      // `(0, 0, 0) [frame]` is one vector quantity, and the elements of an array are a sequence the library lets repeat.
      if (typeof el.attrs.unit === 'string' || textualRefsOf(el).some((t) => t.key === 'redefines' && t.ref === 'elements')) continue;
      const mods = el.attrs.modifiers;
      if (Array.isArray(mods) && mods.includes('nonunique')) continue;
      const m = /^\s*\((.*)\)\s*$/s.exec(v);
      if (!m) continue;
      const items = m[1]!.split(',').map((x) => x.trim());
      const keys = new Set<string>();
      let repeated = false;
      for (const it of items) {
        // An unread item does not stop the rest being read.
        const key = itemKey(model, el, it);
        if (key === undefined) continue;
        if (keys.has(key)) {
          repeated = true;
          break;
        }
        keys.add(key);
      }
      if (!repeated) continue;
      if (inheritsNonunique(model, el.id)) continue;
      if (model.relationshipsFrom(el.id).some((r) => r.eClass !== 'FeatureTyping' && r.eClass !== 'Redefinition')) continue;
      out.push(
        mk(
          `${label(model, el)} is unique (not \`nonunique\`) but its value list ${v} repeats a value; no two values of a unique feature may be the same (§7.6.3).`,
          el.id,
        ),
      );
    }
    return out;
  },
};

/** What the ends a connection owns name (`connect (x, y, z)`, or its `end` declarations), in order. */
export function listedEnds(model: Model, connectorId: ElementId): ElementId[] {
  return model
    .children(connectorId)
    .filter((c) => c.attrs.isEnd === true)
    .flatMap((c) => model.relationshipsFrom(c.id).filter((r) => r.eClass === 'ReferenceSubsetting').flatMap((r) => r.target ?? []));
}

/** Usages of the standard that this model holds as relationships when they are written with their ends: each is a Feature (KerML §8.3.4.5, SysML v2 §8.3.13-16). */
const USAGES_HELD_AS_EDGES = new Set(['Allocation', 'Flow', 'Succession', 'BindingConnector', 'Satisfy']);

/**
 * (12b) A connector / binding-connector endpoint that is not a `Feature`.
 *
 * KerML connectors (Connector, ConnectionUsage, InterfaceUsage, binding
 * connectors) relate *features* — their endpoints must be `Feature`s (parts,
 * ports, attributes, …, all of which are Usages hence Features). An endpoint
 * resolving to a non-feature (e.g. a `Definition`/Classifier, a Package, or an
 * annotation) is malformed. Uses the metaclass lattice via {@link isKindOf};
 * missing endpoints are left to `dangling-endpoint`.
 */
const connectorEndNotFeature: ValidationRule = {
  id: 'connector-end-not-feature',
  description: 'Connector/binding endpoint does not resolve to a Feature.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (!CONNECTOR_KINDS.has(el.eClass)) continue;
      const ends = [...(el.source ?? []), ...(el.target ?? [])];
      // `connect (x, y, T)`: each end of a list is a feature of the connection's own, naming what it relates.
      if (ends.length === 0) ends.push(...listedEnds(model, el.id));
      for (const end of ends) {
        const target = model.get(end);
        // `allocation al allocate x to y;`, a flow, a succession, a satisfy: usages in the standard, held as relationships here.
        if (target && !isLibraryElement(target) && !isKindOf(target.eClass, 'Feature') && !USAGES_HELD_AS_EDGES.has(target.eClass)) {
          out.push(
            mk(
              `Connector "${label(model, el)}" end «${target.eClass}» ${label(model, target)} is not a Feature.`,
              el.id,
            ),
          );
        }
      }
    }
    return out;
  },
};

/* ───────────────────────── semantic rules (KerML) ──────────────────────── */

/** Is the value of `el` a number too large or too small for this tool to keep (`1e400`)? */
const isNotKept = (el: ElementRecord): boolean =>
  typeof el.attrs.value === 'number' && asKept(asString(el.attrs.valueText)?.replace(/^\s*[-+]\s*/, '') ?? String(Math.abs(el.attrs.value))) === undefined;

/** `attribute x : Real = 1e400;`: the number is right as it is written, but nothing is worked out from it. */
const numberNotKept: ValidationRule = {
  id: 'number-not-kept',
  description: 'A number too large or too small for this tool to calculate with.',
  severity: 'info',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    return model
      .ofKind('AttributeUsage', 'AttributeDefinition', 'EnumerationUsage')
      .filter((el) => !isLibraryElement(el) && isNotKept(el))
      .map((el) =>
        mk(`The number ${asString(el.attrs.valueText) ?? String(el.attrs.value)} of ${label(model, el)} is too ${Math.abs(Number(el.attrs.value)) > 1 ? 'large' : 'small'} for this tool to calculate with. It is kept in the file, and nothing is worked out from it.`, el.id),
      );
  },
};

/**
 * (13) An attribute's stored literal value is inconsistent with its declared
 * numeric/Boolean/String type family (e.g. `count : Integer = 3.5`, or a String
 * literal on a numeric attribute). Uses {@link valueConformsToType}; only clear
 * mismatches are flagged (missing values / non-literal expressions are ignored).
 */
const valueTypeMismatch: ValidationRule = {
  id: 'value-type-mismatch',
  description: 'Attribute literal value inconsistent with its declared numeric/Boolean/String type.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.ofKind('AttributeUsage', 'AttributeDefinition', 'EnumerationUsage')) {
      if (isLibraryElement(el)) continue;
      if (valueConformsToType(model, el.id) !== 'mismatch' || isNotKept(el)) continue;
      out.push(
        mk(
          `Value ${JSON.stringify(el.attrs.value)} of ${label(model, el)} is inconsistent with its declared type "${
            asString(el.attrs.type) ?? redefinedClosure(model, el).map((g) => asString(g.attrs.type)).find((t) => !!t) ?? '?'
          }".`,
          el.id,
        ),
      );
    }
    return out;
  },
};

/** `satisfy r by pump;` where r is about a tank: the subject is bound to what is named (SysML, SatisfyRequirementUsage), so that has to be of its type. Told where the requirement asks something by a constraint: that is left undecided. */
const satisfySubjectType: ValidationRule = {
  id: 'satisfy-subject-type',
  description: 'A `satisfy` names something that is not declared as what the requirement is about, so what it asks is left undecided.',
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    return satisfiedByStrangers(model).map(({ satisfy, why }) => mk(`${why}.`, satisfy.id));
  },
};

/**
 * (14) A Redefinition whose redefining feature's declared type does NOT conform
 * to (specialize) the redefined feature's declared type — the KerML rule that a
 * redefining feature may only narrow, never widen or diverge from, the type of
 * the feature it redefines. Skipped when either type is unresolved.
 */
const redefinitionConformance: ValidationRule = {
  id: 'redefinition-conformance',
  description: "Redefining feature's type does not conform to the redefined feature's type.",
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    // Two definitions of one name in two packages are told apart by the whole of it.
    const ofTwo = (id: ElementId, other: ElementId): string => {
      const n = model.get(id)?.declaredName;
      return n === undefined ? id : n === model.get(other)?.declaredName ? model.qualifiedName(id) : n;
    };
    for (const el of model.ofKind('Redefinition')) {
      if (isLibraryElement(el)) continue;
      const redefiningId = el.source?.[0];
      const redefinedId = el.target?.[0];
      if (!redefiningId || !redefinedId || !model.has(redefiningId) || !model.has(redefinedId)) {
        continue;
      }
      const redefiningType = declaredTypeElementId(model, redefiningId);
      const redefinedType = declaredTypeElementId(model, redefinedId);
      // Only judge when both feature types are known.
      if (!redefiningType || !redefinedType) continue;
      if (conforms(model, redefiningType, redefinedType) || specialisesImplied(model, redefiningType, redefinedType)) continue;
      out.push(
        mk(
          `Redefining feature ${label(model, model.require(redefiningId))} has type "${ofTwo(redefiningType, redefinedType)}" which does not conform to the redefined feature's type "${ofTwo(redefinedType, redefiningType)}".`,
          redefiningId,
        ),
      );
    }
    return out;
  },
};

/**
 * (14b) A redefinition whose target is a feature the redefining feature's OWN
 * owner declares (`part def B { attribute mass default = 1.2; attribute :>>
 * mass = 0.8; }`): KerML lets a feature redefine only what its owner INHERITS,
 * so the second `mass` redefines nothing legal. A structural fact of the graph
 * (same owner, different features), read from no value. Its own rule, so the
 * Problems panel's rule id is the code's (`validation/redefinition-own-sibling`).
 */
const redefinitionOwnSibling: ValidationRule = {
  id: 'redefinition-own-sibling',
  description: "A redefinition names a feature the redefining feature's own owner declares.",
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.ofKind('Redefinition')) {
      if (isLibraryElement(el)) continue;
      const redefiningId = el.source?.[0];
      const redefinedId = el.target?.[0];
      if (!redefiningId || !redefinedId || !model.has(redefiningId) || !model.has(redefinedId)) {
        continue;
      }
      const redefiningOwner = model.require(redefiningId).ownerId;
      if (redefiningId === redefinedId || redefiningOwner === null || redefiningOwner !== model.require(redefinedId).ownerId) {
        continue;
      }
      const owner = model.get(redefiningOwner);
      const target = model.require(redefinedId);
      const ownerName = owner?.declaredName ?? owner?.declaredShortName ?? (owner ? label(model, owner) : 'its owner');
      out.push(
        mk(
          `Redefinition of "${target.declaredName ?? target.declaredShortName ?? redefinedId}" in ${ownerName} names a feature ${ownerName} declares itself: a feature redefines only a feature its owner inherits.`,
          redefiningId,
        ),
      );
    }
    return out;
  },
};

/**
 * (14c) A redefinition whose target its owner neither declares nor inherits (`part sys { attribute bw = 10;
 * variation part mode { variant part lo { attribute :>> bw = 4; } } }`): the name resolves around the owner, not
 * through a type it specialises. KerML lets a feature redefine only what its owner inherits, so it changes nothing by
 * the letter of the spec while the text writes a change. A structural fact of the graph, read from no value.
 */
const redefinitionNotInherited: ValidationRule = {
  id: 'redefinition-not-inherited',
  description: "A redefinition names a feature its owner neither declares nor inherits.",
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.ofKind('Redefinition')) {
      if (isLibraryElement(el)) continue;
      const redefiningId = el.source?.[0];
      const redefinedId = el.target?.[0];
      if (!redefiningId || !redefinedId || redefiningId === redefinedId || !model.has(redefiningId) || !model.has(redefinedId)) continue;
      const target = model.require(redefinedId);
      if (target.attrs.isLibrary === true || target.ownerId === null) continue;
      // A usage written in a package belongs to no type, so it is a feature of everything (KerML §7.3.4.2) and any type may
      // redefine it: `part def A { part :>> p; }` over a `part p;` beside A. And a path says which feature it means.
      const home = model.get(target.ownerId)?.eClass;
      if (home === 'Package' || home === 'LibraryPackage' || typeof el.attrs.chain === 'string') continue;
      const ownerId = model.require(redefiningId).ownerId;
      if (ownerId === null || ownerId === target.ownerId) continue; // own sibling: rule 14b
      const owner = model.get(ownerId);
      if (owner === undefined || !(isUsage(owner.eClass) || owner.eClass.endsWith('Definition'))) continue;
      const ownerName = owner.declaredName ?? owner.declaredShortName ?? label(model, owner);
      const targetOwner = model.get(target.ownerId);
      if ([...generalizationsOf(model, ownerId), ...borrowedGenerals(model, ownerId)].some((g) => g.id === target.ownerId)) {
        if (target.attrs.visibility !== 'private' || model.require(redefiningId).attrs.implicit === true) continue;
        out.push(
          mk(
            `Redefinition of "${target.declaredName ?? target.declaredShortName ?? redefinedId}" in ${ownerName} names a private feature of ${targetOwner?.declaredName ?? 'another element'}, which ${ownerName} does not inherit: a feature redefines only a feature its owner inherits. It is read here as if it were inherited; write \`protected\` there, or give ${ownerName} a feature of its own.`,
            redefiningId,
          ),
        );
        continue;
      }
      out.push(
        mk(
          `Redefinition of "${target.declaredName ?? target.declaredShortName ?? redefinedId}" in ${ownerName} names a feature of ${targetOwner?.declaredName ?? 'another element'}, which ${ownerName} does not specialise: a feature redefines only a feature its owner inherits.`,
          redefiningId,
        ),
      );
    }
    return out;
  },
};

/**
 * (15) Constraint/requirement satisfaction, from {@link checkConstraints}: a
 * `violated` boolean constraint is a warning (message includes the expression);
 * an `unknown` (unevaluable) constraint is reported as info. Satisfied
 * constraints produce no diagnostic.
 *
 * This rule reads REQUIREMENTS as well as constraints ({@link checkConstraints}
 * enumerates both metaclasses), so it is a requirement rule too and takes the
 * same exemption: an author who wrote `#prose` or `#prompt` in front of a
 * statement said it binds nothing, and a tool that then argues the statement is
 * violated has contradicted the author's own tag. The test is
 * {@link isNonNormativeStatement}, NOT `!isNormative`: an ordinary
 * `constraint c { … }` carries no statement kind at all and is judged exactly
 * as it always was.
 */
/**
 * What is said of a constraint the check could not evaluate: why, or the verdict `sysprose variability` gives a selection
 * constraint. A configuration that analysis finds VIOLATED is a violated constraint, decided exactly: a warning.
 */
function unknownFinding(check: { expression: string; written?: string; message: string; notAsked?: true }, verdict: string | undefined): { message: string; severity: Severity } {
  const written = check.expression ? ` ("${said(check)}")` : '';
  if (check.notAsked === true) return { message: `Constraint not violated${written}: ${check.message}.`, severity: 'info' };
  return verdict === undefined
    ? { message: `Constraint could not be evaluated${written}: ${check.message}.`, severity: 'info' }
    : { message: `Constraint${written} is ${verdict}.`, severity: / VIOLATED\b/.test(verdict) ? 'warning' : 'info' };
}

/**
 * The same finding for the app's Check button, which lists every constraint and takes this rule's rows out. It carries
 * this rule's code, so that a constraint nobody could evaluate is about the same thing after Validate and after Check.
 */
export function unevaluatedConstraintFinding(
  model: Model,
  check: { id: string; expression: string; written?: string; message: string; notAsked?: true },
): { message: string; severity: Severity; code: string; decided: boolean } {
  const verdict = decidedSelectionConstraints(pathValuesNested(model)).get(check.id);
  return { ...unknownFinding(check, verdict), code: 'validation/constraint-violation', decided: verdict !== undefined };
}

/**
 * `require g { subject t = p.tank; }`: a requirement taken in for another subject. Its clauses are judged where `g` is written
 * and not for that subject, and nothing else says so.
 */
function requirementsNotTaken(model: Model): { clause: string; message: string }[] {
  return takenForAnother(model).map(({ clause, by, name, subject }) => ({
    clause: clause.id,
    message: `Constraint could not be evaluated: \`${label(model, by)}\` takes in \`${name}\` for a subject of its own, \`${subject}\`, and this tool judges \`${name}\` where it is written alone.`,
  }));
}

/** What the constraints of the model last swept came to, at the revision it was swept at. */
const lastSaid = new WeakMap<Model, { rev: number; said: ConstraintsSaid }>();
/** The same for a reader of the findings: what {@link constraintViolation} counted, and nothing where it did not run. */
export function constraintsSaid(model: Model): ConstraintsSaid {
  const hit = lastSaid.get(model);
  return hit !== undefined && hit.rev === model.rev ? hit.said : { ...NOTHING_SAID };
}

const constraintViolation: ValidationRule = {
  id: 'constraint-violation',
  description: 'Constraint/requirement expression is violated (warning) or unevaluable (info).',
  severity: 'warning',
  run(asWritten) {
    return drain(this.steps!(asWritten));
  },
  *steps(asWritten) {
    const model = yield* askedReadingSteps(asWritten);
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    const decided = decidedSelectionConstraints(model);
    const kinds = new Map<string, NonNullable<ReturnType<typeof kindOfCheck>>[]>();
    yield;
    for (const check of yield* sweepConstraints(model)) {
      // A clash, a binding's conflict read in a context, or asserted equations that give one feature two values:
      // anchored at that context (for the equations, the element they meet in).
      const inContext =
        check.conflict === 'clash' || check.conflict === 'equations' || (check.conflict === 'bind' && model.get(check.id) === undefined);
      const el = model.get(inContext && check.ownerId != null ? check.ownerId : check.id);
      if (!el || isLibraryElement(el)) continue;
      if (isNonNormativeStatement(model, el.id)) continue;
      const kind = kindOfCheck(model, check, check.result === 'unknown' ? decided.get(check.id) : undefined);
      if (kind !== undefined && (el.attrs.implicit !== true || check.instances !== undefined)) kinds.set(el.id, [...(kinds.get(el.id) ?? []), kind]);
      if (check.result === 'violated') {
        out.push({ ...mk(check.message, el.id, 'warning'), ...answerOfCheck(check) });
      } else if (check.result === 'unknown' && !isAskedElsewhere(check)) {
        const verdict = decided.get(check.id);
        const { message, severity } = unknownFinding(check, verdict);
        out.push({
          ...mk(message, el.id, severity),
          ...(check.notAsked === true ? { notAsked: true as const } : {}),
          ...(verdict === undefined ? answerOfCheck(check) : answerOfSelection(verdict)),
        });
      }
    }
    for (const { clause, message } of requirementsNotTaken(model)) {
      kinds.set(clause, ['notJudged']);
      out.push({ ...mk(message, clause, 'info'), ...answerOfConstraint('unknown', message) });
    }
    lastSaid.set(asWritten, { rev: asWritten.rev, said: countKinds(kinds) });
    return atWritten(model, out);
  },
};

/**
 * (15b) A target over a measure that has no value where it is written, read
 * once per context through the feature that specialises the measure there —
 * the specialisation instances {@link checkConstraints} attaches to a check.
 *
 * `package Common { attribute m : Real; require constraint t { m >= 0.9 } }`
 * with `LA::m :> Common::m = 0.78` and `PA::m :> Common::m = 0.95` answers
 * `t` unknown — `constraint-violation` still says so, and now says why — and
 * this rule reports one finding per context, ANCHORED AT THE SPECIALISER: the
 * line it points at is the estimate that misses, in the context that can
 * change it, and a tool that sorts findings by where they sit (a layer's own
 * versus one it inherits) sees an `LA` miss as `LA`'s.
 *
 * A miss is a warning; a met target, or one the context could not answer, is
 * info. It is its own rule, not a `constraint-violation` warning, because a
 * target an estimate misses is a fact about the design — often the very
 * finding a trade study exists to record — not a contradiction in the model,
 * and a caller that gates on `constraint-violation` must not start failing on
 * it. The `#prose` / `#prompt` exemption is the same as that rule's.
 */
const targetBySpecialisation: ValidationRule = {
  id: 'target-by-specialisation',
  description: 'A target over a valueless measure, read once per context through the feature that specialises it.',
  severity: 'warning',
  run(asWritten) {
    return drain(this.steps!(asWritten));
  },
  *steps(asWritten) {
    const model = yield* askedReadingSteps(asWritten);
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    const decided = decidedSelectionConstraints(model);
    yield;
    for (const check of yield* takeSweep(model)) {
      if (!check.instances) continue;
      // A selection constraint `sysprose variability` decides: constraint-violation names its verdict per configuration.
      if (decided.has(check.id)) continue;
      const el = model.get(check.id);
      if (!el || isLibraryElement(el)) continue;
      if (isNonNormativeStatement(model, el.id)) continue;
      // Only the non-binding context rows: a reading that met a binding (`via`),
      // an expanded group row (`instance`), the group's generic row (the
      // definition's own, PI-5) or a group left unread past a cap (PI-7) is
      // constraint-by-instance's.
      const rows = check.instances.filter((i) => i.via !== true && i.instance === undefined && i.generic !== true && i.unread === undefined);
      if (rows.length === 0) continue;
      if (rows.length <= TARGET_CONTEXT_FOLD) {
        for (const inst of rows) {
          out.push({ ...mk(inst.message, anchorFor(model, check, inst), inst.result === 'violated' ? 'warning' : 'info'), relationId: el.id, ...answerOfCheck(inst) });
        }
      } else {
        out.push(...foldTargetRows(model, check, rows).map((d) => ({ ...d, relationId: el.id })));
      }
    }
    return atWritten(model, out);
  },
};

/** One `target-by-specialisation` finding per verdict and cause, counting the rest (C.2). */
function foldTargetRows(model: Model, check: ConstraintCheck, rows: readonly SpecialisationInstance[]): Diagnostic[] {
  const mk = diagBuilder('target-by-specialisation', 'warning');
  const order = sourceOrder(model);
  const out: Diagnostic[] = [];
  for (const { result, cause, rows: group } of foldByVerdictAndCause(rows)) {
    const first = group.reduce((a, b) => ((order.get(a.featureId) ?? Infinity) <= (order.get(b.featureId) ?? Infinity) ? a : b));
    const listed = group.slice(0, 5).map((i) => quotePath(i.context));
    const more = group.length > 5 ? `, \u2026 and ${group.length - 5} more` : '';
    const message = `${said(check)}: ${group.length} of ${rows.length} contexts ${foldVerdictWords(result, cause)} (${listed.join(', ')}${more})`;
    out.push({ ...mk(message, anchorFor(model, check, first), result === 'violated' ? 'warning' : 'info'), ...answerOfCheck({ result, message }) });
  }
  return out;
}

/**
 * (15c) A relation a binding reads differently per instance — read once per
 * instance through the 27th rule, `validation/constraint-by-instance` (R2-S2).
 *
 * Element-context rows that met a binding (`via`, F5: h2c `Q::c in q`, M7
 * `Q::c in q2`) are one finding each, in the pipeline's own words, and fold
 * into one finding per result past `TARGET_CONTEXT_FOLD` contexts. An expanded
 * group (F7: h2p, S1, big-bind) of two or more instances is one roll-up finding
 * per usage — a warning when any instance is violated, else info — folded into
 * one finding for the relation past twenty usages; and every group, one of a
 * single instance too (PI-1: r17's q1::p), gives at most five
 * violated-instance findings, in instance order, at the value that makes each
 * differ; a group of one whose instance could not be read is one info finding,
 * in that row's sentence. Satisfied instances are counted, never listed, so
 * thousands of instance paths stay one short list. It is its own rule, not a
 * `constraint-violation` warning, because a binding overrides a definition's
 * default in its context: the violation is a fact about the instance the line
 * points at, not a contradiction in the definition. The `#prose` / `#prompt`
 * exemption is the same as that rule's.
 */
const constraintByInstance: ValidationRule = {
  id: 'constraint-by-instance',
  description: 'A relation a binding reads differently per instance, read once per instance.',
  severity: 'warning',
  run(asWritten) {
    return drain(this.steps!(asWritten));
  },
  *steps(asWritten) {
    const model = yield* askedReadingSteps(asWritten);
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const check of yield* takeSweep(model)) {
      const el = model.get(check.id);
      if (!el || isLibraryElement(el)) continue;
      if (isNonNormativeStatement(model, el.id)) continue;
      for (const row of instanceRollup(model, check)) {
        out.push({
          ...mk(row.message, row.elementId, row.severity),
          ...(row.instances ? { instances: row.instances } : {}),
          ...(row.instance !== undefined ? { instance: row.instance } : {}),
          ...(row.relation !== undefined ? { relation: row.relation } : {}),
          relationId: el.id,
          ...answerOfCheck(row),
        });
      }
    }
    return atWritten(model, out);
  },
};

/**
 * One {@link checkConstraints} sweep for the three rules that read it. The UI
 * validates on every edit, so `target-by-specialisation` and
 * `constraint-by-instance` (which run right after `constraint-violation`) TAKE
 * the sweep the first rule left rather than walking every constraint and every
 * specialiser again. Taken, not shared: an entry is used once and only at the
 * revision it was made at, so a later run never reads a sweep of a model that
 * has moved on. `left` counts the two takers; the entry is dropped when the
 * second one has taken it.
 */
type Sweep = ConstraintCheck[];
/** Findings of a reading of the model ({@link pathValuesNested}), each at an element the model has. */
function atWritten(reading: Model, found: Diagnostic[]): Diagnostic[] {
  if (writtenModel(reading) === reading) return found;
  // One that the text does not write, the copy that the end of a binding makes, is told at what it is in: nobody finds a line at it.
  const text = writtenModel(reading);
  const written = (id: string | undefined): string | undefined => {
    let at = id === undefined ? undefined : text.get(writtenElement(reading, id));
    while (at?.attrs.implicit === true && at.ownerId !== null) at = text.get(at.ownerId);
    return at?.id ?? id;
  };
  return found.map((d) => (d.elementId === undefined ? d : { ...d, elementId: written(d.elementId), ...(d.relationId !== undefined ? { relationId: written(d.relationId) } : {}) }));
}
const lastSweep = new WeakMap<Model, { rev: number; checks: Sweep; left: number }>();
function* sweepConstraints(model: Model): Steps<Sweep> {
  const { rev } = model;
  const checks = withWritten(model, asAsked(model, yield* withheldChecksSteps(model, yield* checkConstraintsSteps(model))));
  // Of the revision it began at, not the one it ends at: a model that moved meanwhile is not given this sweep as its own.
  lastSweep.set(model, { rev, checks, left: 2 });
  return checks;
}
function* takeSweep(model: Model): Steps<Sweep> {
  const hit = lastSweep.get(model);
  if (hit && hit.rev === model.rev) {
    hit.left -= 1;
    if (hit.left <= 0) lastSweep.delete(model);
    return hit.checks;
  }
  return withWritten(model, asAsked(model, yield* withheldChecksSteps(model, yield* checkConstraintsSteps(model))));
}

/**
 * (16) A feature typed by an ISQ quantity kind whose value carries a unit of a
 * DIFFERENT physical dimension — e.g. a `mass : MassValue = 5 [m]` (mass typed,
 * but valued in metres). Compares the quantity-kind dimension (from
 * {@link quantityKindDimension}) against the value's unit dimension (from
 * {@link dimensionOf}); flagged only when BOTH are known and differ.
 */
/**
 * A bracket whose names are all elements of the model or the library: a coordinate frame (`(0, 0, 1) [frame]`), or a unit the
 * registry holds no conversion for (`55.8 [Da]`, `35 [mi / gal]`). It is written right, and no value of it is worked out.
 */
function namesElement(model: Model, el: ElementRecord, unit: string): Diagnostic | undefined {
  const own = ownUnitWritten(unit);
  if (own !== undefined) {
    return {
      id: `unknown-unit#${el.id} ${unit}`,
      ruleId: 'unknown-unit',
      severity: 'info',
      message: `${label(model, el)}: \`[${own}]\` names a unit this model declares itself, and this tool holds another unit under that name. It does not read the model's own conversion, so the value is compared with no other unit.`,
      elementId: el.id,
    };
  }
  const known = (n: string): boolean => resolveFullName(model, n, el.id) !== undefined || (model.hasLibrary && findLibraryType(model, n.replace(/'/g, '')) !== undefined);
  // A lone unit is held without the quotes it was written in (`5 ['%']`, `3 ['pound-force per square inch (psi)']`), so each
  // step gets them back; it is asked whole first, as its name may hold a `/`, then the factors of a product or a quotient.
  const quoted = (n: string): string => n.split('::').map((s) => (/^(?:'.*'|[\p{L}_°][\p{L}\p{N}_°]*)$/u.test(s.trim()) ? s.trim() : `'${s.trim()}'`)).join('::');
  const factors = (unit.match(/'(?:[^'\\]|\\.)+'(?:::'(?:[^'\\]|\\.)+')*|[^*/^·⋅(),]+/g) ?? []).map((f) => f.trim()).filter((f) => f !== '' && !/^[-+]?\d+(?:\.\d+)?$/.test(f));
  if (!known(quoted(unit)) && (factors.length === 0 || !factors.every((f) => known(quoted(f))))) return undefined;
  return {
    id: `unknown-unit#${el.id} ${unit}`,
    ruleId: 'unknown-unit',
    severity: 'info',
    message: `${label(model, el)}: \`[${unit}]\` names an element of the model or the library that this tool holds no conversion for, so the value takes part in no calculation.`,
    elementId: el.id,
  };
}

/**
 * A value whose `[unit]` the registry cannot resolve.
 *
 * `dimensional-consistency` skips a feature whose unit dimension is unknown, so
 * an unregistered unit — `[Wh]` before it was added, `[furlong]`, a typo — was
 * SILENTLY exempt from every check, and the unit-aware evaluator then treated
 * the value as a bare number in arithmetic. Say so instead.
 *
 * A unit written INSIDE an expression — a constraint body
 * (`{ m <= 25 [furlong] }`), a transition guard, an expression value — is the
 * spec's `'['` operator; KerML's textual grammar (note 2 on BracketExpression)
 * asks a tool to warn when it is used with no concrete definition, which is
 * what an unregistered unit is here. Those texts are scanned too.
 */
const unknownUnit: ValidationRule = {
  id: 'unknown-unit',
  description: "A value, expression or guard carries a unit symbol the unit registry does not know.",
  severity: 'warning',
  run(asWritten) {
    const model = ownUnitsPutIn(asWritten);
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      const reported = new Set<string>();
      const facets = dimensionalFacets(model, el.id);
      if (facets.unit && !facets.unitDimension) {
        reported.add(facets.unit);
        const held = namesElement(model, el, facets.unit);
        if (held) out.push(held);
        else out.push(
          mk(
            `${label(model, el)} has value unit "${facets.unit}", which the unit registry does not know; no dimensional check or conversion can be applied to it.`,
            el.id,
          ),
        );
      }
      // Expression texts: the constraint/guard bodies, and a value that is an
      // expression rather than a literal (a literal's unit is `facets.unit`).
      const texts: string[] = [];
      const expression = asString(el.attrs.expression);
      if (expression) texts.push(expression);
      const guard = asString(el.attrs.guard);
      if (guard) texts.push(guard);
      // A quoted string value is text, and its brackets are text too
      // (`"see table [3]"`, `"R-UAV-001 [rev A]"`): never a unit reference.
      const value = asString(el.attrs.value)?.trim();
      const isStringLiteral =
        value !== undefined && isString(value);
      if (
        value &&
        !isStringLiteral &&
        !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s*(?:\[[^\]]*\])?$/.test(value)
      ) {
        texts.push(value);
      }
      for (const text of texts) {
        for (const unit of unitRefsIn(text)) {
          if (reported.has(unit) || resolveUnitRef(unit)) continue;
          reported.add(unit);
          const held = namesElement(model, el, unit);
          if (held) out.push(held);
          else out.push(
            mk(
              `${label(model, el)} uses unit "[${unit}]" in its expression, which the unit registry does not know; the expression cannot be evaluated.`,
              el.id,
            ),
          );
        }
      }
    }
    return out;
  },
};

/**
 * (17) An expression-valued feature whose DERIVED dimension disagrees with its
 * declared type: a `Real` computed from dimensioned quantities (the hand-rolled
 * conversion `… / cruisePower * 60.0`, which derives to seconds while the author
 * means minutes), or an ISQ kind whose derivation has another dimension. Such
 * a feature is excluded from unit-aware constraint evaluation — a constraint
 * that reads it answers unknown — and this rule is the reason the author sees.
 * A LITERAL with a unit of the wrong dimension is `dimensional-consistency`'s.
 */
const derivedDimensionMismatch: ValidationRule = {
  id: 'derived-dimension-mismatch',
  description: "An expression-valued feature's derived dimension disagrees with its declared type.",
  severity: 'warning',
  run(asWritten) {
    const model = pathValuesNested(asWritten);
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    // One derivation cache for the whole sweep: a chain of shared derivations
    // is re-evaluated per reference path otherwise, exponentially.
    const memo: DerivationMemo = new Map();
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (typeof el.attrs.value !== 'string') continue;
      const d = dimensionClaimDetail(model, el.id, memo);
      if (d.claim !== 'mismatch' || !d.derived) continue;
      // A unit beside the value is judged by `dimensional-consistency`.
      if (dimensionalFacets(model, el.id).unitDimension) continue;
      const typeName = d.typeName ?? '?';
      const why = d.declared
        ? `the declared kind "${typeName}" is ${dimToString(d.declared)}`
        : `"${typeName}" is a pure number, not a quantity`;
      out.push(
        mk(
          `${label(model, el)} is typed "${typeName}" but its value derives to dimension ${dimToString(
            d.derived,
          )} — ${why}; it is excluded from unit-aware constraint evaluation.`,
          el.id,
        ),
      );
    }
    return atWritten(model, out);
  },
};

const dimensionalConsistency: ValidationRule = {
  id: 'dimensional-consistency',
  description: "Feature's value unit has a different physical dimension than its ISQ quantity kind.",
  severity: 'warning',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      const facets = dimensionalFacets(model, el.id);
      // `attribute :>> mass = 5 [m]` declares no kind of its own: a redefinition has the redefined feature's typing
      // (§7.6.3), so the kind is the nearest redefined feature's.
      if (facets.unitDimension && !facets.kindDimension) {
        for (const g of redefinedClosure(model, el)) {
          const k = dimensionalFacets(model, g.id);
          if (k.kindDimension) {
            facets.kindDimension = k.kindDimension;
            facets.kindName = k.kindName;
            break;
          }
        }
      }
      if (!facets.unitDimension || !facets.kindDimension) continue;
      if (dimEqual(facets.unitDimension, facets.kindDimension)) continue;
      out.push(
        mk(
          `${label(model, el)} is typed by quantity kind "${facets.kindName ?? '?'}" (${dimToString(
            facets.kindDimension,
          )}) but its value's unit "${facets.unit}" has dimension ${dimToString(facets.unitDimension)}.`,
          el.id,
        ),
      );
    }
    return out;
  },
};

/* ──────────────────────────────── registry ─────────────────────────────── */

/** The ordered list of all built-in validation rules. */
/**
 * An `import` naming something that is not present (or not visible) in the model:
 * a namespace for `import P::*;`, a member for `import P::x;`.
 *
 * Silence here is expensive for an agent: an import that resolves to nothing
 * changes what every unqualified name in the file can see, and the agent has no
 * way to discover that its import did nothing. Library imports are exempt (the
 * bundled library imports across packages that conversion may not have carried).
 */
const unresolvedImport: ValidationRule = {
  id: 'unresolved-import',
  description: 'An import names a namespace or member that is not present in the model.',
  severity: 'warning',
  run(model) {
    const diag = diagBuilder('unresolved-import', 'warning');
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      if (el.eClass !== 'NamespaceImport' && el.eClass !== 'MembershipImport') continue;
      const raw = el.attrs.importedName;
      if (typeof raw !== 'string' || raw.trim() === '') continue;
      // Strip the wildcard suffix: `Pkg::*` and `Pkg::**` both import `Pkg`.
      // Bound by the binder (target set) — or resolvable from the importing
      // namespace by the SAME rule the binder uses. A raw containment lookup is
      // NOT enough: it answered `import A::Hidden;` with `A`'s `private` member,
      // which the binder (correctly) refuses to import, so the import silently
      // did nothing after the SH1 visibility boundary landed (2026-12-07).
      if ((el.target ?? []).length > 0) continue;
      const target = raw.replace(/(?:::\*+)+\s*$/, '').trim();
      if (target === '') continue;
      if (resolveFullName(model, target, el.ownerId, { exclude: el.id, accept: (hit) => !isRelationship(hit.eClass) })) continue;
      if (findLibraryType(model, target)) continue;
      const missing = el.eClass === 'MembershipImport' ? 'no such name is loaded' : 'no such namespace is loaded';
      out.push(diag(`Unresolved import "${raw}" — ${missing}.`, el.id));
    }
    return out;
  },
};

/**
 * A note body — or a requirement statement — the notation cannot write back.
 *
 * `doc`, `comment` and `rep` bodies, and the `doc` line a requirement's
 * statement is written as, are emitted with NO escaping, and the grammar gives
 * their delimiter no escape sequence at all (see `semantics/notes.ts`, which
 * also records the one other verbatim-written string this rule does not cover).
 * A body carrying the closing delimiter used to be
 * written out verbatim: it closed the note early and the rest of the value came
 * back as DECLARATIONS — a requirement statement grew a `Satisfy` nobody wrote,
 * and the second save promoted the mis-parse into the canonical form.
 *
 * The UI write paths refuse such a value now, so this reports what reached the
 * model another way (the element-graph API, a hand-written model JSON) BEFORE a
 * save runs into it. It is an error, not a warning: the file cannot be written
 * at all while it stands.
 */
const unwritableNoteBody: ValidationRule = {
  id: 'unwritable-note-body',
  description: 'A note body (or requirement statement) contains the sequence that ends a note.',
  severity: 'error',
  run(model) {
    const mk = diagBuilder(this.id, this.severity);
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (isLibraryElement(el)) continue;
      // Exactly the attributes the serializer writes between note delimiters:
      // a `body` on the three annotation metaclasses, and a REQUIREMENT's
      // statement. `attrs.text` on anything else is never emitted as a note, so
      // reporting it would be a finding with no defect behind it.
      const key = NOTE_BODY_KINDS.has(el.eClass)
        ? 'body'
        : isRequirement(el.eClass)
          ? 'text'
          : undefined;
      if (key === undefined) continue;
      const value = el.attrs[key];
      if (isWritableNoteBody(value)) continue;
      out.push(
        mk(
          `The ${key === 'text' ? 'statement' : 'note body'} on ${label(model, el)} contains ` +
            `"${NOTE_BODY_TERMINATOR}", which would close the note it is written into and turn ` +
            `the rest of the text into declarations.`,
          el.id,
        ),
      );
    }
    return out;
  },
};

/**
 * A verdict in the file that was reached over a different model.
 *
 * WHY THIS IS A CHECKER RULE AND NOT A VERIFICATION ROW. The whole point of
 * writing evidence into a `.sysml` file is that the next person to open the
 * file sees it — and the next person to open the file runs `npm run check`,
 * not `verify`. A stale verdict that only `evidence-status` could report would
 * be a verdict that silently survived every edit made by anyone who did not
 * know the verification lane existed. So it is a warning on the ordinary path,
 * and the finding is about the FILE rather than about a requirement's truth,
 * which is why it files under `validation/` and not `verification/`.
 *
 * WHAT IT CAN AND CANNOT SAY, stated on every finding rather than assumed. For
 * a record with no proof scope the comparison is a digest over the whole user
 * model, so the rule knows THAT something moved and can never know WHAT: it
 * never saw the earlier model, only its hash. Naming a slice is the honest half
 * of the answer — these are the elements a reader has to re-read before
 * believing the record again — and the message says the other half out loud
 * instead of implying an attribution it cannot make.
 *
 * AND FOR A RECORD THAT SAYS WHAT ITS PROOF STOOD ON, THE COMPARISON IS SCOPED
 * TO THAT (§3.3b). An `--engine smt` record carries the axioms its read-closure
 * reached, a digest over the axiom set the consistency check ran over, a digest
 * over its own premises and one over the clause itself; with the clause's own
 * key digest, which every record has always carried, that is the whole of what
 * the proof stood on. An edit that moves none of them could not have changed
 * the answer, and reporting it would train a reader to re-run `verify` after
 * every unrelated edit until they stopped reading the warning at all — measured
 * on `examples/uav-isr.sysml`, eight of nineteen edits move the whole-model
 * digest and nothing any proof in the file reads. What the scope does NOT
 * license is the word `current`: this rule says nothing where the scope did not
 * move, and the sentence that says why is published per record in
 * `check --json` (see `evidenceScopeCensus`), scoped in its own words.
 *
 * IT IS NOT THE SAME QUESTION `evidence-status` ANSWERS, and the two are meant
 * to differ. That command reports whether the record was taken over THIS model —
 * a fact about the file, which any edit changes — and this rule reports whether
 * the edit could have reached the proof. A reader who sees `stale` there and
 * silence here has been told both, and the census sentence is where the second
 * one is written down.
 *
 * Nothing is computed unless a carrier exists: the digest costs a canonical
 * serialisation of the user model and the scope costs the obligation worklist,
 * and every check of every file that has never heard of evidence must pay for
 * neither. The worklist is built at most once per file, and only when some
 * record carries a scope.
 */
/** How many slice members one finding names before it starts counting them. */
const SLICE_NAMES = 8;

const staleEvidence: ValidationRule = {
  id: 'stale-evidence',
  description: 'An attached evidence record was recorded over a different version of this model.',
  severity: 'warning',
  run(model) {
    const holders = evidenceHolders(model).filter((h) => h.records.length > 0);
    if (holders.length === 0) return [];
    const diag = diagBuilder(this.id, this.severity);
    const current = modelVersionOf(model).graph;
    // The worklist, built AT MOST ONCE for the whole file and only when some
    // record carries a proof scope. A file whose records were written by
    // `--engine literal`, or by a build older than the scope field, never pays
    // for it — and neither does a file with no evidence, which returned above.
    let rows: readonly Obligation[] | undefined;
    const worklist = (): readonly Obligation[] => (rows ??= askedWorklist(model));
    const out: Diagnostic[] = [];
    for (const holder of holders) {
      // ONE RECORD PER OBLIGATION, and only the live one. A requirement may
      // state several obligations, and `attachEvidence` appends rather than
      // overwrites, so the carriers under it are a history: the last record for
      // each obligation is the live claim and the ones before it are what the
      // file keeps on purpose. Reporting the history would turn one stale
      // verdict into five; reporting only the last carrier in file order would
      // miss a stale obligation whose clause happened to be written first.
      const live = liveEvidence(holder.records);
      // THE COMPARISON IS PER RECORD AND SCOPED WHERE THE RECORD SAYS WHAT ITS
      // PROOF STOOD ON. A record written by `--engine smt` carries the axioms
      // its read-closure reached, a digest over the axiom set the consistency
      // check ran over, a digest over its own premises and one over the clause
      // itself; an edit that moves none of them cannot have changed this
      // proof's answer, and reporting it would train a reader to re-run
      // `verify` after every unrelated edit until they stopped reading the
      // warning at all. A record with no scope keeps the whole-model reading it
      // was written under — see {@link scopedStaleness}.
      const readings = live.map((r) => ({
        record: r,
        reading: scopedStaleness(r, model, {
          graph: current,
          ...(r.proofScope !== undefined ? { rows: worklist() } : {}),
        }),
      }));
      const hit = readings.find(({ reading }) => reading.stale);
      if (hit === undefined) continue;
      const last: EvidenceRecord = hit.record;
      const reading: ScopedStaleness = hit.reading;
      const slice = impactClosure(model, holder.id, EVIDENCE_SLICE_DEPTH).impacted.map(
        (i) => i.element.qualifiedName || i.element.id,
      );
      // NAMED, not counted. A reader told "3 elements changed" has been told
      // nothing they can act on; the point of the slice is that it is the list
      // of declarations to re-read, so the message carries the list. Long ones
      // are truncated rather than dropped, because a diagnostic that wraps for
      // forty lines is a diagnostic nobody finishes.
      const named =
        slice.length === 0
          ? 'nothing else in this model reaches it'
          : slice.slice(0, SLICE_NAMES).join(', ') +
            (slice.length > SLICE_NAMES ? `, \u2026 and ${slice.length - SLICE_NAMES} more` : '');
      // THREE MESSAGES, because there are three different answers. A record
      // whose scope was recomputed is told WHAT moved and that the comparison
      // was narrow. A record that carries a scope this model has no row to
      // recompute it against is told that, in the sentence
      // {@link scopedStaleness} already wrote for it — printing the narrow
      // tail there would claim a narrowing that did not happen. And a record
      // with no scope keeps, verbatim, the whole-model sentence it was written
      // under.
      const opening =
        `Evidence on ${holder.qualifiedName} was recorded over ${last.modelVersion.graph}; ` +
        `this model is ${current}. The claim \`${last.claim}\``;
      const reread = `Re-read this requirement\u2019s slice \u2014 ${named} \u2014 then re-run`;
      out.push(
        diag(
          reading.scoped && reading.matched
            ? `${opening} no longer stands: ${reading.sentence}. ${reread} ` +
              '`verify --record` and `evidence-attach`. The comparison is scoped to what ' +
              'this proof stood on, so an edit elsewhere in the file is not reported here.'
            : reading.scoped
              ? `${opening} no longer stands on the model it was reached over: ` +
                `${reading.sentence}. ${reread} \`verify --record\` and \`evidence-attach\`.`
              : `${opening} no longer stands on the model ` +
                `it was reached over. ${reread} ` +
                '`verify --record` and `evidence-attach`; the digest is over the whole model, so this ' +
                'tool cannot say which of them moved.',
          holder.id,
        ),
      );
    }
    return out;
  },
};

/**
 * The words of a requirement changed after evidence was recorded for it.
 *
 * A rule of its own and never `stale-evidence`: what was shown is about the clause, and no sentence can change it. What may
 * have been lost is that the clause says what the sentence says ("no more than 25 kg" edited to 15 over `<= 25.0`), and
 * that is for a person to judge. A record that does not say what the words were is not reported.
 */
const requirementReworded: ValidationRule = {
  id: 'requirement-reworded',
  description: 'The words of a requirement changed after evidence was recorded about its clause.',
  severity: 'warning',
  run(model) {
    const diag = diagBuilder(this.id, this.severity);
    // Built once, and only where the words of some record have changed.
    let rows: readonly Obligation[] | undefined;
    const worklist = (): readonly Obligation[] => (rows ??= askedWorklist(model));
    return evidenceHolders(model).flatMap((holder) => {
      const records = reworded(model, holder, worklist);
      if (records.length === 0) return [];
      const about = [...new Set(records.map((r) => `\`${collapsedText(String(r.obligation?.expression ?? ''))}\` (\`${r.claim}\`)`))];
      const named = about.slice(0, 3).join(', ') + (about.length > 3 ? ` and ${about.length - 3} more` : '');
      return [
        diag(
          `The words of ${holder.qualifiedName} changed after evidence was recorded about its clause: ${named}. ` +
            'The evidence is about the clause, so the new words do not change it. Check that the clause still says what the words say.',
          holder.id,
        ),
      ];
    });
  },
};

/* ───────────────── variability (SysML v2 §7.6.7, §8.4.2.3) ───────────────── */

/** True for a Definition or Usage metaclass (the only members §8.4.2.3 speaks of). */
const isDefOrUsage = (eClass: string): boolean =>
  eClass.endsWith('Definition') || eClass.endsWith('Usage');

/** The variants a variation owns (usages) or the members it wrongly owns, by element. An annotation (`@Rationale { … }`) is none: a variation has no owned FEATURE membership (validateUsageVariationOwnedFeatureMembership), and what annotates it is not one. */
function variationMembers(model: Model, v: ElementRecord): ElementRecord[] {
  return model.children(v.id).filter((c) => !isLibraryElement(c) && isDefOrUsage(c.eClass) && c.eClass !== 'MetadataUsage');
}

function variationBuilder(
  id: string,
  description: string,
  check: (
    model: Model,
    el: ElementRecord,
    mk: ReturnType<typeof diagBuilder>,
    out: Diagnostic[],
  ) => void,
  severity: Severity = 'error',
): ValidationRule {
  return {
    id,
    description,
    severity,
    run(model) {
      const mk = diagBuilder(this.id, this.severity);
      const out: Diagnostic[] = [];
      for (const el of model.userAll()) {
        if (isLibraryElement(el)) continue;
        check(model, el, mk, out);
      }
      return out;
    },
  };
}

const variationVariantOutside = variationBuilder(
  'variation-variant-outside',
  'A variant usage is declared outside a variation.',
  (model, el, mk, out) => {
    if (el.attrs.isVariant !== true) return;
    const owner = el.ownerId !== null ? model.get(el.ownerId) : undefined;
    if (owner && owner.attrs.isVariation === true) return;
    out.push(
      mk(
        `${label(model, el)} is declared \`variant\` but is not inside a variation — SysML v2 §7.6.7: ` +
          '"Variant usages may only be declared within a variation."',
        el.id,
      ),
    );
  },
);

const variationMemberNotVariant = variationBuilder(
  'variation-member-not-variant',
  'A member of a variation is not a variant usage.',
  (model, el, mk, out) => {
    if (el.attrs.isVariation !== true || el.eClass.startsWith('Enumeration')) return;
    for (const m of variationMembers(model, el)) {
      if (m.attrs.isVariant === true) continue;
      out.push(
        mk(
          `${label(model, m)} is a member of the variation ${label(model, el)} but is not a variant — ` +
            'SysML v2 §8.4.2.3 (validateDefinitionVariationMembership / validateUsageVariationMembership): ' +
            'all the ownedMembers of a variation must be variant usages.',
          m.id,
        ),
      );
    }
    // `alias A for a;` in a variation: a membership that is not a variant membership (§8.3.6.3 Usage::variantMembership,
    // "If isVariation = true, then this must be all memberships of the Usage"; Definition likewise).
    for (const m of model.children(el.id)) {
      if (m.eClass !== 'Membership' || m.attrs.isLibrary === true) continue;
      out.push(
        mk(
          `The alias ${m.declaredName ?? label(model, m)} is a membership of the variation ${label(model, el)} but not a variant membership — ` +
            'SysML v2 §8.3.6.3 (variantMembership): "If isVariation = true, then this must be all memberships". Declare the alias outside the variation.',
          el.id,
        ),
      );
    }
  },
);

const variationSpecializesVariation = variationBuilder(
  'variation-specializes-variation',
  'A variation specializes another variation.',
  (model, el, mk, out) => {
    if (el.attrs.isVariation !== true) return;
    for (const rel of model.children(el.id)) {
      // A variation USAGE may be TYPED by a variation definition (Annex A.12:
      // `variation part transmission : TransmissionChoices;`), so typing is not
      // read as specialization here; subclassification and subsetting are.
      if (rel.eClass !== 'Subclassification' && rel.eClass !== 'Subsetting') continue;
      for (const t of rel.target ?? []) {
        const target = model.get(t);
        if (!target || target.attrs.isVariation !== true) continue;
        out.push(
          mk(
            `${label(model, el)} is a variation that specializes the variation ${label(model, target)} — ` +
              'SysML v2 §8.4.2.3: "it is not valid for a variation to specialize another variation".',
            el.id,
          ),
        );
      }
    }
  },
);

const variationVariantKind = variationBuilder(
  'variation-variant-kind',
  'A variant usage has a kind inconsistent with its owning variation.',
  (model, el, mk, out) => {
    if (el.attrs.isVariation !== true || el.eClass.startsWith('Enumeration')) return;
    // `variation roof : Roof { variant part …; }` is written with no kind keyword, so its kind is what its type says, if any.
    const typed = el.eClass === 'ReferenceUsage' ? generalizationsOf(model, el.id).find((g) => g.eClass.endsWith('Definition') && !isLibraryElement(g)) : undefined;
    if (el.eClass === 'ReferenceUsage' && typed === undefined) return;
    const kind = (typed ?? el).eClass;
    const expected = kind.endsWith('Definition') ? kind.slice(0, -'Definition'.length) + 'Usage' : kind;
    for (const m of variationMembers(model, el)) {
      // A variant that names a separately declared usage carries no kind keyword
      // (a ReferenceUsage): §7.6.7 leaves its kind to that usage.
      if (m.attrs.isVariant !== true || m.eClass === 'ReferenceUsage' || !m.eClass.endsWith('Usage')) continue;
      if (isKindOf(m.eClass, expected) || isKindOf(expected, m.eClass)) continue;
      out.push(
        mk(
          `${label(model, m)} is a variant ${m.eClass} in the variation ${label(model, el)} (${el.eClass}) — ` +
            'SysML v2 §7.6.7: "The kind of a variant usage must be consistent with the kind of its owning variation."',
          m.id,
        ),
      );
    }
  },
);

/**
 * Variability spec fences, all warnings (the model is read; the author is told it departs from the spec).
 * SysML v2 part1 §7.6.7 (l.3490): "A variation is always abstract, so the abstract keyword is not used on a
 * variation." §7.8.2 (l.3789): "An enumeration definition is always considered to be a variation ... The keywords
 * abstract and variation may not be used with an enumeration definition. The declaration of an enumeration usage as
 * an enumerated value ... may not include the keyword variant". §8.4.2.3 validateUsageVariationSpecialization
 * (l.17205-17215): "A variation Usage may not specialize any variation Definition or Usage" - typing is a
 * specialization, so `variation part e : VarDef` is fenced although Annex A.12 writes it (the annex example
 * contradicts the normative text; the user ruled the normative text). §8.4.2.3 checkUsageVariationDefinition-
 * Specialization / checkUsageVariationUsageSpecialization (l.16938-16950): a variant specializes its variation.
 */
const variationAbstractKeyword = variationBuilder(
  'variation-abstract-keyword',
  'The `abstract` keyword is written on a variation.',
  (model, el, mk, out) => {
    if (el.attrs.isVariation !== true || el.attrs.isAbstract !== true || el.eClass.startsWith('Enumeration')) return;
    out.push(
      mk(
        `${label(model, el)} is declared both \`abstract\` and \`variation\` — SysML v2 §7.6.7: ` +
          '"A variation is always abstract, so the abstract keyword is not used on a variation."',
        el.id,
      ),
    );
  },
  'warning',
);

const variationEnumKeyword = variationBuilder(
  'variation-enum-keyword',
  'A variation, abstract or variant keyword is written on an enumeration.',
  (model, el, mk, out) => {
    const bad =
      el.eClass === 'EnumerationDefinition'
        ? (['abstract', 'variation'] as const).filter((k) => el.attrs[k === 'abstract' ? 'isAbstract' : 'isVariation'] === true)
        : el.eClass === 'EnumerationUsage' && el.attrs.isVariant === true && el.ownerId !== null && model.get(el.ownerId)?.eClass === 'EnumerationDefinition'
          ? (['variant'] as const)
          : [];
    // §7.6.1: "Variation can apply to any kind of definition or usage in the model (except for enumeration, see 7.8)".
    // An enumeration usage written `variation` is outside that, although the variability analysis still reads it.
    if (el.eClass === 'EnumerationUsage' && el.attrs.isVariation === true) {
      out.push(
        mk(
          `${label(model, el)} is an enumeration usage written with \`variation\` — SysML v2 §7.6.1: "Variation can ` +
            'apply to any kind of definition or usage in the model (except for enumeration, see 7.8)"; the enumeration ' +
            'definition that types it is already the variation, and its enumerated values are the variants. The ' +
            'variability analysis still reads the point, so its family is a reading of a declaration the spec excludes.',
          el.id,
        ),
      );
      return;
    }
    if (bad.length === 0) return;
    out.push(
      mk(
        `${label(model, el)} is an enumeration written with \`${bad.join('`, `')}\` — SysML v2 §7.8.2: "An enumeration ` +
          'definition is always considered to be a variation and its enumerated values are its variants. The keywords ' +
          'abstract and variation may not be used with an enumeration definition", and an enumerated value may not ' +
          'include the keyword variant.',
        el.id,
      ),
    );
  },
  'warning',
);

/** The types a variation is declared against: its direct generals (definition) or declared type (usage); undefined when any is unresolved. */
function variationBaseTypes(model: Model, v: ElementRecord): ElementId[] | undefined {
  if (v.attrs.specializes !== undefined || v.attrs.typeRef !== undefined || v.attrs.type !== undefined) {
    // Textual residue only counts when it did not resolve to a relationship.
    if (declaredTypeElementId(model, v.id) === undefined && model.relationshipsFrom(v.id).length === 0) return undefined;
  }
  const out: ElementId[] = [];
  for (const r of model.relationshipsFrom(v.id)) {
    if (r.eClass !== 'Subclassification' && r.eClass !== 'FeatureTyping' && r.eClass !== 'Subsetting') continue;
    const t = r.target?.[0];
    if (t === undefined || !model.has(t)) return undefined;
    out.push(t);
  }
  return out;
}

const variationVariantNotSpecializing = variationBuilder(
  'variation-variant-not-specializing',
  'A variant does not specialize the type of its variation.',
  (model, el, mk, out) => {
    if (el.attrs.isVariation !== true || el.eClass.startsWith('Enumeration')) return;
    const bases = variationBaseTypes(model, el);
    if (bases === undefined || bases.length === 0) return;
    for (const m of variationMembers(model, el)) {
      if (m.attrs.isVariant !== true || m.eClass === 'ReferenceUsage' || !m.eClass.endsWith('Usage')) continue;
      const t = declaredTypeElementId(model, m.id);
      if (t === undefined) continue;
      if (bases.some((b) => conforms(model, t, b) || specialisesImplied(model, t, b))) continue;
      out.push(
        mk(
          `${label(model, m)} is a variant of ${label(model, el)}, and its type ${label(model, model.require(t))} does not ` +
            'specialize what the variation does. A variant specializes its variation without saying so (SysML v2 §8.4.2.3), so ' +
            'what is chosen is both: legal, and rarely meant where the type was to say it.',
          m.id,
        ),
      );
    }
  },
  'warning',
);

const variationUsageTypedByVariation = variationBuilder(
  'variation-usage-typed-by-variation',
  'A variation usage is typed by a variation definition.',
  (model, el, mk, out) => {
    if (el.attrs.isVariation !== true || !el.eClass.endsWith('Usage') || el.eClass.startsWith('Enumeration')) return;
    // Every way a usage specializes another feature or type: typing, subsetting, reference subsetting, redefinition.
    // A `variant X;` reference form is a reference subsetting that names the variant, not a specialization to fence.
    for (const rel of model.relationshipsFrom(el.id)) {
      if (rel.eClass !== 'FeatureTyping' && rel.eClass !== 'Subsetting' && rel.eClass !== 'Redefinition' && !(rel.eClass === 'ReferenceSubsetting' && el.attrs.isVariant !== true)) continue;
      const target = rel.target?.[0] !== undefined ? model.get(rel.target[0]) : undefined;
      if (!target || target.attrs.isVariation !== true || isLibraryElement(target)) continue;
      const how = rel.eClass === 'FeatureTyping' ? 'typed by' : rel.eClass === 'Redefinition' ? 'redefining' : 'subsetting';
      out.push(
        mk(
          `${label(model, el)} is a variation usage ${how} the variation ${target.eClass.endsWith('Usage') ? 'usage' : 'definition'} ${label(model, target)} — ` +
            'SysML v2 §8.4.2.3 validateUsageVariationSpecialization: "A variation Usage may not specialize any variation ' +
            'Definition or Usage". Annex A.12 writes this form but contradicts the normative text; Sysprose follows the ' +
            'normative text.',
          el.id,
        ),
      );
    }
  },
  'warning',
);

export const RULES: ValidationRule[] = [
  duplicateName,
  unresolvedImport,
  blankName,
  danglingEndpoint,
  unresolvedTypeRef,
  portDirection,
  splitDeclaration,
  connectionCompatibility,
  malformedMultiplicity,
  connectorEndpoints,
  requirementSubject,
  redefinitionTarget,
  containmentCycle,
  specializationCycle,
  orphanRelationship,
  featureTypingNonType,
  connectorEndNotFeature,
  valueTypeMismatch,
  redefinitionOwnSibling,
  redefinitionConformance,
  constraintViolation,
  targetBySpecialisation,
  constraintByInstance,
  dimensionalConsistency,
  unknownUnit,
  derivedDimensionMismatch,
  unwritableNoteBody,
  staleEvidence,
  transitionInParallelState,
  variationVariantOutside,
  variationMemberNotVariant,
  variationSpecializesVariation,
  variationVariantKind,
  variationAbstractKeyword,
  variationEnumKeyword,
  variationVariantNotSpecializing,
  variationUsageTypedByVariation,
  interfaceEndConformance,
  flowEndCompatibility,
  portTyping,
  connectorTypingKind,
  interfaceEndNotPort,
  flowDefinitionConformance,
  flowDefinitionUnread,
  connectionDefinitionEnds,
  messageNonOccurrence,
  definitionUsagePrefix,
  enumerationMembers,
  specializationTargetKind,
  inheritedNameConflict,
  assignmentToConstant,
  modifierNotRead,
  constraintValueNotRead,
  settingNotRead,
  libraryNameNotImported,
  importVisibility,
  nonuniqueOverUnique,
  valueTypeNotFound,
  triggerNotDeclared,
  valueNameUnresolved,
  featureNotAccessible,
  sendPayloadIsType,
  successionNonOccurrence,
  usageTypingKind,
  uniqueValueRepeated,
  exchangeAllocation,
  exchangeUnallocated,
  functionPortAllocation,
  multiplicityConformance,
  bindingConformance,
  connectorEndMultiplicity,
  crossSubsettingCrossedFeature,
  subsetTypeConformance,
  disjointSumExceeds,
  enumValueNotMember,
  valueMultiplicityMismatch,
  specializationKindIncompatible,
  unresolvedValueChain,
  redefinitionNotInherited,
  stateActionDuplicate,
  acceptPayloadUnresolved,
  guardNotBoolean,
  individualConformance,
  timesliceSnapshotPlacement,
  referentialFeatures,
  requirementReworded,
  nameLooksAlike,
  satisfySubjectType,
  numberNotKept,
  oneSubject,
  satisfiesNoRequirement,
];

/** Rule lookup by id. */
export const RULES_BY_ID: ReadonlyMap<string, ValidationRule> = new Map(
  RULES.map((r) => [r.id, r]),
);

/** All rule ids (stable order). */
export const RULE_IDS: string[] = RULES.map((r) => r.id);
