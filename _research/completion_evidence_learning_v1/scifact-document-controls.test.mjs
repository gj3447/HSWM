import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { renderContextPrompt } from '../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js'
import { inventory, loadRuntime } from './run.mjs'
import { loadAvailableSciFact } from './scifact-availability.mjs'
import { planDocumentStudy } from './scifact-document-study.mjs'
import { documentWireSchedule, runDocumentControls } from './scifact-document-controls.mjs'
import { assessDocumentControls } from './scifact-document-accounting.mjs'
import { createDocumentWireLedger, inspectDocumentWire, verifyDocumentWireAudit } from './scifact-wire-ledger.mjs'
import { arms } from './efficacy-certificate.mts'
import { sourceFor } from './judgment-domain.mts'
import { canonical, sha256 } from './domain.mts'
import { documentStudyPresentation } from './scifact-document-study.mjs'

const archiveRoot = process.env.HSWM_SCIFACT_ARCHIVE_ROOT

test('the document prompt preserves observed reward and rejects an unregistered reference field', () => {
  const episode = { caseId: 'training-case', question: 'Example claim', document: 'a'.repeat(64), operator: 'short',
    prediction: 'S', evidence: 'EVIDENCE: 1', reward: 1, trace: 'b'.repeat(64) }
  const render = (entry, receipt = 'c'.repeat(64)) => renderContextPrompt({ payload: {
    frames: [], requiredOutput: { prediction: 'string', uncertainty: 'string' },
    event: JSON.stringify({ contract: 'hswm-document-activation-event/v1', question: 'New claim', source: {},
      observedTraining: { sha256: receipt, value: { contract: 'hswm-document-training-observations/v1',
        studyPlanSha256: 'd'.repeat(64), episodes: [entry] } } })
  } }, documentStudyPresentation)
  const original = render(episode)
  assert.equal(original._tag, 'Right')
  assert.deepEqual(render({ ...episode, trace: 'e'.repeat(64) }, 'f'.repeat(64)), original)
  assert.notDeepEqual(render({ ...episode, reward: 0 }), original)
  assert.equal(render({ ...episode, expected: 'S' })._tag, 'Left')
})

