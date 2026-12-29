/**
 * Representative OSLC PSM facade for the SysML v2 API & Services.
 *
 * The OMG API & Services spec binds its Platform-Independent Model to TWO
 * Platform-Specific Models: the REST/HTTP PSM (see {@link SysmlApiServer}) and
 * an **OSLC** (Open Services for Lifecycle Collaboration) linked-data PSM,
 * mirrored as the OASIS "OSLC Systems Modeling Language v2.0" specification
 * (docs/02-omg-standard-reference.md §5.1; docs/LICENSES.md).
 *
 * This file implements a **representative subset** of that OSLC PSM, authored
 * originally from the OSLC Core / OMG specifications (no third-party code
 * copied). It surfaces the four load-bearing OSLC constructs over the same
 * in-memory model the REST facade uses:
 *
 *   - `GET /oslc/catalog`        → an **oslc:ServiceProviderCatalog**.
 *   - `GET /oslc/services`       → an **oslc:ServiceProvider** advertising a
 *                                  query capability + creation factory.
 *   - `GET /oslc/query?oslc.where=…&oslc.select=…`
 *                                → a **Query capability**: a minimal `oslc.where`
 *                                  parser maps to our {@link Query} and returns
 *                                  an `oslc:ResponseInfo` with `rdfs:member`s.
 *   - `GET /oslc/elements/:id`   → a **JSON-LD** representation of one element
 *                                  with an `@context` (oslc/rdf/rdfs/dcterms/
 *                                  sysml prefixes), `rdf:type`,
 *                                  `dcterms:identifier`/`dcterms:title` and
 *                                  `sysml:ownedRelationship` links.
 *
 * All responses are JSON-LD-shaped plain objects; a real OSLC server would
 * content-negotiate RDF/Turtle from the same graph.
 */

import type { ElementRecord, Model } from '@core/index';
import { DIRECT_SUPERTYPES } from '@semantics/metaclasses';
import { ModelApi } from './sdk';
import { QueryRefused } from './linear-pattern';
import { evaluateQuery, getProperty, type Constraint, type PrimitiveConstraint, type Query } from './query';

/** HTTP-shaped response from {@link OslcServer.oslcFetch}. */
export interface OslcResponse {
  status: number;
  body: unknown;
}

/** Namespace prefixes advertised in every JSON-LD `@context`. */
export const OSLC_CONTEXT = {
  oslc: 'http://open-services.net/ns/core#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  dcterms: 'http://purl.org/dc/terms/',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  // Representative SysML v2 metamodel namespace (final IRI is spec-defined).
  sysml: 'https://www.omg.org/spec/SysML/20250201/SysML#',
} as const;

const ELEMENT_BASE = '/oslc/elements/';
const SHAPE_BASE = '/oslc/shapes/';
const DIALOG_BASE = '/oslc/dialogs/';

/**
 * An OSLC linked-data facade over a single {@link Model}. Mirrors
 * {@link SysmlApiServer}'s in-process `apiFetch` style with `oslcFetch`.
 */
export class OslcServer {
  private read: ModelApi | undefined;

  /** `source`: the model, or what gives the one to answer from at each request, as a server whose head moves does. */
  constructor(private readonly source: Model | (() => Model)) {}

  get model(): Model {
    return typeof this.source === 'function' ? this.source() : this.source;
  }

  private get api(): ModelApi {
    const model = this.model;
    if (this.read?.model !== model) this.read = new ModelApi(model);
    return this.read!;
  }

  /** Route an OSLC request. `path` may carry an `oslc.*` query string. */
  oslcFetch(method: string, path: string): OslcResponse {
    if (method.toUpperCase() !== 'GET') return methodNotAllowed();
    // A second `?` belongs to a value.
    const cut = path.indexOf('?');
    const [rawPath, rawQuery] = cut < 0 ? [path, undefined] : [path.slice(0, cut), path.slice(cut + 1)];
    const seg = rawPath.split('/').filter(Boolean);

    if (seg[0] !== 'oslc') return notFound(`Unknown OSLC route: /${seg.join('/')}`);

    if (seg[1] === 'catalog' && seg.length === 2) return ok(this.catalog());
    if (seg[1] === 'services' && seg.length === 2) return ok(this.serviceProvider());
    if (seg[1] === 'query' && seg.length === 2) {
      try {
        return ok(this.query(parseQueryString(rawQuery)));
      } catch (e) {
        if (e instanceof QueryRefused) return { status: 400, body: { error: e.message } };
        throw e;
      }
    }
    if (seg[1] === 'shapes' && seg.length === 3) return this.resourceShape(seg[2]);
    if (seg[1] === 'dialogs' && seg.length === 3) return this.dialog(seg[2]);
    if (seg[1] === 'elements' && seg.length === 3) {
      const params = parseQueryString(rawQuery);
      // Compact preview: `?compact` (or an OSLC compact `Accept` mapped to it).
      if ('compact' in params) return this.compact(seg[2]);
      return this.element(seg[2]);
    }

    return notFound(`Unknown OSLC route: /${seg.join('/')}`);
  }

