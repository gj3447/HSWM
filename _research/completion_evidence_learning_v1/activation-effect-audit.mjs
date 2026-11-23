#!/usr/bin/env node
/** Read-only audit of which admitted W changes reached operator choice and the provider. */
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { assess, canonical, sha256 } from './domain.mts'
import { io, json, loadRuntime, need, policies, policyHash, withStore } from './run.mjs'

const same = (a, b) => canonical(a) === canonical(b)
const utf8 = new TextDecoder('utf-8', { fatal: true })

/** Remove only execution metadata exposed alongside the source program. */
export function semanticRequest(wire, expectedPrevious) {
  if (wire.messages.length !== 1 || wire.messages[0].role !== 'user') {
    throw new Error('Expected the single archived role-pool user prompt')
  }
  const lines = wire.messages[0].content.split('\n')
  const pool = JSON.parse(lines[1])
  const eventLine = lines.length - 2
  const event = JSON.parse(pool.event)
  if (pool.contract !== 'hswm-context-role-pool/v1' || lines[eventLine - 1] !== 'EVENT' ||
      lines[eventLine] !== pool.event || event.previous !== expectedPrevious ||
      !pool.frames.every(frame => frame.event === pool.event)) {
    throw new Error('Prompt does not bind the archived role pool and previous trace')
  }
  const { selectionSha256: _selection, ...payload } = pool
  const normalizedEvent = JSON.stringify({ ...event, previous: null })
  lines[1] = canonical({
    ...payload,
    event: normalizedEvent,
    frames: pool.frames.map(({ frameSha256: _digest, stateRevision: _revision, ...frame }) => ({
      ...frame, event: normalizedEvent
    }))
  })
  lines[eventLine] = normalizedEvent
  return { ...wire, messages: [{ ...wire.messages[0], content: lines.join('\n') }] }
}

/** Compare only while the observed history of model inputs and outputs agrees. */
export function firstDivergence(baseline, candidate) {
  for (let i = 0; i < Math.max(baseline.length, candidate.length); i++) {
    const left = baseline[i], right = candidate[i], hop = i + 1
    if (!left || !right) return { kind: "PATH_LENGTH_CHANGED", hop }
    if (left.step !== right.step) return { kind: "CONTEXT_CHANGED", hop }
    if (left.operator !== right.operator) {
      return { kind: "OPERATOR_CHANGED", hop, step: left.step, before: left.operator, after: right.operator }
    }
    if (left.semanticSha256 !== right.semanticSha256) return { kind: "SEMANTIC_INPUT_CHANGED", hop, step: left.step }
    if (left.providerContentSha256 !== right.providerContentSha256) {
      return { kind: left.wireSha256 === right.wireSha256
        ? "SAME_WIRE_DIFFERENT_RESPONSE" : "SAME_SEMANTIC_INPUT_DIFFERENT_RESPONSE", hop, step: left.step }
    }
  }
  return { kind: "MATCHED_INPUT_AND_RESPONSE" }
}

const comparison = (baseline, candidate) => {
  let pairedCalls = 0
  let byteIdenticalCalls = 0
  let semanticInputIdenticalCalls = 0
  let changedPolicyCalls = 0
  let changedOperatorCalls = 0
  const changedRoutes = []
  const discordantCases = []
  const firstDifferences = []
  for (const control of baseline) {
    const treatment = candidate.find(row => row.caseId === control.caseId)
    if (!treatment) throw new Error(`Missing paired case ${control.caseId}`)
    firstDifferences.push({ caseId: control.caseId, ...firstDivergence(control.hops, treatment.hops) })
    if (control.correct !== treatment.correct) discordantCases.push({ caseId: control.caseId, baseline: control.correct, candidate: treatment.correct })
    if (!same(control.hops.map(h => h.step), treatment.hops.map(h => h.step))) {
      changedRoutes.push(control.caseId)
      continue
    }
    for (const [index, left] of control.hops.entries()) {
      const right = treatment.hops[index]
      pairedCalls++
      if (left.wireSha256 === right.wireSha256) byteIdenticalCalls++
      if (left.semanticSha256 === right.semanticSha256) semanticInputIdenticalCalls++
      if (left.policySha256 !== right.policySha256) changedPolicyCalls++
      if (left.operator !== right.operator) changedOperatorCalls++
    }
  }
  const firstDifferenceCounts = {}
  for (const { kind } of firstDifferences) firstDifferenceCounts[kind] = (firstDifferenceCounts[kind] ?? 0) + 1
  return { pairedCalls, byteIdenticalCalls, semanticInputIdenticalCalls, changedPolicyCalls, changedOperatorCalls, changedRoutes, discordantCases,
    firstDifferences, firstDifferenceCounts }
}

