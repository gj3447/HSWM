/** Replay or execute the pinned routing comparison through its completion journal. */
import { mkdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { bindReplayedAnalysis, withMemoryEvidence } from './routing-cost-archive-replay.mjs'
import { checkFirstRequest, checkJudgmentRequest } from './routing-cost-remaining-preview.mjs'
import { executeQuality, executeSharedJudgments, inStore, stateHash } from './quality-native.mjs'
import { planSharedRoutingComparison } from './routing-shared-judgment-design.mjs'
import { accountPairedRoutingCosts } from './routing-paired-accounting.mjs'
import { createDocumentWireLedger, inspectDocumentWire, openDocumentWireContinuation, publishCompletionRecord,
  readCompletionRecord, readRecordedDocumentResponse } from './scifact-wire-ledger.mjs'

const require = (condition, detail) => { if (!condition) throw new Error(detail) }
const same = (a, b) => canonical(a) === canonical(b)
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const check = f => Effect.try({ try: f, catch: error => error })
const io = f => Effect.tryPromise({ try: f, catch: error => error })
const attemptFor = ({ caseId, arm, phase, operator }) => ({ caseId, arm, mode: `${phase}_${operator}` })

export function registerRoutingComparison(study, maximumTotalTokens) {
  const { plan, planSha256 } = study
  require(plan.contract === 'hswm-shared-routing-comparison/v1' && planSha256 === sha256(canonical(plan)) &&
    plan.schedule.length === plan.budget.completionCalls && Number.isSafeInteger(maximumTotalTokens) &&
    maximumTotalTokens > 0 && maximumTotalTokens <= plan.budget.fullContextTokenCeiling,
  'Comparison plan or cumulative token cap differs from the registered scope')
  const analysis = new Map()
  const skipDependencies = plan.schedule.map(({ caseId, arm, phase, operator }, index) => {
    const key = canonical([caseId, arm, arm === 'shared' ? 'shared' : operator])
    if (phase === 'ANALYZE') {
      require(!analysis.has(key), 'Repeated comparison analysis stage')
      analysis.set(key, index + 1)
      return null
    }
    require(phase === 'JUDGE' && analysis.has(key), 'Judgment lacks its registered analysis')
    return analysis.get(key)
  })
  const limits = { maxOutputTokens: plan.budget.maximumOutputTokens, maximumTokensPerGroup: plan.budget.maximumTokensPerCall,
    maximumTotalTokens, schedule: plan.schedule.map(attemptFor), skipDependencies }
  return { ...limits, planSha256: sha256(canonical({ studyPlanSha256: planSha256, ...limits })) }
}

async function openComparisonJournal(directory, registration, ports) {
  const path = join(directory, 'wire')
  const initial = await inspectDocumentWire(path, registration)
  require(initial.unresolved === null && initial.budgetProblem === null, 'Comparison delivery or token usage remains unresolved')
  require(!ports.replayOnly || initial.complete, 'Read-only comparison requires an existing complete ledger')
  const writer = initial.status === 'NO_COMPLETION_LEDGER' ? await createDocumentWireLedger(path, registration)
    : initial.complete ? null : await openDocumentWireContinuation(path, registration, initial)
  const observed = new Map(), saved = new Map(initial.attempts.map(row => [row.number, row]))
  const skipped = new Map(initial.skipped.map(row => [row.number, row]))
  let ordinal = 0, sent = 0, replayed = 0, busy = false
  const advance = (stage, work) => io(async () => {
    const episode = attemptFor(stage)
    const number = ordinal + 1
    require(!busy && same(episode, registration.schedule[ordinal]), 'Unexpected physical request or skip in the comparison schedule')
    busy = true
    try {
      const response = await work(number, episode)
      ordinal++
      return response
    } finally { busy = false }
  })
  return {
    read: () => inspectDocumentWire(path, registration),
    replayOnly: ports.replayOnly === true,
    hasSavedDependent: number => registration.skipDependencies.some((analysis, i) => analysis === number && saved.has(i + 1)),
    responseAt: number => observed.get(number),
    counts: () => ({ ordinal, sent, replayed }),
    exchange: (stage, req, promptTokens) => advance(stage, async (number, episode) => {
      require(!skipped.has(number), 'Originally skipped comparison stage cannot dispatch')
      const body = Buffer.from(req.body)
      let response
      const previous = saved.get(number)
      if (previous) {
        require(previous.promptTokens === promptTokens, 'Comparison replay prompt tokens changed')
        response = await readRecordedDocumentResponse(path, registration, previous, body)
        replayed++
      } else {
        await ports.confirmScope(stage, number, sha256(body))
        response = await writer.capture(episode, body, { count: promptTokens, max_model_len: registration.maximumTokensPerGroup },
          () => ports.confirmScope(stage, number, sha256(body)), async raw => {
            sent++
            return ports.send({ ...req, body: Buffer.from(raw) }, stage, number, promptTokens)
          })
      }
      const digest = sha256(response)
      observed.set(number, digest)
      return response
    }),
    skip: stage => advance(stage, async (number, episode) => {
      const trigger = observed.get(registration.skipDependencies[number - 1])
      require(trigger && !saved.has(number), 'Cannot skip a dispatched stage or a stage without observed analysis')
      if (skipped.has(number)) {
        require(skipped.get(number).trigger === trigger, 'Replayed skip changed its observed analysis')
      } else {
        await writer.skip(episode, trigger)
      }
    })
  }
}

const checkpoint = (directory, registration, journal, number, native, rt) => {
  let first = true
  return { ...native, executeActivationLoop: (...args) => Effect.gen(function* () {
    const result = yield* native.executeActivationLoop(...args)
    if (!first) return result
    first = false
    const trace = result.execution.trace
    const responseSha256 = journal.responseAt(number)
    const path = join(directory, 'analysis', String(number) + '.json')
    require(trace.transport.response.sha256 === responseSha256, 'Native analysis differs from its observed response')
    let saved = yield* io(() => readCompletionRecord(path).catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    }))
    if (!saved) {
      require(!journal.replayOnly, 'Read-only audit requires the recorded native analysis checkpoint')
      require(!journal.hasSavedDependent(number), 'Dependent request is missing its original native analysis checkpoint')
      const encode = descriptor => rt.readContent(descriptor).pipe(Effect.map(bytes => Buffer.from(bytes).toString('base64')))
      const record = { ledgerPlanSha256: registration.planSha256, number, responseSha256, trace,
        request: yield* encode(trace.requestContent), content: yield* encode(trace.traceContent) }
      const disposition = yield* io(() => publishCompletionRecord(join(directory, 'analysis'), String(number) + '.json', record)
        .then(() => 'published', error => { if (error.code === 'EEXIST') return 'existing'; throw error }))
      if (disposition === 'published') return result
      saved = yield* io(() => readCompletionRecord(path))
    }
    require(saved.ledgerPlanSha256 === registration.planSha256 && saved.number === number && saved.responseSha256 === responseSha256 &&
      saved.trace.transport.response.sha256 === responseSha256, 'Analysis checkpoint differs from its original ledger response')
    for (const [descriptor, body] of [[saved.trace.requestContent, saved.request], [saved.trace.traceContent, saved.content]]) {
      const restored = yield* rt.stageContent(descriptor.mediaType, Buffer.from(body, 'base64'))
      require(same(restored, descriptor), 'Native analysis checkpoint bytes changed')
    }
    const original = yield* bindReplayedAnalysis(rt, trace, saved.trace)
    return { ...result, execution: { ...result.execution, trace: original } }
  }) }
}

