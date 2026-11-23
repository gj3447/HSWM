/** Contextual activation, outcome-bound updates and proposals through the existing owner writer. */
import { Effect, Either, Schema } from "effect"
import { parseJson } from "./adaptive-domain.js"
import { type AdaptiveHttpClientShape } from "./adaptive-executor.js"
import { type CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "./canonical-atom-v2-content-bound.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema, canonicalAtomV2KeyId, HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION, HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION, type CanonicalAtomV2, type CanonicalAtomV2Key, type CanonicalAtomV2Content } from "./canonical-atom-v2-schema.js"
import { buildContextPlan, contextError, contextHash, contextJson, type ContextPlan, type SemanticContextError } from "./semantic-context-domain.js"
import { assembleSelectedSemanticContext, checkSemanticContextPlan, executeSelectedSemanticContext, prepareSemanticContext, semanticContextRequestMedia } from "./semantic-context-runtime.js"
import { ACTIVATION_MEDIA, NEURAL_ACTIVATION_MEDIA, PAIRED_ACTIVATION_CREDIT_MEDIA, COALITION_ACTIVATION_OUTCOME_MEDIA, ActivationFeaturesSchema, ActivationModeSchema,
  activationScopeHash, allocatePairedContrast, chooseActivation, decodeActivationPolicy, encodePairedActivationFeatures, initializeActivation,
  updateActivation, type ActivationPolicy } from "./semantic-context-activation-domain.js"
import { renderVerifiedContextPrompt, ContextPresentationSchema, type ContextPresentation } from "./semantic-context-presentation-domain.js"
import { FiniteExecutionGuardSchema, prepareFiniteExecutionGuard, checkFiniteExecution } from "./semantic-context-finite-execution-domain.js"
import { PredictionOptionsSchema, UncertaintyFormatSchema, predictionResponseFormat, validUncertaintyFormat } from "./adaptive-output-domain.js"
import { coalitionCreditPairs as deployableCoalitions, rollupCredit } from "./semantic-context-coalition-credit-domain.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
const encode = (x: unknown) => new TextEncoder().encode(contextJson(x))
const invalid = (detail: string) => contextError("ACTIVATION_BINDING_INVALID", detail)
const decode = <A, I>(schema: Schema.Schema<A, I>, raw: unknown) => Schema.decodeUnknownEither(schema)(raw, { onExcessProperty: "error" }).pipe(Either.mapLeft(() => invalid("Malformed activation request")))
const same = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) => canonicalAtomV2KeyId(a) === canonicalAtomV2KeyId(b)
const lineage = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) => a.schemaVersion === b.schemaVersion && a.lineageId === b.lineageId && a.atomUid === b.atomUid
export const ActivationDecisionSchema = Schema.Struct({ policyKey: CanonicalAtomV2KeySchema, features: ActivationFeaturesSchema, mode: ActivationModeSchema })
export const ActivationTargetSchema = Schema.Struct({ key: CanonicalAtomV2KeySchema, owner: Schema.NonEmptyString, authorizationRef: Schema.NonEmptyString, scope: Schema.NonEmptyString,
  decidedAt: Schema.String.pipe(Schema.pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)) })
const roots = (plan: ContextPlan) => plan.bindings.map(b => ({ referenceType: "hswm:context-policy:scope", role: "candidate-root", target: b.key }))
const readJson = (runtime: Runtime, content: CanonicalAtomV2Content, mediaType: string, maximumBytes: number) => Effect.gen(function* () {
  if (content.mediaType !== mediaType || content.byteLength > maximumBytes) return yield* Effect.fail(invalid("Wrong evidence media type or byte budget"))
  const bytes = yield* runtime.readContent(content)
  return yield* parseJson(new TextDecoder().decode(bytes)).pipe(Either.mapLeft(() => invalid("Stored content is not strict JSON")))
})
const readStoredActivationPolicy = (runtime: Runtime, policyKey: CanonicalAtomV2Key, currentOnly: boolean) => Effect.gen(function* () {
  const snapshot = yield* runtime.snapshot
  const versions = snapshot.canonical.atoms.filter(a => lineage(a.key, policyKey))
  const atom = versions.find(a => same(a.key, policyKey))
  if (!atom || atom.kind !== "semantic_context_policy" || atom.lifecycle !== "ADMITTED" ||
      currentOnly && versions.some(a => a.key.revisionId > policyKey.revisionId)) {
    return yield* Effect.fail(invalid(currentOnly ? "Expected exact current admitted activation policy revision" : "Expected exact admitted historical activation policy revision"))
  }
  if (![ACTIVATION_MEDIA, NEURAL_ACTIVATION_MEDIA].includes(atom.content.mediaType)) return yield* Effect.fail(invalid("Unsupported activation policy media"))
  const policy = yield* decodeActivationPolicy(yield* readJson(runtime, atom.content, atom.content.mediaType, 262144))
  if (atom.content.mediaType !== (policy.contract === "hswm-context-activation-policy/v2" ? NEURAL_ACTIVATION_MEDIA : ACTIVATION_MEDIA))
    return yield* Effect.fail(invalid("Activation contract and media version differ"))
  const evidence = policy.pairedCreditEvidence ?? policy.coalitionOutcomeEvidence
  if (evidence) {
    if (atom.provenance.evidenceSha256 !== evidence.sha256 || evidence.byteLength > 262144) {
      return yield* Effect.fail(invalid("Matched policy must retain its bound evidence"))
    }
    yield* runtime.readContent(evidence)
  }
  return { atom, policy }
})
const scopeReferences = (atom: CanonicalAtomV2) => atom.references.filter(ref => ref.referenceType !== "hswm:reference:supersedes")
const matchesActivationScope = (plan: ContextPlan, atom: CanonicalAtomV2, policy: ActivationPolicy) =>
  policy.scopeSha256 === activationScopeHash(plan) && contextHash(scopeReferences(atom)) === contextHash(roots(plan))

