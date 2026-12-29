/**
 * The evidence lane's primitives, pinned where a golden cannot pin them.
 *
 * WHY THIS FILE EXISTS AT ALL. `src/api/evidence.ts` implements SHA-256 by hand
 * — `node:crypto` is unreachable from the browser bundle and `crypto.subtle` is
 * asynchronous where every caller is not — and its own doc comment says "a hash
 * with no known-answer test is a hash nobody can trust". It then named this
 * file, which did not exist. Every digest in the lane, and the twelve L8
 * goldens that quote them, rested on twelve opaque hex strings that agree with
 * each other by construction: a padding bug present from the first run would
 * have been recorded INTO the goldens and nothing would ever have gone red.
 *
 * The vectors below are the published FIPS 180-4 ones plus a length sweep
 * across the padding boundary (a message of 55, 56, 63, 64 or 65 bytes is where
 * a hand-written implementation gets the extra block wrong) and non-ASCII input
 * (the hash is over UTF-8 bytes, not UTF-16 code units). `node:crypto` is the
 * differential oracle — available here because a test runs in Node even though
 * the module under test may not.
 */
import { toolVersion } from '../../src/api/evidence';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import {
  attachEvidence,
  modelReadings,
  perInstanceReadings,
  canonicalElements,
  detachEvidence,
  evidenceHolders,
  evidenceOf,
  evidenceStatus,
  liveEvidence,
  summariseEvidence,
  axiomsOf,
  isEvidenceArtefact,
  isEvidenceCarrier,
  modelVersionOf,
  obligationDigest,
  proofScopeOf,
  proofScopePass,
  recordEvidence,
  sha256Hex,
  verifyModel,
  CLAIMED_WITHOUT_EVIDENCE_CODE,
  VERDICT_OVERSTATES_EVIDENCE_CODE,
  type EvidenceRecord,
} from '@api/index';
import { isUserElement } from '@api/index';
import { FAULTED_DECLARATION_REFUSAL, getRequirementAttr, setRequirementAttr } from '@semantics/index';
import { obligationsOf } from '@semantics/obligations';
import { validate } from '@validation/index';
import { serializeElement } from '@text/index';
import { loadModelText } from '@text/load';
import { serializeUserModelSignals } from '@text/health';
import type { Model } from '@core/index';

/** The oracle: Node's own SHA-256 over the same UTF-8 bytes. */
const reference = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

