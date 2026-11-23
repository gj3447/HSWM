/** Shared operator policy with a separately pinned document in each execution's event. */
import { Effect, Schema } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { executeActivationLoop } from '../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js'
import { ContextPresentationSchema } from '../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js'
import { canonical, sha256 } from './domain.mts'

export const documentObservationsMedia = 'application/vnd.hswm.document-training-observations-v1+json'
export const documentObservationMaximumBytes = 8192
export const documentObservationPacket = (studyPlanSha256, episodes) => Buffer.from(canonical({
  contract: 'hswm-document-training-observations/v1', studyPlanSha256, episodes
}))
export const documentActivationEvent = (native, question, evidence, contentUtf8, observedTraining) =>
  native.contextJson({ contract: 'hswm-document-activation-event/v1', question,
    source: { ...evidence, contentUtf8 }, ...(observedTraining === undefined ? {} : { observedTraining }) })
const invalid = detail => new Error(`Document activation: ${detail}`)
const sameLineage = (a, b) => a.schemaVersion === b.schemaVersion && a.lineageId === b.lineageId && a.atomUid === b.atomUid

const currentDocument = (native, runtime, key, digest) => Effect.gen(function* () {
  const snapshot = yield* runtime.snapshot
  const revisions = snapshot.canonical.atoms.filter(atom => sameLineage(atom.key, key))
  const identity = native.canonicalAtomV2KeyId(key)
  const atom = revisions.find(value => native.canonicalAtomV2KeyId(value.key) === identity)
  if (!atom || atom.kind !== 'semantic_participant' || atom.lifecycle !== 'ADMITTED' ||
      revisions.some(value => value.key.revisionId > key.revisionId) || atom.content.sha256 !== digest) {
    return yield* Effect.fail(invalid('document pin is missing, stale or changed'))
  }
  if (atom.content.mediaType !== 'text/plain' || atom.content.byteLength < 1 || atom.content.byteLength > 8192) {
    return yield* Effect.fail(invalid('expected a bounded plain-text source'))
  }
  return atom
})

/**
 * The policy is scoped to its stable operator relations. Document bytes and
 * role stay inside the exact native event/trace, with a fresh read at each
 * outcome/write boundary. Existing native admission handles state conflicts.
 */
export const executeDocumentActivation = (native, runtime, operatorSpec, request, ports) => Effect.gen(function* () {
  if ((request.mode !== 'TRAIN' && request.mode !== 'AUDIT') || typeof request.question !== 'string' || !request.question.trim() ||
      typeof request.document?.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(request.document.sha256)) {
    return yield* Effect.fail(invalid('explicit mode, question and document digest are required'))
  }
  const key = yield* Schema.decodeUnknown(native.CanonicalAtomV2KeySchema)(request.document.key, { onExcessProperty: 'error' })
  const mode = request.mode
  const question = request.question
  const expectedSha256 = request.document.sha256
  const recheck = () => currentDocument(native, runtime, key, expectedSha256)
  const atom = yield* recheck()
  const literal = yield* runtime.readContent(atom.content)
  if (literal.byteLength !== atom.content.byteLength || sha256(literal) !== expectedSha256) {
    return yield* Effect.fail(invalid('document bytes differ from the admitted descriptor'))
  }
  const contentUtf8 = yield* Effect.try({ try: () => new TextDecoder('utf-8', { fatal: true }).decode(literal),
    catch: () => invalid('document is not valid UTF-8') })
  const evidence = { role: 'evidence', key: atom.key, owner: atom.responsibilityOwner, content: atom.content }
  let observedTraining
  if (request.trainingObservations !== undefined) {
    const content = request.trainingObservations
    if (mode !== 'AUDIT' || content?.mediaType !== documentObservationsMedia || content.byteLength > documentObservationMaximumBytes) {
      return yield* Effect.fail(invalid('training observations are only available to bounded AUDIT input'))
    }
    const bytes = yield* runtime.readContent(content)
    if (bytes.byteLength !== content.byteLength || sha256(bytes) !== content.sha256) {
      return yield* Effect.fail(invalid('training observations differ from their immutable descriptor'))
    }
    const value = yield* Effect.try({ try: () => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      catch: () => invalid('training observations are not valid JSON') })
    if (value?.contract !== 'hswm-document-training-observations/v1' || !Array.isArray(value.episodes)) {
      return yield* Effect.fail(invalid('unknown training observation contract'))
    }
    observedTraining = { sha256: content.sha256, value }
  }
  const event = documentActivationEvent(native, question, evidence, contentUtf8, observedTraining)
  const plan = yield* native.prepareSemanticContext(runtime, { ...operatorSpec, event })
  if (plan.bindings.some(binding => binding.participants.some(participant => sameLineage(participant.key, key)))) {
    return yield* Effect.fail(invalid('the document is part of the policy scope; this is not shared-document activation'))
  }
  const decision = { policyKey: request.policyKey,
    mode: mode === 'TRAIN' ? 'EXPLORE' : 'EXPLOIT',
    features: { encoderRevision: request.features.encoderRevision, values: request.features.values,
      eventSha256: native.contextHash(event) } }
  let presentation = request.presentation ?? 'canonical_json'
  if (request.operatorPresentations !== undefined) {
    const presentations = yield* Schema.decodeUnknown(Schema.Record({ key: Schema.String, value: ContextPresentationSchema }))(request.operatorPresentations)
    if (Object.keys(presentations).length !== plan.spec.candidates.length ||
        plan.spec.candidates.some(candidate => !Object.hasOwn(presentations, candidate.id))) {
      return yield* Effect.fail(invalid('presentations must bind every registered operator'))
    }
    const selected = yield* native.selectContextActivation(runtime, plan, decision)
    presentation = presentations[selected.candidateId]
  }
  const result = yield* executeActivationLoop(runtime, plan, { decision, mode, cell: request.cell,
    target: request.target, presentation }, {
    http: { postJson: call => recheck().pipe(Effect.flatMap(() => ports.http.postJson(call))) },
    evaluate: execution => recheck().pipe(Effect.flatMap(() => ports.evaluate(execution, evidence))),
    admit: proposal => recheck().pipe(Effect.flatMap(() => ports.admit(proposal)))
  })
  const receipt = { contract: 'hswm-document-activation-receipt/v1', mode, status: result.status,
    questionSha256: native.contextHash(question), evidence, scopeSha256: native.activationScopeHash(plan),
    ...(observedTraining ? { observationsSha256: observedTraining.sha256 } : {}),
    policyBefore: result.execution.selection.policyKey, policyContentSha256: result.execution.selection.policyContent.sha256,
    policyAfter: result.readback?.atom.key ?? null,
    trace: result.execution.trace?.traceContent ?? null }
  return { ...result, receipt }
})
