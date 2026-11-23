import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { renderContextPrompt } from '../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js'
import { documentWireSchedule } from './scifact-document-controls.mjs'
import { auditPreflightDecision, runDocumentFromWire, verifyAuditPreflight } from './scifact-document-cli.mjs'
import { previewDocumentAudit } from './scifact-audit-preview.mjs'
import { loadRuntime } from './run.mjs'
import { createDocumentWireLedger, openDocumentWireContinuation } from './scifact-wire-ledger.mjs'
import { sha256 } from './domain.mts'

const archiveRoot = process.env.HSWM_SCIFACT_ARCHIVE_ROOT
const cli = fileURLToPath(new URL('./scifact-document-cli.mjs', import.meta.url))
const exec = promisify(execFile)
const call = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args], { timeout: 45000 })).stdout)
const jsonFile = async path => JSON.parse(await readFile(path, 'utf8'))
const studySettings = { trainCount: 2, auditCount: 2, phase: 'DEVELOPMENT', familyAlpha: 0.05,
  noninferiorityMargin: 0.05, minimumTokenReduction: 0.05, maximumTotalTokens: 20000, maximumEvaluationTokensPerGroup: 6000 }

test('audit preflight keeps unaccounted costs distinct from a confirmed futility stop', () => {
  const fit = { status: 'AUDIT_RESERVATIONS_FIT_HISTORICAL_TOKENIZER' }
  const omitted = { baseline: 'parent', omittedStageBasis: 'EXCLUDES_OMITTED_STAGE_COSTS', declaredCostBoundRuledOut: true }
  assert.deepEqual(auditPreflightDecision(fit, { comparisons: [omitted] }), { status: 'NO_PREFLIGHT_BLOCKER' })
  const complete = { ...omitted, omittedStageBasis: 'ALL_STAGES_ACCOUNTED' }
  assert.deepEqual(auditPreflightDecision(fit, { comparisons: [complete] }),
    { status: 'AUDIT_PREFLIGHT_COST_RULED_OUT', baselines: ['parent'] })
  assert.deepEqual(auditPreflightDecision({ status: 'AUDIT_REQUEST_LIMIT_EXCEEDED' }, { comparisons: [] }),
    { status: 'AUDIT_PREFLIGHT_BUDGET_BLOCKED', reason: 'AUDIT_REQUEST_LIMIT_EXCEEDED' })
})

test('the compact profile binds W selection to the literal document and exact role occurrences', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 105000
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-compact-cli-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'study'), settings = join(directory, 'settings.json')
  await writeFile(settings, JSON.stringify({ ...studySettings, operatorProfile: 'COMPACT_SHORT', costMethod: 'EMPIRICAL_BERNSTEIN' }))
  const preview = await call('preview-design', `${archiveRoot}/judgment-scifact-v1`, archiveRoot, settings)
  assert.equal(preview.cost.method, 'EMPIRICAL_BERNSTEIN')
  assert.equal(preview.cost.variableTokenErrorRadius, null)
  assert.ok(preview.cost.minimumVariableTokenErrorRadius > 0)
  await call('prepare', root, `${archiveRoot}/judgment-scifact-v1`, archiveRoot, settings)
  const registered = await jsonFile(join(root, 'plan.json'))
  assert.equal(registered.study.plan.operatorProfile, 'COMPACT_SHORT')
  assert.equal(registered.design.costMethod, 'EMPIRICAL_BERNSTEIN')
  const verified = await call('rehearse', root)
  assert.equal(verified.modelCalls, 0)
  assert.equal(verified.verifiedPolicyUpdates, 2)
  assert.equal(verified.verifiedWireCount, 12)
  const saved = (await jsonFile(join(root, 'rehearsal', 'result.json'))).result
  const presentations = []
  for (const row of saved.trainingReceipts) {
    const objects = join(root, 'rehearsal', 'stores', 'learned', 'objects')
    const trace = await jsonFile(join(objects, row.receipt.trace.sha256))
    const request = await jsonFile(join(objects, trace.requestContent.sha256))
    presentations.push(request.presentation)
    if (request.presentation !== 'document_compact_fields_v1') continue
    const { payload } = request.assembly
    const nativeEvent = JSON.parse(payload.event)
    const compact = JSON.parse(request.prompt)
    assert.equal(compact.event.question, nativeEvent.question)
    assert.equal(compact.event.source.contentUtf8, nativeEvent.source.contentUtf8)
    assert.deepEqual(compact.frames.map(frame => frame.semanticText), payload.frames.map(frame => frame.relation.semantic.semanticText))
    assert.deepEqual(compact.frames.map(frame => frame.roles), payload.frames.map(frame =>
      frame.roles.map(({ role, contentUtf8 }) => ({ role, contentUtf8 }))))
    assert.deepEqual(compact.frames.map(frame => frame.exceptionRoleIndices), [[[3]]])
    const tampered = { ...nativeEvent, source: { ...nativeEvent.source, contentUtf8: nativeEvent.source.contentUtf8 + '!' } }
    assert.equal(renderContextPrompt({ payload: { ...payload, event: JSON.stringify(tampered) } }, request.presentation)._tag, 'Left')
  }
  assert.deepEqual(presentations, ['document_training_fields_v1', 'document_compact_fields_v1'])
  assert.deepEqual(await call('check', root, 'rehearsal'), verified)
  registered.design.costMethod = 'HOEFFDING'
  await writeFile(join(root, 'plan.json'), JSON.stringify(registered))
  await assert.rejects(call('check', root, 'rehearsal'), error => /Plan or source\/design binding differs/.test(error.stderr))
})