const observe = (runtime, row, c, sources, root, seen) => Effect.gen(function* () {
  const hops = []
  yield* need(row.result.hops.length > 0 && row.result.hops.length === row.wireIds.length, 'Incomplete native episode')
  const receiptBytes = yield* runtime.readContent(row.result.receiptContent)
  const receipt = JSON.parse(utf8.decode(receiptBytes))
  yield* need(sha256(receiptBytes) === row.result.receiptContent.sha256 && row.status === receipt.status &&
    same(receipt.hops.map(h => ({ stepKey: h.stepKey, decision: h.decision, trace: h.trace })),
      row.result.hops.map(h => ({ stepKey: h.stepKey, decision: h.decision, trace: h.result.execution.trace?.traceContent ?? null }))),
    'Recorded episode differs from the native receipt')
  for (const [index, hop] of row.result.hops.entries()) {
    const wireId = row.wireIds[index]
    const { selection, trace } = hop.result.execution
    yield* need(Number.isSafeInteger(wireId) && wireId > 0 && !seen.has(wireId) && !!trace, 'Missing or duplicate call evidence')
    seen.add(wireId)
    const traceBytes = yield* runtime.readContent(trace.traceContent)
    const stored = JSON.parse(utf8.decode(traceBytes))
    yield* need(sha256(traceBytes) === trace.traceContent.sha256 && stored.prediction === trace.prediction, 'Native trace differs from recorded episode')
    const requestRecord = yield* runtime.readContent(stored.requestContent)
    const request = JSON.parse(utf8.decode(requestRecord))
    yield* need(sha256(requestRecord) === stored.requestContent.sha256 && same(request.assembly, hop.result.execution.assembly) &&
      same(request.assembly.selection, selection), 'Chosen policy or frame differs from native request')
    const requestBytes = yield* io(() => readFile(join(root, 'wire', `${wireId}-request.body`)))
    const responseBytes = yield* io(() => readFile(join(root, 'wire', `${wireId}-response.body`)))
    const wire = JSON.parse(utf8.decode(requestBytes))
    const answer = JSON.parse(JSON.parse(utf8.decode(responseBytes)).choices[0].message.content)
    const policyBytes = yield* runtime.readContent(selection.policyContent)
    const previous = row.result.hops[index - 1]?.result.execution.trace.traceContent.sha256 ?? null
    yield* need(sha256(requestBytes) === stored.transport.request.sha256 && sha256(responseBytes) === stored.transport.response.sha256 &&
      wire.messages[0].content === request.prompt && answer.prediction === trace.prediction && answer.uncertainty === trace.uncertainty &&
      sha256(policyBytes) === selection.policyContent.sha256,
      'Wire or W differs from the native content commitment')
    hops.push({ step: hop.stepKey.atomUid, operator: selection.candidateId,
      policySha256: sha256(policyBytes), wireSha256: sha256(requestBytes), semanticSha256: sha256(canonical(semanticRequest(wire, previous))),
      providerContentSha256: sha256(canonical({ prediction: answer.prediction, uncertainty: answer.uncertainty })) })
  }
  const last = receipt.hops.at(-1)
  const correct = ['ANSWERED', 'ABSTAINED'].includes(receipt.status) &&
    assess(c, last.stepKey.atomUid.slice('step:'.length), last.decision, sources).correct
  yield* need(correct === row.correct, 'Episode score differs from the pinned evaluator')
  return { caseId: row.caseId, correct, hops }
})