export const readActivationPolicy = (runtime: Runtime, plan: ContextPlan, policyKey: CanonicalAtomV2Key) => Effect.gen(function* () {
  yield* checkSemanticContextPlan(runtime, plan)
  const { atom, policy } = yield* readStoredActivationPolicy(runtime, policyKey, true)
  if (!matchesActivationScope(plan, atom, policy)) return yield* Effect.fail(invalid("Rule/source revision, role or activation scope changed"))
  return { atom, policy }
})
export const readContextActivationSelection = (runtime: Runtime, plan: ContextPlan, raw: unknown) => Effect.gen(function* () {
  const decision = yield* decode(ActivationDecisionSchema, raw)
  const { atom, policy } = yield* readActivationPolicy(runtime, plan, decision.policyKey)
  if ((policy.pairedCreditEvidence || policy.coalitionOutcomeEvidence) &&
      contextHash(decision.features) !== contextHash(yield* encodePairedActivationFeatures(policy.config, plan.spec.event))) {
    return yield* Effect.fail(invalid("Paired activation features differ from the recorded event encoder"))
  }
  const selection = yield* chooseActivation(plan, policy, decision.features, decision.mode)
  yield* checkSemanticContextPlan(runtime, plan)
  return { selection: { ...selection, policyKey: atom.key, policyContent: atom.content }, policy }
})
export const selectContextActivation = (runtime: Runtime, plan: ContextPlan, raw: unknown) =>
  readContextActivationSelection(runtime, plan, raw).pipe(Effect.map(({ selection }) => selection))
export const assembleContextActivation = (runtime: Runtime, plan: ContextPlan, raw: unknown) => selectContextActivation(runtime, plan, raw).pipe(
  Effect.flatMap(selection => assembleSelectedSemanticContext(runtime, plan, selection)))
export const executeContextActivation = (runtime: Runtime, plan: ContextPlan, raw: unknown, cell: unknown, http: AdaptiveHttpClientShape, presentation: ContextPresentation = "canonical_json", verification?: unknown) => selectContextActivation(runtime, plan, raw).pipe(
  Effect.flatMap(selection => executeSelectedSemanticContext(runtime, plan, selection, cell, http, presentation, verification)))

const prepareWrite = (runtime: Runtime, plan: ContextPlan, policy: ActivationPolicy, rawTarget: unknown,
  prior: CanonicalAtomV2 | null, historicalKeys: readonly CanonicalAtomV2Key[] = []) => Effect.gen(function* () {
  const target = yield* decode(ActivationTargetSchema, rawTarget)
  yield* checkSemanticContextPlan(runtime, plan)
  const snapshot = yield* runtime.snapshot
  const versions = snapshot.canonical.atoms.filter(a => lineage(a.key, target.key))
  if (prior === null ? versions.length !== 0 || target.key.revisionId !== 0 :
    !versions.some(atom => same(atom.key, prior.key)) || versions.some(atom => atom.key.revisionId > prior.key.revisionId) ||
    target.key.revisionId !== prior.key.revisionId + 1 || target.owner !== prior.responsibilityOwner) return yield* Effect.fail(invalid("Initialize once or append one revision to the same owner's policy"))
  const first = plan.bindings[0]
  if (!first) return yield* Effect.fail(invalid("No source relation"))
  const content = yield* runtime.stageContent(policy.contract === "hswm-context-activation-policy/v2" ? NEURAL_ACTIVATION_MEDIA : ACTIVATION_MEDIA, encode(policy))
  const atom: CanonicalAtomV2 = { _tag: "CanonicalAtomV2", contractVersion: HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION,
    key: target.key, kind: "semantic_context_policy", responsibilityOwner: target.owner, content, lifecycle: "ADMITTED",
    provenance: { mode: "DERIVATION", sourceRef: prior?.key ?? first.key, evidenceSha256: policy.feedbackSha256 ?? content.sha256 },
    references: [...(prior ? [{ referenceType: "hswm:reference:supersedes", role: "hswm:role:predecessor", target: prior.key }] : []), ...roots(plan)] }
  const envelope = yield* describeCanonicalAtomV2Envelope(atom)
  const keys = [...(prior ? [prior.key] : []), ...historicalKeys,
    ...plan.bindings.flatMap(b => [b.key, ...b.participants.map(p => p.key)])]
  yield* checkSemanticContextPlan(runtime, plan)
  const candidate = makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: "CommitCanonicalAtomsV2", contractVersion: HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION,
    transitionId: `context-activation:${contextHash([target, content.sha256, plan.planSha256])}`, expectedStateRevision: plan.stateRevision,
    schemaVersion: target.key.schemaVersion, actorClaim: "context-activation:owner-adapter", authorizationRef: target.authorizationRef,
    scope: target.scope, decidedAt: target.decidedAt, traceRef: null,
    readSet: [...new Map(keys.map(k => [canonicalAtomV2KeyId(k), k])).values()], writes: [atom], provenanceSha256: atom.provenance.evidenceSha256
  }, [{ key: atom.key, payload: content, envelope }])
  return { contract: "hswm-context-activation-proposal/v1" as const, candidate, policy, policyKey: target.key, canonicalWrite: false as const }
})
export const prepareActivationInitialization = (runtime: Runtime, plan: ContextPlan, config: unknown, target: unknown) => Effect.gen(function* () {
  return yield* prepareWrite(runtime, plan, yield* initializeActivation(plan, config), target, null)
})