test('offline design preview uses the actual corpus and catches impossible packet and reservation choices before a run', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 95000
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-design-cli-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const settings = join(directory, 'settings.json')
  const source = `${archiveRoot}/judgment-scifact-v1`
  const preview = () => call('preview-design', source, archiveRoot, settings)
  const scenario = { ...studySettings, auditCount: 99, phase: 'CONFIRMATORY' }
  await writeFile(settings, JSON.stringify({ ...scenario, qualityMethod: 'PAIRED_BINOMIAL_IID' }))
  const paired = await preview()
  assert.equal(paired.status, 'OFFLINE_DESIGN_PREVIEW')
  assert.equal(paired.auditCensus, undefined)
  assert.equal(paired.actualProviderCalls, 0)
  assert.equal(paired.quality.minimumAuditGroupsAtTies, 99)
  assert.ok(paired.quality.lowerAtTies > -0.05)
  assert.equal(paired.quality.minimumFitsAvailablePool, true)
  assert.equal(paired.observations.status, 'WITHIN_PACKET_LIMIT')
  assert.equal(paired.budget.maximumCalls, 497)
  assert.equal(paired.budget.requiredOutputCeilings, 190848)
  assert.equal(paired.budget.admitsOutputCeilings, false)
  assert.equal(paired.cost.impossibleWithIdenticalPromptsAndMatchedStageCosts, true)
  const reachable = await call('preview-activation', source, archiveRoot, settings)
  assert.equal(reachable.status, 'OFFLINE_BINARY_ACTIVATION_REACHABILITY')
  assert.equal(reachable.studyPlanSha256, paired.studyPlanSha256)
  assert.equal(reachable.actualProviderCalls, 0)
  assert.deepEqual(reachable.observationControlOperatorCounts, { short: 99, 'premise-check': 0 })
  assert.equal(new Set(reachable.operatorPrompts.map(item => item.promptSha256)).size, 2)
  assert.deepEqual(reachable.scenarios.map(path => [path.rewards, path.changedPrompts, path.costCertificateImpossibleUnderMatchedStageCosts]), [
    [[0, 0], 0, true], [[0, 1], 99, false], [[1, 0], 0, true], [[1, 1], 51, false]
  ])
  assert.ok(reachable.scenarios.every(path => path.samePrompts + path.changedPrompts === 99))
  const underfunded = join(directory, 'underfunded')
  await assert.rejects(call('prepare', underfunded, source, archiveRoot, settings), error => /cannot cover the output reservations/.test(error.stderr))
  await assert.rejects(access(underfunded), { code: 'ENOENT' })

  await writeFile(settings, JSON.stringify({ ...scenario, qualityMethod: 'HOEFFDING' }))
  const hoeffding = await preview()
  assert.equal(hoeffding.poolSha256, paired.poolSha256)
  assert.equal(hoeffding.quality.minimumAuditGroupsAtTies, 3506)
  assert.equal(hoeffding.quality.minimumFitsAvailablePool, false)

  await writeFile(settings, JSON.stringify({ ...scenario, auditCount: paired.availableAuditGroups,
    operatorProfile: 'COMPACT_SHORT', maximumTotalTokens: 4200360, maximumEvaluationTokensPerGroup: 3480 }))
  const census = await preview()
  assert.equal(census.auditCensus.scope, 'FROZEN_SCREENED_LOCAL_SCIFACT_AUDIT_GROUPS')
  assert.equal(census.auditCensus.poolSha256, paired.poolSha256)
  assert.equal(census.auditCensus.auditGroups, census.availableAuditGroups)
  assert.equal(census.auditCensus.studyPlanSha256, census.studyPlanSha256)
  assert.equal(census.auditCensus.trainingGroups, 2)
  assert.match(census.auditCensus.auditGroupsSha256, /^[a-f0-9]{64}$/)
  assert.equal(census.actualProviderCalls, 0)

  await writeFile(settings, JSON.stringify({ ...studySettings, trainCount: 100, maximumTotalTokens: 200000 }))
  const oversized = await preview()
  assert.equal(oversized.observations.status, 'IMPOSSIBLE_PACKET_SIZE')
  assert.ok(oversized.observations.minimumBytes > oversized.observations.limitBytes)
  assert.equal(oversized.budget.admitsOutputCeilings, true)
  await assert.rejects(call('preview-activation', source, archiveRoot, settings), error => /limited to eight training groups/.test(error.stderr))
  const destination = join(directory, 'oversized')
  await assert.rejects(call('prepare', destination, source, archiveRoot, settings), error => /Minimum training observation packet exceeds/.test(error.stderr))
  await assert.rejects(access(destination), { code: 'ENOENT' })
})

