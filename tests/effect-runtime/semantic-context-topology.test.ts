import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { execFile, execFileSync, spawnSync } from "node:child_process"
import { createHash, randomInt } from "node:crypto"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { promisify } from "node:util"
import { Deferred, Effect, Either } from "effect"
import { expect, it } from "vitest"
import { predictionResponseFormat } from "../../src/hswm/effect-runtime/src/adaptive-output-domain.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput, type CanonicalAtomV2ContentAuthorizationGrant } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-bound.js"
import { HSWM_SUPERSEDES_REFERENCE_ROLE, HSWM_SUPERSEDES_REFERENCE_TYPE, type CanonicalAtomV2, type CanonicalAtomV2Key, type HSWMCanonicalSchemaV2 } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"
import { readLlmSemanticFrame, type SemanticReadFrame } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-llm-semantic-runtime.js"
import { prepareSemanticContext, executeSelectedSemanticContext, type ContextAssembly } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"
import { contextHash, type ContextPlan, type ContextSpec } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { prepareActivationInitialization, executeContextActivation, prepareActivationLearning, prepareActivationSourceRefresh, readActivationPolicy, selectContextActivation } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { pairedAssessmentSpec, PairedActivationTrainingSchema, preparePairedActivationLearning } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { coalitionAssessmentArms, coalitionAssessmentSpec, CoalitionActivationTrainingSchema, prepareCoalitionActivationLearning } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { allocatePairedContrast, chooseActivation, encodePairedActivationFeatures, initializeActivation, updateActivation, type ActivationFeatures } from "../../src/hswm/effect-runtime/src/semantic-context-activation-domain.js"
import type { rollupCredit } from "../../src/hswm/effect-runtime/src/semantic-context-coalition-credit-domain.js"
import { prepareContextGuardSynthesis, proposeContextRetirements, prepareContextTopologyChange, readContextTopology } from "../../src/hswm/effect-runtime/src/semantic-context-topology-runtime.js"
import { executeActivationLoop } from "../../src/hswm/effect-runtime/src/semantic-context-loop-runtime.js"
import { prepareContextTopologyRetry, reprepareContextTopologyChange } from "../../src/hswm/effect-runtime/src/semantic-context-topology-retry.js"
import { reviewContextRetirement, synthesizeObservationGuard } from "../../src/hswm/effect-runtime/src/semantic-context-topology-domain.js"
import { finiteProgramAccepts } from "../../src/hswm/effect-runtime/src/semantic-context-finite-domain.js"
import { expandCompactFiniteContext } from "../../src/hswm/effect-runtime/src/semantic-context-finite-presentation-domain.js"
import { compileCanonicalAtomV2DurableRdfProjection, verifyCanonicalAtomV2DurableRdfProjection } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-rdf-projection.js"
import { FiniteExecutionViolation } from "../../src/hswm/effect-runtime/src/semantic-context-finite-execution-domain.js"
import { contextActivationProcess } from "../../src/hswm/effect-runtime/src/semantic-context-activation-process.js"
import { runArgvProcessMain } from "../../src/hswm/effect-runtime/src/effect-process-main.js"
import { schema as sourceSchema, unwrap } from "./semantic-context-fixture.js"
import { assessPairedContextCredit, interventionArms, interventionRoots, type PairedContextCreditPlan,
  type PairedContextObservation } from "../../_research/cross_layer_map_v1/paired-context-credit.mjs"
import { exportCueInsideTemplate } from "../../_research/cross_layer_map_v1/export-template-scope.mjs"
import { assessAssignedOutcomes, assignmentSchedule, sealBlockedAssignment, verifyBlockedDesign,
  type AssignmentOutcome, type BlockedAssignment } from "../../_research/cross_layer_map_v1/blocked-context-assignment.mjs"

const schema: HSWMCanonicalSchemaV2 = { ...sourceSchema, kinds: [...sourceSchema.kinds, { kind: "semantic_context_policy", form: "RELATION", revisionPolicy: "LINEAR", allowedOwners: ["owner:context-test"], minimumArity: 1,
  referenceContracts: [{ referenceType: "hswm:context-policy:scope", roles: [{ role: "candidate-root", targetKinds: ["semantic_relation"], minimum: 1, maximum: 72 }] },
    { referenceType: "hswm:reference:supersedes", roles: [{ role: "hswm:role:predecessor", targetKinds: ["semantic_context_policy"], minimum: 0, maximum: 1 }] }] }] }
const key = (atomUid: string, revisionId = 0) => ({ schemaVersion: schema.schemaVersion, lineageId: "finite-loop", atomUid, revisionId })
const target = (uid: string, revision = 0) => ({ key: key(uid, revision), owner: "owner:context-test", authorizationRef: "loop-test", scope: "loop-test", decidedAt: "2026-10-19T00:00:00.000Z" })
const schemaBytes = unwrap(canonicalAtomV2SchemaContentBytes(schema))
const schemaHash = unwrap(decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content.sha256
const layer = (root: string) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "loop-test", schemaBytes, [{ authorizationRef: "loop-test", schemaVersion: schema.schemaVersion, schemaContentSha256: schemaHash, scopes: ["loop-test"] }])
const spec: ContextSpec = { contract: "hswm-semantic-context-spec/v1", event: "test-event", mandatoryRelationUids: ["rule:mandatory"], candidates: [
  { id: "a", summary: "x or exception", relationUids: ["rule:a", "rule:duplicate", "rule:mandatory"] },
  { id: "b", summary: "not x or exception", relationUids: ["rule:b"] }
], maximumContextBytes: 65536, minimumConfidence: 0, minimumMargin: 0 }
const config = { encoderRevision: "fixture/v1", featureNames: ["bias"], alpha: 1 }
const decision = (plan: ContextPlan, revision: number) => ({ policyKey: key("policy:w", revision), features: { encoderRevision: config.encoderRevision, eventSha256: contextHash(plan.spec.event), values: [1] }, mode: "EXPLORE" })
const program = (kind: string) => JSON.stringify({ contract: "hswm-finite-semantic-program/v1",
  variables: [{ id: "x", roleOrdinal: 0, values: ["0", "1"] }, { id: "e", roleOrdinal: 3, values: ["0", "1"] }],
  expressions: kind === "mandatory" ? [{ op: "is", variable: "x", value: "1" }, { op: "not", arg: 0 }, { op: "or", left: 0, right: 1 },
    { op: "is", variable: "e", value: "1" }, { op: "not", arg: 3 }, { op: "or", left: 3, right: 4 }, { op: "and", left: 2, right: 5 }] :
    [{ op: "is", variable: "x", value: kind === "b" ? "0" : "1" }, { op: "is", variable: "e", value: "1" }, { op: "or", left: 0, right: 1 }], clauses: [{ id: "c", expression: kind === "mandatory" ? 6 : 2 }] })
const fixture = <A, E, R>(body: (runtime: CanonicalAtomV2DurableRuntime["Type"], root: string) => Effect.Effect<A, E, R>,
  options: { readonly open?: typeof layer; readonly roleSources?: Readonly<Record<string, { owner: string; source: string }>>;
    readonly bootstrapAuthorizationRef?: string } = {}) => Effect.acquireUseRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "hswm-topology-"))), root => Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const writes: CanonicalAtomV2[] = []
    for (const role of ["subject", "context", "evidence", "exception"]) {
      const input = options.roleSources?.[role]
      writes.push({ _tag: "CanonicalAtomV2", contractVersion: "hswm-canonical-atom/v2", key: key(`shared:${role}`), kind: "semantic_participant", responsibilityOwner: input?.owner ?? target("x").owner,
        content: yield* runtime.stageContent("text/plain", new TextEncoder().encode(input?.source ?? `shared source ${role}`)), lifecycle: "ADMITTED", references: [], provenance: { mode: "BOOTSTRAP", sourceRef: null, evidenceSha256: "a".repeat(64) } })
    }
    for (const name of ["mandatory", "a", "duplicate", "b"]) {
      const content = yield* runtime.stageContent("application/vnd.hswm.llm-semantic-relation-v1+json", new TextEncoder().encode(JSON.stringify({ semanticText: program(name), disposition: "predict", uncertainty: "finite authored scope", exceptionRefs: ["shared:exception"], trace: null, outcome: null })))
      writes.push({ _tag: "CanonicalAtomV2", contractVersion: "hswm-canonical-atom/v2", key: key(`rule:${name}`), kind: "semantic_relation", responsibilityOwner: target("x").owner,
        content, lifecycle: "ADMITTED", provenance: { mode: "BOOTSTRAP", sourceRef: null, evidenceSha256: "a".repeat(64) },
        references: ["subject", "context", "evidence", "exception"].map(role => ({ referenceType: "hswm:semantic:role", role, target: key(`shared:${role}`) })) })
    }
    yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, { _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2", transitionId: "seed-loop", expectedStateRevision: 0,
      schemaVersion: schema.schemaVersion, actorClaim: "test-fixture", authorizationRef: options.bootstrapAuthorizationRef ?? "loop-test", scope: "loop-test", decidedAt: target("x").decidedAt,
      traceRef: null, readSet: [], writes, provenanceSha256: "a".repeat(64) }, writes.map(a => ({ key: a.key, payload: a.content, envelope: unwrap(describeCanonicalAtomV2Envelope(a)) }))))
    return yield* body(runtime, root)
  }).pipe(Effect.provide((options.open ?? layer)(root))), root => Effect.sync(() => rmSync(root, { recursive: true, force: true })))
const run = <A, E>(e: Effect.Effect<A, E, import("../../src/hswm/effect-runtime/src/effect-posix-filesystem.js").PosixFileSystem | import("../../src/hswm/effect-runtime/src/effect-bounded-subprocess.js").BoundedSubprocess>) => Effect.runPromise(e.pipe(Effect.provide(NodePosixServicesLive)))
const afterSpec = { ...spec, candidates: spec.candidates.map(c => c.id === "a" ? { ...c, relationUids: ["rule:a", "rule:mandatory"] } : c) }
const frames = (runtime: CanonicalAtomV2DurableRuntime["Type"]) => Effect.forEach(["rule:mandatory", "rule:a", "rule:duplicate", "rule:b"], uid => readLlmSemanticFrame(runtime, uid, spec.event))

it.each([["canonical_json", false], ["execution_tail", false], ["finite_table_tail", false],
  ["finite_table_compact", false], ["finite_table_compact", true]] as const)(
  "guards %s (formatted=%s), preserves failed evidence, rejects positive credit and reopens zero-reward learning",
  (presentation, formatted) => run(fixture((runtime, root) => Effect.gen(function* () {
  const guardedSpec = { ...spec, event: '{"exception":0}' }
  let plan = yield* prepareSemanticContext(runtime, guardedSpec)
  yield* runtime.submit((yield* prepareActivationInitialization(runtime, plan, config, target("policy:w"))).candidate)
  plan = yield* prepareSemanticContext(runtime, guardedSpec)
  const guard = { contract: "hswm-finite-execution-guard/v1", rules: ["mandatory", "a", "duplicate"].map(name => ({
    relationKey: key(`rule:${name}`), inputs: [{ variable: "e", eventField: "exception" }], outputVariable: "x"
  })) }
  const choices = ["0", "1"]
  const format = "sentence_indices_v1"
  const cell = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED", max_tokens: 32,
    ...(formatted ? { prediction_options: choices, uncertainty_format: format } : {}) }
  const uncertainty = formatted ? "EVIDENCE: 0" : "SCRIPTED_GUARD_TEST"
  let calls = 0
  const http = (prediction: string) => ({ postJson: () => Effect.sync(() => {
    calls++
    return new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty }) } }] }))
  }) })
  const before = yield* runtime.snapshot
  const invalid = yield* Effect.either(contextActivationProcess({ contract: "hswm-context-activation-cli/v1", action: "execute", durableRoot: root,
    journalLineageId: "loop-test", schema, spec: guardedSpec, expectedPlanSha256: plan.planSha256, decision: decision(plan, 0), cell, presentation,
    verification: { ...guard, rules: [] } }))
  expect(Either.isLeft(invalid)).toBe(true)
  const missing = yield* Effect.either(executeContextActivation(runtime, plan, decision(plan, 0), cell, http("1"), presentation,
    { ...guard, rules: guard.rules.slice(1) }))
  expect(Either.isLeft(missing) && "code" in missing.left && missing.left.code).toBe("FINITE_BINDING_INVALID")
  expect(calls).toBe(0)
  const failed = yield* Effect.either(executeContextActivation(runtime, plan, decision(plan, 0), cell, http("0"), presentation, guard))
  if (Either.isRight(failed) || !(failed.left instanceof FiniteExecutionViolation)) return yield* Effect.fail("Expected explicit constraint failure")
  const violation = failed.left
  expect(calls).toBe(1)
  expect(violation.verification.status).toBe("VIOLATED")
  expect(violation.verification.prediction).toBe("0")
  expect(yield* runtime.snapshot).toEqual(before)
  const trace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(violation.traceContent)))
  const request = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(trace.requestContent)))
  expect(trace.requestContent.mediaType).toBe(formatted ? "application/vnd.hswm.semantic-context-request-v5+json" :
    "application/vnd.hswm.semantic-context-request-v3+json")
  expect(request.verification).toEqual(guard)
  expect(request.prompt).toContain("EXPLICIT INPUT/OUTPUT BINDINGS")
  if (formatted) {
    expect(request.predictionOptions).toEqual(choices)
    expect(request.uncertaintyFormat).toBe(format)
    const body = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(trace.transport.request)))
    expect(body.response_format).toEqual(predictionResponseFormat(choices, format))
    const changedFormat = yield* runtime.stageContent(trace.transport.request.mediaType, new TextEncoder().encode(JSON.stringify({
      ...body, response_format: predictionResponseFormat(choices)
    })))
    const changedTrace = yield* runtime.stageContent(violation.traceContent.mediaType, new TextEncoder().encode(JSON.stringify({
      ...trace, transport: { ...trace.transport, request: changedFormat }
    })))
    expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, plan, { traceContent: changedTrace, reward: 0,
      observed: "zero reward", source: "SCRIPTED_GUARD_TEST" }, target("policy:w", 1))))).toBe(true)
  }
  const bounded = yield* prepareSemanticContext(runtime, { ...guardedSpec, maximumContextBytes: request.promptBytes - 1 })
  const overBudget = yield* Effect.either(executeSelectedSemanticContext(runtime, bounded,
    { planSha256: bounded.planSha256, status: "SELECTED", candidateId: "a" }, cell, http("1"), presentation, guard))
  expect(Either.isLeft(overBudget) && "code" in overBudget.left && overBudget.left.code).toBe("CONTEXT_BUDGET_EXCEEDED")
  expect(calls).toBe(1)
  expect(JSON.parse(new TextDecoder().decode(yield* runtime.readContent(trace.responseContent))).prediction).toBe("0")
  const stderr: string[] = [], stdout: string[] = []
  const code = yield* Effect.promise(() => runArgvProcessMain({ refusalPrefix: "HSWM_ACTIVATION_REFUSED",
    program: () => Effect.fail(violation), describeFailure: error => String(error) }, [],
    { readStdin: () => Effect.succeed(""), writeStdout: x => Effect.sync(() => { stdout.push(x) }), writeStderr: x => Effect.sync(() => { stderr.push(x) }) }))
  expect(code).toBe(2); expect(stdout).toEqual([]); expect(stderr.join("")).toContain(violation.traceContent.sha256)
  const feedback = { traceContent: violation.traceContent, reward: 1, observed: "constraint violation", source: "SCRIPTED_GUARD_TEST" }
  const positive = yield* Effect.either(prepareActivationLearning(runtime, plan, feedback, target("policy:w", 1)))
  expect(Either.isLeft(positive) && "code" in positive.left && positive.left.code).toBe("FINITE_REWARD_INVALID")
  const forged = yield* runtime.stageContent(violation.traceContent.mediaType, new TextEncoder().encode(JSON.stringify({ ...trace, verification: { ...trace.verification, status: "SATISFIED" } })))
  expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, plan, { ...feedback, traceContent: forged, reward: 0 }, target("policy:w", 1))))).toBe(true)
  const accepted = yield* executeContextActivation(runtime, plan, decision(plan, 0), cell, http("1"), presentation, guard)
  if (!accepted.trace) return yield* Effect.fail("Missing successful trace")
  expect(accepted.trace.verification?.status).toBe("SATISFIED")
  const success = yield* prepareActivationLearning(runtime, plan, { ...feedback, traceContent: accepted.trace.traceContent }, target("policy:w", 1))
  expect(success.policy.arms[0]?.b).toEqual([1])
  // Admit only the failure observation: unsuccessful execution remains useful negative feedback.
  const zero = yield* prepareActivationLearning(runtime, plan, { ...feedback, reward: 0 }, target("policy:w", 1))
  expect(zero.policy.arms[0]).toMatchObject({ observations: 1, a: [[2]], b: [0] })
  yield* runtime.submit(zero.candidate)
  yield* Effect.gen(function* () {
    const reopened = yield* CanonicalAtomV2DurableRuntime
    const fresh = yield* prepareSemanticContext(reopened, guardedSpec)
    const selected = yield* selectContextActivation(reopened, fresh, decision(fresh, 1))
    expect(selected.policyKey.revisionId).toBe(1)
    expect(selected.candidateId).toBe("b")
    expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(reopened, fresh, { ...feedback, reward: 0 }, target("policy:w", 2))))).toBe(true)
  }).pipe(Effect.provide(layer(root)))
  expect(calls).toBe(2)
}))))

it("checks whole conjunctions: individual redundancy does not justify simultaneous deletion", () => run(fixture(runtime => Effect.gen(function* () {
  const source = yield* frames(runtime)
  expect((yield* reviewContextRetirement(spec, afterSpec, source)).status).toBe("PRESERVED")
  expect(Either.isLeft(reviewContextRetirement(spec, { ...afterSpec, mandatoryRelationUids: [] }, source))).toBe(true)
  const both = { ...spec, candidates: spec.candidates.map(c => c.id === "a" ? { ...c, relationUids: ["rule:mandatory"] } : c) }
  const rejected = yield* reviewContextRetirement(spec, both, source)
  expect(rejected.status).toBe("CHANGED")
  expect(rejected.rows[0]?.witness).not.toBeNull()
  expect(rejected.rows[1]?.status).toBe("UNCHANGED")
}))))

const mutations: Array<[string, (fs: readonly SemanticReadFrame[]) => readonly SemanticReadFrame[]]> = [
  ["unique role source", fs => fs.map(f => f.relation.key.atomUid !== "rule:duplicate" ? f : { ...f, roles: f.roles.map((r, i) => i === 0 ? { ...r, owner: "different-owner" } : r) })],
  ["unique exception", fs => fs.map(f => f.relation.key.atomUid !== "rule:duplicate" ? f : { ...f, relation: { ...f.relation, semantic: { ...f.relation.semantic, exceptionRefs: ["unique:exception"] } } })],
  ["natural language", fs => fs.map(f => f.relation.key.atomUid !== "rule:duplicate" ? f : { ...f, relation: { ...f.relation, semantic: { ...f.relation.semantic, semanticText: "probably equivalent" } } })],
  ["mixed revision", fs => fs.map((f, i) => i === 0 ? { ...f, stateRevision: 500 } : f)]
]
it.each(mutations)("refuses %s instead of treating unknown semantics as preservation", (_name, change) => run(fixture(runtime => Effect.gen(function* () {
  expect(Either.isLeft(reviewContextRetirement(spec, afterSpec, change(yield* frames(runtime))))).toBe(true)
}))))