test('five journal-backed controls share only the declared experience and restore the exact W', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 90000
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-controls-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const available = await loadAvailableSciFact(`${archiveRoot}/judgment-scifact-v1`, archiveRoot)
  const candidateGroups = available.candidateGroups.slice(0, 4)
  const fixturePool = { ...available, selected: available.selected.slice(0, 4), candidateGroups,
    report: { ...available.report, candidateGroupsSha256: sha256(canonical(candidateGroups)), disjointCandidateGroups: 4 } }
  const study = planDocumentStudy(fixturePool, 2, 2)
  const designBytes = Buffer.from(JSON.stringify({ contract: 'hswm-paired-source-groups/v1', phase: 'DEVELOPMENT',
    groups: study.plan.schedule.filter(row => row.mode === 'AUDIT').map(row => ({ id: row.group,
      cases: [{ id: row.id, inputSha256: row.inputSha256 }] })),
    knownExposureDigests: available.excludedInputDigests, familyAlpha: 0.05, noninferiorityMargin: 0.05,
    minimumTokenReduction: 0.05, maximumEvaluationTokensPerGroup: 1000 }))
  const designSha256 = sha256(designBytes)
  const externalStages = Object.fromEntries(arms.map(arm => [arm, { preparation: 0, candidateSearch: 0, validation: 0, recovery: 0 }]))
  const runtime = await Effect.runPromise(loadRuntime())
  const model = { base_url: 'https://fixture.invalid/v1', model: 'SCRIPTED_NO_NETWORK', max_tokens: 384 }
  const wire = []
  let leaveUsageMissing = false
  const httpFor = ({ arm, mode, item }) => ({ postJson: request => Effect.sync(() => {
    const body = JSON.parse(new TextDecoder().decode(request.body))
    const prompt = JSON.parse(body.messages[0].content)
    const event = JSON.parse(prompt.event)
    assert.equal(prompt.contract, 'hswm-semantic-context-model-fields/v1')
    assert.ok(!Object.hasOwn(prompt, 'selectionSha256'))
    assert.ok(prompt.frames.every(frame => !Object.hasOwn(frame, 'stateRevision') && !Object.hasOwn(frame, 'frameSha256')))
    assert.equal(event.source.contentUtf8, sourceFor(item))
    assert.equal(event.question, item.question)
    wire.push({ caseId: item.id, arm, mode, event, requestSha256: sha256(request.body), request: Buffer.from(request.body) })
    // Scripted answers exercise the native paths with no external model work.
    let prediction = { SUPPORTED: 'S', REFUTED: 'R', INSUFFICIENT: 'U' }[item.expected.relation]
    let certificate = prediction === 'U' ? 'none' : item.rationales[0].join(',')
    // In this fixture TRAIN rewards the short operator, leaving the audit choice
    // equal across the two different W states.
    if (mode === 'TRAIN' && prompt.frames[0].relation.key.atomUid.endsWith(':premise-check')) {
      prediction = prediction === 'U' ? 'S' : 'U'
      certificate = prediction === 'U' ? 'none' : '0'
    }
    const usage = leaveUsageMissing && mode === 'AUDIT' && arm === 'parent' && item.id === study.cases[2].id
      ? {} : { usage: { prompt_tokens: 17, completion_tokens: 23, total_tokens: 40 } }
    return Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction,
      uncertainty: `EVIDENCE: ${certificate}` }) } }], ...usage }))
  }) })
  const root = join(directory, 'study')
  const wireRoot = join(directory, 'wire')
  const registration = { planSha256: study.planSha256, schedule: documentWireSchedule(study.plan.schedule), maxOutputTokens: 384,
    maximumTokensPerGroup: 1000, maximumTotalTokens: 6000 }
  const meter = await createDocumentWireLedger(wireRoot, registration)
  const capturedHttp = context => ({ postJson: request => Effect.tryPromise(() => meter.capture(
    { arm: context.arm, mode: context.mode, caseId: context.item.id }, request.body,
    { count: 17, max_model_len: 4096 }, async () => {},
    bytes => Effect.runPromise(httpFor(context).postJson({ ...request, body: bytes }))
  )) })
  const result = await Effect.runPromise(runDocumentControls(runtime, root, study, model, capturedHttp))
  assert.equal(result.callsInCompletedSchedule, 12)
  assert.equal(wire.length, 12)
  assert.ok(wire.filter(call => call.mode === 'TRAIN').every(call => call.arm === 'learned' && !call.event.observedTraining))
  for (const item of study.cases.slice(2)) {
    const rows = wire.filter(call => call.caseId === item.id)
    assert.equal(rows.length, 5)
    assert.ok(rows.every(row => JSON.stringify(row.event.source) === JSON.stringify(rows[0].event.source)))
    const observed = rows.filter(row => row.arm !== 'parent').map(row => row.event.observedTraining)
    assert.ok(observed.every(packet => JSON.stringify(packet) === JSON.stringify(observed[0])))
    assert.deepEqual(observed[0], { contract: 'hswm-model-document-training-observations/v1',
      episodes: result.training.map(({ trace: _trace, ...episode }) => episode) })
    assert.ok(!JSON.stringify(observed[0]).includes(result.observations.sha256))
    assert.ok(result.training.every(row => !JSON.stringify(observed[0]).includes(row.trace)))
    assert.equal(rows.find(row => row.arm === 'parent').event.observedTraining, undefined)
    assert.equal(rows.find(row => row.arm === 'observations').requestSha256, rows.find(row => row.arm === 'removed').requestSha256)
    assert.equal(rows.find(row => row.arm === 'learned').requestSha256, rows.find(row => row.arm === 'restored').requestSha256)
    assert.equal(rows.find(row => row.arm === 'observations').requestSha256, rows.find(row => row.arm === 'learned').requestSha256)
  }
  assert.equal(result.phases.observations.policySha256, result.phases.removed.policySha256)
  assert.equal(result.phases.learned.policySha256, result.phases.restored.policySha256)
  assert.notEqual(result.phases.learned.policySha256, result.phases.observations.policySha256)
  assert.ok(result.audit.every(row => row.receipt.policyAfter === null && row.receipt.trace?.sha256))
  assert.ok(result.copies.every(copy => copy.hardlinks > 0))

  const beforeAudit = await inventory(join(root, 'stores'))
  const assessment = await Effect.runPromise(assessDocumentControls(runtime, root, study, result,
    designBytes, designSha256, externalStages))
  assert.equal(assessment.verdict.status, 'DEVELOPMENT_ONLY')
  assert.equal(assessment.auditCensus.status, 'OBSERVED_THRESHOLDS_MISSED')
  assert.equal(assessment.auditCensus.auditGroups, 2)
  assert.ok(assessment.auditCensus.comparisons.every(pair => pair.qualityMet && !pair.costMet))
  assert.equal(assessment.auditCensus.comparisons.find(pair => pair.baseline === 'parent').totalTokenReduction, -1)
  assert.equal(assessment.wireEvidence.length, 12)
  const captured = await inspectDocumentWire(wireRoot, registration)
  assert.equal(captured.observedResponses, 12)
  verifyDocumentWireAudit(captured, assessment.wireEvidence)
  assert.ok(assessment.wireEvidence.every(row => row.usage.status === 'REPORTED' && row.usage.tokens === 40))
  assert.deepEqual(assessment.verifiedUpdates.map(update => [update.caseId, update.before.revisionId, update.after.revisionId]),
    study.cases.slice(0, 2).map((item, index) => [item.id, index, index + 1]))
  assert.equal(assessment.verifiedUpdates.at(-1).policySha256, result.phases.learned.policySha256)
  assert.equal(new Set(assessment.verifiedUpdates.map(update => update.feedbackSha256)).size, 2)
  assert.equal(assessment.measurements.stageTokens.parent.acquisition, 0)
  assert.ok(arms.filter(arm => arm !== 'parent').every(arm => assessment.measurements.stageTokens[arm].acquisition === 80))
  assert.ok(assessment.verdict.armTotals.every(row => row.totalTokens === (row.arm === 'parent' ? 80 : 160)))
  await assert.rejects(Effect.runPromise(assessDocumentControls(runtime, root, study,
    { ...result, phases: { ...result.phases, parent: result.phases.learned } }, designBytes, designSha256, externalStages)),
  /Reopened policy differs/)
  await assert.rejects(Effect.runPromise(assessDocumentControls(runtime, root, study,
    { ...result, trainingReceipts: [...result.trainingReceipts].reverse() }, designBytes, designSha256, externalStages)),
  /Training receipts do not follow the registered update sequence/)
  const [first, second] = result.trainingReceipts
  const skipped = { ...first, receipt: { ...first.receipt, policyAfter: second.receipt.policyAfter } }
  await assert.rejects(Effect.runPromise(assessDocumentControls(runtime, root, study,
    { ...result, trainingReceipts: [skipped, second] }, designBytes, designSha256, externalStages)),
  /Native W successor is not linked/)
  const [episode, ...rest] = result.audit
  const wrongScope = { ...episode, receipt: { ...episode.receipt, scopeSha256: '0'.repeat(64) } }
  await assert.rejects(Effect.runPromise(assessDocumentControls(runtime, root, study,
    { ...result, audit: [wrongScope, ...rest] }, designBytes, designSha256, externalStages)),
  /Episode differs from the registered operator scope/)
  assert.deepEqual(await inventory(join(root, 'stores')), beforeAudit)

  leaveUsageMissing = true
  const firstRequests = wire.splice(0)
  const incompleteRoot = join(directory, 'study-missing-usage')
  const incomplete = await Effect.runPromise(runDocumentControls(runtime, incompleteRoot, study, model, httpFor))
  assert.equal(wire.length, firstRequests.length)
  assert.notEqual(result.observations.sha256, incomplete.observations.sha256)
  for (const [index, row] of wire.entries()) {
    assert.deepEqual([row.caseId, row.arm, row.mode], [firstRequests[index].caseId, firstRequests[index].arm, firstRequests[index].mode])
    assert.ok(row.request.equals(firstRequests[index].request), 'Request bytes drifted for ' + row.arm + '/' + row.caseId)
  }
  assert.ok(result.trainingReceipts.every((row, index) => row.receipt.trace.sha256 !== incomplete.trainingReceipts[index].receipt.trace.sha256))
  const audited = await Effect.runPromise(assessDocumentControls(runtime, incompleteRoot, study, incomplete,
    designBytes, designSha256, externalStages))
  assert.equal(audited.verdict.status, 'INCOMPLETE')
  assert.deepEqual(audited.verdict.comparisons, [])
  assert.equal(audited.auditCensus.status, 'INCOMPLETE')
  assert.deepEqual(audited.auditCensus.comparisons, [])
  const unmeasured = audited.measurements.rows.filter(row => row.evaluationTokens === null)
  assert.equal(unmeasured.length, 1)
  assert.equal(unmeasured[0].arm, 'parent')
  assert.equal(unmeasured[0].outcome, 'OBSERVED')
})
