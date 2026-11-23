#!/usr/bin/env node
/** Freeze paired public-source comparisons before model outputs exist. */
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { claimSourceDigest } from './efficacy-certificate.mts'
import { judgmentProtocol, sourceFor, validateDataset } from './judgment-domain.mts'
import { protocol as routingProtocol } from './live-routing-cost.mjs'
import { withMemoryEvidence } from './routing-cost-archive-replay.mjs'
import { loadRoutingTokenizer, tokenizerIdentity } from './routing-cost-local-tokenizer.mjs'
import { checkFirstRequest, checkJudgmentRequest, rehearsalAnalysis, rehearsalJudgmentResponse,
  rehearsalResponse } from './routing-cost-remaining-preview.mjs'
import { executeQuality, executeSharedJudgments, inStore, programsFor, runtime, seedQuality, stateHash } from './quality-native.mjs'
import { io, need, save } from './run.mjs'
import { loadAvailableSciFact } from './scifact-availability.mjs'

const condition = (ok, detail) => { if (!ok) throw new Error(detail) }
const same = (a, b) => canonical(a) === canonical(b)
const model = 'qwen3-4b-real'
const nativePlan = Object.freeze({ transport: routingProtocol.transport, presentation: routingProtocol.presentation,
  sampling: Object.freeze({ ...routingProtocol.sampling }), maxTokens: routingProtocol.maxTokens, evaluator: judgmentProtocol.evaluator,
  shortEvaluator: 'SCIFACT_REFERENCE_AND_SHORT_CODE/v1' })
const contextLimit = 8192
const operators = ['direct', 'reasoned']

export function planSharedRoutingComparison(available) {
  const { report, selected, candidateGroups, excludedInputDigests } = available
  validateDataset(selected)
  condition(selected.length >= 8 && selected.length === report.disjointCandidateGroups &&
    report.candidateGroupsSha256 === sha256(canonical(candidateGroups)) &&
    report.excludedInputDigestsSha256 === sha256(canonical(excludedInputDigests)),
  'Incomplete or altered exposure screen')
  const exclusions = new Set(excludedInputDigests)
  const cases = selected.map((item, index) => {
    const inputSha256 = claimSourceDigest(item.question, sha256(sourceFor(item)))
    const stratum = index % 8
    const analysisPresentation = stratum & 1 ? 'source_judgment_tail' : nativePlan.presentation
    const order = stratum & 2 ? [...operators].reverse() : [...operators]
    const arms = stratum & 4 ? ['shared', 'independent'] : ['independent', 'shared']
    return { id: item.id, group: item.group, inputSha256, stratum, analysisPresentation, order, arms,
      referenceSha256: sha256(canonical({ expected: item.expected, rationales: item.rationales, labelSource: item.labelSource })) }
  })
  condition(new Set(cases.map(row => row.group)).size === cases.length &&
    new Set(cases.map(row => row.inputSha256)).size === cases.length &&
    cases.every(row => !exclusions.has(row.inputSha256)) &&
    same(candidateGroups, cases.map(row => ({ id: row.group, cases: [{ id: row.id, inputSha256: row.inputSha256 }] }))),
  'Comparison cases differ from their disjoint screened source groups')
  const schedule = cases.flatMap(row => row.arms.flatMap(arm => {
    if (arm === 'shared') return [
      { caseId: row.id, arm, phase: 'ANALYZE', operator: 'shared', presentation: row.analysisPresentation },
      ...row.order.map(operator => ({ caseId: row.id, arm, phase: 'JUDGE', operator }))
    ]
    return row.order.flatMap(operator => [
      { caseId: row.id, arm, phase: 'ANALYZE', operator,
        presentation: operator === 'reasoned' ? 'source_judgment_tail' : nativePlan.presentation },
      { caseId: row.id, arm, phase: 'JUDGE', operator }
    ])
  }))
  const plan = { contract: 'hswm-shared-routing-comparison/v1', phase: 'OFFLINE_PREPARATION', model, nativePlan: structuredClone(nativePlan),
    sourceLockSha256: report.sourceLockSha256, screenedPoolSha256: report.candidateGroupsSha256,
    exposureInventorySha256: sha256(canonical(report.priorPlans)), excludedInputDigestsSha256: report.excludedInputDigestsSha256,
    programsSha256: sha256(canonical(programsFor())), tokenizer: structuredClone(tokenizerIdentity), cases, schedule,
    budget: { completionCalls: schedule.length, maximumTokensPerCall: contextLimit, maximumOutputTokens: nativePlan.maxTokens,
      allCallsOutputReservation: schedule.length * nativePlan.maxTokens,
      fullContextTokenCeiling: schedule.length * contextLimit },
    execution: { policy: 'SAME_FROZEN_NATIVE_GRAPH_PER_CASE_FOR_BOTH_ARMS',
      independentArmReuse: 'NO_CROSS_OPERATOR_OR_CROSS_ARM_RESPONSE_REUSE',
      aggregateUsage: 'PROVIDER_PROMPT_PLUS_COMPLETION_TOKENS_FOR_ALL_OBSERVED_ATTEMPTS' },
    evaluation: { claim: 'FINITE_SCREENED_COHORT', byOperator: 'PAIRED_GROUNDED_CORRECTNESS',
      maximumGroundedCorrectnessLoss: 0.05, minimumProviderTokenReduction: 0.05, requireCompleteCaseLedger: true,
      observedInvalidOutput: 'RETAIN_RESPONSE_AND_GRADE_FAILED_WITHOUT_RETRY',
      unknownDeliveryOrTokens: 'STOP_AND_WITHHOLD_COMPARISON' } }
  return { plan, planSha256: sha256(canonical(plan)) }
}