it.each(["execution_tail", "finite_table_tail", "finite_table_compact"] as const)("binds %s execution to learning, atomic retirement, reopen and restore", presentation => run(fixture((runtime, root) => Effect.gen(function* () {
  const original = (yield* runtime.snapshot).canonical.atoms
  let plan = yield* prepareSemanticContext(runtime, spec)
  yield* runtime.submit((yield* prepareActivationInitialization(runtime, plan, config, target("policy:w"))).candidate)
  plan = yield* prepareSemanticContext(runtime, spec)
  const calls: string[] = []
  const http = { postJson: (request: { body: Uint8Array }) => Effect.sync(() => {
    const body = JSON.parse(new TextDecoder().decode(request.body))
    calls.push(body.messages[0].content)
    return new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: "1", uncertainty: "SCRIPTED_TEST_NOT_REAL_MODEL" }) } }] }))
  }) }
  const execution = yield* executeContextActivation(runtime, plan, decision(plan, 0), { base_url: "https://fixture.invalid/v1", model: "SCRIPTED", max_tokens: 32 }, http, presentation)
  if (!execution.trace || !execution.assembly) return yield* Effect.fail("missing trace or assembly")
  expect(calls).toHaveLength(1)
  const marker = { execution_tail: "EXECUTE NOW", finite_table_tail: "BEGIN ALLOWED ROWS",
    finite_table_compact: "hswm-finite-context-incidences/v1" }[presentation]
  expect(calls[0]).toContain(marker)
  if (presentation === "finite_table_compact") expect(calls[0]).toContain('"columns":[{"id":"x","roleOrdinal":0')
  else expect(calls[0]).toContain(presentation === "execution_tail" ? program("a") : 'Columns, in order: ["x","e"]')
  const feedback = { traceContent: execution.trace.traceContent, reward: Number(execution.trace.prediction === "1"), observed: "exact observed fixture result", source: "SCRIPTED_FIXTURE_EVALUATOR" }
  const trace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(execution.trace.traceContent)))
  const presented = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(trace.requestContent)))
  const forgedRequest = yield* runtime.stageContent(trace.requestContent.mediaType, new TextEncoder().encode(JSON.stringify({ ...presented, prompt: "Changed instruction" })))
  const forgedTrace = yield* runtime.stageContent(execution.trace.traceContent.mediaType, new TextEncoder().encode(JSON.stringify({ ...trace, requestContent: forgedRequest })))
  expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, plan, { ...feedback, traceContent: forgedTrace }, target("policy:w", 1))))).toBe(true)
  const changedWire = yield* runtime.stageContent(trace.transport.request.mediaType, new TextEncoder().encode(JSON.stringify({ messages: [{ role: "user", content: "Changed wire" }] })))
  const forgedWireTrace = yield* runtime.stageContent(execution.trace.traceContent.mediaType, new TextEncoder().encode(JSON.stringify({ ...trace, transport: { ...trace.transport, request: changedWire } })))
  expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, plan, { ...feedback, traceContent: forgedWireTrace }, target("policy:w", 1))))).toBe(true)
  const maximumContextBytes = presentation === "finite_table_compact"
    ? Math.min(execution.assembly.contextBytes, presented.promptBytes - 1) : execution.assembly.contextBytes
  const bounded = yield* prepareSemanticContext(runtime, { ...spec, maximumContextBytes })
  expect(Either.isLeft(yield* Effect.either(executeSelectedSemanticContext(runtime, bounded, { planSha256: bounded.planSha256, status: "SELECTED", candidateId: "a" },
    { base_url: "https://fixture.invalid/v1", model: "SCRIPTED", max_tokens: 32 }, http, presentation)))).toBe(true)
  expect(calls).toHaveLength(1)
  const learned = yield* prepareActivationLearning(runtime, plan, feedback, target("policy:w", 1))
  expect(learned.policy.arms[0]?.a).toEqual([[2]])
  expect(learned.policy.arms[0]?.b).toEqual([1])
  yield* runtime.submit(learned.candidate)
  plan = yield* prepareSemanticContext(runtime, spec)
  const basis = { policyKey: key("policy:w", 1), feedbackContent: learned.outcomeContent, partition: "TRAIN", minimumObservations: 1 }
  const candidates = yield* proposeContextRetirements(runtime, plan, basis, 8)
  expect(candidates.candidates.filter(c => c.status === "CANDIDATE")).toHaveLength(2)
  expect(Either.isLeft(yield* Effect.either(proposeContextRetirements(runtime, plan, { ...basis, partition: "HOLDOUT" }, 8)))).toBe(true)
  expect(Either.isLeft(yield* Effect.either(proposeContextRetirements(runtime, plan, { ...basis, minimumObservations: 2 }, 8)))).toBe(true)
  const change = { operation: "RETIRE", afterSpec, policyKey: key("policy:w", 1), basis, priorTopologyKey: null,
    topologyTarget: target("policy:topology"), activationTarget: target("policy:w", 2) }
  const proposed = yield* prepareContextTopologyChange(runtime, plan, change)
  expect(proposed.candidate.command.writes).toHaveLength(2)
  const stripped = { ...afterSpec, candidates: afterSpec.candidates.map(c => c.id === "a" ? { ...c, relationUids: ["rule:mandatory"] } : c) }
  expect(Either.isLeft(yield* Effect.either(prepareContextTopologyChange(runtime, plan, { ...change, afterSpec: stripped })))).toBe(true)
  const denied = { ...proposed.candidate, command: { ...proposed.candidate.command, authorizationRef: "wrong" } }
  expect(Either.isLeft(yield* Effect.either(runtime.submit(denied)))).toBe(true)
  expect((yield* selectContextActivation(runtime, plan, decision(plan, 1))).policyKey.revisionId).toBe(1)
  yield* runtime.submit(proposed.candidate)
  expect(Either.isLeft(yield* Effect.either(prepareContextTopologyChange(runtime, plan, change)))).toBe(true)
  const current = yield* readContextTopology(runtime, key("policy:topology"), "new event")
  expect(current.plan.spec.candidates[0]?.relationUids).toEqual(["rule:a", "rule:mandatory"])
  expect(current.policyKey.revisionId).toBe(2)
  const changedScope = yield* prepareSemanticContext(runtime, afterSpec)
  expect(Either.isLeft(yield* Effect.either(selectContextActivation(runtime, changedScope, decision(changedScope, 1))))).toBe(true)
  expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, current.plan, feedback, target("policy:w", 3))))).toBe(true)
  const reset = (yield* runtime.snapshot).canonical.atoms.find(a => a.key.atomUid === "policy:w" && a.key.revisionId === 2)!
  expect(JSON.parse(new TextDecoder().decode(yield* runtime.readContent(reset.content))).arms.map((a: { observations: number }) => a.observations)).toEqual([0, 0])
  const cwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
  const cliRead = yield* Effect.try(() => JSON.parse(execFileSync(join(cwd, "bin/hswm-activation"), [], { cwd, encoding: "utf8", timeout: 60000, maxBuffer: 1048576,
    input: JSON.stringify({ contract: "hswm-context-activation-cli/v1", action: "topology-read", durableRoot: root, journalLineageId: "loop-test", schema, spec, topologyKey: key("policy:topology") }) })))
  expect(cliRead.policyKey.revisionId).toBe(2)
  expect(cliRead.plan.spec.candidates[0].relationUids).toEqual(["rule:a", "rule:mandatory"])
  const script = `import { Effect } from 'effect';
import { makeCanonicalAtomV2DurableRuntimeFileLayer, CanonicalAtomV2DurableRuntime } from './dist/canonical-atom-v2-durable-runtime.js';
import { NodePosixServicesLive } from './dist/effect-posix-services.js';
import { readContextTopology } from './dist/semantic-context-topology-runtime.js';
import { executeContextActivation } from './dist/semantic-context-activation-runtime.js';
import { contextHash } from './dist/semantic-context-domain.js';
const input=JSON.parse(process.argv[1]);
const result=await Effect.runPromise(Effect.gen(function*(){const r=yield* CanonicalAtomV2DurableRuntime; const opened=yield* readContextTopology(r,input.key,'child event');
const executed=yield* executeContextActivation(r,opened.plan,{policyKey:opened.policyKey,features:{encoderRevision:'fixture/v1',eventSha256:contextHash('child event'),values:[1]},mode:'EXPLOIT'},
{base_url:'https://fixture.invalid/v1',model:'SCRIPTED',max_tokens:32},{postJson:()=>Effect.succeed(new TextEncoder().encode(JSON.stringify({choices:[{message:{content:JSON.stringify({prediction:'1',uncertainty:'SCRIPTED_CHILD'})}}]})))},input.presentation);
return {revision:opened.policyKey.revisionId,roots:executed.assembly.payload.frames.map(f=>f.relation.key.atomUid),prediction:executed.trace.prediction};
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(input.root,'loop-test',new TextEncoder().encode(JSON.stringify(input.schema)))),Effect.provide(NodePosixServicesLive))); console.log(JSON.stringify(result));`
  const child = yield* Effect.try(() => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script, JSON.stringify({ root, schema, key: key("policy:topology"), presentation })], { cwd, encoding: "utf8", timeout: 60000, maxBuffer: 1048576 })))
  expect(child).toEqual({ revision: 2, roots: ["rule:mandatory", "rule:a"], prediction: "1" })
  const restoreBefore = yield* prepareSemanticContext(runtime, afterSpec)
  const restore = yield* prepareContextTopologyChange(runtime, restoreBefore, { operation: "RESTORE", afterSpec: spec, policyKey: key("policy:w", 2), basis: null, priorTopologyKey: key("policy:topology"),
    topologyTarget: target("policy:topology", 1), activationTarget: target("policy:w", 3) })
  yield* runtime.submit(restore.candidate)
  expect((yield* readContextTopology(runtime, key("policy:topology", 1), spec.event)).plan.spec).toEqual(spec)
  expect((yield* runtime.snapshot).canonical.atoms.filter(a => a.kind !== "semantic_context_policy")).toEqual(original)
  const projection = yield* compileCanonicalAtomV2DurableRdfProjection(runtime)
  yield* verifyCanonicalAtomV2DurableRdfProjection(runtime, projection)
}))), 120000)

it("uses a recorded Node failure to retire a redundant incidence and reopens matched and restored graphs", () =>
  run(fixture((runtime, root) => Effect.gen(function* () {
    const cases = join(root, "cases")
    const trainingFile = join(cases, "training.mjs")
    const heldout = [join(cases, "valid.mjs"), join(cases, "invalid.mjs")]
    const trainingSource = "export const broken = ;\n"
    yield* Effect.sync(() => {
      mkdirSync(cases, { mode: 0o700 })
      writeFileSync(trainingFile, trainingSource, { flag: "wx", mode: 0o600 })
      writeFileSync(heldout[0]!, "export function valid() { return 42; }\n", { flag: "wx", mode: 0o600 })
      writeFileSync(heldout[1]!, "export const invalid = [1, 2, ;\n", { flag: "wx", mode: 0o600 })
    })
    const trainingSha256 = createHash("sha256").update(trainingSource).digest("hex")
    const event = JSON.stringify({ exception: 0, sourceSha256: trainingSha256 })
    const beforeSpec = { ...spec, event }, reducedSpec = { ...afterSpec, event }
    const originalAtoms = (yield* runtime.snapshot).canonical.atoms
    let plan = yield* prepareSemanticContext(runtime, beforeSpec)
    const initial = yield* prepareActivationInitialization(runtime, plan, config, target("policy:w"))
    yield* runtime.submit(initial.candidate)
    plan = yield* prepareSemanticContext(runtime, beforeSpec)
    const training = yield* executeContextActivation(runtime, plan, { ...decision(plan, 0), mode: "EXPLOIT" },
      { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NODE_OBSERVATION", max_tokens: 32 }, { postJson: () => Effect.succeed(
        new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
          prediction: "1", uncertainty: "SCRIPTED_FORECAST"
        }) } }] }))) }, "finite_table_tail", {
        contract: "hswm-finite-execution-guard/v1", rules: ["mandatory", "a", "duplicate"].map(name => ({
          relationKey: key("rule:" + name), inputs: [{ variable: "e", eventField: "exception" }], outputVariable: "x"
        }))
      })
    if (!training.trace) return yield* Effect.fail("Missing training prediction")
    expect(training.trace.verification?.status).toBe("SATISFIED")
    const observed = yield* Effect.sync(() => {
      expect(createHash("sha256").update(readFileSync(trainingFile)).digest("hex")).toBe(trainingSha256)
      const checked = spawnSync(process.execPath, ["--check", trainingFile], { cwd: cases, env: {}, timeout: 3000, encoding: "utf8" })
      expect(checked.error).toBeUndefined()
      expect(checked.signal).toBeNull()
      expect(checked.status).toBe(1)
      expect(checked.stderr).toContain("SyntaxError")
      expect(readFileSync(trainingFile, "utf8")).toBe(trainingSource)
      return { code: checked.status, sourceSha256: trainingSha256,
        stdoutSha256: createHash("sha256").update(checked.stdout).digest("hex"),
        stderrSha256: createHash("sha256").update(checked.stderr).digest("hex") }
    })
    const learned = yield* prepareActivationLearning(runtime, plan, { traceContent: training.trace.traceContent,
      reward: 0, observed: JSON.stringify(observed), source: "NODE_SYNTAX_CHECK/v1" }, target("policy:w", 1))
    yield* runtime.submit(learned.candidate)
    const stored = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(learned.outcomeContent)))
    expect(stored).toMatchObject({ source: "NODE_SYNTAX_CHECK/v1", reward: 0, observed: JSON.stringify(observed) })

    const fixed = join(root, "fixed-topology")
    yield* Effect.sync(() => {
      const storeEntries = readdirSync(root).filter(name => name !== "cases")
      mkdirSync(fixed, { mode: 0o700 })
      execFileSync("cp", ["-a", "--", ...storeEntries.map(name => join(root, name)), fixed], { timeout: 5000, maxBuffer: 65536 })
    })
    const cwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
    const probeScript = [
      "import assert from 'node:assert/strict';",
      "import { spawnSync } from 'node:child_process';",
      "import { createHash } from 'node:crypto';",
      "import { readFileSync } from 'node:fs';",
      "import { Effect } from 'effect';",
      "import { makeCanonicalAtomV2DurableRuntimeFileLayer, CanonicalAtomV2DurableRuntime } from './dist/canonical-atom-v2-durable-runtime.js';",
      "import { NodePosixServicesLive } from './dist/effect-posix-services.js';",
      "import { readContextTopology } from './dist/semantic-context-topology-runtime.js';",
      "import { prepareSemanticContext } from './dist/semantic-context-runtime.js';",
      "import { executeContextActivation } from './dist/semantic-context-activation-runtime.js';",
      "import { contextHash } from './dist/semantic-context-domain.js';",
      "const input = JSON.parse(process.argv[1]);",
      "const digest = bytes => createHash('sha256').update(bytes).digest('hex');",
      "const rows = await Effect.runPromise(Effect.gen(function* () {",
      "  const runtime = yield* CanonicalAtomV2DurableRuntime;",
      "  return yield* Effect.forEach(input.files, file => Effect.gen(function* () {",
      "    const source = readFileSync(file), sourceSha256 = digest(source);",
      "    const event = JSON.stringify({ exception: 0, sourceSha256 });",
      "    const opened = input.topologyKey ? yield* readContextTopology(runtime, input.topologyKey, event) :",
      "      { plan: yield* prepareSemanticContext(runtime, { ...input.spec, event }), policyKey: input.policyKey };",
      "    const pick = opened.plan.spec.candidates[0];",
      "    const required = [...new Set([...opened.plan.spec.mandatoryRelationUids, ...pick.relationUids])];",
      "    const guard = { contract: 'hswm-finite-execution-guard/v1', rules: required.map(uid => {",
      "      const binding = opened.plan.bindings.find(candidate => candidate.key.atomUid === uid);",
      "      assert.ok(binding); return { relationKey: binding.key,",
      "        inputs: [{ variable: 'e', eventField: 'exception' }], outputVariable: 'x' };",
      "    }) };",
      "    let sentBytes = 0;",
      "    const executed = yield* executeContextActivation(runtime, opened.plan, { policyKey: opened.policyKey, mode: 'EXPLOIT',",
      "      features: { encoderRevision: 'fixture/v1', eventSha256: contextHash(event), values: [1] } },",
      "      { base_url: 'https://fixture.invalid/v1', model: 'SCRIPTED_NODE_OBSERVATION', max_tokens: 32 },",
      "      { postJson: request => Effect.sync(() => { sentBytes = request.body.byteLength; return Buffer.from(JSON.stringify({",
      "        choices: [{ message: { content: JSON.stringify({ prediction: '1', uncertainty: 'SCRIPTED_FORECAST' }) } }] })); }) },",
      "      'finite_table_tail', guard);",
      "    assert.equal(executed.selection.candidateId, 'a');",
      "    assert.equal(executed.trace.verification.status, 'SATISFIED');",
      "    const check = spawnSync(process.execPath, ['--check', file], { env: {}, timeout: 3000, encoding: 'utf8' });",
      "    assert.equal(check.error, undefined); assert.equal(check.signal, null);",
      "    assert.ok(check.status === 0 || check.status === 1);",
      "    assert.ok(readFileSync(file).equals(source));",
      "    return { sourceSha256, exit: check.status, bytes: sentBytes, revision: opened.policyKey.revisionId,",
      "      relations: executed.assembly.payload.frames.map(frame => frame.relation.key.atomUid) };",
      "  }));",
      "}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(input.root, 'loop-test',",
      "  new TextEncoder().encode(JSON.stringify(input.schema)))), Effect.provide(NodePosixServicesLive)));",
      "console.log(JSON.stringify(rows));"
    ].join("\n")
    type Probe = readonly { sourceSha256: string; exit: number; bytes: number; revision: number; relations: readonly string[] }[]
    const probe = (journal: string, topologyKey: ReturnType<typeof key> | null) => Effect.try(() =>
      JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", probeScript, JSON.stringify({
        root: journal, schema, spec, policyKey: learned.policyKey, topologyKey, files: heldout
      })], { cwd, encoding: "utf8", timeout: 30000, maxBuffer: 65536 })) as Probe)
    const fixedRows = yield* probe(fixed, null)
    expect(fixedRows.map(row => row.exit)).toEqual([0, 1])
    expect(fixedRows.every(row => row.revision === 1)).toBe(true)

    plan = yield* prepareSemanticContext(runtime, beforeSpec)
    const basis = { policyKey: learned.policyKey, feedbackContent: learned.outcomeContent, partition: "TRAIN", minimumObservations: 1 }
    const proposals = yield* proposeContextRetirements(runtime, plan, basis, 8)
    const selected = proposals.candidates.find(candidate => candidate.candidateId === "a" && candidate.uid === "rule:duplicate")
    expect(selected?.status).toBe("CANDIDATE")
    expect(selected?.after).toEqual(reducedSpec)
    const retirement = yield* prepareContextTopologyChange(runtime, plan, { operation: "RETIRE", afterSpec: reducedSpec,
      policyKey: learned.policyKey, basis, priorTopologyKey: null, topologyTarget: target("policy:topology"), activationTarget: target("policy:w", 2) })
    yield* runtime.submit(retirement.candidate)
    const retiredRows = yield* probe(root, retirement.topologyKey)
    expect(retiredRows.map(row => [row.sourceSha256, row.exit])).toEqual(fixedRows.map(row => [row.sourceSha256, row.exit]))
    expect(retiredRows.every((row, index) => row.revision === 2 && row.bytes < fixedRows[index]!.bytes)).toBe(true)
    expect(retiredRows.map(row => row.relations)).toEqual(fixedRows.map(row => row.relations.filter(uid => uid !== "rule:duplicate")))

    const reopened = yield* readContextTopology(runtime, retirement.topologyKey, event)
    const restoration = yield* prepareContextTopologyChange(runtime, reopened.plan, { operation: "RESTORE", afterSpec: beforeSpec,
      policyKey: reopened.policyKey, basis: null, priorTopologyKey: retirement.topologyKey,
      topologyTarget: target("policy:topology", 1), activationTarget: target("policy:w", 3) })
    yield* runtime.submit(restoration.candidate)
    const restoredRows = yield* probe(root, restoration.topologyKey)
    expect(restoredRows.map(row => [row.sourceSha256, row.exit, row.relations])).toEqual(
      fixedRows.map(row => [row.sourceSha256, row.exit, row.relations]))
    expect(restoredRows.every(row => row.revision === 3)).toBe(true)
    expect((yield* runtime.snapshot).canonical.atoms.filter(atom => atom.kind !== "semantic_context_policy")).toEqual(originalAtoms)
  }))), 120000)

it("satisfies the exact normalized contrast on all sixteen binary observation tables", () => {
  for (const base of [0, 1]) for (const a of [0, 1]) for (const b of [0, 1]) for (const both of [0, 1]) {
    const { allocated, whole } = allocatePairedContrast({ base, a, b, both })
    expect(allocated.a + allocated.b).toBe(whole)
    const quarterA = 2 * (allocated.a + 1), quarterB = 2 * (allocated.b + 1)
    expect(Number.isInteger(quarterA) && quarterA >= 0 && quarterA <= 4).toBe(true)
    expect(Number.isInteger(quarterB) && quarterB >= 0 && quarterB <= 4).toBe(true)
    expect(quarterA - quarterB).toBe(2 * (a - b))
  }
})

