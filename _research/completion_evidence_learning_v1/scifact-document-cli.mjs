#!/usr/bin/env node
/** Prepare, rehearse, run and independently check a bounded SciFact document study. */
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { describeEfficacyDesign, arms } from './efficacy-certificate.mts'
import { boundedJson, io, loadRuntime, save, verifyNativeStorage, withStore } from './run.mjs'
import { pinsFor } from './judgment-run.mjs'
import { loadAvailableSciFact } from './scifact-availability.mjs'
import { documentScheduleGroups, planDocumentStudy } from './scifact-document-study.mjs'
import { maximumReachabilityTraining, previewDocumentActivation, previewDocumentDesign } from './scifact-study-design.mjs'
import { documentWireSchedule, runDocumentControls } from './scifact-document-controls.mjs'
import { assessDocumentControls } from './scifact-document-accounting.mjs'
import { previewAuditCost } from './scifact-audit-cost-envelope.mjs'
import { loadAuditTokenizer, previewDocumentAudit } from './scifact-audit-preview.mjs'
import { createDocumentWireLedger, inspectDocumentWire, openDocumentWireContinuation, readRecordedDocumentResponse,
  requireContinuationBoundary, verifyDocumentWireAudit } from './scifact-wire-ledger.mjs'

const self = fileURLToPath(import.meta.url)
const contract = 'hswm-scifact-document-run/v1'
const target = { base_url: 'http://127.0.0.1:18801/v1', model: 'qwen3-4b-real', max_tokens: 384 }
const scopeContract = 'hswm-scifact-document-scope/v1'
const pending = 'AUTHORIZATION_REQUIRED_FOR_PAST_TRAINING_RESULTS_IN_MODEL_INPUT'
const recipient = 'designated gj3447 HSWM maintainer/operator'
const transmitted = ['selected public claims and abstracts', 'fixed programs', 'prior TRAIN attempts and observed rewards', 'exact native content identities']
const usage = 'preview-design|preview-activation HYDRATED_SCIFACT ARCHIVE_ROOT SETTINGS_JSON | prepare ROOT HYDRATED_SCIFACT ARCHIVE_ROOT SETTINGS_JSON | rehearse ROOT | run|train-live ROOT | check ROOT rehearsal|live [RESUMED_ATTEMPT] | inspect-live ROOT | replay-known ROOT NEW_DIRECTORY | preview-audit ROOT TOKENIZER_DIRECTORY CALIBRATION_JSON | resume-live ROOT [TOKENIZER_DIRECTORY CALIBRATION_JSON]'
const resumeName = /^resume-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const run = effect => Effect.runPromise(effect)
const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const load = async path => parse(await readFile(path))
const insist = (ok, message) => { if (!ok) throw new Error(message) }
const positive = value => Number.isSafeInteger(value) && value > 0
const bytesFor = value => Buffer.from(canonical(value))

async function studyInputs(dataset, archive, settingsPath) {
  const options = await load(settingsPath)
  insist(options.auditPreflight === undefined || typeof options.auditPreflight === 'boolean',
    'Audit preflight must be set to a boolean before registration')
  insist(positive(options.maximumTotalTokens), 'A positive frozen total token budget is required')
  const available = await loadAvailableSciFact(dataset, archive)
  const study = planDocumentStudy(available, options.trainCount, options.auditCount, options.operatorProfile)
  const design = { contract: 'hswm-paired-source-groups/v1', phase: options.phase, familyAlpha: options.familyAlpha,
    ...(options.qualityMethod ? { qualityMethod: options.qualityMethod } : {}),
    ...(options.costMethod === undefined ? {} : { costMethod: options.costMethod }),
    noninferiorityMargin: options.noninferiorityMargin, minimumTokenReduction: options.minimumTokenReduction,
    maximumEvaluationTokensPerGroup: options.maximumEvaluationTokensPerGroup,
    groups: documentScheduleGroups(study.plan.schedule.filter(row => row.mode === 'AUDIT')),
    knownExposureDigests: available.excludedInputDigests }
  const preview = previewDocumentDesign(available, study, design, options.maximumTotalTokens, target.max_tokens)
  return { options, study, design, preview }
}

