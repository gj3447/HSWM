/** Feed native wire evidence into the paired source-group evaluator. */
import { Effect, Schema } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { renderContextPrompt } from '../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js'
import { canonical, sha256 } from './domain.mts'
import { arms, assessEfficacy, claimSourceDigest, describeObservedThresholds } from './efficacy-certificate.mts'
import { sourceFor } from './judgment-domain.mts'
import { assessShort, shortOptions } from './short-judgment.mts'
import { io, need, policies, policyHash, withStore } from './run.mjs'
import { documentAuditCensus, documentReferenceSource, documentScheduleGroups, documentStudyFeatures, documentStudyPolicyTarget,
  prepareDocumentStudyContext, presentationForDocumentOperator } from './scifact-document-study.mjs'
import { documentStudyPrefix } from './scifact-document-controls.mjs'

const same = (a, b) => canonical(a) === canonical(b)
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const integer = value => Number.isSafeInteger(value) && value >= 0
const policyMedia = 'application/vnd.hswm.context-activation-policy-v1+json'
const feedbackMedia = 'application/vnd.hswm.context-activation-feedback-v1+json'

const read = (runtime, descriptor, mediaType) => Effect.gen(function* () {
  yield* need(descriptor?.mediaType === mediaType, 'Native evidence has unexpected media type')
  const bytes = yield* runtime.readContent(descriptor)
  yield* need(bytes.byteLength === descriptor.byteLength && sha256(bytes) === descriptor.sha256,
    'Native evidence differs from its immutable descriptor')
  return yield* io(async () => decode(bytes))
})

export function reportedTokens(response) {
  if (response?.usage === undefined) return { status: 'UNAVAILABLE', tokens: null }
  const { prompt_tokens, completion_tokens, total_tokens } = response.usage ?? {}
  if (![prompt_tokens, completion_tokens, total_tokens].every(integer) || total_tokens === 0 ||
      total_tokens !== prompt_tokens + completion_tokens) return { status: 'INVALID', tokens: null }
  return { status: 'REPORTED', tokens: total_tokens }
}