it.each(["bias", "event-fields"] as const)("admits %s paired rule credit before holdout and measures the next native activation", featureMode =>
  run(fixture((runtime, root) => Effect.gen(function* () {
    const directory = join(root, "credit-cases")
    const cohort = [
      ["TRAIN", "training", "train-a1.cjs", "export const trainA = 23;\n"],
      ["TRAIN", "training", "train-a2.cjs", "export default 5;\n"],
      ["TRAIN", "training", "train-b.cjs", "import {basename} from 'node:path';\n"],
      ["TRAIN", "training", "train-both.cjs", "import path from 'node:path';\nexport const trainBoth = 8;\n"],
      ["AUDIT", "joint", "audit-a1.cjs", "export const candidateA = 42;\n"],
      ["AUDIT", "joint", "audit-b.cjs", "import {strict as assert} from 'node:assert';\n"],
      ["AUDIT", "overlap", "audit-both.cjs", "import os from 'node:os';\nexport const candidateBoth = 3;\n"],
      ["AUDIT", "overlap", "audit-valid.mjs", "import {resolve} from 'node:path';\nexport const good = 9;\n"],
      ["AUDIT", "single", "audit-a2.cjs", "export default function example() {}\n"],
      ["AUDIT", "single", "audit-valid.cjs", "module.exports = { good: 11 };\n"],
      ["AUDIT", "outside", "audit-unrelated.mjs", "const absent = ;\n"]
    ] as const
    const bytesSha = (source: string) => createHash("sha256").update(source).digest("hex")
    const cases = cohort.map(([partition, group, id, source]) => {
      const sourceSha256 = bytesSha(source)
      const event = JSON.stringify({ sourceSha256, exportInCjs: Number(id.endsWith(".cjs") && /^\s*export\s/mu.test(source)),
        importInCjs: Number(id.endsWith(".cjs") && /^\s*import\s/mu.test(source)) })
      return { id, group, partition, source, sourceSha256, event, eventSha256: contextHash(event) }
    })
    mkdirSync(directory, { mode: 0o700 })
    for (const item of cases) writeFileSync(join(directory, item.id), item.source, { flag: "wx", mode: 0o600 })
    const { canonical } = yield* runtime.snapshot
    const original = canonical.atoms.find(atom => atom.key.atomUid === "rule:mandatory")!
    const factors = [key("rule:cjs-export-credit"), key("rule:cjs-import-credit")] as const
    const writes = yield* Effect.forEach(factors, (factor, index) => Effect.gen(function* () {
      const semanticText = JSON.stringify({ contract:"hswm-finite-semantic-program/v1",
        variables: [{ id:"x", roleOrdinal:0, values:["0","1"] }, { id:"gate", roleOrdinal:index === 0 ? 3 : 1, values:["0","1"] }],
        expressions: [{ op:"is", variable:"gate", value:"0" }, { op:"is", variable:"x", value:"0" }, { op:"or", left:0, right:1 }],
        clauses: [{ id:"cjs-syntax", expression:2 }] })
      const content = yield* runtime.stageContent(original.content.mediaType, Buffer.from(JSON.stringify({
        semanticText, disposition:"predict", uncertainty:"AUTHORED_FACTOR_INTERVENTION", exceptionRefs:["shared:exception"], trace:null, outcome:null
      })))
      return { ...original, key: factor, content, provenance: { mode:"DERIVATION" as const, sourceRef:original.key, evidenceSha256:content.sha256 } }
    }))
    yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(schemaHash, { _tag:"CommitCanonicalAtomsV2", contractVersion:"hswm-canonical-transition/v2",
      transitionId:"node-credit-factor-cohort", expectedStateRevision:canonical.revision, schemaVersion:schema.schemaVersion, actorClaim:target("x").owner,
      authorizationRef:"loop-test", scope:"loop-test", decidedAt:target("x").decidedAt, traceRef:null,
      readSet:[original.key, ...original.references.map(ref => ref.target)], writes, provenanceSha256:contextHash(factors) },
    writes.map(atom => ({ key:atom.key, payload:atom.content, envelope:unwrap(describeCanonicalAtomV2Envelope(atom)) }))))
    const learningConfig = featureMode === "bias" ? config : { ...config, encoderRevision: "fixture/paired-role-fields/v1",
      featureNames: ["bias", "exportInCjs", "importInCjs"] }
    const deployment = { ...spec, event: '{"exportInCjs":0,"importInCjs":0}', mandatoryRelationUids: [original.key.atomUid],
      candidates: [{ id:"b", summary:"Import rule", relationUids:[factors[1].atomUid] },
        { id:"a", summary:"Export rule", relationUids:[factors[0].atomUid] }] }
    let primaryPlan = yield* prepareSemanticContext(runtime, deployment)
    const basePolicy = target("policy:paired-credit")
    yield* runtime.submit((yield* prepareActivationInitialization(runtime, primaryPlan, learningConfig, basePolicy)).candidate)
    primaryPlan = yield* prepareSemanticContext(runtime, deployment)
    const neutral = yield* selectContextActivation(runtime, primaryPlan, { policyKey:basePolicy.key, mode:"EXPLOIT",
      features:yield* encodePairedActivationFeatures(learningConfig, primaryPlan.spec.event) })
    expect(neutral.candidateId).toBe("b")
    const before = (yield* runtime.snapshot).canonical
    const sealed: PairedContextCreditPlan = { stateRevision:before.revision, commonRoots:[original.key], factors,
      cases:cases.map(({ source: _source, event: _event, ...item }) => item) }
    const seal = contextHash(sealed)
    const cell = { base_url:"https://fixture.invalid/v1", model:"DETERMINISTIC_FINITE_TABLE_FORECAST", max_tokens:32 }
    const observed: PairedContextObservation[] = []
    const training: Array<typeof PairedActivationTrainingSchema.Type.cases[number]> = []
    const runCases = (active: typeof runtime, partition: "TRAIN" | "AUDIT") => Effect.gen(function* () {
      for (const [index, item] of cases.entries()) {
        if (item.partition !== partition) continue
        const checkedFile = join(directory, item.id)
        const plan = yield* prepareSemanticContext(active, yield* pairedAssessmentSpec(primaryPlan, item.event))
        const offset = index % interventionArms.length
        const caseTraces = new Map<typeof interventionArms[number], NonNullable<typeof training[number]>["traces"]["base"]>()
        for (const arm of [...interventionArms.slice(offset), ...interventionArms.slice(0, offset)]) {
          const verification = { contract:"hswm-finite-execution-guard/v1" as const, rules:interventionRoots(sealed, arm).map(root => {
            const common = root.atomUid === original.key.atomUid
            return { relationKey:root, inputs:[{ variable:common ? "e" : "gate",
              eventField:root.atomUid === factors[1].atomUid ? "importInCjs" : "exportInCjs" }], outputVariable:"x" }
          }) }
          let bodyBytes = 0
          const result = yield* executeSelectedSemanticContext(active, plan, { planSha256:plan.planSha256, status:"SELECTED", candidateId:arm }, cell,
            { postJson: wire => Effect.sync(() => {
              bodyBytes = wire.body.byteLength
              const [{ content: prompt }] = JSON.parse(Buffer.from(wire.body).toString("utf8")).messages
              const [, tableJson, marker, guardJson] = prompt.split("\n")
              expect(marker).toBe("EXPLICIT INPUT/OUTPUT BINDINGS")
              const compact: Parameters<typeof expandCompactFiniteContext>[0] = JSON.parse(tableJson)
              const decoded = unwrap(expandCompactFiniteContext(compact))
              const binding = JSON.parse(guardJson) as typeof verification
              const fields: Record<string, number> = JSON.parse(decoded.event)
              expect(decoded.event).toBe(item.event)
              expect(binding).toEqual(verification)
              const prediction = ["1","0"].find(output => compact.frames.every(({ table }, frame) => {
                const rule = binding.rules[frame]!
                const tuple = table.columns.map(({ id }) => id === rule.outputVariable ? output :
                  String(fields[rule.inputs.find(input => input.variable === id)!.eventField]))
                return table.allowedRows.some(row => row.every((value, column) => value === tuple[column]))
              }))
              expect(prediction).toBeDefined()
              return Buffer.from(JSON.stringify({ choices:[{ message:{ content:JSON.stringify({ prediction, uncertainty:"FINITE_TABLE_FIXTURE" }) } }] }))
            }) }, "finite_table_compact", verification)
          if (!result.trace || !result.trace.transport || !result.assembly || (result.trace.prediction !== "0" && result.trace.prediction !== "1")) {
            return yield* Effect.fail("Missing exact finite intervention result")
          }
          expect((yield* active.readContent(result.trace.transport.request)).byteLength).toBe(bodyBytes)
          expect(result.assembly.payload.frames.every(frame => frame.stateRevision === before.revision)).toBe(true)
          const source = readFileSync(checkedFile, "utf8")
          const run = spawnSync(process.execPath, ["--check", checkedFile], { env:{}, timeout:3000, encoding:"utf8" })
          expect(run.error).toBeUndefined()
          expect(run.signal).toBeNull()
          if (run.status !== 0 && run.status !== 1) return yield* Effect.fail("Missing actual Node syntax observation")
          if (run.status === 1) expect(run.stderr).toContain("SyntaxError")
          expect(readFileSync(checkedFile, "utf8")).toBe(source)
          expect(bytesSha(source)).toBe(item.sourceSha256)
          observed.push({ caseId:item.id, arm, stateRevision:plan.stateRevision, sourceSha256:bytesSha(source), eventSha256:contextHash(result.assembly.payload.event),
            roots:result.assembly.payload.frames.map(frame => frame.relation.key), traceSha256:result.trace.traceContent.sha256,
            prediction:result.trace.prediction, exit:run.status, bodyBytes })
          caseTraces.set(arm, result.trace.traceContent)
        }
        if (partition === "TRAIN") {
          const exit = observed.find(row => row.caseId === item.id)!.exit
          expect(observed.filter(row => row.caseId === item.id).every(row => row.exit === exit)).toBe(true)
          const output = exit === 0 ? "1" : "0"
          const receipt = yield* active.stageContent("application/json", Buffer.from(JSON.stringify({
            contract:"hswm-finite-output-measurement/v1", eventSha256:item.eventSha256, output, exit,
            sourceSha256:item.sourceSha256, engine:process.version
          })))
          training.push({ event:item.event, observation:{ contract:"hswm-finite-output-observation/v1", eventSha256:item.eventSha256, output, receipt },
            traces:{ base:caseTraces.get("base")!, a:caseTraces.get("a")!, b:caseTraces.get("b")!, both:caseTraces.get("both")! } })
        }
      }
    })
    yield* runCases(runtime, "TRAIN")
    expect(observed).toHaveLength(16)
    expect((yield* runtime.snapshot).canonical).toEqual(before)
    const control = join(root, "credit-controls")
    const entries = readdirSync(root).filter(name => name !== "credit-cases")
    mkdirSync(control, { mode:0o700 })
    execFileSync("cp", ["-a","--",...entries.map(name => join(root,name)),control], { timeout:5000,maxBuffer:65536 })
    const trainingInput = { contract:"hswm-paired-activation-training/v1", policyKey:basePolicy.key, partition:"TRAIN", cases:training }
    const learnedTarget = target("policy:paired-credit", 1)
    const forged = { ...training[0]!, observation:{ ...training[0]!.observation, output:"1" } }
    const changed = yield* Effect.either(preparePairedActivationLearning(runtime, primaryPlan, { ...trainingInput, cases:[forged] }, learnedTarget))
    expect(Either.isLeft(changed) && "detail" in changed.left && changed.left.detail).toContain("disagrees with its outcome receipt")
    const reusing = { ...training[0]!, traces:{ ...training[0]!.traces, b:training[0]!.traces.a } }
    expect(Either.isLeft(yield* Effect.either(preparePairedActivationLearning(runtime, primaryPlan, { ...trainingInput, cases:[reusing] }, learnedTarget)))).toBe(true)
    const learned = yield* preparePairedActivationLearning(runtime, primaryPlan, trainingInput, learnedTarget)
    const expectedArms = featureMode === "bias" ? [
      { candidateId:"b", observations:4, a:[[5]], b:[2.75] }, { candidateId:"a", observations:4, a:[[5]], b:[3.25] }
    ] : [
      { candidateId:"b", observations:4, a:[[5,3,2],[3,4,1],[2,1,3]], b:[2.75,1.75,1.75] },
      { candidateId:"a", observations:4, a:[[5,3,2],[3,4,1],[2,1,3]], b:[3.25,2.75,1.25] }
    ]
    expect(learned.policy.arms).toEqual(expectedArms)
    let standalone = yield* initializeActivation(primaryPlan, learningConfig)
    for (const item of cases.filter(item => item.partition === "TRAIN")) {
      const features = yield* encodePairedActivationFeatures(learningConfig, item.event)
      const a = observed.find(row => row.caseId === item.id && row.arm === "a")!
      const b = observed.find(row => row.caseId === item.id && row.arm === "b")!
      const aSuccess = Number((a.prediction === "1") === (a.exit === 0))
      const bSuccess = Number((b.prediction === "1") === (b.exit === 0))
      const digest = contextHash({ eventSha256:item.eventSha256, aTrace:a.traceSha256, bTrace:b.traceSha256 })
      standalone = yield* updateActivation(standalone, "a", features, aSuccess, digest)
      standalone = yield* updateActivation(standalone, "b", features, bSuccess, digest)
    }
    expect(standalone.arms.map(({ a }) => a)).toEqual(learned.policy.arms.map(({ a }) => a))
    const cwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
    const viaCli = yield* Effect.try(() => JSON.parse(execFileSync(join(cwd, "bin/hswm-activation"), [], {
      cwd, encoding:"utf8", timeout:30000, maxBuffer:65536, input:JSON.stringify({ contract:"hswm-context-activation-cli/v1",
        action:"learn-paired-credit", durableRoot:root, journalLineageId:"loop-test", schema, spec:deployment,
        expectedPlanSha256:primaryPlan.planSha256, training:trainingInput, target:learnedTarget })
    })))
    expect(viaCli).toEqual(learned)
    expect((yield* runtime.snapshot).canonical).toEqual(before)
    const denied = { ...learned.candidate, command:{ ...learned.candidate.command, authorizationRef:"unlisted" } }
    expect(Either.isLeft(yield* Effect.either(runtime.submit(denied)))).toBe(true)
    yield* runtime.submit(learned.candidate)
    expect(Either.isLeft(yield* Effect.either(runtime.submit(learned.candidate)))).toBe(true)
    const current = yield* prepareSemanticContext(runtime, deployment)
    const replay = yield* Effect.either(preparePairedActivationLearning(runtime, current,
      { ...trainingInput, policyKey:learned.policyKey }, target("policy:paired-credit", 2)))
    expect(Either.isLeft(replay) && "detail" in replay.left && replay.left.detail).toContain("fresh activation policy")

    const script = `
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Effect } from 'effect';
import { makeCanonicalAtomV2DurableRuntimeFileLayer, CanonicalAtomV2DurableRuntime } from './dist/canonical-atom-v2-durable-runtime.js';
import { NodePosixServicesLive } from './dist/effect-posix-services.js';
import { prepareSemanticContext } from './dist/semantic-context-runtime.js';
import { executeContextActivation, selectContextActivation, readActivationPolicy } from './dist/semantic-context-activation-runtime.js';
import { expandCompactFiniteContext } from './dist/semantic-context-finite-presentation-domain.js';
import { encodePairedActivationFeatures } from './dist/semantic-context-activation-domain.js';
const input = JSON.parse(process.argv[1]);
const result = await Effect.runPromise(Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  return yield* Effect.forEach(input.cases, item => Effect.gen(function* () {
    const plan = yield* prepareSemanticContext(runtime, { ...input.deployment, event:item.event });
    const policy = yield* readActivationPolicy(runtime, plan, input.policyKey);
    const decision = { policyKey:input.policyKey, mode:'EXPLOIT', features:yield* encodePairedActivationFeatures(policy.policy.config,item.event) };
    const selected = yield* selectContextActivation(runtime, plan, decision);
    assert.ok(selected.candidateId==='a' || selected.candidateId==='b');
    const factor = selected.candidateId==='a' ? input.factors[0] : input.factors[1];
    const field = selected.candidateId==='a' ? 'exportInCjs' : 'importInCjs';
    const verification = { contract:'hswm-finite-execution-guard/v1', rules:[
      { relationKey:input.common, inputs:[{variable:'e',eventField:'exportInCjs'}], outputVariable:'x' },
      { relationKey:factor, inputs:[{variable:'gate',eventField:field}], outputVariable:'x' }
    ] };
    const executed = yield* executeContextActivation(runtime, plan, decision, input.cell, {postJson:wire=>Effect.sync(()=>{
      const [,data,,guardJson] = JSON.parse(Buffer.from(wire.body).toString('utf8')).messages[0].content.split('\\n');
      const compact = JSON.parse(data), guard = JSON.parse(guardJson);
      const decoded = expandCompactFiniteContext(compact); assert.equal(decoded._tag,'Right');
      const fields = JSON.parse(decoded.right.event); assert.deepEqual(guard,verification);
      const prediction = ['1','0'].find(out => compact.frames.every(({table},i)=> {
        const rule = guard.rules[i];
        const tuple = table.columns.map(({id})=>id===rule.outputVariable ? out : String(fields[rule.inputs.find(binding=>binding.variable===id).eventField]));
        return table.allowedRows.some(row=>row.every((value,col)=>value===tuple[col]));
      }));
      assert.notEqual(prediction,undefined);
      return Buffer.from(JSON.stringify({choices:[{message:{content:JSON.stringify({prediction,uncertainty:'FINITE_TABLE_FIXTURE'})}}]}));
    })}, 'finite_table_compact', verification);
    const file = readFileSync(item.path);
    assert.equal(createHash('sha256').update(file).digest('hex'), item.sourceSha256);
    const check = spawnSync(process.execPath,['--check',item.path],{env:{},timeout:3000,encoding:'utf8'});
    assert.equal(check.error,undefined); assert.equal(check.signal,null); assert.ok(check.status===0 || check.status===1);
    assert.ok(readFileSync(item.path).equals(file));
    return { id:item.id, prediction:executed.trace.prediction, exit:check.status, chosen:executed.selection.candidateId,
      policyRevision:policy.atom.key.revisionId, evidence:policy.policy.pairedCreditEvidence,
      trace:executed.trace.traceContent };
  }));
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(input.root, 'loop-test', Buffer.from(JSON.stringify(input.schema)))),Effect.provide(NodePosixServicesLive)));
console.log(JSON.stringify(result));`
    const auditCases = cases.filter(item => item.partition === "AUDIT")
      .map(({ source: _source, ...item }) => ({ ...item, path:join(directory, item.id) }))
    const nextRows: Array<{ id:string; prediction:string; exit:number; chosen:string; policyRevision:number;
      evidence:typeof learned.pairedCreditEvidence; trace:typeof training[number]["traces"]["a"] }> =
      yield* Effect.try(() => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script, JSON.stringify({
      root, schema, deployment, policyKey:learned.policyKey, common:original.key, factors, cell, cases:auditCases
    })], { cwd, encoding:"utf8", timeout:30000,maxBuffer:65536 })))
    expect(nextRows).toHaveLength(7)
    expect(nextRows.every(row => row.policyRevision === 1 && row.evidence.sha256 === learned.pairedCreditEvidence.sha256)).toBe(true)
    expect(nextRows.filter(row => (row.prediction === "1") === (row.exit === 0))).toHaveLength(featureMode === "bias" ? 5 : 6)
    const creditRankingChecks = []
    for (const item of auditCases) {
      const plan = yield* prepareSemanticContext(runtime, { ...deployment, event:item.event })
      const features = yield* encodePairedActivationFeatures(learningConfig, item.event)
      for (const mode of ["EXPLOIT", "EXPLORE"] as const) {
        const coupled = yield* selectContextActivation(runtime, plan, { policyKey:learned.policyKey, features, mode })
        const raw = yield* chooseActivation(plan, standalone, features, mode)
        expect(coupled.candidateId).toBe(raw.candidateId)
        if (mode === "EXPLOIT") expect(coupled.candidateId).toBe(nextRows.find(row => row.id === item.id)?.chosen)
        const gap = (scores: typeof raw.scores) =>
          scores.find(arm => arm.candidateId === "a")!.score - scores.find(arm => arm.candidateId === "b")!.score
        const pairedGap = gap(coupled.scores), standaloneGap = gap(raw.scores)
        expect(pairedGap).toBeCloseTo(standaloneGap / 2, 12)
        creditRankingChecks.push({ id:item.id, mode, selected:raw.candidateId, pairedGap, standaloneGap })
      }
    }
    expect(creditRankingChecks).toHaveLength(14)
    if (featureMode === "bias") expect(nextRows.every(row => row.chosen === "a")).toBe(true)
    else {
      expect(nextRows.find(row => row.id === "audit-b.cjs")?.chosen).toBe("b")
      expect(nextRows.find(row => row.id === "audit-a1.cjs")?.chosen).toBe("a")
      const bEvent = auditCases.find(item => item.id === "audit-b.cjs")!.event
      const bPlan = yield* prepareSemanticContext(runtime, { ...deployment, event:bEvent })
      const correctFeatures = yield* encodePairedActivationFeatures(learningConfig, bEvent)
      const forged = yield* Effect.either(selectContextActivation(runtime, bPlan, {
        policyKey:learned.policyKey, mode:"EXPLOIT", features:{ ...correctFeatures, values:[1,0,0] }
      }))
      expect(Either.isLeft(forged) && "detail" in forged.left && forged.left.detail).toContain("features differ")
    }
    const followup = yield* prepareSemanticContext(runtime, { ...deployment, event:auditCases[0]!.event })
    const mixed = yield* Effect.either(prepareActivationLearning(runtime, followup,
      { traceContent:nextRows[0]!.trace, reward:1, observed:"measured trial", source:"ordinary-reward-control" }, target("policy:paired-credit", 2)))
    expect(Either.isLeft(mixed) && "detail" in mixed.left && mixed.left.detail).toContain("cannot update a paired-credit objective")
    yield* Effect.gen(function* () {
      const baseline = yield* CanonicalAtomV2DurableRuntime
      yield* runCases(baseline, "AUDIT")
      expect((yield* baseline.snapshot).canonical).toEqual(before)
    }).pipe(Effect.provide(layer(control)))
    expect(assessPairedContextCredit(sealed, seal, observed.slice(1))).toEqual({ status:"INCOMPLETE", expected:44, pending:1 })
    expect(() => assessPairedContextCredit(sealed, seal, [...observed, observed[0]!])).toThrow("repeated case/arm")
    const first = observed[0]!, wrong = { ...first, roots:[...first.roots, factors[0]] }
    expect(() => assessPairedContextCredit(sealed, seal, [wrong, ...observed.slice(1)])).toThrow("frozen source or scope")
    const reused = { ...observed[1]!, traceSha256: first.traceSha256 }
    expect(() => assessPairedContextCredit(sealed, seal, [first, reused, ...observed.slice(2)])).toThrow("trace reused")
    const score = assessPairedContextCredit(sealed, seal, observed)
    if (score.status !== "PAIRED_OUTCOMES_ACCOUNTED") return yield* Effect.fail("Incomplete paired results")
    expect(score.audit.correctFiles).toMatchObject({ values:{ base:2, a:5, b:4, both:6 },
      isolated:{ a:3, b:2 }, interaction:-1, whole:4, allocated:{ a:2.5, b:1.5 } })
    expect(score.audit.byGroup.find(group => group.group === "joint")).toMatchObject({ values:{ base:0, a:0, b:0, both:1 }, interaction:1 })
    expect(score.audit.byGroup.find(group => group.group === "overlap")).toMatchObject({ values:{ base:0, a:1, b:1, both:1 }, interaction:-1 })
    expect(score.audit.completeGroups).toMatchObject({ values:{ base:0, a:2, b:1, both:3 }, interaction:0 })
    expect(score.oneRuleBudget).toMatchObject({ selected:"a", correctFiles:5, shuffled:"b", shuffledCorrectFiles:4, uniformExpectedCorrectFiles:4.5 })
  }))), 120000)