/** Scope changes reset sufficient statistics. History remains in the predecessor; no unproved transfer. */
export const prepareActivationRebinding = (runtime: Runtime, before: ContextPlan, after: ContextPlan, priorKey: CanonicalAtomV2Key, target: unknown) => Effect.gen(function* () {
  const { atom, policy } = yield* readActivationPolicy(runtime, before, priorKey)
  if (activationScopeHash(before) === activationScopeHash(after)) return yield* Effect.fail(invalid("Rebinding requires a changed source/candidate scope"))
  return yield* prepareWrite(runtime, after, yield* initializeActivation(after, policy.config), target, atom)
})

/** Refresh one policy lineage after its relations explicitly adopt newer role sources. */
export const prepareActivationSourceRefresh = (runtime: Runtime, plan: ContextPlan, priorKey: CanonicalAtomV2Key,
  target: unknown, expectedPriorRoots?: readonly CanonicalAtomV2Key[]) => Effect.gen(function* () {
  const { atom, policy } = yield* readStoredActivationPolicy(runtime, priorKey, true)
  const priorRoots = scopeReferences(atom).map(ref => ref.target)
  if (expectedPriorRoots !== undefined && contextHash(priorRoots) !== contextHash(expectedPriorRoots)) {
    return yield* Effect.fail(invalid("Stored activation roots differ from the expected topology roots"))
  }
  const { canonical } = yield* runtime.snapshot
  const after = yield* buildContextPlan(plan.spec, canonical)
  if (after.planSha256 !== plan.planSha256) return yield* Effect.fail(invalid("Source refresh requires the exact current plan"))
  const originalRoots = new Map(priorRoots.map(key => [key.atomUid, key]))
  const before = yield* buildContextPlan(after.spec, canonical, originalRoots)
  if (!matchesActivationScope(before, atom, policy)) {
    return yield* Effect.fail(invalid("Previous policy scope does not match the retained source bindings"))
  }
  const adopted: Array<{ previousRelation: CanonicalAtomV2Key; relation: CanonicalAtomV2Key;
    role: string; ordinal: number; owner: string; previousSource: CanonicalAtomV2Key; source: CanonicalAtomV2Key }> = []
  for (const [index, prior] of before.bindings.entries()) {
    const current = after.bindings[index]
    if (!current || !lineage(prior.key, current.key) || prior.owner !== current.owner ||
        prior.key.revisionId > current.key.revisionId || contextHash(prior.content) !== contextHash(current.content) ||
        prior.participants.length !== current.participants.length) {
      return yield* Effect.fail(invalid("Source refresh preserves relation identity, content and role count"))
    }
    for (const [ordinal, previous] of prior.participants.entries()) {
      const next = current.participants[ordinal]
      if (!next || previous.referenceType !== next.referenceType || previous.role !== next.role ||
          previous.owner !== next.owner || !lineage(previous.key, next.key) || previous.key.revisionId > next.key.revisionId) {
        return yield* Effect.fail(invalid("Source refresh preserves ordered role identity and advances only within its source lineage"))
      }
      if (previous.key.revisionId < next.key.revisionId) {
        adopted.push({ previousRelation: prior.key, relation: current.key, role: next.role, ordinal,
          owner: next.owner, previousSource: previous.key, source: next.key })
      }
    }
  }
  if (adopted.length === 0) return yield* Effect.fail(invalid("No newer role source was adopted"))
  const historicalKeys = before.bindings.flatMap(binding => [binding.key, ...binding.participants.map(role => role.key)])
  const proposal = yield* prepareWrite(runtime, after, yield* initializeActivation(after, policy.config), target, atom, historicalKeys)
  return { ...proposal, sourceRefresh: { previousScopeSha256: policy.scopeSha256, adopted, statistics: "RESET_NOT_TRANSFERRED" as const } }
})

/** Reset the current lineage to an intact historical scope when only its extra guard has advanced. */
export const prepareActivationScopeRecovery = (runtime: Runtime, after: ContextPlan, currentKey: CanonicalAtomV2Key,
  historicalKey: CanonicalAtomV2Key, staleGuard: CanonicalAtomV2Key, freshGuard: CanonicalAtomV2Key, target: unknown) => Effect.gen(function* () {
  yield* checkSemanticContextPlan(runtime, after)
  const { atom: active } = yield* readStoredActivationPolicy(runtime, currentKey, true)
  const { atom: previous, policy } = yield* readStoredActivationPolicy(runtime, historicalKey, false)
  if (!lineage(active.key, previous.key) || active.key.revisionId <= previous.key.revisionId ||
      active.responsibilityOwner !== previous.responsibilityOwner || !matchesActivationScope(after, previous, policy)) {
    return yield* Effect.fail(invalid("Recovery needs an intact historical scope in the same owner lineage"))
  }
  const activeRefs = scopeReferences(active)
  if (activeRefs.length !== after.bindings.length + 1 || !activeRefs.some(ref => same(ref.target, staleGuard)) ||
      contextHash(activeRefs.filter(ref => !same(ref.target, staleGuard))) !== contextHash(roots(after))) {
    return yield* Effect.fail(invalid("Active activation may differ from the historical scope by one added guard"))
  }
  const { canonical } = yield* runtime.snapshot
  const versions = canonical.atoms.filter(candidate => lineage(candidate.key, staleGuard))
  const advanced = versions.find(candidate => same(candidate.key, freshGuard))
  if (!lineage(staleGuard, freshGuard) || freshGuard.revisionId <= staleGuard.revisionId ||
      !advanced || advanced.kind !== "semantic_relation" || advanced.lifecycle !== "ADMITTED" ||
      versions.some(candidate => candidate.key.revisionId > freshGuard.revisionId)) {
    return yield* Effect.fail(invalid("Recovery requires an observed newer admitted guard revision"))
  }
  return yield* prepareWrite(runtime, after, yield* initializeActivation(after, policy.config), target, active)
})