const rehearseCase = (native, store, item, row, stages, tokenize) =>
  withMemoryEvidence(store, rt => Effect.gen(function* () {
    const records = []
    const capture = (arm, operator) => ({ postJson: request => Effect.try(() => {
      const stage = stages[records.length]
      condition(stage?.arm === arm && (operator === 'shared' || stage.operator === operator),
        'Native request differs from the scheduled arm or operator')
      const presentation = stage.presentation ?? (stage.operator === 'reasoned' ? 'source_judgment_tail' : nativePlan.presentation)
      const shapedAs = presentation === 'source_judgment_tail' ? 'reasoned' : 'direct'
      const label = rehearsalAnalysis + ' ' + arm + ' ' + operator
      const captured = { url: request.url, body: Buffer.from(request.body) }
      const parsed = JSON.parse(captured.body)
      const promptTokens = tokenize(parsed).length
      condition(promptTokens + parsed.max_tokens <= contextLimit, 'Fixture request exceeds the calibrated context limit')
      const payload = JSON.parse(parsed.messages[0].content.split('\n')[1])
      const event = JSON.parse(payload.event)
      const checked = stage.phase === 'ANALYZE' ? checkFirstRequest(captured, item, shapedAs, nativePlan, model)
        : checkJudgmentRequest(captured, item, stage.operator, nativePlan, model, event.analysis)
      records.push({ ...stage, ...checked, promptTokens, reservedTokens: promptTokens + parsed.max_tokens,
        ...(event.analysis === undefined ? {} : { analysis: event.analysis }) })
      return stage.phase === 'ANALYZE' ? rehearsalResponse(model, 'ANALYSIS_COMPLETE', label)
        : rehearsalJudgmentResponse(item, stage.operator, model)
    }) })
    const controls = {}
    let shared
    for (const arm of row.arms) {
      if (arm === 'shared') {
        shared = yield* executeSharedJudgments(native, rt, item, nativePlan, model, capture(arm, 'shared'), row.order, row.analysisPresentation)
      } else {
        for (const operator of row.order) {
          controls[operator] = yield* executeQuality(native, rt, item, operator, nativePlan, model, capture(arm, operator))
        }
      }
    }
    const sharedRows = records.filter(record => record.arm === 'shared')
    const controlRows = records.filter(record => record.arm === 'independent')
    yield* need(records.length === stages.length && shared?.status === 'JUDGMENTS_RECORDED' &&
      same(shared.judgments.map(judgment => judgment.operator), row.order) &&
      shared.judgments.every(judgment => judgment.stage.result !== null) &&
      sharedRows.slice(1).every(record => same(record.analysis, shared.analysis)) &&
      controlRows.filter(record => record.phase === 'JUDGE').every(record =>
        same(record.analysis, controls[record.operator].analysis) && !same(record.analysis, shared.analysis)) &&
      controlRows.some(record => record.phase === 'ANALYZE' && record.presentation === row.analysisPresentation &&
        record.requestSha256 === sharedRows[0].requestSha256), 'Paired native controls did not preserve their exact analysis scope')
    return records.map(({ analysis, ...entry }) => analysis === undefined ? entry : { ...entry, analysisTraceSha256: analysis.traceSha256 })
  }))

