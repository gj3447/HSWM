/** Outcome-backed local incidence changes and atomic policy reset through the existing owner writer. */
import { Effect, Either, Schema } from "effect"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema, canonicalAtomV2KeyId, type CanonicalAtomV2, type CanonicalAtomV2Key } from "./canonical-atom-v2-schema.js"
import { describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "./canonical-atom-v2-content-bound.js"
import { readLlmSemanticFrame } from "./canonical-atom-v2-llm-semantic-runtime.js"
import { parseJson } from "./adaptive-domain.js"
import { ContextSpecSchema, contextHash, contextError, contextJson, decodeContextSpec, type ContextPlan } from "./semantic-context-domain.js"
import { checkSemanticContextPlan, prepareSemanticContext } from "./semantic-context-runtime.js"
import { ActivationTargetSchema, prepareActivationRebinding, prepareActivationScopeRecovery,
  prepareActivationSourceRefresh, readActivationPolicy } from "./semantic-context-activation-runtime.js"
import { checkRefinementOutcome, reviewContextRefinement, reviewContextRetirement, synthesizeObservationGuard } from "./semantic-context-topology-domain.js"
import { FiniteExecutionGuardSchema } from "./semantic-context-finite-execution-domain.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
export const TOPOLOGY_MEDIA = "application/vnd.hswm.context-topology-v1+json"
const invalid = (detail: string) => contextError("TOPOLOGY_BINDING_INVALID", detail)
const decode = <A, I>(s: Schema.Schema<A, I>, raw: unknown) => Schema.decodeUnknownEither(s)(raw, { onExcessProperty: "error" }).pipe(Either.mapLeft(() => invalid("Malformed topology request")))
const same = (a: unknown, b: unknown) => contextHash(a) === contextHash(b)
const sameLineage = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) => a.atomUid === b.atomUid && a.schemaVersion === b.schemaVersion && a.lineageId === b.lineageId
const scopeReferences = (atom: CanonicalAtomV2) => atom.references.filter(ref => ref.referenceType !== "hswm:reference:supersedes")
const framesFor = (runtime: Runtime, plan: ContextPlan) => Effect.gen(function* () {
  yield* checkSemanticContextPlan(runtime, plan)
  const frames = yield* Effect.forEach(plan.bindings, b => readLlmSemanticFrame(runtime, b.key.atomUid, plan.spec.event), { concurrency: 1 })
  yield* checkSemanticContextPlan(runtime, plan)
  if (frames.some(f => f.stateRevision !== plan.stateRevision)) return yield* Effect.fail(invalid("Mixed source revisions"))
  return frames
})
const BasisSchema = Schema.Struct({ policyKey: CanonicalAtomV2KeySchema, feedbackContent: CanonicalAtomV2ContentSchema,
  partition: Schema.Literal("TRAIN"), minimumObservations: Schema.Number.pipe(Schema.int(), Schema.between(1, 1000000)) })
const readBasis = (runtime: Runtime, plan: ContextPlan, raw: unknown) => Effect.gen(function* () {
  const basis = yield* decode(BasisSchema, raw)
  const { atom, policy } = yield* readActivationPolicy(runtime, plan, basis.policyKey)
  if (basis.feedbackContent.mediaType !== "application/vnd.hswm.context-activation-feedback-v1+json" || basis.feedbackContent.byteLength > 65536 ||
    policy.feedbackSha256 !== basis.feedbackContent.sha256 || policy.arms.reduce((n, a) => n + a.observations, 0) < basis.minimumObservations) return yield* Effect.fail(invalid("An admitted learned policy and its exact outcome are required"))
  const rawFeedback = yield* parseJson(new TextDecoder().decode(yield* runtime.readContent(basis.feedbackContent)))
  const feedback = yield* Schema.decodeUnknownEither(Schema.Struct({ contract: Schema.Literal("hswm-context-activation-feedback/v1"),
    traceContent: CanonicalAtomV2ContentSchema, policyKey: CanonicalAtomV2KeySchema, candidateId: Schema.NonEmptyString,
    reward: Schema.Number.pipe(Schema.finite(), Schema.between(0, 1)), source: Schema.NonEmptyString, observed: Schema.optional(Schema.NonEmptyString) }))(rawFeedback)
  if (!sameLineage(feedback.policyKey, basis.policyKey) || feedback.policyKey.revisionId + 1 !== basis.policyKey.revisionId || !policy.arms.some(a => a.candidateId === feedback.candidateId)) return yield* Effect.fail(invalid("Outcome predecessor does not identify this policy"))
  const traceBytes = yield* runtime.readContent(feedback.traceContent)
  return { basis, atom, policy, feedback, traceBytes }
})