export const ActivationFeedbackSchema = Schema.Struct({ traceContent: CanonicalAtomV2ContentSchema,
  reward: Schema.Number.pipe(Schema.finite(), Schema.between(0, 1)), observed: Schema.NonEmptyString.pipe(Schema.maxLength(8192)),
  source: Schema.NonEmptyString.pipe(Schema.maxLength(2048)) })

const pairArms = ["base", "a", "b", "both"] as const
export const coalitionAssessmentArms = ["base", "a", "b", "c", "ab", "ac", "bc", "abc"] as const
const pairedCandidates = (plan: ContextPlan) => [...plan.spec.candidates].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const sha = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const binary = Schema.Literal("0", "1")
const Measurement = Schema.Struct({ contract: Schema.Literal("hswm-finite-output-observation/v1"), eventSha256: sha,
  output: binary, receipt: CanonicalAtomV2ContentSchema })
const OutcomeReceipt = Schema.Struct({ contract: Schema.Literal("hswm-finite-output-measurement/v1"), eventSha256: sha, output: binary })
const matchedCaseFields = { event: Schema.NonEmptyString.pipe(Schema.maxLength(8192)), observation: Measurement }
export const PairedActivationTrainingSchema = Schema.Struct({
  contract: Schema.Literal("hswm-paired-activation-training/v1"), policyKey: CanonicalAtomV2KeySchema, partition: Schema.Literal("TRAIN"),
  cases: Schema.Array(Schema.Struct({ ...matchedCaseFields,
    traces: Schema.Struct({ base: CanonicalAtomV2ContentSchema, a: CanonicalAtomV2ContentSchema,
      b: CanonicalAtomV2ContentSchema, both: CanonicalAtomV2ContentSchema }) })).pipe(Schema.minItems(1), Schema.maxItems(16))
})
export const CoalitionActivationTrainingSchema = Schema.Struct({
  contract: Schema.Literal("hswm-coalition-activation-training/v1"), policyKey: CanonicalAtomV2KeySchema, partition: Schema.Literal("TRAIN"),
  cases: Schema.Array(Schema.Struct({ ...matchedCaseFields, traces: Schema.Struct({
    base: CanonicalAtomV2ContentSchema, a: CanonicalAtomV2ContentSchema, b: CanonicalAtomV2ContentSchema, c: CanonicalAtomV2ContentSchema,
    ab: CanonicalAtomV2ContentSchema, ac: CanonicalAtomV2ContentSchema, bc: CanonicalAtomV2ContentSchema, abc: CanonicalAtomV2ContentSchema
  }) })).pipe(Schema.minItems(1), Schema.maxItems(16))
})

/** Build the exact four interventions over two deployable one-rule candidates. */
export const pairedAssessmentSpec = (plan: ContextPlan, event: string) => Either.gen(function* () {
  const mandatory = plan.spec.mandatoryRelationUids
  const extras = pairedCandidates(plan).map(candidate => candidate.relationUids.filter(uid => !mandatory.includes(uid)))
  const a = extras[0]?.[0], b = extras[1]?.[0]
  if (mandatory.length === 0 || extras.length !== 2 || extras.some(set => set.length !== 1) || !a || !b || a === b) {
    return yield* Either.left(invalid("Paired credit needs two one-rule candidates over the same mandatory context"))
  }
  const roots = { base: mandatory, a: [...mandatory, a], b: [...mandatory, b], both: [...mandatory, a, b] }
  return { ...plan.spec, event, candidates: pairArms.map(id => ({ id, summary: "Paired intervention " + id, relationUids: roots[id] })) }
})

const coalitionLayout = (plan: ContextPlan) => Either.gen(function* () {
  const mandatory = plan.spec.mandatoryRelationUids
  const pairs = plan.spec.candidates.map(candidate => ({ id: candidate.id, extras: candidate.relationUids.filter(uid => !mandatory.includes(uid)) }))
  const [a, b, c, ...overflow] = [...new Set(pairs.flatMap(pair => pair.extras))].sort()
  if (!mandatory.length || pairs.length !== 3 || !a || !b || !c || overflow.length || pairs.some(pair => pair.extras.length !== 2)) {
    return yield* Either.left(invalid("Coalition outcomes require three exact two-rule candidates over shared mandatory roots"))
  }
  const extras = { base: [], a: [a], b: [b], c: [c], ab: [a,b], ac: [a,c], bc: [b,c], abc: [a,b,c] }
  const choices = deployableCoalitions.map(arm => ({ arm, candidate: pairs.find(pair => contextHash(pair.extras) === contextHash(extras[arm]))?.id }))
  if (choices.some(choice => !choice.candidate)) return yield* Either.left(invalid("All three ordered two-rule pairs must be deployable"))
  return { choices, extras }
})