it("learns the stronger two-rule coalition from all eight matched interventions", () =>
  run(fixture((runtime, root) => Effect.gen(function* () {
    const directory = join(root, "coalition-files")
    const compareContext = process.env["HSWM_COALITION_COMPARE_CONTEXT"] === "1"
    const scaledUpper = process.env["HSWM_COALITION_SCALED_UPPER"] === "1"
    if (scaledUpper) expect(compareContext).toBe(true)
    const importTraining = [
      ["train-import-default.cjs", "import assert from 'node:assert/strict';\nvoid assert;\n"],
      ["train-import-named.cjs", "import { Readable } from 'node:stream';\nvoid Readable;\n"],
      ["train-import-side-effect.cjs", "import 'node:events';\n"],
      ["train-import-dynamic.cjs", "import ('node:os');\n"],
    ] as const
    const train = [
      ["train-overlap-1.cjs", "import os from 'node:os';\nexport const first = 1;\n"],
      ["train-overlap-2.cjs", "export const second = 2;\nimport path from 'node:path';\n"],
      ["train-overlap-3.cjs", "import { readFileSync } from 'node:fs';\nexport default 3;\n"],
      ["train-export.cjs", "export const single = 4;\n"],
      ["train-return-1.mjs", "return 5;\n"],
      ["train-return-2.mjs", "return true;\n"],
      ["train-valid.cjs", "module.exports = 6;\n"],
      ["train-other.mjs", "const missing = ;\n"]
    ] as const
    const holdout = [
      ["audit-overlap-1.cjs", "import os from 'node:os';\nexport const fresh = 7;\n"],
      ["audit-overlap-2.cjs", "export default false;\nimport { resolve } from 'node:path';\n"],
      ["audit-export.cjs", "export function signal() { return 8; }\n"],
      ["audit-import.cjs", "import { strict } from 'node:assert';\n"],
      ["audit-return-1.mjs", "return 9;\n"],
      ["audit-return-2.mjs", "return 'heldout';\n"],
      ["audit-valid.mjs", "export const good = 10;\n"],
      ["audit-other.mjs", "const absent = ;\n"]
    ] as const
    const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex")
    const inputs = (rows: readonly (readonly [string, string])[]) => rows.map(([id, source]) => {
      const sha256 = digest(source), cjs = id.endsWith(".cjs")
      return { id, source, sha256, path: join(directory, id), event: JSON.stringify({ sourceSha256: sha256,
        exportInCjs: Number(cjs && /^\s*export\s/mu.test(source)),
        importInCjs: Number(cjs && /^\s*import\s/mu.test(source)),
        returnInEsm: Number(!cjs && /^\s*return\s/mu.test(source)) }) }
    })
    const trainingFiles = inputs(compareContext ? [...train, ...importTraining] : train)
    const auditFiles = inputs(holdout)
    const manifestPath = process.env["HSWM_COALITION_FRESH_MANIFEST"]
    const manifestPin = process.env["HSWM_COALITION_FRESH_SHA256"]
    expect(Boolean(manifestPath)).toBe(Boolean(manifestPin))
    if (compareContext) expect(Boolean(manifestPin)).toBe(true)
    type FrozenCase = { path: string; sourceSha256: string; gitBlobSha1: string; bytes: number;
      group: "cjs-import" | "cjs-export" | "esm-return" | "esm-no-return"; goal: "CJS" | "ESM";
      variant?: "active" | "template"; partition?: "TRAIN" | "AUDIT"; origin?: { sourceSha256: string } }
    let freshCases: readonly FrozenCase[] = []
    let exportTemplate = false
    let naturalTemplate = false
    const freshSources: Array<readonly [string, string]> = []
    if (manifestPath && manifestPin) {
      const raw = readFileSync(manifestPath)
      expect(digest(raw)).toBe(manifestPin)
      const manifest = JSON.parse(raw.toString("utf8")) as { contract: string; cases: FrozenCase[]; intervention?: string }
      expect(manifest.contract).toBe("hswm-coalition-test262-holdout/v1")
      expect([undefined, "export-template", "natural-export-template"]).toContain(manifest.intervention)
      naturalTemplate = manifest.intervention === "natural-export-template"
      exportTemplate = manifest.intervention === "export-template" || naturalTemplate
      if (exportTemplate) expect(scaledUpper).toBe(true)
      freshCases = manifest.cases
      expect(freshCases.length).toBeGreaterThanOrEqual(8)
      expect(freshCases.length).toBeLessThanOrEqual(24)
      const directory = dirname(manifestPath)
      for (const [index, source] of freshCases.entries()) {
        expect(source.sourceSha256).toMatch(/^[a-f0-9]{64}$/u)
        const bytes = readFileSync(join(directory, source.sourceSha256 + ".js"))
        expect(bytes.length).toBe(source.bytes)
        expect(digest(bytes)).toBe(source.sourceSha256)
        expect(createHash("sha1").update("blob " + bytes.length + "\x00").update(bytes).digest("hex")).toBe(source.gitBlobSha1)
        const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
        expect(Buffer.from(text)).toEqual(bytes)
        freshSources.push(["sealed-" + index + (source.goal === "CJS" ? ".cjs" : ".mjs"), text])
      }
    }
    const freshFiles = inputs(freshSources).map((file, index) => {
      if (!exportTemplate) return file
      const source = freshCases[index]!
      const withinTemplate = exportCueInsideTemplate(file.source)
      if (!naturalTemplate || source.partition === "TRAIN") expect(withinTemplate).toBe(source.variant === "template")
      return { ...file, event: JSON.stringify({ ...JSON.parse(file.event), exportInsideTemplate: Number(withinTemplate) }) }
    })
    const allSources = [...trainingFiles, ...auditFiles, ...freshFiles]
    expect(new Set(allSources.map(file => file.sha256)).size).toBe(allSources.length)
    for (const [index, file] of freshFiles.entries()) {
      const source = freshCases[index]!
      const features = JSON.parse(file.event)
      expect([features.importInCjs, features.exportInCjs, features.returnInEsm]).toEqual({
        "cjs-import": [1,0,0], "cjs-export": [0,1,0], "esm-return": [0,0,1], "esm-no-return": [0,0,0],
      }[source.group])
    }
    mkdirSync(directory, { mode: 0o700 })
    for (const file of allSources) writeFileSync(file.path, file.source, { flag: "wx", mode: 0o600 })
    const { canonical } = yield* runtime.snapshot
    const common = canonical.atoms.find(atom => atom.key.atomUid === "rule:mandatory")!
    const factorKeys = ["a", "b", "c"].map(id => key("rule:coalition:" + id))
    const gates = ["exportInCjs", "importInCjs", "returnInEsm"]
    const factors = yield* Effect.forEach(factorKeys, (address, index) => Effect.gen(function* () {
      const semanticText = JSON.stringify({ contract: "hswm-finite-semantic-program/v1",
        variables: [{ id: "x", roleOrdinal: 0, values: ["0", "1"] },
          { id: "gate", roleOrdinal: index + 1, values: ["0", "1"] }],
        expressions: [{ op: "is", variable: "gate", value: "0" },
          { op: "is", variable: "x", value: "0" }, { op: "or", left: 0, right: 1 }],
        clauses: [{ id: "syntax-condition", expression: 2 }] })
      const content = yield* runtime.stageContent(common.content.mediaType, Buffer.from(JSON.stringify({ semanticText,
        disposition: "predict", uncertainty: "AUTHORED_SYNTAX_CONDITION", exceptionRefs: ["shared:exception"], trace: null, outcome: null })))
      return { ...common, key: address, content, provenance: { mode: "DERIVATION" as const, sourceRef: common.key, evidenceSha256: content.sha256 } }
    }))
    yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(schemaHash, {
      _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2", transitionId: "node-coalition-factors",
      expectedStateRevision: canonical.revision, schemaVersion: schema.schemaVersion, actorClaim: target("x").owner,
      authorizationRef: "loop-test", scope: "loop-test", decidedAt: target("x").decidedAt, traceRef: null,
      readSet: [common.key, ...common.references.map(ref => ref.target)], writes: factors, provenanceSha256: contextHash(factorKeys)
    }, factors.map(atom => ({ key: atom.key, payload: atom.content, envelope: unwrap(describeCanonicalAtomV2Envelope(atom)) }))))
    const deploy = { ...spec, event: "two-rule budget", mandatoryRelationUids: [common.key.atomUid], candidates: [
      { id: "ab", summary: "Export and import", relationUids: factorKeys.slice(0, 2).map(key => key.atomUid) },
      { id: "ac", summary: "Export and return", relationUids: [factorKeys[0]!.atomUid, factorKeys[2]!.atomUid] },
      { id: "bc", summary: "Import and return", relationUids: factorKeys.slice(1).map(key => key.atomUid) }
    ] }
    const initial = yield* prepareSemanticContext(runtime, deploy)
    const base = target("policy:coalition-outcomes")
    yield* runtime.submit((yield* prepareActivationInitialization(runtime, initial, config, base)).candidate)
    const contextBase = target("policy:coalition-context")
    const contextConfig = { ...config, encoderRevision: "fixture/coalition-node-context/v1", featureNames: ["bias", ...gates] }
    if (compareContext) {
      const initialized = yield* prepareSemanticContext(runtime, deploy)
      yield* runtime.submit((yield* prepareActivationInitialization(runtime, initialized, contextConfig, contextBase)).candidate)
    }
    const current = yield* prepareSemanticContext(runtime, deploy)
    const bad = { ...current, spec: { ...current.spec, candidates: current.spec.candidates.slice(1) } }
    expect(Either.isLeft(coalitionAssessmentSpec(bad, "{}"))).toBe(true)
    const caseRecords: Array<typeof CoalitionActivationTrainingSchema.Type.cases[number]> = []
    const cell = { base_url: "https://fixture.invalid/v1", model: "FINITE_TABLE_COALITION_FORECAST", max_tokens: 32 }
    const frozen = (yield* runtime.snapshot).canonical
    for (const [index, file] of trainingFiles.entries()) {
      const plan = yield* prepareSemanticContext(runtime, yield* coalitionAssessmentSpec(current, file.event))
      const traces = new Map<typeof coalitionAssessmentArms[number], typeof caseRecords[number]["traces"]["a"]>()
      const offset = index % coalitionAssessmentArms.length
      for (const arm of [...coalitionAssessmentArms.slice(offset), ...coalitionAssessmentArms.slice(0, offset)]) {
        const roots = plan.spec.candidates.find(candidate => candidate.id === arm)!.relationUids
        const verification = { contract: "hswm-finite-execution-guard/v1", rules: roots.map(uid => {
          const position = factorKeys.findIndex(key => key.atomUid === uid)
          return { relationKey: position < 0 ? common.key : factorKeys[position]!, inputs: [
            { variable: position < 0 ? "e" : "gate", eventField: position < 0 ? gates[0]! : gates[position]! }], outputVariable: "x" }
        }) }
        const result = yield* executeSelectedSemanticContext(runtime, plan,
          { planSha256: plan.planSha256, status: "SELECTED", candidateId: arm }, cell, { postJson: wire => Effect.sync(() => {
            const [, data, marker, guard] = JSON.parse(Buffer.from(wire.body).toString("utf8")).messages[0].content.split("\n")
            expect(marker).toBe("EXPLICIT INPUT/OUTPUT BINDINGS")
            expect(JSON.parse(guard)).toEqual(verification)
            const compact: Parameters<typeof expandCompactFiniteContext>[0] = JSON.parse(data)
            const payload = unwrap(expandCompactFiniteContext(compact))
            const event: Record<string, number> = JSON.parse(payload.event)
            const prediction = ["1", "0"].find(output => compact.frames.every(({ table }, i) => {
              const rule = verification.rules[i]!
              const tuple = table.columns.map(({ id }) => id === rule.outputVariable ? output :
                String(event[rule.inputs.find(item => item.variable === id)!.eventField]))
              return table.allowedRows.some(row => row.every((value, column) => value === tuple[column]))
            }))
            return Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: "COALITION_FIXTURE" }) } }] }))
          }) }, "finite_table_compact", verification)
        if (!result.trace) return yield* Effect.fail("Missing intervention trace")
        expect(result.assembly?.payload.frames.map(frame => frame.relation.key.atomUid)).toEqual(roots)
        traces.set(arm, result.trace.traceContent)
      }
      // The oracle runs after the eight blind forecasts and sees the same immutable file.
      const checked = spawnSync(process.execPath, ["--check", file.path], { env: {}, timeout: 3000, encoding: "utf8" })
      expect(checked.error).toBeUndefined()
      expect(checked.signal).toBeNull()
      if (checked.status !== 0 && checked.status !== 1) return yield* Effect.fail("Missing Node TRAIN exit")
      expect(digest(readFileSync(file.path))).toBe(file.sha256)
      const output = checked.status === 0 ? "1" : "0", eventSha256 = contextHash(file.event)
      const receipt = yield* runtime.stageContent("application/json", Buffer.from(JSON.stringify({
        contract: "hswm-finite-output-measurement/v1", eventSha256, output, exit: checked.status, sourceSha256: file.sha256
      })))
      caseRecords.push({ event: file.event, observation: { contract: "hswm-finite-output-observation/v1", eventSha256, output, receipt },
        traces: { base: traces.get("base")!, a: traces.get("a")!, b: traces.get("b")!, c: traces.get("c")!,
          ab: traces.get("ab")!, ac: traces.get("ac")!, bc: traces.get("bc")!, abc: traces.get("abc")! } })
    }
    expect((yield* runtime.snapshot).canonical).toEqual(frozen)
    const control = join(root, "coalition-control")
    const rewardControls = join(root, "coalition-reward-controls")
    const children = readdirSync(root).filter(name => name !== "coalition-files")
    for (const directory of [control, rewardControls]) {
      mkdirSync(directory, { mode: 0o700 })
      execFileSync("cp", ["-a", "--", ...children.map(name => join(root, name)), directory], { timeout: 5000, maxBuffer: 65536 })
    }
    const training = { contract: "hswm-coalition-activation-training/v1", policyKey: base.key, partition: "TRAIN", cases: caseRecords }
    const successor = target("policy:coalition-outcomes", 1)
    const wrong = { ...caseRecords[0]!, traces: { ...caseRecords[0]!.traces, ac: caseRecords[0]!.traces.ab } }
    expect(Either.isLeft(yield* Effect.either(prepareCoalitionActivationLearning(runtime, current, { ...training, cases: [wrong] }, successor)))).toBe(true)
    const originalCase = caseRecords[0]!
    const abTrace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(originalCase.traces.ab))) as { executionId: string }
    const acTrace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(originalCase.traces.ac))) as {
      executionId: string; requestContent: CanonicalAtomV2["content"]
    }
    expect(abTrace.executionId).not.toBe(acTrace.executionId)
    const acRequest = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(acTrace.requestContent)))
    // Keep the second intervention's request, role bindings and observed answer.
    // Give both stored receipts the same execution identity.
    const aliasedRequest = yield* runtime.stageContent(acTrace.requestContent.mediaType,
      Buffer.from(JSON.stringify({ ...acRequest, executionId: abTrace.executionId })))
    const aliasedTrace = yield* runtime.stageContent(originalCase.traces.ac.mediaType,
      Buffer.from(JSON.stringify({ ...acTrace, executionId: abTrace.executionId, requestContent: aliasedRequest })))
    expect(aliasedTrace.sha256).not.toBe(originalCase.traces.ab.sha256)
    expect(aliasedTrace.sha256).not.toBe(originalCase.traces.ac.sha256)
    const aliased = { ...originalCase, traces: { ...originalCase.traces, ac: aliasedTrace } }
    const duplicateExecution = yield* Effect.either(prepareCoalitionActivationLearning(runtime, current,
      { ...training, cases: [aliased] }, successor))
    expect(duplicateExecution).toMatchObject({ _tag: "Left", left: {
      code: "ACTIVATION_BINDING_INVALID", detail: "Matched training reused an execution identity"
    } })
    expect((yield* runtime.snapshot).canonical).toEqual(frozen)
    const learned = yield* prepareCoalitionActivationLearning(runtime, current, training, successor)
    expect(learned.policy.arms.every(arm => arm.observations === trainingFiles.length)).toBe(true)
    if (!compareContext) expect(learned.policy.arms.map(arm => [arm.candidateId, arm.observations, arm.b[0]]))
      .toEqual([["ab",8,5],["ac",8,7],["bc",8,6]])
    const receipt = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(learned.coalitionOutcomeEvidence)))
    expect(receipt.creditBasis).toEqual({ trainingSha256: contextHash(receipt.training), factorKeys })
    const observedRows = receipt.measured as Array<{ values: Record<typeof coalitionAssessmentArms[number], number>;
      interactions: Record<"ab" | "ac" | "bc" | "abc", number>;
      credit: Either.Either.Right<ReturnType<typeof rollupCredit>>; features: ActivationFeatures }>
    for (const row of observedRows) {
      const { base, a, b, c, abc } = row.values
      const { ab, ac, bc, abc: thirdOrder } = row.interactions
      expect(base + (a - base) + (b - base) + (c - base) + ab + ac + bc + thirdOrder).toBe(abc)
      expect(row.credit.pairScores).toEqual({ ab: row.values.ab, ac: row.values.ac, bc: row.values.bc })
      expect(row.credit.direct.mergedTotal).toBe(abc - base)
      expect(Object.values(row.credit.nested).map(view => view.mergedTotal)).toEqual([abc - base, abc - base, abc - base])
    }
    const scopedTerms = observedRows.flatMap(row => row.credit.terms.map(term => term.id))
    expect(scopedTerms).toHaveLength(trainingFiles.length * 7)
    expect(new Set(scopedTerms).size).toBe(scopedTerms.length)
    const directTotal = observedRows.reduce((total, row) => total + row.credit.direct.mergedTotal, 0)
    const beforeMerge = observedRows.reduce((total, row) => total + row.credit.direct.totalWithoutMerge, 0)
    const totals = Object.fromEntries(coalitionAssessmentArms.map(arm => [arm, observedRows.reduce((n,row)=>n+row.values[arm],0)]))
    if (!compareContext) {
      expect([beforeMerge, directTotal]).toEqual([15, 6])
      expect(totals).toEqual({ base:1, a:5, b:4, c:3, ab:5, ac:7, bc:6, abc:7 })
      expect(observedRows.reduce((n,row)=>n+row.interactions.ab,0)).toBe(-3)
    }
    const additiveChoice = ["a","b","c"].sort((a,b)=>totals[b]!-totals[a]!).slice(0,2).sort().join("")
    if (!compareContext) expect(additiveChoice).toBe("ab")
    const cwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
    const cli = yield* Effect.try(() => JSON.parse(execFileSync(join(cwd, "bin/hswm-activation"), [], {
      cwd, encoding: "utf8", timeout: 35000, maxBuffer: 65536, input: JSON.stringify({
        contract: "hswm-context-activation-cli/v1", action: "learn-coalition-outcomes", durableRoot: root,
        journalLineageId: "loop-test", schema, spec: deploy, expectedPlanSha256: current.planSha256, training, target: successor
      })
    })))
    expect(cli).toEqual(learned)
    expect((yield* runtime.snapshot).canonical).toEqual(frozen)
    const denied = { ...learned.candidate, command: { ...learned.candidate.command, authorizationRef: "unlisted" } }
    expect(Either.isLeft(yield* Effect.either(runtime.submit(denied)))).toBe(true)
    yield* runtime.submit(learned.candidate)
    expect(Either.isLeft(yield* Effect.either(runtime.submit(learned.candidate)))).toBe(true)

    const contextual = compareContext ? yield* Effect.gen(function* () {
      const journal = yield* CanonicalAtomV2DurableRuntime
      expect((yield* journal.snapshot).canonical).toEqual(frozen)
      const contextPlan = yield* prepareSemanticContext(journal, deploy)
      expect(contextPlan).toEqual(current)
      const contextual = yield* prepareCoalitionActivationLearning(journal, contextPlan,
        { ...training, policyKey: contextBase.key }, target(contextBase.key.atomUid, 1))
      const stored = JSON.parse(new TextDecoder().decode(yield* journal.readContent(contextual.coalitionOutcomeEvidence)))
      expect(stored.training.cases).toEqual(receipt.training.cases)
      expect(contextual.policy.config).toEqual(contextConfig)
      expect(contextual.policy.arms.every(arm => arm.observations === trainingFiles.length)).toBe(true)
      const committed = yield* journal.submit(contextual.candidate)
      return { contextual, trainingSha256: stored.creditBasis.trainingSha256, head: committed.state.journalHead }
    }).pipe(Effect.provide(layer(rewardControls))) : null

    const orderedPairs = ["ab", "ac", "bc"] as const
    const rewardBindings = [
      { id: "swap-ac-bc", rewardsFrom: ["ab", "bc", "ac"] },
      { id: "swap-ab-ac", rewardsFrom: ["ac", "ab", "bc"] },
      { id: "rotate-left", rewardsFrom: ["ac", "bc", "ab"] },
      { id: "rotate-right", rewardsFrom: ["bc", "ab", "ac"] },
      { id: "swap-ab-bc", rewardsFrom: ["bc", "ac", "ab"] },
      { id: "common", rewardsFrom: ["abc", "abc", "abc"] },
    ] as const
    const creditReceipt = yield* runtime.readContent(learned.coalitionOutcomeEvidence)
    const preparedControls = compareContext ? null : yield* Effect.gen(function* () {
      const journal = yield* CanonicalAtomV2DurableRuntime
      const before = yield* journal.snapshot
      expect(before.canonical).toEqual(frozen)
      const startsFrom = before.canonical.atoms.find(atom => contextHash(atom.key) === contextHash(base.key))
      if (!startsFrom) return yield* Effect.fail("Missing control baseline policy")
      const measured = yield* journal.stageContent(learned.coalitionOutcomeEvidence.mediaType, creditReceipt)
      expect(measured).toEqual(learned.coalitionOutcomeEvidence)
      // Freeze all reward bindings and assessment identities before dispatching any held-out forecast.
      const preflight = yield* journal.stageContent("application/json", Buffer.from(JSON.stringify({
        contract: "hswm-test-coalition-reward-control-plan/v1", measured, orderedPairs, rewardBindings,
        holdout: [...auditFiles, ...freshFiles].map(file => ({ id: file.id, sourceSha256: file.sha256, eventSha256: contextHash(file.event) })),
        ...(manifestPin ? { publicManifestSha256: manifestPin } : {}),
        maximumRules: 2, outputLimit: cell.max_tokens
      })))
      const policies = yield* Effect.forEach(rewardBindings, condition => Effect.gen(function* () {
        const binding = yield* journal.stageContent("application/json", Buffer.from(JSON.stringify({
          contract: "hswm-test-coalition-reward-control/v1", preflight, condition
        })))
        let policy = yield* initializeActivation(current, config)
        for (const row of observedRows) for (const [index, candidate] of orderedPairs.entries()) {
          const origin = condition.rewardsFrom[index]!
          const reward = origin === "abc" ? row.values.abc : row.credit.pairScores[origin]
          policy = yield* updateActivation(policy, candidate, row.features, reward, binding.sha256)
        }
        expect(policy.arms.every(arm => arm.observations === observedRows.length)).toBe(true)
        const atom: CanonicalAtomV2 = { ...startsFrom, key: key("policy:credit-control:" + condition.id),
          content: yield* journal.stageContent(startsFrom.content.mediaType, Buffer.from(JSON.stringify(policy))),
          provenance: { mode: "DERIVATION", sourceRef: startsFrom.key, evidenceSha256: binding.sha256 } }
        return { condition, atom, feedbackSha256: binding.sha256,
          scores: policy.arms.map(arm => ({ candidate: arm.candidateId, score: arm.b[0]! })) }
      }))
      const atoms = policies.map(item => item.atom)
      const committed = yield* journal.submit(makeCanonicalAtomV2ContentBoundInput(schemaHash, {
        _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2",
        transitionId: "node-coalition-reward-controls", expectedStateRevision: before.canonical.revision,
        schemaVersion: schema.schemaVersion, actorClaim: base.owner, authorizationRef: base.authorizationRef,
        scope: base.scope, decidedAt: base.decidedAt, traceRef: null,
        readSet: [startsFrom.key, ...startsFrom.references.map(ref => ref.target)],
        writes: atoms, provenanceSha256: preflight.sha256
      }, atoms.map(atom => ({ key: atom.key, payload: atom.content, envelope: unwrap(describeCanonicalAtomV2Envelope(atom)) }))))
      return { policies, preflight, head: committed.state.journalHead }
    }).pipe(Effect.provide(layer(rewardControls)))

    const script = `
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Effect } from 'effect';
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from './dist/canonical-atom-v2-durable-runtime.js';
import { NodePosixServicesLive } from './dist/effect-posix-services.js';
import { prepareSemanticContext } from './dist/semantic-context-runtime.js';
import { executeContextActivation, readActivationPolicy, selectContextActivation } from './dist/semantic-context-activation-runtime.js';
import { encodePairedActivationFeatures } from './dist/semantic-context-activation-domain.js';
import { expandCompactFiniteContext } from './dist/semantic-context-finite-presentation-domain.js';
const input = JSON.parse(process.argv[1]);
const lowerRule = [
  "import { readFileSync } from 'node:fs'",
  "import { createHash } from 'node:crypto'",
  "const raw = readFileSync(0)",
  "const { columns, allowedRows, outputVariable, inputs } = JSON.parse(raw)",
  "const values = new Map(inputs)",
  "const outputs = ['1','0'].filter(output => allowedRows.some(row => columns.every((column, i) => row[i] === (column.id === outputVariable ? output : values.get(column.id)))))",
  "console.log(JSON.stringify({ pid: process.pid, inputSha256: createHash('sha256').update(raw).digest('hex'), outputs }))"
].join(';');
const result = await Effect.runPromise(Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  const head = (yield* runtime.snapshot).journalHead.sha256;
  if (input.expectedJournalHead) assert.equal(head,input.expectedJournalHead);
  const rows = yield* Effect.forEach(input.files, file => Effect.gen(function* () {
    const plan = yield* prepareSemanticContext(runtime,{ ...input.deploy,event:file.event });
    const { atom, policy } = yield* readActivationPolicy(runtime,plan,input.policyKey);
    const creditBasis = policy.coalitionOutcomeEvidence
      ? JSON.parse(Buffer.from(yield* runtime.readContent(policy.coalitionOutcomeEvidence)).toString('utf8')).creditBasis
      : null;
    const decision = { policyKey:input.policyKey,mode:'EXPLOIT',features:yield* encodePairedActivationFeatures(policy.config,file.event) };
    const selected = yield* selectContextActivation(runtime,plan,decision);
    const chosen = plan.spec.candidates.find(c => c.id===selected.candidateId);
    assert.equal(chosen.relationUids.length,2);
    const rules = [{ relationKey:input.common,inputs:[{variable:'e',eventField:input.gates[0]}],outputVariable:'x' },
      ...chosen.relationUids.map(uid=>{
        const pos=input.factorKeys.findIndex(k=>k.atomUid===uid); assert.ok(pos>=0);
        return { relationKey:input.factorKeys[pos],inputs:[{variable:'gate',eventField:input.gates[pos]}],outputVariable:'x' };
      })];
    const verification = {contract:'hswm-finite-execution-guard/v1',rules};
    let bodyBytes = 0;
    let independentRuleRuns = 0;
    let lowerInputBytes = 0;
    const run = yield* executeContextActivation(runtime,plan,decision,input.cell,{postJson:wire=>Effect.sync(()=>{
      bodyBytes = wire.body.byteLength;
      const [,data,,guard] = JSON.parse(Buffer.from(wire.body).toString('utf8')).messages[0].content.split('\\n');
      assert.deepEqual(JSON.parse(guard),verification);
      const compact=JSON.parse(data); const expanded=expandCompactFiniteContext(compact);
      assert.equal(expanded._tag,'Right'); assert.equal(expanded.right.event,file.event);
      const event=JSON.parse(file.event);
      let prediction=['1','0'].find(output=>compact.frames.every(({table},i)=>{
        const rule=rules[i];
        const tuple=table.columns.map(({id})=>id==='x'?output:String(event[rule.inputs.find(b=>b.variable===id).eventField]));
        return table.allowedRows.some(row=>row.every((value,column)=>value===tuple[column]));
      }));
      assert.notEqual(prediction,undefined);
      if (input.independentRules) {
        const outputs = compact.frames.map(({table},i) => {
          const rule = rules[i];
          const request = Buffer.from(JSON.stringify({ ...table, outputVariable: rule.outputVariable,
            inputs: rule.inputs.map(binding => [binding.variable, String(event[binding.eventField])]) }));
          const lower = spawnSync(process.execPath, ['--input-type=module','-e',lowerRule],
            { input: request, env: {}, timeout: 3000, encoding:'utf8', maxBuffer: 65536 });
          assert.equal(lower.error,undefined); assert.equal(lower.signal,null); assert.equal(lower.status,0,lower.stderr);
          const received = JSON.parse(lower.stdout);
          assert.notEqual(received.pid, process.pid);
          assert.equal(received.inputSha256,createHash('sha256').update(request).digest('hex'));
          lowerInputBytes += request.length;
          return received;
        });
        assert.equal(new Set(outputs.map(row => row.pid)).size, rules.length);
        independentRuleRuns = outputs.length;
        const combined = ['1','0'].find(value => outputs.every(row => row.outputs.includes(value)));
        assert.equal(combined, prediction);
        prediction = combined;
      }
      return Buffer.from(JSON.stringify({choices:[{message:{content:JSON.stringify({prediction,uncertainty:'COALITION_FIXTURE'})}}]}));
    })},'finite_table_compact',verification);
    const source = readFileSync(file.path);
    assert.equal(createHash('sha256').update(source).digest('hex'),file.sha256);
    let exit = null;
    if (!input.expectedJournalHead) {
      const check=spawnSync(process.execPath,['--check',file.path],{env:{},timeout:3000,encoding:'utf8'});
      assert.equal(check.error,undefined); assert.equal(check.signal,null); assert.ok(check.status===0 || check.status===1);
      exit = check.status;
    }
    assert.ok(readFileSync(file.path).equals(source));
    return {id:file.id,sourceSha256:file.sha256,eventSha256:decision.features.eventSha256,policyKey:selected.policyKey,
      chosen:selected.candidateId,exit,prediction:run.trace.prediction,
      revision:selected.policyKey.revisionId,evidenceSha256:policy.coalitionOutcomeEvidence?.sha256 ?? null,
      creditTrainingSha256:creditBasis?.trainingSha256 ?? null,
      feedbackSha256:policy.feedbackSha256,
      traceSha256:run.trace.traceContent.sha256,bodyBytes,independentRuleRuns,lowerInputBytes,processId:process.pid,
      policyOwner:atom.responsibilityOwner,journalHeadSha256:head};
  }));
  assert.equal((yield* runtime.snapshot).journalHead.sha256,head);
  return rows;
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(input.root,'loop-test',Buffer.from(JSON.stringify(input.schema)))),
  Effect.provide(NodePosixServicesLive)));
console.log(JSON.stringify(result));`
    type Readback = AssignmentOutcome & { revision: number; bodyBytes: number; creditTrainingSha256: string | null;
      feedbackSha256: string | null; independentRuleRuns: number; lowerInputBytes: number; processId: number }
    const probe = (journal: string, policyKey: typeof base.key, files: readonly typeof auditFiles[number][], independentRules = false) => Effect.try(() =>
      JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script, JSON.stringify({
        root: journal, schema, deploy, policyKey, common: common.key, factorKeys, gates, cell, independentRules,
        files: files.map(({ source: _source, ...file }) => file)
      })], { cwd, encoding: "utf8", timeout: independentRules ? 90000 : 35000, maxBuffer: 65536 })) as Readback[])
    if (contextual) {
      if (scaledUpper) {
        const trainingIndex = (index: number) => exportTemplate ? freshCases[index]?.partition === "TRAIN" : index % 6 < 2
        const trainFiles = freshFiles.filter((_, index) => trainingIndex(index))
        const unseenFiles = freshFiles.filter((_, index) => !trainingIndex(index))
        expect(trainFiles).toHaveLength(8)
        if (naturalTemplate) {
          for (const variant of ["active", "template"]) {
            const cases = freshCases.filter(row => row.variant === variant)
            expect(cases.filter(row => row.partition === "TRAIN")).toHaveLength(4)
            const auditCount = cases.filter(row => row.partition === "AUDIT").length
            expect(auditCount).toBeGreaterThanOrEqual(6)
            expect(auditCount).toBeLessThanOrEqual(8)
          }
        } else if (exportTemplate) {
          expect(unseenFiles).toHaveLength(16)
          const origins = new Map<string, FrozenCase[]>()
          for (const source of freshCases) {
            if (!source.origin) return yield* Effect.fail("Missing original public source")
            const related = origins.get(source.origin.sourceSha256) ?? []
            origins.set(source.origin.sourceSha256, [...related, source])
          }
          expect(origins.size).toBe(12)
          for (const [digest, related] of origins) {
            expect(related.map(source => source.variant)).toEqual(["active", "template"])
            expect(related[0]?.sourceSha256).toBe(digest)
            expect(related[0]?.partition).toBe(related[1]?.partition)
          }
        } else {
          expect(unseenFiles).toHaveLength(16)
          for (const group of ["cjs-import","cjs-export","esm-return","esm-no-return"]) {
            const indexes = freshCases.flatMap((item,index) => item.group === group ? [index] : [])
            expect(indexes.filter(index => index % 6 < 2)).toHaveLength(2)
            expect(indexes.filter(index => index % 6 >= 2)).toHaveLength(4)
          }
        }
        const biasHead = (yield* runtime.snapshot).journalHead
        const upperInput = {
          upperRoot: join(root, "upper-actor"), manifestSha256: manifestPin, exportTemplate, naturalTemplate,
          train: trainFiles.map(({ source: _source, ...file }) => file), audit: unseenFiles.map(({ source: _source, ...file }) => file),
          lowerScript: script, lowerCwd: cwd, lowerCommon: { schema, deploy, common: common.key, factorKeys, gates, cell },
          lower: {
            bias: { root, owner: base.owner, policyKey: learned.policyKey,
              head: biasHead.sha256, evidenceSha256: learned.coalitionOutcomeEvidence.sha256 },
            contextual: { root: rewardControls, owner: contextBase.owner, policyKey: contextual.contextual.policyKey,
              head: contextual.head.sha256, evidenceSha256: contextual.contextual.coalitionOutcomeEvidence.sha256 }
          }
        }
        const launcher = resolve(import.meta.dirname, "../../_research/cross_layer_map_v1/scaled-coalition-w.mjs")
        const invokeUpper = (phase: "train" | "audit", options: object) => Effect.try(() =>
          JSON.parse(execFileSync(process.execPath, [launcher, phase], {
            input: JSON.stringify(options), env: {}, encoding: "utf8", maxBuffer: 262144, timeout: phase === "audit" ? 160000 : 120000,
          })))
        const trained = yield* invokeUpper("train", upperInput)
        const checked = yield* invokeUpper("audit", { ...upperInput, trained })
        expect(trained.observerDenied).toBe("OWNER_DENIED")
        expect(trained.trained.revisionId).toBe(8)
        expect(trained.observed).toHaveLength(8)
        expect(checked.pid).not.toBe(trained.pid)
        expect(checked.pid).not.toBe(process.pid)
        expect(checked.key).toEqual(trained.trained)
        expect(checked.learned).toHaveLength(unseenFiles.length)
        expect(checked.fixed).toHaveLength(unseenFiles.length)
        expect(checked.fixedContextual).toHaveLength(unseenFiles.length)
        if (exportTemplate) {
          expect(checked.featureNames).toEqual(["bias", "exportInCjs", "exportInsideTemplate"])
          expect(checked.rule).toHaveLength(unseenFiles.length)
        }
        expect((yield* runtime.snapshot).journalHead).toEqual(biasHead)
        yield* Effect.gen(function* () {
          const journal = yield* CanonicalAtomV2DurableRuntime
          expect((yield* journal.snapshot).journalHead).toEqual(contextual.head)
        }).pipe(Effect.provide(layer(rewardControls)))
        console.log(JSON.stringify({ evidence: "SCALED_COALITION_W", manifestSha256: manifestPin,
          lowerTrainingCases: trainingFiles.length, lowerTrainingArms: trainingFiles.length * coalitionAssessmentArms.length,
          lower: Object.fromEntries(Object.entries(upperInput.lower).map(([branch,{ root: _root, ...identity }]) => [branch,identity])),
          ...(naturalTemplate ? { parsedScopes: freshFiles.map(file => JSON.parse(file.event).exportInsideTemplate) } : {}),
          trained, checked, modelCalls: 0 }))
        return
      }
      const assessment = yield* runtime.stageContent("application/json", Buffer.from(JSON.stringify({
        contract: "hswm-coalition-context-comparison/v1", manifestSha256: manifestPin,
        trainingCaseDigests: trainingFiles.map(file => file.sha256),
        bias: { key: learned.policyKey, evidence: learned.coalitionOutcomeEvidence },
        context: { key: contextual.contextual.policyKey, evidence: contextual.contextual.coalitionOutcomeEvidence },
        maximumRules: 2, outputLimit: cell.max_tokens
      })))
      const biasHead = (yield* runtime.snapshot).journalHead
      const biasRows = yield* probe(root, learned.policyKey, freshFiles, true)
      const contextRows = yield* probe(rewardControls, contextual.contextual.policyKey, freshFiles, true)
      const observation = (row: Readback) => [row.id, row.sourceSha256, row.exit, row.eventSha256]
      expect(biasRows.map(observation)).toEqual(contextRows.map(observation))
      expect(biasRows.map(row => row.sourceSha256)).toEqual(freshCases.map(row => row.sourceSha256))
      expect(biasRows.every(row => row.creditTrainingSha256 === receipt.creditBasis.trainingSha256 &&
        row.evidenceSha256 === learned.coalitionOutcomeEvidence.sha256)).toBe(true)
      expect(contextRows.every(row => row.creditTrainingSha256 === contextual.trainingSha256 &&
        row.evidenceSha256 === contextual.contextual.coalitionOutcomeEvidence.sha256)).toBe(true)
      expect([...biasRows, ...contextRows].every(row => row.independentRuleRuns === 3 && row.lowerInputBytes > 0 &&
        row.revision === 1 && row.processId !== process.pid)).toBe(true)
      expect(biasRows[0]?.processId).not.toBe(contextRows[0]?.processId)
      const correct = (row: Readback) => (row.prediction === "1") === (row.exit === 0)
      const summarize = (rows: Readback[]) => ({
        correct: rows.filter(correct).length, selected: [...new Set(rows.map(row => row.chosen))],
        upperBytes: rows.reduce((total, row) => total + row.bodyBytes, 0),
        lowerBytes: rows.reduce((total, row) => total + row.lowerInputBytes, 0),
        groups: Object.fromEntries([...new Set(freshCases.map(row => row.group))].map(group => [group,
          rows.filter((row, index) => freshCases[index]!.group === group && correct(row)).length])),
      })
      expect((yield* runtime.snapshot).journalHead).toEqual(biasHead)
      yield* Effect.gen(function* () {
        const journal = yield* CanonicalAtomV2DurableRuntime
        expect((yield* journal.snapshot).journalHead).toEqual(contextual.head)
      }).pipe(Effect.provide(layer(rewardControls)))
      console.log(JSON.stringify({ evidence: "COALITION_CONTEXTUAL_FRESH_COMPARISON", manifestSha256: manifestPin,
        assessmentSha256: assessment.sha256, trainingCases: trainingFiles.length,
        trainingExecutions: trainingFiles.length * coalitionAssessmentArms.length,
        trainingSourceDigests: trainingFiles.map(file => file.sha256), ruleBudget: 2,
        featureNames: contextual.contextual.policy.config.featureNames,
        bias: summarize(biasRows), contextual: summarize(contextRows), biasRows, contextRows, modelCalls: 0 }))
      return
    }
    if (!preparedControls) return yield* Effect.fail("Missing the reward control cohort")
    const identity = (item: typeof auditFiles[number]) => ({ id: item.id, sourceSha256: item.sha256, eventSha256: contextHash(item.event) })
    const blocks = [0,2,4,6].map(index => [identity(auditFiles[index]!), identity(auditFiles[index + 1]!)] as const)
    const assignment = sealBlockedAssignment(blocks, {
      treatment: { key: learned.policyKey, candidate: "ac", evidenceSha256: learned.coalitionOutcomeEvidence.sha256 },
      control: { key: base.key, candidate: additiveChoice, evidenceSha256: null }
    }, randomInt(2 ** blocks.length))
    const scheduleContent = yield* runtime.stageContent("application/vnd.hswm.context-blocked-assignment-v1+json",
      Buffer.from(JSON.stringify(assignment)))
    const frozenAssignment = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(scheduleContent))) as {
      plan: BlockedAssignment; planSha256: string
    }
    expect(frozenAssignment).toEqual(assignment)
    const preAudit = (yield* runtime.snapshot).canonical
    const schedule = assignmentSchedule(frozenAssignment.plan)
    const treated = auditFiles.filter(file => schedule.some(row => row.id === file.id && row.arm === "treatment"))
    const controls = auditFiles.filter(file => schedule.some(row => row.id === file.id && row.arm === "control"))
    const assignedT = yield* probe(root, learned.policyKey, treated)
    const assignedC = yield* probe(control, base.key, controls)
    const assigned = [...assignedT, ...assignedC]
    const observed = assessAssignedOutcomes(frozenAssignment.plan, frozenAssignment.planSha256, assigned)
    expect(observed.status).toBe("ASSIGNED_OUTCOMES_COMPLETE")
    const assignedContent = yield* runtime.stageContent("application/vnd.hswm.context-assigned-outcomes-v1+json",
      Buffer.from(JSON.stringify({ assignment: scheduleContent, assigned, observed })))
    expect(assessAssignedOutcomes(frozenAssignment.plan, frozenAssignment.planSha256, assigned.slice(1))).toEqual({ status: "INCOMPLETE", pending: 1 })
    const misassigned = { ...assigned[0]!, policyKey: base.key }
    expect(() => assessAssignedOutcomes(frozenAssignment.plan, frozenAssignment.planSha256, [misassigned,...assigned.slice(1)])).toThrow("assigned source or policy")
    const crossedT = yield* probe(root, learned.policyKey, controls)
    const crossedC = yield* probe(control, base.key, treated)
    const crossed = [...crossedT, ...crossedC]
    const sealedObserved = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(assignedContent))) as { assigned: Readback[] }
    const design = verifyBlockedDesign(frozenAssignment.plan, frozenAssignment.planSha256, sealedObserved.assigned, crossed)
    expect(design).toMatchObject({ status: "BLOCKED_DESIGN_VERIFIED", crossedEffect: { numerator: 1, denominator: 8 },
      assignments: 16, expectedEstimate: { numerator: 8, denominator: 64 } })
    const inconsistent = { ...crossed[0]!, exit: crossed[0]!.exit === 0 ? 1 as const : 0 as const }
    expect(() => verifyBlockedDesign(frozenAssignment.plan, frozenAssignment.planSha256, sealedObserved.assigned, [inconsistent,...crossed.slice(1)])).toThrow("External outcome changed")
    const order = (rows: Readback[]) => auditFiles.map(file => rows.find(row => row.id === file.id)!)
    const activated = order([...assignedT, ...crossedT])
    const additive = order([...assignedC, ...crossedC])
    expect(activated).toHaveLength(8)
    expect(activated.every(row => row.chosen === "ac" && row.revision === 1 &&
      row.evidenceSha256 === learned.coalitionOutcomeEvidence.sha256 &&
      row.creditTrainingSha256 === receipt.creditBasis.trainingSha256)).toBe(true)
    expect(additive.every(row => row.chosen === additiveChoice && row.revision === 0 &&
      row.evidenceSha256 === null && row.creditTrainingSha256 === null)).toBe(true)
    expect([...activated, ...additive].every(row => Number.isSafeInteger(row.bodyBytes) && row.bodyBytes > 0)).toBe(true)
    expect(activated.map(row => [row.id,row.sourceSha256,row.exit])).toEqual(additive.map(row => [row.id,row.sourceSha256,row.exit]))
    const count = (rows: Readback[]) => rows.filter(row => (row.prediction === "1") === (row.exit === 0)).length
    expect([count(activated), count(additive)]).toEqual([6,5])
    const externalOutcome = (rows: Readback[]) => rows.map(row => [row.id,row.sourceSha256,row.exit])
    const creditComparisons = yield* Effect.forEach(preparedControls.policies, experiment => Effect.gen(function* () {
      const outcomes = yield* probe(rewardControls, experiment.atom.key, auditFiles)
      expect(externalOutcome(outcomes)).toEqual(externalOutcome(activated))
      expect(outcomes.every(row => row.feedbackSha256 === experiment.feedbackSha256 && row.evidenceSha256 === null)).toBe(true)
      expect(outcomes.every(row => row.bodyBytes > 0 && Number.isSafeInteger(row.bodyBytes))).toBe(true)
      const chosen = [...new Set(outcomes.map(row => row.chosen))]
      const maximum = Math.max(...experiment.scores.map(row => row.score))
      expect(chosen).toHaveLength(1)
      expect(experiment.scores.find(row => row.candidate === chosen[0])?.score).toBe(maximum)
      return { ...experiment.condition, chosen: chosen[0], score: count(outcomes),
        packetBytes: outcomes.reduce((total, row) => total + row.bodyBytes, 0),
        disagreesWithTreatment: outcomes.filter((row, index) => row.prediction !== activated[index]!.prediction).length }
    }), { concurrency: 2 })
    yield* Effect.gen(function* () {
      const journal = yield* CanonicalAtomV2DurableRuntime
      expect((yield* journal.snapshot).journalHead).toEqual(preparedControls.head)
    }).pipe(Effect.provide(layer(rewardControls)))
    if (process.env["HSWM_COALITION_REWARD_CONTROL_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "COALITION_REWARD_CONTROLS", preflightSha256: preparedControls.preflight.sha256,
        heldOutCases: activated.length, observationsPerCandidate: observedRows.length,
        treatment: { chosen: activated[0]?.chosen, score: count(activated), packetBytes: activated.reduce((sum, row) => sum + row.bodyBytes, 0) },
        controls: creditComparisons, ruleBudget: 2, modelCalls: 0 }))
    }
    if (process.env["HSWM_NATIVE_COALITION_ROLLUP_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "COALITION_ROLLUP_NATIVE_W_READBACK", beforeMerge, directTotal,
        trainingEvents: caseRecords.length, trainingExecutions: caseRecords.length * coalitionAssessmentArms.length,
        scopedTerms: scopedTerms.length, pairTotals: Object.fromEntries(["ab", "ac", "bc"].map(arm => [arm, totals[arm]])),
        creditBasis: receipt.creditBasis, revision: learned.policyKey.revisionId,
        readbackCases: activated.length, selected: activated[0]?.chosen,
        jointHoldout: count(activated), controlHoldout: count(additive), modelCalls: 0 }))
    }
    if (process.env["HSWM_COALITION_EXECUTION_ID_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "COALITION_EXECUTION_ID_BINDING", duplicatedExecutionIdRefused: true,
        distinctReceiptHashes: [originalCase.traces.ab.sha256, aliasedTrace.sha256],
        trainingExecutions: caseRecords.length * coalitionAssessmentArms.length,
        trainingEvents: caseRecords.length, revision: learned.policyKey.revisionId, confirmedHoldout: count(activated),
        controlHoldout: count(additive), holdoutCases: activated.length, modelCalls: 0 }))
    }
    if (freshFiles.length > 0) {
      const freshRuns = [
        { id: "treatment", key: learned.policyKey, journal: root, feedbackSha256: learned.coalitionOutcomeEvidence.sha256 },
        ...preparedControls.policies.map(item => ({ id: item.condition.id, key: item.atom.key,
          journal: rewardControls, feedbackSha256: item.feedbackSha256 }))
      ]
      const forecasts = yield* Effect.forEach(freshRuns, run => Effect.gen(function* () {
        const outcomes = yield* probe(run.journal, run.key, freshFiles, true)
        expect(outcomes.map(row => row.sourceSha256)).toEqual(freshCases.map(row => row.sourceSha256))
        expect(outcomes.every(row => row.independentRuleRuns === 3 && row.lowerInputBytes > 0 &&
          row.feedbackSha256 === run.feedbackSha256 && row.processId !== process.pid)).toBe(true)
        return { condition: run.id, outcomes }
      }))
      const [treatment, ...permuted] = forecasts
      if (!treatment) return yield* Effect.fail("Missing fresh reference forecasts")
      for (const row of permuted) expect(externalOutcome(row.outcomes)).toEqual(externalOutcome(treatment.outcomes))
      const summary = forecasts.map(run => ({
        condition: run.condition, chosen: [...new Set(run.outcomes.map(row => row.chosen))],
        correct: count(run.outcomes),
        disagreements: run.outcomes.filter((row, index) => row.prediction !== treatment.outcomes[index]!.prediction).length,
        upperBytes: run.outcomes.reduce((total, row) => total + row.bodyBytes, 0),
        lowerBytes: run.outcomes.reduce((total, row) => total + row.lowerInputBytes, 0),
        groups: Object.fromEntries([...new Set(freshCases.map(row => row.group))].map(group =>
          [group, count(run.outcomes.filter((_, index) => freshCases[index]!.group === group))])),
      }))
      console.log(JSON.stringify({ evidence: "COALITION_TEST262_FRESH_CONTROLS", manifestSha256: manifestPin,
        cases: freshCases.length, ruleBudget: 2, independentRuleRuns: forecasts.reduce((total, run) =>
          total + run.outcomes.reduce((sum, row) => sum + row.independentRuleRuns, 0), 0),
        summary, forecasts, modelCalls: 0 }))
      yield* Effect.gen(function* () {
        const journal = yield* CanonicalAtomV2DurableRuntime
        expect((yield* journal.snapshot).journalHead).toEqual(preparedControls.head)
      }).pipe(Effect.provide(layer(rewardControls)))
    }
    expect((yield* runtime.snapshot).canonical).toEqual(preAudit)
    yield* Effect.gen(function* () {
      const journal = yield* CanonicalAtomV2DurableRuntime
      expect((yield* journal.snapshot).canonical).toEqual(frozen)
    }).pipe(Effect.provide(layer(control)))
  }))), process.env["HSWM_COALITION_FRESH_MANIFEST"] ? 280000 : 120000)

