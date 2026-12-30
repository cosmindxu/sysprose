/**
 * Inbound request-body schemas for the REST / OMG API (finding H1).
 *
 * Every mutating handler used to `as`-cast `req.body` with no runtime check, so a
 * client (or a fuzzer) sending a non-object body or a wrong-typed field could
 * drive type-confusion crashes or malformed-state writes. These `ajv` validators
 * reject such bodies up front; the handler then returns `400 Bad Request`.
 *
 * The schemas are ADDITIVE: they do not require fields (each handler keeps its
 * own "missing required field ⇒ 405/handler-specific" behaviour) — they only
 * assert that a body, WHEN PRESENT, is an object with correctly-typed fields.
 */
import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';

let _ajv: Ajv | undefined;
function ajv(): Ajv {
  return _ajv ?? (_ajv = new Ajv({ allErrors: true, allowUnionTypes: true }));
}

/** `{ name?: string }` — project create / rename. */
const projectBody = {
  type: 'object',
  properties: { name: { type: 'string' } },
  additionalProperties: false,
} as const;

/** `{ name?, fromCommit?, fromCommitId? }` — branch create. */
const branchBody = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    fromCommit: { type: 'string' },
    fromCommitId: { type: 'string' },
  },
  additionalProperties: false,
} as const;

/** `{ name?, commit?, commitId? }` — tag create. */
const tagBody = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    commit: { type: 'string' },
    commitId: { type: 'string' },
  },
  additionalProperties: false,
} as const;

/** `{ source?, target?, sourceBranch?, targetBranch?, strategy? }` — merge. */
const mergeBody = {
  type: 'object',
  properties: {
    source: { type: 'string' },
    target: { type: 'string' },
    sourceBranch: { type: 'string' },
    targetBranch: { type: 'string' },
    strategy: { type: 'string', enum: ['ours', 'theirs', 'manual'] },
  },
  additionalProperties: false,
} as const;

/** What the reader of the notation writes on an element as text; an attribute not named here is taken as it comes. */
export const TEXT_ATTRIBUTES = [
  'actionEnd', 'actionKind', 'actionTarget', 'aliasFor', 'body', 'chain', 'collection', 'condition', 'crossForm', 'declares', 'definedBy', 'direction', 'effect',
  'endCrossMult', 'expression', 'featureRole', 'firstVisibility', 'guard', 'ifBranch', 'importedName', 'keptStatement', 'language', 'locale', 'loopKind', 'loopVar',
  'loopVarType', 'multiplicity', 'ofPayload', 'payload', 'payloadMult', 'payloadName', 'payloadValue', 'referent', 'reqId', 'requirementRole', 'sourceByEnd',
  'sourceChain', 'sourceCrossMult', 'sourceEndName', 'sourceRef', 'stateBareName', 'stateSubaction', 'succession', 'targetByEnd', 'targetChain', 'targetCrossMult',
  'targetEndName', 'targetRef', 'text', 'timeTrigger', 'trigger', 'type', 'typeRef', 'unit', 'unparsedText', 'until', 'valueText', 'via', 'viewRendering', 'visibility',
  'waitsFor',
] as const;

/** What it writes as a list of texts. */
export const TEXT_LIST_ATTRIBUTES = ['about', 'alsoOf', 'alsoTyped', 'clients', 'filters', 'loneFirsts', 'metadata', 'modifiers', 'redefines', 'references', 'specializes', 'suppliers'] as const;

const text = { type: 'string' } as const;
/** `null` is how JSON says "none". */
const textOrNone = { type: ['string', 'null'] } as const;
const endpoints = { type: 'array', items: { type: ['string', 'object'], required: ['@id'], properties: { '@id': text } } } as const;

/** An element of a commit: what is text in the model is text here, for what reads the model takes it for one. */
const elementBody = {
  type: 'object',
  properties: {
    '@type': text,
    identifier: text,
    declaredName: textOrNone,
    declaredShortName: textOrNone,
    ownerId: textOrNone,
    owner: { type: ['object', 'null'], required: ['@id'], properties: { '@id': text } },
    // A scalar here would crash `refIds` (finding H1).
    source: endpoints,
    target: endpoints,
    attrs: {
      type: 'object',
      properties: {
        ...Object.fromEntries(TEXT_ATTRIBUTES.map((k) => [k, textOrNone])),
        ...Object.fromEntries(TEXT_LIST_ATTRIBUTES.map((k) => [k, { type: ['array', 'null'], items: text }])),
        value: { type: ['string', 'number', 'boolean', 'null'] },
      },
    },
  },
};

/**
 * Commit request: `{ branch?, baseCommit?, description?, changes? }`. `changes`
 * is the load-bearing part — each entry must be an object carrying an
 * `operation` string, so a malformed change array is rejected before
 * `applyChange` runs. Extra OMG transport fields are tolerated.
 */
const commitBody = {
  type: 'object',
  properties: {
    branch: { type: 'string' },
    branchId: { type: 'string' },
    baseCommit: { type: 'string' },
    baseCommitId: { type: 'string' },
    description: { type: 'string' },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: ['create', 'update', 'delete'] },
          identifier: { type: 'string' },
          element: elementBody,
        },
        required: ['operation'],
      },
    },
  },
  additionalProperties: true,
};

/**
 * Stored-query body: `{ name?, query?, … }`. The query itself has a rich,
 * recursively-typed shape validated downstream by the query engine (and the
 * ReDoS-safe `matches` matcher); here we only assert an object body with a
 * string `name`, tolerating the query fields.
 */
const queryBody = {
  type: 'object',
  properties: { name: { type: 'string' } },
  additionalProperties: true,
} as const;

export type RequestBodyKind =
  | 'project'
  | 'branch'
  | 'tag'
  | 'merge'
  | 'commit'
  | 'query';

let _validators: Record<RequestBodyKind, ValidateFunction> | undefined;

function validators(): Record<RequestBodyKind, ValidateFunction> {
  if (!_validators) {
    const a = ajv();
    _validators = {
      project: a.compile(projectBody),
      branch: a.compile(branchBody),
      tag: a.compile(tagBody),
      merge: a.compile(mergeBody),
      commit: a.compile(commitBody),
      query: a.compile(queryBody),
    };
  }
  return _validators;
}

/** Compact, human-readable rendering of an ajv error. */
function fmtError(e: ErrorObject): string {
  const path = e.instancePath || '(body)';
  return `${path} ${e.message ?? 'is invalid'}`.trim();
}

/**
 * Validate a request body against the named schema. Returns `null` when the
 * body is absent (undefined/null — the handler decides what to do) or valid;
 * otherwise a list of human-readable error strings.
 */
export function validateRequestBody(kind: RequestBodyKind, body: unknown): string[] | null {
  if (body === undefined || body === null) return null;
  const validate = validators()[kind];
  if (validate(body)) return null;
  return (validate.errors ?? []).map(fmtError);
}

/** How deep a body may be nested: far more than any request needs, and far less than what walks one can follow. */
const MAX_NESTING = 500;

/** Whether `body` is nested deeper than that. It is walked level by level, so its depth is no matter here. */
export function nestedTooDeep(body: unknown): boolean {
  let level = [body];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MAX_NESTING) return true;
    const below: unknown[] = [];
    for (const v of level) if (typeof v === 'object' && v !== null) for (const w of Object.values(v)) if (typeof w === 'object' && w !== null) below.push(w);
    level = below;
  }
  return false;
}