/** The complete three-rule cube uses the same order and mandatory roots as deployment. */
export const coalitionAssessmentSpec = (plan: ContextPlan, event: string) => Either.gen(function* () {
  const { extras } = yield* coalitionLayout(plan)
  return { ...plan.spec, event, candidates: coalitionAssessmentArms.map(id => ({ id, summary: "Coalition intervention " + id,
    relationUids: [...plan.spec.mandatoryRelationUids, ...extras[id]] })) }
})

const PairedTrace = Schema.Struct({ executionId: Schema.NonEmptyString, planSha256: sha, assemblySha256: sha, selectionSha256: sha,
  requestContent: CanonicalAtomV2ContentSchema, responseContent: CanonicalAtomV2ContentSchema, prediction: binary,
  backendConfigurationSha256: sha, uncertainty: Schema.String, verification: Schema.Unknown,
  transport: Schema.Struct({ request: CanonicalAtomV2ContentSchema, response: CanonicalAtomV2ContentSchema }) })
const PairedRequest = Schema.Struct({ executionId: Schema.NonEmptyString, assembly: Schema.Unknown,
  presentation: Schema.Literal("finite_table_compact"), prompt: Schema.String, promptBytes: Schema.Number, verification: FiniteExecutionGuardSchema })

const readMatchedExecution = (runtime: Runtime, plan: ContextPlan, arm: string, content: CanonicalAtomV2Content) => Effect.gen(function* () {
  const trace = yield* Schema.decodeUnknownEither(PairedTrace)(
    yield* readJson(runtime, content, "application/vnd.hswm.semantic-context-trace-v1+json", 65536))
  const request = yield* decode(PairedRequest, yield* readJson(runtime, trace.requestContent, "application/vnd.hswm.semantic-context-request-v3+json", 1048576))
  const selection = { planSha256: plan.planSha256, status: "SELECTED", candidateId: arm }
  const { assembly } = yield* assembleSelectedSemanticContext(runtime, plan, selection)
  if (!assembly || trace.planSha256 !== plan.planSha256 || trace.selectionSha256 !== contextHash(selection) ||
      trace.assemblySha256 !== assembly.assemblySha256 || contextHash(request.assembly) !== contextHash(assembly) ||
      request.executionId !== trace.executionId) return yield* Effect.fail(invalid("Paired execution differs from the exact registered case and arm"))
  const finite = yield* prepareFiniteExecutionGuard(assembly.payload, request.verification)
  const prompt = yield* renderVerifiedContextPrompt(assembly, request.presentation, finite.guard)
  const verification = checkFiniteExecution(finite, trace.prediction)
  if (request.prompt !== prompt || request.promptBytes !== new TextEncoder().encode(prompt).byteLength ||
      request.promptBytes > plan.spec.maximumContextBytes || verification.status !== "SATISFIED" ||
      contextHash(trace.verification) !== contextHash(verification)) {
    return yield* Effect.fail(invalid("Paired execution does not replay its finite presentation and verdict"))
  }
  const sentWire = yield* Schema.decodeUnknownEither(Schema.Record({ key: Schema.String, value: Schema.Unknown }))(
    yield* readJson(runtime, trace.transport.request, "application/vnd.hswm.context-wire-request-v1+json", 1048576))
  const sent = yield* Schema.decodeUnknownEither(Schema.Struct({ messages: Schema.Array(Schema.Struct({ role: Schema.Literal("user"),
    content: Schema.String })).pipe(Schema.itemsCount(1)) }))(sentWire)
  const received = yield* Schema.decodeUnknownEither(Schema.Struct({ choices: Schema.Array(Schema.Struct({ message: Schema.Struct({
    content: Schema.String }) })).pipe(Schema.minItems(1)) }))(
    yield* readJson(runtime, trace.transport.response, "application/vnd.hswm.context-wire-response-v1+json", 65536))
  const output = Schema.Struct({ prediction: binary, uncertainty: Schema.String })
  const fromWire = yield* decode(output, yield* parseJson(received.choices[0]?.message.content ?? ""))
  const stored = yield* decode(output, yield* readJson(runtime, trace.responseContent, "application/vnd.hswm.semantic-context-response-v1+json", 65536))
  if (sent.messages[0]?.content !== prompt || contextHash(fromWire) !== contextHash(stored) ||
      stored.prediction !== trace.prediction || stored.uncertainty !== trace.uncertainty) {
    return yield* Effect.fail(invalid("Paired prompt or answer differs from the stored wire"))
  }
  const { messages: _messages, ...parameters } = sentWire
  return { executionId: trace.executionId, prediction: trace.prediction,
    backend: contextHash([trace.backendConfigurationSha256, parameters]), rules: finite.guard.rules }
})