it("restricts synthesis to the exact recorded multi-role input", () => run(fixture(runtime => Effect.gen(function* () {
  const event = '{"exception":1,"mode":"cold"}'
  const raw = yield* readLlmSemanticFrame(runtime, "rule:a", event)
  const variables = [{ id: "x", roleOrdinal: 0, values: ["0", "1"] },
    { id: "e", roleOrdinal: 3, values: ["0", "1"] }, { id: "m", roleOrdinal: 1, values: ["cold", "warm"] }]
  const expressions = variables.flatMap(({ id, values }, index) => [
    { op: "is", variable: id, value: values[0] }, { op: "not", arg: 3 * index },
    { op: "or", left: 3 * index, right: 3 * index + 1 }
  ])
  const original = { ...raw, relation: { ...raw.relation, semantic: { ...raw.relation.semantic,
    semanticText: JSON.stringify({ contract: "hswm-finite-semantic-program/v1", variables, expressions,
      clauses: variables.map(({ id }, index) => ({ id, expression: 3 * index + 2 })) }) } } }
  const binding = { contract: "hswm-finite-execution-guard/v1" as const, rules: [{ relationKey: original.relation.key,
    inputs: [{ variable: "e", eventField: "exception" }, { variable: "m", eventField: "mode" }], outputVariable: "x" }] }
  const { program: learned } = unwrap(synthesizeObservationGuard([original], original.relation.key, event, binding, "1", "0"))
  expect(finiteProgramAccepts(learned, ["1", "1", "cold"])).toBe(false)
  expect(finiteProgramAccepts(learned, ["0", "1", "cold"])).toBe(true)
  expect(finiteProgramAccepts(learned, ["1", "0", "cold"])).toBe(true)
  expect(finiteProgramAccepts(learned, ["1", "1", "warm"])).toBe(true)
  expect(Either.isLeft(synthesizeObservationGuard([original], original.relation.key, event, binding, "1", "1"))).toBe(true)
}))))

