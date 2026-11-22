/** Feed native wire evidence into the paired source-group evaluator. */
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { arms, assessEfficacy, claimSourceDigest } from './efficacy-certificate.mts'
import { sourceFor } from './judgment-domain.mts'
import { assessShort } from './short-judgment.mts'
import { io, need, policies, policyHash, withStore } from './run.mjs'

const same = (a, b) => canonical(a) === canonical(b)
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const integer = value => Number.isSafeInteger(value) && value >= 0

const read = (runtime, descriptor, mediaType) => Effect.gen(function* () {
  yield* need(descriptor?.mediaType === mediaType, 'Native evidence has unexpected media type')
  const bytes = yield* runtime.readContent(descriptor)
  yield* need(bytes.byteLength === descriptor.byteLength && sha256(bytes) === descriptor.sha256,
    'Native evidence differs from its immutable descriptor')
  return yield* io(async () => decode(bytes))
})

function reportedTokens(response) {
  if (response.usage === undefined) return { status: 'UNAVAILABLE', tokens: null }
  const { prompt_tokens, completion_tokens, total_tokens } = response.usage ?? {}
  if (![prompt_tokens, completion_tokens, total_tokens].every(integer) ||
      total_tokens !== prompt_tokens + completion_tokens) return { status: 'INVALID', tokens: null }
  return { status: 'REPORTED', tokens: total_tokens }
}

const verifyCase = (native, runtime, item, entry, row, observations) => Effect.gen(function* () {
  const source = sourceFor(item)
  const sourceSha = sha256(source)
  const referenceSha = sha256(canonical({ expected: item.expected, rationales: item.rationales, labelSource: item.labelSource }))
  const receipt = row.receipt
  yield* need(entry.referenceSha256 === referenceSha && row.inputSha256 === entry.inputSha256 &&
    claimSourceDigest(item.question, sourceSha) === entry.inputSha256 && receipt.mode === entry.mode &&
    receipt.evidence.content.sha256 === sourceSha, 'Case, source, or reference differs from the registered episode')
  const trace = yield* read(runtime, receipt.trace, 'application/vnd.hswm.semantic-context-trace-v1+json')
  const request = yield* read(runtime, trace.requestContent, 'application/vnd.hswm.semantic-context-request-v5+json')
  const sent = yield* read(runtime, trace.transport?.request, 'application/vnd.hswm.context-wire-request-v1+json')
  const response = yield* read(runtime, trace.transport?.response, 'application/vnd.hswm.context-wire-response-v1+json')
  const selection = request.assembly.selection
  yield* need(sent.messages?.length === 1 && sent.messages[0].content === request.prompt &&
    trace.selectionSha256 === native.contextHash(selection) && same(selection.policyKey, receipt.policyBefore) &&
    selection.policyContent.sha256 === receipt.policyContentSha256, 'Wire prompt or selected policy differs from the native request')
  const payload = yield* io(async () => JSON.parse(sent.messages[0].content))
  const event = yield* io(async () => JSON.parse(payload.event))
  yield* need(payload.event === request.assembly.payload.event && event.question === item.question &&
    event.source.contentUtf8 === source && same(event.source.content, receipt.evidence.content) &&
    same(event.source.key, receipt.evidence.key), 'Model input does not show the exact registered document')
  if (observations) {
    const value = yield* read(runtime, observations, 'application/vnd.hswm.document-training-observations-v1+json')
    yield* need(event.observedTraining?.sha256 === observations.sha256 && same(event.observedTraining.value, value),
      'Model did not receive the matched training observations')
  } else yield* need(event.observedTraining === undefined, 'Unexpected previous observations in the model input')
  const answer = yield* io(async () => JSON.parse(response.choices[0].message.content))
  yield* need(answer.prediction === trace.prediction && answer.uncertainty === trace.uncertainty,
    'Model output differs from the native trace')
  const scored = assessShort(item, trace.prediction, trace.uncertainty)
  return { correct: scored.correct, usage: reportedTokens(response), traceSha256: receipt.trace.sha256,
    responseSha256: trace.transport.response.sha256,
    experience: { caseId: item.id, question: item.question, document: sourceSha, operator: selection.candidateId,
      prediction: trace.prediction, evidence: trace.uncertainty, reward: Number(scored.correct), trace: receipt.trace.sha256 } }
})