const readRefinementExecution = (runtime: Runtime, traceBytes: Uint8Array, event: string) => Effect.gen(function* () {
  const trace = yield* Schema.decodeUnknownEither(Schema.Struct({ requestContent: CanonicalAtomV2ContentSchema, prediction: Schema.String }))(
    yield* parseJson(new TextDecoder().decode(traceBytes)))
  const request = yield* Schema.decodeUnknownEither(Schema.Struct({ verification: FiniteExecutionGuardSchema,
    assembly: Schema.Struct({ payload: Schema.Struct({ event: Schema.String }) }) }))(
    yield* parseJson(new TextDecoder().decode(yield* runtime.readContent(trace.requestContent))))
  if (request.assembly.payload.event !== event) return yield* Effect.fail(invalid("Exact original execution event is required"))
  return { prediction: trace.prediction, verification: request.verification }
})

const ObservationSchema = Schema.Struct({ contract: Schema.Literal("hswm-finite-output-observation/v1"),
  eventSha256: Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/)), output: Schema.NonEmptyString.pipe(Schema.maxLength(128)),
  receipt: CanonicalAtomV2ContentSchema })
export const GuardSynthesisSchema = Schema.Struct({ basis: BasisSchema, referenceKey: CanonicalAtomV2KeySchema, target: ActivationTargetSchema })

