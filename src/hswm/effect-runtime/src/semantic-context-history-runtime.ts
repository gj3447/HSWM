/** Read-only JSON-LD view of one exact admitted activation revision in a local store. */
import { join } from "node:path"
import { Effect, Either, Schema } from "effect"
import { parseJson } from "./adaptive-domain.js"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema, canonicalAtomV2KeyId, type CanonicalAtomV2, type CanonicalAtomV2Key, type CanonicalAtomV2Content } from "./canonical-atom-v2-schema.js"
import { PosixFileSystem } from "./effect-posix-filesystem.js"
import { activationScopeHash, chooseActivation, encodeRuleContext, encodePairedActivationFeatures } from "./semantic-context-activation-domain.js"
import { ActivationInputSchema, readStoredActivationPolicy } from "./semantic-context-activation-runtime.js"
import { readActivationHistory, readHistoricalExecution } from "./semantic-context-activation-history.js"
import { contextError, contextHash, type ContextPlan } from "./semantic-context-domain.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
const invalid = (detail: string) => contextError("ACTIVATION_HISTORY_INVALID", detail)
const ref = (id: string) => ({ "@id": id })
const blob = (sha: string) => ref("urn:sha256:" + sha)
const atomId = (a: Pick<CanonicalAtomV2, "key" | "content">) => "urn:hswm:activation-atom:" + contextHash([a.key, a.content.sha256])
export { atomId as activationAtomId }
const sameKey = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) => canonicalAtomV2KeyId(a) === canonicalAtomV2KeyId(b)

function json(rt: Runtime, descriptor: CanonicalAtomV2Content, limit: number) {
  return Effect.gen(function* () {
    if (descriptor.byteLength > limit) return yield* Effect.fail(invalid("Evidence exceeds its native read budget"))
    return yield* parseJson(new TextDecoder().decode(yield* rt.readContent(descriptor)))
  })
}

const traceMedia = "application/vnd.hswm.semantic-context-trace-v1+json"
const TracePointer = Schema.Struct({ requestContent: CanonicalAtomV2ContentSchema })
const RequestSelection = Schema.Struct({ assembly: Schema.Struct({ selection: Schema.Struct({ policyKey: CanonicalAtomV2KeySchema,
  policyContent: CanonicalAtomV2ContentSchema }) }) })
type HistoricalExecution = Effect.Effect.Success<ReturnType<typeof readHistoricalExecution>>["execution"]
const executionNode = (run: HistoricalExecution, parent: CanonicalAtomV2, reward: number | null) => ({
  ...blob(run.traceContent.sha256), "@type": "Execution", executionId: run.executionId, candidate: run.candidateId,
  policy: ref(atomId(parent)), event: run.event, prediction: run.prediction, reward
})

const AssessedUse = Schema.Struct({ contract: Schema.Literal("hswm-activation-use/v1"),
  status: Schema.Literal("AUDITED", "NO_UPDATE"), policyKey: CanonicalAtomV2KeySchema, policyContent: CanonicalAtomV2ContentSchema,
  event: Schema.String, candidateId: Schema.String, executionId: Schema.NullOr(Schema.String), traceContent: Schema.NullOr(CanonicalAtomV2ContentSchema),
  assessment: Schema.Struct({reward: Schema.NullOr(Schema.Number.pipe(Schema.between(0,1))), observed: Schema.String, source: Schema.String}) })
function unchangedUseGraph(rt: Runtime, atom: CanonicalAtomV2, descriptor: CanonicalAtomV2Content) {
  return Effect.gen(function* () {
    if (descriptor.mediaType !== "application/vnd.hswm.activation-use-v1+json") return yield* Effect.fail(invalid("Expected non-updating use receipt"))
    const use = yield* Schema.decodeUnknownEither(AssessedUse)(yield* json(rt, descriptor, 262144))
    if (!sameKey(use.policyKey, atom.key) || use.policyContent.sha256 !== atom.content.sha256 ||
        (use.executionId === null) !== (use.traceContent === null)) return yield* Effect.fail(invalid("Use belongs to another revision or trace"))
    const run = use.traceContent ? (yield* readHistoricalExecution(rt,atom.key,use.traceContent)).execution : null
    if (run && (run.event !== use.event || run.executionId !== use.executionId || run.candidateId !== use.candidateId))
      return yield* Effect.fail(invalid("Use and execution disagree"))
    const trace = run ? executionNode(run, atom, use.assessment.reward) : null
    return [{ ...blob(descriptor.sha256), "@type": "AssessedUse", status: use.status, policy: ref(atomId(atom)),
      event: use.event, observed: use.assessment.observed, source: use.assessment.source, reward: use.assessment.reward,
      ...(trace ? { execution: ref(trace["@id"]) } : {}) }, ...(trace ? [trace] : [])]
  })
}

