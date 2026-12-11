/** Historical projection over admitted atom versions and their immutable execution evidence. */
import { Effect, Schema } from "effect"
import { readCanonicalAtomV2FileEvidence } from "./canonical-atom-v2-content-file.js"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema, canonicalAtomV2KeyId, type CanonicalAtomV2Key, type CanonicalAtomV2Content } from "./canonical-atom-v2-schema.js"
import { HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE } from "./canonical-atom-v2-llm-semantic-runtime.js"
import { decodeGeneralJsonBytes } from "./general-json-domain.js"
import { ActivationFeaturesSchema, ActivationModeSchema, scoreActivation, type ActivationPolicy } from "./semantic-context-activation-domain.js"
import { readActivationJson, readStoredActivationPolicy } from "./semantic-context-activation-runtime.js"
import { contextError, contextHash } from "./semantic-context-domain.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
const invalid = (detail: string) => contextError("ACTIVATION_HISTORY_INVALID", detail)
const same = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) => canonicalAtomV2KeyId(a) === canonicalAtomV2KeyId(b)
const observation = { executionId: Schema.NonEmptyString, candidateId: Schema.NonEmptyString, reward: Schema.Number.pipe(Schema.between(0, 1)) }
const Feedback = Schema.Union(
  Schema.Struct({ contract: Schema.Literal("hswm-context-activation-feedback/v1"), policyKey: CanonicalAtomV2KeySchema,
    traceContent: CanonicalAtomV2ContentSchema, observed: Schema.NonEmptyString, source: Schema.NonEmptyString, ...observation }),
  Schema.Struct({ contract: Schema.Literal("hswm-matched-activation-feedback/v1"), policyKey: CanonicalAtomV2KeySchema,
    first: CanonicalAtomV2ContentSchema, second: CanonicalAtomV2ContentSchema, observation: CanonicalAtomV2ContentSchema,
    observations: Schema.Tuple(Schema.Struct(observation), Schema.Struct(observation)) })
)
const Trace = Schema.Struct({ contract: Schema.Literal("hswm-semantic-context-trace/v1"), executionId: Schema.NonEmptyString,
  requestContent: CanonicalAtomV2ContentSchema, responseContent: CanonicalAtomV2ContentSchema, planSha256: Schema.String,
  assemblySha256: Schema.String, selectionSha256: Schema.String, prediction: Schema.String, uncertainty: Schema.String })
const Request = Schema.Struct({ executionId: Schema.NonEmptyString, assembly: Schema.Record({ key: Schema.String, value: Schema.Unknown }) })
const Assembly = Schema.Struct({ planSha256: Schema.String, selection: Schema.Unknown,
  payload: Schema.Struct({ event: Schema.String, frames: Schema.Array(Schema.Unknown) }) })
const Response = Schema.Struct({ prediction: Schema.String, uncertainty: Schema.String })
const Selection = Schema.Struct({ policyKey: CanonicalAtomV2KeySchema, policySha256: Schema.String, candidateId: Schema.String,
  features: ActivationFeaturesSchema, mode: ActivationModeSchema })
const requestTypes = [1, 2, 3].map(v => `application/vnd.hswm.semantic-context-request-v${v}+json`)

const readExecution = (runtime: Runtime, policyKey: CanonicalAtomV2Key, policy: ActivationPolicy, traceContent: CanonicalAtomV2Content) => Effect.gen(function* () {
  const trace = yield* Schema.decodeUnknownEither(Trace)(yield* readActivationJson(runtime, traceContent, "application/vnd.hswm.semantic-context-trace-v1+json", 65536))
  if (!requestTypes.includes(trace.requestContent.mediaType)) return yield* Effect.fail(invalid("Unsupported execution request"))
  const request = yield* Schema.decodeUnknownEither(Request)(yield* readActivationJson(runtime, trace.requestContent, trace.requestContent.mediaType, 1048576))
  const { assemblySha256, ...bound } = request.assembly
  const { selection, payload, planSha256 } = yield* Schema.decodeUnknownEither(Assembly)(bound)
  const response = yield* Schema.decodeUnknownEither(Response)(yield* readActivationJson(runtime, trace.responseContent, "application/vnd.hswm.semantic-context-response-v1+json", 65536))
  const decision = yield* Schema.decodeUnknownEither(Selection)(selection)
  if (trace.executionId !== request.executionId || contextHash(bound) !== trace.assemblySha256 || assemblySha256 !== trace.assemblySha256 ||
    planSha256 !== trace.planSha256 || response.prediction !== trace.prediction || response.uncertainty !== trace.uncertainty ||
    contextHash(selection) !== trace.selectionSha256 || !same(decision.policyKey, policyKey) ||
    decision.policySha256 !== contextHash(policy) || decision.features.eventSha256 !== contextHash(payload.event)) {
    return yield* Effect.fail(invalid("Stored execution and policy bindings differ"))
  }
  return { executionId: trace.executionId, candidateId: decision.candidateId, traceContent, event: payload.event,
    features: decision.features, mode: decision.mode, frames: payload.frames, prediction: trace.prediction,
    before: yield* scoreActivation(policy, decision.features, decision.mode) }
})