async function previewActivation(dataset, archive, settingsPath) {
  const { study, design, preview } = await studyInputs(dataset, archive, settingsPath)
  insist(preview.training <= maximumReachabilityTraining, 'Exact binary reachability is limited to eight training groups')
  const root = await mkdtemp(join(tmpdir(), 'hswm-scifact-activation-preview-'))
  try {
    await mkdir(join(root, 'stores'), { mode: 0o700 })
    const native = await run(loadRuntime())
    return await run(withStore(native, root, 'parent', native.CanonicalAtomV2DurableRuntime.pipe(
      Effect.flatMap(runtime => previewDocumentActivation(native, runtime, study, design, target.max_tokens)))))
  } finally { await rm(root, { recursive: true, force: true }) }
}

async function prepare(input, dataset, archive, settingsPath) {
  const root = join(await realpath(dirname(resolve(input))), basename(input))
  const { options, study, design, preview } = await studyInputs(dataset, archive, settingsPath)
  insist(preview.observations.status !== 'IMPOSSIBLE_PACKET_SIZE', 'Minimum training observation packet exceeds the registered input ceiling')
  insist(preview.budget.admitsOutputCeilings, 'Frozen budget cannot cover the output reservations and positive group input')
  const { maximumCalls } = preview.budget
  const plan = { contract, root, target, design, designSha256: sha256(bytesFor(design)), study,
    maximumCalls, maximumTotalTokens: options.maximumTotalTokens, externalStages: options.externalStages ?? {},
    ...(options.auditPreflight === true ? { auditPreflight: true } : {}), pins: await pinsFor([self]) }
  await mkdir(root, { mode: 0o700 })
  const planPath = join(root, 'plan.json')
  await run(save(planPath, plan))
  const planSha256 = sha256(await readFile(planPath))
  await run(save(join(root, 'access.json'), { contract: scopeContract, planSha256, revoked: true, expiresAt: null,
    approvalBasis: pending, recipient, destination: target, purpose: 'Bounded native SciFact document study',
    visibility: 'REGISTERED_PRIVATE_MODEL_ROUTE', scope: transmitted,
    authority: 'Local preparation receipt does not grant provider execution', revocation: 'Set revoked=true before the next request' }))
  return { status: 'PREPARED', planSha256, designSha256: plan.designSha256, maximumCalls, modelCalls: 0 }
}

async function readPlan(path) {
  const root = await realpath(path)
  const bytes = await readFile(join(root, 'plan.json'))
  const plan = parse(bytes)
  insist(plan.contract === contract && plan.root === root && sha256(bytesFor(plan.design)) === plan.designSha256 &&
    sha256(bytesFor(plan.study.plan)) === plan.study.planSha256 && canonical(plan.target) === canonical(target) &&
    Number.isSafeInteger(plan.maximumCalls) && plan.maximumCalls === plan.study.plan.schedule.reduce((count, episode) => count + (episode.mode === 'TRAIN' ? 1 : arms.length), 0) &&
    positive(plan.maximumTotalTokens) && (plan.auditPreflight === undefined || plan.auditPreflight === true), 'Plan or source/design binding differs')
  describeEfficacyDesign(plan.design)
  const expected = await pinsFor([self])
  insist(canonical(expected) === canonical(plan.pins), 'Bound implementation or dependency bytes changed')
  return { root, plan, planSha256: sha256(bytes) }
}

async function access(prepared) {
  const registration = await load(join(prepared.root, 'access.json'))
  insist(registration.contract === scopeContract && registration.revoked === false && registration.planSha256 === prepared.planSha256 &&
    sha256(await readFile(join(prepared.root, 'plan.json'))) === prepared.planSha256 && registration.recipient === recipient &&
    canonical(registration.scope) === canonical(transmitted) && registration.visibility === 'REGISTERED_PRIVATE_MODEL_ROUTE' &&
    canonical(registration.destination) === canonical(target) && Date.now() < Date.parse(registration.expiresAt) &&
    typeof registration.approvalBasis === 'string' && registration.approvalBasis.trim() && registration.approvalBasis !== pending,
  'NOT_READY: missing, revoked, expired or changed provider authorization')
}