export const seedNativeComparisonBatch = (native, directory, study, selected) => Effect.gen(function* () {
  yield* io(() => mkdir(directory, { mode: 0o700 }))
  yield* io(() => mkdir(join(directory, 'stores'), { mode: 0o700 }))
  const genesis = yield* inStore(native, directory, rt => seedQuality(native, rt, selected, programsFor(),
    { source: 'SCREENED_PUBLIC_SOURCE', planSha256: study.planSha256 }).pipe(
    Effect.zipRight(rt.snapshot), Effect.map(snapshot => stateHash(native, snapshot))))
  return genesis.result
})

const rehearseNativeBatch = (native, directory, study, selected, start, tokenize) => Effect.gen(function* () {
  const seeded = yield* seedNativeComparisonBatch(native, directory, study, selected)
  const observed = yield* inStore(native, directory, rt => Effect.gen(function* () {
    const before = stateHash(native, yield* rt.snapshot)
    yield* need(before === seeded, 'Frozen comparison store differs from its seed')
    const cases = yield* Effect.forEach(selected, (item, offset) => {
      const index = start + offset
      return rehearseCase(native, rt, item, study.plan.cases[index],
        study.plan.schedule.slice(index * 7, index * 7 + 7), tokenize)
    })
    yield* need(stateHash(native, yield* rt.snapshot) === before, 'Offline comparisons revised the frozen graph')
    return { stateSha256: before, requests: cases.flat() }
  }), true)
  yield* need(observed.reads.nativeSubmissions === 0, 'Offline comparison submitted to frozen native state')
  return observed.result
})

export const verifyNativeDesign = (directory, study, selected, tokenize) => Effect.gen(function* () {
  const native = yield* runtime()
  yield* io(() => mkdir(directory, { mode: 0o700 }))
  const requests = [], batches = []
  const batchSize = 24
  for (let start = 0; start < selected.length; start += batchSize) {
    const items = selected.slice(start, start + batchSize)
    const batch = yield* rehearseNativeBatch(native, join(directory, `batch-${start}`), study, items, start, tokenize)
    requests.push(...batch.requests)
    batches.push({ start, cases: items.length, stateSha256: batch.stateSha256 })
  }
  yield* need(requests.length === study.plan.schedule.length, 'Incomplete native schedule rehearsal')
  return { batches, requests, rehearsedCases: selected.length, nativeSubmissions: 0, actualProviderCalls: 0,
    kind: 'NATIVE_REQUEST_BYTES_AND_SCRIPTED_ANALYSIS_ONLY' }
})

if (import.meta.main) {
  const [dataset, archive, tokenizer, output, ...extra] = process.argv.slice(2)
  const run = Effect.gen(function* () {
    yield* need(dataset && archive && tokenizer && output && extra.length === 0,
      'Usage: routing-shared-judgment-design.mjs DATASET ARCHIVE TOKENIZER NEW_LOCAL_DIRECTORY')
    const available = yield* io(() => loadAvailableSciFact(resolve(dataset), resolve(archive)))
    const study = yield* Effect.try(() => planSharedRoutingComparison(available))
    const tokenize = yield* io(() => loadRoutingTokenizer(resolve(tokenizer)))
    const work = resolve(output)
    const rehearsal = yield* verifyNativeDesign(work, study, available.selected, tokenize)
    const result = { status: 'PAIRED_ROUTING_COMPARISON_PREPARED_OFFLINE', study, sources: available.report, rehearsal,
      launchAuthority: 'UNREGISTERED', actualProviderCalls: 0 }
    yield* save(join(work, 'design.json'), result)
    return { status: result.status, planSha256: study.planSha256, cases: study.plan.cases.length,
      scheduledCalls: study.plan.schedule.length, rehearsedRequests: rehearsal.requests.length, actualProviderCalls: 0 }
  })
  const result = await Effect.runPromise(Effect.either(run))
  if (result._tag === 'Left') {
    process.stderr.write(String(result.left) + '\n')
    process.exitCode = 1
  } else process.stdout.write(JSON.stringify(result.right) + '\n')
}