/** Rebuild a receipt index on demand. Staged training proposals never count as admitted learning. */
export const listRuleActivationUses = (rt: Runtime, root: string, policyKey: CanonicalAtomV2Key, after?: string) =>
  Effect.gen(function* () {
    const state = yield* rt.snapshot
    const atom = state.canonical.atoms.find(a => sameKey(a.key, policyKey))
    if (!atom) return yield* Effect.fail(invalid("Unknown activation policy revision"))
    yield* readStoredActivationPolicy(rt, atom)
    const successor = state.canonical.atoms.find(a => sameKey(a.key, {...policyKey, revisionId:policyKey.revisionId+1}) &&
      a.references.some(r => r.referenceType === "hswm:reference:supersedes" && sameKey(r.target, policyKey)))
    const fs = yield* PosixFileSystem
    const directory = join(root, "objects")
    const entries = (yield* fs.listDirectory(directory, "history-uses")).filter(e =>
      /^[0-9a-f]{64}$/.test(e.name) && (after === undefined || e.name > after))
    const page = entries.slice(0, 32)
    const records = []
    if (after === undefined && successor) {
      const next = yield* readActivationHistory(rt, root, successor.key)
      if (next.policy.feedbackSha256) records.push({ status: "UPDATED", successor: successor.key, feedbackSha256: next.policy.feedbackSha256 })
    }
    const prefix = '{"contract":"hswm-activation-use/v1"'
    const tracePrefix = '{"contract":"hswm-semantic-context-trace/v1"'
    for (const entry of page) {
      if (entry.kind !== "FILE") return yield* Effect.fail(invalid("Invalid content store entry"))
      const file = yield* fs.identity(join(directory, entry.name), "history-use-object")
      if (file.size > 262144) continue
      const descriptor = { sha256: entry.name, byteLength: file.size, mediaType: "application/json" }
      const bytes = yield* rt.readContent(descriptor)
      // The native unchanged-use writer emits this discriminator first. Other content is opaque.
      const header = new TextDecoder().decode(bytes.subarray(0, Math.max(prefix.length,tracePrefix.length)))
      if (header.startsWith(tracePrefix)) {
        const parsed = parseJson(new TextDecoder().decode(bytes))
        if (Either.isLeft(parsed)) continue
        const trace = Schema.decodeUnknownEither(TracePointer)(parsed.right)
        if (Either.isLeft(trace)) continue
        const selection = Schema.decodeUnknownEither(RequestSelection)(yield* json(rt,trace.right.requestContent,1048576))
        if (Either.isLeft(selection)) continue
        const selected = selection.right.assembly.selection
        if (sameKey(selected.policyKey, policyKey) && selected.policyContent.sha256 === atom.content.sha256) {
          const traceContent = { ...descriptor, mediaType: traceMedia }
          const {execution} = yield* readHistoricalExecution(rt,policyKey,traceContent)
          records.push({ status:"PREDICTION_ONLY", traceContent, executionId:execution.executionId,
            candidate:execution.candidateId, event:execution.event, prediction:execution.prediction })
        }
        continue
      }
      if (!header.startsWith(prefix)) continue
      const usageContent = { ...descriptor, mediaType: "application/vnd.hswm.activation-use-v1+json" }
      const parsed = parseJson(new TextDecoder().decode(bytes))
      if (Either.isLeft(parsed)) continue
      const use = Schema.decodeUnknownEither(AssessedUse)(parsed.right)
      if (Either.isRight(use) && sameKey(use.right.policyKey, policyKey) && use.right.policyContent.sha256 === atom.content.sha256)
        records.push({ status: use.right.status, usageContent, executionId: use.right.executionId })
    }
    return { contract: "hswm-local-rule-use-index/v1" as const, policyKey, policyContent: atom.content,
      scanned: page.length, nextAfter: entries.length > page.length ? page.at(-1)?.name : null, records }
  })