async function managedAccess(prepared) {
  await access(prepared)
  insist(process.env.STORAGE_ARTIFACT_DIR && dirname(prepared.root) === await realpath(process.env.STORAGE_ARTIFACT_DIR),
    'Live study must be an immediate child of the managed artifact directory')
}

const verifyModel = async () => {
  const response = await fetch(`${target.base_url}/models`, { signal: AbortSignal.timeout(8000) })
  insist(response.ok, 'NOT_READY: model registration lookup failed')
  const catalog = await boundedJson(response)
  insist(catalog.data?.length === 1 && catalog.data[0].id === target.model, 'NOT_READY: registered model differs')
}

const wireDirectory = prepared => join(prepared.root, 'live-wire')
const wireRegistration = ({ plan, planSha256 }) => {
  const schedule = documentWireSchedule(plan.study.plan.schedule)
  insist(schedule.length === plan.maximumCalls, 'Completion schedule differs from the registered call limit')
  return { planSha256, schedule, maxOutputTokens: target.max_tokens,
    maximumTokensPerGroup: plan.design.maximumEvaluationTokensPerGroup, maximumTotalTokens: plan.maximumTotalTokens }
}
const readWire = prepared => inspectDocumentWire(wireDirectory(prepared), wireRegistration(prepared))
const trainingCountFor = plan => plan.study.plan.schedule.filter(row => row.mode === 'TRAIN').length

function requireTrainWire(plan, wire) {
  const count = trainingCountFor(plan)
  insist(count > 0 && wire.observedResponses === count && wire.dispatchIntents === count && wire.unresolved === null,
    'Audit preview requires every recorded TRAIN response and no AUDIT intent')
  return count
}

async function auditTraining(runtime, root, plan, result, wire) {
  const count = requireTrainWire(plan, wire)
  const verified = await run(assessDocumentControls(runtime, root, plan.study, result, bytesFor(plan.design),
    plan.designSha256, plan.externalStages, count))
  verifyDocumentWireAudit(wire, verified.wireEvidence, { allowPrefix: true })
  return verified
}

function measuredTransport(native, prepared, ledger, auditRequests) {
  return ({ arm, mode, item }) => ({ postJson: request => io(async () => {
    const episode = { arm, mode, caseId: item.id }
    await access(prepared)
    ledger.checkEpisode(episode)
    const rawRequest = Buffer.from(request.body), body = parse(rawRequest)
    insist(request.url === `${target.base_url}/chat/completions` && body.model === target.model &&
      body.max_tokens === target.max_tokens, 'Provider request differs from its registration')
    const response = await fetch('http://127.0.0.1:18801/tokenize', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: body.model, messages: body.messages }),
      signal: AbortSignal.timeout(8000) })
    insist(response.ok, 'Tokenizer unavailable')
    const tokenized = await boundedJson(response)
    if (auditRequests && mode === 'AUDIT') {
      const expected = auditRequests.get(auditKey(episode))
      insist(expected && tokenized.count === expected.inputTokens, 'Provider token count differs from the approved audit preview')
    }
    return ledger.capture(episode, rawRequest, tokenized, () => access(prepared),
      bytes => run(native.NativeAdaptiveHttpClient.postJson({ ...request, body: bytes, timeoutMs: 60000 })))
  }).pipe(Effect.mapError(error => new native.AdaptiveExecutorError({ code: 'HTTP_FAILED', detail: String(error) }))) })
}

const scripted = ({ item }) => ({ postJson: () => Effect.sync(() => {
  const prediction = { SUPPORTED: 'S', REFUTED: 'R', INSUFFICIENT: 'U' }[item.expected.relation]
  const indices = prediction === 'U' ? 'none' : item.rationales[0].join(',')
  return bytesFor({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: `EVIDENCE: ${indices}` }) } }] })
}) })

async function saveTrainingResult(runtime, prepared, root, result, wire, recovered) {
  const verified = await auditTraining(runtime, root, prepared.plan, result, wire)
  const report = { status: 'TRAIN_PREFIX_VERIFIED', modelCalls: wire.observedResponses, observedTokens: wire.observedTokens,
    budgetProblem: wire.budgetProblem, verifiedPolicyUpdates: verified.verifiedUpdates.length,
    pendingAuditRequests: prepared.plan.maximumCalls - wire.observedResponses, sourcePlanSha256: prepared.planSha256, ...recovered }
  await run(save(join(root, 'training-result.json'), { report, result }))
  return report
}