const runPairedCase = (native, store, item, row, stages, plan, expectedRequests, journal, directory, registration, tokenize) =>
  withMemoryEvidence(store, rt => Effect.gen(function* () {
    const first = journal.counts().ordinal
    let next = 0, requestProblem
    const preserveRequestFailure = effect => effect.pipe(Effect.mapError(error => requestProblem ?? error))
    const verdicts = []
    const port = (arm, operator) => ({ postJson: request => Effect.gen(function* () {
      const stage = stages[next]
      const checked = yield* check(() => {
        require(stage?.arm === arm && (operator === 'shared' || stage.operator === operator),
          'Native invocation differs from the paired comparison schedule')
        const body = Buffer.from(request.body), parsed = decode(body)
        const presentation = stage.presentation ?? (stage.operator === 'reasoned' ? 'source_judgment_tail' : plan.nativePlan.presentation)
        const shapedAs = presentation === 'source_judgment_tail' ? 'reasoned' : 'direct'
        const captured = { url: request.url, body }
        if (stage.phase === 'ANALYZE') {
          const { requestSha256 } = checkFirstRequest(captured, item, shapedAs, plan.nativePlan, plan.model)
          require(requestSha256 === expectedRequests[next].requestSha256, 'Fixed analysis request differs from the sealed preflight')
        } else {
          const packet = JSON.parse(parsed.messages[0].content.split('\n')[1])
          const event = JSON.parse(packet.event)
          checkJudgmentRequest(captured, item, stage.operator, plan.nativePlan, plan.model, event.analysis)
        }
        const promptTokens = tokenize(parsed).length
        require(stage.phase !== 'ANALYZE' || promptTokens === expectedRequests[next].promptTokens,
          'Fixed analysis token count differs from the sealed preflight')
        return promptTokens
      })
      const response = yield* journal.exchange(stage, request, checked)
      yield* check(() => require(decode(response).model === plan.model, 'Observed completion model differs from the comparison plan'))
      next++
      return response
    }).pipe(Effect.tapError(error => Effect.sync(() => { requestProblem = error }))) })
    const blocked = (arm, count, analysisStart) => Effect.gen(function* () {
      require(next === analysisStart + 1, 'Cannot skip after issuing a comparison judgment')
      for (let i = 0; i < count; i++) {
        const stage = stages[next]
        require(stage?.arm === arm && stage.phase === 'JUDGE', 'Invalid analysis cannot skip an unrelated stage')
        yield* journal.skip(stage)
        next++
        verdicts.push({ arm, operator: stage.operator, grounded: false, certificateValid: false, status: 'DEPENDENCY_INVALID' })
      }
    })
    for (const arm of row.arms) {
      if (arm === 'shared') {
        const start = next
        const scoped = checkpoint(directory, registration, journal, first + start + 1, native, rt)
        const result = yield* preserveRequestFailure(executeSharedJudgments(scoped, rt, item, plan.nativePlan, plan.model,
          port(arm, 'shared'), row.order, row.analysisPresentation))
        if (result.status === 'INVALID_ANALYSIS') {
          yield* blocked(arm, 2, start)
        } else {
          for (const judgment of result.judgments) verdicts.push({ arm, operator: judgment.operator,
            grounded: judgment.assessment.correct, certificateValid: judgment.assessment.certificateValid, status: judgment.status })
        }
      } else {
        for (const operator of row.order) {
          const start = next
          const scoped = checkpoint(directory, registration, journal, first + start + 1, native, rt)
          const result = yield* preserveRequestFailure(executeQuality(scoped, rt, item, operator,
            plan.nativePlan, plan.model, port(arm, operator)))
          if (result.stages.length === 1) yield* blocked(arm, 1, start)
          else verdicts.push({ arm, operator, grounded: result.assessment.correct,
            certificateValid: result.assessment.certificateValid, status: result.status })
        }
      }
    }
    require(next === stages.length && verdicts.length === 4, 'Incomplete logical comparison case')
    return { caseId: item.id, verdicts }
  }))