it("synthesizes a failure-bound guard, uses it after restart, and restores the prior scope", () =>
  run(fixture((runtime, root) => Effect.gen(function* () {
    const cases = join(root, "cases"), trainingFile = join(cases, "train.cjs")
    const heldout = ["holdout.mjs", "holdout.cjs", "valid.cjs", "unrelated-error.mjs"].map(file => join(cases, file))
    const source = "export const train = 19;\n"
    const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex")
    yield* Effect.sync(() => {
      mkdirSync(cases, { mode: 0o700 })
      writeFileSync(trainingFile, source, { flag: "wx", mode: 0o600 })
      writeFileSync(heldout[0]!, "export function valid() { return 3; }\n", { flag: "wx", mode: 0o600 })
      writeFileSync(heldout[1]!, "export const invalid = 7;\n", { flag: "wx", mode: 0o600 })
      writeFileSync(heldout[2]!, "module.exports = 6;\n", { flag: "wx", mode: 0o600 })
      writeFileSync(heldout[3]!, "const missing = ;\n", { flag: "wx", mode: 0o600 })
    })
    const event = JSON.stringify({ exception: 1, sourceSha256: digest(source) })
    const before = { ...spec, event }
    let plan = yield* prepareSemanticContext(runtime, before)
    yield* runtime.submit((yield* prepareActivationInitialization(runtime, plan, config, target("policy:w"))).candidate)
    plan = yield* prepareSemanticContext(runtime, before)
    const binding = { contract: "hswm-finite-execution-guard/v1", rules: ["mandatory", "a", "duplicate"].map(name => ({
      relationKey: key("rule:" + name), inputs: [{ variable: "e", eventField: "exception" }], outputVariable: "x"
    })) }
    const model = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NODE_FORECAST", max_tokens: 32 }
    const predicted = yield* executeContextActivation(runtime, plan, { ...decision(plan, 0), mode: "EXPLOIT" },
      model, { postJson: () => Effect.succeed(Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        prediction: "1", uncertainty: "SCRIPTED_FORECAST"
      }) } }] }))) }, "finite_table_tail", binding)
    if (!predicted.trace) return yield* Effect.fail("Missing original finite forecast")
    expect(predicted.trace.verification?.status).toBe("SATISFIED")
    const result = spawnSync(process.execPath, ["--check", trainingFile], { env: {}, timeout: 3000, encoding: "utf8" })
    expect(result.error).toBeUndefined()
    expect(result.signal).toBeNull()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("SyntaxError")
    expect(readFileSync(trainingFile, "utf8")).toBe(source)
    const observed = { exit: result.status, sourceSha256: digest(source), stderrSha256: digest(result.stderr) }
    const receipt = yield* runtime.stageContent("application/json", Buffer.from(JSON.stringify(observed)))
    const learning = yield* prepareActivationLearning(runtime, plan, { traceContent: predicted.trace.traceContent, reward: 0,
      observed: JSON.stringify({ contract: "hswm-finite-output-observation/v1", eventSha256: contextHash(event),
        output: result.status === 0 ? "1" : "0", receipt }), source: "NODE_SYNTAX_CHECK/v1" }, target("policy:w", 1))
    yield* runtime.submit(learning.candidate)

    plan = yield* prepareSemanticContext(runtime, before)
    const cwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
    const basis = { policyKey: learning.policyKey, feedbackContent: learning.outcomeContent, partition: "TRAIN", minimumObservations: 1 }
    const synthesis = { basis, referenceKey: key("rule:a"), target: target("rule:cjs-export") }
    const current = (yield* runtime.snapshot).canonical
    const proposalByCli = yield* Effect.try(() => JSON.parse(execFileSync(join(cwd, "bin/hswm-activation"), [], { cwd, encoding: "utf8",
      timeout: 30000, maxBuffer: 65536, input: JSON.stringify({ contract: "hswm-context-activation-cli/v1", action: "topology-synthesize-guard",
        durableRoot: root, journalLineageId: "loop-test", schema, spec: before, expectedPlanSha256: plan.planSha256, synthesis })
    })))
    const generated = yield* prepareContextGuardSynthesis(runtime, plan, synthesis)
    expect(proposalByCli).toEqual(generated)
    expect(generated.source).toMatchObject({ referenceKey: key("rule:a"), observation: { receipt, output: "0" } })
    expect((yield* runtime.snapshot).canonical).toEqual(current)
    const wrongPlan = yield* prepareSemanticContext(runtime, { ...before, event: '{"exception":0}' })
    const wrongEvent = yield* Effect.either(prepareContextGuardSynthesis(runtime, wrongPlan, synthesis))
    expect(Either.isLeft(wrongEvent) && "detail" in wrongEvent.left && wrongEvent.left.detail).toContain("Exact original execution event")
    const wrongFrame = yield* Effect.either(prepareContextGuardSynthesis(runtime, plan, { ...synthesis, referenceKey: key("rule:b") }))
    expect(Either.isLeft(wrongFrame) && "detail" in wrongFrame.left && wrongFrame.left.detail).toContain("executed frame")
    yield* runtime.submit(generated.candidate)
    expect(Either.isLeft(yield* Effect.either(runtime.submit(generated.candidate)))).toBe(true)
    expect(Either.isLeft(yield* Effect.either(prepareContextGuardSynthesis(runtime, yield* prepareSemanticContext(runtime, before), synthesis)))).toBe(true)

    // A hand-authored guard for a different input remains an adversarial comparison.
    const original = current.atoms.find(atom => atom.key.atomUid === "rule:a")!
    const guardProgram = JSON.stringify({ contract: "hswm-finite-semantic-program/v1",
      variables: [{ id: "x", roleOrdinal: 0, values: ["0", "1"] }, { id: "e", roleOrdinal: 3, values: ["0", "1"] }],
      expressions: [{ op: "is", variable: "x", value: "0" }, { op: "is", variable: "e", value: "1" },
        { op: "or", left: 0, right: 1 }], clauses: [{ id: "syntax", expression: 2 }] })
    const content = yield* runtime.stageContent(original.content.mediaType, Buffer.from(JSON.stringify({ semanticText: guardProgram,
      disposition: "predict", uncertainty: "OWNER_AUTHORED_FINITE_GUARD", exceptionRefs: ["shared:exception"], trace: null, outcome: null })))
    const wrongGuard: CanonicalAtomV2 = { ...original, key: key("rule:wrong-event"), content,
      provenance: { mode: "DERIVATION", sourceRef: learning.policyKey, evidenceSha256: learning.outcomeContent.sha256 } }
    yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(schemaHash, { _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2",
      transitionId: "admit-unrelated-guard", expectedStateRevision: (yield* runtime.snapshot).canonical.revision, schemaVersion: schema.schemaVersion,
      actorClaim: "test-fixture", authorizationRef: "loop-test", scope: "loop-test", decidedAt: target("x").decidedAt,
      traceRef: null, readSet: [learning.policyKey, ...original.references.map(ref => ref.target)], writes: [wrongGuard], provenanceSha256: learning.outcomeContent.sha256 },
    [{ key: wrongGuard.key, payload: wrongGuard.content, envelope: unwrap(describeCanonicalAtomV2Envelope(wrongGuard)) }]))
    const fixed = join(root, "fixed")
    const children = readdirSync(root).filter(name => name !== "cases")
    mkdirSync(fixed, { mode: 0o700 })
    execFileSync("cp", ["-a", "--", ...children.map(name => join(root, name)), fixed], { timeout: 5000, maxBuffer: 65536 })

    const withGuard = (uid: string) => ({ ...before, candidates: before.candidates.map(c =>
      c.id === "a" ? { ...c, relationUids: [...c.relationUids, uid] } : c) })
    const change = { operation: "REFINE", afterSpec: generated.afterSpec, policyKey: learning.policyKey, basis,
      priorTopologyKey: null, topologyTarget: target("policy:refined"), activationTarget: target("policy:w", 2) }
    plan = yield* prepareSemanticContext(runtime, before)
    const unrelated = yield* Effect.either(prepareContextTopologyChange(runtime, plan, { ...change, afterSpec: withGuard("rule:wrong-event") }))
    expect(Either.isLeft(unrelated) && "detail" in unrelated.left && unrelated.left.detail).toContain("exclude the recorded prediction")
    const proposal = yield* prepareContextTopologyChange(runtime, plan, change)
    expect(proposal.review).toMatchObject({ status: "STRENGTHENED", guardUid: "rule:cjs-export",
      observation: { eventSha256: contextHash(event), excludedPrediction: "1", admissibleAlternative: "0" } })
    expect(proposal.candidate.command.readSet).toContainEqual(key("rule:cjs-export"))
    const denied = { ...proposal.candidate, command: { ...proposal.candidate.command, authorizationRef: "unlisted" } }
    expect(Either.isLeft(yield* Effect.either(runtime.submit(denied)))).toBe(true)
    yield* runtime.submit(proposal.candidate)
    expect(Either.isLeft(yield* Effect.either(runtime.submit(proposal.candidate)))).toBe(true)
    const reopened = yield* readContextTopology(runtime, proposal.topologyKey, event)
    const recoveryChange = { operation: "RECOVER", afterSpec: before, basis: null, policyKey: reopened.policyKey,
      priorTopologyKey: proposal.topologyKey, topologyTarget: target("policy:refined", 1), activationTarget: target("policy:w", 3) }
    const tooEarly = yield* Effect.either(prepareContextTopologyChange(runtime, reopened.plan, recoveryChange))
    expect(Either.isLeft(tooEarly) && "detail" in tooEarly.left && tooEarly.left.detail).toContain("requires a drifted guard")
    const forkJournal = (from: string, destination: string) => Effect.sync(() => {
      const entries = readdirSync(from).filter(name => !["cases", "fixed", "drift", "blocked"].includes(name))
      mkdirSync(destination, { mode: 0o700 })
      execFileSync("cp", ["-a", "--", ...entries.map(entry => join(from, entry)), destination], { timeout: 5000, maxBuffer: 65536 })
    })
    const drift = join(root, "drift"), blocked = join(root, "blocked")
    yield* forkJournal(root, drift)

    const advanceRelation = (writer: typeof runtime, uid: string) => Effect.gen(function* () {
      const { canonical } = yield* writer.snapshot
      const old = canonical.atoms.find(atom => atom.key.atomUid === uid && atom.key.revisionId === 0)!
      const previous = JSON.parse(new TextDecoder().decode(yield* writer.readContent(old.content)))
      const content = yield* writer.stageContent(old.content.mediaType, Buffer.from(JSON.stringify({
        ...previous, semanticText: "Revision without a reviewed finite contract"
      })))
      const revised: CanonicalAtomV2 = { ...old, key: key(uid, 1), content,
        references: [...old.references, { referenceType: "hswm:reference:supersedes", role: "hswm:role:predecessor", target: old.key }],
        provenance: { mode: "DERIVATION", sourceRef: old.key, evidenceSha256: content.sha256 } }
      yield* writer.submit(makeCanonicalAtomV2ContentBoundInput(schemaHash, { _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2",
        transitionId: "advance:" + uid, expectedStateRevision: canonical.revision, schemaVersion: schema.schemaVersion,
        actorClaim: target("x").owner, authorizationRef: "loop-test", scope: "loop-test", decidedAt: target("x").decidedAt,
        traceRef: null, readSet: [old.key, ...old.references.map(ref => ref.target)], writes: [revised], provenanceSha256: content.sha256 },
      [{ key: revised.key, payload: revised.content, envelope: unwrap(describeCanonicalAtomV2Envelope(revised)) }]))
    })
    const recovered = yield* Effect.gen(function* () {
      const damaged = yield* CanonicalAtomV2DurableRuntime
      yield* advanceRelation(damaged, "rule:cjs-export")
      const unreadable = yield* Effect.either(readContextTopology(damaged, proposal.topologyKey, event))
      expect(Either.isLeft(unreadable) && "detail" in unreadable.left && unreadable.left.detail).toContain("Topology source bindings drifted")
      const damagedPlan = yield* prepareSemanticContext(damaged, generated.afterSpec)
      const normalRestore = yield* Effect.either(prepareContextTopologyChange(damaged, damagedPlan, { ...recoveryChange, operation: "RESTORE" }))
      expect(Either.isLeft(normalRestore)).toBe(true)
      const forgedScope = yield* Effect.either(prepareContextTopologyChange(damaged, damagedPlan, { ...recoveryChange, afterSpec: { ...before, mandatoryRelationUids: [] } }))
      expect(Either.isLeft(forgedScope)).toBe(true)
      yield* forkJournal(drift, blocked)
      yield* Effect.gen(function* () {
        const changed = yield* CanonicalAtomV2DurableRuntime
        yield* advanceRelation(changed, "rule:mandatory")
        const changedPlan = yield* prepareSemanticContext(changed, generated.afterSpec)
        const refused = yield* Effect.either(prepareContextTopologyChange(changed, changedPlan, recoveryChange))
        expect(Either.isLeft(refused) && "detail" in refused.left && refused.left.detail).toContain("retained source revisions intact")
      }).pipe(Effect.provide(layer(blocked)))
      const ready = yield* prepareContextTopologyChange(damaged, damagedPlan, recoveryChange)
      expect(ready.review).toMatchObject({ status: "PREDECESSOR_SCOPE_REBOUND", staleGuard: key("rule:cjs-export"),
        advancedGuard: key("rule:cjs-export", 1), historicalPolicy: learning.policyKey })
      const viaCli = yield* Effect.try(() => JSON.parse(execFileSync(join(cwd, "bin/hswm-activation"), [], { cwd, encoding: "utf8",
        timeout: 30000, maxBuffer: 65536, input: JSON.stringify({ contract: "hswm-context-activation-cli/v1", action: "topology-change",
          durableRoot: drift, journalLineageId: "loop-test", schema, spec: generated.afterSpec, expectedPlanSha256: damagedPlan.planSha256,
          change: recoveryChange })
      })))
      expect(viaCli).toEqual(ready)
      expect(ready.candidate.command.readSet).toEqual(expect.arrayContaining([learning.policyKey, key("rule:cjs-export"), key("rule:cjs-export", 1)]))
      const deniedRecovery = { ...ready.candidate, command: { ...ready.candidate.command, authorizationRef: "unlisted" } }
      expect(Either.isLeft(yield* Effect.either(damaged.submit(deniedRecovery)))).toBe(true)
      yield* damaged.submit(ready.candidate)
      expect(Either.isLeft(yield* Effect.either(damaged.submit(ready.candidate)))).toBe(true)
      expect((yield* readContextTopology(damaged, ready.topologyKey, event)).policyKey).toEqual(key("policy:w", 3))
      const { canonical } = yield* damaged.snapshot
      expect(canonical.atoms.filter(atom => atom.key.atomUid === "rule:cjs-export").map(atom => atom.key.revisionId)).toEqual([0, 1])
      expect(canonical.atoms.filter(atom => atom.key.atomUid === "policy:w").map(atom => atom.key.revisionId)).toEqual([0, 1, 2, 3])
      return ready.topologyKey
    }).pipe(Effect.provide(layer(drift)))
    const script = `
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Effect } from 'effect';
import { makeCanonicalAtomV2DurableRuntimeFileLayer, CanonicalAtomV2DurableRuntime } from './dist/canonical-atom-v2-durable-runtime.js';
import { NodePosixServicesLive } from './dist/effect-posix-services.js';
import { readLlmSemanticFrame } from './dist/canonical-atom-v2-llm-semantic-runtime.js';
import { prepareSemanticContext } from './dist/semantic-context-runtime.js';
import { selectContextActivation, executeContextActivation } from './dist/semantic-context-activation-runtime.js';
import { prepareFiniteExecutionGuard, checkFiniteExecution } from './dist/semantic-context-finite-execution-domain.js';
import { expandCompactFiniteContext } from './dist/semantic-context-finite-presentation-domain.js';
import { readContextTopology } from './dist/semantic-context-topology-runtime.js';
import { contextHash } from './dist/semantic-context-domain.js';

const input = JSON.parse(process.argv[1]);
const rows = await Effect.runPromise(Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  return yield* Effect.forEach(input.files, file => Effect.gen(function* () {
    const original = readFileSync(file);
    const event = JSON.stringify({ exception: Number(file.endsWith('.cjs') && /^\\s*export\\b/u.test(original.toString('utf8'))),
      sourceSha256: createHash('sha256').update(original).digest('hex') });
    const opened = input.topologyKey ? yield* readContextTopology(runtime, input.topologyKey, event) :
      { plan: yield* prepareSemanticContext(runtime, { ...input.spec, event }), policyKey: input.policyKey };
    const decision = { policyKey: opened.policyKey, mode: 'EXPLOIT',
      features: { encoderRevision: 'fixture/v1', eventSha256: contextHash(event), values: [1] } };
    const selected = yield* selectContextActivation(runtime, opened.plan, decision);
    assert.equal(selected.candidateId, 'a');
    const picked = opened.plan.spec.candidates.find(candidate => candidate.id === selected.candidateId);
    const uids = [...new Set([...opened.plan.spec.mandatoryRelationUids, ...picked.relationUids])];
    const frames = yield* Effect.forEach(uids, uid => readLlmSemanticFrame(runtime, uid, event));
    const verification = { contract: 'hswm-finite-execution-guard/v1', rules: frames.map(f => ({
      relationKey: f.relation.key, inputs: [{ variable: 'e', eventField: 'exception' }], outputVariable: 'x'
    })) };
    const bound = yield* prepareFiniteExecutionGuard({ event, frames }, verification);
    const options = ['1', '0'];
    let bodyBytes = 0;
    const executed = yield* executeContextActivation(runtime, opened.plan, decision, input.model,
      { postJson: wire => Effect.sync(() => {
        bodyBytes = wire.body.byteLength;
        const expected = options.find(value => checkFiniteExecution(bound, value).status === 'SATISFIED');
        let prediction = expected;
        if (input.presentation === 'finite_table_compact') {
          const [header, json, bindingMarker, bindings] = JSON.parse(Buffer.from(wire.body).toString('utf8')).messages[0].content.split('\\n');
          assert.match(header, /complete finite context/);
          assert.equal(bindingMarker, 'EXPLICIT INPUT/OUTPUT BINDINGS');
          const compact = JSON.parse(json), guard = JSON.parse(bindings);
          const expanded = expandCompactFiniteContext(compact);
          assert.equal(expanded._tag, 'Right');
          assert.equal(expanded.right.event, event);
          assert.deepEqual(expanded.right.frames, frames);
          assert.deepEqual(guard, verification);
          const inputs = JSON.parse(expanded.right.event);
          prediction = options.find(output => compact.frames.every(({ table }, index) => {
            const rule = guard.rules[index];
            const tuple = table.columns.map(column => column.id === rule.outputVariable ? output :
              String(inputs[rule.inputs.find(binding => binding.variable === column.id).eventField]));
            return table.allowedRows.some(row => row.every((value, ordinal) => value === tuple[ordinal]));
          }));
        }
        assert.notEqual(prediction, undefined);
        assert.equal(prediction, expected);
        return Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: 'DETERMINISTIC_FINITE_FORECAST' }) } }] }));
      }) }, input.presentation, verification);
    const check = spawnSync(process.execPath, ['--check', file], { env: {}, timeout: 3000, encoding: 'utf8' });
    assert.equal(check.error, undefined); assert.equal(check.signal, null);
    assert.ok(readFileSync(file).equals(original));
    return { exit: check.status, prediction: executed.trace.prediction, bytes: bodyBytes, revision: opened.policyKey.revisionId,
      roots: executed.assembly.payload.frames.map(frame => frame.relation.key.atomUid) };
  }));
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(input.root, 'loop-test', Buffer.from(JSON.stringify(input.schema)))),
  Effect.provide(NodePosixServicesLive)));
console.log(JSON.stringify(rows));`
    type Row = { exit: number; prediction: string; bytes: number; revision: number; roots: readonly string[] }
    const probe = (journal: string, topologyKey: ReturnType<typeof key> | null,
      presentation: "finite_table_tail" | "finite_table_compact" = "finite_table_tail") => Effect.try(() =>
      JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script, JSON.stringify({
        root: journal, schema, spec: before, policyKey: learning.policyKey, topologyKey, files: heldout, model, presentation
      })], { cwd, encoding: "utf8", timeout: 30000, maxBuffer: 65536 })) as readonly Row[])
    const fixedRows = yield* probe(fixed, null)
    const refinedRows = yield* probe(root, proposal.topologyKey)
    const compactFixedRows = yield* probe(fixed, null, "finite_table_compact")
    const compactRefinedRows = yield* probe(root, proposal.topologyKey, "finite_table_compact")
    expect(fixedRows.map(({ exit, prediction }) => [exit, prediction])).toEqual([[0, "1"], [1, "1"], [0, "1"], [1, "1"]])
    expect(refinedRows.map(({ exit, prediction }) => [exit, prediction])).toEqual([[0, "1"], [1, "0"], [0, "1"], [1, "1"]])
    expect(refinedRows.every((row, index) => row.revision === 2 && row.bytes > fixedRows[index]!.bytes &&
      row.roots.includes("rule:cjs-export") && !row.roots.includes("rule:wrong-event"))).toBe(true)

    const restored = yield* prepareContextTopologyChange(runtime, reopened.plan, { operation: "RESTORE", afterSpec: before,
      policyKey: reopened.policyKey, basis: null, priorTopologyKey: proposal.topologyKey,
      topologyTarget: target("policy:refined", 1), activationTarget: target("policy:w", 3) })
    yield* runtime.submit(restored.candidate)
    const restoredRows = yield* probe(root, restored.topologyKey)
    const compactRestoredRows = yield* probe(root, restored.topologyKey, "finite_table_compact")
    const recoveredRows = yield* probe(drift, recovered, "finite_table_compact")
    expect(restoredRows.map(({ revision: _revision, ...row }) => row)).toEqual(fixedRows.map(({ revision: _revision, ...row }) => row))
    expect(restoredRows.every(row => row.revision === 3)).toBe(true)
    const withoutSize = (rows: readonly Row[]) => rows.map(({ bytes: _bytes, ...row }) => row)
    expect(withoutSize(recoveredRows)).toEqual(withoutSize(compactRestoredRows))
    for (const [reference, compact] of [[fixedRows, compactFixedRows], [refinedRows, compactRefinedRows], [restoredRows, compactRestoredRows]] as const) {
      expect(withoutSize(compact)).toEqual(withoutSize(reference))
      expect(compact.every((row, index) => row.bytes < reference[index]!.bytes)).toBe(true)
    }
    expect((yield* runtime.snapshot).canonical.atoms.find(atom => atom.key.atomUid === "rule:cjs-export")).toEqual(generated.candidate.command.writes[0])
  }))), 120000)