describe('sha256Hex — the published known answers', () => {
  // FIPS 180-4 §D and the two standard extras. Written out rather than computed
  // so a reader can check them against the document, and so this file would
  // still be a test if the oracle below were removed.
  const VECTORS: Array<[string, string]> = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    [
      'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
      'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
    ],
  ];

  for (const [input, expected] of VECTORS) {
    it(`hashes ${input === '' ? 'the empty string' : `${input.length} byte(s)`} to the published digest`, () => {
      expect(sha256Hex(input)).toBe(expected);
      // And the same value the platform computes, so a transcription error in
      // the constant above cannot make this case pass for the wrong reason.
      expect(sha256Hex(input)).toBe(reference(input));
    });
  }

  it('agrees with node:crypto across the whole padding boundary', () => {
    // 0..130 covers every residue mod 64 twice, including the 56..63 band where
    // the length field does not fit in the final block and one more must be
    // emitted — the single most common defect in a hand-written SHA-256.
    for (let n = 0; n <= 130; n++) {
      const s = 'a'.repeat(n);
      expect(sha256Hex(s), `length ${n}`).toBe(reference(s));
    }
  });

  it('hashes the UTF-8 bytes, not the UTF-16 code units', () => {
    // A digest keyed on code units would agree with the oracle on ASCII and
    // silently disagree on every accented character an engineer writes in a
    // requirement, and on any emoji in a doc comment.
    for (const s of ['é', 'ü ber', '日本語', '😀', 'a😀b', '—']) {
      expect(sha256Hex(s), s).toBe(reference(s));
    }
  });

  it('handles a message long enough to need many blocks', () => {
    const s = 'a'.repeat(100_000);
    expect(sha256Hex(s)).toBe(reference(s));
  });

  it('returns 64 lowercase hex characters, always', () => {
    for (const s of ['', 'abc', 'a'.repeat(64), '日本語']) {
      expect(sha256Hex(s), s).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

/* ═══════════════ sysprose-evidence/2: the version discriminator ═════════════ */

/**
 * THE ONE PROPERTY A SCHEMA TEST CAN CHECK THAT A TYPE CANNOT. `sysprose-evidence/2`
 * adds the per-instance facet and nothing else, and the two versions must be
 * read side by side: a v1 record written by an older build has to keep
 * validating, and a record cannot claim to be v2 without naming the reading it
 * is about. The `allOf`/`if`/`then`/`else` in the schema draws that line; this
 * compiles the same schema `evidence-attach` compiles and checks all four
 * combinations.
 */
describe('the evidence schema discriminates v1 from v2 and still accepts old records', () => {
  const ajv = new Ajv({ allErrors: true, allowUnionTypes: true, strict: false });
  const validate = ajv.compile(
    JSON.parse(readFileSync('docs/schemas/evidence-record.schema.json', 'utf8')) as object,
  );

  it('a witness value that is no finite number is written in words, and the record validates', async () => {
    const { model } = await loadModelText('package P { private import ScalarValues::*; part def H { attribute x : Real = 1e400; attribute t : String = "not a number"; } requirement r { subject s : H; require constraint { s.x > 5.0 and s.t == "not a number" } } }');
    const run = await verifyModel(model!, { engine: 'literal' });
    const [record] = JSON.parse(JSON.stringify(run.records)) as Array<{ witness: { values: Array<{ value: unknown; notFinite?: boolean }> } }>;
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
    expect(record!.witness.values.map((v) => [v.value, v.notFinite])).toEqual([['infinite, or past the largest number this tool holds', true], ['not a number', undefined]]);
    expect(run.results[0]!.bindings.map((b) => b.value)).toEqual(record!.witness.values.map((v) => v.value));
  });

  /** The least a record can be and validate: every required field, nothing else. */
  function minimal(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      schema: 'sysprose-evidence/1',
      obligation: {
        requirement: 'P::massLimit',
        shortId: 'R1',
        clause: 'P::massLimit::«ConstraintUsage»',
        obligationDigest: `sha256:${'0'.repeat(64)}`,
        expression: 'vehicle.mass <= 2000.0',
      },
      verdict: 'inconclusive',
      claim: 'holds-at-values',
      engine: 'literal',
      tool: { name: 'sysprose', version: '0.0.0' },
      bound: { kind: 'model-values', detail: 'the model’s own values' },
      modelVersion: {
        graph: `sha256:${'0'.repeat(64)}`,
        library: 0,
        sysprose: { name: 'sysprose', version: '0.0.0' },
      },
      producedBy: 'test',
      flags: {},
      detail: 'holds at the model’s values',
      ...over,
    };
  }

  it('accepts a v1 record — an old carrier keeps validating', () => {
    expect(validate(minimal())).toBe(true);
  });

  it('accepts a v2 record that names its reading', () => {
    const record = minimal({
      schema: 'sysprose-evidence/2',
      obligation: {
        requirement: 'P::massLimit in Q::p',
        shortId: 'R1',
        clause: 'P::massLimit::«ConstraintUsage»',
        obligationDigest: `sha256:${'0'.repeat(64)}`,
        expression: 'vehicle.mass <= 2000.0',
      },
      instance: { requirement: 'P::massLimit', reading: 'Q::p' },
    });
    expect(validate(record)).toBe(true);
  });

  it('refuses a v2 record with no reading to be about', () => {
    // The version and the shape must agree: a `…/2` record that carried no
    // facet would be indistinguishable from a v1 record that had merely been
    // relabelled.
    expect(validate(minimal({ schema: 'sysprose-evidence/2' }))).toBe(false);
  });

  it('refuses a v2 record whose reading or requirement is empty (EV-6)', () => {
    // An empty reading keys like the requirement's own row, so a refuted
    // reading and the own row replaced each other ("fail → pass").
    const v2 = (instance: Record<string, unknown>): Record<string, unknown> =>
      minimal({ schema: 'sysprose-evidence/2', instance });
    expect(validate(v2({ requirement: 'P::massLimit', reading: 'Q::p' }))).toBe(true);
    expect(validate(v2({ requirement: 'P::massLimit', reading: '' }))).toBe(false);
    expect(validate(v2({ requirement: '', reading: 'Q::p' }))).toBe(false);
  });

  it('refuses a v1 record that carries the v2 facet', () => {
    expect(
      validate(minimal({ instance: { requirement: 'P::massLimit', reading: 'Q::p' } })),
    ).toBe(false);
  });
});


/* ══════════════════════ the file half of the lane (§3.10) ═══════════════════ */

/**
 * WHAT THESE CASES ARE FOR, and why they are not a golden.
 *
 * The L8 corpus pins what an ENGINE claims. Nothing there touches the file: a
 * verdict only becomes durable when it is written into the `.sysml`, and every
 * defect this commit can ship lives on that path — a record that cannot be read
 * back, an attach that overwrites a refutation, a digest that makes every
 * record stale the instant it is written, a display that shows a point
 * evaluation as a proof. Each of those is a property of a round trip, so each
 * of them is a round trip here.
 *
 * The model is deliberately tiny and parsed from TEXT rather than built with
 * the factory: the whole claim is that what this writes comes back out of the
 * notation, and a model that never went through the parser could not fail that
 * way.
 */
const SUBJECT = `package P {
    part def Vehicle {
        attribute mass : Real = 1500.0;
    }
    part vehicle : Vehicle;
    requirement <R1> massLimit {
        doc /* The vehicle mass shall not exceed 2000 kg. */
        subject vehicle : Vehicle;
        require constraint { vehicle.mass <= 2000.0 }
    }
    satisfy massLimit by vehicle;
}
`;

/** Parse without the standard library — none of this needs it, and it costs a second. */
async function parse(text: string): Promise<Model> {
  const { model, report } = await loadModelText(text, { fileName: 'evidence.sysml', library: 'none' });
  expect(
    report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message),
    'the fixture text must parse',
  ).toEqual([]);
  return model!;
}

/** The reader's own roots as text — what `evidence-attach --out` writes. */
function textOf(model: Model): string {
  return model
    .rootIds()
    .filter((id) => model.get(id)?.attrs.isLibrary !== true)
    .map((id) => serializeElement(model, id, 0))
    .join('\n\n');
}

/** The one requirement of {@link SUBJECT}. */
function requirementId(model: Model): string {
  const el = model.all().find((e) => e.declaredName === 'massLimit');
  expect(el, 'the fixture declares `massLimit`').toBeDefined();
  return el!.id;
}

/** A record over this model, as `verify --engine literal --record` would write it. */
async function literalRecords(model: Model): Promise<EvidenceRecord[]> {
  const r = await verifyModel(model, { engine: 'literal' });
  expect(r.records.length, 'the fixture states one obligation').toBe(1);
  expect(r.records[0].claim, 'the literal engine can only ever say this').toBe('holds-at-values');
  return r.records;
}

/** The same record with one field forced — for the verdict-movement cases. */
function withVerdict(
  record: EvidenceRecord,
  verdict: EvidenceRecord['verdict'],
  claim: EvidenceRecord['claim'],
): EvidenceRecord {
  return { ...record, verdict, claim };
}

/**
 * E's h5 probe: one requirement, satisfied by two parts, refuted in one of
 * them. `verify` reads `LoadReq` on its own row and once per satisfier, so the
 * run has three records about one requirement and only one of them fails.
 */
const PER_INSTANCE = `package H {
    part def P { attribute load : Real default = 1.0; }
    requirement def LoadReq { subject s : P; require constraint { s.load <= 10.0 } }
    part p1 : P { attribute :>> load = 50.0; }
    part p2 : P { attribute :>> load = 2.0; }
    satisfy LoadReq by p1;
    satisfy LoadReq by p2;
}
`;

/** The one requirement of {@link PER_INSTANCE}. */
function loadReq(model: Model): string {
  const el = model.all().find((e) => e.declaredName === 'LoadReq');
  expect(el, 'the fixture declares `LoadReq`').toBeDefined();
  return el!.id;
}

describe('attachEvidence — what goes into the file comes back out of it', () => {
  it('round-trips through the notation: attach → serialize → parse → the same records', async () => {
    const model = await parse(SUBJECT);
    const records = await literalRecords(model);
    const report = attachEvidence(model, records);
    expect(report.attached).toBe(1);
    expect(report.elements).toEqual(['P::massLimit']);

    const inMemory = evidenceOf(model, requirementId(model));
    expect(inMemory, 'the record must be readable back off the model it was written to').toEqual(
      records,
    );

    // THE ROUND TRIP THAT MATTERS. A record is a nested object with quotes and
    // backslashes in it, written into a quoted string literal in a `.sysml`
    // file. If any of that escaping were lossy the record would come back
    // subtly different — and the difference would be invisible until somebody
    // tried to re-check it.
    const text = textOf(model);
    const reparsed = await parse(text);
    expect(evidenceOf(reparsed, requirementId(reparsed))).toEqual(records);

    // IDEMPOTENT FROM THE SECOND SAVE, which is the standard this plan holds
    // every round trip to (§2.1): the first save may canonicalise the author's
    // layout, and after that the bytes must stop moving.
    expect(textOf(reparsed)).toBe(text);
  }, 60_000);

  it('says of a record that its model has changed since, and of one attached at once that it has not', async () => {
    const records = await literalRecords(await parse(SUBJECT));
    expect(attachEvidence(await parse(SUBJECT), records).stale).toEqual([]);
    const later = await parse(SUBJECT);
    const read = later.all().find((e) => e.attrs.isLibrary !== true && typeof e.attrs.value === 'number')!;
    later.update(read.id, { attrs: { value: Number(read.attrs.value) + 1 } });
    const report = attachEvidence(later, records);
    expect(report.stale).toHaveLength(records.length);
    expect(report.attached).toBe(records.length);
  }, 60_000);

  it('records a relation true of every model as nothing shown of this one, as the run that made it ends', async () => {
    const model = await parse('package T { private import ScalarValues::*; part def S { attribute d : Real = 1.0; } part s : S; requirement def R { subject s : S; require constraint { s.d <= s.d } } requirement r : R; satisfy r by s; }');
    const report = await verifyModel(model, { engine: 'smt' });
    expect(report.exitCode).toBe(2);
    expect(report.records.map((r) => [r.verdict, r.claim, r.code])).toEqual([['inconclusive', 'inconclusive', 'verification/tautology']]);
    expect(report.records[0]!.flags.node).toBe(process.versions.node);
  }, 60_000);

  it('writes the verdict facet from the claim — a point evaluation never writes `pass`', async () => {
    const model = await parse(SUBJECT);
    attachEvidence(model, await literalRecords(model));
    expect(getRequirementAttr(model, requirementId(model), 'verdict')).toBe('inconclusive');
    // Not `pass`, and not a value the caller could have chosen: the facet is
    // derived inside `recordEvidence` from the claim, and `holds-at-values` is
    // not `proved`.
    const text = textOf(model);
    expect(text).toContain('attribute verdict = "inconclusive"');
    expect(text).not.toContain('attribute verdict = "pass"');
  }, 60_000);

  it('appends a second record, never overwrites, and reports a fail replaced by a pass', async () => {
    const model = await parse(SUBJECT);
    const [base] = await literalRecords(model);
    const failed = withVerdict(base, 'fail', 'refuted');
    attachEvidence(model, [failed]);

    // Re-attaching the SAME record says nothing new, so it writes nothing: the
    // command has to be safe to run twice over one file.
    const again = attachEvidence(model, [failed]);
    expect(again).toMatchObject({ attached: 0, unchanged: 1 });
    expect(evidenceOf(model, requirementId(model))).toHaveLength(1);

    // A DIFFERENT record appends. The refutation stays in the file — evidence
    // accumulates, and a history that deleted its own inconvenient half would
    // be worth nothing.
    const passed = withVerdict(base, 'pass', 'proved');
    const second = attachEvidence(model, [passed]);
    expect(second.attached).toBe(1);
    const both = evidenceOf(model, requirementId(model));
    expect(both.map((r) => r.verdict), 'the fail must still be in the file').toEqual([
      'fail',
      'pass',
    ]);

    // AND THE MOVE IS REPORTED, in the direction the plan names by hand.
    expect(second.changes).toEqual([
      {
        element: 'P::massLimit',
        clause: base.obligation.clause,
        from: 'fail',
        to: 'pass',
        fromClaim: 'refuted',
        toClaim: 'proved',
        launders: true,
      },
    ]);
    // The facet follows the LAST record, so the file agrees with its own most
    // recent claim rather than with whichever obligation came first.
    expect(getRequirementAttr(model, requirementId(model), 'verdict')).toBe('pass');
  }, 60_000);

  it('refuses a library element, because a carrier written there is never saved', async () => {
    const { model } = await loadModelText(SUBJECT, { fileName: 'e.sysml', library: 'full' });
    const lib = model!.all().find((el) => el.attrs.isLibrary === true && el.declaredName === 'MassValue');
    expect(lib, 'the bundled library declares MassValue').toBeDefined();
    const [base] = await literalRecords(model!);
    const aimedAtLibrary: EvidenceRecord = {
      ...base,
      obligation: { ...base.obligation, requirement: model!.qualifiedName(lib!.id) },
    };
    expect(() => attachEvidence(model!, [aimedAtLibrary])).toThrow(/standard-library element/);
  }, 120_000);

  it('refuses a faulted declaration with the sentence the facet editors show', async () => {
    // A requirement whose own declaration could not be parsed keeps its source
    // as residue and is re-emitted verbatim on save, subtree included — so a
    // carrier written under it reads back perfectly in memory and is gone from
    // the next file.
    // The same shape `test/unit/ui.properties-facets.test.ts` uses: a stray word
    // between two declarations, which the recovery keeps as residue on the
    // declaration that follows it.
    const broken = `package P {
    part vehicle;
    wibble
    requirement <R1> massLimit { subject vehicle; }
}
`;
    const { model } = await loadModelText(broken, { fileName: 'broken.sysml', library: 'none' });
    const req = model!.all().find((e) => e.declaredName === 'massLimit');
    expect(req, 'the recovery keeps the requirement').toBeDefined();
    expect(
      typeof req!.attrs.unparsedText,
      'the requirement must be the one carrying the residue, or this case tests nothing',
    ).toBe('string');
    const template = recordEvidence({
      rows: [
        {
          obligation: {
            requirement: model!.qualifiedName(req!.id),
            shortId: 'R1',
            clause: 'P::massLimit::«ConstraintUsage»',
            obligationDigest: `sha256:${'0'.repeat(64)}`,
            expression: 'vehicle.mass <= 2000.0',
          },
          claim: 'holds-at-values',
          engine: 'literal',
          bound: { kind: 'model-values', detail: 'the model’s own values' },
          detail: 'holds at the model’s values',
        },
      ],
      modelVersion: modelVersionOf(model!),
      producedBy: 'test',
      flags: {},
    });
    expect(() => attachEvidence(model!, template)).toThrow(FAULTED_DECLARATION_REFUSAL);
  }, 60_000);

  it('skips a record about a model-level relation rather than attaching it somewhere plausible', async () => {
    const model = await parse(SUBJECT);
    const [base] = await literalRecords(model);
    const report = attachEvidence(model, [
      { ...base, obligation: { ...base.obligation, requirement: null } },
    ]);
    expect(report.attached).toBe(0);
    expect(report.skipped).toHaveLength(1);
    expect(report.skipped[0].reason).toMatch(/no requirement to annotate/);
  }, 60_000);

  it('verify --record writes a reading in one instance as sysprose-evidence/2, from the row (EV-5)', async () => {
    // A `verify --record` row for a relation read in one instance is named
    // `<requirement> in <instance>`. That name resolves to no element, so as a
    // `sysprose-evidence/1` record it had nowhere to be attached until attach
    // guessed the split. `…/2` names the requirement element AND the reading,
    // taken from the row, so the requirement's facet takes the MINIMUM over the
    // readings instead of never seeing them.
    const model = await parse(PER_INSTANCE);
    const { records } = await verifyModel(model, { engine: 'literal' });
    // It is asked of the two parts said to satisfy it, and of no other: it has no row of its own beside.
    expect(records.map((r) => [r.schema, r.claim, r.instance])).toEqual([
      ['sysprose-evidence/2', 'refuted', { requirement: 'H::LoadReq', reading: 'H::p1' }],
      ['sysprose-evidence/2', 'holds-at-values', { requirement: 'H::LoadReq', reading: 'H::p2' }],
    ]);

    // The facet is the worst of the readings, and a re-attach writes nothing and keeps it.
    const report = attachEvidence(model, records);
    expect(report).toMatchObject({ attached: 2, skipped: [], elements: ['H::LoadReq'] });
    const req = loadReq(model);
    expect(getRequirementAttr(model, req, 'verdict')).toBe('fail');
    expect(evidenceOf(model, req).map((r) => r.instance?.reading)).toEqual(['H::p1', 'H::p2']);
    expect(attachEvidence(model, records)).toMatchObject({ attached: 0, unchanged: 2 });
    expect(getRequirementAttr(model, req, 'verdict')).toBe('fail');
    expect(evidenceStatus(model).rows.find((r) => r.qualifiedName === 'H::LoadReq')?.verdict).toBe('fail');
  }, 60_000);

  it('upgrades an older …/1 `R in X` record when this model reads R in X (H4)', async () => {
    // What an older build wrote: the same records with no facet. Attach still
    // carries them, as `…/2`, onto the requirement they read.
    const model = await parse(PER_INSTANCE);
    const { records } = await verifyModel(model, { engine: 'literal' });
    const old = records.map(({ instance: _facet, ...rest }) => ({
      ...rest,
      schema: 'sysprose-evidence/1' as const,
    }));
    const report = attachEvidence(model, old);
    expect(report).toMatchObject({ attached: 2, skipped: [] });
    expect(evidenceOf(model, loadReq(model))).toEqual(records);
    expect(getRequirementAttr(model, loadReq(model), 'verdict')).toBe('fail');
  }, 60_000);

  it('carries a reading that contains ` in ` whole, never split at the last one (EV-2)', async () => {
    // Split at the last ` in `, `H::LoadReq in H::p in 1` named `H::LoadReq in
    // H::p` — nothing — and the refuted reading was skipped as a record of a
    // different file, leaving the requirement `pass`-able.
    const model = await parse(PER_INSTANCE.replace(/\bp1\b/g, "'p in 1'"));
    const { records } = await verifyModel(model, { engine: 'literal' });
    expect(records.find((r) => r.claim === 'refuted')?.instance).toEqual({
      requirement: 'H::LoadReq',
      reading: 'H::p in 1',
    });
    const report = attachEvidence(model, records);
    expect(report.skipped).toEqual([]);
    expect(getRequirementAttr(model, loadReq(model), 'verdict')).toBe('fail');

    // An older `…/1` record of it is tried at every ` in `, and lands too.
    const fresh = await parse(PER_INSTANCE.replace(/\bp1\b/g, "'p in 1'"));
    const old = records.map(({ instance: _facet, ...rest }) => ({
      ...rest,
      schema: 'sysprose-evidence/1' as const,
    }));
    expect(attachEvidence(fresh, old).skipped).toEqual([]);
    expect(getRequirementAttr(fresh, loadReq(fresh), 'verdict')).toBe('fail');
  }, 60_000);

  it('attaches an old `R in X` only to a requirement this model reads in X (EV-3)', async () => {
    // E's F7 and F9: the split used to accept any element and any reading — a
    // part definition took a refutation it is not about, and `LoadReq` was
    // failed over a context the model does not have.
    const model = await parse(PER_INSTANCE);
    const { records } = await verifyModel(model, { engine: 'literal' });
    const refuted = records.find((r) => r.claim === 'refuted')!;
    const { instance: _facet, ...v1 } = refuted;
    const aimed = (requirement: string): EvidenceRecord => ({
      ...v1,
      schema: 'sysprose-evidence/1',
      obligation: { ...v1.obligation, requirement },
    });
    const report = attachEvidence(model, [aimed('H::P in H::p1'), aimed('H::LoadReq in H::nowhere')]);
    expect(report.attached).toBe(0);
    expect(report.skipped.map((s) => s.reason)).toEqual([
      expect.stringMatching(/^`H::P` is a PartDefinition, not a requirement/),
      expect.stringMatching(/^this model never reads `H::LoadReq` in `H::nowhere`/),
    ]);
    expect(evidenceHolders(model)).toEqual([]);
    expect(getRequirementAttr(model, loadReq(model), 'verdict')).toBeUndefined();
  }, 60_000);

  it('holds a …/2 record to the check a …/1 record gets, in both directions (EV-7)', async () => {
    // A `…/2` facet used to attach wherever `instance.requirement` resolved: to a
    // part definition, over a reading the model never takes, beside an
    // `obligation.requirement` that named another. The same three refusals as a
    // `…/1` `R in X`, and the two names must agree.
    const model = await parse(PER_INSTANCE);
    const { records } = await verifyModel(model, { engine: 'literal' });
    const refuted = records.find((r) => r.claim === 'refuted')!;
    const aimed = (requirement: string, reading: string, named?: string): EvidenceRecord => ({
      ...refuted,
      obligation: { ...refuted.obligation, requirement: named ?? `${requirement} in ${reading}` },
      instance: { requirement, reading },
    });
    const report = attachEvidence(model, [
      aimed('H::P', 'H::p1'),
      aimed('H::LoadReq', 'H::nowhere'),
      aimed('H::LoadReq', 'H::p1', 'H::LoadReq in H::p2'),
    ]);
    expect(report.attached).toBe(0);
    expect(report.skipped.map((s) => s.reason)).toEqual([
      expect.stringMatching(/^`H::P` is a PartDefinition, not a requirement/),
      expect.stringMatching(/^this model never reads `H::LoadReq` in `H::nowhere`/),
      expect.stringMatching(/^the record names `H::LoadReq in H::p2` as its requirement and `H::LoadReq` read in `H::p1`/),
    ]);
    expect(evidenceHolders(model)).toEqual([]);

    // The honest record still lands.
    expect(attachEvidence(model, [aimed('H::LoadReq', 'H::p1')])).toMatchObject({ attached: 1, skipped: [] });
  }, 60_000);

  it('keeps a carrier with an empty reading apart from the own row (EV-6)', async () => {
    // A hand-written `…/2` carrier the schema refuses still reads back; keyed
    // like the own row it replaced that row ("fail → pass").
    const model = await parse(PER_INSTANCE);
    const { records } = await verifyModel(model, { engine: 'literal' });
    const [refuted, met] = records;
    // The row of what a `satisfy` names, filed as the requirement's own.
    const { instance: _none, ...own } = { ...met, schema: 'sysprose-evidence/1' as const };
    const empty: EvidenceRecord = {
      ...refuted,
      obligation: { ...refuted.obligation, clause: own.obligation.clause, obligationDigest: own.obligation.obligationDigest },
      instance: { requirement: 'H::LoadReq', reading: '' },
    };
    expect(liveEvidence([own, empty]).map((r) => r.claim)).toEqual(['holds-at-values', 'refuted']);
    expect(summariseEvidence([own, empty])?.verdict).toBe('fail');
  }, 60_000);

  it('serves an attach and the case layer after it from one set of readings (EV-7)', async () => {
    const model = await parse(PER_INSTANCE);
    const { records } = await verifyModel(model, { engine: 'literal' });
    const readings = modelReadings(model);
    attachEvidence(model, records, readings);
    expect(readings(), 'kept after the attach').toBe(readings());
    expect(perInstanceReadings(model, records, readings).map((r) => r?.facet.reading)).toEqual(['H::p1', 'H::p2']);
  }, 60_000);

  it('files a refuted reading on the requirement usage a `satisfy` names (EV-4)', async () => {
    // `massR : LoadReq` owns none of `LoadReq`'s clauses, so the row of `LoadReq`
    // read at p1 was filed on the definition and `massR` — the requirement the
    // `satisfy` names and `verify massR by VC` verifies — got nothing, its case
    // `no-property`. The facet names `massR`; of `LoadReq` by itself nothing is asked.
    const model = await parse(
      PER_INSTANCE.replace(
        '    satisfy LoadReq by p1;\n    satisfy LoadReq by p2;',
        '    requirement massR : LoadReq;\n    satisfy massR by p1;\n    satisfy massR by p2;',
      ),
    );
    const { records } = await verifyModel(model, { engine: 'literal' });
    expect(records.map((r) => [r.schema, r.claim, r.instance, r.obligation.requirement])).toEqual([
      [
        'sysprose-evidence/2',
        'refuted',
        { requirement: 'H::massR', reading: 'H::p1' },
        'H::massR in H::p1',
      ],
      [
        'sysprose-evidence/2',
        'holds-at-values',
        { requirement: 'H::massR', reading: 'H::p2' },
        'H::massR in H::p2',
      ],
    ]);
    expect(attachEvidence(model, records)).toMatchObject({ attached: 2, skipped: [] });
    const massR = model.all().find((e) => e.declaredName === 'massR')!.id;
    expect(evidenceOf(model, massR).map((r) => r.instance?.reading)).toEqual(['H::p1', 'H::p2']);
    expect(getRequirementAttr(model, massR, 'verdict')).toBe('fail');
    expect(evidenceOf(model, loadReq(model))).toEqual([]);
    // The definition answers for the reading moved off it: `fail`, as before the move.
    expect(getRequirementAttr(model, loadReq(model), 'verdict')).toBe('fail');
    // A record an earlier build filed on the definition is skipped with where it went.
    const fresh = await parse(
      PER_INSTANCE.replace(
        '    satisfy LoadReq by p1;\n    satisfy LoadReq by p2;',
        '    requirement massR : LoadReq;\n    satisfy massR by p1;\n    satisfy massR by p2;',
      ),
    );
    const { instance: _moved, ...old } = records[0];
    const legacy = attachEvidence(fresh, [
      { ...old, obligation: { ...old.obligation, requirement: 'H::LoadReq in H::p1' } },
    ]);
    expect(legacy.skipped[0]?.reason).toMatch(/files the reading of `H::LoadReq` in `H::p1` on `H::massR`/);
    // Only a requirement USAGE takes the reading: a `satisfy` of a specializing definition keeps it.
    const heavy = await parse(
      PER_INSTANCE.replace(
        '    satisfy LoadReq by p1;\n    satisfy LoadReq by p2;',
        '    requirement def HeavyReq :> LoadReq;\n    satisfy HeavyReq by p1;\n    satisfy HeavyReq by p2;',
      ),
    );
    const kept = (await verifyModel(heavy, { engine: 'literal' })).records;
    expect(kept.find((r) => r.claim === 'refuted')?.instance?.requirement).toBe('H::LoadReq');
    // THE DEFINITION'S CASE KEEPS THE READING: `verify LoadReq by VC` is judged over
    // what `satisfy massR by p1` refutes in LoadReq's clause, as before the move.
    const withCase = (verifies: string): string =>
      PER_INSTANCE.replace(
        '    satisfy LoadReq by p1;\n    satisfy LoadReq by p2;',
        '    requirement massR : LoadReq;\n    satisfy massR by p1;\n    satisfy massR by p2;\n' +
          `    verification def VC; verify ${verifies} by VC;`,
      );
    for (const verifies of ['LoadReq', 'massR']) {
      const run = await verifyModel(await parse(withCase(verifies)), { engine: 'literal' });
      expect(run.cases.cases.map((c) => c.facet), `verify ${verifies} by VC`).toEqual(['fail']);
    }
    // A `satisfy` that names the definition itself keeps the reading on it (E's h5).
    const named = await parse(PER_INSTANCE);
    const own = (await verifyModel(named, { engine: 'literal' })).records;
    expect(own.find((r) => r.claim === 'refuted')?.instance?.requirement).toBe('H::LoadReq');
  }, 60_000);

  it('still skips a name that resolves to nothing, with the true wrong-file reason', async () => {
    // WHAT v2 STILL CANNOT CARRY: `R in X` whose `R` is no element of this
    // model names nothing to attach to, so it is a record of a different file.
    const model = await parse(SUBJECT);
    const [base] = await literalRecords(model);
    const report = attachEvidence(model, [
      { ...base, obligation: { ...base.obligation, requirement: 'P::noSuchRequirement in Q::p' } },
    ]);
    expect(report.attached).toBe(0);
    expect(report.skipped).toHaveLength(1);
    expect(report.skipped[0].reason).toMatch(/different file/);
  }, 60_000);
});

/* ─────────── a requirement with MORE THAN ONE obligation (the worst wins) ──── */

/**
 * WHY THIS BLOCK EXISTS. Every case above states one obligation, and under one
 * obligation "the last record" and "the worst record" are the same record — so
 * the whole family of order-dependent defects is invisible to them. A
 * requirement may state several clauses, one run produces one record for each,
 * and the file holds ONE verdict facet: which of them it takes is the question,
 * and taking the last one in file order means swapping two lines of source
 * turns a `fail` into a `pass` over identical evidence.
 */
const TWO_CLAUSES = `package Q {
    part def Vehicle {
        attribute mass : Real = 1500.0;
        attribute topSpeed : Real = 260.0;
    }
    part vehicle : Vehicle;
    requirement <R2> massAndSpeed {
        subject vehicle : Vehicle;
        require constraint speedOk { vehicle.topSpeed <= 200.0 }
        require constraint massOk { vehicle.mass <= 2000.0 }
    }
}
`;

/** The same requirement with the two clauses written the other way round. */
const TWO_CLAUSES_SWAPPED = TWO_CLAUSES.replace(
  /( *require constraint speedOk \{[^\n]*\n)( *require constraint massOk \{[^\n]*\n)/,
  '$2$1',
);

/** Both records over a two-clause model: one refuted, one holding at values. */
async function twoClauseRecords(model: Model): Promise<EvidenceRecord[]> {
  const r = await verifyModel(model, { engine: 'literal' });
  expect(r.records.map((x) => x.claim).sort(), 'one clause is refuted and one holds').toEqual([
    'holds-at-values',
    'refuted',
  ]);
  return r.records;
}

/** The `massAndSpeed` requirement of {@link TWO_CLAUSES}. */
function twoClauseRequirement(model: Model): string {
  const el = model.all().find((e) => e.declaredName === 'massAndSpeed');
  expect(el, 'the fixture declares `massAndSpeed`').toBeDefined();
  return el!.id;
}

describe('a requirement with several obligations carries the WORST of them', () => {
  it('a refuted clause is not overwritten by a discharged one written after it', async () => {
    const model = await parse(TWO_CLAUSES);
    const records = await twoClauseRecords(model);
    const report = attachEvidence(model, records);
    expect(report.attached).toBe(2);
    // ONE facet, and it is the one that is not discharged. `fail` outranks
    // `inconclusive` outranks `pass`, because a requirement is discharged only
    // when every obligation under it is.
    expect(report.verdicts).toEqual([
      { element: 'Q::massAndSpeed', verdict: 'fail', claim: 'refuted' },
    ]);
    expect(getRequirementAttr(model, twoClauseRequirement(model), 'verdict')).toBe('fail');
  }, 60_000);

  it('gives the same verdict whichever order the clauses are written in', async () => {
    // THE DEFECT THIS PINS. A facet taken from the last record in file order
    // made the verdict a function of the source layout: the same evidence over
    // the same design wrote `fail` one way round and `inconclusive` the other.
    const swapped = await parse(TWO_CLAUSES_SWAPPED);
    expect(TWO_CLAUSES_SWAPPED, 'the swap must actually have moved a line').not.toBe(TWO_CLAUSES);
    attachEvidence(swapped, await twoClauseRecords(swapped));
    expect(getRequirementAttr(swapped, twoClauseRequirement(swapped), 'verdict')).toBe('fail');
  }, 60_000);

  it('reports the row as `current` under the weakest live claim, never the last one', async () => {
    const model = await parse(TWO_CLAUSES);
    attachEvidence(model, await twoClauseRecords(model));
    const row = evidenceStatus(model).rows.find((r) => r.qualifiedName === 'Q::massAndSpeed');
    expect(row?.status).toBe('current');
    expect(row?.claim, 'the refutation was hidden behind the clause written after it').toBe(
      'refuted',
    );
    expect(row?.verdict).toBe('fail');
    expect(row?.detail).toContain('the weakest of 2 obligations');
  }, 60_000);

  it('goes stale when ANY live obligation is stale, not only the last one', async () => {
    const model = await parse(TWO_CLAUSES);
    const [first, ...rest] = await twoClauseRecords(model);
    // The FIRST record names a model nobody has; the second names this one.
    attachEvidence(model, [
      { ...first, modelVersion: { ...first.modelVersion, graph: `sha256:${'0'.repeat(64)}` } },
      ...rest,
    ]);
    const row = evidenceStatus(model).rows.find((r) => r.qualifiedName === 'Q::massAndSpeed');
    expect(row?.status, 'a stale obligation was hidden behind a current one').toBe('stale');
    expect(row?.recordedGraph, 'the digest a reader has to act on is the stale one').toBe(
      `sha256:${'0'.repeat(64)}`,
    );
    expect(row?.detail).toContain(`stale — recorded at sha256:${'0'.repeat(64)}`);
    // And the ordinary checker says so too, which is what the next person to
    // open the file runs.
    expect(
      validate(model)
        .filter((d) => d.ruleId === 'stale-evidence')
        .map((d) => d.message),
    ).toHaveLength(1);
  }, 60_000);

  it('does not report a change between two DIFFERENT obligations that share a clause name', async () => {
    // Two anonymous `require constraint { … }` clauses of one requirement both
    // have the qualified name `R::«ConstraintUsage»`. Keying the prior-record
    // lookup on the clause alone fused them and printed "a refutation is being
    // replaced by a pass" between two claims that were never about one thing.
    const anonymous = TWO_CLAUSES.replace(/constraint (speedOk|massOk) /g, 'constraint ');
    const model = await parse(anonymous);
    const records = await twoClauseRecords(model);
    expect(
      new Set(records.map((r) => r.obligation.clause)).size,
      'this case tests nothing unless the two clauses share a name',
    ).toBe(1);
    expect(new Set(records.map((r) => r.obligation.obligationDigest)).size).toBe(2);
    const report = attachEvidence(model, records);
    expect(report.attached).toBe(2);
    expect(report.changes, 'a change was invented between two unrelated obligations').toEqual([]);
  }, 60_000);

  it('does report a change when the SAME obligation is re-recorded with another verdict', async () => {
    const model = await parse(TWO_CLAUSES);
    const records = await twoClauseRecords(model);
    const refuted = records.find((r) => r.claim === 'refuted')!;
    attachEvidence(model, [refuted]);
    const report = attachEvidence(model, [{ ...refuted, claim: 'proved', verdict: 'pass' }]);
    expect(report.changes).toEqual([
      {
        element: 'Q::massAndSpeed',
        clause: refuted.obligation.clause,
        from: 'fail',
        to: 'pass',
        fromClaim: 'refuted',
        toClaim: 'proved',
        launders: true,
      },
    ]);
  }, 60_000);
});

describe('attachEvidence derives every verdict it writes, and writes nothing on a refusal', () => {
  it('writes `inconclusive` for a record that SAYS `pass` over a claim that is not `proved`', async () => {
    // A `--from` file is JSON somebody can edit, and `verdict` and `claim` are
    // two independent enumerations in the schema — so a record can be valid
    // against it and still be a laundered claim. Copying the record's own
    // `verdict` through wrote `attribute verdict = "pass"` over a point
    // evaluation, which is the one thing this lane exists to make impossible.
    const model = await parse(SUBJECT);
    const [base] = await literalRecords(model);
    const laundered: EvidenceRecord = { ...base, verdict: 'pass' };
    const report = attachEvidence(model, [laundered]);
    expect(report.verdicts).toEqual([
      { element: 'P::massLimit', verdict: 'inconclusive', claim: 'holds-at-values' },
    ]);
    expect(getRequirementAttr(model, requirementId(model), 'verdict')).toBe('inconclusive');
    // And the stored record is corrected too, so the carrier cannot disagree
    // with its own claim once it is in the file.
    expect(evidenceOf(model, requirementId(model))[0].verdict).toBe('inconclusive');
    expect(textOf(model), 'a point evaluation wrote a pass').not.toContain(
      'attribute verdict = "pass"',
    );
  }, 60_000);

  it('re-attaching the same records repairs a facet that drifted — the remedy the hint names', async () => {
    // `verification/verdict-overstates-evidence` tells the reader to re-attach.
    // The identical-record short circuit used to skip the facet pass with it,
    // so the command reported success and the error stood.
    const model = await parse(SUBJECT);
    const records = await literalRecords(model);
    attachEvidence(model, records);
    setRequirementAttr(model, requirementId(model), 'verdict', 'pass');
    expect(evidenceStatus(model).overstated).toBe(1);

    const repair = attachEvidence(model, records);
    expect(repair).toMatchObject({ attached: 0, unchanged: 1 });
    expect(repair.verdicts, 'the facet pass skipped an element that gained no carrier').toEqual([
      { element: 'P::massLimit', verdict: 'inconclusive', claim: 'holds-at-values' },
    ]);
    expect(getRequirementAttr(model, requirementId(model), 'verdict')).toBe('inconclusive');
    expect(evidenceStatus(model).overstated).toBe(0);
  }, 60_000);

  it('writes NOTHING when a later record is refused — half an attach is worse than none', async () => {
    // The refusals used to be raised from inside the write loop, so a valid
    // record ahead of a refused one had already been written when the throw
    // arrived: carriers in the model, no facets, and no report saying which.
    const { model } = await loadModelText(SUBJECT, { fileName: 'e.sysml', library: 'full' });
    const lib = model!
      .all()
      .find((el) => el.attrs.isLibrary === true && el.declaredName === 'MassValue');
    expect(lib, 'the bundled library declares MassValue').toBeDefined();
    const [base] = await literalRecords(model!);
    expect(() =>
      attachEvidence(model!, [
        base,
        { ...base, obligation: { ...base.obligation, requirement: model!.qualifiedName(lib!.id) } },
      ]),
    ).toThrow(/standard-library element/);
    expect(
      evidenceHolders(model!),
      'the record ahead of the refused one was written and left behind',
    ).toEqual([]);
    expect(getRequirementAttr(model!, requirementId(model!), 'verdict')).toBeUndefined();
  }, 120_000);
});

describe('detachEvidence under a scope leaves everything outside it alone', () => {
  it('clears one requirement’s evidence and keeps the other’s', async () => {
    const two = `package S {
    part def Vehicle {
        attribute mass : Real = 1500.0;
    }
    part vehicle : Vehicle;
    requirement <A1> a {
        subject vehicle : Vehicle;
        require constraint { vehicle.mass <= 2000.0 }
    }
    requirement <A2> b {
        subject vehicle : Vehicle;
        require constraint { vehicle.mass <= 3000.0 }
    }
}
`;
    const model = await parse(two);
    const { records } = await verifyModel(model, { engine: 'literal' });
    expect(records).toHaveLength(2);
    attachEvidence(model, records);
    const a = model.all().find((e) => e.declaredName === 'a')!;
    const b = model.all().find((e) => e.declaredName === 'b')!;
    expect(evidenceOf(model, a.id)).toHaveLength(1);
    expect(evidenceOf(model, b.id)).toHaveLength(1);

    const report = detachEvidence(model, a.id);
    expect(report).toMatchObject({ removed: 1, elements: ['S::a'], verdictsCleared: ['S::a'] });
    expect(evidenceOf(model, a.id)).toEqual([]);
    expect(getRequirementAttr(model, a.id, 'verdict')).toBeUndefined();
    // The other requirement is outside the scope and keeps both halves.
    expect(evidenceOf(model, b.id)).toHaveLength(1);
    expect(getRequirementAttr(model, b.id, 'verdict')).toBe('inconclusive');
  }, 60_000);
});

describe('the model digest ignores what a verification run wrote', () => {
  it('does not move when evidence is attached — or no record could ever be current', async () => {
    const model = await parse(SUBJECT);
    const before = modelVersionOf(model).graph;
    const beforeCount = canonicalElements(model).length;
    attachEvidence(model, await literalRecords(model));
    expect(
      modelVersionOf(model).graph,
      'attaching a record moved the digest the record names — every record would be born stale',
    ).toBe(before);
    // And the elements really WERE added: the digest is unchanged because they
    // are excluded, not because nothing happened.
    expect(model.all().filter((el) => isUserElement(model, el)).length).toBeGreaterThan(beforeCount);
    expect(canonicalElements(model).length).toBe(beforeCount);
  }, 60_000);

  it('names exactly what it leaves out, which no assertion over the hash can see', async () => {
    const model = await parse(SUBJECT);
    attachEvidence(model, await literalRecords(model));
    const excluded = model
      .all()
      .filter((el) => isUserElement(model, el) && isEvidenceArtefact(model, el));
    // The carrier, its six cells, the verdict cell, and the facet carrier that
    // exists only to hold it. Anything else in this list would mean the digest
    // had stopped noticing part of the design.
    const kinds = excluded.map((el) => `${el.eClass}:${el.declaredName ?? '«anon»'}`).sort();
    expect(kinds).toEqual([
      'AttributeUsage:claim',
      'AttributeUsage:engine',
      'AttributeUsage:modelGraph',
      'AttributeUsage:record',
      'AttributeUsage:tool',
      'AttributeUsage:verdict',
      'AttributeUsage:verdict',
      'MetadataUsage:RequirementMetadata',
      'MetadataUsage:«anon»',
    ]);
    expect(excluded.filter((el) => isEvidenceCarrier(el))).toHaveLength(1);
  }, 60_000);

  it('still moves when the author edits the design, evidence attached or not', async () => {
    const model = await parse(SUBJECT);
    attachEvidence(model, await literalRecords(model));
    const attached = modelVersionOf(model).graph;
    const edited = await parse(SUBJECT.replace('1500.0', '1600.0'));
    attachEvidence(edited, await literalRecords(edited));
    expect(modelVersionOf(edited).graph, 'a literal moved and the digest did not').not.toBe(attached);
  }, 60_000);

  it('still moves when the author edits a facet that is not the verdict', async () => {
    // The exclusion is "what a verification run wrote", not "metadata": a
    // status, an owner or a rationale is the author's and stays in the hash.
    const model = await parse(SUBJECT);
    const before = modelVersionOf(model).graph;
    const { setRequirementAttr } = await import('@semantics/index');
    setRequirementAttr(model, requirementId(model), 'status', 'done');
    expect(modelVersionOf(model).graph).not.toBe(before);
  }, 60_000);
});

describe('the model digest keeps the order that is read by place', () => {
  const PLUG = 'port def D { attribute d : Real; } part def W { port n : D { attribute :>> d = 8.0; } } part def H { port s : D { attribute :>> d = 12.0; } } part w : W; part h : H;';
  const digest = async (body: string): Promise<string> =>
    modelVersionOf((await loadModelText(`package P { private import ScalarValues::*; ${body} }`)).model!).graph;
  // Each pair says the same words in another order, and another thing: `Less(5.0, 3.0)` is 2 or -2, the first end is 8 or 12.
  it.each([
    ['the parameters of a calculation', 'calc def Less { in a : Real; in b : Real; return : Real = a - b; }', 'calc def Less { in b : Real; in a : Real; return : Real = a - b; }'],
    ['the parameters of a constraint', 'constraint def Under { in a : Real; in b : Real; a <= b }', 'constraint def Under { in b : Real; in a : Real; a <= b }'],
    ['the ends of an interface', `${PLUG} interface def J { end nut : D; end bolt : D; } interface i : J connect w.n to h.s;`, `${PLUG} interface def J { end bolt : D; end nut : D; } interface i : J connect w.n to h.s;`],
    ['the values of redefinitions with no name', 'part def C { attribute x : Real; attribute y : Real; } part c : C { attribute :>> x = 2.0; attribute :>> y = 1.0; }', 'part def C { attribute x : Real; attribute y : Real; } part c : C { attribute :>> x = 1.0; attribute :>> y = 2.0; }'],
    ['the types of redefinitions with no name', 'part def D; part def E; part def C { part x; part y; } part c : C { part :>> x : D; part :>> y : E; }', 'part def D; part def E; part def C { part x; part y; } part c : C { part :>> x : E; part :>> y : D; }'],
    ['values further down', 'part def D { attribute v : Real; } part def C { part x : D; part y : D; } part c : C { part :>> x { attribute :>> v = 1.0; } part :>> y { attribute :>> v = 2.0; } }', 'part def D { attribute v : Real; } part def C { part x : D; part y : D; } part c : C { part :>> x { attribute :>> v = 2.0; } part :>> y { attribute :>> v = 1.0; } }'],
    ['a redefinition of one of two that have no name', 'part def C { attribute x : Real; attribute y : Real; } part def D :> C { attribute :>> x default = 1.0; attribute :>> y default = 2.0; } part c : D { attribute :>> x = 4.0; }', 'part def C { attribute x : Real; attribute y : Real; } part def D :> C { attribute :>> x default = 1.0; attribute :>> y default = 2.0; } part c : D { attribute :>> y = 4.0; }'],
    ['a binding of one of two that have no name', 'part def C { attribute x : Real; attribute y : Real; } part def D :> C { attribute :>> x default = 1.0; attribute :>> y default = 2.0; } part c : D { attribute g : Real = 3.0; bind x = g; }', 'part def C { attribute x : Real; attribute y : Real; } part def D :> C { attribute :>> x default = 1.0; attribute :>> y default = 2.0; } part c : D { attribute g : Real = 3.0; bind y = g; }'],
    ['a redefinition of one in a part with no name', 'part def C { attribute x : Real; attribute y : Real; } part def D :> C { attribute :>> x default = 1.0; attribute :>> y default = 2.0; } part def S { part a : D; part b : D; } part def T :> S { part :>> a; part :>> b; } part t : T { part :>> a { attribute :>> x = 4.0; } }', 'part def C { attribute x : Real; attribute y : Real; } part def D :> C { attribute :>> x default = 1.0; attribute :>> y default = 2.0; } part def S { part a : D; part b : D; } part def T :> S { part :>> a; part :>> b; } part t : T { part :>> b { attribute :>> x = 4.0; } }'],
    ['the steps of an action that have no name', 'part p { attribute x : Real; action a { first start; then assign x := 1.0; then assign x := 2.0; then done; } }', 'part p { attribute x : Real; action a { first start; then assign x := 2.0; then assign x := 1.0; then done; } }'],
  ])('%s', async (_, one, other) => {
    expect(await digest(one)).not.toBe(await digest(other));
    expect(await digest(one)).toBe(await digest(one));
  });
  it('and not the order of redefinitions and constraints with no name', async () => {
    const c = 'part def C { attribute x : Real; attribute y : Real; }';
    expect(await digest(`${c} part c : C { attribute :>> x = 2.0; attribute :>> y = 1.0; assert constraint { x <= 3.0 } assert constraint { y <= 3.0 } }`)).toBe(
      await digest(`${c} part c : C { assert constraint { y <= 3.0 } attribute :>> y = 1.0; assert constraint { x <= 3.0 } attribute :>> x = 2.0; }`),
    );
  });
  // Save writes the ends of a link in full, `P::s0.a.p`, where the text says `a.p`: attaching a record is a save.
  it.each([
    ['connect', 'connect a.p to b.p;'],
    ['bind', 'bind a.x = b.x;'],
    ['flow', 'flow from a.p.m to b.p.m;'],
    ['alias', 'alias z for a; connect z.p to b.p;'],
    ['binding of an attribute of its own', 'attribute :>> own = 1.0; attribute w : Real; bind w = own;'],
  ])('and is the same after a save, also of a %s between parts with no name of their own', async (_, link) => {
    const body = `port def Q { attribute m : Real; } part def C { attribute x : Real; port p : Q; } part def S { attribute own : Real; part a : C; part b : C; } part s0 : S { part :>> a { attribute :>> x = 2.0; } part :>> b; ${link} }`;
    const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`);
    const again = await loadModelText(serializeUserModelSignals(model!).text);
    expect(modelVersionOf(again.model!).graph).toBe(modelVersionOf(model!).graph);
  });
  it('and not the order of what is read by name', async () => {
    expect(await digest('port def D { in attribute a : Real; out attribute b : Real; } part def A; part def B;')).toBe(
      await digest('part def B; part def A; port def D { out attribute b : Real; in attribute a : Real; }'),
    );
  });
});

describe('evidenceStatus — current, stale, unrecorded, overstated', () => {
  it('reports a fresh attach as current, and names the tool that produced it', async () => {
    const model = await parse(SUBJECT);
    attachEvidence(model, await literalRecords(model));
    const r = evidenceStatus(model);
    expect({ current: r.current, stale: r.stale, unrecorded: r.unrecorded, overstated: r.overstated }).toEqual({
      current: 1,
      stale: 0,
      unrecorded: 0,
      overstated: 0,
    });
    expect(r.rows[0].claim, 'the claim is carried verbatim, never upgraded').toBe('holds-at-values');
    expect(r.rows[0].detail).toContain('sysprose');
    expect(r.rows[0].slice, 'a current row has nothing to re-read').toEqual([]);
  }, 60_000);

  it('goes stale on an edit and names the slice a reader has to re-read', async () => {
    const model = await parse(SUBJECT);
    attachEvidence(model, await literalRecords(model));
    const text = textOf(model);
    const edited = await parse(text.replace('1500.0', '1600.0'));
    const r = evidenceStatus(edited);
    expect(r.stale).toBe(1);
    const row = r.rows[0];
    expect(row.status).toBe('stale');
    expect(row.slice.length, 'a stale row names the requirement’s slice').toBeGreaterThan(0);
    // And it says what it CANNOT say. The digest is over the whole model, so
    // naming the changed element is beyond this report and claiming otherwise
    // would be a fabricated attribution.
    expect(row.detail).toContain('cannot say which of them moved');
  }, 60_000);

  it('calls a verdict with nothing behind it unrecorded, and does not call it a defect', async () => {
    const model = await parse(SUBJECT);
    const { setRequirementAttr } = await import('@semantics/index');
    setRequirementAttr(model, requirementId(model), 'verdict', 'pass');
    const r = evidenceStatus(model);
    expect(r.unrecorded).toBe(1);
    expect(r.rows[0].code).toBe(CLAIMED_WITHOUT_EVIDENCE_CODE);
    expect(r.rows[0].claim, 'there is no claim, because there is no record').toBeUndefined();
  }, 60_000);

  it('refuses to let a `pass` facet stand over a claim that is not `proved`', async () => {
    const model = await parse(SUBJECT);
    attachEvidence(model, await literalRecords(model));
    const { setRequirementAttr } = await import('@semantics/index');
    // The one state `attachEvidence` cannot produce, reached the way a file
    // reaches it: by hand.
    setRequirementAttr(model, requirementId(model), 'verdict', 'pass');
    const r = evidenceStatus(model);
    expect(r.overstated).toBe(1);
    expect(r.rows[0].code).toBe(VERDICT_OVERSTATES_EVIDENCE_CODE);
    expect(r.rows[0].detail).toContain('`pass` is written for `proved` alone');
    // The record beside it is still current — the finding is about the FACET,
    // and conflating the two would report an edit that never happened.
    expect(r.rows[0].status).toBe('current');
  }, 60_000);

  it('does not call an unreadable carrier a claim when nothing claimed anything', async () => {
    // `verification/claimed-without-evidence` reads "A requirement carries a
    // `verdict` facet and no evidence record this tool can read". A carrier
    // nothing can parse, on an element that states no verdict, satisfies
    // NEITHER half — it is not a requirement and there is no facet — and
    // reporting the code over it inflated the `unrecorded` count and printed
    // `the file states verdict = ""`, which is not a sentence about anything.
    const model = await parse(`package Q {
    metadata def Evidence;
    part def Rig;
    part rig : Rig {
        @Evidence { attribute witnessMass = 1.0; }
    }
}
`);
    const r = evidenceStatus(model);
    expect(r.unrecorded, 'a carrier nobody claimed anything with inflated the count').toBe(0);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].qualifiedName).toBe('Q::rig');
    expect(r.rows[0].status).toBe('none');
    expect(r.rows[0].code, 'a code whose `when` sentence is false of the row').toBeUndefined();
    expect(r.rows[0].unreadable).toBe(1);
    expect(r.rows[0].detail).toContain('could not be read back');
    expect(r.rows[0].detail, 'the row asserted a verdict the file does not state').not.toContain(
      'verdict = ""',
    );
  }, 60_000);

  it('says nothing at all about a model that carries neither', async () => {
    const model = await parse(SUBJECT);
    expect(evidenceStatus(model).rows).toEqual([]);
    expect(evidenceHolders(model)).toEqual([]);
  }, 60_000);
});

describe('detachEvidence — the facet goes with the evidence', () => {
  it('removes every carrier and the verdict it wrote, leaving the design untouched', async () => {
    const model = await parse(SUBJECT);
    const before = textOf(model);
    attachEvidence(model, await literalRecords(model));
    expect(textOf(model)).not.toBe(before);

    const r = detachEvidence(model);
    expect(r).toMatchObject({ removed: 1, elements: ['P::massLimit'], verdictsCleared: ['P::massLimit'] });
    expect(evidenceOf(model, requirementId(model))).toEqual([]);
    expect(getRequirementAttr(model, requirementId(model), 'verdict')).toBeUndefined();
    // A detach that left the facet behind would MANUFACTURE
    // `verification/claimed-without-evidence` — the very defect this lane
    // reports — so the file must come back exactly as it went in.
    expect(textOf(model)).toBe(before);
    expect(evidenceStatus(model).rows).toEqual([]);
  }, 60_000);
});

/**
 * The proof scope (§3.3b), at the level a golden cannot reach: the digests
 * themselves.
 *
 * Everything here is solver-free by construction — a scope is computed from the
 * MODEL, which is the property that makes it recordable at all — so these cases
 * run without z3 and say what the corpus cannot: that the parts move when the
 * model says something different and stay put when it only LOOKS different.
 */
describe('proofScopeOf — what a proof stood on, from the model alone', () => {
  /** The one obligation row of {@link SUBJECT}, and the worklist around it. */
  function worklist(model: Model) {
    const rows = obligationsOf(model);
    const row = rows.find((r) => r.role === 'obligation');
    expect(row, 'the fixture states one obligation').toBeDefined();
    return { rows, row: row! };
  }

  it('names the axiom the clause reads, and digests its normal form', async () => {
    const model = await parse(SUBJECT);
    const { rows, row } = worklist(model);
    const scope = proofScopeOf(model, row, { rows });
    expect(scope.footprint.map((f) => f.axiom)).toEqual(['P::Vehicle::mass']);
    // The footprint entry's digest is the row's normal form AND the scale it is
    // read at, which is NOT what `obligationDigest` takes: that one is the
    // record's KEY and is blind to units on purpose, so a relabelled clause can
    // still be matched to the record that is about it. Two digests, two jobs —
    // and the case below is why the scope needs the second.
    const massAxiom = rows.find((r) => r.element.qualifiedName === 'P::Vehicle::mass');
    expect(scope.footprint[0].digest).not.toBe(obligationDigest(massAxiom!));
    expect(scope.footprint[0].digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(scope.goal).toMatch(/^sha256:[0-9a-f]{64}$/);
    // No premises here, and the digest says so by being the digest OF NOTHING
    // rather than absent: a record that omitted the field could not be told
    // apart from one written before the field existed.
    expect(scope.premises).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(scope.axiomSet).toMatch(/^sha256:[0-9a-f]{64}$/);
  }, 60_000);

  it('survives a reformat, and moves when the axiom says something else', async () => {
    const model = await parse(SUBJECT);
    const { rows, row } = worklist(model);
    const scope = proofScopeOf(model, row, { rows });

    // REFORMATTED, not edited: extra blank lines and a rewrapped clause body.
    const reformatted = await parse(
      SUBJECT.replace('    part vehicle : Vehicle;', '\n    part vehicle : Vehicle;\n').replace(
        'require constraint { vehicle.mass <= 2000.0 }',
        'require constraint {\n            vehicle.mass <= 2000.0\n        }',
      ),
    );
    const after = worklist(reformatted);
    expect(
      proofScopeOf(reformatted, after.row, { rows: after.rows }),
      'a reformat moved a digest the reader did not touch',
    ).toEqual(scope);

    // EDITED: the value the proof reads.
    const edited = await parse(SUBJECT.replace('1500.0', '1600.0'));
    const e = worklist(edited);
    const moved = proofScopeOf(edited, e.row, { rows: e.rows });
    expect(moved.footprint.map((f) => f.axiom)).toEqual(scope.footprint.map((f) => f.axiom));
    expect(moved.footprint[0].digest, 'the axiom moved and its digest did not').not.toBe(
      scope.footprint[0].digest,
    );
    expect(moved.axiomSet).not.toBe(scope.axiomSet);
  }, 60_000);

  /**
   * `verify` writes every record's scope in ONE pass that digests each row once
   * ({@link proofScopePass}). The pass caches no model state: a row's digest is
   * kept by the row object, and the axiom set's by the worklist it was taken
   * from — so the same pass, handed the worklist of an edited model, digests
   * the edit, and never answers with what it kept.
   */
  it('a scope pass reused over an edited model reads the new worklist, not the digests it kept', async () => {
    const model = await parse(SUBJECT);
    const pass = proofScopePass();
    const before = worklist(model);
    const first = proofScopeOf(model, before.row, { rows: before.rows, pass });
    expect(first, 'the pass changes no digest').toEqual(proofScopeOf(model, before.row, { rows: before.rows }));
    expect(proofScopeOf(model, before.row, { rows: before.rows, pass }), 'asked again in the pass').toEqual(first);

    // The value the proof reads, edited in place: the model's revision moves.
    const mass = model.all().find((el) => model.qualifiedName(el.id) === 'P::Vehicle::mass')!;
    const rev = model.rev;
    model.setAttrs(mass.id, { value: 1600, valueText: '1600.0' });
    expect(model.rev).toBeGreaterThan(rev);
    const after = worklist(model);
    const second = proofScopeOf(model, after.row, { rows: after.rows, pass });
    expect(second).toEqual(proofScopeOf(model, after.row, { rows: after.rows }));
    expect(second.footprint[0].digest, 'the axiom moved and the pass kept its old digest').not.toBe(
      first.footprint[0].digest,
    );
    expect(second.axiomSet, 'the pass kept the old axiom set').not.toBe(first.axiomSet);
  }, 60_000);

  /**
   * A RETYPE INTO A RESTRICTED DOMAIN MOVES THE SCOPE (A5 F1). `Integer`,
   * `Natural`, `Positive` and `UnlimitedNatural` all encode at sort `Int`, so a
   * scope that digested the sort alone read `mass : Integer` and
   * `mass : Natural` as the same proof — while the two are not the same reading
   * in the encoder (E1: a `Natural` carries a `type:` floor, an `Integer` carries
   * none, and a free `UnlimitedNatural` is still refused). The restricted type
   * enters the digest, and ONLY where a variable carries one: every other scope
   * digest stays byte-identical, which the two captured literals pin.
   */
  it('moves when a feature is retyped Integer ↔ Natural/Positive/UnlimitedNatural, and nowhere else', async () => {
    const typed = (t: string) => SUBJECT.replace('mass : Real = 1500.0', `mass : ${t} = 1500`).replace('2000.0', '2000');
    const digests: Record<string, string> = {};
    for (const t of ['Real', 'Integer', 'Natural', 'Positive', 'UnlimitedNatural']) {
      const model = await parse(t === 'Real' ? SUBJECT : typed(t));
      const { rows, row } = worklist(model);
      digests[t] = proofScopeOf(model, row, { rows }).footprint[0].digest;
    }
    // Captured on 21439bc, before F1: a scope with no restricted variable is unchanged.
    expect(digests.Real).toBe('sha256:81b376112a57b0db4e7fcd98cbf94c87f69d9e82c6880d77d058d413bcc53775');
    expect(digests.Integer).toBe('sha256:80b5f2d36215361048842731b60393c49323f58ed7f3c7bc11a643d292f48c84');
    for (const t of ['Natural', 'Positive', 'UnlimitedNatural']) {
      expect(digests[t], `Integer → ${t} left the scope current`).not.toBe(digests.Integer);
    }
    expect(new Set(Object.values(digests)).size, 'two restricted types share a digest').toBe(5);
  }, 60_000);

  it('does not read an axiom the clause cannot reach', async () => {
    // The scope is a READ-CLOSURE, not a list of the model's axioms: a second
    // valued feature nothing in the clause reads stays out of the footprint and
    // lands in the axiom-set digest instead, which is exactly the division the
    // four parts make.
    const model = await parse(SUBJECT.replace('part vehicle : Vehicle;', 'part def Trailer { attribute mass : Real = 300.0; }\n    part vehicle : Vehicle;'));
    const { rows, row } = worklist(model);
    const scope = proofScopeOf(model, row, { rows });
    expect(scope.footprint.map((f) => f.axiom)).toEqual(['P::Vehicle::mass']);
    expect(
      axiomsOf(rows).map((r) => r.element.qualifiedName).sort(),
      'the trailer is an axiom of this model, just not of this proof',
    ).toEqual(['P::Trailer::mass', 'P::Vehicle::mass']);
  }, 60_000);

  /**
   * A UNIT EDIT MOVES THE SCOPE, and it has to, because it moves the verdict.
   *
   * This is the case the record's own `obligationDigest` cannot see. That digest
   * canonicalises the expression tree and keeps the magnitude the FILE writes —
   * `capacity == 640` is the same node whether the declaration says `[Wh]` or
   * `[J]` — and it is right to, because it is the key a record is matched to its
   * clause by. But the solver reads the relation in SI, and relabelling the unit
   * multiplies what it reads by 3600. Measured on `examples/uav-isr.sysml`, the
   * same edit takes the endurance proof from `proved` to `refuted`; a scope
   * built on the key digest alone reported `current within this proof's scope`
   * over it, which is the one sentence §3.3b says must never appear over a
   * moved verdict.
   */
  it('moves when a unit is relabelled, where the record’s own key digest cannot', async () => {
    const withUnits = `package P {
    part def Vehicle {
        attribute mass : ISQ::MassValue = 1500.0 [kg];
    }
    part vehicle : Vehicle;
    requirement <R1> massLimit {
        doc /* The vehicle mass shall not exceed 2000 kg. */
        subject vehicle : Vehicle;
        require constraint { vehicle.mass <= 2000.0 [kg] }
    }
    satisfy massLimit by vehicle;
}
`;
    const parseFull = async (text: string): Promise<Model> => {
      const { model, report } = await loadModelText(text, { fileName: 'units.sysml' });
      expect(report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)).toEqual(
        [],
      );
      return model!;
    };
    const before = await parseFull(withUnits);
    const b = worklist(before);
    const scopeBefore = proofScopeOf(before, b.row, { rows: b.rows });

    // ONE TOKEN: the axiom's declared unit. `1500 kg` becomes `1500 t`.
    const after = await parseFull(withUnits.replace('1500.0 [kg]', '1500.0 [t]'));
    const a = worklist(after);
    const scopeAfter = proofScopeOf(after, a.row, { rows: a.rows });

    // The key digest of the AXIOM is blind to it, by design…
    const axiomBefore = b.rows.find((r) => r.element.qualifiedName === 'P::Vehicle::mass')!;
    const axiomAfter = a.rows.find((r) => r.element.qualifiedName === 'P::Vehicle::mass')!;
    expect(obligationDigest(axiomAfter)).toBe(obligationDigest(axiomBefore));
    // …and the scope's is not.
    expect(scopeAfter.footprint[0].digest, 'a unit relabel left the footprint digest alone').not.toBe(
      scopeBefore.footprint[0].digest,
    );
    expect(scopeAfter.axiomSet).not.toBe(scopeBefore.axiomSet);

    // AND THE GOAL WITH IT. The clause reads `vehicle.mass`, so the same
    // redeclaration changes the scale the goal is read at while leaving its
    // relation tree — and therefore its key digest — untouched. That is the
    // half `obligation.obligationDigest` cannot cover, and why the scope
    // carries a digest of the goal as well as one of every axiom.
    expect(obligationDigest(a.row)).toBe(obligationDigest(b.row));
    expect(scopeAfter.goal, 'the goal is read at another scale and its digest did not move').not.toBe(
      scopeBefore.goal,
    );

    // A UNIT WRITTEN IN THE BODY is a different case and was never blind: a
    // `[unit]` LITERAL is lowered to SI before the tree is digested, so a bound
    // of `2000.0 [t]` is the node `<= 2000000` and moves the key digest by
    // itself — while `2.0 [t]`, which is the same quantity as `2000.0 [kg]`,
    // moves neither digest and should not. The contrast is the point: the gap
    // is in the DECLARATION, not in the literal.
    const bodyEdited = await parseFull(withUnits.replace('<= 2000.0 [kg]', '<= 2000.0 [t]'));
    const g = worklist(bodyEdited);
    expect(obligationDigest(g.row)).not.toBe(obligationDigest(b.row));
    const sameQuantity = await parseFull(withUnits.replace('<= 2000.0 [kg]', '<= 2.0 [t]'));
    const q = worklist(sameQuantity);
    expect(obligationDigest(q.row), 'the same bound in another unit is not an edit').toBe(
      obligationDigest(b.row),
    );
  }, 60_000);
});

describe('the version a record names', () => {
  it('is that of the tool, wherever it is called from', () => {
    const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    const other = mkdtempSync(join(tmpdir(), 'another-repository-'));
    const was = process.cwd();
    try {
      git(other, 'init', '-q');
      git(other, '-c', 'user.name=a', '-c', 'user.email=a@example.org', 'commit', '-q', '--allow-empty', '-m', 'a');
      const own = toolVersion().git;
      process.chdir(other);
      expect(toolVersion().git).toBe(own);
      expect(toolVersion().git).not.toBe(git(other, 'rev-parse', 'HEAD'));
    } finally {
      process.chdir(was);
      rmSync(other, { recursive: true, force: true });
    }
  });
});