async function execute(input, mode, trainingOnly = false) {
  const prepared = await readPlan(input), plan = prepared.plan
  let runtime
  if (mode === 'live') {
    await managedAccess(prepared)
    insist(trainingOnly || !plan.auditPreflight, 'Registered audit preflight requires train-live before resume-live')
    runtime = await run(loadRuntime())
  } else {
    insist(plan.design.phase === 'DEVELOPMENT', 'Rehearsal requires a DEVELOPMENT plan')
    runtime = await run(loadRuntime())
  }
  const root = join(prepared.root, mode)
  await run(save(join(prepared.root, `${mode}-started.json`), { planSha256: prepared.planSha256, startedAt: new Date().toISOString() }))
  if (mode === 'live') {
    await run(verifyNativeStorage(prepared.root, runtime.NodePosixFileSystem))
    await access(prepared)
    await verifyModel()
  }
  const ledger = mode === 'live' ? await createDocumentWireLedger(wireDirectory(prepared), wireRegistration(prepared)) : null
  const result = await run(runDocumentControls(runtime, root, plan.study, target,
    ledger ? measuredTransport(runtime, prepared, ledger) : scripted, trainingOnly ? trainingCountFor(plan) : undefined))
  const wire = ledger ? await readWire(prepared) : null
  if (trainingOnly) return saveTrainingResult(runtime, prepared, root, result, wire)
  if (wire) insist(wire.complete, 'Completed native run is missing provider wire records')
  await run(save(join(root, 'result.json'), { planSha256: prepared.planSha256, mode, result,
    execution: wire ? { modelCalls: wire.observedResponses, meteredTokens: wire.observedTokens, budgetProblem: wire.budgetProblem }
      : { modelCalls: 0, meteredTokens: null, budgetProblem: null } }))
  return check(input, mode)
}

async function check(input, mode, continuation) {
  insist(mode === 'rehearsal' || mode === 'live', 'Choose rehearsal or live')
  insist(continuation === undefined || mode === 'live' && resumeName.test(continuation), 'Choose a recorded live continuation attempt')
  const prepared = await readPlan(input), plan = prepared.plan
  const root = continuation === undefined ? join(prepared.root, mode) : join(prepared.root, continuation, 'live')
  if (continuation !== undefined) insist(await realpath(root) === root, 'Live continuation is outside the registered study')
  const recorded = await load(join(root, 'result.json'))
  insist(recorded.planSha256 === prepared.planSha256 && recorded.mode === mode, 'Saved result differs from the prepared run')
  const runtime = await run(loadRuntime())
  const outcome = await run(assessDocumentControls(runtime, root, plan.study, recorded.result,
    bytesFor(plan.design), plan.designSha256, plan.externalStages))
  if (mode === 'live') {
    const wire = await readWire(prepared)
    verifyDocumentWireAudit(wire, outcome.wireEvidence)
    insist(recorded.execution.modelCalls === wire.observedResponses && recorded.execution.meteredTokens === wire.observedTokens &&
      recorded.execution.budgetProblem === wire.budgetProblem, 'Recorded provider spend differs from the durable wire ledger')
  }
  const costs = outcome.wireEvidence.map(item => item.usage.tokens)
  const known = costs.every(value => value !== null)
  const summed = known ? costs.reduce((sum, value) => sum + value, 0) : null
  const total = Number.isSafeInteger(summed) ? summed : null
  const budgetProblem = mode === 'live' && total !== null && total > plan.maximumTotalTokens
    ? 'ACTUAL_TOKEN_LIMIT_EXCEEDED' : recorded.execution.budgetProblem
  return { mode, registeredDesignSha256: plan.designSha256, modelCalls: recorded.execution.modelCalls,
    verifiedWireCount: outcome.wireEvidence.length, verifiedTokens: total,
    verifiedPolicyUpdates: outcome.verifiedUpdates.length,
    ...(continuation === undefined ? {} : { continuation }),
    ...(outcome.auditCensus && !budgetProblem ? { auditCensus: outcome.auditCensus } : {}),
    verdict: budgetProblem ?? outcome.verdict.status }
}