/** Verify the exact sealed cohort and derive the ledger identity for this run. */
export function validateRoutingComparison(sealedBytes, available, ports) {
  require(sha256(sealedBytes) === ports.designSha256 && ['FIXTURE', 'MANAGED_PROVIDER'].includes(ports.kind),
    'Comparison requires its exact sealed design')
  const design = decode(sealedBytes)
  require(same(design.study, planSharedRoutingComparison(available)) &&
    design.rehearsal.rehearsedCases === design.study.plan.cases.length &&
    design.rehearsal.requests.length === design.study.plan.schedule.length,
  'Comparison differs from its exact screened cases or sealed rehearsal')
  const registered = registerRoutingComparison(design.study, ports.maximumTotalTokens)
  const analysisInputFloor = design.rehearsal.requests.filter(request => request.phase === 'ANALYZE')
    .reduce((total, row) => total + row.promptTokens, 0)
  require(Number.isSafeInteger(analysisInputFloor) && analysisInputFloor > 0 &&
    registered.maximumTotalTokens >= analysisInputFloor, 'Token cap cannot cover the immutable analysis input floor')
  const live = ports.kind === 'MANAGED_PROVIDER'
  require(!live || /^[a-f0-9]{64}$/.test(ports.scopeRunSha256), 'Managed comparison requires an exact run scope')
  const registration = { ...registered, planSha256: sha256(canonical({
    policySha256: registered.planSha256, designSha256: ports.designSha256,
    ...(live ? { measurementSource: ports.kind, scopeRunSha256: ports.scopeRunSha256 } : {})
  })) }
  return { design, registration, analysisInputFloor }
}