/** Prepare a new finite relation; the existing owner writer must admit it before REFINE can link it. */
export const prepareContextGuardSynthesis = (runtime: Runtime, plan: ContextPlan, raw: unknown) => Effect.gen(function* () {
  const { basis: rawBasis, referenceKey, target } = yield* decode(GuardSynthesisSchema, raw)
  const { basis, atom, policy, feedback, traceBytes } = yield* readBasis(runtime, plan, rawBasis)
  if (feedback.reward !== 0 || !feedback.observed || target.owner !== atom.responsibilityOwner ||
      (policy.arms.find(arm => arm.candidateId === feedback.candidateId)?.observations ?? 0) < basis.minimumObservations) {
    return yield* Effect.fail(invalid("Guard synthesis requires the affected owner's recorded zero-reward execution"))
  }
  const record = yield* readRefinementExecution(runtime, traceBytes, plan.spec.event)
  const observation = yield* decode(ObservationSchema, yield* parseJson(feedback.observed))
  if (observation.eventSha256 !== contextHash(plan.spec.event) || observation.receipt.byteLength < 1 || observation.receipt.byteLength > 65536) {
    return yield* Effect.fail(invalid("Expected bounded outcome evidence for the recorded event"))
  }
  yield* runtime.readContent(observation.receipt)
  const { frame, program } = yield* synthesizeObservationGuard(yield* framesFor(runtime, plan), referenceKey,
    plan.spec.event, record.verification, record.prediction, observation.output)
  const { canonical } = yield* runtime.snapshot
  const reference = canonical.atoms.find(candidate => same(candidate.key, frame.relation.key))
  if (!reference || reference.responsibilityOwner !== target.owner || target.key.revisionId !== 0 ||
      canonical.atoms.some(candidate => candidate.key.atomUid === target.key.atomUid)) {
    return yield* Effect.fail(invalid("Guard target needs a fresh root owned by the executed relation's owner"))
  }
  const afterSpec = yield* decodeContextSpec({ ...plan.spec, candidates: plan.spec.candidates.map(candidate =>
    candidate.id === feedback.candidateId ? { ...candidate, relationUids: [...candidate.relationUids, target.key.atomUid] } : candidate) })
  const content = yield* runtime.stageContent(reference.content.mediaType, new TextEncoder().encode(contextJson({
    semanticText: contextJson(program), disposition: "predict", uncertainty: "BOUND_SINGLE_RECORDED_OBSERVATION",
    exceptionRefs: frame.relation.semantic.exceptionRefs, trace: null, outcome: null
  })))
  const guard: CanonicalAtomV2 = { ...reference, key: target.key, content,
    references: reference.references.filter(ref => ref.referenceType !== "hswm:reference:supersedes"),
    provenance: { mode: "DERIVATION", sourceRef: atom.key, evidenceSha256: basis.feedbackContent.sha256 } }
  const envelope = yield* describeCanonicalAtomV2Envelope(guard)
  const executed = plan.bindings.filter(bound => record.verification.rules.some(rule => same(rule.relationKey, bound.key)))
  const keys = [atom.key, ...executed.flatMap(bound => [bound.key, ...bound.participants.map(role => role.key)])]
  yield* checkSemanticContextPlan(runtime, plan)
  const candidate = makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2",
    transitionId: `context-guard:${contextHash([target, guard.content, atom.key, basis.feedbackContent])}`,
    expectedStateRevision: plan.stateRevision, schemaVersion: target.key.schemaVersion, actorClaim: target.owner,
    authorizationRef: target.authorizationRef, scope: target.scope, decidedAt: target.decidedAt, traceRef: null,
    readSet: [...new Map(keys.map(key => [canonicalAtomV2KeyId(key), key])).values()], writes: [guard], provenanceSha256: basis.feedbackContent.sha256
  }, [{ key: guard.key, payload: guard.content, envelope }])
  return { contract: "hswm-context-guard-proposal/v1" as const, afterSpec, candidate, guardKey: guard.key,
    source: { referenceKey, policyKey: atom.key, feedbackContent: basis.feedbackContent, observation },
    canonicalWrite: false as const, claimCeiling: "ONE_RECORDED_FINITE_INPUT_TUPLE_REQUIRES_HELD_OUT_EVALUATION" as const }
})

/** At most eight inspected single-incidence candidates. No per-edge causal reward is inferred. */
export const proposeContextRetirements = (runtime: Runtime, plan: ContextPlan, rawBasis: unknown, maximumCandidates: unknown) => Effect.gen(function* () {
  const limit = yield* decode(Schema.Number.pipe(Schema.int(), Schema.between(1, 8)), maximumCandidates)
  const basis = yield* readBasis(runtime, plan, rawBasis)
  const frames = yield* framesFor(runtime, plan)
  const options = plan.spec.candidates.flatMap(c => c.relationUids.filter(uid => c.relationUids.length > 1 && !plan.spec.mandatoryRelationUids.includes(uid)).map(uid => ({ candidateId: c.id, uid }))).slice(0, limit)
  const candidates = options.map(option => {
    if ((basis.policy.arms.find(a => a.candidateId === option.candidateId)?.observations ?? 0) < basis.basis.minimumObservations) return {
      ...option, status: "UNKNOWN" as const, reason: "Affected bundle has insufficient executed support", after: null, review: null }
    const after = { ...plan.spec, candidates: plan.spec.candidates.map(c => c.id !== option.candidateId ? c : { ...c, relationUids: c.relationUids.filter(uid => uid !== option.uid) }) }
    const review = reviewContextRetirement(plan.spec, after, frames)
    return Either.isLeft(review) ? { ...option, status: review.left.code === "TOPOLOGY_UNKNOWN" ? "UNKNOWN" as const : "REJECTED" as const, reason: review.left.detail, after: null, review: null } :
      { ...option, status: review.right.status === "PRESERVED" ? "CANDIDATE" as const : "REJECTED" as const, reason: review.right.claimCeiling, after, review: review.right }
  })
  return { contract: "hswm-context-retirement-candidates/v1" as const, planSha256: plan.planSha256, policyKey: basis.atom.key,
    outcome: basis.basis.feedbackContent, partition: "CALLER_DECLARED_TRAIN_NOT_AUTHENTICATED" as const, candidates,
    claimCeiling: "LEARNED_BUNDLE_EVIDENCE_PLUS_FINITE_PRESERVATION_NOT_CAUSAL_EDGE_CREDIT" as const }
})