const verifyCase = (native, runtime, study, item, entry, row, observations, policyAtom) => Effect.gen(function* () {
  const source = sourceFor(item)
  const sourceSha = sha256(source)
  const referenceSha = sha256(canonical({ expected: item.expected, rationales: item.rationales, labelSource: item.labelSource }))
  const receipt = row.receipt
  yield* need(receipt.contract === 'hswm-document-activation-receipt/v1' && receipt.questionSha256 === native.contextHash(item.question) &&
    receipt.status === (entry.mode === 'TRAIN' ? 'UPDATED' : 'AUDITED') && receipt.evidence.role === 'evidence' &&
    entry.referenceSha256 === referenceSha && row.inputSha256 === entry.inputSha256 &&
    claimSourceDigest(item.question, sourceSha) === entry.inputSha256 && receipt.mode === entry.mode &&
    receipt.evidence.content.sha256 === sourceSha, 'Case, source, or reference differs from the registered episode')
  const trace = yield* read(runtime, receipt.trace, 'application/vnd.hswm.semantic-context-trace-v1+json')
  const request = yield* read(runtime, trace.requestContent, 'application/vnd.hswm.semantic-context-request-v5+json')
  const sent = yield* read(runtime, trace.transport?.request, 'application/vnd.hswm.context-wire-request-v1+json')
  const response = yield* read(runtime, trace.transport?.response, 'application/vnd.hswm.context-wire-response-v1+json')
  const selection = request.assembly.selection
  const presentation = presentationForDocumentOperator(study, selection.candidateId)
  yield* need(sent.messages?.length === 1 && sent.messages[0].role === 'user' && sent.messages[0].content === request.prompt &&
    trace.planSha256 === selection.planSha256 && trace.assemblySha256 === request.assembly.assemblySha256 && trace.executionId === request.executionId &&
    presentation !== undefined && request.presentation === presentation && request.promptBytes === Buffer.byteLength(request.prompt) &&
    same(request.predictionOptions, shortOptions) && request.uncertaintyFormat === 'sentence_indices_v1' &&
    same(sent.response_format, native.predictionResponseFormat(shortOptions, 'sentence_indices_v1')) &&
    trace.selectionSha256 === native.contextHash(selection) && same(selection.policyKey, receipt.policyBefore) &&
    same(selection.policyContent, policyAtom.content) && selection.policyContent.sha256 === receipt.policyContentSha256,
    'Wire prompt or selected policy differs from the native request')
  const eventBytes = request.assembly.payload.event
  const event = yield* io(async () => JSON.parse(eventBytes))
  yield* need(event.contract === 'hswm-document-activation-event/v1' &&
    event.question === item.question && same(event.source, { ...receipt.evidence, contentUtf8: source }),
    'Native event does not bind the exact registered document')
  if (observations) {
    const value = yield* read(runtime, observations, 'application/vnd.hswm.document-training-observations-v1+json')
    yield* need(receipt.observationsSha256 === observations.sha256 && event.observedTraining?.sha256 === observations.sha256 &&
      same(event.observedTraining.value, value),
      'Native event did not bind the matched training observations')
  } else yield* need(event.observedTraining === undefined && receipt.observationsSha256 === undefined,
    'Unexpected previous observations in the model input')

  const policy = yield* read(runtime, policyAtom.content, policyMedia)
  const features = { ...documentStudyFeatures(item.question), eventSha256: native.contextHash(eventBytes) }
  const currentPlan = yield* prepareDocumentStudyContext(native, runtime, eventBytes, study)
  yield* need(receipt.scopeSha256 === native.activationScopeHash(currentPlan), 'Episode differs from the registered operator scope')
  const replayed = yield* native.chooseActivation(currentPlan, policy, features, entry.mode === 'TRAIN' ? 'EXPLORE' : 'EXPLOIT')
  const bound = { ...replayed, policyKey: policyAtom.key, policyContent: policyAtom.content }
  yield* need(same({ ...bound, planSha256: selection.planSha256 }, selection), 'Historical W did not select the recorded operator')
  const rebuilt = yield* native.assembleSelectedSemanticContext(runtime, currentPlan, bound)
  const prompt = yield* renderContextPrompt(rebuilt.assembly, presentation)
  yield* need(prompt === request.prompt, 'Registered operator and exact native roles did not reproduce the model-visible prompt')
  const answer = yield* io(async () => JSON.parse(response.choices[0].message.content))
  yield* need(answer.prediction === trace.prediction && answer.uncertainty === trace.uncertainty &&
    shortOptions.includes(answer.prediction) && native.validUncertaintyFormat(answer.uncertainty, 'sentence_indices_v1'),
    'Model output differs from the native trace')
  const scored = assessShort(item, trace.prediction, trace.uncertainty)
  return { correct: scored.correct, usage: reportedTokens(response), traceSha256: receipt.trace.sha256,
    requestSha256: trace.transport.request.sha256, responseSha256: trace.transport.response.sha256,
    learning: { policy, features, scored, executionId: trace.executionId, selectionSha256: trace.selectionSha256 },
    experience: { caseId: item.id, question: item.question, document: sourceSha, operator: selection.candidateId,
      prediction: trace.prediction, evidence: trace.uncertainty, reward: Number(scored.correct), trace: receipt.trace.sha256 } }
})

const readPolicyHistory = (native, runtime, study, length) => Effect.gen(function* () {
  const { canonical: { atoms } } = yield* runtime.snapshot
  const history = atoms.filter(atom => atom.kind === 'semantic_context_policy').sort((a, b) => a.key.revisionId - b.key.revisionId)
  const genesis = history[0]
  const registered = documentStudyPolicyTarget(0)
  yield* need(history.length === length && history.every((atom, revisionId) => atom.lifecycle === 'ADMITTED' &&
    same(atom.key, { ...registered.key, revisionId }) && atom.responsibilityOwner === registered.owner),
  'Control store has a missing, extra, or mismatched policy revision')
  const context = yield* prepareDocumentStudyContext(native, runtime, 'initialize', study)
  const initial = yield* native.initializeActivation(context, study.plan.config)
  const references = context.bindings.map(binding => ({ referenceType: 'hswm:context-policy:scope', role: 'candidate-root', target: binding.key }))
  yield* need(same(genesis.references, references) && genesis.provenance.mode === 'DERIVATION' &&
    same(genesis.provenance.sourceRef, context.bindings[0].key) && genesis.provenance.evidenceSha256 === genesis.content.sha256 &&
    sha256(native.contextJson(initial)) === genesis.content.sha256 &&
    same(initial, yield* read(runtime, genesis.content, policyMedia)), 'Policy history did not start from the registered initialization')
  return history
})

