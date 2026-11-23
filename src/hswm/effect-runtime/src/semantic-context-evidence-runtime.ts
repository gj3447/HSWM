/** Query-driven local retrieval using the existing native activation, owner admission and W loop. */
import { Data, Effect, Either, Ref, Schema } from "effect"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema, canonicalAtomV2KeyId, type CanonicalAtomV2Key } from "./canonical-atom-v2-schema.js"
import { makeCanonicalAtomV2ContentDescriptor, type CanonicalAtomV2ContentDescriptor } from "./canonical-atom-v2-content.js"
import { ContextSpecSchema, contextError, contextHash, contextJson, type ContextPlan } from "./semantic-context-domain.js"
import { parseJson } from "./adaptive-domain.js"
import { evidenceActionUncertaintyFormat } from "./adaptive-output-domain.js"
import { decodeContextCell, prepareSemanticContext } from "./semantic-context-runtime.js"
import { executeActivationLoop, ActivationAssessmentSchema, type ActivationLoopPorts } from "./semantic-context-loop-runtime.js"
import { ActivationFeaturesSchema, type ActivationFeatures } from "./semantic-context-activation-domain.js"
import { EvidenceResourceScopeSchema, EvidenceStepSchema, inspectEvidenceAction, reserveEvidenceWire, validateEvidenceNavigation, type EvidenceStep, type EvidenceAction, type VisitedEvidence } from "./semantic-context-evidence-domain.js"
import { AdaptiveExecutorError, type AdaptiveHttpRequest } from "./adaptive-executor.js"

export const EVIDENCE_STEP_MEDIA = "application/vnd.hswm.evidence-step-v1+json"
const checkpointMedia = "application/vnd.hswm.evidence-hop-checkpoint-v1+json"
const episodePrefixMedia = "application/vnd.hswm.evidence-episode-prefix-v1+json"
const wireMedia = "application/vnd.hswm.context-wire-request-v1+json"
type Runtime = CanonicalAtomV2DurableRuntime["Type"]
type WireHold = { readonly reason: "WIRE_BUDGET"; readonly stepKey: CanonicalAtomV2Key;
  readonly maximumWireBytes: number; readonly remainingWireBytes: number; readonly attemptedRequest: CanonicalAtomV2ContentDescriptor }
type Withheld = WireHold | { readonly reason: "RESOURCE_OUTSIDE_SCOPE" }
type UnknownTransport = { readonly reason: "TRANSPORT_OUTCOME_UNKNOWN"; readonly stepKey: CanonicalAtomV2Key;
  readonly planSha256: string; readonly policyKey: CanonicalAtomV2Key; readonly maximumWireBytes: number;
  readonly wireBytesBeforeAttempt: number; readonly attemptedRequest: CanonicalAtomV2ContentDescriptor;
  readonly transportErrorCode: AdaptiveExecutorError["code"]; readonly response: null }