test('CLI prepares a locked plan, rehearses locally and rejects an unauthorized live run', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 100000
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-cli-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'study'), settings = join(directory, 'settings.json')
  await writeFile(settings, JSON.stringify(studySettings))
  const prepared = await call('prepare', root, `${archiveRoot}/judgment-scifact-v1`, archiveRoot, settings)
  assert.equal(prepared.modelCalls, 0)
  assert.equal(prepared.maximumCalls, 12)
  const storage = await call('inspect-live', root)
  assert.equal(storage.status, 'NO_COMPLETION_LEDGER')
  assert.equal(storage.dispatchIntents, 0)
  assert.equal(storage.observedResponses, 0)
  assert.equal(storage.newCalls, 0)
  await assert.rejects(call('run', root), error => /NOT_READY: missing, revoked/.test(error.stderr))
  await assert.rejects(call('train-live', root), error => /NOT_READY: missing, revoked/.test(error.stderr))
  await assert.rejects(call('resume-live', root), error => /NOT_READY: missing, revoked/.test(error.stderr))
  await assert.rejects(access(join(root, 'live-started.json')), error => error.code === 'ENOENT')

  const rehearsed = await call('rehearse', root)
  assert.equal(rehearsed.mode, 'rehearsal')
  assert.equal(rehearsed.modelCalls, 0)
  assert.equal(rehearsed.verifiedWireCount, 12)
  assert.equal(rehearsed.verifiedPolicyUpdates, 2)
  assert.equal(rehearsed.verifiedTokens, null)
  assert.equal(rehearsed.verdict, 'INCOMPLETE')
  assert.equal(rehearsed.registeredDesignSha256, prepared.designSha256)
  assert.deepEqual(await call('check', root, 'rehearsal'), rehearsed)
  assert.deepEqual(await call('inspect-live', root), storage)
  await assert.rejects(call('rehearse', root), error => /EEXIST/.test(error.stderr))

  const registered = JSON.parse(await readFile(join(root, 'access.json'), 'utf8'))
  assert.equal(registered.revoked, true)
  assert.equal(registered.planSha256, prepared.planSha256)

  const plan = JSON.parse(await readFile(join(root, 'plan.json'), 'utf8'))
  const schedule = documentWireSchedule(plan.study.plan.schedule)
  const wire = await createDocumentWireLedger(join(root, 'live-wire'), { planSha256: prepared.planSha256,
    schedule, maxOutputTokens: plan.target.max_tokens, maximumTokensPerGroup: plan.design.maximumEvaluationTokensPerGroup,
    maximumTotalTokens: plan.maximumTotalTokens })
  await assert.rejects(wire.capture(schedule[0], Buffer.from('{}'), { count: 10, max_model_len: 4096 },
    async () => { throw new Error('Fixture stops before the transport') }, async () => assert.fail('no provider dispatch')),
  /Fixture stops before the transport/)
  const interrupted = await call('inspect-live', root)
  assert.equal(interrupted.status, 'COMPLETION_DELIVERY_UNRESOLVED')
  assert.equal(interrupted.dispatchIntents, 1)
  assert.equal(interrupted.observedResponses, 0)
  assert.equal(interrupted.newCalls, 0)
  const noReplay = join(directory, 'no-replay')
  const unresolved = await call('replay-known', root, noReplay)
  assert.equal(unresolved.status, 'NO_RECORDED_COMPLETION_RESPONSES')
  assert.equal(unresolved.unresolved.number, 1)
  assert.equal(unresolved.newCalls, 0)
  await assert.rejects(access(noReplay), { code: 'ENOENT' })
  await assert.rejects(call('run', root), error => /NOT_READY: missing, revoked/.test(error.stderr))
})