it("reprepares only a disjoint topology change and restores the original roles after competing owner commits", () =>
  run(fixture((runtime, root) => Effect.gen(function* () {
    const source = "export const scopeCheck = 1;\n"
    const file = join(root, "scope-check.mjs")
    writeFileSync(file, source, { flag: "wx", mode: 0o600 })
    const observed = () => {
      const node = spawnSync(process.execPath, ["--check", file], { env: {}, timeout: 3000, encoding: "utf8" })
      expect(node.error).toBeUndefined()
      expect(node.signal).toBeNull()
      expect(readFileSync(file, "utf8")).toBe(source)
      expect(node.status).toBe(0)
      return { sourceSha256: createHash("sha256").update(source).digest("hex"), exit: node.status }
    }
    const cwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
    const execute = promisify(execFile)
    const worker = `
import { Effect, Either } from "effect";
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "./dist/canonical-atom-v2-durable-runtime.js";
import { describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "./dist/canonical-atom-v2-content-bound.js";
import { NodePosixServicesLive } from "./dist/effect-posix-services.js";
const p=JSON.parse(process.argv[1]);
const output=await Effect.runPromise(Effect.either(Effect.gen(function* () {
  const rt=yield* CanonicalAtomV2DurableRuntime;
  if (p.candidate) return yield* rt.submit(p.candidate);
  const snapshot=yield* rt.snapshot;
  const content=yield* rt.stageContent("text/plain", new TextEncoder().encode("Separate local observation"));
  const atom={ _tag:"CanonicalAtomV2", contractVersion:"hswm-canonical-atom/v2", key:p.key, kind:"semantic_participant",
    responsibilityOwner:p.owner, content, lifecycle:"ADMITTED", references:[],
    provenance:{mode:"OBSERVATION",sourceRef:null,evidenceSha256:content.sha256} };
  const envelope=yield* describeCanonicalAtomV2Envelope(atom);
  return yield* rt.submit(makeCanonicalAtomV2ContentBoundInput(rt.schemaContent.content.sha256, {
    _tag:"CommitCanonicalAtomsV2",contractVersion:"hswm-canonical-transition/v2",transitionId:"separate-observation",
    expectedStateRevision:snapshot.canonical.revision,schemaVersion:p.schema.schemaVersion,actorClaim:"separate-fixture-worker",
    authorizationRef:p.authorizationRef,scope:p.scope,decidedAt:p.decidedAt,traceRef:null,readSet:[],writes:[atom],provenanceSha256:content.sha256
  },[{key:atom.key,payload:content,envelope}]));
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(p.root,"loop-test",
  new Uint8Array(p.schemaBytes),[{authorizationRef:p.authorizationRef,schemaVersion:p.schema.schemaVersion,
  schemaContentSha256:p.schemaHash,scopes:[p.scope]}])),Effect.provide(NodePosixServicesLive))));
console.log(JSON.stringify(output._tag === "Left" ? {status:"REFUSED",error:String(output.left)} :
  {status:"COMMITTED",head:output.right.receipt.record.sha256,revision:output.right.state.canonical.revision}));
`
    const childWrite = async (payload: object) => {
      const frame = { root, schema, schemaBytes: [...schemaBytes], schemaHash, ...target("outside:context"), ...payload }
      const result = await execute(process.execPath, ["--input-type=module", "-e", worker, JSON.stringify(frame)],
        { cwd, timeout: 15000, maxBuffer: 1048576 })
      return JSON.parse(result.stdout) as { status: "COMMITTED" | "REFUSED"; revision?: number; head?: string }
    }
    const cli = (request: object) => JSON.parse(execFileSync(join(cwd, "bin/hswm-activation"), [], {
      cwd, timeout: 15000, maxBuffer: 1048576, encoding: "utf8", input: JSON.stringify({
        contract: "hswm-context-activation-cli/v1", durableRoot: root, journalLineageId: "loop-test", schema, ...request
      })
    }))
    const cell = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED", max_tokens: 32 }
    const http = { postJson: () => Effect.succeed(new TextEncoder().encode(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ prediction: "1", uncertainty: "local comparison" }) } }]
    }))) }
    const initial = yield* prepareSemanticContext(runtime, spec)
    yield* runtime.submit((yield* prepareActivationInitialization(runtime, initial, config, target("policy:w"))).candidate)
    const training = yield* prepareSemanticContext(runtime, spec)
    const trained = yield* executeActivationLoop(runtime, training, { mode: "TRAIN", cell, target: target("policy:w", 1),
      decision: decision(training, 0) }, {
      http, admit: proposal => runtime.submit(proposal.candidate),
      evaluate: execution => Effect.sync(() => {
        const measurement = observed()
        return { reward: Number(execution.trace?.prediction === "1" && measurement.exit === 0),
          observed: JSON.stringify(measurement), source: "local:node-syntax-exit/v1", continue: true }
      })
    })
    if (!trained.proposal) return yield* Effect.fail("Expected admitted training outcome")
    const original = yield* prepareSemanticContext(runtime, spec)
    const change = { operation: "RETIRE", afterSpec, policyKey: key("policy:w", 1), priorTopologyKey: null,
      basis: { policyKey: key("policy:w", 1), feedbackContent: trained.proposal.outcomeContent, partition: "TRAIN", minimumObservations: 1 },
      topologyTarget: target("policy:retry"), activationTarget: target("policy:w", 2) }
    const prepared = yield* prepareContextTopologyRetry(runtime, original, change)
    const competitor = yield* prepareContextTopologyRetry(runtime, original,
      { ...change, topologyTarget: target("policy:retry-alternative") })
    const fromCli = yield* Effect.try(() => cli({ action: "topology-prepare-retry", spec: original.spec,
      expectedPlanSha256: original.planSha256, change }))
    expect(fromCli).toEqual(prepared)
    const disjoint = yield* Effect.promise(() => childWrite({}))
    expect(disjoint).toMatchObject({ status: "COMMITTED", revision: original.stateRevision + 1 })
    expect((yield* Effect.either(runtime.submit(prepared.proposal.candidate)))._tag).toBe("Left")
    const readback = (bound: typeof prepared): Effect.Effect.Success<ReturnType<typeof reprepareContextTopologyChange>> =>
      cli({ action: "topology-reprepare", retry: bound.retry, retrySha256: bound.retrySha256 })
    const first = yield* Effect.try(() => readback(prepared))
    const second = yield* Effect.try(() => readback(competitor))
    expect(first).toMatchObject({ fromRevision: original.stateRevision, preparedRevision: disjoint.revision,
      intervening: [disjoint.head], canonicalWrite: false })
    expect(first.proposal.candidate.command.expectedStateRevision).toBe(disjoint.revision)
    expect(first.proposal.candidate.command.transitionId).not.toBe(prepared.proposal.candidate.command.transitionId)
    const trespass = { ...first.proposal.candidate, command: { ...first.proposal.candidate.command, authorizationRef: "ungranted" } }
    expect((yield* Effect.either(runtime.submit(trespass)))._tag).toBe("Left")
    expect((yield* runtime.snapshot).canonical.revision).toBe(disjoint.revision)
    const candidates = [first.proposal, second.proposal]
    const outcomes = yield* Effect.promise(() => Promise.all(candidates.map(proposal => childWrite({ candidate: proposal.candidate }))))
    expect(outcomes.map(item => item.status).sort()).toEqual(["COMMITTED", "REFUSED"])
    const accepted = outcomes.findIndex(item => item.status === "COMMITTED")
    const chosen = candidates[accepted]!
    const priorRetry = [prepared, competitor][1 - accepted]!
    const blocked = yield* Effect.either(reprepareContextTopologyChange(runtime, priorRetry.retry, priorRetry.retrySha256))
    expect(blocked).toMatchObject({ _tag: "Left", left: { detail: "An intervening commit touched a topology dependency or target" } })
    const invalid = yield* Effect.either(reprepareContextTopologyChange(runtime, priorRetry.retry, "0".repeat(64)))
    expect(invalid).toMatchObject({ _tag: "Left", left: { detail: "Topology retry witness differs from its expected digest" } })
    const foreign = { ...priorRetry.retry, headSha256: "f".repeat(64) }
    expect(yield* Effect.either(reprepareContextTopologyChange(runtime, foreign, contextHash(foreign))))
      .toMatchObject({ _tag: "Left", left: { detail: "Original topology head is not in the recovered history" } })
    const history = yield* runtime.history
    expect(history.at(-1)?.record.sha256).toBe(outcomes[accepted]?.head)
    expect(history.at(-1)?.commit.writeBindings.map(binding => binding.key)).toEqual(
      expect.arrayContaining([chosen.policyKey, chosen.topologyKey]))
    expect(history.at(-1)?.commit.writeBindings).toHaveLength(2)

    const retired = yield* readContextTopology(runtime, chosen.topologyKey, spec.event)
    const predict = (phase: typeof retired) => executeContextActivation(runtime, phase.plan,
      decision(phase.plan, phase.policyKey.revisionId), cell, http).pipe(Effect.map(step => ({
        roots: step.assembly?.payload.frames.map(frame => frame.relation.key.atomUid),
        observed: observed(), prediction: step.trace?.prediction
      })))
    const reduced = yield* predict(retired)
    const restoration = yield* prepareContextTopologyChange(runtime, retired.plan, {
      operation: "RESTORE", afterSpec: spec, policyKey: retired.policyKey, priorTopologyKey: retired.topologyKey, basis: null,
      topologyTarget: target(chosen.topologyKey.atomUid, 1), activationTarget: target("policy:w", 3)
    })
    const after = yield* Effect.promise(() => childWrite({ candidate: restoration.candidate }))
    expect(after.status).toBe("COMMITTED")
    const restored = yield* readContextTopology(runtime, restoration.topologyKey, spec.event)
    expect(restored.plan.spec).toEqual(spec)
    const sameFiles = yield* predict(restored)
    expect(reduced.roots).toEqual(["rule:mandatory", "rule:a"])
    expect(sameFiles.roots).toEqual(["rule:mandatory", "rule:a", "rule:duplicate"])
    expect(sameFiles.prediction).toBe(reduced.prediction)
    expect(sameFiles.observed).toEqual(reduced.observed)
    const reopened = yield* Effect.try(() => cli({ action: "topology-read", topologyKey: restoration.topologyKey, spec }))
    expect(reopened).toEqual(restored)
    expect((yield* runtime.snapshot).canonical.atoms.some(atom => atom.key.atomUid === "outside:context")).toBe(true)
    if (process.env["HSWM_TOPOLOGY_RETRY_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "TOPOLOGY_REPREPARE", initialRevision: original.stateRevision,
        preparedRevision: first.preparedRevision, retirementRevision: outcomes[accepted]?.revision,
        restoredRevision: after.revision, ungrantedRefused: true, competingCommitted: outcomes.filter(item => item.status === "COMMITTED").length,
        nodeObservation: sameFiles.observed, retiredRoots: reduced.roots, restoredRoots: sameFiles.roots }))
    }
  }))), 90000)

it("refreshes an admitted layout and its W atomically after owners adopt exact newer sources", () => {
  const policyOwner = target("policy:w").owner
  const sourceOwner = "owner:topology-source"
  const sourceOwnerRef = "topology-source:write"
  const sourceRoles = ["subject", "context"] as const
  const oldSource = "export const scope = 1;\n"
  const newSource = "export const scope = ;\n"
  const correctedSource = "export const scope = 2;\n"
  const supersedes = (previous: CanonicalAtomV2Key) => ({
    referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: previous
  })
  const expandedSchema: HSWMCanonicalSchemaV2 = { ...schema, owners: [...schema.owners,
    { address: sourceOwner, obligation: "Maintain the pinned observation inputs" }],
    kinds: schema.kinds.map(kind => kind.kind === "semantic_participant" ? {
      ...kind, revisionPolicy: "LINEAR", allowedOwners: [policyOwner, sourceOwner],
      referenceContracts: [{ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, roles: [{
        role: HSWM_SUPERSEDES_REFERENCE_ROLE, targetKinds: ["semantic_participant"], minimum: 0, maximum: 1
      }] }]
    } : kind) }
  const bytes = unwrap(canonicalAtomV2SchemaContentBytes(expandedSchema))
  const digest = unwrap(decodeCanonicalAtomV2SchemaContent(bytes)).binding.content.sha256
  const grant = (authorizationRef: string, allowedWriteOwners: readonly string[]): CanonicalAtomV2ContentAuthorizationGrant =>
    ({ authorizationRef, schemaVersion: schema.schemaVersion, schemaContentSha256: digest, scopes: ["loop-test"], allowedWriteOwners })
  const own = grant("loop-test", [policyOwner])
  const foreign = grant(sourceOwnerRef, [sourceOwner])
  const bootstrap = grant("loop-bootstrap", [policyOwner, sourceOwner])
  const open = (root: string, active: readonly CanonicalAtomV2ContentAuthorizationGrant[]) =>
    makeCanonicalAtomV2DurableRuntimeFileLayer(root, "loop-test", bytes, active)
  const roleSources = { subject: { owner: sourceOwner, source: oldSource }, context: { owner: sourceOwner, source: "pinned source context v0" } }
  const candidateFor = (writes: readonly CanonicalAtomV2[], prior: number, authorizationRef: string) => {
    const reads = writes.flatMap(atom => atom.references.map(ref => ref.target))
    return makeCanonicalAtomV2ContentBoundInput(digest, { _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2",
      transitionId: `test-owner-roles:${contextHash([prior, writes])}`, expectedStateRevision: prior, schemaVersion: schema.schemaVersion,
      actorClaim: "local:owner-role-test", authorizationRef, scope: "loop-test", decidedAt: target("x").decidedAt, traceRef: null,
      readSet: [...new Map(reads.map(read => [contextHash(read), read])).values()], writes, provenanceSha256: contextHash(writes)
    }, writes.map(atom => ({ key: atom.key, payload: atom.content, envelope: unwrap(describeCanonicalAtomV2Envelope(atom)) })))
  }
  const publishSources = (sourceRuntime: CanonicalAtomV2DurableRuntime["Type"],
    snapshot: { readonly atoms: readonly CanonicalAtomV2[]; readonly revision: number },
    revision: number, source: string) => Effect.gen(function* () {
    const updated = yield* Effect.forEach(sourceRoles, role => Effect.gen(function* () {
      const atom = snapshot.atoms.find(item => item.key.atomUid === `shared:${role}` && item.key.revisionId === revision - 1)
      if (!atom) return yield* Effect.fail("Missing foreign source")
      const content = yield* sourceRuntime.stageContent("text/plain",
        new TextEncoder().encode(role === "subject" ? source : `pinned source context v${revision}`))
      return { ...atom, key: key(atom.key.atomUid, revision), content, references: [supersedes(atom.key)],
        provenance: { mode: "DERIVATION" as const, sourceRef: atom.key, evidenceSha256: content.sha256 } }
    }))
    return yield* sourceRuntime.submit(candidateFor(updated, snapshot.revision, sourceOwnerRef))
  })
  return run(fixture((runtime, root) => Effect.gen(function* () {
    const cli = (request: object) => {
      const cwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
      return JSON.parse(execFileSync(join(cwd, "bin/hswm-activation"), [], { cwd, timeout: 15000, encoding: "utf8",
        input: JSON.stringify({ contract: "hswm-context-activation-cli/v1", durableRoot: root, journalLineageId: "loop-test",
          schema: expandedSchema, spec, ...request }) }))
    }
    const initial = yield* prepareSemanticContext(runtime, spec)
    yield* runtime.submit((yield* prepareActivationInitialization(runtime, initial, config, target("policy:w"))).candidate)
    let requests = 0
    const http = { postJson: () => Effect.sync(() => {
      requests += 1
      return new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        prediction: "1", uncertainty: "fixed fixture response"
      }) } }] }))
    }) }
    const train = (rt: typeof runtime, plan: ContextPlan, revision: number, source: string, expectedExit: number) =>
      executeActivationLoop(rt, plan, { mode: "TRAIN", decision: decision(plan, revision), target: target("policy:w", revision + 1),
        cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED", max_tokens: 32 } }, {
        http, admit: proposal => rt.submit(proposal.candidate), evaluate: execution => Effect.sync(() => {
          const subject = execution.assembly?.payload.frames[0]?.roles.find(role => role.role === "subject")
          expect(subject).toMatchObject({ owner: sourceOwner, contentUtf8: source })
          const file = join(root, `observed-${revision}.mjs`)
          writeFileSync(file, source, { flag: "wx", mode: 0o600 })
          const observation = spawnSync(process.execPath, ["--check", file], { env: {}, timeout: 3000, encoding: "utf8" })
          expect(observation.error).toBeUndefined()
          expect(observation.signal).toBeNull()
          expect(observation.status).toBe(expectedExit)
          const sourceSha256 = createHash("sha256").update(readFileSync(file)).digest("hex")
          expect(subject?.contentSha256).toBe(sourceSha256)
          return { reward: Number(observation.status === 0 && execution.trace?.prediction === "1"),
            observed: JSON.stringify({ exit: observation.status, sourceSha256 }), source: "local:node-syntax-exit/v1", continue: true }
        })
      })
    const baseline = yield* train(runtime, yield* prepareSemanticContext(runtime, spec), 0, oldSource, 0)
    if (!baseline.proposal) return yield* Effect.fail("Expected initial observation follow-through")
    const before = yield* prepareSemanticContext(runtime, spec)
    const retire = { operation: "RETIRE", afterSpec, policyKey: key("policy:w", 1), priorTopologyKey: null,
      basis: { policyKey: key("policy:w", 1), feedbackContent: baseline.proposal.outcomeContent, partition: "TRAIN", minimumObservations: 1 },
      topologyTarget: target("policy:source-refresh"), activationTarget: target("policy:w", 2) }
    const retry = yield* prepareContextTopologyRetry(runtime, before, retire)
    const original = (yield* runtime.snapshot).canonical
    const publish = yield* Effect.gen(function* () {
      const sourceRuntime = yield* CanonicalAtomV2DurableRuntime
      const unauthorized = yield* sourceRuntime.submit(retry.proposal.candidate).pipe(Effect.either)
      expect(unauthorized).toMatchObject({ _tag: "Left", left: { reason: "NOT_GRANTED" } })
      return yield* publishSources(sourceRuntime, original, 1, newSource)
    }).pipe(Effect.provide(open(root, [foreign])))
    expect(publish.state.canonical.revision).toBe(4)
    const stillPinned = yield* prepareSemanticContext(runtime, spec)
    expect(stillPinned.bindings).toEqual(before.bindings)
    expect(yield* reprepareContextTopologyChange(runtime, retry.retry, retry.retrySha256).pipe(Effect.either))
      .toMatchObject({ _tag: "Left", left: { detail: "An intervening commit touched a topology dependency or target" } })
    expect(yield* prepareActivationSourceRefresh(runtime, stillPinned, key("policy:w", 1), target("policy:w", 2)).pipe(Effect.either))
      .toMatchObject({ _tag: "Left", left: { detail: "No newer role source was adopted" } })

    const owner = yield* Effect.gen(function* () {
      const ownerRuntime = yield* CanonicalAtomV2DurableRuntime
      const successors = original.atoms.filter(atom => atom.kind === "semantic_relation").map(atom => ({
        ...atom, key: key(atom.key.atomUid, 1), references: [supersedes(atom.key), ...atom.references.map(ref =>
          ref.role === "subject" || ref.role === "context" ? { ...ref, target: key(ref.target.atomUid, 1) } : ref)],
        provenance: { mode: "DERIVATION" as const, sourceRef: atom.key, evidenceSha256: publish.receipt.record.sha256 }
      }))
      const ordered = successors.find(atom => atom.key.atomUid === "rule:a")
      if (!ordered) return yield* Effect.fail("Missing relation whose ordered roles are checked")
      const reordered = { ...ordered, references: [...ordered.references].reverse() }
      const intermediate = yield* ownerRuntime.submit(candidateFor([reordered], publish.state.canonical.revision, own.authorizationRef))
      const wrongOrder = yield* prepareSemanticContext(ownerRuntime, spec)
      expect(yield* prepareActivationSourceRefresh(ownerRuntime, wrongOrder, key("policy:w", 1), target("policy:w", 2)).pipe(Effect.either))
        .toMatchObject({ _tag: "Left", left: { detail: "Source refresh preserves ordered role identity and advances only within its source lineage" } })
      const repaired = successors.map(atom => atom !== ordered ? atom : {
        ...atom, key: key(atom.key.atomUid, 2), references: [supersedes(reordered.key), ...atom.references.slice(1)],
        provenance: { ...atom.provenance, sourceRef: reordered.key }
      })
      const adoption = candidateFor(repaired, intermediate.state.canonical.revision, own.authorizationRef)
      const accepted = yield* ownerRuntime.submit(adoption)
      const adopted = yield* prepareSemanticContext(ownerRuntime, spec)
      expect(yield* selectContextActivation(ownerRuntime, adopted, decision(adopted, 1)).pipe(Effect.either))
        .toMatchObject({ _tag: "Left", left: { detail: "Rule/source revision, role or activation scope changed" } })
      const proposed = yield* prepareActivationSourceRefresh(ownerRuntime, adopted, key("policy:w", 1), target("policy:w", 2))
      expect(cli({ action: "refresh-sources", expectedPlanSha256: adopted.planSha256, priorPolicyKey: key("policy:w", 1), target: target("policy:w", 2) }))
        .toEqual(proposed)
      expect(proposed.sourceRefresh.adopted.map(change => [change.role, change.previousSource.revisionId, change.source.revisionId]))
        .toEqual(adopted.bindings.flatMap(() => [["subject", 0, 1], ["context", 0, 1]]))
      expect(proposed.policy.arms.map(arm => arm.observations)).toEqual([0, 0])
      expect(proposed.candidate.command.readSet).toEqual(expect.arrayContaining([
        ...sourceRoles.flatMap(role => [key(`shared:${role}`), key(`shared:${role}`, 1)]),
        key("rule:a"), key("rule:a", 2), key("policy:w", 1)
      ]))
      expect((yield* ownerRuntime.snapshot).canonical.revision).toBe(accepted.state.canonical.revision)
      const refreshed = yield* ownerRuntime.submit(proposed.candidate)
      return { refreshed, proposed }
    }).pipe(Effect.provide(open(root, [own])))
    expect(owner.refreshed.state.canonical.revision).toBe(7)

    yield* Effect.gen(function* () {
      const reopened = yield* CanonicalAtomV2DurableRuntime
      const current = yield* prepareSemanticContext(reopened, spec)
      const assembled = cli({ action: "assemble", expectedPlanSha256: current.planSha256, decision: decision(current, 2) })
      expect(assembled.selection.policyKey).toEqual(owner.proposed.policyKey)
      expect(assembled.assembly.payload.frames[0].roles.find((role: { role: string }) => role.role === "subject"))
        .toMatchObject({ key: key("shared:subject", 1), owner: sourceOwner, contentUtf8: newSource })
      const oldTrace = baseline.execution.trace
      if (!oldTrace) return yield* Effect.fail("Missing baseline trace")
      expect((yield* prepareActivationLearning(reopened, current, { traceContent: oldTrace.traceContent, reward: 1,
        observed: baseline.assessment.observed, source: baseline.assessment.source }, target("policy:w", 3)).pipe(Effect.either))._tag).toBe("Left")
      const trained = yield* train(reopened, current, 2, newSource, 1)
      if (!trained.proposal) return yield* Effect.fail("Expected learning from a separately measured new source")
      expect(trained.assessment.reward).toBe(0)
      const learned = yield* prepareSemanticContext(reopened, spec)
      const refreshedRetire = yield* prepareContextTopologyChange(reopened, learned, {
        ...retire, policyKey: key("policy:w", 3), basis: { ...retire.basis, policyKey: key("policy:w", 3),
          feedbackContent: trained.proposal.outcomeContent }, activationTarget: target("policy:w", 4)
      })
      const final = yield* reopened.submit(refreshedRetire.candidate)
      const retired = yield* readContextTopology(reopened, refreshedRetire.topologyKey, spec.event)
      expect(retired.plan.spec).toEqual(afterSpec)
      expect(retired.policyKey).toEqual(key("policy:w", 4))
      expect(requests).toBe(2)
      expect(final.state.canonical.revision).toBe(9)
      if (process.env["HSWM_SOURCE_REFRESH_EVIDENCE"] === "1") {
        const history = yield* reopened.history
        console.log(JSON.stringify({ evidence: "OWNER_SOURCE_REFRESH", revisions: history.slice(2).map(receipt => receipt.commit.stateRevision),
          reorderedRolesRefused: true, oldFeedbackRefused: true,
          subjectOwner: sourceOwner, adoptedRoleOccurrences: owner.proposed.sourceRefresh.adopted.length,
          priorObservation: JSON.parse(baseline.assessment.observed), newObservation: JSON.parse(trained.assessment.observed),
          priorReward: baseline.assessment.reward, newReward: trained.assessment.reward,
          policyReopenedAt: 2, topologyPolicyRevision: retired.policyKey.revisionId, providerCalls: 0, scriptedCalls: requests }))
      }

      const preRefreshTraining = yield* train(reopened, retired.plan, 4, newSource, 1)
      expect(preRefreshTraining.readback?.policy.arms.map(arm => arm.observations)).toEqual([1, 0])
      const oldLayout = yield* readContextTopology(reopened, retired.topologyKey, spec.event)
      expect(oldLayout.policyKey).toEqual(key("policy:w", 5))
      const beforePublishing = (yield* reopened.snapshot).canonical
      const topologyAtom = beforePublishing.atoms.find(atom => contextHash(atom.key) === contextHash(oldLayout.topologyKey))
      const activationAtom = beforePublishing.atoms.find(atom => contextHash(atom.key) === contextHash(oldLayout.policyKey))
      if (!topologyAtom || !activationAtom) return yield* Effect.fail("Missing the topology and activation read barriers")
      const readDuringCommit = <A, E, R>(contentSha256: string, commit: Effect.Effect<A, E, R>) => Effect.gen(function* () {
        const reached = yield* Deferred.make<void>()
        const committed = yield* Deferred.make<void>()
        const reader = { ...reopened, readContent: (content: CanonicalAtomV2["content"]) =>
          reopened.readContent(content).pipe(Effect.tap(() => content.sha256 === contentSha256
            ? Deferred.succeed(reached, undefined).pipe(Effect.zipRight(Deferred.await(committed)))
            : Effect.void)) }
        return yield* Effect.all([
          readContextTopology(reader, oldLayout.topologyKey, spec.event).pipe(Effect.either),
          Deferred.await(reached).pipe(Effect.zipRight(commit), Effect.tap(() => Deferred.succeed(committed, undefined)))
        ], { concurrency: 2 }).pipe(Effect.timeout("5 seconds"))
      })
      const publish = Effect.gen(function* () {
        const sourceRuntime = yield* CanonicalAtomV2DurableRuntime
        return yield* publishSources(sourceRuntime, beforePublishing, 2, correctedSource)
      }).pipe(Effect.provide(open(root, [foreign])))
      const [interruptedTopologyRead, published] = yield* readDuringCommit(topologyAtom.content.sha256, publish)
      const stillPinned = yield* readContextTopology(reopened, oldLayout.topologyKey, spec.event)
      expect(stillPinned.policyKey).toEqual(oldLayout.policyKey)
      const allBindings = (yield* prepareSemanticContext(reopened, spec)).bindings
      const successors = yield* Effect.forEach(allBindings, binding => Effect.gen(function* () {
        const atom = published.state.canonical.atoms.find(candidate => contextHash(candidate.key) === contextHash(binding.key))
        if (!atom) return yield* Effect.fail("Missing relation to adopt the newer sources")
        const roles = atom.references.filter(ref => ref.referenceType !== HSWM_SUPERSEDES_REFERENCE_TYPE)
        return { ...atom, key: key(atom.key.atomUid, atom.key.revisionId + 1),
          references: [supersedes(atom.key), ...roles.map(ref => ref.role === "subject" || ref.role === "context"
            ? { ...ref, target: key(ref.target.atomUid, 2) } : ref)],
          provenance: { mode: "DERIVATION" as const, sourceRef: atom.key, evidenceSha256: published.receipt.record.sha256 } }
      }))
      const [interruptedPolicyRead, adoption] = yield* readDuringCommit(activationAtom.content.sha256,
        reopened.submit(candidateFor(successors, published.state.canonical.revision, own.authorizationRef)))
      expect([interruptedTopologyRead, interruptedPolicyRead].map(result => Either.isLeft(result) && "code" in result.left
        ? result.left.code : result._tag)).toEqual(["PLAN_STALE", "PLAN_STALE"])
      expect(yield* readContextTopology(reopened, oldLayout.topologyKey, spec.event).pipe(Effect.either))
        .toMatchObject({ _tag: "Left", left: { detail: "Topology source bindings drifted" } })
      const fresh = yield* prepareSemanticContext(reopened, afterSpec)
      const refresh = { operation: "REFRESH_SOURCES", afterSpec, policyKey: oldLayout.policyKey, basis: null,
        priorTopologyKey: oldLayout.topologyKey, topologyTarget: target(oldLayout.topologyKey.atomUid, 1), activationTarget: target("policy:w", 6) }
      const reshaping = yield* prepareContextTopologyChange(reopened, fresh, { ...refresh, afterSpec: spec }).pipe(Effect.either)
      expect(reshaping).toMatchObject({ _tag: "Left", left: { detail: "Source refresh requires the admitted layout and its current activation lineage without a layout change" } })
      const prepared = yield* prepareContextTopologyChange(reopened, fresh, refresh)
      expect(cli({ action: "topology-change", spec: afterSpec, expectedPlanSha256: fresh.planSha256, change: refresh })).toEqual(prepared)
      expect(prepared.review).toMatchObject({ status: "SOURCE_SCOPE_REFRESHED", previousTopology: oldLayout.topologyKey,
        previousPolicy: oldLayout.policyKey, adopted: expect.arrayContaining([
          expect.objectContaining({ owner: sourceOwner, previousSource: key("shared:subject", 1), source: key("shared:subject", 2) })
        ]) })
      expect(prepared.candidate.command.readSet).toEqual(expect.arrayContaining([
        oldLayout.topologyKey, oldLayout.policyKey, key("shared:subject", 1), key("shared:subject", 2)
      ]))
      const trespass = yield* Effect.gen(function* () {
        const sourceRuntime = yield* CanonicalAtomV2DurableRuntime
        return yield* sourceRuntime.submit({ ...prepared.candidate,
          command: { ...prepared.candidate.command, authorizationRef: sourceOwnerRef } }).pipe(Effect.either)
      }).pipe(Effect.provide(open(root, [foreign])))
      expect(trespass).toMatchObject({ _tag: "Left", left: { reason: "OWNER_DENIED" } })
      expect(yield* reopened.snapshot).toEqual(adoption.state)

      const decidedAt = "2026-10-19T00:00:00.001Z"
      const competitor = yield* prepareContextTopologyChange(reopened, fresh, { ...refresh,
        topologyTarget: { ...refresh.topologyTarget, decidedAt }, activationTarget: { ...refresh.activationTarget, decidedAt } })
      expect(prepared.candidate.command.transitionId).not.toBe(competitor.candidate.command.transitionId)
      const outcomes = yield* Effect.forEach([prepared, competitor], proposal => Effect.gen(function* () {
        const writer = yield* CanonicalAtomV2DurableRuntime
        return yield* writer.submit(proposal.candidate).pipe(Effect.either)
      }).pipe(Effect.provide(open(root, [own]))), { concurrency: 2 })
      const winners = outcomes.filter(Either.isRight)
      expect(winners).toHaveLength(1)
      expect(outcomes.filter(Either.isLeft)).toHaveLength(1)
      const accepted = winners[0]?.right
      if (!accepted) return yield* Effect.fail("Missing atomic topology and W receipt")
      expect(accepted.receipt.commit.stateRevision).toBe(adoption.state.canonical.revision + 1)
      const writes = accepted.receipt.commit.writeBindings.map(binding => binding.key)
      expect(writes).toHaveLength(2)
      expect(writes).toEqual(expect.arrayContaining([prepared.topologyKey, prepared.policyKey]))
      const storedTopology = accepted.state.canonical.atoms.find(atom => contextHash(atom.key) === contextHash(prepared.topologyKey))
      if (!storedTopology) return yield* Effect.fail("Missing admitted topology after its paired write")
      const storedRecord = JSON.parse(new TextDecoder().decode(yield* reopened.readContent(storedTopology.content)))
      expect(storedRecord).toMatchObject({ operation: "RETIRE", previousSpec: spec,
        basis: { policyKey: key("policy:w", 3), feedbackContent: trained.proposal.outcomeContent } })
      expect(JSON.parse(new TextDecoder().decode(yield* reopened.readContent(storedRecord.reviewContent)))).toEqual(prepared.review)
      const active = yield* readContextTopology(reopened, prepared.topologyKey, spec.event)
      expect(active.plan.spec).toEqual(afterSpec)
      expect(active.policyKey).toEqual(key("policy:w", 6))
      expect(cli({ action: "topology-read", topologyKey: prepared.topologyKey })).toEqual(active)
      const freshTraining = yield* train(reopened, active.plan, 6, correctedSource, 0)
      expect(freshTraining.readback?.policy.arms.map(arm => arm.observations)).toEqual([1, 0])
      const trainedLayout = yield* readContextTopology(reopened, prepared.topologyKey, spec.event)
      const restore = yield* prepareContextTopologyChange(reopened, trainedLayout.plan, {
        operation: "RESTORE", afterSpec: spec, policyKey: trainedLayout.policyKey, basis: null,
        priorTopologyKey: trainedLayout.topologyKey, topologyTarget: target(trainedLayout.topologyKey.atomUid, 2), activationTarget: target("policy:w", 8)
      })
      const restored = yield* reopened.submit(restore.candidate)
      const restoredLayout = yield* readContextTopology(reopened, restore.topologyKey, spec.event)
      expect(restoredLayout.plan.spec).toEqual(spec)
      expect(restoredLayout.policyKey).toEqual(key("policy:w", 8))
      const sourceRevisions = restoredLayout.plan.bindings.flatMap(binding => binding.participants
        .filter(role => role.role === "subject" || role.role === "context").map(role => role.key.revisionId))
      expect(sourceRevisions).toEqual(Array.from({ length: 8 }, () => 2))
      expect(restored.state.canonical.revision).toBe(15)
      if (process.env["HSWM_SOURCE_REFRESH_EVIDENCE"] === "1") {
        console.log(JSON.stringify({ evidence: "ATOMIC_TOPOLOGY_SOURCE_REFRESH", changedAt: adoption.state.canonical.revision,
          atomicRevision: accepted.receipt.commit.stateRevision, canonicalWrites: writes, competingCommitted: winners.length,
          otherOwnerRefused: true, layoutChangeRefused: true, restoredRevision: restored.state.canonical.revision,
          topologyReadInterrupted: "PLAN_STALE", activationReadInterrupted: "PLAN_STALE",
          restoredPolicy: restoredLayout.policyKey, sourceRevisions, learnedAfterRefresh: JSON.parse(freshTraining.assessment.observed),
          providerCalls: 0, scriptedCalls: requests }))
      }
    }).pipe(Effect.provide(open(root, [own])))
  }), { open: root => open(root, [bootstrap, own]), roleSources, bootstrapAuthorizationRef: bootstrap.authorizationRef }))
}, 90000)