export class EvidenceTraversalTransportError extends Data.TaggedError("EvidenceTraversalTransportError")<{
  readonly code: "CONTEXT_EXECUTION_FAILED"
  readonly reason: "TRANSPORT_OUTCOME_UNKNOWN"
  readonly detail: string
  readonly receiptContent: CanonicalAtomV2ContentDescriptor
}> {}
const invalid = (detail: string) => contextError("EVIDENCE_TRAVERSAL_INVALID", detail)
const same = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) => canonicalAtomV2KeyId(a) === canonicalAtomV2KeyId(b)
const digest = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const HopCheckpoint = Schema.Struct({
  contract: Schema.Literal("hswm-evidence-hop-checkpoint/v1"), journalLineageId: Schema.NonEmptyString,
  headSha256: digest, stateRevision: Schema.Number.pipe(Schema.int(), Schema.nonNegative()),
  stepKey: CanonicalAtomV2KeySchema, policyKey: CanonicalAtomV2KeySchema, planSha256: digest,
  spec: ContextSpecSchema, features: ActivationFeaturesSchema, mode: Schema.Literal("TRAIN", "AUDIT"), cell: Schema.Unknown,
  attemptedRequest: CanonicalAtomV2ContentSchema,
  visited: Schema.Array(Schema.Struct({ sourceId: Schema.NonEmptyString, key: CanonicalAtomV2KeySchema, sha256: digest })).pipe(Schema.maxItems(64)),
  previous: Schema.NullOr(Schema.Struct({ trace: CanonicalAtomV2ContentSchema, policyAfter: Schema.NullOr(CanonicalAtomV2KeySchema) })),
  episodePrefix: Schema.optional(CanonicalAtomV2ContentSchema)
})
const evidenceText = (bytes: Uint8Array) => Effect.try({
  try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes), catch: () => invalid("Evidence must be complete UTF-8")
})
const stage = (runtime: Runtime, media: string, record: unknown) => runtime.stageContent(media, new TextEncoder().encode(contextJson(record)))
const transportError = (detail: string) => new AdaptiveExecutorError({ code: "HTTP_FAILED", detail })
const currentAtom = (runtime: Runtime, key: CanonicalAtomV2Key) => Effect.gen(function* () {
  const state = (yield* runtime.snapshot).canonical
  const versions = state.atoms.filter(a => a.key.schemaVersion === key.schemaVersion && a.key.lineageId === key.lineageId && a.key.atomUid === key.atomUid)
  const atom = versions.find(a => same(a.key, key))
  if (!atom || atom.lifecycle !== "ADMITTED" || versions.some(a => a.key.revisionId > key.revisionId))
    return yield* Effect.fail(invalid("Expected current admitted source/step; historical pins are not silently rebound"))
  return atom
})
export const readEvidenceStep = (runtime: Runtime, key: CanonicalAtomV2Key) => Effect.gen(function* () {
  const atom = yield* currentAtom(runtime, key)
  if (atom.content.mediaType !== EVIDENCE_STEP_MEDIA || atom.content.byteLength > 65536)
    return yield* Effect.fail(invalid("Expected bounded evidence step"))
  const step = yield* Schema.decodeUnknown(EvidenceStepSchema)(yield* parseJson(new TextDecoder().decode(yield* runtime.readContent(atom.content))), { onExcessProperty: "error" })
  const expected = step.edges.map(e => ({ referenceType: "hswm:activation:next", role: e.id, target: e.next }))
  if (contextHash(expected) !== contextHash(atom.references.filter(r => r.referenceType === "hswm:activation:next")))
    return yield* Effect.fail(invalid("Local edge identities differ from native next references"))
  return { atom, step }
})
export interface EvidenceTraversalPorts<E, R> extends ActivationLoopPorts<E, R> {
  readonly features: (plan: ContextPlan, step: EvidenceStep) => Effect.Effect<ActivationFeatures, E, R>
  readonly target: (policyKey: CanonicalAtomV2Key) => unknown
  readonly predictionOptions?: (plan: ContextPlan, step: EvidenceStep) => Effect.Effect<ReadonlyArray<string>, E, R>
  /** The transport that durably binds its intent to the exact native checkpoint. */
  readonly checkpointedHttp?: (request: AdaptiveHttpRequest, checkpoint: CanonicalAtomV2ContentDescriptor) =>
    Effect.Effect<Uint8Array, AdaptiveExecutorError>
}

const bindAssessment = (runtime: Runtime, execution: Parameters<ActivationLoopPorts<never, never>["evaluate"]>[0],
  external: typeof ActivationAssessmentSchema.Type, rejection: string | null) => Effect.gen(function* () {
  const outcome = yield* stage(runtime, "application/vnd.hswm.evidence-action-outcome-v1+json", {
    external, actionIntegrity: rejection ?? "VALID", trace: execution.trace?.traceContent ?? null, semanticTruth: "EXTERNAL_EVALUATOR_ONLY"
  })
  return { ...external, reward: rejection && external.reward !== null ? 0 : external.reward,
    continue: rejection ? false : external.continue, observed: contextJson({ outcome, actionIntegrity: rejection ?? "VALID" }) }
})

