/** A read-only, role-preserving projection of verified inclusion/exclusion executions. */
import { Effect, Schema } from "effect"
import { canonicalJson } from "./adaptive-domain.js"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { CanonicalAtomV2KeySchema, canonicalAtomV2KeyId } from "./canonical-atom-v2-schema.js"
import { decodeGeneralJsonBytes } from "./general-json-domain.js"
import { chooseActivation, encodeRuleContext } from "./semantic-context-activation-domain.js"
import { MatchedFeedbackSchema, readActivationJson, readActivationPolicy, readMatchedActivationEvidence, readStoredActivationPolicy } from "./semantic-context-activation-runtime.js"
import { contextError, contextHash, type ContextPlan } from "./semantic-context-domain.js"
import { activationAtomId, readRuleActivationRevision } from "./semantic-context-history-runtime.js"
import { prepareSemanticContext } from "./semantic-context-runtime.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
const label = Schema.NonEmptyString.pipe(Schema.maxLength(256))
const digest = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const plannedCase = Schema.Struct({ event: Schema.NonEmptyString.pipe(Schema.maxLength(8192)), group: label, protected: Schema.Boolean })
export const RuleReviewSchema = Schema.Struct({
  protocol: Schema.Struct({
    policyKey: CanonicalAtomV2KeySchema, priorPolicyKey: Schema.NullOr(CanonicalAtomV2KeySchema),
    ruleUid: label, contextId: label, backendSha256: digest, evaluator: Schema.NonEmptyString.pipe(Schema.maxLength(2048)),
    minimumEffect: Schema.Number.pipe(Schema.finite(), Schema.between(0, 1)),
    cases: Schema.Array(plannedCase).pipe(Schema.minItems(1), Schema.maxItems(128))
  }),
  receipts: Schema.Array(MatchedFeedbackSchema).pipe(Schema.maxItems(512))
})
type Review = typeof RuleReviewSchema.Type
const invalid = (detail: string) => contextError("RULE_REVIEW_INVALID", detail)
const ref = (id: string) => ({ "@id": id })
const blob = (hash: string) => ref("urn:sha256:" + hash)
const methodId = "urn:hswm:rule-review:method:v2"
const types = ["INCLUDE_ONLY", "EXCLUDE_ONLY", "BOTH_PASS", "BOTH_FAIL"] as const
type Trial = { readonly group: string; readonly protected: boolean; readonly on: number; readonly off: number }
const outcome = (on: number, off: number) => on === off ? (on === 1 ? "BOTH_PASS" : "BOTH_FAIL") : (on === 1 ? "INCLUDE_ONLY" : "EXCLUDE_ONLY")

const controls = ["complement-reversed", "repeat", "repeat-other"] as const
type Mode = typeof MatchedFeedbackSchema.Type["mode"]
type Witness = { readonly id: string; readonly observation: string; readonly first: number; readonly second: number }
type CaseWitnesses = Map<Mode, Witness>

function checkStability(roster: ReadonlyArray<ReadonlyMap<Mode, Witness>>) {
  let missingControls = 0, orderDisagreements = 0, repeatDisagreements = 0, baselineDisagreements = 0
  for (const samples of roster) {
    missingControls += controls.filter(mode => !samples.has(mode)).length
    const forward = samples.get("complement"), reverse = samples.get("complement-reversed")
    const natural = samples.get("repeat"), other = samples.get("repeat-other")
    if (forward && reverse && (forward.first !== reverse.second || forward.second !== reverse.first)) orderDisagreements++
    if ((natural && natural.first !== natural.second) || (other && other.first !== other.second)) repeatDisagreements++
    // Stable repeats can still be measuring a different block from both treatment orders.
    if (forward && ((natural && natural.first === natural.second && natural.first !== forward.first) ||
      (other && other.first === other.second && other.first !== forward.second))) baselineDisagreements++
  }
  return { missingControls, orderDisagreements, repeatDisagreements, baselineDisagreements }
}