/** Replay the captured bytes first, then invoke a caller-owned port only at the untouched suffix. */
export async function runDocumentFromWire(runtime, prepared, root, wire, openSuffix, { auditRequests, limit } = {}) {
  if (openSuffix) requireContinuationBoundary(wire)
  const registration = wireRegistration(prepared)
  let consumed = 0, rejection = null, suffix = null
  const transport = context => ({ postJson: request => Effect.gen(function* () {
    if (auditRequests && context.mode === 'AUDIT') {
      yield* io(async () => checkAuditPrompt(auditRequests, { arm: context.arm, caseId: context.item.id }, request.body))
    }
    if (openSuffix && consumed === wire.observedResponses) {
      if (suffix === null) suffix = yield* io(openSuffix)
      return yield* suffix(context).postJson(request)
    }
    const attempt = wire.attempts[consumed]
    const response = yield* io(async () => {
      insist(attempt?.arm === context.arm && attempt.mode === context.mode && attempt.caseId === context.item.id,
        'Rebuilt episode is outside the verified response prefix')
      return readRecordedDocumentResponse(wireDirectory(prepared), registration, attempt, request.body)
    })
    consumed++
    return response
  }).pipe(Effect.tapError(error => Effect.sync(() => { rejection = error }))) })
  const result = await run(runDocumentControls(runtime, root, prepared.plan.study, target, transport,
    openSuffix ? limit : wire.observedResponses)).catch(error => { throw rejection ?? error })
  insist(consumed === wire.observedResponses, 'Replay did not consume every verified response exactly once')
  return { result, replayed: consumed }
}

async function replayKnown(input, output) {
  const prepared = await readPlan(input), { plan, planSha256 } = prepared
  const wire = await readWire(prepared)
  const nextEpisode = wireRegistration(prepared).schedule[wire.observedResponses] ?? null
  const boundary = { nextEpisode, unresolved: wire.unresolved, budgetProblem: wire.budgetProblem, newCalls: 0 }
  if (wire.observedResponses === 0) return { status: 'NO_RECORDED_COMPLETION_RESPONSES', replayed: 0, ...boundary }
  const requested = resolve(output)
  const root = join(await realpath(dirname(requested)), basename(requested))
  const fromSource = relative(prepared.root, root)
  insist(isAbsolute(fromSource) || fromSource === '..' || fromSource.startsWith(`..${sep}`),
    'Replay destination must be outside the recorded study root')
  const runtime = await run(loadRuntime())
  const { result, replayed } = await runDocumentFromWire(runtime, prepared, root, wire)
  const audited = await run(assessDocumentControls(runtime, root, plan.study, result, bytesFor(plan.design),
    plan.designSha256, plan.externalStages, wire.observedResponses))
  verifyDocumentWireAudit(wire, audited.wireEvidence, { allowPrefix: true })
  insist(canonical(await readWire(prepared)) === canonical(wire), 'Recorded completion boundary changed during replay')
  const report = { status: wire.complete ? 'REPLAYED_COMPLETE_LEDGER' : 'REPLAYED_RECORDED_PREFIX', ...boundary,
    sourcePlanSha256: planSha256, sourceWireSha256: sha256(bytesFor(wire)), replayed,
    verifiedPolicyUpdates: audited.verifiedUpdates.length, reconstructedTraceIdentities: true }
  await run(save(join(root, 'result.json'), { contract: 'hswm-scifact-recorded-replay/v1', report, result }))
  return report
}

const auditKey = ({ arm, caseId }) => canonical([arm, caseId])

function checkAuditPrompt(requests, episode, body) {
  const expected = requests.get(auditKey(episode))
  const messages = parse(body).messages
  insist(expected && Array.isArray(messages) && messages.length === 1 && messages[0].role === 'user' &&
    typeof messages[0].content === 'string' && sha256(messages[0].content) === expected.promptSha256,
    'Audit request differs from the preflight prompt')
}