/** Re-evaluate one archived response at its exact native head; the only transport is local byte comparison. */
export const replayArchivedEvidenceHop = <E, R>(runtime: Runtime, rawCheckpoint: unknown,
  archive: { readonly requestSha256: string; readonly response: Uint8Array; readonly mode: "TRAIN" | "AUDIT" },
  ports: Pick<ActivationLoopPorts<E, R>, "evaluate" | "admit" | "beforeAdmit"> & { readonly target: (policyKey: CanonicalAtomV2Key) => unknown }) => Effect.gen(function* () {
  const content = yield* Schema.decodeUnknown(CanonicalAtomV2ContentSchema)(rawCheckpoint, { onExcessProperty: "error" })
  if (content.mediaType !== checkpointMedia || content.byteLength > 262144 || archive.response.byteLength < 1 || archive.response.byteLength > 1048576)
    return yield* Effect.fail(invalid("Expected bounded archived response and native checkpoint"))
  const saved = yield* Schema.decodeUnknown(HopCheckpoint)(
    yield* parseJson(yield* evidenceText(yield* runtime.readContent(content))), { onExcessProperty: "error" })
  if (saved.mode !== archive.mode) return yield* Effect.fail(invalid("Archived hop mode differs from the registered episode"))
  const head = yield* runtime.snapshot
  if (head.journalLineageId !== saved.journalLineageId || head.journalHead.sha256 !== saved.headSha256 ||
      head.canonical.revision !== saved.stateRevision) return yield* Effect.fail(invalid("Archived hop's native head moved; refusing replay"))
  const { step } = yield* readEvidenceStep(runtime, saved.stepKey)
  if (step.policyUid !== saved.policyKey.atomUid)
    return yield* Effect.fail(invalid("Archived hop no longer matches the admitted step"))
  const plan = yield* prepareSemanticContext(runtime, { ...step.spec, event: saved.spec.event })
  if (plan.planSha256 !== saved.planSha256 || contextHash(plan.spec) !== contextHash(saved.spec))
    return yield* Effect.fail(invalid("Archived hop plan differs from native readback"))
  const event = yield* Schema.decodeUnknown(Schema.Struct({
    previous: Schema.NullOr(digest), allowedResources: Schema.optional(EvidenceResourceScopeSchema)
  }))(yield* parseJson(saved.spec.event))
  if (event.previous !== (saved.previous?.trace.sha256 ?? null) ||
      (event.allowedResources !== undefined && !event.allowedResources.includes(step.resource)))
    return yield* Effect.fail(invalid("Archived hop predecessor or resource scope differs"))
  if (saved.previous) {
    yield* runtime.readContent(saved.previous.trace)
    if (saved.previous.policyAfter) yield* currentAtom(runtime, saved.previous.policyAfter)
  }
  if (new Set(saved.visited.map(source => source.sourceId)).size !== saved.visited.length)
    return yield* Effect.fail(invalid("Archived evidence has duplicate source IDs"))
  const visited = yield* Effect.forEach(saved.visited, source => Effect.gen(function* () {
    const actual = yield* currentAtom(runtime, source.key)
    if (actual.content.sha256 !== source.sha256 || !plan.bindings.some(binding =>
      binding.participants.some(role => role.role === "evidence" && same(role.key, source.key) && role.content.sha256 === source.sha256)))
      return yield* Effect.fail(invalid("Archived evidence differs from the exact native role"))
    const text = yield* evidenceText(yield* runtime.readContent(actual.content))
    return { ...source, text }
  }))
  if (saved.attemptedRequest.mediaType !== wireMedia || saved.attemptedRequest.byteLength > 1048576 ||
      saved.attemptedRequest.sha256 !== archive.requestSha256)
    return yield* Effect.fail(invalid("Archived request descriptor is outside the wire contract"))
  const originalWire = yield* runtime.readContent(saved.attemptedRequest)
  const response = Uint8Array.from(archive.response)
  let replayed = false
  const result = yield* executeActivationLoop(runtime, plan, {
    mode: saved.mode, decision: { policyKey: saved.policyKey, features: saved.features, mode: saved.mode === "TRAIN" ? "EXPLORE" : "EXPLOIT" },
    cell: saved.cell, target: ports.target(saved.policyKey),
    presentation: event.allowedResources === undefined ? "source_evidence_tail" : "evidence_action_compact"
  }, {
    ...ports,
    http: { postJson: request => Effect.suspend(() => {
      if (replayed || request.body.byteLength !== originalWire.byteLength || !originalWire.every((byte, index) => byte === request.body[index]))
        return Effect.fail(transportError("Rebuilt wire request differs from the archived checkpoint"))
      replayed = true
      return Effect.succeed(response)
    }) },
    evaluate: execution => Effect.gen(function* () {
      if (!replayed || !execution.trace) return yield* Effect.fail(invalid("Archived response was not used"))
      const checked = inspectEvidenceAction(execution.trace.prediction, step, visited, event.allowedResources)
      const external = yield* Schema.decodeUnknown(ActivationAssessmentSchema)(yield* ports.evaluate(execution), { onExcessProperty: "error" })
      return yield* bindAssessment(runtime, execution, external, Either.isLeft(checked) ? checked.left.code : null)
    })
  })
  return { result, stepKey: saved.stepKey, prior: saved.previous, checkpoint: content }
})