  /* ─────────────────────────── Discovery documents ──────────────────────── */

  private catalog(): Record<string, unknown> {
    return {
      '@context': OSLC_CONTEXT,
      '@id': '/oslc/catalog',
      '@type': 'oslc:ServiceProviderCatalog',
      'dcterms:title': 'SysML v2 Service Provider Catalog',
      'oslc:serviceProvider': [
        {
          '@id': '/oslc/services',
          '@type': 'oslc:ServiceProvider',
          'dcterms:title': 'SysML v2 Model Repository',
        },
      ],
    };
  }

  private serviceProvider(): Record<string, unknown> {
    const S = OSLC_CONTEXT.sysml;
    const dialogs = this.dialogDocs();
    return {
      '@context': OSLC_CONTEXT,
      '@id': '/oslc/services',
      '@type': 'oslc:ServiceProvider',
      'dcterms:title': 'SysML v2 Model Repository',
      'oslc:service': [
        {
          '@type': 'oslc:Service',
          'oslc:domain': { '@id': S },
          'oslc:queryCapability': [
            {
              '@type': 'oslc:QueryCapability',
              'dcterms:title': 'SysML Element Query',
              'oslc:queryBase': { '@id': '/oslc/query' },
              'oslc:resourceType': [{ '@id': `${S}Element` }],
              'oslc:resourceShape': { '@id': `${SHAPE_BASE}Element` },
            },
          ],
          'oslc:creationFactory': [
            {
              '@type': 'oslc:CreationFactory',
              'dcterms:title': 'SysML Element Creation',
              'oslc:creation': { '@id': ELEMENT_BASE },
              'oslc:resourceType': [{ '@id': `${S}Element` }],
              'oslc:resourceShape': [
                { '@id': `${SHAPE_BASE}Element` },
                { '@id': `${SHAPE_BASE}Project` },
              ],
            },
          ],
          // Delegated UI dialogs (OSLC Core "Delegated Dialogs"): embedded inline
          // and independently retrievable at `/oslc/dialogs/{creation,selection}`.
          'oslc:creationDialog': [dialogs.creation],
          'oslc:selectionDialog': [dialogs.selection],
        },
      ],
      // Resource shapes advertised at the provider level for easy discovery.
      'oslc:resourceShape': [
        { '@id': `${SHAPE_BASE}Element` },
        { '@id': `${SHAPE_BASE}Project` },
      ],
    };
  }

  /* ─────────────────────────── Resource shapes ──────────────────────────── */

  /** Return the requested {@link https://docs.oasis-open-projects.org OSLC} `oslc:ResourceShape`. */
  private resourceShape(type: string): OslcResponse {
    const shape = this.shapeDocs()[type];
    if (!shape) return notFound(`No such resource shape: ${type}`);
    return ok(shape);
  }