test('CLI rebuilds only the verified native prefix and reconciles a complete offline replay', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 145000
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-replay-cli-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'source'), settings = join(directory, 'settings.json')
  await writeFile(settings, JSON.stringify(studySettings))
  const prepared = await call('prepare', root, `${archiveRoot}/judgment-scifact-v1`, archiveRoot, settings)
  const original = await call('rehearse', root)
  assert.equal(original.verifiedWireCount, 12)
  const plan = await jsonFile(join(root, 'plan.json'))
  const saved = (await jsonFile(join(root, 'rehearsal', 'result.json'))).result
  const schedule = documentWireSchedule(plan.study.plan.schedule)
  const rows = [...saved.trainingReceipts.map(row => ({ ...row, arm: 'learned' })), ...saved.audit]
  const wireRoot = join(root, 'live-wire')
  const registration = { planSha256: prepared.planSha256, schedule,
    maxOutputTokens: plan.target.max_tokens, maximumTokensPerGroup: plan.design.maximumEvaluationTokensPerGroup,
    maximumTotalTokens: plan.maximumTotalTokens }
  const wire = await createDocumentWireLedger(wireRoot, registration)
  const fixtureWire = async index => {
    const row = rows[index]
    const objects = join(root, 'rehearsal', 'stores', row.arm, 'objects')
    const trace = await jsonFile(join(objects, row.receipt.trace.sha256))
    const request = await readFile(join(objects, trace.transport.request.sha256))
    const response = await jsonFile(join(objects, trace.transport.response.sha256))
    const fixtureReply = Buffer.from(JSON.stringify({ ...response, usage: { prompt_tokens: 17, completion_tokens: 23, total_tokens: 40 } }))
    assert.deepEqual([row.arm, row.caseId, row.receipt.mode], [schedule[index].arm, schedule[index].caseId, schedule[index].mode])
    return { request, fixtureReply }
  }
  const add = async index => {
    const { request, fixtureReply } = await fixtureWire(index)
    await wire.capture(schedule[index], request, { count: 17, max_model_len: 4096 }, async () => {}, async () => fixtureReply)
  }
  await add(0)
  await assert.rejects(call('replay-known', root, join(root, 'forbidden')), error => /outside the recorded study root/.test(error.stderr))
  const duringTraining = join(directory, 'training-prefix')
  const training = await call('replay-known', root, duringTraining)
  assert.equal(training.status, 'REPLAYED_RECORDED_PREFIX')
  assert.equal(training.replayed, 1)
  assert.equal(training.verifiedPolicyUpdates, 1)
  assert.equal(training.newCalls, 0)
  assert.deepEqual(training.nextEpisode, schedule[1])
  const trained = (await jsonFile(join(duringTraining, 'result.json'))).result
  assert.equal(trained.observations, null)
  assert.equal(trained.trainingReceipts[0].receipt.policyAfter.revisionId, 1)
  assert.deepEqual(trained.audit, [])
  await assert.rejects(access(join(duringTraining, 'stores', 'restored')), { code: 'ENOENT' })
  await assert.rejects(call('preview-audit', root, 'unused-tokenizer', 'unused-calibration'),
    error => /requires every recorded TRAIN response and no AUDIT intent/.test(error.stderr))

  const runtime = await Effect.runPromise(loadRuntime())
  const trainingBoundary = await call('inspect-live', root)
  let remainingTraining = 0
  const trainingResume = await runDocumentFromWire(runtime, { root, plan, planSha256: prepared.planSha256 },
    join(directory, 'train-only-continuation'), trainingBoundary, async () => ({ mode }) => ({ postJson: request => Effect.tryPromise(async () => {
      assert.equal(mode, 'TRAIN')
      assert.equal(++remainingTraining, 1)
      const expected = await fixtureWire(1)
      assert.ok(expected.request.equals(request.body))
      return expected.fixtureReply
    }) }), { limit: plan.study.plan.schedule.filter(episode => episode.mode === 'TRAIN').length })
  assert.equal(trainingResume.replayed, 1)
  assert.equal(remainingTraining, 1)
  assert.equal(trainingResume.result.trainingReceipts.length, 2)
  assert.equal(trainingResume.result.audit.length, 0)
  assert.deepEqual(await call('inspect-live', root), trainingBoundary)

  await add(1)
  const trainWire = await call('inspect-live', root)
  const trainSnapshot = join(directory, 'completed-training')
  const restoredTrain = await runDocumentFromWire(runtime, { root, plan, planSha256: prepared.planSha256 }, trainSnapshot, trainWire)
  const limits = { historicalModelLimit: 8192, maxOutputTokens: 384, maximumTokensPerGroup: 6000, maximumTotalTokens: 20000,
    observedTrainingTokens: trainWire.observedTokens }
  const dryRun = limit => Effect.runPromise(previewDocumentAudit(runtime, trainSnapshot, plan.study, restoredTrain.result,
    () => [7, 8, 9], limit))
  const budget = await dryRun(limits)
  assert.equal(budget.status, 'AUDIT_RESERVATIONS_FIT_HISTORICAL_TOKENIZER')
  assert.equal(budget.verifiedRequests, 10)
  assert.equal(budget.maximumTotal, 80 + 10 * 387)
  assert.equal(budget.newCalls, 0)
  for (const [index, measurement] of budget.requests.entries()) {
    const recorded = JSON.parse((await fixtureWire(index + 2)).request)
    assert.deepEqual([measurement.arm, measurement.caseId], [schedule[index + 2].arm, schedule[index + 2].caseId])
    assert.equal(measurement.promptSha256, sha256(recorded.messages[0].content))
  }
  const tooLarge = await dryRun({ ...limits, maximumTokensPerGroup: 386 })
  assert.equal(tooLarge.status, 'AUDIT_REQUEST_LIMIT_EXCEEDED')
  assert.equal(tooLarge.overLimit, 10)
  assert.deepEqual(await call('inspect-live', root), trainWire)
  await add(2)
  const duringAudit = join(directory, 'audit-prefix')
  const audit = await call('replay-known', root, duringAudit)
  assert.equal(audit.status, 'REPLAYED_RECORDED_PREFIX')
  assert.equal(audit.replayed, 3)
  assert.equal(audit.verifiedPolicyUpdates, 2)
  assert.deepEqual(audit.nextEpisode, schedule[3])
  const partlyAudited = (await jsonFile(join(duringAudit, 'result.json'))).result
  assert.equal(partlyAudited.audit.length, 1)
  assert.equal(partlyAudited.audit[0].arm, 'parent')

  const checkpoint = await call('inspect-live', root)
  const preflightInputs = { root, plan, planSha256: prepared.planSha256 }
  const preflightTokenizer = { historicalModelLimit: 8192, tokenize: () => Array(17).fill(7) }
  await assert.rejects(verifyAuditPreflight(runtime, preflightInputs, checkpoint, { ...preflightTokenizer, historicalModelLimit: 400 }),
    /Audit preflight refused continuation: AUDIT_REQUEST_LIMIT_EXCEEDED/)
  const preflight = await verifyAuditPreflight(runtime, preflightInputs, checkpoint, preflightTokenizer)
  assert.equal(preflight.size, 10)
  const altered = new Map([...preflight].map(([key, value]) => [key, { ...value, promptSha256: 'f'.repeat(64) }]))
  const rejectedPath = join(directory, 'altered-preflight')
  await assert.rejects(runDocumentFromWire(runtime, preflightInputs, rejectedPath, checkpoint,
    async () => assert.fail('altered recorded prompt opened the suffix'), { auditRequests: altered }), /Audit request differs from the preflight prompt/)
  assert.deepEqual(await call('inspect-live', root), checkpoint)
  const attempt = `resume-${randomUUID()}`
  await mkdir(join(root, attempt))
  const resumedPath = join(root, attempt, 'live')
  const dispatched = []
  let opened = 0
  const resumed = await runDocumentFromWire(runtime, { root, plan, planSha256: prepared.planSha256 }, resumedPath, checkpoint, async () => {
    opened++
    const meter = await openDocumentWireContinuation(wireRoot, registration, checkpoint)
    return ({ arm, mode, item }) => ({ postJson: request => Effect.tryPromise(async () => {
      const episode = { arm, mode, caseId: item.id }, index = checkpoint.observedResponses + dispatched.length
      const recorded = await fixtureWire(index)
      assert.deepEqual(episode, schedule[index])
      assert.ok(recorded.request.equals(request.body))
      return meter.capture(episode, request.body, { count: 17, max_model_len: 4096 }, async () => {}, async () => {
        dispatched.push(episode)
        return recorded.fixtureReply
      })
    }) })
  }, { auditRequests: preflight })
  assert.equal(opened, 1)
  assert.equal(resumed.replayed, 3)
  assert.deepEqual(dispatched, schedule.slice(3))
  const capture = await call('inspect-live', root)
  assert.deepEqual(capture.attempts.slice(0, 3), checkpoint.attempts)
  assert.equal(capture.observedTokens, 480)
  await writeFile(join(resumedPath, 'result.json'), JSON.stringify({ planSha256: prepared.planSha256, mode: 'live', result: resumed.result,
    execution: { modelCalls: capture.observedResponses, meteredTokens: capture.observedTokens, budgetProblem: capture.budgetProblem } }))
  const resumedAudit = await call('check', root, 'live', attempt)
  assert.equal(resumedAudit.verifiedWireCount, 12)
  assert.equal(resumedAudit.verifiedPolicyUpdates, 2)
  assert.equal(resumedAudit.continuation, attempt)
  const completePath = join(directory, 'complete')
  const complete = await call('replay-known', root, completePath)
  assert.equal(complete.status, 'REPLAYED_COMPLETE_LEDGER')
  assert.equal(complete.replayed, 12)
  assert.equal(complete.verifiedPolicyUpdates, 2)
  assert.equal(complete.newCalls, 0)
  assert.equal(complete.nextEpisode, null)
  assert.equal(complete.reconstructedTraceIdentities, true)
  const replayed = (await jsonFile(join(completePath, 'result.json'))).result
  assert.equal(replayed.audit.length, 10)
  assert.notEqual(replayed.observations.sha256, saved.observations.sha256)
  assert.deepEqual(await call('inspect-live', root), capture)

  const firstIntent = join(wireRoot, '0001-intent.json'), firstReply = join(wireRoot, '0001-response.json')
  const intent = await jsonFile(firstIntent), response = await jsonFile(firstReply)
  const changed = Buffer.concat([Buffer.from(intent.body, 'base64'), Buffer.from('\n')])
  for (const [file, record] of [[firstIntent, { ...intent, body: changed.toString('base64'), bodySha256: sha256(changed) }],
    [firstReply, { ...response, requestSha256: sha256(changed) }]]) {
    await chmod(file, 0o600)
    await writeFile(file, JSON.stringify(record))
    await chmod(file, 0o400)
  }
  const mismatch = join(directory, 'mismatch')
  await assert.rejects(call('replay-known', root, mismatch), error => /differs from the exact recorded completion request/.test(error.stderr))
  await assert.rejects(access(join(mismatch, 'result.json')), { code: 'ENOENT' })
})