const readFreshMatchedPolicy = (runtime: Runtime, plan: ContextPlan, policyKey: CanonicalAtomV2Key) => Effect.gen(function* () {
  const { atom, policy } = yield* readActivationPolicy(runtime, plan, policyKey)
  if (policy.contract !== "hswm-context-activation-policy/v1" ||
      policy.config.featureNames[0] !== "bias" || policy.feedbackSha256 !== null ||
      contextHash(policy) !== contextHash(yield* initializeActivation(plan, policy.config))) {
    return yield* Effect.fail(invalid("Matched training requires a fresh activation policy with a bias feature"))
  }
  return { atom, policy }
})
const readMatchedTraining = <K extends string>(runtime: Runtime, plan: ContextPlan, policy: ActivationPolicy,
  cases: readonly { readonly event: string; readonly observation: typeof Measurement.Type; readonly traces: Readonly<Record<K, CanonicalAtomV2Content>> }[],
  arms: readonly K[], specFor: (plan: ContextPlan, event: string) => Either.Either<ContextPlan["spec"], SemanticContextError>) => Effect.gen(function* () {
  const events = new Set<string>(), artifacts = new Set<string>(), executions = new Set<string>(), backends = new Set<string>()
  const roles = new Map<string, string>()
  const boundFields = new Set<string>()
  const measured = []
  for (const item of cases) {
    const eventSha256 = contextHash(item.event)
    if (events.has(eventSha256) || item.observation.eventSha256 !== eventSha256 ||
        item.observation.receipt.byteLength < 1 || item.observation.receipt.byteLength > 65536) {
      return yield* Effect.fail(invalid("Paired training needs distinct events and their exact outcome receipts"))
    }
    events.add(eventSha256)
    for (const descriptor of [item.observation.receipt, ...arms.map(arm => item.traces[arm])]) {
      if (artifacts.has(descriptor.sha256)) return yield* Effect.fail(invalid("Paired training reused a receipt or an execution"))
      artifacts.add(descriptor.sha256)
    }
    const outcome = yield* Schema.decodeUnknownEither(OutcomeReceipt)(
      yield* readJson(runtime, item.observation.receipt, "application/json", 65536))
    if (outcome.eventSha256 !== eventSha256 || outcome.output !== item.observation.output) {
      return yield* Effect.fail(invalid("Paired observation disagrees with its outcome receipt"))
    }
    const assessment = yield* prepareSemanticContext(runtime, yield* specFor(plan, item.event))
    const outcomes = new Map<K, number>()
    for (const arm of arms) {
      const execution = yield* readMatchedExecution(runtime, assessment, arm, item.traces[arm])
      if (executions.has(execution.executionId)) return yield* Effect.fail(invalid("Matched training reused an execution identity"))
      executions.add(execution.executionId)
      backends.add(execution.backend)
      for (const rule of execution.rules) {
        const id = canonicalAtomV2KeyId(rule.relationKey), digest = contextHash(rule)
        if (roles.has(id) && roles.get(id) !== digest) return yield* Effect.fail(invalid("Paired execution changed a role's input/output binding"))
        roles.set(id, digest)
        for (const input of rule.inputs) boundFields.add(input.eventField)
      }
      outcomes.set(arm, Number(execution.prediction === item.observation.output))
    }
    const features = yield* encodePairedActivationFeatures(policy.config, item.event)
    const values = Object.fromEntries(outcomes) as Record<K, number>
    measured.push({ eventSha256, features, values })
  }
  if (backends.size !== 1) return yield* Effect.fail(invalid("Paired executions used different backend configurations"))
  if (policy.config.featureNames.slice(1).some(field => !boundFields.has(field))) {
    return yield* Effect.fail(invalid("Paired feature fields must be bound inputs in the verified finite executions"))
  }
  return measured
})

/** Apply normalized counterfactual contribution in a fresh, role-bound activation scope. */
export const preparePairedActivationLearning = (runtime: Runtime, plan: ContextPlan, raw: unknown, target: unknown) => Effect.gen(function* () {
  const training = yield* decode(PairedActivationTrainingSchema, raw)
  const { atom, policy } = yield* readFreshMatchedPolicy(runtime, plan, training.policyKey)
  const outcomes = yield* readMatchedTraining(runtime, plan, policy, training.cases, pairArms, pairedAssessmentSpec)
  const measured = outcomes.map(row => ({ ...row, ...allocatePairedContrast(row.values) }))
  const evidence = yield* runtime.stageContent(PAIRED_ACTIVATION_CREDIT_MEDIA, encode({
    contract: "hswm-paired-activation-credit/v1", training, scopeSha256: activationScopeHash(plan), measured,
    objective: "EXPECTED_NORMALIZED_MATCHED_RULE_CONTRIBUTION", normalization: "(contribution + 1) / 2",
    encoder: { revision: policy.config.encoderRevision, featureNames: policy.config.featureNames }
  }))
  let learned: ActivationPolicy = policy
  const [a, b] = pairedCandidates(plan)
  for (const item of measured) {
    learned = yield* updateActivation(learned, a!.id, item.features, (item.allocated.a + 1) / 2, evidence.sha256)
    learned = yield* updateActivation(learned, b!.id, item.features, (item.allocated.b + 1) / 2, evidence.sha256)
  }
  const successor = yield* decodeActivationPolicy({ ...learned, pairedCreditEvidence: evidence })
  const proposal = yield* prepareWrite(runtime, plan, successor, target, atom)
  return { ...proposal, pairedCreditEvidence: evidence }
})