/** Future or omitted stage costs may change the comparison. */
export function auditPreflightDecision(budget, cost) {
  if (budget.status !== 'AUDIT_RESERVATIONS_FIT_HISTORICAL_TOKENIZER') {
    return { status: 'AUDIT_PREFLIGHT_BUDGET_BLOCKED', reason: budget.status }
  }
  const ruledOut = cost.comparisons.filter(row => row.omittedStageBasis === 'ALL_STAGES_ACCOUNTED' &&
    row.declaredCostBoundRuledOut).map(row => row.baseline)
  return ruledOut.length === 0 ? { status: 'NO_PREFLIGHT_BLOCKER' } :
    { status: 'AUDIT_PREFLIGHT_COST_RULED_OUT', baselines: ruledOut }
}

function verifiedTrainingPrefix(plan, wire) {
  const count = trainingCountFor(plan)
  const attempts = wire.attempts.slice(0, count)
  insist(count > 0 && attempts.length === count && attempts.every(row => row.mode === 'TRAIN' && positive(row.usage.tokens)),
    'Audit preflight requires every verified TRAIN response')
  const observedTokens = attempts.reduce((total, row) => total + row.usage.tokens, 0)
  insist(Number.isSafeInteger(observedTokens), 'Recorded TRAIN usage exceeds exact token accounting')
  return { ...wire, attempts, complete: false, unresolved: null, dispatchIntents: count,
    observedResponses: count, observedTokens, budgetProblem: null }
}

async function previewRecordedAudit(runtime, prepared, wire, training, tokenizer) {
  const { plan } = prepared
  const { tokenize, historicalModelLimit, ...calibration } = tokenizer
  const temporary = await mkdtemp(join(tmpdir(), 'hswm-scifact-audit-preview-'))
  try {
    const root = join(temporary, 'train-replay')
    const { result, replayed } = await runDocumentFromWire(runtime, prepared, root, training)
    const verified = await auditTraining(runtime, root, plan, result, training)
    const registration = wireRegistration(prepared)
    const budget = await run(previewDocumentAudit(runtime, root, plan.study, result, tokenize, {
      historicalModelLimit, maxOutputTokens: registration.maxOutputTokens, maximumTokensPerGroup: registration.maximumTokensPerGroup,
      maximumTotalTokens: registration.maximumTotalTokens, observedTrainingTokens: training.budgetProblem === null ? training.observedTokens : null
    }))
    const auditCost = previewAuditCost(plan.design, budget.requests, verified.measurements.stageTokens, registration.maxOutputTokens)
    insist(canonical(await readWire(prepared)) === canonical(wire), 'Recorded completion boundary changed during audit preview')
    return { ...budget, auditCost, auditDecision: auditPreflightDecision(budget, auditCost),
      sourcePlanSha256: prepared.planSha256, sourceWireSha256: sha256(bytesFor(wire)),
      replayedTrainResponses: replayed, verifiedPolicyUpdates: verified.verifiedUpdates.length,
      calibration: { ...calibration, historicalModelLimit },
      contextLimitBasis: 'HISTORICAL_TOKENIZER_REPLAY_CURRENT_PROVIDER_NOT_PROBED' }
  } finally { await rm(temporary, { recursive: true, force: true }) }
}

async function previewAudit(input, tokenizerDirectory, calibrationPath) {
  const prepared = await readPlan(input)
  const wire = await readWire(prepared)
  requireTrainWire(prepared.plan, wire)
  const tokenizer = await loadAuditTokenizer(tokenizerDirectory, calibrationPath)
  const runtime = await run(loadRuntime())
  return previewRecordedAudit(runtime, prepared, wire, wire, tokenizer)
}

export async function verifyAuditPreflight(runtime, prepared, wire, tokenizer) {
  requireContinuationBoundary(wire)
  const training = verifiedTrainingPrefix(prepared.plan, wire)
  const preview = await previewRecordedAudit(runtime, prepared, wire, training, tokenizer)
  const { auditDecision } = preview
  if (auditDecision.status !== 'NO_PREFLIGHT_BLOCKER') {
    throw new Error(`Audit preflight refused continuation: ${auditDecision.reason ?? auditDecision.baselines.join(', ')}`)
  }
  const requests = new Map(preview.requests.map(row => [auditKey(row), row]))
  for (const attempt of wire.attempts.slice(training.observedResponses)) {
    insist(requests.get(auditKey(attempt))?.inputTokens === attempt.promptTokens,
      'Previously dispatched audit token count differs from preflight')
  }
  return requests
}