function assess(trials: ReadonlyArray<Trial>, expected: number, margin: number, wasWeakened: boolean, stability: ReturnType<typeof checkStability>) {
  const groups = [...new Set(trials.map(t => t.group))]
  const means = groups.map(group => {
    const rows = trials.filter(t => t.group === group)
    return rows.reduce((s, t) => s + t.on - t.off, 0) / rows.length
  })
  const delta = means.length ? means.reduce((a, b) => a + b, 0) / means.length : null
  // Two-sided 95% Hoeffding bound for independent, equally weighted group means in [-1,1].
  const radius = means.length ? Math.sqrt(2 * Math.log(40) / means.length) : 0
  const lower = delta === null ? null : Math.max(-1, delta - radius)
  const upper = delta === null ? null : Math.min(1, delta + radius)
  let decision = "HOLD", reason = "INTERVAL_OVERLAPS_MARGIN"
  if (trials.length !== expected) reason = "MISSING_PAIR"
  else if (stability.missingControls) reason = "MISSING_STABILITY_CONTROL"
  else if (stability.orderDisagreements) reason = "ORDER_DEPENDENT"
  else if (stability.repeatDisagreements) reason = "REPEAT_UNSTABLE"
  else if (stability.baselineDisagreements) reason = "REPEAT_BASELINE_CHANGED"
  else if (upper !== null && upper < -margin) {
    if (trials.some(t => t.protected && !t.off)) reason = "PROTECTED_EXCLUSION_FAILED"
    else { decision = "WEAKEN_CANDIDATE"; reason = "NEGATIVE_PAIRED_EFFECT" }
  } else if (lower !== null && lower > margin) {
    if (trials.some(t => t.protected && !t.on)) reason = "PROTECTED_INCLUSION_FAILED"
    else { decision = wasWeakened ? "REACTIVATE_CANDIDATE" : "STRENGTHEN_CANDIDATE"; reason = "POSITIVE_PAIRED_EFFECT" }
  }
  const pairMean = trials.length ? trials.reduce((total, t) => total + t.on - t.off, 0) / trials.length : null
  return { decision, reason, ...stability, pairMean, completePairs: trials.length, missingPairs: expected - trials.length, groups: groups.length,
    delta, lower, upper, ...Object.fromEntries(types.map(t => [t, trials.filter(r => outcome(r.on, r.off) === t).length])) }
}