/** Learn on actual joint outcomes while preserving the complete interventions for accountability. */
export const prepareCoalitionActivationLearning = (runtime: Runtime, plan: ContextPlan, raw: unknown, target: unknown) => Effect.gen(function* () {
  const training = yield* decode(CoalitionActivationTrainingSchema, raw)
  const { atom, policy } = yield* readFreshMatchedPolicy(runtime, plan, training.policyKey)
  const { choices, extras } = yield* coalitionLayout(plan)
  const outcomes = yield* readMatchedTraining(runtime, plan, policy, training.cases, coalitionAssessmentArms, coalitionAssessmentSpec)
  const scopeSha256 = activationScopeHash(plan)
  const trainingSha256 = contextHash(training)
  const factorKeys = yield* Effect.forEach(extras.abc, uid => {
    const binding = plan.bindings.find(candidate => candidate.key.atomUid === uid)
    return binding ? Effect.succeed(binding.key) : Effect.fail(invalid("Missing coalition rule from the current scope"))
  })
  const measured = yield* Effect.forEach(outcomes, row =>
    rollupCredit(row.values, { receiptSha256: trainingSha256, scopeSha256, eventSha256: row.eventSha256 }).pipe(
      Either.mapLeft(invalid),
      Either.map(credit => ({
        ...row, credit,
        interactions: Object.fromEntries(credit.terms.filter(term => term.subset.length > 1).map(term => [term.subset, term.amount])),
      }))
    ))
  const evidence = yield* runtime.stageContent(COALITION_ACTIVATION_OUTCOME_MEDIA, encode({
    contract: "hswm-coalition-activation-outcomes/v1", training, scopeSha256, measured, choices,
    creditBasis: { trainingSha256, factorKeys },
    objective: "EXPECTED_OBSERVED_TWO_RULE_COALITION_SUCCESS"
  }))
  let learned: ActivationPolicy = policy
  for (const item of measured) for (const { arm, candidate } of choices) {
    learned = yield* updateActivation(learned, candidate!, item.features, item.credit.pairScores[arm], evidence.sha256)
  }
  const successor = yield* decodeActivationPolicy({ ...learned, coalitionOutcomeEvidence: evidence })
  const proposal = yield* prepareWrite(runtime, plan, successor, target, atom)
  return { ...proposal, coalitionOutcomeEvidence: evidence }
})

const CanonicalRequest = Schema.Struct({ executionId: Schema.NonEmptyString, assembly: Schema.Unknown })
const PresentedRequest = Schema.Struct({ ...CanonicalRequest.fields, presentation: ContextPresentationSchema,
  prompt: Schema.String, promptBytes: Schema.Number })
const GuardedRequest = Schema.Struct({ ...PresentedRequest.fields, verification: FiniteExecutionGuardSchema })
const ChoicesRequest = Schema.Struct({ ...PresentedRequest.fields, predictionOptions: PredictionOptionsSchema,
  verification: Schema.optional(FiniteExecutionGuardSchema) })
const FormattedRequest = Schema.Struct({ ...ChoicesRequest.fields, uncertaintyFormat: UncertaintyFormatSchema })