async function resumeLive(input, tokenizerDirectory, calibrationPath) {
  const prepared = await readPlan(input)
  await managedAccess(prepared)
  const started = await load(join(prepared.root, 'live-started.json'))
  insist(started.planSha256 === prepared.planSha256, 'Original live start differs from the registered study')
  const wire = await readWire(prepared)
  requireContinuationBoundary(wire)
  const trainingCount = trainingCountFor(prepared.plan)
  const trainingOnly = prepared.plan.auditPreflight === true && wire.observedResponses < trainingCount
  const auditStage = prepared.plan.auditPreflight === true && !trainingOnly
  insist(auditStage === (tokenizerDirectory !== undefined && calibrationPath !== undefined),
    'Resume tokenizer and calibration arguments must match the registered audit preflight')
  const runtime = await run(loadRuntime())
  const auditRequests = auditStage
    ? await verifyAuditPreflight(runtime, prepared, wire, await loadAuditTokenizer(tokenizerDirectory, calibrationPath))
    : undefined
  const continuation = `resume-${randomUUID()}`
  const directory = join(prepared.root, continuation), root = join(directory, 'live')
  await mkdir(directory, { mode: 0o700 })
  await run(verifyNativeStorage(directory, runtime.NodePosixFileSystem))
  const { result, replayed } = await runDocumentFromWire(runtime, prepared, root, wire, async () => {
    await managedAccess(prepared)
    const ledger = await openDocumentWireContinuation(wireDirectory(prepared), wireRegistration(prepared), wire)
    await access(prepared)
    await verifyModel()
    return measuredTransport(runtime, prepared, ledger, auditRequests)
  }, { auditRequests, limit: trainingOnly ? trainingCount : undefined })
  const finished = await readWire(prepared)
  insist(canonical(finished.attempts.slice(0, replayed)) === canonical(wire.attempts),
    'Continuation did not preserve the registered provider prefix')
  if (trainingOnly) {
    return saveTrainingResult(runtime, prepared, root, result, finished,
      { continuation, replayed, newCalls: finished.observedResponses - replayed })
  }
  insist(finished.complete, 'Continuation is missing provider wire records')
  await run(save(join(root, 'result.json'), { planSha256: prepared.planSha256, mode: 'live', result,
    execution: { modelCalls: finished.observedResponses, meteredTokens: finished.observedTokens, budgetProblem: finished.budgetProblem } }))
  const verified = await check(input, 'live', continuation)
  return { ...verified, replayed, newCalls: finished.observedResponses - replayed }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  try {
    if (command === '--help' && !args.length) process.stdout.write(`${usage}\n` +
      'Set auditPreflight=true in SETTINGS_JSON to separate live TRAIN and AUDIT. Supply tokenizer files only when resuming after TRAIN.\n')
    else {
      let result
      if (command === 'prepare' && args.length === 4) result = await prepare(...args)
      else if (command === 'preview-design' && args.length === 3) result = (await studyInputs(...args)).preview
      else if (command === 'preview-activation' && args.length === 3) result = await previewActivation(...args)
      else if (command === 'rehearse' && args.length === 1) result = await execute(args[0], 'rehearsal')
      else if (command === 'run' && args.length === 1) result = await execute(args[0], 'live')
      else if (command === 'train-live' && args.length === 1) result = await execute(args[0], 'live', true)
      else if (command === 'check' && (args.length === 2 || args.length === 3)) result = await check(...args)
      else if (command === 'inspect-live' && args.length === 1) result = await readWire(await readPlan(args[0]))
      else if (command === 'replay-known' && args.length === 2) result = await replayKnown(...args)
      else if (command === 'preview-audit' && args.length === 3) result = await previewAudit(...args)
      else if (command === 'resume-live' && (args.length === 1 || args.length === 3)) result = await resumeLive(...args)
      else throw new Error(usage)
      process.stdout.write(`${JSON.stringify(result)}\n`)
    }
  } catch (error) {
    process.stderr.write(`${error?.message || error?.detail || String(error)}\n`)
    process.exitCode = 1
  }
}