const verifyUpdate = (native, runtime, row, measured, before, after) => Effect.gen(function* () {
  const { receipt } = row
  const { policy, features, scored, executionId, selectionSha256 } = measured.learning
  const feedback = yield* Schema.decodeUnknown(native.ActivationFeedbackSchema)({ traceContent: receipt.trace,
    reward: Number(scored.correct), observed: canonical(scored), source: documentReferenceSource })
  const policyKey = yield* Schema.decodeUnknown(native.CanonicalAtomV2KeySchema)(before.key)
  const expected = { contract: 'hswm-context-activation-feedback/v1', ...feedback, executionId, policyKey,
    candidateId: measured.experience.operator, selectionSha256, status: 'CALLER_DECLARED_NOT_INDEPENDENTLY_VERIFIED' }
  const bytes = Buffer.from(native.contextJson(expected))
  const descriptor = { mediaType: feedbackMedia, sha256: sha256(bytes), byteLength: bytes.byteLength }
  const predecessor = { referenceType: 'hswm:reference:supersedes', role: 'hswm:role:predecessor', target: before.key }
  const scope = before.references.filter(ref => ref.referenceType !== predecessor.referenceType)
  yield* need(same(receipt.policyBefore, before.key) && same(receipt.policyAfter, after.key) &&
    after.provenance.mode === 'DERIVATION' && same(after.provenance.sourceRef, before.key) &&
    after.provenance.evidenceSha256 === descriptor.sha256 && same(after.references, [predecessor, ...scope]),
  'Native W successor is not linked to the exact verified training outcome and predecessor')
  yield* need(same(yield* read(runtime, descriptor, feedbackMedia), expected), 'Saved training feedback differs from the verified response score')
  const updated = yield* native.updateActivation(policy, expected.candidateId, features, feedback.reward, descriptor.sha256)
  yield* need(sha256(native.contextJson(updated)) === after.content.sha256 && same(yield* read(runtime, after.content, policyMedia), updated),
    'Saved W bytes do not reproduce the update from the verified response')
  return { caseId: row.caseId, before: before.key, after: after.key, feedbackSha256: descriptor.sha256,
    policySha256: after.content.sha256, traceSha256: receipt.trace.sha256 }
})