it.skipIf(!process.env["HSWM_NODE_SWAP_LEGACY"])("scores native world and self forecasts after replacing the Node checker", () => {
  const earlierExecutable = process.env["HSWM_NODE_SWAP_LEGACY"]
  if (!earlierExecutable) throw new Error("Missing explicitly selected comparison executable")
  const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex")
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value))
  const identify = (executable: string) => {
    const path = realpathSync(executable)
    return { path, version: execFileSync(path, ["--version"], { env: {}, timeout: 3000, encoding: "utf8" }).trim(),
      sha256: hash(readFileSync(path)) }
  }
  const beforeTool = identify(earlierExecutable), afterTool = identify(process.execPath)
  expect(beforeTool.version).toMatch(/^v20\./u)
  expect(afterTool.version).toMatch(/^v24\./u)
  expect(beforeTool.sha256).not.toBe(afterTool.sha256)
  const audit = [
    "export const visible = [5, 7];", "export function ratio() { return 6 / 2; }", "export const dangling = ;",
    "using first = null; export { first };", "export async function local() { await using second = null; }",
    "export function invalid() { using unassigned; }",
  ]
  const cohorts = [
    { tool: beforeTool, train: ["export const a = 1;", "export function b() {}", "using c = null;", "await using d = null;"] },
    { tool: afterTool, train: ["export const q = 'empty';", "export class Window {}", "using r = null;", "await using s = null;"] },
  ].map(({ tool, train }) => ({ tool, train, world: JSON.stringify({ train, audit }) }))
  expect(new Set([...audit, ...cohorts.flatMap(item => item.train)].map(hash)).size).toBe(14)
  const study = { contract: "hswm-native-world-self-node-swap/v1", cohorts, audit,
    maximumSyntaxChecks: 20, score: "binary-brier/v1", features: ["ordinary", "explicit-disposal"] }
  const cohortSha256 = hash(encode(study))
  const forecastConfig = { encoderRevision: "workspace:source-kind/v1", featureNames: study.features, alpha: 1 }
  const sourceKind = (source: string) => /\busing\s+\w+/u.test(source) ? 1 : 0
  const runtimeSchema: HSWMCanonicalSchemaV2 = {
    ...schema, kinds: schema.kinds.map(kind => kind.kind !== "semantic_participant" ? kind : {
      ...kind, revisionPolicy: "LINEAR", referenceContracts: [{ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE,
        roles: [{ role: HSWM_SUPERSEDES_REFERENCE_ROLE, targetKinds: ["semantic_participant"], minimum: 0, maximum: 1 }] }]
    })
  }
  const bytes = unwrap(canonicalAtomV2SchemaContentBytes(runtimeSchema))
  const schemaPin = unwrap(decodeCanonicalAtomV2SchemaContent(bytes)).binding.content.sha256
  const open = (root: string) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "loop-test", bytes,
    [{ authorizationRef: "loop-test", schemaVersion: schema.schemaVersion, schemaContentSha256: schemaPin, scopes: ["loop-test"] }])
  const policyUid = "policy:node-swap"
  const actionSpec = (source: string): ContextSpec => ({ ...spec, event: JSON.stringify({ sourceSha256: hash(source), cohortSha256 }),
    minimumConfidence: 0, minimumMargin: 0, mandatoryRelationUids: [], candidates: [
      { id: "check", summary: "Predict the checker outcome from its current binding and source kind", relationUids: ["rule:a"] }
    ] })
  const useW = (plan: ContextPlan, source: string, revision: number) => ({
    policyKey: key(policyUid, revision), mode: "EXPLORE",
    features: { encoderRevision: forecastConfig.encoderRevision, eventSha256: contextHash(plan.spec.event),
      values: sourceKind(source) === 0 ? [1, 0] : [0, 1] },
  })
  const priorReference = (atom: CanonicalAtomV2) => ({
    referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: atom.key,
  })
  const roleSources = (cohort: typeof cohorts[number]) => ({ subject: cohort.world, context: JSON.stringify(cohort.tool) })
  return run(fixture((runtime, root) => Effect.gen(function* () {
    const seal = yield* runtime.stageContent("application/json", encode(study))
    expect(seal.sha256).toBe(cohortSha256)
    let checks = 0
    const observe = (source: string, cohort: typeof cohorts[number], name: string) => {
      checks++
      expect(checks).toBeLessThanOrEqual(study.maximumSyntaxChecks)
      const path = join(root, name + ".mjs")
      writeFileSync(path, source, { mode: 0o600, flag: "wx" })
      const started = process.hrtime.bigint()
      const recorded = spawnSync(cohort.tool.path, ["--check", path], { env: {}, timeout: 3000, maxBuffer: 65536 })
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
      expect(recorded.error).toBeUndefined()
      expect(recorded.signal).toBeNull()
      expect(recorded.stdout.byteLength).toBe(0)
      if (recorded.status === 1) expect(recorded.stderr.toString("utf8")).toContain("SyntaxError:")
      else expect(recorded.status).toBe(0)
      expect(hash(readFileSync(path))).toBe(hash(source))
      return { exit: recorded.status, pid: recorded.pid, elapsedMs, sourceSha256: hash(source), checkerSha256: cohort.tool.sha256,
        stdoutSha256: hash(recorded.stdout), stderrSha256: hash(recorded.stderr) }
    }
    const checkBind = (frame: SemanticReadFrame | undefined, cohort: typeof cohorts[number], roleRevision: number) => {
      const binding = roleSources(cohort)
      expect(frame?.relation.key).toEqual(key("rule:a", roleRevision))
      for (const role of ["subject", "context"] as const) {
        expect(frame?.roles.find(member => member.role === role)).toMatchObject({
          key: key("shared:" + role, roleRevision), owner: target(policyUid).owner,
          contentUtf8: binding[role], contentSha256: hash(binding[role]),
        })
      }
    }
    const train = (rt: typeof runtime, cohort: typeof cohorts[number], start: number, roleRevision: number) =>
      Effect.forEach(cohort.train, (source, index) => Effect.gen(function* () {
        const revision = start + index
        const plan = yield* prepareSemanticContext(rt, actionSpec(source))
        let observation: ReturnType<typeof observe> | undefined
        const result = yield* executeActivationLoop(rt, plan, {
          mode: "TRAIN", decision: useW(plan, source, revision), target: target(policyUid, revision + 1),
          cell: { base_url: "https://fixture.invalid/v1", model: "NODE_SWAP_LOCAL_RECEIPT", max_tokens: 32 },
        }, {
          http: { postJson: () => Effect.succeed(encode({ choices: [{ message: { content:
            JSON.stringify({ prediction: "CHECK", uncertainty: "Observed by the bound executable." }) } }] })) },
          evaluate: execution => Effect.sync(() => {
            const frame = execution.assembly?.payload.frames[0]
            checkBind(frame, cohort, roleRevision)
            expect(frame?.event).toBe(plan.spec.event)
            observation = observe(source, cohort, "train-" + revision)
            return { reward: Number(observation.exit === 0), observed: JSON.stringify(observation),
              source: "local:node-versioned-syntax-exit/v1", continue: true }
          }),
          admit: proposal => rt.submit(proposal.candidate),
        })
        if (!result.proposal || !result.execution.trace || !observation) return yield* Effect.fail("Missing actual observation or W update")
        return { observation, trace: result.execution.trace.traceContent, feedback: result.proposal.outcomeContent, revision: revision + 1 }
      }))
    const read = (rt: typeof runtime, source: string, revision: number) => Effect.gen(function* () {
      const plan = yield* prepareSemanticContext(rt, actionSpec(source))
      const { atom, policy } = yield* readActivationPolicy(rt, plan, key(policyUid, revision))
      const arm = policy.arms[0]
      if (!arm || !arm.a[0]?.[0] || !arm.a[1]?.[1]) return yield* Effect.fail("Missing two scoped activation statistics")
      expect(arm.a[0][1]).toBe(0)
      expect(arm.a[1][0]).toBe(0)
      const totals = [{ trials: arm.a[0][0] - 1, successes: arm.b[0] ?? 0 }, { trials: arm.a[1][1] - 1, successes: arm.b[1] ?? 0 }]
      expect(totals.reduce((sum, row) => sum + row.trials, 0)).toBe(arm.observations)
      return { content: atom.content, totals }
    })
    const first = cohorts[0], second = cohorts[1]
    if (!first || !second || !audit[0]) return yield* Effect.fail("Missing study cases")
    const initial = yield* prepareSemanticContext(runtime, actionSpec(audit[0]))
    yield* runtime.submit((yield* prepareActivationInitialization(runtime, initial, forecastConfig, target(policyUid))).candidate)
    const trainingBefore = yield* train(runtime, first, 0, 0)
    const trainedBefore = yield* read(runtime, audit[0], 4)
    const prior = (yield* runtime.snapshot).canonical
    const nextRoles = roleSources(second)
    const participants = yield* Effect.forEach(["subject", "context"] as const, role => Effect.gen(function* () {
      const member = prior.atoms.find(atom => atom.key.atomUid === "shared:" + role)
      if (!member) return yield* Effect.fail("Missing versioned study role")
      const content = yield* runtime.stageContent("text/plain", Buffer.from(nextRoles[role]))
      return { ...member, key: key(member.key.atomUid, 1), content, references: [priorReference(member)],
        provenance: { mode: "DERIVATION" as const, sourceRef: member.key, evidenceSha256: seal.sha256 } }
    }))
    const relation = prior.atoms.find(atom => atom.key.atomUid === "rule:a")
    if (!relation) return yield* Effect.fail("Missing current checker relation")
    const successor = { ...relation, key: key(relation.key.atomUid, 1), references: [priorReference(relation), ...relation.references.map(ref => ({
      ...ref, target: participants.find(member => member.key.atomUid === ref.target.atomUid)?.key ?? ref.target,
    }))], provenance: { mode: "DERIVATION" as const, sourceRef: relation.key, evidenceSha256: seal.sha256 } }
    const writes = [...participants, successor]
    const bindingReceipt = yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(schemaPin, {
      _tag: "CommitCanonicalAtomsV2", contractVersion: "hswm-canonical-transition/v2", transitionId: "node-swap:adopt",
      expectedStateRevision: prior.revision, schemaVersion: schema.schemaVersion, actorClaim: "local:node-swap",
      authorizationRef: "loop-test", scope: "loop-test", decidedAt: target(policyUid).decidedAt, traceRef: null,
      readSet: [...new Map(writes.flatMap(atom => atom.references.map(ref => ref.target)).filter(item => item.revisionId === 0)
        .map(item => [contextHash(item), item])).values()], writes, provenanceSha256: seal.sha256,
    }, writes.map(atom => ({ key: atom.key, payload: atom.content, envelope: unwrap(describeCanonicalAtomV2Envelope(atom)) }))))
    const current = yield* prepareSemanticContext(runtime, actionSpec(audit[0]))
    const stale = yield* selectContextActivation(runtime, current, useW(current, audit[0], 4)).pipe(Effect.either)
    expect(stale).toMatchObject({ _tag: "Left", left: { detail: "Rule/source revision, role or activation scope changed" } })
    const refresh = yield* prepareActivationSourceRefresh(runtime, current, key(policyUid, 4), target(policyUid, 5))
    expect(refresh.sourceRefresh.adopted.map(value => [value.role, value.previousSource.revisionId, value.source.revisionId]))
      .toEqual([["subject", 0, 1], ["context", 0, 1]])
    expect(refresh.sourceRefresh.statistics).toBe("RESET_NOT_TRANSFERRED")
    expect(refresh.policy.arms[0]?.observations).toBe(0)
    yield* runtime.submit(refresh.candidate)
    const past = trainingBefore.at(-1)
    if (!past) return yield* Effect.fail("Missing historical observation")
    const replay = yield* prepareActivationLearning(runtime, current, { traceContent: past.trace,
      reward: Number(past.observation.exit === 0), observed: JSON.stringify(past.observation), source: "local:node-versioned-syntax-exit/v1",
    }, target(policyUid, 6)).pipe(Effect.either)
    expect(Either.isLeft(replay)).toBe(true)
    const trainingAfter = yield* train(runtime, second, 5, 1)
    const trainedAfter = yield* read(runtime, audit[0], 9)
    const trained = [trainedBefore, trainedAfter]
    const postTrain = yield* runtime.snapshot
    const cliCwd = resolve(import.meta.dirname, "../../src/hswm/effect-runtime")
    const assemble = (source: string, plan: ContextPlan, revision: number) => {
      const child = spawnSync(join(cliCwd, "bin/hswm-activation"), [], {
        cwd: cliCwd, timeout: 12000, encoding: "utf8", input: JSON.stringify({
          contract: "hswm-context-activation-cli/v1", action: "assemble", durableRoot: root, journalLineageId: "loop-test",
          schema: runtimeSchema, spec: plan.spec, expectedPlanSha256: plan.planSha256,
          decision: { ...useW(plan, source, revision), mode: "EXPLOIT" },
        }),
      })
      expect(child.error).toBeUndefined()
      expect(child.status, child.stderr).toBe(0)
      const value: {
        readonly selection: { readonly policyKey: CanonicalAtomV2Key; readonly policyContent: { readonly sha256: string } };
        readonly assembly: ContextAssembly;
      } = JSON.parse(child.stdout)
      expect(child.pid).not.toBe(process.pid)
      return { ...value, pid: child.pid }
    }
    const probability = (counts: readonly { trials: number; successes: number }[]) =>
      (1 + counts.reduce((sum, row) => sum + row.successes, 0)) / (2 + counts.reduce((sum, row) => sum + row.trials, 0))
    const forecasts = yield* Effect.forEach(audit, source => Effect.gen(function* () {
      const plan = yield* prepareSemanticContext(runtime, actionSpec(source))
      const assembled = assemble(source, plan, 9)
      expect(assembled.selection.policyKey).toEqual(key(policyUid, 9))
      expect(assembled.selection.policyContent).toEqual(trainedAfter.content)
      checkBind(assembled.assembly.payload.frames[0], second, 1)
      const index = sourceKind(source)
      const groups = trained.flatMap(item => item.totals.slice(index, index + 1))
      return { sourceSha256: hash(source), sourceKind: index, prediction: {
        jointBefore: probability(groups.slice(0, 1)), jointAfter: probability(groups.slice(1)),
        worldOnly: probability(groups), selfOnlyBefore: probability(trainedBefore.totals), selfOnlyAfter: probability(trainedAfter.totals),
      }, policy: assembled.selection.policyContent.sha256, assemblySha256: assembled.assembly.assemblySha256, processId: assembled.pid }
    }))
    const forecastPin = yield* runtime.stageContent("application/json", encode(forecasts))
    const outcomes = audit.map((source, index) => ({
      before: observe(source, first, "audit-before-" + index), after: observe(source, second, "audit-after-" + index),
    }))
    type Prediction = typeof forecasts[number]["prediction"]
    const brier = (model: (prediction: Prediction, current: boolean) => number) => forecasts.flatMap(({ prediction }, index) => {
      const row = outcomes[index]
      if (!row) throw new Error("Missing paired checker outcome")
      return [false, true].map(current =>
        (model(prediction, current) - Number((current ? row.after : row.before).exit === 0)) ** 2)
    }).reduce((sum, score) => sum + score, 0) / (2 * audit.length)
    const scores = {
      joint: brier((prediction, current) => current ? prediction.jointAfter : prediction.jointBefore),
      worldOnly: brier(prediction => prediction.worldOnly),
      selfOnly: brier((prediction, current) => current ? prediction.selfOnlyAfter : prediction.selfOnlyBefore),
      frozenBefore: brier(prediction => prediction.jointBefore),
    }
    const changed = outcomes.filter(row => row.before.exit !== row.after.exit).length
    expect(changed).toBeGreaterThan(0)
    expect(checks).toBe(study.maximumSyntaxChecks)
    expect((yield* runtime.snapshot).journalHead).toEqual(postTrain.journalHead)
    expect(hash(yield* runtime.readContent(trainedBefore.content))).toBe(trainedBefore.content.sha256)
    expect(hash(yield* runtime.readContent(forecastPin))).toBe(forecastPin.sha256)
    expect(identify(first.tool.path)).toEqual(first.tool)
    expect(identify(second.tool.path)).toEqual(second.tool)
    console.log(JSON.stringify({ evidence: "NATIVE_WORLD_SELF_NODE_SWAP", study, cohortSha256, forecasts, forecastPin,
      scores, outcomes, changed, checks, trainingBefore, trainingAfter, trained, adopted: refresh.sourceRefresh,
      stalePolicyRejected: true, oldFeedbackRejected: true, bindingReceiptSha256: bindingReceipt.receipt.record.sha256,
      finalHead: postTrain.journalHead.sha256, modelCalls: 0 }))
  }), { open, roleSources: {
    subject: { owner: target(policyUid).owner, source: cohorts[0]?.world ?? "" },
    context: { owner: target(policyUid).owner, source: JSON.stringify(beforeTool) },
  } }))
}, 90000)