/** Reopen the five stores read-only. Non-native work remains explicitly caller-accounted. */
export const assessDocumentControls = (native, root, study, run, designBytes, registeredDesignSha256, externalStages = {}) => Effect.gen(function* () {
  yield* need(sha256(designBytes) === registeredDesignSha256 &&
    sha256(canonical(study.plan)) === study.planSha256 && run.studyPlanSha256 === study.planSha256,
    'Run or assessment design differs from the registered digest')
  const design = yield* io(async () => decode(designBytes))
  const schedule = new Map(study.plan.schedule.map(entry => [entry.id, entry]))
  const items = new Map(study.cases.map(item => [item.id, item]))
  const expectedGroups = study.plan.schedule.filter(entry => entry.mode === 'AUDIT')
    .map(entry => ({ id: entry.group, cases: [{ id: entry.id, inputSha256: entry.inputSha256 }] }))
  yield* need(expectedGroups.length > 0 && study.plan.schedule.some(entry => entry.mode === 'TRAIN') &&
    same(design.groups, expectedGroups), 'Paired evaluator differs from the study audit groups')

  yield* need(run.audit.every(row => arms.includes(row.arm)), 'Unknown audit condition')
  const used = new Set(), auditRows = [], training = new Map(), wireEvidence = []
  const verifiedPolicies = {}
  for (const arm of arms) {
    yield* withStore(native, root, arm, Effect.gen(function* () {
      const runtime = yield* native.CanonicalAtomV2DurableRuntime
      const active = yield* policies(runtime)
      yield* need(active.length === 1, 'Control store does not have exactly one current policy')
      const phase = { policySha256: active[0].content.sha256, policiesSha256: policyHash(active) }
      yield* need(same(phase, run.phases[arm]), 'Reopened policy differs from the recorded control phase')
      verifiedPolicies[arm] = phase
      const rows = run.audit.filter(row => row.arm === arm)
      const trainingRows = arm === 'learned' ? run.trainingReceipts : []
      for (const [mode, records] of [['TRAIN', trainingRows], ['AUDIT', rows]]) {
        const observedInputs = new Set()
        for (const row of records) {
          const entry = schedule.get(row.caseId), item = items.get(row.caseId)
          yield* need(item && entry?.mode === mode && !observedInputs.has(row.caseId) && !used.has(row.receipt.trace.sha256),
            'Unregistered or duplicate native episode proof')
          observedInputs.add(row.caseId)
          used.add(row.receipt.trace.sha256)
          if (mode === 'AUDIT') yield* need(same(row.receipt.policyBefore, active[0].key) &&
            row.receipt.policyContentSha256 === phase.policySha256 && row.receipt.policyAfter === null,
            'Audit did not use and preserve the exact current policy')
          const measured = yield* verifyCase(native, runtime, item, entry, row,
            mode === 'AUDIT' && arm !== 'parent' ? run.observations : undefined)
          wireEvidence.push({ arm, mode, caseId: row.caseId, usage: measured.usage,
            traceSha256: measured.traceSha256, responseSha256: measured.responseSha256 })
          if (mode === 'TRAIN') training.set(row.caseId, measured)
          else auditRows.push({ arm, caseId: row.caseId, inputSha256: row.inputSha256, outcome: 'OBSERVED',
            correct: measured.correct, evaluationTokens: measured.usage.tokens })
        }
      }
      if (arm === 'learned') {
        const ordered = study.plan.schedule.filter(entry => entry.mode === 'TRAIN').map(entry => training.get(entry.id))
        yield* need(ordered.every(Boolean), 'Matched observations lack a native training trace')
        const observed = yield* read(runtime, run.observations, 'application/vnd.hswm.document-training-observations-v1+json')
        yield* need(same(observed, { contract: 'hswm-document-training-observations/v1', studyPlanSha256: study.planSha256,
          episodes: ordered.map(measured => measured.experience) }), 'Matched observations differ from verified training experience')
      }
    }), true)
  }
  yield* need(verifiedPolicies.parent.policiesSha256 === verifiedPolicies.observations.policiesSha256 &&
    verifiedPolicies.removed.policiesSha256 === verifiedPolicies.observations.policiesSha256 &&
    verifiedPolicies.restored.policiesSha256 === verifiedPolicies.learned.policiesSha256 &&
    verifiedPolicies.learned.policiesSha256 !== verifiedPolicies.observations.policiesSha256,
  'Reopened controls do not isolate learned state and matched observations')
  const trainingCosts = [...training.values()].map(measured => measured.usage.tokens)
  const acquisitionTotal = trainingCosts.every(integer)
    ? trainingCosts.reduce((sum, count) => sum + count, 0) : null
  yield* need(acquisitionTotal === null || integer(acquisitionTotal), 'Total provider usage exceeds exact accounting')
  const stageTokens = Object.fromEntries(arms.map(arm => [arm, {
    preparation: externalStages[arm]?.preparation ?? null, candidateSearch: externalStages[arm]?.candidateSearch ?? null,
    validation: externalStages[arm]?.validation ?? null, recovery: externalStages[arm]?.recovery ?? null,
    // Four arms use the same acquired experience. Owner W updates are local arithmetic.
    acquisition: arm === 'parent' ? 0 : acquisitionTotal, training: 0
  }]))
  const measurements = { designSha256: registeredDesignSha256, rows: auditRows, stageTokens }
  return { measurements, wireEvidence, verifiedPolicies, verdict: assessEfficacy(design, registeredDesignSha256, measurements) }
})