  /**
   * The `oslc:ResourceShape` documents for the modeler's resource types. Each
   * shape `oslc:describes` a resource type and lists its `oslc:Property`s, every
   * property carrying an `oslc:propertyDefinition`, `oslc:valueType` and
   * `oslc:occurs` cardinality (OSLC Core 3.0 "Resource Shape").
   */
  private shapeDocs(): Record<string, Record<string, unknown>> {
    const S = OSLC_CONTEXT.sysml;
    const XSD = OSLC_CONTEXT.xsd;
    const Element: Record<string, unknown> = {
      '@context': OSLC_CONTEXT,
      '@id': `${SHAPE_BASE}Element`,
      '@type': 'oslc:ResourceShape',
      'dcterms:title': 'SysML Element Resource Shape',
      'oslc:describes': { '@id': `${S}Element` },
      'oslc:property': [
        shapeProperty('identifier', 'dcterms:identifier', `${XSD}string`, 'oslc:Exactly-one', true),
        shapeProperty('title', 'dcterms:title', `${XSD}string`, 'oslc:Zero-or-one', false),
        shapeProperty('type', 'rdf:type', `${S}Element`, 'oslc:Exactly-one', true),
        shapeProperty('owner', `${S}owner`, `${S}Element`, 'oslc:Zero-or-one', false),
        shapeProperty('ownedRelationship', `${S}ownedRelationship`, `${S}Element`, 'oslc:Zero-or-many', false),
      ],
    };
    const Project: Record<string, unknown> = {
      '@context': OSLC_CONTEXT,
      '@id': `${SHAPE_BASE}Project`,
      '@type': 'oslc:ResourceShape',
      'dcterms:title': 'SysML Project Resource Shape',
      'oslc:describes': { '@id': `${S}Project` },
      'oslc:property': [
        shapeProperty('identifier', 'dcterms:identifier', `${XSD}string`, 'oslc:Exactly-one', true),
        shapeProperty('title', 'dcterms:title', `${XSD}string`, 'oslc:Exactly-one', false),
        shapeProperty('defaultBranch', `${S}defaultBranch`, `${S}Branch`, 'oslc:Exactly-one', false),
      ],
    };
    return { Element, Project };
  }

  /* ──────────────────────────── Delegated dialogs ───────────────────────── */

  /** Return the requested delegated `oslc:Dialog` (`creation` | `selection`). */
  private dialog(kind: string): OslcResponse {
    const d = this.dialogDocs()[kind];
    if (!d) return notFound(`No such dialog: ${kind}`);
    return ok(d);
  }

  /**
   * Delegated-UI dialog descriptors (OSLC Core "Delegated Dialogs"). Each is an
   * `oslc:Dialog` with an `oslc:dialog` UI URI, `oslc:hintWidth`/`oslc:hintHeight`
   * sizing hints, an `oslc:label` and the `oslc:resourceType` it operates on.
   */
  private dialogDocs(): Record<string, Record<string, unknown>> {
    const S = OSLC_CONTEXT.sysml;
    const creation: Record<string, unknown> = {
      '@context': OSLC_CONTEXT,
      '@id': `${DIALOG_BASE}creation`,
      '@type': 'oslc:Dialog',
      'dcterms:title': 'Create SysML Element',
      'oslc:label': 'New Element',
      'oslc:dialog': { '@id': `${DIALOG_BASE}creation/ui` },
      'oslc:hintWidth': '640px',
      'oslc:hintHeight': '480px',
      'oslc:resourceType': [{ '@id': `${S}Element` }],
    };
    const selection: Record<string, unknown> = {
      '@context': OSLC_CONTEXT,
      '@id': `${DIALOG_BASE}selection`,
      '@type': 'oslc:Dialog',
      'dcterms:title': 'Select SysML Element',
      'oslc:label': 'Pick Element',
      'oslc:dialog': { '@id': `${DIALOG_BASE}selection/ui` },
      'oslc:hintWidth': '600px',
      'oslc:hintHeight': '400px',
      'oslc:resourceType': [{ '@id': `${S}Element` }],
    };
    return { creation, selection };
  }

  /* ──────────────────────────── Compact preview ─────────────────────────── */

  /**
   * `oslc:Compact` preview of an element (OSLC Core "UI Preview"): a
   * `dcterms:title`, `oslc:shortTitle`, `oslc:icon` and an `oslc:smallPreview`
   * (`oslc:Preview`) pointing at the full resource.
   */
  private compact(id: string): OslcResponse {
    if (!this.model.get(id)) return notFound(`No such element: ${id}`);
    const json = this.api.toElementJSON(id)!;
    const type = String(json['@type'] ?? 'Element');
    const doc: Record<string, unknown> = {
      '@context': OSLC_CONTEXT,
      '@id': `${ELEMENT_BASE}${id}?compact`,
      '@type': 'oslc:Compact',
      'dcterms:title': json.declaredName ?? id,
      'oslc:shortTitle': json.declaredShortName ?? type,
      'oslc:icon': { '@id': `/oslc/icons/${type}.svg` },
      'oslc:iconTitle': type,
      'oslc:smallPreview': {
        '@type': 'oslc:Preview',
        'oslc:document': { '@id': `${ELEMENT_BASE}${id}` },
        'oslc:hintWidth': '320px',
        'oslc:hintHeight': '150px',
      },
    };
    return ok(doc);
  }

  /* ───────────────────────────── Query capability ───────────────────────── */