const RecordSchema = Schema.Struct({ contract: Schema.Literal("hswm-context-topology/v1"), spec: ContextSpecSchema, previousSpec: ContextSpecSchema,
  activationKey: CanonicalAtomV2KeySchema, reviewContent: CanonicalAtomV2ContentSchema, sourceFramesSha256: Schema.String,
  operation: Schema.Literal("RETIRE", "REFINE", "RESTORE", "RECOVER"), basis: Schema.NullOr(BasisSchema) })
const readTopologyRecord = (runtime: Runtime, key: CanonicalAtomV2Key) => Effect.gen(function* () {
  const { canonical } = yield* runtime.snapshot
  const versions = canonical.atoms.filter(a => sameLineage(a.key, key))
  const atom = versions.find(a => same(a.key, key))
  if (!atom || versions.some(a => a.key.revisionId > key.revisionId) || atom.kind !== "semantic_context_policy") return yield* Effect.fail(invalid("Expected exact current policy revision"))
  if (atom.content.mediaType !== TOPOLOGY_MEDIA || atom.content.byteLength > 262144) return yield* Effect.fail(invalid("Expected bounded topology content"))
  const record = yield* decode(RecordSchema, yield* parseJson(new TextDecoder().decode(yield* runtime.readContent(atom.content))))
  yield* runtime.readContent(record.reviewContent)
  return { atom, record, stateRevision: canonical.revision }
})

/** Reopen the stored scope and latest learned policy at one graph revision. */
export const readContextTopology = (runtime: Runtime, key: CanonicalAtomV2Key, event: string) => Effect.gen(function* () {
  const { atom, record, stateRevision } = yield* readTopologyRecord(runtime, key)
  const plan = yield* prepareSemanticContext(runtime, { ...record.spec, event })
  if (plan.stateRevision !== stateRevision) return yield* Effect.fail(contextError("PLAN_STALE", "Graph changed while reopening topology"))
  const refs = plan.bindings.map(b => ({ referenceType: "hswm:context-policy:scope", role: "candidate-root", target: b.key }))
  if (!same(refs, scopeReferences(atom))) return yield* Effect.fail(invalid("Topology source bindings drifted"))
  const versions = (yield* runtime.snapshot).canonical.atoms.filter(a => sameLineage(a.key, record.activationKey))
  const latest = versions.reduce<CanonicalAtomV2 | undefined>((best, a) => !best || a.key.revisionId > best.key.revisionId ? a : best, undefined)
  if (!latest || latest.key.revisionId < record.activationKey.revisionId) return yield* Effect.fail(invalid("Reset policy missing"))
  yield* readActivationPolicy(runtime, plan, latest.key)
  yield* checkSemanticContextPlan(runtime, plan)
  return { plan, policyKey: latest.key, topologyKey: atom.key }
})

export const TopologyChangeSchema = Schema.Struct({ operation: Schema.Literal("RETIRE", "REFINE", "RESTORE", "RECOVER", "REFRESH_SOURCES"), afterSpec: ContextSpecSchema,
  policyKey: CanonicalAtomV2KeySchema, basis: Schema.NullOr(BasisSchema), priorTopologyKey: Schema.NullOr(CanonicalAtomV2KeySchema),
  topologyTarget: ActivationTargetSchema, activationTarget: ActivationTargetSchema })