/** Read an execution receipt even when the owner never admitted a successor. */
export const readHistoricalExecution = (runtime: Runtime, key: CanonicalAtomV2Key, traceContent: CanonicalAtomV2Content) => Effect.gen(function* () {
  const atom = (yield* runtime.snapshot).canonical.atoms.find(a => same(a.key, key))
  if (!atom) return yield* Effect.fail(invalid("Exact policy revision is absent"))
  const policy = yield* readStoredActivationPolicy(runtime, atom)
  return { contract: "hswm-activation-execution-history/v1" as const, authority: "CONTENT_BOUND_RECEIPT" as const, policyKey: key,
    execution: yield* readExecution(runtime, key, policy, traceContent) }
})

export const readActivationHistory = (runtime: Runtime, root: string, key: CanonicalAtomV2Key, ruleKey?: CanonicalAtomV2Key) => Effect.gen(function* () {
  const state = (yield* runtime.snapshot).canonical
  const atom = state.atoms.find(a => same(a.key, key))
  if (!atom) return yield* Effect.fail(invalid("Exact policy revision is absent"))
  const policy = yield* readStoredActivationPolicy(runtime, atom)
  const predecessor = atom.references.find(r => r.referenceType === "hswm:reference:supersedes" && r.role === "hswm:role:predecessor")?.target ?? null
  const receipt = (yield* runtime.history).find(r => r.commit.receipt.writeSet.some(w => same(w, key)))?.commit.receipt
  if (!receipt) return yield* Effect.fail(invalid("Missing admission receipt"))
  const roots = atom.references.filter(r => r.referenceType === "hswm:context-policy:scope" && r.role === "candidate-root").map(r => r.target)
  const rule = yield* Effect.gen(function* () {
    if (!ruleKey) return null
    if (!roots.some(r => same(r, ruleKey))) return yield* Effect.fail(invalid("Rule version is outside this policy scope"))
    const source = state.atoms.find(a => same(a.key, ruleKey))
    if (!source || source.kind !== "semantic_relation") return yield* Effect.fail(invalid("Pinned rule is missing"))
    return { key: source.key, owner: source.responsibilityOwner, provenance: source.provenance, content: source.content,
      references: source.references, body: yield* readActivationJson(runtime, source.content, HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, 65536) }
  })
  const page = { contract: "hswm-activation-history/v1" as const, policyKey: atom.key, policy, predecessor,
    owner: atom.responsibilityOwner, decidedAt: receipt.decidedAt, transitionId: receipt.transitionId,
    roots, rule }
  if (policy.feedbackSha256 === null) return { ...page, feedback: null, measurement: null, executions: [] }
  const parent = state.atoms.find(a => predecessor && same(a.key, predecessor))
  if (!parent || !same(parent.key, { ...key, revisionId: key.revisionId - 1 }) || policy.feedbackSha256 !== atom.provenance.evidenceSha256) {
    return yield* Effect.fail(invalid("Feedback and predecessor must belong to this admitted revision"))
  }
  const previous = yield* readStoredActivationPolicy(runtime, parent)
  const raw = yield* decodeGeneralJsonBytes(yield* readCanonicalAtomV2FileEvidence(root, policy.feedbackSha256))
  const feedback = yield* Schema.decodeUnknownEither(Feedback)(raw)
  if (!same(feedback.policyKey, parent.key) || previous.scopeSha256 !== policy.scopeSha256) {
    return yield* Effect.fail(invalid("Feedback identifies another policy or rule scope"))
  }
  const single = feedback.contract === "hswm-context-activation-feedback/v1"
  const measurement = single ? null : yield* readActivationJson(runtime, feedback.observation, "application/vnd.hswm.matched-binary-observation-v1+json", 8192)
  const slots = single ? [{ ...feedback, trace: feedback.traceContent }] : [
    { ...feedback.observations[0], trace: feedback.first }, { ...feedback.observations[1], trace: feedback.second }
  ]
  const executions = yield* Effect.forEach(slots, slot => Effect.gen(function* () {
    const run = yield* readExecution(runtime, parent.key, previous, slot.trace)
    if (run.executionId !== slot.executionId || run.candidateId !== slot.candidateId) return yield* Effect.fail(invalid("Execution does not match the recorded outcome"))
    return { ...run, reward: slot.reward, after: yield* scoreActivation(policy, run.features, run.mode) }
  }))
  return { ...page, feedback: raw, measurement, executions }
})
