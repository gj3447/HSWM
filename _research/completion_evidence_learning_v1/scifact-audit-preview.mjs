/** Re-render registered AUDIT prompts after exact TRAIN replay without a provider port. */
import { readFile } from 'node:fs/promises'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { makeCanonicalAtomV2ContentDescriptor } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content.js'
import { renderContextPrompt } from '../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js'
import { owner } from './bootstrap.mjs'
import { sha256 } from './domain.mts'
import { sourceFor } from './judgment-domain.mts'
import { documentActivationEvent } from './document-activation.mjs'
import { documentWireSchedule } from './scifact-document-controls.mjs'
import { compactDocumentPresentation, documentStudyFeatures, documentStudyPresentation, documentStudySourceKey,
  prepareDocumentStudyContext, presentationForDocumentOperator } from './scifact-document-study.mjs'
import { loadRoutingTokenizer, tokenizerIdentity } from './routing-cost-local-tokenizer.mjs'
import { need, policies, policyHash, withStore } from './run.mjs'

const size = value => Number.isSafeInteger(value) && value > 0
const historicalCalibrationSha256 = '235e65a3c03571b4a76250e1774122c46e2abeb8470c9afc1e041564efc8f7b4'

export async function loadAuditTokenizer(directory, calibrationPath) {
  const raw = await readFile(calibrationPath)
  const calibrationSha256 = sha256(raw)
  if (calibrationSha256 !== historicalCalibrationSha256) {
    throw new Error('Expected the source-bound historical routing tokenizer calibration')
  }
  const { calibratedWires, measuredContextLimit } = JSON.parse(raw).tokenizer
  return { tokenize: await loadRoutingTokenizer(directory), historicalModelLimit: measuredContextLimit,
    calibrationSha256, calibratedWires, tokenizerIdentity }
}

const packetFor = (runtime, descriptor) => Effect.gen(function* () {
  const content = yield* runtime.readContent(descriptor)
  yield* need(content.byteLength === descriptor.byteLength && sha256(content) === descriptor.sha256,
    'TRAIN observations differ from the verified descriptor')
  return { sha256: descriptor.sha256, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content)) }
})

const eventFor = (native, item, packet) => Effect.gen(function* () {
  const text = sourceFor(item)
  const content = yield* makeCanonicalAtomV2ContentDescriptor('text/plain', Buffer.from(text))
  return documentActivationEvent(native, item.question, { role: 'evidence', key: documentStudySourceKey(item), owner, content }, text, packet)
})

/** The verified TRAIN snapshot stays read-only. Exposure of AUDIT labels is unnecessary to form requests. */
export const previewDocumentAudit = (native, root, study, result, tokenize, limits) => Effect.gen(function* () {
  const cases = new Map(study.cases.map(item => [item.id, item]))
  const audit = documentWireSchedule(study.plan.schedule).filter(episode => episode.mode === 'AUDIT')
  yield* need(result.audit.length === 0 && result.observations && audit.length > 0, 'Audit preview requires a completed TRAIN-only snapshot')
  const byArm = {}
  for (const arm of Object.keys(result.phases)) {
    byArm[arm] = yield* withStore(native, root, arm, Effect.gen(function* () {
      const runtime = yield* native.CanonicalAtomV2DurableRuntime
      const current = yield* policies(runtime)
      yield* need(current.length === 1 && policyHash(current) === result.phases[arm].policiesSha256,
        'Native control policy differs from the verified TRAIN snapshot')
      const packet = arm === 'parent' ? undefined : yield* packetFor(runtime, result.observations)
      const example = yield* eventFor(native, cases.get(audit[0].caseId), packet)
      const scope = yield* prepareDocumentStudyContext(native, runtime, example, study)
      const { canonical: state } = yield* runtime.snapshot
      const templates = new Map()
      // In both registered document presentations the frames expose fixed rule/role content, with the event supplied separately.
      for (const candidate of scope.spec.candidates) {
        const presentation = presentationForDocumentOperator(study, candidate.id)
        yield* need(presentation === documentStudyPresentation || presentation === compactDocumentPresentation,
          'Audit preview only supports the registered document presentations')
        const { assembly } = yield* native.assembleSelectedSemanticContext(runtime, scope, {
          planSha256: scope.planSha256, status: 'SELECTED', candidateId: candidate.id
        })
        templates.set(candidate.id, { payload: assembly.payload, presentation })
      }
      const rows = new Map()
      for (const { caseId } of audit.filter(episode => episode.arm === arm)) {
        const item = cases.get(caseId)
        const event = yield* eventFor(native, item, packet)
        const plan = yield* native.buildContextPlan({ ...scope.spec, event }, state)
        const features = { ...documentStudyFeatures(item.question), eventSha256: native.contextHash(event) }
        const choice = yield* native.chooseActivation(plan, current[0].policy, features, 'EXPLOIT')
        const template = templates.get(choice.candidateId)
        const prompt = yield* renderContextPrompt({ payload: { ...template.payload, event } }, template.presentation)
        const inputTokens = tokenize({ messages: [{ role: 'user', content: prompt }] }).length
        yield* need(size(inputTokens), 'Audit tokenizer returned an invalid input count')
        const reservedTokens = inputTokens + limits.maxOutputTokens
        rows.set(caseId, { arm, caseId, operator: choice.candidateId, presentation: template.presentation,
          promptSha256: sha256(prompt), inputTokens, reservedTokens,
          exceedsGroupCap: reservedTokens > limits.maximumTokensPerGroup,
          exceedsHistoricalContext: reservedTokens > limits.historicalModelLimit })
      }
      return rows
    }), true)
  }
  const requests = audit.map(({ arm, caseId }) => byArm[arm].get(caseId))
  const totalInputTokens = requests.reduce((sum, item) => sum + item.inputTokens, 0)
  const totalReservedTokens = requests.reduce((sum, item) => sum + item.reservedTokens, 0)
  yield* need(Number.isSafeInteger(totalReservedTokens), 'Audit reservations exceed exact integer accounting')
  const overLimit = requests.filter(item => item.exceedsGroupCap || item.exceedsHistoricalContext).length
  const previous = limits.observedTrainingTokens
  const maximumTotal = previous === null ? null : previous + totalReservedTokens
  const minimumTotal = previous === null ? null : previous + totalInputTokens
  yield* need(maximumTotal === null || Number.isSafeInteger(maximumTotal), 'Whole-study reservations exceed exact integer accounting')
  return { status: overLimit ? 'AUDIT_REQUEST_LIMIT_EXCEEDED' : maximumTotal === null ? 'AUDIT_PRIOR_USAGE_UNRESOLVED' :
    minimumTotal > limits.maximumTotalTokens ? 'AUDIT_INPUT_TOTAL_EXCEEDS_BUDGET' : maximumTotal > limits.maximumTotalTokens ?
      'AUDIT_WORST_CASE_TOTAL_EXCEEDS_BUDGET' : 'AUDIT_RESERVATIONS_FIT_HISTORICAL_TOKENIZER',
  verifiedRequests: requests.length, overLimit, maximumReservedTokens: requests.reduce((max, row) => Math.max(max, row.reservedTokens), 0),
  totalInputTokens, totalReservedTokens, minimumTotal, maximumTotal, requests, newCalls: 0 }
})