export const readRuleActivationRevision = (rt: Runtime, root: string, plan: ContextPlan, rawDecision: unknown, ruleUid: string,
  usageContent?: CanonicalAtomV2Content) =>
  Effect.gen(function* () {
    const decision = yield* Schema.decodeUnknownEither(ActivationInputSchema)(rawDecision)
    const state = yield* rt.snapshot
    if (state.canonical.revision !== plan.stateRevision) return yield* Effect.fail(invalid("Stale history view"))
    const atoms = new Map(state.canonical.atoms.map(a => [canonicalAtomV2KeyId(a.key), a]))
    const find = (k: CanonicalAtomV2Key) => Effect.fromNullable(atoms.get(canonicalAtomV2KeyId(k))).pipe(
      Effect.mapError(() => invalid("Missing historical atom: " + canonicalAtomV2KeyId(k))))
    const atom = yield* find(decision.policyKey)
    const roots = atom.references.filter(r => r.referenceType === "hswm:context-policy:scope" && r.role === "candidate-root")
    const matches = roots.filter(r => r.target.atomUid === ruleUid)
    if (matches.length !== 1 || !matches[0]) return yield* Effect.fail(invalid("Rule must belong to this revision's scope"))
    const rule = yield* find(matches[0].target)
    if (rule.kind !== "semantic_relation") return yield* Effect.fail(invalid("Requested root is not a semantic relation"))
    const page = yield* readActivationHistory(rt, root, atom.key, rule.key)
    const policy = page.policy
    const parent = page.predecessor ? yield* find(page.predecessor) : null
    const roles = rule.references.filter(r => r.referenceType !== "hswm:reference:supersedes")
    const participants = yield* Effect.forEach(roles, r => find(r.target))
    if ([rule, ...participants].reduce((sum, a) => sum + a.content.byteLength, 0) > 1048576)
      return yield* Effect.fail(invalid("Requested rule and role bodies exceed 1 MiB"))
    const bodies = yield* Effect.forEach([rule, ...participants], a => rt.readContent(a.content).pipe(
      Effect.flatMap(bytes => Effect.try({ try: () => new TextDecoder("utf-8", {fatal: true}).decode(bytes),
        catch: () => invalid("Semantic source is not UTF-8") }))))
    const ruleNode = { ...ref(atomId(rule)), "@type": "RuleRevision", uid: ruleUid, revision: rule.key.revisionId,
      content: blob(rule.content.sha256), text: bodies[0], owner: rule.responsibilityOwner,
      role: participants.map((p, i) => ({ ...ref(atomId(rule) + ":role:" + i), "@type": "RoleBinding",
        ordinal: i, name: roles[i]?.role, referenceType: roles[i]?.referenceType,
        participant: ref(atomId(p)), content: blob(p.content.sha256), text: bodies[i+1] })) }
    const sameScope = policy.scopeSha256 === activationScopeHash(plan) &&
      contextHash(roots.map(r => r.target)) === contextHash(plan.bindings.map(b => b.key))
    const features = typeof decision.features === "string" && sameScope
      ? yield* (decision.features === "CONTEXT_ID" ? encodeRuleContext(policy,plan.spec.event) : encodePairedActivationFeatures(policy.config, plan.spec.event))
      : decision.features
    const selection = sameScope && typeof features !== "string" ? yield* chooseActivation(plan, policy, features, decision.mode) : null
    const probeId = "urn:hswm:activation-probe:" + contextHash([features, plan.spec.event, decision.mode])
    const weights = selection ? plan.spec.candidates.flatMap((candidate, i) => {
      const score = selection.scores[i]
      if (!score || !candidate.relationUids.includes(ruleUid)) return []
      return [{ ...ref("urn:hswm:activation-weight:" + contextHash([atomId(atom), probeId, candidate.id])),
        "@type": "ContextualWeight", policy: ref(atomId(atom)), probe: ref(probeId), candidate: candidate.id,
        member: plan.bindings.filter(b => candidate.relationUids.includes(b.key.atomUid)).map(b =>
          ref(atomId(b))),
        mean: score.mean, selectionScore: score.score, selected: candidate.id === selection.candidateId }]
    }) : []
    const evidence = []
    if (policy.feedbackSha256 && parent) {
      const summary = page.measurement !== null
        ? yield* Schema.decodeUnknownEither(Schema.Struct({ output:Schema.String, evaluator:Schema.String }))(page.measurement).pipe(
            Effect.map(m => ({ observed:m.output, source:m.evaluator })))
        : yield* Schema.decodeUnknownEither(Schema.Struct({ observed:Schema.String, source:Schema.String }))(page.feedback)
      const executions = page.executions.map(run => executionNode(run,parent,run.reward))
      evidence.push({ ...blob(policy.feedbackSha256), "@type":"Feedback", ...summary,
        execution:executions.map(e=>ref(e["@id"])) }, ...executions)
    }
    const usage = usageContent ? yield* unchangedUseGraph(rt, atom, usageContent) : []
    return { "@context": { "@vocab": "urn:hswm:activation-history:", prov: "http://www.w3.org/ns/prov#" },
      "@graph": [{ ...ref("urn:hswm:activation-view:" + contextHash([atomId(atom), ruleUid, probeId, plan.planSha256])),
        "@type": "HistoryView", policy: ref(atomId(atom)), rule: ref(atomId(rule)), probe: ref(probeId),
        scopeStatus: sameScope ? "SAME_SCOPE" : "DIFFERENT_SCOPE" },
        { ...ref(atomId(atom)), "@type": "PolicyRevision", uid: atom.key.atomUid, schemaVersion: atom.key.schemaVersion,
        lineage: atom.key.lineageId, revision: atom.key.revisionId, owner: atom.responsibilityOwner, decidedAt: page.decidedAt, transitionId: page.transitionId, content: blob(atom.content.sha256),
        ...(parent ? { "prov:wasRevisionOf": ref(atomId(parent)) } : {}),
        ...(policy.feedbackSha256 ? { feedback: blob(policy.feedbackSha256) } : {}) }, ruleNode,
        { ...ref(probeId), "@type": "Probe", event: plan.spec.event, mode: decision.mode,
          ...(selection ? { encoder: policy.config.encoderRevision,
            feature: selection.features.values.map((value, i) => ({ ...ref(probeId + ":feature:" + i),
              "@type": "Feature", ordinal: i, name: policy.config.featureNames[i], value })) } : {}) },
        ...weights, ...evidence, ...usage] }
  })