/** The caller supplies its registered scope check and transport. This module has no network entry point. */
export const runRoutingComparison = (native, frozen, sealedBytes, available, directory, ports) => Effect.gen(function* () {
  const { design, registration, analysisInputFloor } = yield* check(() => {
    require(typeof ports.confirmScope === 'function' && typeof ports.send === 'function' && typeof ports.tokenize === 'function',
      'Comparison requires a scoped transport')
    return validateRoutingComparison(sealedBytes, available, ports)
  })
  const { plan } = design.study
  const stat = yield* io(() => lstat(directory).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  }))
  const analysisDirectory = join(directory, 'analysis')
  if (ports.replayOnly) {
    require(stat?.isDirectory(), 'Read-only comparison requires an existing journal directory')
    require((yield* io(() => lstat(analysisDirectory))).isDirectory(), 'Read-only comparison requires its analysis directory')
  } else {
    if (!stat) yield* io(() => mkdir(directory, { mode: 0o700 }))
    else require(stat.isDirectory(), 'Comparison journal root must be a plain directory')
    yield* io(() => mkdir(analysisDirectory, { mode: 0o700 }).catch(async error => {
      if (error.code !== 'EEXIST' || !(await lstat(analysisDirectory)).isDirectory()) throw error
    }))
  }
  const journal = yield* io(() => openComparisonJournal(directory, registration, ports))
  const rows = []
  for (const { start, cases, stateSha256 } of design.rehearsal.batches) {
    require(start === rows.length && Number.isSafeInteger(cases) && cases > 0 && start + cases <= plan.cases.length,
      'Frozen batch order or size differs from the sealed cohort')
    const batch = yield* inStore(native, join(frozen, `batch-${start}`), rt => Effect.gen(function* () {
      require(stateHash(native, yield* rt.snapshot) === stateSha256, 'Frozen comparison graph differs from the sealed preflight')
      return yield* Effect.forEach(available.selected.slice(start, start + cases), (item, offset) => {
        const index = start + offset
        return runPairedCase(native, rt, item, plan.cases[index], plan.schedule.slice(index * 7, index * 7 + 7),
          plan, design.rehearsal.requests.slice(index * 7, index * 7 + 7), journal, directory, registration, ports.tokenize)
      })
    }), true)
    require(batch.reads.nativeSubmissions === 0, 'Comparison mutated the frozen native graph')
    rows.push(...batch.result)
  }
  const final = yield* io(journal.read)
  const counts = journal.counts()
  require(rows.length === plan.cases.length && final.complete && final.unresolved === null && final.budgetProblem === null &&
    counts.ordinal === plan.schedule.length && counts.sent + counts.replayed === final.observedResponses,
  'Comparison cannot evaluate an incomplete or unmetered ledger')
  const pairedAccounting = accountPairedRoutingCosts(plan, rows, final)
  const usage = { independent: pairedAccounting.overall.independent.totalTokens, shared: pairedAccounting.overall.shared.totalTokens }
  const comparisons = ['direct', 'reasoned'].map(operator => {
    const matched = rows.map(row => Object.fromEntries(row.verdicts.filter(issue => issue.operator === operator)
      .map(issue => [issue.arm, issue.grounded])))
    const gains = matched.filter(row => row.shared && !row.independent).length
    const losses = matched.filter(row => row.independent && !row.shared).length
    return { operator, gains, losses, difference: (gains - losses) / rows.length }
  })
  const relativeTokenReduction = pairedAccounting.overall.relativeTokenReduction
  return { status: ports.kind === 'FIXTURE' ? 'PAIRED_LEDGER_REHEARSED_OFFLINE' : 'REGISTERED_PAIRED_LEDGER_EVALUATED',
    measurementSource: ports.kind, planSha256: design.study.planSha256,
    ledgerPlanSha256: registration.planSha256, knownAnalysisInputTokens: analysisInputFloor, cases: rows.length,
    scheduledStages: counts.ordinal, observedResponses: final.observedResponses, skippedDependencies: final.skipped,
    replayed: counts.replayed, newDispatches: counts.sent, observedTokens: final.observedTokens, usage, relativeTokenReduction,
    comparisons, pairedAccounting, passesFiniteCohortGate: comparisons.every(row => row.difference >= -plan.evaluation.maximumGroundedCorrectnessLoss) &&
      relativeTokenReduction >= plan.evaluation.minimumProviderTokenReduction }
})