/** Remove a drifted guard only when the exact previous scope still opens from its pinned sources. */
const prepareGuardRecovery = (runtime: Runtime, before: ContextPlan, after: ContextPlan, input: typeof TopologyChangeSchema.Type,
  prior: Effect.Effect.Success<ReturnType<typeof readTopologyRecord>> | null) => Effect.gen(function* () {
  if (!prior || prior.record.operation !== "REFINE" || prior.record.basis === null || input.basis !== null ||
      !same({ ...prior.record.previousSpec, event: before.spec.event }, after.spec) ||
      !sameLineage(prior.record.activationKey, input.policyKey) || input.policyKey.revisionId < prior.record.activationKey.revisionId) {
    return yield* Effect.fail(invalid("Recovery requires the exact prior refinement and predecessor scope"))
  }
  const pinned = scopeReferences(prior.atom).map(ref => ref.target)
  const surviving = after.bindings.map(binding => binding.key)
  const missing = pinned.filter(key => !surviving.some(candidate => same(candidate, key)))
  const staleGuard = missing[0]
  const advanced = staleGuard && before.bindings.find(binding => sameLineage(binding.key, staleGuard))
  if (!staleGuard || !advanced || missing.length !== 1 || advanced.key.revisionId <= staleGuard.revisionId ||
      !same(pinned.filter(key => !same(key, staleGuard)), surviving) ||
      !same(before.bindings.map(binding => same(binding.key, advanced.key) ? staleGuard : binding.key), pinned)) {
    return yield* Effect.fail(invalid("Recovery requires a drifted guard with all retained source revisions intact"))
  }
  const frames = yield* framesFor(runtime, after)
  const reset = yield* prepareActivationScopeRecovery(runtime, after, input.policyKey, prior.record.basis.policyKey,
    staleGuard, advanced.key, input.activationTarget)
  const review = { contract: "hswm-context-guard-recovery-review/v1" as const, status: "PREDECESSOR_SCOPE_REBOUND" as const,
    staleGuard, advancedGuard: advanced.key, retainedRoots: surviving, historicalPolicy: prior.record.basis.policyKey,
    sourceFramesSha256: contextHash(frames) }
  return { reset, review }
})

type TopologyInput = typeof TopologyChangeSchema.Type
type StoredTopology = Effect.Effect.Success<ReturnType<typeof readTopologyRecord>>

/** Rebind an admitted layout and its exact matching W scope in one owner proposal. */
const prepareTopologySourceRefresh = (runtime: Runtime, before: ContextPlan, after: ContextPlan,
  input: TopologyInput, prior: StoredTopology | null) => Effect.gen(function* () {
  if (!prior || prior.atom.lifecycle !== "ADMITTED" || input.basis !== null || !same(before.spec, after.spec) ||
      !sameLineage(prior.record.activationKey, input.policyKey) ||
      input.policyKey.revisionId < prior.record.activationKey.revisionId) {
    return yield* Effect.fail(invalid("Source refresh requires the admitted layout and its current activation lineage without a layout change"))
  }
  const references = scopeReferences(prior.atom)
  if (references.some(ref => ref.referenceType !== "hswm:context-policy:scope" || ref.role !== "candidate-root")) {
    return yield* Effect.fail(invalid("Admitted topology must retain its exact candidate-root references"))
  }
  const previousRoots = references.map(ref => ref.target)
  const reset = yield* prepareActivationSourceRefresh(runtime, after, input.policyKey, input.activationTarget, previousRoots)
  const review = {
    contract: "hswm-context-topology-source-refresh-review/v1" as const,
    status: "SOURCE_SCOPE_REFRESHED" as const,
    previousTopology: prior.atom.key, previousLayoutReview: prior.record.reviewContent, previousPolicy: input.policyKey,
    previousRoots, currentRoots: after.bindings.map(binding => binding.key),
    scopeSha256: reset.policy.scopeSha256, ...reset.sourceRefresh,
    sourceFramesSha256: contextHash(yield* framesFor(runtime, after))
  }
  return { reset, review, layout: { operation: prior.record.operation, previousSpec: prior.record.previousSpec, basis: prior.record.basis } }
})