/** Reopen the five stores read-only. Non-native work remains explicitly caller-accounted. */
export const assessDocumentControls = (native, root, study, run, designBytes, registeredDesignSha256, externalStages = {}, limit) => Effect.gen(function* () {
  yield* need(sha256(designBytes) === registeredDesignSha256 &&
    sha256(canonical(study.plan)) === study.planSha256 && run.studyPlanSha256 === study.planSha256,
    'Run or assessment design differs from the registered digest')
  const design = yield* io(async () => decode(designBytes))
  const schedule = new Map(study.plan.schedule.map(entry => [entry.id, entry]))
  const items = new Map(study.cases.map(item => [item.id, item]))
  const prefix = yield* io(async () => documentStudyPrefix(study.plan.schedule, limit))
  const expectedTraining = prefix.training.map(episode => episode.caseId)
  const expectedGroups = documentScheduleGroups(study.plan.schedule.filter(entry => entry.mode === 'AUDIT'))
  yield* need(expectedGroups.length > 0 && expectedTraining.length > 0 &&
    same(design.groups, expectedGroups), 'Paired evaluator differs from the study audit groups')

  if (limit === undefined) yield* need(run.audit.every(row => arms.includes(row.arm)), 'Unknown audit condition')
  else yield* need(same(run.audit.map(({ arm, caseId }) => ({ arm, mode: 'AUDIT', caseId })), prefix.audit),
    'Audit receipts do not form the registered completion prefix')
  yield* need(same(run.trainingReceipts.map(row => row.caseId), expectedTraining),
    'Training receipts do not follow the registered update sequence')
  yield* need(run.callsInCompletedSchedule === prefix.training.length + prefix.audit.length &&
    same(Object.keys(run.phases).sort(), [...prefix.stores].sort()) &&
    (prefix.trainingComplete ? run.observations !== null : run.observations === null),
    'Reopened controls do not match the recorded training boundary')
  const used = new Set(), auditRows = [], training = new Map(), wireEvidence = []
  const verifiedPolicies = {}, histories = {}, verifiedUpdates = []
  for (const arm of prefix.stores) {
    yield* withStore(native, root, arm, Effect.gen(function* () {
      const runtime = yield* native.CanonicalAtomV2DurableRuntime
      const hasUpdates = arm === 'learned' || arm === 'restored'
      const history = yield* readPolicyHistory(native, runtime, study, hasUpdates ? expectedTraining.length + 1 : 1)
      histories[arm] = history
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
          const policyAtom = mode === 'TRAIN' ? history[training.size] : history.at(-1)
          yield* need(same(row.receipt.policyBefore, policyAtom.key), 'Episode did not read the registered policy revision')
          const measured = yield* verifyCase(native, runtime, study, item, entry, row,
            mode === 'AUDIT' && arm !== 'parent' ? run.observations : undefined, policyAtom)
          wireEvidence.push({ arm, mode, caseId: row.caseId, usage: measured.usage,
            traceSha256: measured.traceSha256, requestSha256: measured.requestSha256, responseSha256: measured.responseSha256 })
          if (mode === 'TRAIN') {
            verifiedUpdates.push(yield* verifyUpdate(native, runtime, row, measured, policyAtom, history[training.size + 1]))
            training.set(row.caseId, measured)
          } else auditRows.push({ arm, caseId: row.caseId, inputSha256: row.inputSha256, outcome: 'OBSERVED',
            correct: measured.correct, evaluationTokens: measured.usage.tokens })
        }
      }
      if (arm === 'learned') {
        const ordered = expectedTraining.map(caseId => training.get(caseId))
        yield* need(ordered.every(Boolean) && same(run.training, ordered.map(measured => measured.experience)),
          'Reported training lacks its exact native traces')
        if (prefix.trainingComplete) {
          const observed = yield* read(runtime, run.observations, 'application/vnd.hswm.document-training-observations-v1+json')
          yield* need(same(observed, { contract: 'hswm-document-training-observations/v1', studyPlanSha256: study.planSha256,
            episodes: run.training }), 'Matched observations differ from verified training experience')
        }
      }
    }), true)
  }
  yield* need(verifiedPolicies.parent.policiesSha256 === verifiedPolicies.observations.policiesSha256 && (!prefix.trainingComplete ||
    verifiedPolicies.removed.policiesSha256 === verifiedPolicies.observations.policiesSha256 &&
    verifiedPolicies.restored.policiesSha256 === verifiedPolicies.learned.policiesSha256) &&
    verifiedPolicies.learned.policiesSha256 !== verifiedPolicies.observations.policiesSha256,
  'Reopened controls do not isolate learned state and matched observations')
  yield* need(prefix.stores.every(arm => same(histories[arm][0], histories.parent[0])) &&
    (!prefix.trainingComplete || same(histories.learned, histories.restored)),
    'Reopened controls disagree on the initial policy or the restored learning history')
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
  if (!prefix.complete) return { measurements, wireEvidence, verifiedPolicies, verifiedUpdates,
    verdict: { status: 'INCOMPLETE', comparisons: [] } }
  const verdict = assessEfficacy(design, registeredDesignSha256, measurements)
  const census = documentAuditCensus(study)
  const auditCensus = census ? { ...census, ...describeObservedThresholds(design, verdict),
    tokenBasis: 'NATIVE_MODEL_USAGE_AND_CALLER_STAGE_ACCOUNTING' } : null
  return { measurements, wireEvidence, verifiedPolicies, verifiedUpdates, verdict, auditCensus }
})