export const executeEvidenceTraversal = <E, R>(runtime: Runtime, request: {
  readonly entry: CanonicalAtomV2Key; readonly question: string; readonly mode: "TRAIN" | "AUDIT"; readonly cell: unknown
  readonly maximumHops: number; readonly maximumEvidenceBytes: number; readonly maximumWireBytes: number
  readonly allowedResources?: ReadonlyArray<string>
}, ports: EvidenceTraversalPorts<E, R>) => Effect.gen(function* () {
  const maximumWireBytes = request.maximumWireBytes
  const allowedResources = request.allowedResources === undefined ? undefined :
    yield* Schema.decodeUnknown(EvidenceResourceScopeSchema)(request.allowedResources)
  const resourceScope = allowedResources === undefined ? {} : { allowedResources }
  if (!Number.isInteger(request.maximumHops) || request.maximumHops < 1 || request.maximumHops > 8 ||
    !request.question.trim() || request.question.length > 4096 ||
    !Number.isSafeInteger(request.maximumEvidenceBytes) || request.maximumEvidenceBytes < 1 || request.maximumEvidenceBytes > 524288 ||
    !Number.isSafeInteger(maximumWireBytes) || maximumWireBytes < 1 || maximumWireBytes > 8388608)
    return yield* Effect.fail(invalid("Explicit bounded question, hop, unique evidence and cumulative wire budgets required"))
  const hops: Array<{ readonly stepKey: CanonicalAtomV2Key; readonly decision: EvidenceAction | null; readonly rejection: string | null;
    readonly result: Effect.Effect.Success<ReturnType<typeof executeActivationLoop<E, R>>> }> = []
  const visited: Array<VisitedEvidence & { readonly key: CanonicalAtomV2Key }> = []
  const pinned: Array<{ readonly key: CanonicalAtomV2Key; readonly sha256: string }> = []
  let cursor = request.entry, required: ReadonlyArray<string> = [], evidenceBytes = 0, wireBytes = 0
  let expectedResource: string | null = null
  const recheck = () => Effect.forEach(pinned, pin => currentAtom(runtime, pin.key).pipe(Effect.flatMap(atom =>
    atom.content.sha256 === pin.sha256 ? Effect.void : Effect.fail(invalid("Visited binding changed during this traversal")))), { discard: true })
  type Status = "ANSWERED" | "ABSTAINED" | "HELD" | "INVALID_ACTION" | "CYCLE" | "HOP_BUDGET" | "EVIDENCE_BUDGET" | "TRANSPORT_OUTCOME_UNKNOWN"
  const finish = <S extends Status>(status: S, answer: string | null = null, withheld?: Withheld,
    transport?: UnknownTransport) => Effect.gen(function* () {
    const record = { contract: "hswm-evidence-traversal/v1", questionSha256: contextHash(request.question), mode: request.mode,
      status, answer, evidenceBytes, wireBytes, maximumHops: request.maximumHops, ...resourceScope,
      ...(withheld === undefined ? {} : { withheld }),
      ...(transport === undefined ? {} : { transport }),
      visited: visited.map(({ text: _text, ...v }) => v),
      hops: hops.map(h => ({ stepKey: h.stepKey, decision: h.decision, rejection: h.rejection, trace: h.result.execution.trace?.traceContent ?? null,
        assessment: h.result.assessment, policyBefore: h.result.execution.selection.policyKey, policyAfter: h.result.readback?.atom.key ?? null })) }
    // Reader: consumer checker compares the route, quote bindings and actual native traces.
    const receiptContent = yield* runtime.stageContent("application/vnd.hswm.evidence-traversal-v1+json", new TextEncoder().encode(contextJson(record)))
    return { ...record, hops, receiptContent, grounding: "QUOTE_INTEGRITY_NOT_ENTAILMENT" as const,
      credit: "PER_HOP_EXTERNAL_OUTCOME_NOT_TERMINAL_CAUSAL_CREDIT" as const,
      locality: "VISITED_CONTENT_ONLY;NATIVE_SNAPSHOT_RESTORE_NOT_LOCAL" as const }
  })
  for (let index = 0; index < request.maximumHops; index++) {
    if (hops.some(h => same(h.stepKey, cursor))) return yield* finish("CYCLE")
    yield* recheck()
    const { atom, step } = yield* readEvidenceStep(runtime, cursor)
    if (allowedResources !== undefined && !allowedResources.includes(step.resource)) return yield* finish("HELD", null, { reason: "RESOURCE_OUTSIDE_SCOPE" })
    if (step.spec.minimumConfidence !== 0 || step.spec.minimumMargin !== 0)
      return yield* Effect.fail(invalid("Native W scores are not calibrated Jev probabilities; probability thresholds cannot be silently ignored"))
    if (expectedResource !== null && step.resource !== expectedResource)
      return yield* Effect.fail(invalid("Native continuation does not represent the selected USL resource"))
    if (required.some(uid => !step.spec.mandatoryRelationUids.includes(uid)))
      return yield* Effect.fail(invalid("Continuation dropped a required rule or its source/exception roles"))
    required = step.spec.mandatoryRelationUids
    const event = contextJson({ question: request.question, hop: index, remainingHops: request.maximumHops - index,
      previous: hops.at(-1)?.result.execution.trace?.traceContent.sha256 ?? null, ...resourceScope })
    const plan = yield* prepareSemanticContext(runtime, { ...step.spec, event })
    const mandatory = plan.bindings.filter(b => required.includes(b.key.atomUid)).flatMap(b => b.participants)
    if (!mandatory.some(p => same(p.key, cursor)) || !mandatory.some(p => same(p.key, step.navigation)))
      return yield* Effect.fail(invalid("Step and complete USL navigation must be activated as mandatory participants"))
    pinned.push({ key: cursor, sha256: atom.content.sha256 })
    const nav = yield* currentAtom(runtime, step.navigation)
    if (nav.content.byteLength > 65536) return yield* Effect.fail(invalid("Complete local USL context exceeds the step budget"))
    yield* validateEvidenceNavigation(yield* parseJson(new TextDecoder().decode(yield* runtime.readContent(nav.content))), step)
    pinned.push({ key: nav.key, sha256: nav.content.sha256 })
    for (const source of step.evidence) {
      if (!mandatory.some(p => p.role === "evidence" && same(p.key, source.key) && p.content.sha256 === source.sha256))
        return yield* Effect.fail(invalid("Source must be an exact evidence role in a mandatory activated relation"))
      const previous = visited.find(v => v.sourceId === source.sourceId)
      if (previous) {
        if (!same(previous.key, source.key) || previous.sha256 !== source.sha256) return yield* Effect.fail(invalid("Source ID collision"))
        continue
      }
      const sourceAtom = yield* currentAtom(runtime, source.key)
      if (sourceAtom.content.sha256 !== source.sha256) return yield* Effect.fail(invalid("Evidence content pin mismatch"))
      if (evidenceBytes + sourceAtom.content.byteLength > request.maximumEvidenceBytes) return yield* finish("EVIDENCE_BUDGET")
      const bytes = yield* runtime.readContent(sourceAtom.content)
      const sourceText = yield* evidenceText(bytes)
      evidenceBytes += bytes.byteLength
      visited.push({ ...source, text: sourceText }); pinned.push({ key: source.key, sha256: source.sha256 })
    }
    if (plan.bindings.flatMap(b => b.participants).filter(p => p.role === "evidence")
      .some(p => !visited.some(v => same(v.key, p.key) && v.sha256 === p.content.sha256)))
      return yield* Effect.fail(invalid("All candidate evidence must be declared and counted in the evidence budget"))
    const policies = (yield* runtime.snapshot).canonical.atoms.filter(a => a.key.atomUid === step.policyUid)
    if (!policies.length || new Set(policies.map(a => contextJson([a.key.schemaVersion, a.key.lineageId]))).size !== 1)
      return yield* Effect.fail(invalid("Expected one existing policy lineage at this step"))
    const policy = policies.reduce((a, b) => a.key.revisionId > b.key.revisionId ? a : b)
    const features = yield* Schema.decodeUnknown(ActivationFeaturesSchema)(yield* ports.features(plan, step), { onExcessProperty: "error" })
    let cell = request.cell
    if (ports.predictionOptions) {
      const baseCell = yield* decodeContextCell(cell)
      if (baseCell.prediction_options !== undefined) return yield* Effect.fail(invalid("Conflicting static and step-bound prediction options"))
      cell = { ...baseCell, prediction_options: yield* ports.predictionOptions(plan, step),
        ...(allowedResources === undefined ? {} : { uncertainty_format: evidenceActionUncertaintyFormat }) }
    }
    let decision: EvidenceAction | null = null, rejection: string | null = null
    const wireStop = yield* Ref.make<WireHold | UnknownTransport | null>(null)
    const attempt = yield* executeActivationLoop(runtime, plan, { decision: { policyKey: policy.key, features, mode: request.mode === "TRAIN" ? "EXPLORE" : "EXPLOIT" },
      mode: request.mode, target: ports.target(policy.key), cell, presentation: allowedResources === undefined ? "source_evidence_tail" : "evidence_action_compact" }, {
      ...ports,
      http: { postJson: call => Effect.gen(function* () {
        const attemptedRequest = yield* makeCanonicalAtomV2ContentDescriptor(wireMedia, call.body)
          .pipe(Either.mapLeft(() => new AdaptiveExecutorError({ code: "HTTP_FAILED", detail: "Cannot describe the bounded request body" })))
        const wireBytesBeforeAttempt = wireBytes
        const reserved = reserveEvidenceWire(maximumWireBytes, wireBytesBeforeAttempt, call.body.byteLength)
        if (reserved === null) {
          const hold: WireHold = { reason: "WIRE_BUDGET", stepKey: cursor,
            maximumWireBytes, remainingWireBytes: maximumWireBytes - wireBytes, attemptedRequest }
          yield* Ref.set(wireStop, hold)
          return yield* Effect.fail(new AdaptiveExecutorError({ code: "HTTP_FAILED", detail: "Cumulative traversal wire budget exceeded before provider call" }))
        }
        wireBytes = reserved
        let dispatched = (input: AdaptiveHttpRequest) => ports.http.postJson(input)
        const boundTransport = ports.checkpointedHttp
        if (boundTransport) {
          const checkpoint = yield* Effect.gen(function* () {
            const head = yield* runtime.snapshot
            if (head.canonical.revision !== plan.stateRevision) return yield* Effect.fail(invalid("Native head changed before dispatch checkpoint"))
            const previous = hops.at(-1)?.result
            const episodePrefix = yield* stage(runtime, episodePrefixMedia, {
              contract: "hswm-evidence-episode-prefix/v1", hops, evidenceBytes, wireBytes, maximumHops: request.maximumHops
            })
            const bound: typeof HopCheckpoint.Type = { contract: "hswm-evidence-hop-checkpoint/v1",
              journalLineageId: head.journalLineageId, headSha256: head.journalHead.sha256, stateRevision: plan.stateRevision,
              stepKey: cursor, policyKey: policy.key, planSha256: plan.planSha256, spec: plan.spec, features, mode: request.mode,
              cell, attemptedRequest, episodePrefix, visited: visited.map(({ text: _text, ...v }) => v),
              previous: previous?.execution.trace ? { trace: previous.execution.trace.traceContent, policyAfter: previous.readback?.atom.key ?? null } : null }
            return yield* stage(runtime, checkpointMedia, bound)
          }).pipe(Effect.mapError(() => transportError("Native dispatch checkpoint could not be staged")))
          dispatched = input => boundTransport(input, checkpoint)
        }
        const response = yield* dispatched(call).pipe(Effect.either)
        if (Either.isRight(response)) return response.right
        const failed: UnknownTransport = { reason: "TRANSPORT_OUTCOME_UNKNOWN", stepKey: cursor,
          planSha256: plan.planSha256, policyKey: policy.key, maximumWireBytes, wireBytesBeforeAttempt,
          attemptedRequest, transportErrorCode: response.left.code, response: null }
        yield* Ref.set(wireStop, failed)
        return yield* Effect.fail(response.left)
      }) },
      evaluate: execution => Effect.gen(function* () {
        // No evaluator may turn invalid/unvisited citations into positive native learning credit.
        const checked = inspectEvidenceAction(execution.trace?.prediction ?? "", step, visited, allowedResources)
        decision = Either.isRight(checked) ? checked.right.action : null
        rejection = execution.trace === null ? "NOT_EXECUTED" : Either.isLeft(checked) ? checked.left.code : null
        const external = yield* Schema.decodeUnknown(ActivationAssessmentSchema)(yield* ports.evaluate(execution), { onExcessProperty: "error" })
        yield* recheck()
        return yield* bindAssessment(runtime, execution, external, rejection)
      })
    }).pipe(Effect.either)
    if (Either.isLeft(attempt)) {
      const stop = yield* Ref.get(wireStop)
      if (stop === null) return yield* Effect.fail(attempt.left)
      // The activation adapter has staged the exact body before reaching the gate.
      yield* runtime.readContent(stop.attemptedRequest)
      if (stop.reason === "WIRE_BUDGET") {
        yield* recheck()
        return yield* finish("HELD", null, stop)
      }
      const partial = yield* finish("TRANSPORT_OUTCOME_UNKNOWN", null, undefined, stop)
      return yield* Effect.fail(new EvidenceTraversalTransportError({
        code: "CONTEXT_EXECUTION_FAILED", reason: "TRANSPORT_OUTCOME_UNKNOWN",
        detail: "Transport returned no response bytes. The attempted request and completed traversal prefix are retained.",
        receiptContent: partial.receiptContent
      }))
    }
    const result = attempt.right
    hops.push({ stepKey: cursor, decision, rejection, result })
    yield* recheck()
    if (result.execution.trace === null) return yield* finish("HELD")
    // Read the captured result without interpreting a model's uncertainty as success.
    const checked = inspectEvidenceAction(result.execution.trace?.prediction ?? "", step, visited, allowedResources)
    if (Either.isLeft(checked)) return yield* checked.left.code === "RESOURCE_OUTSIDE_SCOPE" ?
      finish("HELD", null, { reason: "RESOURCE_OUTSIDE_SCOPE" }) : finish("INVALID_ACTION")
    if (!result.assessment.continue) return yield* finish("HELD")
    const action = checked.right.action
    if (action.action === "ANSWER") return yield* finish("ANSWERED", action.answer)
    if (action.action === "ABSTAIN") return yield* finish("ABSTAINED")
    const next = step.edges.find(e => e.id === action.edgeId)
    if (!next) return yield* Effect.fail(invalid("Validated edge disappeared"))
    cursor = next.next; expectedResource = next.resource
  }
  return yield* finish("HOP_BUDGET")
})