  private query(params: Record<string, string>): Record<string, unknown> {
    // Each of these would give another answer; without a word, the one given would pass for it.
    for (const p of ['oslc.searchTerms', 'oslc.orderBy']) {
      if (params[p] !== undefined) throw new QueryRefused(`${p} is not read here: ask with oslc.where, and without it`);
    }
    const model = this.model;
    const query: Query = {};
    const where = params['oslc.where'];
    if (where) {
      const constraint = parseOslcWhere(where);
      if (constraint) {
        query.constraint = constraint;
        for (const c of 'constraint' in constraint ? (constraint.constraint as PrimitiveConstraint[]) : [constraint as PrimitiveConstraint]) {
          if (!ALWAYS_THERE.has(c.property) && !model.all().some((el) => getProperty(model, el, c.property) !== undefined)) {
            throw new QueryRefused(`oslc.where: no element here has a property ${c.property}`);
          }
        }
      }
    }
    // `oslc.select` projects JSON-LD property keys (e.g. `dcterms:title`) directly.
    const select = params['oslc.select'];
    const selectKeys = select ? select.split(',').map((s) => s.trim()).filter(Boolean) : [];

    // `query` never carries a `select` here (projection happens on the JSON-LD
    // output below), so every element is a full record (finding M14).
    const found = (evaluateQuery(model, query).elements as ElementRecord[]).filter((el) => el.attrs.isLibrary !== true);
    const api = this.api;
    const members = found.map((el) => {
      const full = this.elementJsonLd(el.id, api);
      if (selectKeys.length === 0) return full;
      const projected: Record<string, unknown> = { '@id': full['@id'] };
      for (const k of selectKeys) if (full[k] !== undefined) projected[k] = full[k];
      return projected;
    });

    return {
      '@context': OSLC_CONTEXT,
      '@type': 'oslc:ResponseInfo',
      'dcterms:description': 'The elements of the standard library are left out.',
      'oslc:totalCount': found.length,
      'rdfs:member': members,
    };
  }

  /* ─────────────────────────── Element representation ───────────────────── */

  private element(id: string): OslcResponse {
    if (!this.model.get(id)) return notFound(`No such element: ${id}`);
    return ok(this.elementJsonLd(id));
  }

  /** JSON-LD representation of one element (used standalone and as a member). */
  private elementJsonLd(id: string, api = this.api): Record<string, unknown> {
    const json = api.toElementJSON(id)!;
    const doc: Record<string, unknown> = {
      '@context': OSLC_CONTEXT,
      '@id': `${ELEMENT_BASE}${id}`,
      'rdf:type': { '@id': `${OSLC_CONTEXT.sysml}${json['@type']}` },
      'dcterms:identifier': id,
    };
    if (json.declaredName !== undefined) doc['dcterms:title'] = json.declaredName;
    if (json.owner) doc['sysml:owner'] = { '@id': `${ELEMENT_BASE}${json.owner['@id']}` };
    const owned = [...json.ownedRelationship, ...json.ownedMember];
    if (owned.length > 0) {
      doc['sysml:ownedRelationship'] = owned.map((r) => ({ '@id': `${ELEMENT_BASE}${r['@id']}` }));
    }
    if (json.source) {
      doc['sysml:source'] = json.source.map((r) => ({ '@id': `${ELEMENT_BASE}${r['@id']}` }));
    }
    if (json.target) {
      doc['sysml:target'] = json.target.map((r) => ({ '@id': `${ELEMENT_BASE}${r['@id']}` }));
    }
    return doc;
  }
}

/* ─────────────────────────── Resource-shape helper ──────────────────────── */

/**
 * Build one `oslc:Property` entry of an `oslc:ResourceShape`: a named property
 * with its `oslc:propertyDefinition` (predicate IRI/CURIE), `oslc:valueType`
 * and `oslc:occurs` cardinality (an `oslc:` cardinality individual such as
 * `oslc:Exactly-one` / `oslc:Zero-or-many`), plus `oslc:readOnly`.
 */
function shapeProperty(
  name: string,
  propertyDefinition: string,
  valueType: string,
  occurs: string,
  readOnly: boolean,
): Record<string, unknown> {
  return {
    '@type': 'oslc:Property',
    'oslc:name': name,
    'oslc:propertyDefinition': { '@id': propertyDefinition },
    'oslc:valueType': { '@id': valueType },
    'oslc:occurs': { '@id': occurs },
    'oslc:readOnly': readOnly,
  };
}