export const readRuleReviewGraph = (rt: Runtime, root: string, plan: ContextPlan, review: Review) => Effect.gen(function* () {
  const { protocol, receipts } = review
  const { ruleUid, policyKey } = protocol
  const { atom, policy } = yield* readActivationPolicy(rt, plan, policyKey)
  const features = yield* encodeRuleContext(policy, plan.spec.event)
  const coordinate = policy.config.featureNames.indexOf(protocol.contextId)
  if (features.values[coordinate] !== 1) return yield* Effect.fail(invalid("Plan and review context differ"))
  const candidates = plan.spec.candidates
  const on = candidates.find(c => c.relationUids.includes(ruleUid)), off = candidates.find(c => !c.relationUids.includes(ruleUid))
  const orderedRoots = (members: readonly string[]) => [...new Set([...plan.spec.mandatoryRelationUids, ...members])]
  if (candidates.length !== 2 || !on || !off || plan.spec.mandatoryRelationUids.includes(ruleUid) ||
    contextHash(orderedRoots(on.relationUids).filter(uid => uid !== ruleUid)) !== contextHash(orderedRoots(off.relationUids))) {
    return yield* Effect.fail(invalid("Exposure must change exactly one optional rule and preserve the order of all other frames"))
  }
  const rule = plan.bindings.find(b => b.key.atomUid === ruleUid)
  if (!rule) return yield* Effect.fail(invalid("Missing admitted rule binding"))
  const parent = ref(activationAtomId(atom)), member = ref(activationAtomId(rule))
  const current = yield* chooseActivation(plan, policy, features, "EXPLOIT")
  const candidateMean = (scores: typeof current.scores) => scores.find(s => s.candidateId === on.id)?.mean
  const currentMean = candidateMean(current.scores)
  if (currentMean === undefined) return yield* Effect.fail(invalid("Missing inclusion score"))
  const prior = yield* Effect.gen(function* () {
    const key = protocol.priorPolicyKey
    if (key === null) return null
    if (key.revisionId >= policyKey.revisionId || canonicalAtomV2KeyId({ ...key, revisionId: policyKey.revisionId }) !== canonicalAtomV2KeyId(policyKey)) {
      return yield* Effect.fail(invalid("Reactivation needs an earlier revision of the same policy"))
    }
    const historical = (yield* rt.snapshot).canonical.atoms.find(a => canonicalAtomV2KeyId(a.key) === canonicalAtomV2KeyId(key))
    if (!historical) return yield* Effect.fail(invalid("Missing earlier revision"))
    const old = yield* chooseActivation(plan, yield* readStoredActivationPolicy(rt, historical), features, "EXPLOIT")
    const mean = candidateMean(old.scores)
    if (mean === undefined || mean <= currentMean) return yield* Effect.fail(invalid("Earlier inclusion score must exceed the current score for this context and scope"))
    const id = ref(activationAtomId(historical))
    return { link: { priorPolicy: id, priorMean: mean }, node: { ...id, "@type": "PolicyRevision",
      uid: historical.key.atomUid, revision: historical.key.revisionId, lineage: historical.key.lineageId,
      schemaVersion: historical.key.schemaVersion, content: blob(historical.content.sha256), owner: historical.responsibilityOwner } }
  })

  const history = yield* readRuleActivationRevision(rt, root, plan, {policyKey, features: "CONTEXT_ID", mode: "EXPLOIT"}, ruleUid)
  const protocolId = "urn:hswm:rule-review:protocol:" + contextHash([methodId, parent, member, plan.spec.candidates, protocol])
  const nodes: Array<Record<string, unknown>> = prior ? [prior.node] : []
  const frames = new Map(plan.bindings.map(b => [b.key.atomUid, ref(activationAtomId(b))]))
  const frameRefs = (uids: ReadonlyArray<string>) => Effect.forEach(uids, uid =>
    Effect.fromNullable(frames.get(uid)).pipe(Effect.mapError(() => invalid("Unbound frame in exposure roster"))))
  // Name RDF collection cells so a partial and a complete export can be merged for the same protocol.
  const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
  const frameList = (arm: string, items: ReadonlyArray<{ "@id": string }>) => {
    const cell = (i: number) => ref(i === items.length ? rdf + "nil" : protocolId + ":" + arm + ":frame:" + i)
    items.forEach((item, i) => nodes.push({ ...cell(i), [rdf + "first"]: item, [rdf + "rest"]: cell(i + 1) }))
    return cell(0)
  }
  // An independently readable roster also retains shared frame versions that were not the reviewed rule.
  if (plan.bindings.reduce((total, b) => total + b.content.byteLength, 0) > 1048576) return yield* Effect.fail(invalid("Frame sources exceed 1 MiB"))
  for (const binding of plan.bindings.filter(b => b.key.atomUid !== ruleUid)) {
    const body = yield* rt.readContent(binding.content)
    nodes.push({ ...ref(activationAtomId(binding)), "@type": "RuleRevision", uid: binding.key.atomUid,
      revision: binding.key.revisionId, owner: binding.owner, content: blob(binding.content.sha256), text: new TextDecoder().decode(body) })
  }
  const cases = new Map<string, { id: string; group: string; protected: boolean; event: string }>()
  const normalized = new Set<string>()
  for (const entry of protocol.cases) {
    const x = yield* encodeRuleContext(policy, entry.event)
    const event = yield* decodeGeneralJsonBytes(new TextEncoder().encode(entry.event))
    const canonical = yield* canonicalJson(event)
    if (x.values[coordinate] !== 1 || normalized.has(canonical)) return yield* Effect.fail(invalid("Duplicate event or mixed rule contexts in protocol"))
    normalized.add(canonical)
    const id = protocolId + ":case:" + x.eventSha256
    cases.set(x.eventSha256, { ...entry, id })
    nodes.push({ ...ref(id), "@type": "ReviewCase", event: entry.event, eventHash: blob(x.eventSha256),
      group: entry.group, protected: entry.protected })
  }
  const observed = new Map<string, CaseWitnesses>(), executions = new Set<string>(), trials: Trial[] = []
  let wireConfig: string | null = null
  for (const receipt of receipts) {
    const header = yield* Schema.decodeUnknownEither(Schema.Struct({ eventSha256: digest }))(
      yield* readActivationJson(rt, receipt.observation, "application/vnd.hswm.matched-binary-observation-v1+json", 8192))
    const entry = cases.get(header.eventSha256)
    const samples = observed.get(header.eventSha256) ?? new Map<Mode, Witness>()
    if (!entry || samples.has(receipt.mode)) return yield* Effect.fail(invalid("Unexpected event or duplicate mode in rule review"))
    if ([...samples.values()].some(s => s.observation !== receipt.observation.sha256)) return yield* Effect.fail(invalid("All four pairs must use the same observed answer descriptor"))
    const casePlan = yield* prepareSemanticContext(rt, { ...plan.spec, event: entry.event })
    const evidence = yield* readMatchedActivationEvidence(rt, casePlan, receipt)
    if (canonicalAtomV2KeyId(evidence.parentKey) !== canonicalAtomV2KeyId(policyKey) || evidence.parentContent.sha256 !== atom.content.sha256 ||
        evidence.backend !== protocol.backendSha256 || evidence.observation.evaluator !== protocol.evaluator ||
        !evidence.wireConfig || (wireConfig !== null && evidence.wireConfig !== wireConfig)) {
      return yield* Effect.fail(invalid("Pair belongs to a different policy, backend, wire configuration or evaluator"))
    }
    wireConfig = evidence.wireConfig
    const slots = evidence.observations.map((s, i) => ({ ...s, trace: i === 0 ? receipt.first : receipt.second, promptBytes: i === 0 ? evidence.promptBytes[0] : evidence.promptBytes[1], slot: i + 1 }))
    const [first, second] = slots
    if (!first || !second || slots.some(s => executions.has(s.executionId))) return yield* Effect.fail(invalid("Review requires distinct, unreused execution slots"))
    const pairId = "urn:hswm:rule-review:pair:" + contextHash([entry.id, receipt.mode, receipt.first.sha256, receipt.second.sha256, receipt.observation.sha256])
    samples.set(receipt.mode, { id: pairId, observation: receipt.observation.sha256, first: first.reward, second: second.reward })
    observed.set(header.eventSha256, samples)
    for (const slot of slots) {
      executions.add(slot.executionId)
      nodes.push({ ...blob(slot.trace.sha256), "@type": "Execution", executionId: slot.executionId, candidate: slot.candidateId,
        policy: parent, event: entry.event, prediction: slot.prediction, promptBytes: slot.promptBytes })
    }
    nodes.push({ ...blob(receipt.observation.sha256), "@type": "BinaryObservation", observed: evidence.observation.output, source: protocol.evaluator })
    const pair = { ...ref(pairId), case: ref(entry.id), policy: parent, rule: member, mode: receipt.mode,
      firstExecution: blob(first.trace.sha256), secondExecution: blob(second.trace.sha256),
      observation: blob(receipt.observation.sha256), wireConfig: blob(wireConfig) }
    if (receipt.mode === "complement") {
      const [included, excluded] = first.candidateId === on.id ? [first, second] : [second, first]
      nodes.push({ ...pair, "@type": "RuleComparison", included: blob(included.trace.sha256), excluded: blob(excluded.trace.sha256),
        includedSlot: included.slot, includedReward: included.reward, excludedReward: excluded.reward,
        result: outcome(included.reward, excluded.reward), pairDelta: included.reward - excluded.reward })
      trials.push({ ...entry, on: included.reward, off: excluded.reward })
    } else {
      nodes.push({ ...pair, "@type": "RuleStabilityControl" })
    }
  }
  const rows = [...cases.entries()]
  const roster = rows.map(([hash]) => observed.get(hash) ?? new Map<Mode, Witness>())
  const pairs = roster.flatMap(samples => { const x = samples.get("complement"); return x ? [ref(x.id)] : [] })
  const diagnostics = roster.flatMap(samples => controls.flatMap(mode => { const x = samples.get(mode); return x ? [ref(x.id)] : [] }))
  const missing = rows.filter(([hash]) => !observed.get(hash)?.has("complement")).map(([,entry]) => ref(entry.id))
  const reviewId = "urn:hswm:rule-review:result:" + contextHash([protocolId, pairs, diagnostics])
  // Fix group summation order across permutations of the same receipts.
  trials.sort((a, b) => a.group.localeCompare(b.group))
  const stats = assess(trials, cases.size, protocol.minimumEffect, prior !== null, checkStability(roster))
  const includeFrames = frameList("include", yield* frameRefs(orderedRoots(on.relationUids)))
  const excludeFrames = frameList("exclude", yield* frameRefs(orderedRoots(off.relationUids)))
  return { "@context": history["@context"], "@graph": [...history["@graph"], ...nodes,
    { ...ref(methodId), "@type": "ReviewMethod", "prov:wasInfluencedBy": [
      ref("https://arxiv.org/abs/2611.03930v1"), ref("https://arxiv.org/abs/2612.09352v1"), ref("https://arxiv.org/abs/2612.01258v1")] },
    { ...ref(protocolId), "@type": "RuleReviewProtocol", policy: parent, rule: member, contextId: protocol.contextId,
      evaluator: protocol.evaluator, backend: blob(protocol.backendSha256), minimumEffect: protocol.minimumEffect,
      confidenceLevel: 0.95, method: ref(methodId), includeCandidate: on.id, excludeCandidate: off.id,
      includeFrames, excludeFrames,
      mandatoryFrame: yield* frameRefs(plan.spec.mandatoryRelationUids), case: rows.map(([,e]) => ref(e.id)), currentMean, ...prior?.link },
    { ...ref(reviewId), "@type": "RuleReview", protocol: ref(protocolId), "prov:wasDerivedFrom": pairs,
      stabilityControl: diagnostics, missingCase: missing, authority: "READ_ONLY_REVIEW", ...stats }] }
})