export const prepareContextTopologyChange = (runtime: Runtime, before: ContextPlan, raw: unknown) => Effect.gen(function* () {
  const input = yield* decode(TopologyChangeSchema, raw)
  const prior = input.priorTopologyKey === null ? null : yield* readTopologyRecord(runtime, input.priorTopologyKey)
  const t = input.topologyTarget, w = input.activationTarget
  if (t.owner !== w.owner || t.scope !== w.scope || t.authorizationRef !== w.authorizationRef || t.decidedAt !== w.decidedAt || sameLineage(t.key, w.key)) return yield* Effect.fail(invalid("One owner transaction must use distinct topology and activation lineages"))
  if (prior ? !sameLineage(prior.atom.key, t.key) || prior.atom.key.revisionId + 1 !== t.key.revisionId || prior.atom.responsibilityOwner !== t.owner ||
    !same({ ...prior.record.spec, event: before.spec.event }, before.spec) : t.key.revisionId !== 0 || (yield* runtime.snapshot).canonical.atoms.some(a => sameLineage(a.key, t.key))) return yield* Effect.fail(invalid("Topology must initialize once or append to the current owner's scope"))
  if (prior && input.operation !== "RECOVER" && input.operation !== "REFRESH_SOURCES") {
    const current = yield* readContextTopology(runtime, prior.atom.key, before.spec.event)
    if (!same(current.policyKey, input.policyKey)) return yield* Effect.fail(invalid("Current topology and activation policy differ"))
  }
  const after = yield* prepareSemanticContext(runtime, input.afterSpec)
  if ([...before.bindings, ...after.bindings].some(b => b.owner !== t.owner)) return yield* Effect.fail(invalid("Topology change is limited to a single declared source owner"))
  let review
  let reset
  let layout
  if (input.operation === "RECOVER") {
    const recovery = yield* prepareGuardRecovery(runtime, before, after, input, prior)
    review = recovery.review
    reset = recovery.reset
  } else if (input.operation === "REFRESH_SOURCES") {
    const refresh = yield* prepareTopologySourceRefresh(runtime, before, after, input, prior)
    review = refresh.review
    reset = refresh.reset
    layout = refresh.layout
  } else if (input.operation === "RESTORE") {
    if (!prior || input.basis !== null || !same({ ...prior.record.previousSpec, event: before.spec.event }, after.spec)) return yield* Effect.fail(invalid("Restore must use the exact predecessor scope; no arbitrary expansion"))
    review = prior.record.operation === "REFINE"
      ? yield* reviewContextRefinement(after.spec, before.spec, yield* framesFor(runtime, before))
      : yield* reviewContextRetirement(after.spec, before.spec, yield* framesFor(runtime, after))
  } else {
    const basis = yield* readBasis(runtime, before, input.basis)
    if (!same(basis.atom.key, input.policyKey)) return yield* Effect.fail(invalid("Outcome belongs to a different activation policy"))
    if (after.spec.candidates.some(c => !same(c.relationUids, before.spec.candidates.find(b => b.id === c.id)?.relationUids) &&
      (basis.policy.arms.find(a => a.candidateId === c.id)?.observations ?? 0) < basis.basis.minimumObservations)) return yield* Effect.fail(invalid("Each changed bundle needs declared executed support"))
    if (input.operation === "REFINE") {
      const frames = yield* framesFor(runtime, after)
      const refinement = yield* reviewContextRefinement(before.spec, after.spec, frames)
      const record = yield* readRefinementExecution(runtime, basis.traceBytes, before.spec.event)
      const guard = after.bindings.find(binding => binding.key.atomUid === refinement.guardUid)
      const { canonical } = yield* runtime.snapshot
      const guardAtom = canonical.atoms.find(atom => guard && same(atom.key, guard.key))
      if (basis.feedback.reward !== 0 || basis.feedback.candidateId !== refinement.candidateId ||
          !guardAtom || guardAtom.provenance.mode !== "DERIVATION" || !same(guardAtom.provenance.sourceRef, basis.atom.key) ||
          guardAtom.provenance.evidenceSha256 !== basis.basis.feedbackContent.sha256) {
        return yield* Effect.fail(invalid("Guard and refined scope must bind the exact recorded zero-reward execution"))
      }
      const observation = yield* checkRefinementOutcome(frames, refinement.guardUid, before.spec.event, record.verification, record.prediction)
      review = { ...refinement, observation }
    } else {
      review = yield* reviewContextRetirement(before.spec, after.spec, yield* framesFor(runtime, before))
    }
  }
  if (review.status !== "PRESERVED" && review.status !== "STRENGTHENED" && review.status !== "PREDECESSOR_SCOPE_REBOUND" &&
      review.status !== "SOURCE_SCOPE_REFRESHED") {
    return yield* Effect.fail(invalid("Whole changed scope must satisfy its finite review"))
  }
  reset = reset ?? (yield* prepareActivationRebinding(runtime, before, after, input.policyKey, w))
  const reviewType = {
    "hswm-context-refinement-review/v1": "application/vnd.hswm.context-refinement-review-v1+json",
    "hswm-context-retirement-review/v1": "application/vnd.hswm.context-retirement-review-v1+json",
    "hswm-context-guard-recovery-review/v1": "application/vnd.hswm.context-guard-recovery-review-v1+json",
    "hswm-context-topology-source-refresh-review/v1": "application/vnd.hswm.context-topology-source-refresh-review-v1+json"
  }[review.contract]
  const reviewContent = yield* runtime.stageContent(reviewType, new TextEncoder().encode(contextJson(review)))
  // A source refresh keeps the finite edit that a later restore must reverse.
  const layoutRecord = layout ?? { operation: input.operation, previousSpec: before.spec, basis: input.basis }
  const record = { contract: "hswm-context-topology/v1" as const, spec: after.spec, previousSpec: layoutRecord.previousSpec,
    activationKey: reset.policyKey, reviewContent, sourceFramesSha256: review.sourceFramesSha256,
    operation: layoutRecord.operation, basis: layoutRecord.basis }
  const content = yield* runtime.stageContent(TOPOLOGY_MEDIA, new TextEncoder().encode(contextJson(record)))
  const atom: CanonicalAtomV2 = { _tag: "CanonicalAtomV2", contractVersion: "hswm-canonical-atom/v2", key: t.key,
    kind: "semantic_context_policy", responsibilityOwner: t.owner, content, lifecycle: "ADMITTED",
    provenance: { mode: "DERIVATION", sourceRef: prior?.atom.key ?? input.policyKey, evidenceSha256: reviewContent.sha256 },
    references: [...(prior ? [{ referenceType: "hswm:reference:supersedes", role: "hswm:role:predecessor", target: prior.atom.key }] : []),
      ...after.bindings.map(b => ({ referenceType: "hswm:context-policy:scope", role: "candidate-root", target: b.key }))] }
  const envelope = yield* describeCanonicalAtomV2Envelope(atom)
  const history = review.contract === "hswm-context-guard-recovery-review/v1" ? [review.historicalPolicy, review.staleGuard] : []
  const keys = [...reset.candidate.command.readSet, ...[...before.bindings, ...after.bindings].flatMap(b => [b.key, ...b.participants.map(p => p.key)]),
    ...(prior ? [prior.atom.key] : []), ...history]
  yield* checkSemanticContextPlan(runtime, before)
  yield* checkSemanticContextPlan(runtime, after)
  const candidate = makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, { ...reset.candidate.command,
    transitionId: `context-topology:${contextHash([t, content, reset.policyKey])}`,
    readSet: [...new Map(keys.map(k => [canonicalAtomV2KeyId(k), k])).values()], writes: [...reset.candidate.command.writes, atom] },
    [...reset.candidate.writeBindings, { key: atom.key, payload: atom.content, envelope }])
  return { contract: "hswm-context-topology-proposal/v1" as const, candidate, topologyKey: atom.key, policyKey: reset.policyKey, review,
    statistics: "RESET_NOT_TRANSFERRED" as const, canonicalWrite: false as const }
})