/** A current executed decision is required; stale/duplicate feedback cannot update a successor. */
export const prepareActivationLearning = (runtime: Runtime, plan: ContextPlan, rawFeedback: unknown, target: unknown) => Effect.gen(function* () {
  const feedback = yield* decode(ActivationFeedbackSchema, rawFeedback)
  const traceRaw = yield* readJson(runtime, feedback.traceContent, "application/vnd.hswm.semantic-context-trace-v1+json", 65536)
  const trace = yield* Schema.decodeUnknownEither(Schema.Struct({ contract: Schema.Literal("hswm-semantic-context-trace/v1"), executionId: Schema.NonEmptyString,
    planSha256: Schema.String, selectionSha256: Schema.String, assemblySha256: Schema.String, requestContent: CanonicalAtomV2ContentSchema,
    responseContent: CanonicalAtomV2ContentSchema, prediction: Schema.String, uncertainty: Schema.String, observedStatus: Schema.Literal("PREDICTION_ONLY"), canonicalWrite: Schema.Literal(false) }))(traceRaw)
  const media = semanticContextRequestMedia, requestMedia = trace.requestContent.mediaType
  if (!Object.values(media).some(value => value === requestMedia)) return yield* Effect.fail(invalid("Unsupported context request media"))
  const requestRaw = yield* readJson(runtime, trace.requestContent, requestMedia, 1048576)
  const request = yield* requestMedia === media.formatted
    ? decode(FormattedRequest, requestRaw).pipe(Either.map(value => ({ ...value, version: "formatted" as const })))
    : requestMedia === media.choices
      ? decode(ChoicesRequest, requestRaw).pipe(Either.map(value => ({ ...value, version: "choices" as const })))
      : requestMedia === media.guarded
        ? decode(GuardedRequest, requestRaw).pipe(Either.map(value => ({ ...value, version: "guarded" as const })))
        : requestMedia === media.presented
          ? decode(PresentedRequest, requestRaw).pipe(Either.map(value => ({ ...value, version: "presented" as const })))
          : decode(CanonicalRequest, requestRaw).pipe(Either.map(value => ({ ...value, version: "canonical" as const })))
  const assembly = yield* Schema.decodeUnknownEither(Schema.Struct({ selection: Schema.Unknown }))(request.assembly)
  const decision = yield* Schema.decodeUnknownEither(ActivationDecisionSchema)(assembly.selection)
  const prepared = yield* assembleContextActivation(runtime, plan, decision)
  const guard = "verification" in request ? request.verification : undefined
  if (request.version !== "canonical") {
    if (!prepared.assembly || request.prompt !== (yield* renderVerifiedContextPrompt(prepared.assembly, request.presentation, guard)) ||
      request.promptBytes !== new TextEncoder().encode(request.prompt).byteLength || request.promptBytes > plan.spec.maximumContextBytes) return yield* Effect.fail(invalid("Stored presentation does not reproduce the complete bounded prompt"))
    const wire = yield* Schema.decodeUnknownEither(Schema.Struct({ transport: Schema.Struct({ request: CanonicalAtomV2ContentSchema, response: CanonicalAtomV2ContentSchema }) }))(traceRaw)
    const sent = yield* readJson(runtime, wire.transport.request, "application/vnd.hswm.context-wire-request-v1+json", 1048576)
    const received = yield* readJson(runtime, wire.transport.response, "application/vnd.hswm.context-wire-response-v1+json", 65536)
    const requestBody = yield* Schema.decodeUnknownEither(Schema.Struct({ messages: Schema.Array(Schema.Struct({ role: Schema.Literal("user"), content: Schema.String })).pipe(Schema.itemsCount(1)), response_format: Schema.optional(Schema.Unknown) }))(sent)
    const responseBody = yield* Schema.decodeUnknownEither(Schema.Struct({ choices: Schema.Array(Schema.Struct({ message: Schema.Struct({ content: Schema.String }) })).pipe(Schema.minItems(1)) }))(received)
    const actual = yield* parseJson(responseBody.choices[0]?.message.content ?? "")
    const actualPrediction = yield* decode(Schema.Struct({ prediction: Schema.String, uncertainty: Schema.String }), actual)
    const options = request.version === "formatted" || request.version === "choices" ? request.predictionOptions : undefined
    const format = request.version === "formatted" ? request.uncertaintyFormat : undefined
    const expectedFormat = options === undefined ? null : predictionResponseFormat(options, format)
    if (contextHash(requestBody.response_format ?? null) !== contextHash(expectedFormat) ||
      options !== undefined && (!options.includes(actualPrediction.prediction) || !validUncertaintyFormat(actualPrediction.uncertainty, format))) return yield* Effect.fail(invalid("Wire output differs from the bound prediction options or uncertainty format"))
    if (requestBody.messages[0]?.content !== request.prompt || actualPrediction.prediction !== trace.prediction || actualPrediction.uncertainty !== trace.uncertainty) return yield* Effect.fail(invalid("Wire request/response differs from the bound execution"))
  }
  if (!prepared.assembly || request.executionId !== trace.executionId || trace.planSha256 !== plan.planSha256 ||
    contextHash(assembly.selection) !== contextHash(prepared.selection) || trace.selectionSha256 !== contextHash(prepared.selection) ||
    contextHash(request.assembly) !== contextHash(prepared.assembly) || trace.assemblySha256 !== prepared.assembly.assemblySha256) return yield* Effect.fail(invalid("Feedback trace/request does not reproduce the current executed activation"))
  const responseRaw = yield* readJson(runtime, trace.responseContent, "application/vnd.hswm.semantic-context-response-v1+json", 65536)
  const response = yield* decode(Schema.Struct({ prediction: Schema.String, uncertainty: Schema.String }), responseRaw)
  if (response.prediction !== trace.prediction || response.uncertainty !== trace.uncertainty) return yield* Effect.fail(invalid("Trace prediction differs from stored response"))
  const verification = guard === undefined ? null : checkFiniteExecution(yield* prepareFiniteExecutionGuard(prepared.assembly.payload, guard), response.prediction)
  if (verification) {
    const stored = yield* Schema.decodeUnknownEither(Schema.Struct({ verification: Schema.Unknown }))(traceRaw)
    if (contextHash(stored.verification) !== contextHash(verification)) return yield* Effect.fail(invalid("Stored finite verdict does not reproduce the source/event/prediction"))
    if (verification.status === "VIOLATED" && feedback.reward > 0) return yield* Effect.fail(contextError("FINITE_REWARD_INVALID", "A verified constraint violation cannot receive positive reward; retain the failure or submit explicit zero reward"))
  }
  const { atom, policy } = yield* readActivationPolicy(runtime, plan, decision.policyKey)
  if (policy.pairedCreditEvidence) return yield* Effect.fail(invalid("Ordinary outcome rewards cannot update a paired-credit objective"))
  if (policy.coalitionOutcomeEvidence) return yield* Effect.fail(invalid("Ordinary feedback cannot replace a matched coalition batch"))
  const outcome = { contract: "hswm-context-activation-feedback/v1", ...feedback, executionId: trace.executionId,
    policyKey: decision.policyKey, candidateId: prepared.selection.candidateId, selectionSha256: trace.selectionSha256,
    status: "CALLER_DECLARED_NOT_INDEPENDENTLY_VERIFIED", ...(verification ? { verification } : {}) }
  const outcomeContent = yield* runtime.stageContent("application/vnd.hswm.context-activation-feedback-v1+json", encode(outcome))
  const learned = yield* updateActivation(policy, prepared.selection.candidateId, decision.features, feedback.reward, outcomeContent.sha256)
  const proposal = yield* prepareWrite(runtime, plan, learned, target, atom)
  return { ...proposal, outcomeContent }
})

/** Owner callbacks retain native schema, authorization, read-set and journal checks. */
export const admitActivationProposal = <A, E, R>(proposal: Effect.Effect.Success<ReturnType<typeof prepareActivationInitialization>>, admission: {
  readonly admit: (p: typeof proposal) => Effect.Effect<A, E, R>
}) => admission.admit(proposal)