/* ───────────────────────────── oslc.where parser ────────────────────────── */

/** The properties every kind of element has or may have: a model without one of them answers "none", and rightly. */
const ALWAYS_THERE: ReadonlySet<string> = new Set(['name', 'declaredName', 'shortName', 'declaredShortName', 'qualifiedName', '@id', '@type', 'owner', 'ownerId', 'source', 'target']);

const METACLASSES: ReadonlySet<string> = new Set(['Element', ...Object.keys(DIRECT_SUPERTYPES)]);

/**
 * `oslc.where`: terms joined by ` and ` or a comma, each `property <op> value` with `op ∈ {=,!=,<,>,<=,>=}` and a value in
 * quotes, an IRI in angle brackets, or a bare word or number. Property names map through {@link oslcPropertyToPath}. Returns
 * a single primitive, an `and` composite, or `undefined` for an empty clause; one that is not understood is refused
 * ({@link QueryRefused}), for a term left out would be answered as if it had not been asked.
 */
export function parseOslcWhere(where: string): Constraint | undefined {
  const primitives: PrimitiveConstraint[] = [];
  let rest = where.trim();
  while (rest !== '') {
    const m = /^([\w:.@]+)\s*(<=|>=|!=|=|<|>)\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|<[^<>\s]*>|[^\s,"'<>=!{}[\]]+)\s*(?:(,|and\s)\s*(?=\S)|$)/i.exec(rest);
    if (m === null) throw new QueryRefused(`oslc.where is not understood from ${JSON.stringify(rest)} on: terms of the form property="value", joined by " and "`);
    const property = oslcPropertyToPath(m[1]!);
    primitives.push({ property, operator: m[2] as PrimitiveConstraint['operator'], value: valueOf(property, m[3]!) });
    rest = rest.slice(m[0].length);
  }

  if (primitives.length === 0) return undefined;
  if (primitives.length === 1) return primitives[0];
  return { operator: 'and', constraint: primitives };
}

/** The value of a term. A kind and an element are read in every form this server writes them: `sysml:X`, its IRI, the address. */
function valueOf(property: string, raw: string): string | number | boolean {
  const read = /^<.*>$/.test(raw) ? raw.slice(1, -1) : parseValue(raw);
  const given = typeof read === 'string' ? read : raw;
  if (property === '@type') {
    const type = given.startsWith(OSLC_CONTEXT.sysml) ? given.slice(OSLC_CONTEXT.sysml.length) : given.replace(/^sysml:/, '');
    if (!METACLASSES.has(type)) throw new QueryRefused(`oslc.where: there is no kind of element ${given}`);
    return type;
  }
  if (property === '@id' || property === 'owner' || property === 'ownerId') {
    const at = given.lastIndexOf(ELEMENT_BASE);
    return at < 0 ? given : given.slice(at + ELEMENT_BASE.length);
  }
  return read;
}

/** Map an OSLC property term (possibly prefixed) to an internal property path. */
export function oslcPropertyToPath(term: string): string {
  switch (term) {
    case 'dcterms:title':
    case 'title':
    case 'name':
      return 'name';
    case 'dcterms:identifier':
    case 'identifier':
    case '@id':
      return '@id';
    case 'rdf:type':
    case 'type':
    case '@type':
      return '@type';
    default:
      break;
  }
  if (term.startsWith('sysml:')) return term.slice('sysml:'.length);
  return term;
}

function parseValue(raw: string): string | number | boolean {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\(.)/g, '$1');
  }
  if (t === 'true') return true;
  if (t === 'false') return false;
  const n = Number(t);
  if (t !== '' && Number.isFinite(n)) return n;
  return t;
}

/* ───────────────────────────────── Helpers ──────────────────────────────── */

/** Decode a percent-encoded query component; malformed input (e.g. a bare `%`)
 * is returned verbatim rather than throwing URIError (finding M3). */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseQueryString(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const pair of raw.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const k = eq >= 0 ? pair.slice(0, eq) : pair;
    const v = eq >= 0 ? pair.slice(eq + 1) : '';
    out[safeDecode(k)] = safeDecode(v.replace(/\+/g, ' '));
  }
  return out;
}

function ok(body: unknown): OslcResponse {
  return { status: 200, body };
}
function notFound(message: string): OslcResponse {
  return { status: 404, body: { error: message } };
}
function methodNotAllowed(): OslcResponse {
  return { status: 405, body: { error: 'Method not allowed' } };
}
