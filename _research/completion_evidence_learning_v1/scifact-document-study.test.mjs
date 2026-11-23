import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { loadRuntime, unwrap } from './run.mjs'
import { grant, schema, target } from './bootstrap.mjs'
import { sourceFor } from './judgment-domain.mts'
import { loadAvailableSciFact } from './scifact-availability.mjs'
import { executeDocumentStudyCase, initializeDocumentStudy, planDocumentStudy } from './scifact-document-study.mjs'
import { canonical, sha256 } from './domain.mts'

const archiveRoot = process.env.HSWM_SCIFACT_ARCHIVE_ROOT

test('screened public SciFact training and audit use independent groups and one native policy', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 90000
}, async () => {
  const available = await loadAvailableSciFact(`${archiveRoot}/judgment-scifact-v1`, archiveRoot)
  const study = planDocumentStudy(available, 2, 2)
  assert.equal(study.plan.poolSha256, available.report.candidateGroupsSha256)
  assert.equal(new Set(study.plan.schedule.map(entry => entry.group)).size, 4)
  assert.deepEqual(study.plan.schedule.map(entry => entry.mode), ['TRAIN', 'TRAIN', 'AUDIT', 'AUDIT'])
  assert.throws(() => planDocumentStudy({ ...available, selected: [...available.selected].reverse() }, 2, 2), /audited candidate ranking/)
  const model = { base_url: 'https://fixture.invalid/v1', model: 'SCRIPTED_REFERENCE_OUTPUT', max_tokens: 384 }
  const r = await Effect.runPromise(loadRuntime())
  const nativeSchema = schema(r)
  const bytes = unwrap(r.canonicalAtomV2SchemaContentBytes(nativeSchema))
  const binding = unwrap(r.decodeCanonicalAtomV2SchemaContent(bytes)).binding.content
  const layer = r.makeCanonicalAtomV2DurableRuntimeMemoryLayerForTest('scifact-documents-fixture', bytes,
    [{ authorizationRef: grant, schemaVersion: nativeSchema.schemaVersion, schemaContentSha256: binding.sha256, scopes: ['isolated-study'] }])

  const calls = []
  const script = item => ({ postJson: request => Effect.sync(() => {
    const wire = JSON.parse(new TextDecoder().decode(request.body))
    const event = JSON.parse(JSON.parse(wire.messages[0].content).event)
    assert.equal(event.question, item.question)
    assert.equal(event.source.contentUtf8, sourceFor(item))
    assert.deepEqual(Object.keys(event).sort(), ['contract', 'question', 'source'])
    assert.equal(event.source.role, 'evidence')
    assert.equal(event.source.key.atomUid, `shared-scifact:document:${item.documentId}`)
    calls.push(item.id)
    // The fixture emits the known answer to test the real scorer and transport.
    const code = { SUPPORTED: 'S', REFUTED: 'R', INSUFFICIENT: 'U' }[item.expected.relation]
    const certificate = code === 'U' ? 'none' : item.rationales[0].join(',')
    return Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: code,
      uncertainty: `EVIDENCE: ${certificate}` }) } }] }))
  }) })

  await Effect.runPromise(Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime
    let policy = yield* initializeDocumentStudy(r, runtime)
    let learnedPolicyContentSha256
    let scopeSha256
    for (const item of study.cases.slice(0, 2)) {
      const before = policy.revisionId
      const result = yield* executeDocumentStudyCase(r, runtime, study, item, policy, model, script(item))
      assert.equal(result.status, 'UPDATED')
      assert.equal(result.assessment.reward, 1)
      assert.equal(result.receipt.policyAfter.revisionId, before + 1)
      if (scopeSha256 === undefined) scopeSha256 = result.receipt.scopeSha256
      else assert.equal(result.receipt.scopeSha256, scopeSha256)
      policy = result.receipt.policyAfter
      learnedPolicyContentSha256 = result.readback.atom.content.sha256
    }
    const trained = yield* runtime.snapshot
    const nativeDocs = trained.canonical.atoms.filter(atom => atom.key.atomUid.startsWith('shared-scifact:document:'))
    assert.deepEqual(nativeDocs.map(atom => atom.key.atomUid).sort(), study.cases.slice(0, 2).map(item => `shared-scifact:document:${item.documentId}`).sort())
    const changed = { ...study.cases[2], labelSource: 'forged reference' }
    const rejected = yield* Effect.either(executeDocumentStudyCase(r, runtime, study, changed, policy, model, script(changed)))
    assert.ok(Either.isLeft(rejected))
    const alteredPlan = { ...study.plan, programSha256: '0'.repeat(64) }
    const mismatch = yield* Effect.either(executeDocumentStudyCase(r, runtime,
      { ...study, plan: alteredPlan, planSha256: sha256(canonical(alteredPlan)) }, study.cases[2], policy, model, script(study.cases[2])))
    assert.ok(Either.isLeft(mismatch))
    assert.equal(calls.length, 2)
    for (const item of study.cases.slice(2)) {
      const result = yield* executeDocumentStudyCase(r, runtime, study, item, policy, model, script(item))
      assert.equal(result.status, 'AUDITED')
      assert.equal(result.assessment.reward, 1)
      assert.equal(result.studyPlanSha256, study.planSha256)
      assert.equal(result.caseId, item.id)
      assert.equal(result.receipt.policyContentSha256, learnedPolicyContentSha256)
      assert.equal(result.receipt.scopeSha256, scopeSha256)
      assert.equal(result.receipt.policyAfter, null)
    }
    assert.equal(calls.length, 4)
  }).pipe(Effect.provide(layer)))
})