export const auditActivationEffects = root => Effect.gen(function* () {
  const runtime = yield* loadRuntime()
  const access = yield* json(join(root, 'access.json'))
  const bytes = yield* io(() => readFile(join(root, 'plan.json')))
  const plan = JSON.parse(utf8.decode(bytes))
  yield* need(['hswm-completion-evidence-study/v2', 'hswm-completion-evidence-study/v3'].includes(plan.contract) &&
    plan.root === root && access.planSha256 === sha256(bytes), 'Archived plan/access binding mismatch')
  const evaluator = fileURLToPath(new URL('./domain.mts', import.meta.url))
  const evaluatorHash = sha256(yield* io(() => readFile(evaluator)))
  const pins = plan.pins.filter(pin => pin.path.endsWith('/_research/completion_evidence_learning_v1/domain.mts'))
  yield* need(pins.length === 1 && pins[0].sha256 === evaluatorHash, 'The historical outcome evaluator has drifted')
  const pre = yield* json(join(root, 'pre-evaluation.json'))
  const summary = yield* json(join(root, 'summary.json'))
  const sources = Object.fromEntries(plan.nodes.map(n => [n.id, n.source]))
  const cohort = plan.cases.filter(c => c.split === 'test')
  const trained = new Map()
  const evaluation = {}
  const seen = new Set()
  let storedObservationCount = 0
  for (const arm of plan.arms) {
    evaluation[arm] = yield* withStore(runtime, root, arm, Effect.gen(function* () {
      const store = yield* runtime.CanonicalAtomV2DurableRuntime
      const before = policyHash(yield* policies(store))
      yield* need(before === policyHash(pre.snapshots[arm]), `Admitted policies differ for ${arm}`)
      if (arm === 'observations') {
        const observations = yield* store.readContent(pre.observationContent)
        yield* need(sha256(observations) === pre.observationContent.sha256, 'Observation-only archive content differs')
        storedObservationCount = JSON.parse(utf8.decode(observations)).length
      }
      const results = []
      for (const episode of plan.schedule.filter(e => e.arm === arm)) {
        const c = plan.cases.find(item => item.id === episode.caseId)
        const row = yield* json(join(root, 'rows', `${episode.label}.json`))
        yield* need(!!c && row.label === episode.label && row.caseId === episode.caseId && row.arm === episode.arm && row.mode === episode.mode,
          'Episode differs from the source-bound schedule')
        const observed = yield* observe(store, row, c, sources, root, seen)
        if (episode.mode === 'TRAIN') {
          for (const hop of observed.hops) {
            const counts = trained.get(hop.step) ?? {}
            counts[hop.operator] = (counts[hop.operator] ?? 0) + 1
            trained.set(hop.step, counts)
          }
          continue
        }
        yield* need(row.policyBefore === before && row.policyAfter === before && row.beforeRevision === row.afterRevision &&
          same(row.before, pre.snapshots[arm]) && same(row.after, pre.snapshots[arm]), 'Evaluation policy changed')
        results.push(observed)
      }
      yield* need(same(results.map(row => row.caseId).sort(), cohort.map(c => c.id).sort()), 'Control lacks the exact paired evaluation cohort')
      return results
    }), true)
  }
  yield* need(policyHash(pre.snapshots.frozen) === policyHash(pre.snapshots.observations) &&
    policyHash(pre.snapshots.frozen) === policyHash(pre.snapshots.removed) &&
    policyHash(pre.snapshots.learned) === policyHash(pre.snapshots.restored), 'Control or restoration changed the intended W')
  const reportedCalls = summary.rows.filter(row => row.arm !== 'development').reduce((sum, row) => sum + row.calls, 0)
  yield* need(seen.size === reportedCalls, 'Recorded calls disagree with the archived ledger')
  return {
    status: 'HISTORICAL_ACTIVATION_EFFECT_AUDITED', planSha256: sha256(bytes),
    evaluationCases: cohort.length, archivedCallsRead: seen.size, newModelCalls: 0,
    storedObservationCount, trainingExposure: Object.fromEntries(trained),
    observationsVsFrozen: comparison(evaluation.frozen, evaluation.observations),
    learnedVsObservations: comparison(evaluation.observations, evaluation.learned),
    learnedVsFrozen: comparison(evaluation.frozen, evaluation.learned),
    removedVsFrozen: comparison(evaluation.frozen, evaluation.removed),
    restoredVsLearned: comparison(evaluation.learned, evaluation.restored),
    semanticComparison: 'IGNORES_EXECUTION_METADATA_ONLY; PROVIDER_BYTE_EQUALITY_REPORTED_SEPARATELY'
  }
})

if (import.meta.main) {
  const [, , directory, ...extra] = process.argv
  if (!directory || directory === '--help' || extra.length) {
    process.stdout.write('Usage: node _research/completion_evidence_learning_v1/activation-effect-audit.mjs ARCHIVED_V2_OR_V3_STUDY\n')
    process.exitCode = directory === '--help' ? 0 : 2
  } else {
    try {
      const result = await Effect.runPromise(auditActivationEffects(await realpath(directory)))
      process.stdout.write(`${JSON.stringify(result)}\n`)
    } catch (error) {
      process.stderr.write(`${error.message}\n`)
      process.exitCode = 1
    }
  }
}
